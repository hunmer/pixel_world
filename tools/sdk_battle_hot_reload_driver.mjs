#!/usr/bin/env node
// sdk_battle_hot_reload_driver.mjs — P3 战场热更端到端驱动（docs/plans/godot_content_sdk.md §五）。
//
// 编排一个「纯磁盘 live 视图」夹具 + 一个长驻 Godot「战斗进程」（不依赖 Node 发布/REST）：
//   1. 磁盘夹具：仿 game-archive 服务器落盘布局（battle_live_session_contract 同一契约）：
//      data/projects.json + data/releases/server.json + releases/<pid>/catalog.json +
//      固定数字版 releases/1（字节进共享扁平库 releases/blobs/<sha>）+
//      live 视图 releases/<pid>/live（字节进 live 私有库 live/blobs/<sha>）；
//   2. Godot 探针 res://tools/battle_hot_reload_probe.gd：StudioLocalSync(live) →
//      open_studio_campaign → create_profile → prepare_battle（出征前快照），
//      挂真实 BattleHotReload 控制器 + 真实 StudioLiveWatcher（仅调小轮询间隔）；
//   3. 驱动在「战斗进行中」（探针存活 = 进程不变）通过控制文件握手推进验收，
//      每次编辑 = 直写新字节进 live 私有库 + 原子重写 live/manifest.json
//      （模拟服务器保存后原子重建，见 server/live-sync.mjs 同一行为）：
//      - go1：改 A 地形（森林移格）+ 敌位 + 同 ID 新图（a.exclusive 换字节）
//        → 探针等 watcher changed → apply_candidate → 断言 SceneArgs 新章、
//        旧 token 存档/结算被拒、新 token 可用 → applied1；
//      - go2：删除 live 字节（内容损坏注入）→ 探针 apply 被拒（旧局保留可存档）
//        → rejected2 → 驱动恢复字节 → restored2 → 探针重试 apply 成功 → applied2；
//      - go3：连改 20 次草稿（每次原子重写 manifest）→ 探针等 settle 去抖
//        汇成一次 reload → apply 成功、无弹窗/监听器孤儿 → applied3；
//   4. 探针最终结算新 token（win）并断言结算后 live 视图清空，输出
//      BATTLE_HOT_RELOAD_PROBE_OK 标记；驱动转发探针检查数并输出
//      SDK_BATTLE_HOT_RELOAD_DRIVER_OK。
// 用法：node tools/sdk_battle_hot_reload_driver.mjs [--godot <godot 可执行文件>] [--keep]
// 退出码：0 = 全绿；1 = 任一断言失败。

import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { GAME_ROOT, sha256, solidPng } from "./sdk_content_baseline_driver.mjs"

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)))
const PROBE_SCRIPT = "res://tools/battle_hot_reload_probe.gd"
const LEVEL_A = "p0_level_a"
const LEVEL_B = "p0_level_b"
const KEEP = process.argv.includes("--keep")

// ---- 夹具固定身份（确定性；布局契约见 studio_local_sync.gd / battle_live_session_contract.gd） ----
const PID = "3105c6be-9c71-4f37-88a9-6d0a41b1e5f3"
const SERVER_ID = "8f3b9f4e-2a5f-4a31-9c0a-31f5c3e6f2b6"
const LEVEL_A_UUID = "b0a90b1f-2d3e-42b8-ba1a-a2b2c4a1e5f1"
const LEVEL_B_UUID = "e5c011d2-2a14-4f78-b5d6-2a1b4d5e7a3a"
const MAP_A_UUID = "9f2c8a44-6f3a-4c31-b9a7-7f1e3a5d8b20"
const MAP_B_UUID = "44a6e1e7-8b3d-4f95-a6c7-0e5b8d2f4a67"
const NOW = "2026-12-14T08:00:00.000Z"
const REQUIRES = ["battlefield.b2.v1", "builtin.content.v1", "campaign.v1", "user_assets.v1"]

const GODOT_BIN = (() => {
	const args = process.argv.slice(2)
	for (let i = 0; i < args.length; i += 1) {
		if (args[i] === "--godot" && args[i + 1]) return resolve(args[i + 1])
	}
	if (process.env.GODOT_BIN) return process.env.GODOT_BIN
	// PATH 无 godot 时退回常见安装位置（本机 macOS App 形态 / Windows 官方目录）。
	for (const candidate of ["/Applications/Godot.app/Contents/MacOS/Godot", "D:/Godot/Godot_v4.7.2-stable_win64.exe"]) {
		if (existsSync(candidate)) return candidate
	}
	return "godot"
})()

const failures = []
let checks = 0
function check(condition, message) {
	checks += 1
	if (!condition) {
		failures.push(message)
		console.error(`SDK_BATTLE_HOT_RELOAD_DRIVER_FAIL: ${message}`)
	}
}

function withTimeout(promise, ms, label) {
	let timer
	return Promise.race([
		promise,
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error(`${label} 超时 ${ms}ms`)), ms)
		}),
	]).finally(() => clearTimeout(timer))
}

async function waitMarker(controlDir, name, probe, ms, label) {
	const path = join(controlDir, name)
	const deadline = Date.now() + ms
	while (Date.now() < deadline) {
		if (existsSync(path)) return readJson(path)
		if (probe.child.exitCode !== null) {
			throw new Error(`${label}：探针提前退出（code=${probe.child.exitCode}${probe.child.signalCode ? `/${probe.child.signalCode}` : ""}），输出尾部：\n${probe.getOutput().slice(-1600)}`)
		}
		if (probe.child.signalCode) {
			throw new Error(`${label}：探针被信号终止（${probe.child.signalCode}），输出尾部：\n${probe.getOutput().slice(-1600)}`)
		}
		await new Promise((wake) => setTimeout(wake, 100))
	}
	throw new Error(`${label}：等待标记 ${name} 超时 ${ms}ms，探针输出尾部：\n${probe.getOutput().slice(-1600)}`)
}

function writeMarker(controlDir, name, payload) {
	// 原子写：探针按帧轮询 file_exists，非原子写会在空文件窗口读到半截 JSON。
	const finalPath = join(controlDir, name)
	const tmpPath = `${finalPath}.tmp`
	writeFileSync(tmpPath, JSON.stringify(payload ?? {}, null, "\t"))
	renameSync(tmpPath, finalPath)
}

function readJson(path) {
	return JSON.parse(readFileSync(path, "utf8"))
}

/// 长驻 Godot 探针：控制文件握手（写 godot_ready，随后按 go1/go2/restored2/go3 推进）。
function startProbe(env) {
	const child = spawn(GODOT_BIN, ["--headless", "--path", GAME_ROOT, "--script", PROBE_SCRIPT], {
		cwd: REPO_ROOT,
		env: { ...process.env, ...env },
		stdio: ["ignore", "pipe", "pipe"],
	})
	let text = ""
	child.stdout.setEncoding("utf8")
	child.stderr.setEncoding("utf8")
	child.stdout.on("data", (chunk) => (text += chunk))
	child.stderr.on("data", (chunk) => (text += chunk))
	const getOutput = () => text
	// 等 close 而不是 exit：exit 可能在 stdout 送达前触发导致截断。
	const closed = withTimeout(once(child, "close"), 600000, "热更探针退出")
	return { child, getOutput, closed }
}

// ============================================================
// 磁盘夹具：纯 fs 直写服务器布局（无服务器进程、无 REST 发布）
// ============================================================

/// 素材图片（solidPng 16x4 四方向建筑；与 P0 基准夹具同一生成器）。
function buildImages() {
	const specs = [
		{ id: "a.exclusive", name: "A 独占哨塔", rgb: [255, 64, 64] },
		{ id: "b.exclusive", name: "B 独占石碑", rgb: [64, 96, 255] },
		{ id: "shared.banner", name: "共享战旗", rgb: [64, 200, 96] },
	]
	const images = {}
	for (const spec of specs) {
		const bytes = solidPng(4, spec.rgb)
		images[spec.id] = { id: spec.id, name: spec.name, bytes, sha256: sha256(bytes) }
	}
	return images
}

/// 素材描述符（与网页编辑器/P0 发布产物同构；chapter.user_assets 与 assets/library.json
/// 必须逐字段一致——studio_release_assets.validate 会做整字典相等比对）。
function assetDescriptor(image) {
	return {
		id: image.id,
		kind: "building",
		name: image.name,
		image: `https://fixtures.invalid/${image.id}.png`,
		render: { mode: "full", crop: null, direction_mode: "four_directions", footprint: { w: 1, h: 1 } },
		sha256: image.sha256,
		bytes: image.bytes.length,
		width: 16,
		height: 4,
	}
}

/// 战场文档（battlefield 契约；user_assets = 项目全量素材库，与真实服务器发布产物一致）。
function mapDocument(sourceId, name, exclusiveAssetId, assets, extra) {
	const document = {
		id: sourceId,
		name,
		rows: ["....", "....", "....", "..f."],
		playerUnits: [{ class: "swordsman", name: "基准队长", level: 3, x: 0, y: 1 }],
		enemyUnits: [{ class: "berserker", name: "血斧守卫", level: 3, x: 2, y: 1 }],
		buildings: [
			{ instance_id: "exclusive_tower", asset_id: exclusiveAssetId, x: 2, y: 2, rotation: 0 },
			{ instance_id: "shared_flag", asset_id: "shared.banner", x: 1, y: 0, rotation: 0 },
		],
		user_assets: userAssets(assets),
	}
	return { ...document, ...extra }
}

/// 关卡 user_assets 快照：全量素材（与 library.json 同源构造，保证逐字段相等）。
function userAssets(assets) {
	const out = {}
	for (const image of [assets.a, assets.b, assets.shared]) {
		out[image.id] = assetDescriptor(image)
	}
	return out
}

/// assets/library.json（素材注册表；user_assets.v1 必需文件）。
function libraryBytes(assets) {
	return jsonBuffer({
		version: 1,
		updated_ms: 1797218404000,
		settings: {},
		assets: [assets.a, assets.b, assets.shared].map((image) => assetDescriptor(image)),
	})
}

/// 战役入口文档（无 content 键 → requires 不含 project_content.v1 → 走内置规则内容）。
function campaignDocument() {
	const text = JSON.stringify({
		version: 1,
		levels: [
			{ index: 0, id: LEVEL_A, name: "基准关A", source: "campaign/levels/1.json" },
			{ index: 1, id: LEVEL_B, name: "基准关B", source: "campaign/levels/2.json" },
		],
		rewards: {},
	})
	return Buffer.from(text, "utf8")
}

function jsonBuffer(value) {
	return Buffer.from(JSON.stringify(value), "utf8")
}

function fileRow(path, bytes, mediaType = "application/json") {
	return { path, sha256: sha256(bytes), size: bytes.length, mediaType }
}

/// manifest.files 的素材字节行（真实服务器布局：blobs/<sha前2>/<sha>，字节实际落扁平库）。
function imageRow(image) {
	return {
		path: `blobs/${image.sha256.slice(0, 2)}/${image.sha256}`,
		sha256: image.sha256,
		size: image.bytes.length,
		mediaType: "application/octet-stream",
	}
}

/// 构造 live/数字版 manifest（结构校验与身份核对见 studio_local_sync._read_manifest）。
/// assets = {a, b, shared} 当前素材集；素材行 + assets/library.json 与关卡 user_assets 同源。
function buildManifest({ version, draftRevision, levelABytes, levelBBytes, assets, mapRevisionA }) {
	const campaign = campaignDocument()
	const images = [assets.a, assets.b, assets.shared]
	return {
		schemaVersion: 1,
		projectId: PID,
		version,
		draftRevision,
		requires: REQUIRES.slice(),
		entry: { kind: "campaign", path: "campaign/campaign.json" },
		levels: [
			{
				levelId: LEVEL_A_UUID, campaignId: LEVEL_A, levelRevision: 1,
				mapId: MAP_A_UUID, mapRevision: mapRevisionA,
				path: "campaign/levels/1.json", id: LEVEL_A, name: "基准关A",
			},
			{
				levelId: LEVEL_B_UUID, campaignId: LEVEL_B, levelRevision: 1,
				mapId: MAP_B_UUID, mapRevision: 1,
				path: "campaign/levels/2.json", id: LEVEL_B, name: "基准关B",
			},
		],
		files: [
			fileRow("campaign/campaign.json", campaign),
			fileRow("campaign/levels/1.json", levelABytes),
			fileRow("campaign/levels/2.json", levelBBytes),
			fileRow("assets/library.json", libraryBytes(assets)),
			...images.map((image) => imageRow(image)),
		],
	}
}

function writeAtomic(path, bytes) {
	const tmp = `${path}.tmp`
	writeFileSync(tmp, bytes)
	renameSync(tmp, path)
}

async function main() {
	check(GODOT_BIN.length > 0, "Godot 可执行文件已提供（--godot 或 GODOT_BIN）")
	console.log("[hot-reload driver] Godot: %s", GODOT_BIN)
	const work = await mkdtemp(join(tmpdir(), "p3-hotreload-"))
	const dataRoot = join(work, "data")
	const controlDir = join(work, "control")
	await mkdir(dataRoot, { recursive: true })
	await mkdir(controlDir, { recursive: true })
	console.log("[hot-reload driver] 工作目录: %s", work)
	const releasesRoot = join(dataRoot, "releases")
	const projectRoot = join(releasesRoot, PID)
	const liveDir = join(projectRoot, "live")
	const sharedBlobs = join(releasesRoot, "blobs")
	const liveBlobs = join(liveDir, "blobs")
	let probe
	try {
		// ---- 夹具：纯磁盘服务器布局（battle_live_session 同一契约，零 Node 发布） ----
		const images = buildImages()
		const initialAssets = { a: images["a.exclusive"], b: images["b.exclusive"], shared: images["shared.banner"] }
		const levelABytes = jsonBuffer(mapDocument("p0_map_a", "基准战场A", "a.exclusive", initialAssets))
		const levelBBytes = jsonBuffer(mapDocument("p0_map_b", "基准战场B", "b.exclusive", initialAssets))
		// 当前素材集（go1 后 a 换 v2 字节；level/library/manifest 全部从它派生）。
		let assets = { ...initialAssets }

		await mkdir(join(projectRoot, "releases", "1"), { recursive: true })
		await mkdir(sharedBlobs, { recursive: true })
		await mkdir(liveBlobs, { recursive: true })

		writeFileSync(join(dataRoot, "projects.json"), JSON.stringify({
			version: 1,
			users: [],
			projects: [{ id: PID, name: "P3 战场热更战役", description: "sdk_battle_hot_reload_driver 磁盘夹具", createdAt: NOW, updatedAt: NOW }],
		}, null, "\t"))
		writeFileSync(join(releasesRoot, "server.json"), JSON.stringify({ id: SERVER_ID, createdAt: NOW }, null, "\t"))

		// 固定数字版 v1：字节进共享扁平库；live 初代：字节进 live 私有库。
		const v1Manifest = buildManifest({ version: "1", draftRevision: 1, levelABytes, levelBBytes, assets: initialAssets, mapRevisionA: 1 })
		for (const file of v1Manifest.files) {
			const bytes = file.path.startsWith("blobs/")
				? [initialAssets.a, initialAssets.b, initialAssets.shared].find((image) => image.sha256 === file.sha256).bytes
				: file.path === "campaign/campaign.json" ? campaignDocument()
					: file.path === "campaign/levels/1.json" ? levelABytes
						: file.path === "campaign/levels/2.json" ? levelBBytes : libraryBytes(initialAssets)
			writeFileSync(join(sharedBlobs, file.sha256), bytes)
		}
		writeFileSync(join(projectRoot, "releases", "1", "manifest.json"), JSON.stringify(v1Manifest, null, "\t"))
		writeFileSync(join(projectRoot, "catalog.json"), JSON.stringify({
			projectId: PID,
			nextVersion: 2,
			recommendedVersion: "1",
			releases: { "1": { kind: "campaign", levels: v1Manifest.levels.slice(), createdAt: NOW } },
		}, null, "\t"))

		const initialLiveManifest = buildManifest({ version: "live", draftRevision: 1, levelABytes, levelBBytes, assets: initialAssets, mapRevisionA: 1 })
		for (const file of initialLiveManifest.files) {
			const bytes = file.path.startsWith("blobs/")
				? [initialAssets.a, initialAssets.b, initialAssets.shared].find((image) => image.sha256 === file.sha256).bytes
				: file.path === "campaign/campaign.json" ? campaignDocument()
					: file.path === "campaign/levels/1.json" ? levelABytes
						: file.path === "campaign/levels/2.json" ? levelBBytes : libraryBytes(initialAssets)
			writeFileSync(join(liveBlobs, file.sha256), bytes)
		}
		writeFileSync(join(liveDir, "manifest.json"), JSON.stringify(initialLiveManifest, null, "\t"))
		console.log("[hot-reload driver] 磁盘夹具就绪（无服务器进程）：%s", dataRoot)

		// ---- 基准记录（供契约与人工复核的哈希台账） ----
		const baseline = {
			schema: 1,
			driver: basename(process.argv[1]),
			work_dir: work,
			data_root: dataRoot,
			sync_root: dataRoot,
			server_id: SERVER_ID,
			project_id: PID,
			version: "1",
			levels: {
				a: { uuid: LEVEL_A_UUID, campaign_id: LEVEL_A, index: 0, source: "campaign/levels/1.json" },
				b: { uuid: LEVEL_B_UUID, campaign_id: LEVEL_B, index: 1, source: "campaign/levels/2.json" },
			},
			entry_path: "campaign/campaign.json",
			file_sha256: Object.fromEntries(v1Manifest.files.map((file) => [file.path, file.sha256])),
		}
		const baselinePath = join(work, "baseline.json")
		writeFileSync(baselinePath, JSON.stringify(baseline, null, "\t"))

		// ---- live 视图换代：写新字节进私有库 + 原子重写 manifest（模拟服务器保存后原子重建） ----
		// assets 变量即当前素材集（go1 后 a.exclusive 已换 v2 字节）；
		// 每代重建两份关卡文档 + library.json，保证 user_assets 与素材库逐字段一致。
		let draftRevision = 1
		let mapRevisionA = 1
		function serveLiveGeneration(levelAExtra) {
			draftRevision += 1
			mapRevisionA += 1
			const levelA = mapDocument("p0_map_a", "基准战场A", "a.exclusive", assets, levelAExtra)
			const levelB = mapDocument("p0_map_b", "基准战场B", "b.exclusive", assets)
			const levelABytes = jsonBuffer(levelA)
			const levelBBytes = jsonBuffer(levelB)
			for (const image of [assets.a, assets.b, assets.shared]) {
				writeFileSync(join(liveBlobs, image.sha256), image.bytes)
			}
			writeFileSync(join(liveBlobs, sha256(levelABytes)), levelABytes)
			writeFileSync(join(liveBlobs, sha256(levelBBytes)), levelBBytes)
			writeFileSync(join(liveBlobs, sha256(libraryBytes(assets))), libraryBytes(assets))
			const manifest = buildManifest({ version: "live", draftRevision, levelABytes, levelBBytes, assets, mapRevisionA })
			writeAtomic(join(liveDir, "manifest.json"), jsonBuffer(manifest))
			return manifest
		}

		// ---- 同 ID 新图：a.exclusive 换字节（16x4 四方向不变，sha 变化） ----
		const v2Bytes = solidPng(4, [255, 128, 0])
		const v2Sha = sha256(v2Bytes)
		const v2Image = { id: "a.exclusive", name: "A 独占哨塔", bytes: v2Bytes, sha256: v2Sha }
		assets = { ...assets, a: v2Image }

		// ---- 长驻探针（= 战斗进程，验收「进程不变」） ----
		const mutationsPath = join(controlDir, "mutations.json")
		probe = startProbe({
			STUDIO_HOT_SYNC_ROOT: dataRoot,
			STUDIO_HOT_CONTROL_DIR: controlDir,
			STUDIO_HOT_PROJECT_ID: PID,
			STUDIO_HOT_LEVEL_A: LEVEL_A,
			STUDIO_HOT_MUTATIONS: mutationsPath,
			STUDIO_HOT_BASELINE: baselinePath,
		})
		const phase1 = await waitMarker(controlDir, "godot_ready", probe, 60000, "探针就绪")
		check(Boolean(phase1.token0), "探针上报出征 token")
		check(phase1.watcher_active === true, "探针内真实 watcher 已激活")

		// ---- go1：地形 + 散位 + 同 ID 新图（assets.a 已换 v2） ----
		serveLiveGeneration({
			rows: ["....", "....", "....", ".f.."], // 森林 (2,3)→(1,3)
			enemyUnits: [{ class: "berserker", name: "血斧守卫", level: 3, x: 3, y: 1 }],
		})
		writeFileSync(mutationsPath, JSON.stringify({
			v1: { image_sha: v2Sha, enemy_x: 3, forest_x: 1, forest_y: 3, forest_from_x: 2 },
		}, null, "\t"))
		writeMarker(controlDir, "go1", { go: 1 })
		const applied1 = await waitMarker(controlDir, "applied1", probe, 90000, "热更应用（go1）")
		check(applied1.ok === true, "探针 apply #1 成功上报")
		check(applied1.token !== phase1.token0, "探针 apply #1 已换新 token")

		// ---- go2：v2 变更先产生候选 → 删 live 字节（内容损坏注入）→ 拒绝并保旧局 → 恢复 → 重试成功 ----
		await waitMarker(controlDir, "ready2", probe, 30000, "阶段2探针就绪")
		serveLiveGeneration({
			rows: ["....", "....", "....", ".f.."],
			enemyUnits: [{ class: "berserker", name: "血斧守卫", level: 3, x: 1, y: 1 }], // v2：敌位再挪（相对 v1 的 3）
		})
		await waitMarker(controlDir, "candidate2", probe, 60000, "阶段2候选产生")
		const brokenPath = join(liveBlobs, v2Sha)
		check(existsSync(brokenPath), "定位 live 私有库新图字节路径")
		if (!existsSync(brokenPath)) throw new Error("无法继续：找不到待删除的 live 字节")
		const backupBytes = readFileSync(brokenPath)
		rmSync(brokenPath)
		writeMarker(controlDir, "go2", { deleted: v2Sha })
		const rejected2 = await waitMarker(controlDir, "rejected2", probe, 60000, "损坏注入被拒")
		check(rejected2.rejected === true, "探针 apply #2 在内容损坏时被拒")
		check(rejected2.old_battle_saved === true, "被拒后旧局仍可存档（原局保留）")
		writeFileSync(brokenPath, backupBytes)
		writeMarker(controlDir, "restored2", { restored: true })
		const applied2 = await waitMarker(controlDir, "applied2", probe, 60000, "恢复后重试应用")
		check(applied2.ok === true, "探针 apply #2 重试成功")

		// ---- go3：连改 20 次草稿（每次原子重写 manifest；敌位循环 3→2→1→2，终值 2；避开玩家 (0,1)） ----
		await waitMarker(controlDir, "ready3", probe, 30000, "阶段3探针就绪")
		const enemyCycle = [3, 2, 1, 2]
		let finalEnemyX = 3
		for (let i = 1; i <= 20; i += 1) {
			finalEnemyX = enemyCycle[(i - 1) % 4]
			serveLiveGeneration({
				rows: ["....", "....", "....", ".f.."],
				enemyUnits: [{ class: "berserker", name: "血斧守卫", level: 3, x: finalEnemyX, y: 1 }],
			})
		}
		const mutations = readJson(mutationsPath)
		mutations.v3 = { enemy_x: finalEnemyX, count: 20 }
		mutations.v4 = { count: 20 }
		writeFileSync(mutationsPath, JSON.stringify(mutations, null, "\t"))
		writeMarker(controlDir, "go3", { go: 3 })
		const applied3 = await waitMarker(controlDir, "applied3", probe, 120000, "连改 20 次后应用")
		check(applied3.ok === true, "探针 apply #3 成功（20 连改后；弹窗/监听孤儿由探针内部断言）")

		// ---- 阶段 4（计划 §五第 4 点）：20 次逐次换场应用（交替两代合法快照，每次握手一换） ----
		await waitMarker(controlDir, "ready4", probe, 60000, "阶段4探针就绪")
		for (let i = 1; i <= 20; i += 1) {
			// 交替两代：敌位 1↔2 摆动（均避开玩家 (0,1)），指纹逐次必变。
			serveLiveGeneration({
				rows: ["....", "....", "....", ".f.."],
				enemyUnits: [{ class: "berserker", name: "血斧守卫", level: 3, x: (i % 2 === 1) ? 1 : 2, y: 1 }],
			})
			const applied4 = await waitMarker(controlDir, `applied4_${i}`, probe, 120000, `阶段4第 ${i} 次换场`)
			check(applied4.ok === true, `阶段4第 ${i} 次换场成功（token=${applied4.token ?? "?"}）`)
		}

		// ---- 探针收尾：结算新 token + live 视图清空 ----
		const [code, signal] = await probe.closed
		const output = probe.getOutput()
		writeFileSync(join(work, "probe_output.log"), output)
		const probeOk = code === 0 && !signal
			&& output.includes("BATTLE_HOT_RELOAD_PROBE_OK")
			&& !output.includes("HOTRELOAD_FAIL:")
			&& !output.includes("SCRIPT ERROR")
		check(probeOk, `探针全绿（exit=${code}${signal ? `/${signal}` : ""}）；输出尾部：\n${output.slice(-1200)}`)
		const checkMatch = output.match(/BATTLE_HOT_RELOAD_PROBE_OK checks=(\d+)/)
		if (checkMatch) checks += Number(checkMatch[1])
		const settle = existsSync(join(controlDir, "settled3"))
		check(settle, "探针已用新 token 结算（settled3 标记）")

		const report = {
			ok: failures.length === 0,
			work_dir: KEEP ? work : "(cleaned)",
			project_id: PID,
			server_id: SERVER_ID,
			level_a: LEVEL_A,
			live_generations: draftRevision,
			images: { same_id_swap: { asset: "a.exclusive", sha256: v2Sha } },
			driver_checks: checks,
			failures: failures.slice(),
		}
		writeFileSync(join(work, "hot_reload_report.json"), JSON.stringify(report, null, "\t"))
		console.log("HOT_RELOAD_DRIVER_JSON " + JSON.stringify(report))
		if (failures.length > 0) {
			console.error(`SDK_BATTLE_HOT_RELOAD_DRIVER_FAIL (${failures.length})`)
			process.exitCode = 1
		} else {
			console.log("SDK_BATTLE_HOT_RELOAD_DRIVER_OK")
			process.exitCode = 0
		}
	} catch (error) {
		console.error(`FAIL: 驱动异常：${error instanceof Error ? error.stack : String(error)}`)
		if (probe && probe.getOutput()) console.error(probe.getOutput().slice(-2000))
		console.error("SDK_BATTLE_HOT_RELOAD_DRIVER_FAIL (driver)")
		process.exitCode = 1
	} finally {
		if (probe && probe.child.exitCode === null) {
			probe.child.kill("SIGTERM")
			await new Promise((sleep) => setTimeout(sleep, 200))
			if (probe.child.exitCode === null) probe.child.kill("SIGKILL")
		}
		if (process.exitCode === 0 && !KEEP) {
			await rm(work, { recursive: true, force: true })
			console.log("[hot-reload driver] 工作目录已清理（--keep 可保留）")
		} else {
			console.log("[hot-reload driver] 工作目录保留: %s", work)
		}
	}
}

await main()
