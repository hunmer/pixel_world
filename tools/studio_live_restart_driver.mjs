#!/usr/bin/env node
// studio_live_restart_driver.mjs — 两进程长会话验收驱动（本地同步 live 视图）。
//
// 场景（对应验收标准「服务端普通保存至少四次且推荐切换后，旧进程仍能读取它
// 启动时固定的关卡与素材；新进程读最新；未发布文件保持 404，不生成客户端副本」）：
//   1) 隔离目录里启动真实 game-archive 服务器（STUDIO_DATABASE/STUDIO_PORT 指向
//      临时区；显式播种隔离六关夹具，发布生成 live 视图）；
//   2) 嵌套 Godot 进程 №1：res://tools/studio_live_probe.gd 原位读取固定档案；
//   3) 进程 №1 以等待模式运行（load 后停在等待文件），期间服务端普通保存四次
//      （PUT /levels/:id 连续改四次关卡名，不产生新发布），再正式发布新版本（推荐
//      指针自动切换）——长会话期间既经历多次保存，也经历推荐版本切换；
//   4) 放行进程 №1：旧会话持启动时捕获的清单，仍能按需读它固定的关卡与素材
//      （live 私有 blob 永不自动删除，无固定代数/时间窗口限制）；
//   5) 嵌套 Godot 进程 №2（模拟重启）：再次原位读取，读到最新草稿；
//   6) 断言：关卡 ID/顺序不变、四次保存确实未发布（发布前）、草稿独占哈希不经
//      公开 blob 路由、发布后新版本公开可读而中间代草稿仍 404、live 私有库布局
//      与全部历史代字节保留（无自动回收）、非建筑角色素材仍被真正消费、
//      零客户端内容副本。
//
// 用法：node tools/studio_live_restart_driver.mjs [--godot <godot 可执行文件>]
// 环境变量：GODOT_BIN（默认参数缺省时使用）；STUDIO_DRIVER_TIMEOUT_MS（默认 240000）。
// 输出：STUDIO_LIVE_RESTART_DRIVER_OK checks=N，或逐行 STUDIO_LIVE_RESTART_DRIVER_FAIL；
// 退出码 0 = 全部通过，1 = 失败。

import { spawn } from "node:child_process"
import { once } from "node:events"
import { access, mkdir, mkdtemp, rm, readFile, readdir, writeFile } from "node:fs/promises"
import { seedBuiltinContent } from "../game-archive/server/seed-builtin.mjs"
import { encodeRgbaPng } from "../game-archive/server/thumbnails.mjs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const repoRoot = resolve(dirname(dirname(fileURLToPath(import.meta.url))))
const gameRoot = join(repoRoot, "game")
const serverEntry = join(repoRoot, "game-archive", "server", "index.mjs")
const probeScript = "res://tools/studio_live_probe.gd"
const FIXED_PROJECT_ID = "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"
const NEW_LEVEL_NAMES = [
	"平原遭遇战·草稿一改",
	"平原遭遇战·草稿二改",
	"平原遭遇战·草稿三改",
	"平原遭遇战·草稿四改",
]

const args = process.argv.slice(2)
let godotBin = process.env.GODOT_BIN || ""
for (let i = 0; i < args.length; i += 1) {
	if (args[i] === "--godot" && args[i + 1]) godotBin = args[i + 1]
}
if (godotBin.includes("/") || (process.platform === "win32" && godotBin.includes("\\"))) {
	godotBin = resolve(godotBin)
}
const timeoutMs = Number(process.env.STUDIO_DRIVER_TIMEOUT_MS || 240000)

let checks = 0
const failures = []

function expect(condition, message) {
	checks += 1
	if (!condition) {
		failures.push(message)
		console.error(`STUDIO_LIVE_RESTART_DRIVER_FAIL: ${message}`)
	}
}

function freePort() {
	return new Promise((resolvePort, reject) => {
		const probe = createServer()
		probe.once("error", reject)
		probe.listen(0, "127.0.0.1", () => {
			const { port } = probe.address()
			probe.close(() => resolvePort(port))
		})
	})
}

/// 收集子进程 stdout+stderr；返回 getter（字符串快照在 spawn 时恒为空，必须闭包取值）。
function attachOutputCollector(child) {
	let text = ""
	child.stdout.setEncoding("utf8")
	child.stderr.setEncoding("utf8")
	child.stdout.on("data", (chunk) => (text += chunk))
	child.stderr.on("data", (chunk) => (text += chunk))
	return () => text
}

async function withTimeout(promise, ms, label) {
	let timer
	try {
		return await Promise.race([
			promise,
			new Promise((_, reject) => {
				timer = setTimeout(() => reject(new Error(`${label} 超时 ${ms}ms`)), ms)
			}),
		])
	} finally {
		clearTimeout(timer)
	}
}

async function fetchJson(url, init) {
	const response = await fetch(url, init)
	return { status: response.status, json: await response.json().catch(() => null) }
}

async function waitUntil(predicate, ms, label) {
	const deadline = Date.now() + ms
	let lastError = ""
	while (Date.now() < deadline) {
		try {
			if (await predicate()) return true
		} catch (error) {
			lastError = error.message
		}
		await new Promise((wake) => setTimeout(wake, 500))
	}
	throw new Error(`${label} 等待超时${lastError ? `（${lastError}）` : ""}`)
}

async function fileExists(path) {
	try {
		await access(path)
		return true
	} catch {
		return false
	}
}

/// 嵌套 Godot 探针：独立进程（模拟重启后的客户端），仅原位读取磁盘。
/// extraEnv 注入等待/状态文件（运行中会话保护验证）。
function startProbe(syncRoot, phase, extraEnv = {}) {
	const child = spawn(godotBin, ["--headless", "--path", gameRoot, "--script", probeScript], {
		cwd: gameRoot,
		env: { ...process.env, BREAKPOINT_RUNTIME_PORT: "0", STUDIO_SYNC_ROOT: syncRoot, ...extraEnv },
		stdio: ["ignore", "pipe", "pipe"],
	})
	const getOutput = attachOutputCollector(child)
	// 等 close 而不是 exit：exit 可能在 stdout 数据送达前触发，导致输出被截断。
	const closed = withTimeout(once(child, "close"), timeoutMs, `探针 ${phase} 退出`)
	return { child, getOutput, closed }
}

async function probeReport(phase, probe) {
	const [code, signal] = await probe.closed
	const output = probe.getOutput()
	const reportLine = output
		.split("\n")
		.map((line) => line.trim())
		.find((line) => line.startsWith("LIVE_PROBE_JSON "))
	expect(code === 0, `探针 ${phase} 退出码为 0（实际 ${code}${signal ? `/${signal}` : ""}）`)
	if (!reportLine) {
		expect(false, `探针 ${phase} 未输出 LIVE_PROBE_JSON 行；输出片段：${output.slice(-400)}`)
		return null
	}
	return JSON.parse(reportLine.slice("LIVE_PROBE_JSON ".length))
}

async function seedFixture(baseUrl, workDir) {
	const root = join(workDir, "fixture")
	const maps = join(root, "data", "battlefields")
	const sheets = join(root, "characters", "story_cast")
	await mkdir(maps, { recursive: true })
	await mkdir(sheets, { recursive: true })
	await writeFile(join(sheets, "hero.png"), encodeRgbaPng(384, 768, Buffer.alloc(384 * 768 * 4, 255)))
	const levels = []
	for (let i = 0; i < 6; i++) {
		const id = i === 0 ? "plains_skirmish" : `restart_${i}`
		const name = `重启测试第${i + 1}关`
		levels.push({ id, name, source: `battlefields/${id}.json` })
		await writeFile(join(maps, `${id}.json`), JSON.stringify({
			id, name, rows: ["....", "....", "....", "..f."],
			playerUnits: [{ class: "swordsman", characterId: "hero", name: "斥候", level: 3, x: 0, y: 1 }],
			enemyUnits: [{ class: "berserker", name: "守卫", level: 3, x: 2, y: 1 }],
		}))
	}
	await writeFile(join(root, "data", "campaign.json"), JSON.stringify({ levels }))
	const result = await seedBuiltinContent({ baseUrl, gameRoot: root, contentRoot: root, includePlaceables: false })
	if (!result.campaignVersion) throw new Error(result.error || "六关夹具未发布")
}

async function main() {
	expect(godotBin.length > 0, "Godot 可执行文件已提供（--godot 或 GODOT_BIN）")
	if (!godotBin) throw new Error("缺少 Godot 可执行文件")

	const workDir = await mkdtemp(join(tmpdir(), "studio-live-restart-"))
	const database = join(workDir, "projects.json")
	const port = await freePort()
	const baseUrl = `http://127.0.0.1:${port}`

	const server = spawn(process.execPath, [serverEntry], {
		cwd: repoRoot,
		env: {
			...process.env,
			STUDIO_DATABASE: database,
			STUDIO_SEED_BUILTIN: "0",
			STUDIO_MAPS_ROOT: "",
			STUDIO_RELEASES_ROOT: "",
			STUDIO_ASSETS_ROOT: "",
			STUDIO_GAME_ROOT: gameRoot,
			STUDIO_PORT: String(port),
		},
		stdio: ["ignore", "pipe", "pipe"],
	})
	const getServerOutput = attachOutputCollector(server)
	let seeded = false
	try {
		await waitUntil(async () => (await fetchJson(`${baseUrl}/api/v1/catalog`)).status === 200, timeoutMs, "服务器启动")
		await seedFixture(baseUrl, workDir)
		await waitUntil(async () => {
			const response = await fetchJson(`${baseUrl}/api/v1/catalog`)
			const projects = response.json?.projects ?? []
			return projects.some((project) => project.id === FIXED_PROJECT_ID)
		}, timeoutMs, "服务器就绪（播种固定档案）")
		seeded = true

		const before = await fetchJson(`${baseUrl}/api/v1/catalog`)
		const beforeEntry = before.json.projects.find((project) => project.id === FIXED_PROJECT_ID)
		expect(Boolean(beforeEntry), "固定档案在服务器目录中")
		const beforeReleases = await fetchJson(`${baseUrl}/api/v1/projects/${FIXED_PROJECT_ID}/releases`)
		expect(
			Array.isArray(beforeReleases.json?.releases) && beforeReleases.json.releases.length > 0,
			"播种产生了至少一个正式发布",
		)
		const releasesBefore = JSON.stringify(beforeReleases.json.releases)
		const recommendedBefore = beforeReleases.json.recommendedVersion

		// —— 磁盘原位读取当前（自愈）live 战役：拿到第一关旧名，同时验证 live 字节
		// 已在私有库（releases/<pid>/live/blobs）而非共享库。——
		const liveDir = join(workDir, "releases", FIXED_PROJECT_ID, "live")
		const liveBlobsDir = join(liveDir, "blobs")
		const historyDir = join(liveDir, "history")
		const sharedBlobsDir = join(workDir, "releases", "blobs")
		const readLiveManifest = async () =>
			JSON.parse(await readFile(join(liveDir, "manifest.json"), "utf8"))
		const gen0Manifest = await readLiveManifest()
		const campaignShaOf = (manifest) =>
			manifest.files.find((file) => file.path === "campaign/campaign.json").sha256
		const gen0CampaignSha = campaignShaOf(gen0Manifest)
		const gen0Campaign = JSON.parse(await readFile(join(liveBlobsDir, gen0CampaignSha), "utf8"))
		const LEVEL_ONE_NAME = gen0Campaign.levels[0]?.name
		expect(typeof LEVEL_ONE_NAME === "string" && LEVEL_ONE_NAME.length > 0, "自愈 live 战役字节可从私有库原位读取")
		const gen0LevelOneSha = gen0Manifest.files.find((file) => file.path === "campaign/levels/1.json").sha256
		expect(await fileExists(join(liveBlobsDir, gen0LevelOneSha)), "自愈 live 关卡字节在私有库")

		// —— 播种发布登记：固定关序与稳定关 ID（供后续「发布新版本 = 推荐切换」复用，
		//    保证发布后关卡 ID/解锁进度不漂移）——
		const catalogPath = join(workDir, "releases", FIXED_PROJECT_ID, "catalog.json")
		const catalog = JSON.parse(await readFile(catalogPath, "utf8"))
		const seedRecord = catalog.releases?.[String(recommendedBefore)]
		expect(Array.isArray(seedRecord?.levels) && seedRecord.levels.length === 6, "播种发布登记含六关")
		const publishBody = {
			levelIds: (seedRecord?.levels ?? []).map((entry) => entry.levelId),
			campaignLevelIds: (seedRecord?.levels ?? []).map((entry) => entry.campaignId ?? null),
		}
		expect(publishBody.levelIds.every(Boolean), "发布关序六关 levelId 齐全")
		expect(publishBody.campaignLevelIds[0] === "plains_skirmish", "发布关序首关稳定 ID = plains_skirmish")

		// —— 进程 1：等待模式（load 后停在等待文件，模拟已运行的 Godot 会话）——
		const waitFile = join(workDir, "release-probe-1.flag")
		const stateFile = join(workDir, "probe-1-state.json")
		const probe1 = startProbe(workDir, "1", {
			STUDIO_LIVE_WAIT_FILE: waitFile,
			STUDIO_LIVE_STATE_FILE: stateFile,
		})
		await waitUntil(async () => (await fileExists(stateFile)) || probe1.child.exitCode !== null || !!probe1.child.signalCode, 30000, "进程 1 状态文件（live 清单已捕获）")
		if (!(await fileExists(stateFile))) throw new Error(`探针提前退出：${probe1.getOutput().slice(-1600)}`)

		// —— 定位服务端关卡信封（按旧名字；关卡 id 是 UUID）——
		const levelsList = await fetchJson(`${baseUrl}/api/v1/projects/${FIXED_PROJECT_ID}/levels`)
		const levelOne = (levelsList.json?.levels ?? []).find((level) => level.name === LEVEL_ONE_NAME)
		expect(Boolean(levelOne), "关卡列表包含第一关（按名字定位）")
		if (!levelOne) throw new Error("找不到要保存的关卡")
		const levelUrl = `${baseUrl}/api/v1/projects/${FIXED_PROJECT_ID}/levels/${levelOne.id}`
		const saveDraft = async (name, label) => {
			const current = await fetchJson(levelUrl)
			expect(current.status === 200, `读取关卡草稿成功（${label}，HTTP ${current.status}）`)
			const document = { ...(current.json?.document ?? {}) }
			document.name = name
			const saved = await fetchJson(levelUrl, {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ revision: current.json?.revision, document }),
			})
			expect(saved.status === 200, `普通保存成功（${label}，HTTP ${saved.status}）`)
			expect(saved.json?.revision === current.json?.revision + 1, `保存后草稿 revision 递增（${label}）`)
		}

		// —— 运行中会话期间连续四次不同普通保存（不发布）——
		const generations = [{ campaign: gen0CampaignSha, levelOne: gen0LevelOneSha }]
		for (const [index, name] of NEW_LEVEL_NAMES.entries()) {
			await saveDraft(name, `第 ${index + 1} 次保存`)
			const manifest = await readLiveManifest()
			generations.push({
				campaign: campaignShaOf(manifest),
				levelOne: manifest.files.find((file) => file.path === "campaign/levels/1.json").sha256,
			})
		}
		expect(
			new Set(generations.map((generation) => generation.campaign)).size === generations.length,
			"每次保存都产生新的一代战役字节（含启动代共五代）",
		)

		// —— 四次保存确实不发布：发布清单与推荐版本原封不动 ——
		const afterReleases = await fetchJson(`${baseUrl}/api/v1/projects/${FIXED_PROJECT_ID}/releases`)
		expect(JSON.stringify(afterReleases.json?.releases) === releasesBefore, "普通保存未产生新发布")
		expect(afterReleases.json?.recommendedVersion === recommendedBefore, "推荐版本不变")

		// —— 长会话保护（无自动回收）：全部历史代字节（含最早的、被挤出 history 的）
		//    都留在 live 私有库——启动时捕获旧清单的进程无论经历多少次保存都能按需读 ——
		for (const [index, generation] of generations.entries()) {
			expect(
				await fileExists(join(liveBlobsDir, generation.campaign)),
				`第 ${index} 代战役字节仍在 live 私有库（无自动回收）`,
			)
			expect(
				await fileExists(join(liveBlobsDir, generation.levelOne)),
				`第 ${index} 代关卡字节仍在 live 私有库（无自动回收）`,
			)
		}
		const latest = generations[generations.length - 1]
		expect(await fileExists(join(liveBlobsDir, latest.campaign)), "最新草稿战役字节写入 live 私有库")
		expect(!(await fileExists(join(sharedBlobsDir, latest.campaign))), "草稿战役哈希不落共享库")
		expect(!(await fileExists(join(sharedBlobsDir, latest.levelOne))), "草稿关卡哈希不落共享库")
		const historyFiles = (await readdir(historyDir)).filter((name) => /^\d+\.json$/.test(name))
		expect(historyFiles.length === 2, `history 审计清单保留最近两份（实际 ${historyFiles.length}）`)
		expect(await fileExists(join(liveBlobsDir, gen0LevelOneSha)), "进程 1 捕获的旧关卡字节仍在（懒加载依赖）")

		// —— 公开 blob 路由防御：草稿独占哈希 404，已发布哈希 200 ——
		const publishedManifestPath = join(
			workDir, "releases", FIXED_PROJECT_ID, "releases", String(recommendedBefore), "manifest.json",
		)
		const publishedManifest = JSON.parse(await readFile(publishedManifestPath, "utf8"))
		const publishedShas = new Set(publishedManifest.files.map((file) => file.sha256))
		const draftOnlyShas = (await readLiveManifest()).files
			.map((file) => file.sha256)
			.filter((sha) => !publishedShas.has(sha))
		expect(draftOnlyShas.length > 0, "存在草稿独占哈希")
		for (const sha of draftOnlyShas.slice(0, 3)) {
			const response = await fetch(`${baseUrl}/api/v1/blobs/${sha}`)
			expect(
				response.status === 404,
				`草稿独占哈希不经公开 blob 路由（${sha.slice(0, 8)} HTTP ${response.status}）`,
			)
		}
		const publishedSha = publishedManifest.files.find((file) => file.path.endsWith("content.json")).sha256
		const publishedResponse = await fetch(`${baseUrl}/api/v1/blobs/${publishedSha}`)
		expect(publishedResponse.status === 200, "已发布 blob 仍经公开路由可读")

		// —— 正式发布新版本（推荐切换）：长会话运行中，服务端发布当前草稿为新推荐版本 ——
		const expectedVersion = String(Number(recommendedBefore) + 1)
		const publishResponse = await fetchJson(
			`${baseUrl}/api/v1/projects/${FIXED_PROJECT_ID}/campaign-releases`,
			{
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(publishBody),
			},
		)
		expect(publishResponse.status === 201, `正式发布成功（HTTP ${publishResponse.status}）`)
		expect(publishResponse.json?.version === expectedVersion, `新发布版本号为 ${expectedVersion}`)
		const afterPublish = await fetchJson(`${baseUrl}/api/v1/projects/${FIXED_PROJECT_ID}/releases`)
		const releasesBeforeCount = Array.isArray(beforeReleases.json?.releases) ? beforeReleases.json.releases.length : 0
		expect(
			afterPublish.json?.releases.length === releasesBeforeCount + 1,
			`发布登记增加一个版本（原有 ${releasesBeforeCount}，实际 ${afterPublish.json?.releases?.length}）`,
		)
		expect(afterPublish.json?.recommendedVersion === expectedVersion, "发布即推荐切换（推荐指针指向新版本）")

		// 发布后：live 视图即时重建并指向新推荐；新发布字节 = 最新草稿内容且稳定 ID 保持。
		const liveAfterPublish = await readLiveManifest()
		expect(liveAfterPublish.record?.sourceVersion === expectedVersion, "发布后 live 视图即时重建并指向新推荐版本")
		const newManifestPath = join(
			workDir, "releases", FIXED_PROJECT_ID, "releases", expectedVersion, "manifest.json",
		)
		const newManifest = JSON.parse(await readFile(newManifestPath, "utf8"))
		const newCampaign = JSON.parse(await readFile(join(sharedBlobsDir, campaignShaOf(newManifest)), "utf8"))
		expect(newCampaign.levels[0]?.name === NEW_LEVEL_NAMES[NEW_LEVEL_NAMES.length - 1], "新发布战役字节 = 最新草稿名")
		expect(newCampaign.levels[0]?.id === "plains_skirmish", "新发布保持稳定关卡 ID")
		const newPublic = await fetch(`${baseUrl}/api/v1/blobs/${campaignShaOf(newManifest)}`)
		expect(newPublic.status === 200, "新发布 blob 经公开路由可读")
		const intermediatePublic = await fetch(`${baseUrl}/api/v1/blobs/${generations[2].campaign}`)
		expect(intermediatePublic.status === 404, "中间代草稿独占哈希仍不经公开 blob 路由")
		expect(await fileExists(join(liveBlobsDir, latest.campaign)), "发布不触碰 live 私有库（草稿字节仍在）")

		// —— 放行进程 1：四次保存 + 推荐切换后，旧会话仍按启动清单读固定内容 ——
		await writeFile(waitFile, "release\n")
		const phase1 = await probeReport("1", probe1)
		if (phase1) {
			expect(phase1.ok === true, "进程 1：探针成功")
			expect(phase1.live_available === true, "进程 1：catalog 标记 live 可用")
			expect(phase1.version === "live", "进程 1：默认加载 live 实时视图")
			expect(phase1.kind === "campaign", "进程 1：固定档案入口为 campaign")
			expect(Array.isArray(phase1.levels) && phase1.levels.length === 6, "进程 1：六关齐全")
			expect(phase1.levels[0]?.id === "plains_skirmish", "进程 1：第一关 ID 稳定")
			expect(phase1.waited === true, "进程 1：等待释放（保存发生在会话运行中）")
			expect(phase1.level_ok === true, "进程 1：多次保存+推荐切换后旧会话关卡仍可加载（无自动回收）")
			expect(phase1.level_name === LEVEL_ONE_NAME, "进程 1：旧会话读到启动时固定的关卡名（长会话不漂移）")
			expect(phase1.consumption?.ok === true, "进程 1：旧会话非建筑角色素材仍被真正消费")
			expect(
				(phase1.consumption?.assets ?? []).some((id) => String(id).startsWith("char_")),
				"进程 1：消费的素材包含 char_* 角色图集",
			)
			expect(phase1.zero_copy === true, "进程 1：零客户端内容副本（无烘焙派生物）")
			expect(phase1.live_layout_ok === true, "进程 1：live 布局 = manifest + blobs/history/index 子目录")
		}

		// —— 进程 2（模拟重启）：全新 Godot 进程原位读取 ——
		const probe2 = startProbe(workDir, "2")
		const phase2 = await probeReport("2", probe2)
		if (phase2) {
			expect(phase2.ok === true, "进程 2：探针成功")
			expect(phase2.version === "live", "进程 2：仍加载 live 实时视图")
			expect(phase2.levels[0]?.name === NEW_LEVEL_NAMES[NEW_LEVEL_NAMES.length - 1], "进程 2：重启后原位读到最新草稿关卡名")
			expect(phase2.level_name === NEW_LEVEL_NAMES[NEW_LEVEL_NAMES.length - 1], "进程 2：惰性关卡字节也是最新草稿")
			expect(phase2.levels[0]?.name !== phase1?.levels?.[0]?.name, "两进程读到的关卡名确实不同")
			expect(
				JSON.stringify(phase2.levels.map((level) => level.id)) ===
					JSON.stringify((phase1?.levels ?? []).map((level) => level.id)),
				"关卡 ID 与顺序跨保存保持稳定（解锁/进度不漂移）",
			)
			expect(phase2.level_ok === true, "进程 2：关卡惰性加载成功")
			expect(phase2.consumption?.ok === true, "进程 2：角色素材消费链保持可用")
			expect(phase2.zero_copy === true, "进程 2：零客户端内容副本")
			expect(phase2.live_layout_ok === true, "进程 2：live 布局 = manifest + blobs/history/index 子目录")
		}

		// 服务器侧交叉验证：live 私有库战役 blob 确实是最新草稿名（驱动读磁盘）。
		const finalCampaignText = await readFile(join(liveBlobsDir, campaignShaOf(await readLiveManifest())), "utf8")
		expect(finalCampaignText.includes(NEW_LEVEL_NAMES[NEW_LEVEL_NAMES.length - 1]), "live 战役 blob 已更新为最新草稿名")
	} finally {
		if (!server.killed) server.kill("SIGTERM")
		await withTimeout(once(server, "close"), 10000, "服务器退出").catch(() => server.kill("SIGKILL"))
		const serverOutput = getServerOutput()
		if (!seeded && serverOutput) {
			console.error("---- 服务器输出（未就绪）----")
			console.error(serverOutput.slice(-1200))
		}
		await rm(workDir, { recursive: true, force: true }).catch(() => {})
	}

	if (failures.length === 0) {
		console.log(`STUDIO_LIVE_RESTART_DRIVER_OK checks=${checks}`)
		return 0
	}
	console.error(`STUDIO_LIVE_RESTART_DRIVER_FAILED checks=${checks} fails=${failures.length}`)
	return 1
}

main()
	.then((code) => process.exit(code))
	.catch((error) => {
		console.error(`STUDIO_LIVE_RESTART_DRIVER_FAIL: ${error.message}`)
		if (process.env.STUDIO_DRIVER_DEBUG) console.error(error.stack)
		console.error("STUDIO_LIVE_RESTART_DRIVER_FAILED")
		process.exit(1)
	})
