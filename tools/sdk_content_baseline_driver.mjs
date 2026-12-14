#!/usr/bin/env node
// sdk_content_baseline_driver.mjs — P0 跨来源基准夹具驱动（docs/plans/godot_content_sdk.md）。
//
// 职责：在隔离临时目录里起一个真实 game-archive 服务，用生产 HTTP 路由搭一套
// 两关战役（A/B 各带一张独占建筑图 + 一张共享图），发布数字版本 v1 并导出 ZIP；
// 然后驱动 Godot 契约 res://tests/studio_content_baseline_contract.gd 跑两阶段：
//   phase 1（发布后、未改动）：本地同步 / HTTP 安装 / ZIP 离线三来源对同一数字
//     版本的内容哈希对拍；随后在 live 版本上建冒险档案出征并存一次中断快照。
//   phase 2（仅改 A 的地图草稿并保存后）：live 视图换新图与新布局、数字版本与
//     ZIP 保持旧值（隔离）；重新安装仍得旧值；续战恢复库存/回合与 phase 1 一致。
//
// 用法（仓库根执行）：
//   node tools/sdk_content_baseline_driver.mjs [--keep] [--godot <path>] [--phase-only 1|2]
//     --keep          保留临时工作目录（默认验收通过后删除；失败时总是保留）
//     --godot <path>  Godot 可执行文件（默认 STUDIO_BASELINE_GODOT 环境变量，
//                     再退 /Applications/Godot.app/Contents/MacOS/Godot，再退 PATH 的 godot）
//     --phase-only    只跑对应 Godot 契约阶段（调试用；默认 1+2）
//
// 退出码：0 = 全部验收通过；1 = 任一断言失败（失败详情逐条打印 FAIL:）。
// 输出：逐阶段命令与退出码、BASELINE_JSON（全部哈希记录）行。
//
// 不触碰真实数据：数据库/发布根/ZIP/安装目录/存档目录全部落在临时工作目录；
// 不修改 contract_manifest.json，不提交任何仓库文件。
import { execFileSync, spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { encodeRgbaPng } from "../game-archive/server/thumbnails.mjs"

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)))
const SERVER_ENTRY = join(REPO_ROOT, "game-archive", "server", "index.mjs")
const GAME_ROOT = join(REPO_ROOT, "game")
const CONTRACT_SCRIPT = "res://tests/studio_content_baseline_contract.gd"
export { REPO_ROOT, GAME_ROOT }

const KEEP = process.argv.includes("--keep")
const PHASE_ONLY = (() => {
	const index = process.argv.indexOf("--phase-only")
	return index >= 0 ? process.argv[index + 1] : null
})()
const GODOT_BIN = (() => {
	const index = process.argv.indexOf("--godot")
	if (index >= 0) return process.argv[index + 1]
	if (process.env.STUDIO_BASELINE_GODOT) return process.env.STUDIO_BASELINE_GODOT
	const macDefault = "/Applications/Godot.app/Contents/MacOS/Godot"
	if (existsSync(macDefault)) return macDefault
	try {
		return execFileSync("which", ["godot"], { encoding: "utf8" }).trim() || null
	} catch {
		return null
	}
})()

const failures = []
export const baselineDriverFailures = failures
export function expect(condition, message) {
	if (condition) return true
	failures.push(message)
	console.error(`FAIL: ${message}`)
	return false
}

export function sha256(bytes) {
	return createHash("sha256").update(bytes).digest("hex")
}

/** 四方向建筑精灵图（真实可解码 PNG 字节；宽 = 高 × 4，契约端与哈希对拍共用同一素材）。 */
export function solidPng(height, rgb) {
	const width = height * 4
	const rgba = Buffer.alloc(width * height * 4)
	for (let i = 0; i < width * height; i += 1) {
		rgba[i * 4] = rgb[0]
		rgba[i * 4 + 1] = rgb[1]
		rgba[i * 4 + 2] = rgb[2]
		rgba[i * 4 + 3] = 255
	}
	return encodeRgbaPng(width, height, rgba)
}

export async function requestJson(baseUrl, method, path, { json } = {}) {
	const response = await fetch(baseUrl + path, {
		method,
		headers: json !== undefined ? { "Content-Type": "application/json" } : {},
		body: json !== undefined ? JSON.stringify(json) : undefined,
	})
	const body = await response.json().catch(() => ({}))
	return { status: response.status, body }
}

export async function requestBytes(baseUrl, path) {
	const response = await fetch(baseUrl + path)
	return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()) }
}

export async function postBlob(baseUrl, projectId, assetId, bytes, sha) {
	const response = await fetch(`${baseUrl}/api/v1/projects/${projectId}/assets/${assetId}/blob`, {
		method: "POST",
		headers: { "Content-Type": "image/png", "x-asset-sha256": sha },
		body: bytes,
	})
	return { status: response.status, body: await response.json().catch(() => ({})) }
}

/** 启动真实服务（STUDIO_PORT=0 随机端口），解析就绪行拿 baseUrl。 */
export function startServer(database, gameRoot) {
	const child = spawn(process.execPath, [SERVER_ENTRY], {
		env: {
			...process.env,
			STUDIO_DATABASE: database,
			STUDIO_PORT: "0",
			STUDIO_GAME_ROOT: gameRoot,
			STUDIO_SEED_BUILTIN: "",
		},
		stdout: "pipe",
		stderr: "pipe",
	})
	let output = ""
	for (const stream of [child.stdout, child.stderr]) {
		stream.on("data", (chunk) => {
			output += chunk.toString()
		})
	}
	const ready = new Promise((resolveReady, rejectReady) => {
		const started = Date.now()
		const timer = setInterval(() => {
			const match = output.match(/运行于 http:\/\/127\.0\.0\.1:(\d+)/)
			if (match) {
				clearInterval(timer)
				resolveReady(`http://127.0.0.1:${match[1]}`)
			} else if (child.exitCode !== null) {
				clearInterval(timer)
				rejectReady(new Error(`服务提前退出（exit=${child.exitCode}）：\n${output}`))
			} else if (Date.now() - started > 30000) {
				clearInterval(timer)
				rejectReady(new Error(`服务启动超时：\n${output}`))
			}
		}, 50)
	})
	return { child, ready, output: () => output }
}

export async function waitForCatalog(baseUrl, timeoutMs = 15000) {
	const deadline = Date.now() + timeoutMs
	for (;;) {
		try {
			const response = await fetch(baseUrl + "/api/v1/catalog")
			if (response.status === 200) return await response.json()
		} catch {
			// 服务尚未监听，继续轮询
		}
		if (Date.now() > deadline) throw new Error("等待 /api/v1/catalog 就绪超时")
		await new Promise((sleep) => setTimeout(sleep, 100))
	}
}

/** 运行一个 Godot 契约阶段；返回 { code, output }（退出码以 error.status 为准）。 */
function runGodotPhase(work, phase, baselinePath) {
	if (!GODOT_BIN) return { code: 1, output: "未找到 Godot 可执行文件（用 --godot 指定）" }
	const logPath = join(work, `godot_phase${phase}.log`)
	const env = {
		...process.env,
		STUDIO_BASELINE_JSON: baselinePath,
		STUDIO_BASELINE_PHASE: String(phase),
		STUDIO_BASELINE_WORK: work,
	}
	const child = spawnSync(GODOT_BIN, ["--headless", "--path", GAME_ROOT, "--script", CONTRACT_SCRIPT],
		{ env, encoding: "utf8", timeout: 300000, maxBuffer: 32 * 1024 * 1024, cwd: GAME_ROOT })
	const code = child.status ?? 1
	const output = [child.stdout, child.stderr, child.error?.message, child.signal].filter(Boolean).join("\n")
	writeFileSync(logPath, output)
	const ok = code === 0 && output.includes("STUDIO_CONTENT_BASELINE_CONTRACT_OK") &&
		!/STUDIO_CONTENT_BASELINE_CONTRACT_FAIL|SCRIPT ERROR:/.test(output)
	return { code, output, ok }
}

export function readJson(path) {
	return JSON.parse(readFileSync(path, "utf8"))
}

// ============================================================================
// 夹具搭建
// ============================================================================
export async function buildFixture(baseUrl, work, dataRoot) {
	// ---- 素材：A 独占 / B 独占 / 共享（初始三张）+ A 新图（仅草稿阶段使用） ----
	const imageSpecs = [
		{ id: "a.exclusive", name: "A 独占哨塔", rgb: [255, 64, 64] },
		{ id: "b.exclusive", name: "B 独占石碑", rgb: [64, 96, 255] },
		{ id: "shared.banner", name: "共享战旗", rgb: [64, 200, 96] },
		{ id: "a.exclusive.v2", name: "A 新哨塔（仅草稿）", rgb: [255, 216, 64] },
	]
	const images = {}
	for (const spec of imageSpecs) {
		const bytes = solidPng(4, spec.rgb)
		images[spec.id] = { id: spec.id, name: spec.name, bytes, sha256: sha256(bytes) }
	}

	const created = await requestJson(baseUrl, "POST", "/api/v1/projects", {
		json: { name: "P0 跨来源基准战役", description: "sdk_content_baseline_driver 隔离夹具" },
	})
	expect(created.status === 201, `创建档案失败：HTTP ${created.status} ${JSON.stringify(created.body)}`)
	const projectId = created.body.project.id

	async function registerAsset(asset) {
		const descriptor = {
			id: asset.id,
			kind: "building",
			name: asset.name,
			image: `https://fixtures.invalid/${asset.id}.png`,
			// 与网页编辑器一致的四方向建筑描述符（render.mode/crop 必填，
			// 否则 Godot 端 is_four_direction_building 判否 → 占位图）。
			render: { mode: "full", crop: null, direction_mode: "four_directions", footprint: { w: 1, h: 1 } },
		}
		const put = await requestJson(baseUrl, "PUT", `/api/v1/projects/${projectId}/assets/${asset.id}`, { json: descriptor })
		expect([200, 201].includes(put.status), `登记素材 ${asset.id} 失败：HTTP ${put.status}`)
		const upload = await postBlob(baseUrl, projectId, asset.id, asset.bytes, asset.sha256)
		expect(upload.status === 200, `上传素材字节 ${asset.id} 失败：HTTP ${upload.status} ${JSON.stringify(upload.body)}`)
	}
	for (const id of ["a.exclusive", "b.exclusive", "shared.banner", "a.exclusive.v2"]) {
		await registerAsset(images[id])
	}

	// ---- 地图：A 用 a.exclusive + shared.banner；B 用 b.exclusive + shared.banner ----
	function mapDocument(sourceId, name, exclusiveAssetId) {
		function descriptor(assetId) {
			return {
				id: assetId,
				kind: "building",
				name: images[assetId].name,
				image: `https://fixtures.invalid/${assetId}.png`,
				sha256: images[assetId].sha256,
				render: { mode: "full", crop: null, direction_mode: "four_directions", footprint: { w: 1, h: 1 } },
			}
		}
		return {
			id: sourceId,
			name,
			rows: ["....", "....", "....", "..f."],
			playerUnits: [{ class: "swordsman", name: "基准队长", level: 3, x: 0, y: 1 }],
			enemyUnits: [{ class: "berserker", name: "血斧守卫", level: 3, x: 2, y: 1 }],
			buildings: [
				{ instance_id: "exclusive_tower", asset_id: exclusiveAssetId, x: 2, y: 2, rotation: 0 },
				{ instance_id: "shared_flag", asset_id: "shared.banner", x: 1, y: 0, rotation: 0 },
			],
			user_assets: {
				[exclusiveAssetId]: descriptor(exclusiveAssetId),
				"shared.banner": descriptor("shared.banner"),
			},
		}
	}

	const mapIds = {}
	for (const [key, sourceId, name, exclusive] of [
		["a", "p0_map_a", "基准战场A", "a.exclusive"],
		["b", "p0_map_b", "基准战场B", "b.exclusive"],
	]) {
		const response = await requestJson(baseUrl, "POST", `/api/v1/projects/${projectId}/maps`, {
			json: { document: mapDocument(sourceId, name, exclusive) },
		})
		expect(response.status === 201, `创建地图 ${sourceId} 失败：HTTP ${response.status} ${JSON.stringify(response.body)}`)
		mapIds[key] = response.body.id
	}

	// ---- 关卡：两关，稳定 campaignLevelId ----
	const levelIds = {}
	for (const [key, mapId, name] of [
		["a", mapIds.a, "基准关A"],
		["b", mapIds.b, "基准关B"],
	]) {
		const response = await requestJson(baseUrl, "POST", `/api/v1/projects/${projectId}/levels`, {
			json: { document: { mapId, name } },
		})
		expect(response.status === 201, `创建关卡 ${name} 失败：HTTP ${response.status} ${JSON.stringify(response.body)}`)
		levelIds[key] = response.body.id
	}

	// ---- 发布 v1 并导出 ZIP（固定 mtime + level 0，字节确定性） ----
	const published = await requestJson(baseUrl, "POST", `/api/v1/projects/${projectId}/campaign-releases`, {
		json: { levelIds: [levelIds.a, levelIds.b], campaignLevelIds: ["p0_level_a", "p0_level_b"] },
	})
	expect([200, 201].includes(published.status), `发布战役失败：HTTP ${published.status} ${JSON.stringify(published.body)}`)
	const version = String(published.body.version)

	const catalog = await waitForCatalog(baseUrl)
	const serverId = catalog.serverId

	const zip = await requestBytes(baseUrl, `/api/v1/catalog/${projectId}/releases/${version}/package.zip`)
	expect(zip.status === 200, `导出 ZIP 失败：HTTP ${zip.status}`)
	const zipPath = join(work, `baseline_v${version}.zip`)
	writeFileSync(zipPath, zip.bytes)

	// ---- 基准记录（契约与人工复核共用的哈希台账） ----
	// 发布数字版本只落共享 blob 库与清单文件，内容字节一律经 HTTP 不可变端点取
	// （manifest / blobs/<sha>），与 SDK HTTP 安装同一条生产链路。
	const releasesRoot = join(dataRoot, "releases")
	const manifestResp = await requestBytes(baseUrl, `/api/v1/catalog/${projectId}/releases/${version}/manifest`)
	expect(manifestResp.status === 200, `取发布清单失败：HTTP ${manifestResp.status}`)
	const manifest = JSON.parse(manifestResp.bytes.toString("utf8"))
	const fileSha = {}
	for (const file of manifest.files) fileSha[file.path] = file.sha256
	const diskManifestSha = sha256(readFileSync(join(releasesRoot, projectId, "releases", version, "manifest.json")))
	expect(
		diskManifestSha === sha256(manifestResp.bytes),
		"磁盘 manifest.json 与 HTTP /manifest 应为同一字节",
	)
	const entryBytes = await requestBytes(baseUrl, `/api/v1/blobs/${fileSha[manifest.entry.path]}`)
	expect(entryBytes.status === 200, `取入口文档字节失败：HTTP ${entryBytes.status}`)
	expect(
		sha256(entryBytes.bytes) === fileSha[manifest.entry.path],
		"入口文档字节与清单哈希不符",
	)
	const entryJson = JSON.parse(entryBytes.bytes.toString("utf8"))
	const baseline = {
		schema: 1,
		driver: basename(process.argv[1]),
		work_dir: work,
		data_root: dataRoot,
		sync_root: dataRoot,
		base_url: baseUrl,
		server_id: serverId,
		project_id: projectId,
		version,
		zip_path: zipPath,
		zip_sha256: sha256(zip.bytes),
		manifest_sha256: sha256(manifestResp.bytes),
		levels: {
			a: { uuid: levelIds.a, campaign_id: "p0_level_a", index: 0, source: "" },
			b: { uuid: levelIds.b, campaign_id: "p0_level_b", index: 1, source: "" },
		},
		entry_path: manifest.entry.path,
		file_sha256: fileSha,
		images: Object.fromEntries(
			imageSpecs.map((spec) => [spec.id, { sha256: images[spec.id].sha256, sheet: "16x4 四方向" }]),
		),
		buildings: {
			a: { exclusive_asset: "a.exclusive", x: 2, y: 2 },
			shared: { asset: "shared.banner", x: 1, y: 0 },
			mutation: { asset: "a.exclusive.v2", x: 1, y: 2 },
		},
		store_dir: join(work, "campaign_saves"),
	}
	// 以发布入口文档为准回填每关 source 路径（不靠序号约定）。
	for (const level of entryJson.levels) {
		const key = level.id === "p0_level_a" ? "a" : "b"
		baseline.levels[key].source = String(level.source)
	}
	expect(Boolean(baseline.levels.a.source) && Boolean(baseline.levels.b.source), "入口文档缺少关卡 source 路径")

	const baselinePath = join(work, "baseline.json")
	writeFileSync(baselinePath, JSON.stringify(baseline, null, "\t"))
	return { baseline, baselinePath, images, releasesRoot }
}

// ============================================================================
// 主流程
// ============================================================================
async function main() {
	console.log("[driver] Godot: %s", GODOT_BIN ?? "(未找到)")
	const work = mkdtempSync(join(tmpdir(), "p0-baseline-"))
	const dataRoot = join(work, "data")
	mkdirSync(dataRoot, { recursive: true })
	console.log("[driver] 工作目录: %s", work)
	let server
	try {
		server = startServer(join(dataRoot, "projects.json"), GAME_ROOT)
		const baseUrl = await server.ready
		console.log("[driver] game-archive 服务: %s", baseUrl)
		await waitForCatalog(baseUrl)

		const { baseline, baselinePath, images, releasesRoot } = await buildFixture(baseUrl, work, dataRoot)
		console.log(
			"[driver] 夹具就绪: project=%s server=%s version=%s levels=%s",
			baseline.project_id,
			baseline.server_id,
			baseline.version,
			JSON.stringify(baseline.levels),
		)

		// ---- phase 1：三来源对拍 + live 出征存中断 ----
		let phase1 = { code: 0, output: "", ok: false }
		if (PHASE_ONLY !== "2") {
			phase1 = runGodotPhase(work, 1, baselinePath)
			console.log("[driver] Godot phase1 退出码: %s（log: %s）", phase1.code, join(work, "godot_phase1.log"))
			expect(phase1.ok, `phase 1 契约失败（exit=${phase1.code}），详见 ${join(work, "godot_phase1.log")}`)
			expect(existsSync(join(work, "phase1_state.json")), "phase 1 未写出 phase1_state.json")
		}

		// ---- 改 A 的地图草稿并保存（live 原子重建；数字版本不动） ----
		const projectId = baseline.project_id
		const levels = await requestJson(baseUrl, "GET", `/api/v1/projects/${projectId}/levels`)
		expect(levels.status === 200, `读取关卡列表失败：HTTP ${levels.status}`)
		const levelA = (levels.body.levels ?? []).find((level) => level.id === baseline.levels.a.uuid)
		expect(Boolean(levelA), "关卡列表缺少基准关A")
		if (!levelA) throw new Error("无法继续：找不到关卡 A")
		const mapResponse = await requestJson(baseUrl, "GET", `/api/v1/projects/${projectId}/maps/${levelA.mapId}`)
		expect(mapResponse.status === 200, `读取地图 A 草稿失败：HTTP ${mapResponse.status}`)
		const mapDoc = mapResponse.body.document
		const tower = mapDoc.buildings.find((building) => building.instance_id === "exclusive_tower")
		expect(Boolean(tower), "地图 A 草稿缺少独占建筑")
		tower.asset_id = "a.exclusive.v2"
		tower.x = baseline.buildings.mutation.x
		tower.y = baseline.buildings.mutation.y
		delete mapDoc.user_assets["a.exclusive"]
		mapDoc.user_assets["a.exclusive.v2"] = {
			id: "a.exclusive.v2",
			kind: "building",
			name: images["a.exclusive.v2"].name,
			image: "https://fixtures.invalid/a.exclusive.v2.png",
			sha256: images["a.exclusive.v2"].sha256,
			render: { mode: "full", crop: null, direction_mode: "four_directions", footprint: { w: 1, h: 1 } },
		}
		const saved = await requestJson(baseUrl, "PUT", `/api/v1/projects/${projectId}/maps/${levelA.mapId}`, {
			json: { revision: mapResponse.body.revision, document: mapDoc },
		})
		expect(saved.status === 200, `保存 A 草稿失败：HTTP ${saved.status} ${JSON.stringify(saved.body)}`)

		// ---- 服务端隔离断言：live 得新值，数字版本与共享库保持旧值 ----
		const liveManifest = readJson(join(releasesRoot, projectId, "live", "manifest.json"))
		const liveShas = new Set(liveManifest.files.map((file) => file.sha256))
		expect(liveShas.has(images["a.exclusive.v2"].sha256), "live 清单应包含 A 新图（a.exclusive.v2）")
		expect(!liveShas.has(images["a.exclusive"].sha256), "live 清单不应再引用 A 旧独占图")
		expect(liveShas.has(images["shared.banner"].sha256), "live 清单应仍包含共享图")
		const v1Manifest = readJson(join(releasesRoot, projectId, "releases", baseline.version, "manifest.json"))
		const v1Shas = new Set(v1Manifest.files.map((file) => file.sha256))
		expect(v1Shas.has(images["a.exclusive"].sha256), "数字版本 v1 应仍包含 A 旧独占图")
		expect(!v1Shas.has(images["a.exclusive.v2"].sha256), "数字版本 v1 不应包含草稿新图")
		expect(v1Shas.has(images["shared.banner"].sha256), "数字版本 v1 应仍包含共享图")
		for (const [path, sha] of Object.entries(baseline.file_sha256)) {
			const current = v1Manifest.files.find((file) => file.path === path)
			expect(Boolean(current) && current.sha256 === sha, `数字版本 v1 文件被改动：${path}`)
		}
		const draftBlob = await requestBytes(baseUrl, `/api/v1/blobs/${images["a.exclusive.v2"].sha256}`)
		expect(draftBlob.status === 404, `草稿独占字节不应进入共享 blob 库（HTTP ${draftBlob.status}）`)
		const zipAgain = await requestBytes(baseUrl, `/api/v1/catalog/${projectId}/releases/${baseline.version}/package.zip`)
		expect(sha256(zipAgain.bytes) === baseline.zip_sha256, "改草稿后 ZIP 字节应保持不变（不可变发布）")
		const manifestAgain = await requestBytes(baseUrl, `/api/v1/catalog/${projectId}/releases/${baseline.version}/manifest`)
		expect(
			sha256(manifestAgain.bytes) === baseline.manifest_sha256,
			`改草稿后 HTTP 发布清单应保持不变（${sha256(manifestAgain.bytes)} vs ${baseline.manifest_sha256}）`,
		)

		// ---- phase 2：live/数字隔离 + 续战恢复 ----
		let phase2 = { code: 0, output: "", ok: false }
		if (PHASE_ONLY !== "1") {
			phase2 = runGodotPhase(work, 2, baselinePath)
			console.log("[driver] Godot phase2 退出码: %s（log: %s）", phase2.code, join(work, "godot_phase2.log"))
			expect(phase2.ok, `phase 2 契约失败（exit=${phase2.code}），详见 ${join(work, "godot_phase2.log")}`)
		}

		// ---- 基准台账输出（哈希记录 + 命令 + 退出码） ----
		const report = {
			ok: failures.length === 0,
			server_id: baseline.server_id,
			project_id: baseline.project_id,
			version: baseline.version,
			levels: baseline.levels,
			commands: [
				{ cmd: "node tools/sdk_content_baseline_driver.mjs", phase1_exit: phase1.code, phase2_exit: phase2.code },
				{ cmd: `${GODOT_BIN ?? "godot"} --headless --path game --script ${CONTRACT_SCRIPT}`, phase: "1+2 (env STUDIO_BASELINE_*)" },
			],
			hashes: {
				images: Object.fromEntries(Object.entries(baseline.images).map(([id, meta]) => [id, meta.sha256])),
				files: baseline.file_sha256,
				zip: baseline.zip_sha256,
				manifest_v1: baseline.manifest_sha256,
			},
			failures: failures.slice(),
		}
		writeFileSync(join(work, "baseline_report.json"), JSON.stringify(report, null, "\t"))
		console.log("BASELINE_JSON " + JSON.stringify(report))

		if (failures.length > 0) {
			console.error(`P0_BASELINE_FAIL (${failures.length})`)
			process.exitCode = 1
		} else {
			console.log("P0_BASELINE_OK")
			process.exitCode = 0
		}
	} catch (error) {
		console.error(`FAIL: 驱动异常：${error instanceof Error ? error.stack : String(error)}`)
		if (server?.output) console.error(server.output().slice(-4000))
		console.error("P0_BASELINE_FAIL (driver)")
		process.exitCode = 1
	} finally {
		if (server?.child) {
			server.child.kill("SIGTERM")
			await new Promise((sleep) => setTimeout(sleep, 200))
			if (server.child.exitCode === null) server.child.kill("SIGKILL")
		}
		if (process.exitCode === 0 && !KEEP) {
			rmSync(work, { recursive: true, force: true })
			console.log("[driver] 工作目录已清理（--keep 可保留）")
		} else {
			console.log("[driver] 工作目录保留: %s", work)
		}
	}
}

// 直接执行时才跑主流程；被 import 复用（sdk_battle_hot_reload_driver 等）时只取工具函数。
const isCliEntry = (() => {
	const entry = process.argv[1]
	if (!entry) return false
	try {
		return resolve(entry) === fileURLToPath(import.meta.url)
	} catch {
		return false
	}
})()
if (isCliEntry) await main()
