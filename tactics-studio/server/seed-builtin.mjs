// seed-builtin.mjs — 内置战棋内容播种（固定 UUID 档案，可恢复）。
// 职责：服务启动后把游戏仓库 data/ 的内置战场（8 张）与战役（6 关）经生产
// HTTP 路由迁入一个固定 UUID 档案，服务器保持内容单一权威。
// 播种幂等且可恢复：不整体跳过，而是逐项核对（素材/地图/关卡/发布）——
// 已存在的项不覆盖（用户编辑优先），缺失的项补齐（进程中断后重跑即恢复）。
// 建筑、角色图集读自服务端 seed/content；地皮读 Godot 导出的方块预览，
// 植物沿用游戏编辑器共享的 tiles 贴图。描述符与真实字节均入库，image 为来源标识。
// 地皮/植物补成可摆放素材；不会回写旧地图原生地形或装饰引用。
// 角色档案（profile）同样播种：语音集读 gameRoot 的 voice_registry.json（样本
// 语音），头像与表情集从 64px 精灵图切姿态帧（与 character_sheet.gd 的
// POSE_CELLS 对齐）；槽位已有用户版本（哈希不同）不覆盖，与素材同幂等策略。
// 稳定关卡 ID：战役发布带 campaignLevelIds（= data/campaign.json 的源关卡 ID，
// 如 plains_skirmish），新档案的存档/进度引用不随发布版本漂移；已存在的发布
// 不重发（旧档案的 UUID 关卡 ID 已被存档引用，改 ID 会孤儿化玩家进度）。
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { readSeedPlaceables } from "./seed-placeables.mjs"
import { decodePngToRgba, encodeRgbaPng } from "./thumbnails.mjs"

/** 固定档案 ID：本机与 Godot 客户端（默认选档）共用同一字面量。 */
export const FIXED_PROJECT_ID = "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"

export const FIXED_PROJECT_NAME = "内置战棋内容"

export const FIXED_PROJECT_DESCRIPTION =
	"从游戏内置战棋内容迁移的固定档案：8 张战场地图与 6 关战役，含地皮、植物、建筑与角色素材。Godot 工作室入口默认选择本档案做本地同步。"

/** 战场 JSON 目录（相对游戏仓库根）。 */
const BATTLEFIELDS_DIR = "data/battlefields"
/** 战役关卡定义（相对游戏仓库根）。 */
const CAMPAIGN_FILE = "data/campaign.json"
/** 角色图集目录（相对种子内容根）：目录内全部 PNG 入库（64px 帧格）。 */
const CHARACTER_SHEETS_DIR = "characters/story_cast"
/** 角色半身立绘目录（相对种子内容根）：<id>.png = 角色头像。 */
const CHARACTER_BUSTS_DIR = "characters/busts"
/** 角色表情集目录（相对种子内容根）：<id>.webp = 整张表情集图（profile.expressions.sheet）。 */
const CHARACTER_EXPRESSIONS_DIR = "characters/expressions"
/** 角色三视图目录（相对种子内容根）：<id>.webp = 全身三视图设定图（profile.turnaround）。 */
const CHARACTER_TURNAROUNDS_DIR = "characters/turnarounds"
/** 建筑素材目录（相对种子内容根）：user_assets 描述符 image 的去处。 */
const BUILDING_SHEETS_DIR = "buildings"
/** 种子内容根默认值：服务端自己的内容目录（服务端管理、随仓库走）。 */
const DEFAULT_CONTENT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "seed", "content")
/** 默认额外发布的单战场（带 user_assets 建筑素材，验证素材快照链路）。 */
const SINGLE_SHOWCASE_ID = "building_demo"

/** 角色图集描述符常量：与 scripts/iso/character_sheet.gd 的 64px 帧格语义一致。 */
const CHARACTER_FRAME = 64
/** idle 动作帧：front 立绘行（row 10）整行 6 帧；run：row 7 整行。 */
const CHARACTER_ACTIONS = (frontRow, runRow) => ({
	idle: { frames: Array.from({ length: 6 }, (_, i) => frontRow * 6 + i), fps: 8 },
	run: { frames: Array.from({ length: 6 }, (_, i) => runRow * 6 + i), fps: 10 },
	hurt: { frames: [0] },
	downed: { frames: [4] },
	attack: { frames: [9] },
})

/** 语音注册表（相对游戏仓库根）：characters.<id>.sample = 样本语音 wav 路径。 */
const VOICE_REGISTRY_PATH = "assets/audio/voice/voice_registry.json"
/** 语音字节目录（相对种子内容根）：registry 的 res:// 路径按文件名映射到此目录。 */
const VOICE_DIR = join("audio", "voice")

/**
 * 精灵图姿态帧（列, 行，与 scripts/iso/character_sheet.gd 的 POSE_CELLS
 * 对齐）：头像 / 表情集缺源文件（busts / expressions 目录）时的回退来源。
 */
const PROFILE_POSE_FRAMES = {
	avatar: { col: 0, row: 10, label: "正面立绘" },
	expressions: {
		attack: { col: 3, row: 1, label: "战斗" },
		hurt: { col: 0, row: 0, label: "受伤" },
		downed: { col: 0, row: 4, label: "倒地" },
	},
}

/** 从 64px 精灵图切 (col, row) 帧为独立 PNG；图幅不足该帧返回 null。 */
function cropFramePng(sheetBytes, col, row) {
	const decoded = decodePngToRgbaSafe(sheetBytes)
	if (!decoded) return null
	const { width, height, rgba } = decoded
	const frame = CHARACTER_FRAME
	if (width < (col + 1) * frame || height < (row + 1) * frame) return null
	const cropped = Buffer.alloc(frame * frame * 4)
	for (let y = 0; y < frame; y += 1) {
		const source = ((row * frame + y) * width + col * frame) * 4
		rgba.copy(cropped, y * frame * 4, source, source + frame * 4)
	}
	return encodeRgbaPng(frame, frame, cropped)
}

/** decodePngToRgba 的安全包装：非 PNG / 解码失败返回 null（不抛出到播种路径）。 */
function decodePngToRgbaSafe(bytes) {
	try {
		return decodePngToRgba(bytes)
	} catch {
		return null
	}
}

function isPlainObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value)
}

function readJson(path) {
	const parsed = JSON.parse(readFileSync(path, "utf8"))
	if (!isPlainObject(parsed)) throw new Error(`JSON 必须是对象: ${path}`)
	return parsed
}

/**
 * 建筑素材字节：user_assets 描述符的 image 为历史来源标识（res://assets/buildings/…），
 * 实体字节已迁入种子内容目录，按后缀路径映射（medieval_watchtower/sheet.png →
 * seed/content/buildings/medieval_watchtower/sheet.png），仍校验哈希一致性。
 */
function buildingSheetPath(contentRoot, resUrl) {
	const marker = "res://assets/buildings/"
	if (typeof resUrl !== "string" || !resUrl.startsWith(marker)) {
		throw new Error(`预期内置建筑路径 ${marker}…: ${resUrl}`)
	}
	return join(contentRoot, BUILDING_SHEETS_DIR, resUrl.slice(marker.length))
}

/** 角色描述符 image：纯来源标识（历史 Godot 路径，无运行时字节解析）。 */
function characterImageProvenance(characterId) {
	return `res://assets/characters/story_cast/${characterId}.png`
}

function sha256Of(bytes) {
	return createHash("sha256").update(bytes).digest("hex")
}

/**
 * 经 HTTP 走生产路由播种（逐项核对，可恢复）。参数：
 *   baseUrl      服务基址（如 http://127.0.0.1:4318）
 *   gameRoot     游戏仓库根（读取 data/ 战场与战役 JSON 文档）
 *   contentRoot  建筑、角色素材字节根；默认服务端 seed/content
 *   includePlaceables  是否播种地皮和植物；仅无真实游戏贴图的隔离 fixture 设 false
 *   fetchImpl    可选 fetch 注入（默认全局）
 *   log          可选日志回调
 * 返回 { seeded, projectId, maps, assets, campaignVersion, battlefieldVersion, reason?, created? }
 *   seeded=true  本次创建了任何缺失项（全新播种或中断恢复）
 *   seeded=false 无缺失项（reason="exists"）；用户编辑一律保留
 * 播种中任一步失败 → 返回 { seeded: false, error }（不抛出），由调用方决定日志级别；
 * 下次启动重跑即从缺失处继续。
 */
export async function seedBuiltinContent({
	baseUrl,
	gameRoot,
	contentRoot = DEFAULT_CONTENT_ROOT,
	includePlaceables = true,
	fetch: fetchImpl = globalThis.fetch,
	log = () => {},
}) {
	try {
		return await seed({ baseUrl, gameRoot, contentRoot, includePlaceables, fetchImpl, log })
	} catch (error) {
		return { seeded: false, error: error instanceof Error ? error.message : String(error) }
	}
}

async function seed({ baseUrl, gameRoot, contentRoot, includePlaceables, fetchImpl, log }) {
	const api = baseUrl.replace(/\/+$/, "") + "/api/v1"
	const created = { assets: 0, maps: 0, levels: 0, releases: 0 }

	async function request(method, path, body, headers) {
		const response = await fetchImpl(api + path, {
			method,
			headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
			body: body !== undefined ? JSON.stringify(body) : undefined,
		})
		const json = await response.json().catch(() => ({}))
		return { status: response.status, json }
	}

	function expect({ status, json }, wanted, action) {
		if (wanted.includes(status)) return json
		const detail = isPlainObject(json) && typeof json.error === "string" ? `（${json.error}）` : ""
		throw new Error(`${action}失败：HTTP ${status}${detail}`)
	}

	// ------------------------------------------------------------------
	// 本地内容收集（先于任何写请求）：战场文档 + 建筑素材 + 角色图集。
	// 文档读 gameRoot（data/ JSON）；素材字节读种子内容根（服务端权威）。
	// ------------------------------------------------------------------
	const battlefieldNames = readdirSync(join(gameRoot, BATTLEFIELDS_DIR))
		.filter((name) => name.endsWith(".json"))
		.sort()
	const rawDocuments = new Map()
	for (const name of battlefieldNames) {
		const document = readJson(join(gameRoot, BATTLEFIELDS_DIR, name))
		rawDocuments.set(document.id, document)
	}

	// 角色图集：目录列举全部 PNG 入库（可摆放库不限于地图当前引用）；
	// 战场引用的 characterId（campaign 六关 ⊂ 此集合）仍做必需校验——
	// 目录里缺对应文件即报错（按路径存在性判定，不吞缺失）。
	const referencedIds = new Set()
	for (const document of rawDocuments.values()) {
		for (const key of ["playerUnits", "enemyUnits"]) {
			for (const unit of document[key] ?? []) {
				if (isPlainObject(unit) && typeof unit.characterId === "string") referencedIds.add(unit.characterId)
			}
		}
	}
	const sheetDir = join(contentRoot, CHARACTER_SHEETS_DIR)
	const sheetNames = readdirSync(sheetDir)
		.filter((name) => name.endsWith(".png"))
		.sort()
	const sheetedIds = new Set(sheetNames.map((name) => name.slice(0, -".png".length)))
	for (const characterId of [...referencedIds].sort()) {
		if (!sheetedIds.has(characterId)) {
			throw new Error(`种子内容缺失必需角色图集: ${CHARACTER_SHEETS_DIR}/${characterId}.png`)
		}
	}
	const characterAssets = []
	for (const name of sheetNames) {
		const characterId = name.slice(0, -".png".length)
		const bytes = readFileSync(join(sheetDir, name))
		characterAssets.push({ id: `char_${characterId}`, characterId, bytes, descriptor: characterDescriptor(characterId, bytes) })
	}
	const placeableAssets = includePlaceables ? readSeedPlaceables(gameRoot) : []
	// 附件：地图草稿文档里的单位引用 → 素材 ID（深拷贝后注入，绝不改游戏仓库文件）。
	for (const [battlefieldId, document] of rawDocuments) {
		rawDocuments.set(battlefieldId, attachUnitAssets(document, characterAssets))
	}

	// ------------------------------------------------------------------
	// 档案：缺失创建，存在沿用（用户改名/编辑后的形态原样保留）。
	// ------------------------------------------------------------------
	const existing = expect(await request("GET", "/projects"), [200], "读取档案列表")
	let project = (existing.projects ?? []).find((candidate) => candidate.id === FIXED_PROJECT_ID)
	if (!project) {
		project = expect(
			await request("POST", "/projects", {
				id: FIXED_PROJECT_ID,
				name: FIXED_PROJECT_NAME,
				description: FIXED_PROJECT_DESCRIPTION,
			}),
			[201],
			"创建固定档案",
		).project
		created.project = true
		log(`内置档案已创建: ${FIXED_PROJECT_ID}`)
	} else {
		log(`内置档案已存在: ${FIXED_PROJECT_ID}`)
	}

	// ------------------------------------------------------------------
	// 素材：逐项核对。存在且哈希一致 → 跳过（含用户改名等编辑，descriptor 以库为准）；
	// 存在但字节缺失（上传中断）→ 只补字节；缺失 → 描述符 + 字节都补。
	// ------------------------------------------------------------------
	const library = expect(
		await request("GET", `/projects/${FIXED_PROJECT_ID}/assets`),
		[200],
		"读取素材库",
	).library
	const libraryById = new Map((library.assets ?? []).map((asset) => [asset.id, asset]))

	const buildingAssets = []
	for (const document of rawDocuments.values()) {
		for (const [assetId, descriptor] of Object.entries(document.user_assets ?? {})) {
			if (buildingAssets.some((asset) => asset.id === assetId)) continue
			buildingAssets.push({ id: assetId, descriptor: { ...descriptor, id: assetId } })
		}
	}

	async function uploadBlob(assetId, bytes, sha256) {
		const response = await fetchImpl(`${api}/projects/${FIXED_PROJECT_ID}/assets/${assetId}/blob`, {
			method: "POST",
			headers: { "Content-Type": "image/png", "x-asset-sha256": sha256 },
			body: bytes,
		})
		if (response.status !== 200) {
			const json = await response.json().catch(() => ({}))
			throw new Error(`上传素材字节 ${assetId} 失败：HTTP ${response.status}（${json.error ?? ""}）`)
		}
	}

	/** 上传角色档案槽位字节（头像 / 表情 / 语音），端点同时登记描述符条目。 */
	async function uploadProfileBlob(assetId, slotPath, bytes, contentType) {
		const response = await fetchImpl(
			`${api}/projects/${FIXED_PROJECT_ID}/assets/${assetId}/profile/${slotPath}/blob`,
			{
				method: "POST",
				headers: { "Content-Type": contentType, "x-asset-sha256": sha256Of(bytes) },
				body: bytes,
			},
		)
		if (response.status !== 200) {
			const json = await response.json().catch(() => ({}))
			throw new Error(`上传档案槽位 ${assetId}/${slotPath} 失败：HTTP ${response.status}（${json.error ?? ""}）`)
		}
	}

	/**
	 * 播种角色档案槽位：头像 + 表情集 + 语音集。currentEntry 为该槽位现有
	 * 条目（无则 undefined）：哈希一致跳过（幂等）、非空且不同跳过（用户
	 * 编辑优先）、空/缺失才上传。
	 */
	async function reconcileProfileSlot({ assetId, slotPath, currentEntry, bytes, contentType, label }) {
		const sha = sha256Of(bytes)
		const currentSha = typeof currentEntry?.sha256 === "string" ? currentEntry.sha256 : ""
		if (currentSha === sha) return false
		if (currentSha) return false
		await uploadProfileBlob(assetId, slotPath, bytes, contentType)
		created.assets += 1
		log(`角色档案入库: ${assetId}/${slotPath}（${label}）`)
		return true
	}

	async function seedCharacterProfiles({ characterAssets, libraryById, gameRoot, contentRoot }) {
		const registryPath = join(gameRoot, VOICE_REGISTRY_PATH)
		const voiceRegistry = existsSync(registryPath) ? readJson(registryPath) : null
		const voiceByCharacter = voiceRegistry?.characters ?? {}
		for (const { id, characterId, bytes } of characterAssets) {
			const profile = libraryById.get(id)?.profile ?? {}
			// 头像：半身立绘 busts/<id>.png；缺立绘回退精灵图正面帧。
			const bustPath = join(contentRoot, CHARACTER_BUSTS_DIR, `${characterId}.png`)
			if (existsSync(bustPath)) {
				await reconcileProfileSlot({
					assetId: id,
					slotPath: "avatar",
					currentEntry: profile.avatar,
					bytes: readFileSync(bustPath),
					contentType: "image/png",
					label: "半身立绘",
				})
			} else {
				const avatarFrame = PROFILE_POSE_FRAMES.avatar
				const avatarPng = cropFramePng(bytes, avatarFrame.col, avatarFrame.row)
				if (avatarPng) {
					await reconcileProfileSlot({
						assetId: id,
						slotPath: "avatar",
						currentEntry: profile.avatar,
						bytes: avatarPng,
						contentType: "image/png",
						label: avatarFrame.label,
					})
				}
			}
			// 三视图：turnarounds/<id>.webp 全身设定图（单值槽位）；缺文件跳过。
			const turnaroundPath = join(contentRoot, CHARACTER_TURNAROUNDS_DIR, `${characterId}.webp`)
			if (existsSync(turnaroundPath)) {
				await reconcileProfileSlot({
					assetId: id,
					slotPath: "turnaround",
					currentEntry: profile.turnaround,
					bytes: readFileSync(turnaroundPath),
					contentType: "image/webp",
					label: "三视图",
				})
			}
			// 表情集：expressions/<id>.webp 整图（sheet 槽位）；缺文件回退
			// 精灵图姿态帧（attack/hurt/downed）。
			const expressionPath = join(contentRoot, CHARACTER_EXPRESSIONS_DIR, `${characterId}.webp`)
			if (existsSync(expressionPath)) {
				const sheet = profile.expressions?.sheet
				// 空哈希表示用户主动清空网格图。
				if (sheet?.sha256 !== "") {
					await reconcileProfileSlot({
						assetId: id,
						slotPath: "expressions/sheet",
						currentEntry: sheet,
						bytes: readFileSync(expressionPath),
						contentType: "image/webp",
						label: "表情集",
					})
				}
			} else {
				for (const [key, pose] of Object.entries(PROFILE_POSE_FRAMES.expressions)) {
					const framePng = cropFramePng(bytes, pose.col, pose.row)
					if (!framePng) continue
					await reconcileProfileSlot({
						assetId: id,
						slotPath: `expressions/${key}`,
						currentEntry: profile.expressions?.[key],
						bytes: framePng,
						contentType: "image/png",
						label: pose.label,
					})
				}
			}
			// 语音集：registry 样本（cut/ 情绪切分未入种子内容，暂只播 sample）。
			const voiceEntry = voiceByCharacter[characterId]
			if (isPlainObject(voiceEntry) && typeof voiceEntry.sample === "string") {
				const wavPath = join(contentRoot, VOICE_DIR, basename(voiceEntry.sample.replace("res://", "")))
				if (existsSync(wavPath)) {
					await reconcileProfileSlot({
						assetId: id,
						slotPath: "voices/sample",
						currentEntry: profile.voices?.sample,
						bytes: readFileSync(wavPath),
						contentType: "audio/wav",
						label: "样本语音",
					})
				}
			}
		}
	}

	// 逐项核对：用户自有版本（哈希不同的非空值）不覆盖；哈希一致但字节缺失
	// （上传中断）只补字节；缺失（或哈希为空的半成品）补描述符 + 字节。
	async function reconcileAsset({ id, descriptor, bytes, label }) {
		const sha = String(descriptor.sha256)
		const current = libraryById.get(id)
		const currentSha = typeof current?.sha256 === "string" ? current.sha256 : ""
		if (currentSha && currentSha !== sha) return false
		if (currentSha === sha) {
			const blob = await fetchImpl(`${api}/projects/${FIXED_PROJECT_ID}/assets/${id}/blob`)
			if (blob.status === 200) {
				await blob.body?.cancel?.().catch(() => {})
				return false
			}
			await uploadBlob(id, bytes, sha)
			created.assets += 1
			log(`${label}字节补传: ${id}`)
			return true
		}
		expect(await request("PUT", `/projects/${FIXED_PROJECT_ID}/assets/${id}`, descriptor), [200, 201], `登记素材 ${id}`)
		await uploadBlob(id, bytes, sha)
		created.assets += 1
		log(`${label}入库: ${id}`)
		return true
	}

	for (const { id, descriptor } of buildingAssets) {
		const bytes = readFileSync(buildingSheetPath(contentRoot, descriptor.image))
		const actualSha = sha256Of(bytes)
		if (actualSha !== String(descriptor.sha256)) {
			throw new Error(`种子内容字节与描述符哈希不符: ${id}（${descriptor.sha256} ≠ ${actualSha}）`)
		}
		await reconcileAsset({ id, descriptor, bytes, label: "建筑素材" })
	}

	for (const { id, bytes, descriptor } of characterAssets) {
		await reconcileAsset({ id, descriptor, bytes, label: "角色图集" })
	}

	// 角色档案（profile）：语音集（registry 样本）+ 头像（半身立绘）+
	// 表情集（expressions/<id>.webp 整图）。
	// 幂等与素材一致：槽位哈希一致跳过、缺失补齐、用户版本（哈希不同）不覆盖。
	await seedCharacterProfiles({ characterAssets, libraryById, gameRoot, contentRoot })

	for (const asset of placeableAssets) {
		await reconcileAsset(asset)
	}

	// ------------------------------------------------------------------
	// 地图：草稿文档保留战场源 ID（未知键直通），重命名也不失联——先按
	// document.id 匹配、名字兜底。存在 → 沿用 ID 不覆盖内容；缺失 → 以带
	// 素材附件的文档新建草稿。
	// ------------------------------------------------------------------
	const maps = expect(await request("GET", `/projects/${FIXED_PROJECT_ID}/maps`), [200], "读取地图列表").maps
	const mapByName = new Map(maps.map((map) => [map.name, map.id]))
	const mapBySourceId = new Map()
	for (const map of maps) {
		const detail = expect(await request("GET", `/projects/${FIXED_PROJECT_ID}/maps/${map.id}`), [200], "读取地图草稿")
		if (isPlainObject(detail.document) && typeof detail.document.id === "string") {
			mapBySourceId.set(detail.document.id, map.id)
		}
	}
	const mapIds = new Map()
	for (const [battlefieldId, document] of rawDocuments) {
		const existingId = mapBySourceId.get(battlefieldId) ?? mapByName.get(document.name)
		if (existingId) {
			mapIds.set(battlefieldId, existingId)
			continue
		}
		const createdMap = expect(
			await request("POST", `/projects/${FIXED_PROJECT_ID}/maps`, { document }),
			[201],
			`导入战场 ${battlefieldId}`,
		)
		mapIds.set(battlefieldId, createdMap.id)
		created.maps += 1
		log(`战场导入: ${battlefieldId} → ${createdMap.id}`)
	}

	// ------------------------------------------------------------------
	// 关卡：名字优先，mapId（所属战场草稿）兜底——关卡文档无法携带源 ID，
	// 但换名不换图时仍可识别，避免重启补种产生重复关卡。
	// ------------------------------------------------------------------
	const campaign = readJson(join(gameRoot, CAMPAIGN_FILE))
	const levels = expect(await request("GET", `/projects/${FIXED_PROJECT_ID}/levels`), [200], "读取关卡列表").levels
	const levelByName = new Map(levels.map((level) => [level.name, level.id]))
	const levelByMapId = new Map()
	for (const level of levels) {
		const detail = expect(await request("GET", `/projects/${FIXED_PROJECT_ID}/levels/${level.id}`), [200], "读取关卡草稿")
		if (isPlainObject(detail.document) && typeof detail.document.mapId === "string") {
			if (!levelByMapId.has(detail.document.mapId)) levelByMapId.set(detail.document.mapId, level.id)
		}
	}
	const levelIds = []
	const campaignLevelIds = []
	for (const level of campaign.levels ?? []) {
		const battlefieldId = typeof level.source === "string" ? level.source.split("/").pop().replace(/\.json$/, "") : ""
		const mapId = mapIds.get(battlefieldId)
		if (!mapId) throw new Error(`战役关卡 ${level.id} 引用的战场未迁移: ${battlefieldId}`)
		const existingLevelId = levelByName.get(level.name) ?? levelByMapId.get(mapId)
		if (existingLevelId) {
			levelIds.push(existingLevelId)
			campaignLevelIds.push(typeof level.id === "string" ? level.id : null)
			continue
		}
		const document = { mapId, name: level.name }
		if (isPlainObject(level.rewards)) document.rewards = level.rewards
		const createdLevel = expect(
			await request("POST", `/projects/${FIXED_PROJECT_ID}/levels`, { document }),
			[201],
			`创建关卡 ${level.id}`,
		)
		levelIds.push(createdLevel.id)
		campaignLevelIds.push(typeof level.id === "string" ? level.id : null)
		created.levels += 1
	}

	// ------------------------------------------------------------------
	// 发布：先单战场后战役（目录 recommendedVersion 最终指向战役）。
	// 存在判定按身份（battlefield: mapId；campaign: kind）——已存在的发布不重发，
	// 用户后续编辑与推荐指针切换不受播种影响。
	// ------------------------------------------------------------------
	const releases = expect(
		await request("GET", `/projects/${FIXED_PROJECT_ID}/releases`),
		[200],
		"读取发布列表",
	).releases ?? []
	let battlefieldVersion = null
	let campaignVersion = null
	for (const release of releases) {
		if (release.kind === "campaign") campaignVersion = String(release.version)
		else if (release.mapId === mapIds.get(SINGLE_SHOWCASE_ID)) battlefieldVersion = String(release.version)
	}

	if (battlefieldVersion === null) {
		const showcaseMapId = mapIds.get(SINGLE_SHOWCASE_ID)
		if (showcaseMapId) {
			const showcase = expect(
				await request("GET", `/projects/${FIXED_PROJECT_ID}/maps/${showcaseMapId}`),
				[200],
				"读取单战场草稿",
			)
			const battlefieldRelease = expect(
				await request("POST", `/projects/${FIXED_PROJECT_ID}/releases`, {
					mapId: showcaseMapId,
					revision: showcase.revision,
				}),
				[200, 201],
				"发布单战场",
			)
			battlefieldVersion = String(battlefieldRelease.version)
			created.releases += 1
			log(`单战场发布: v${battlefieldVersion}`)
		}
	}

	if (campaignVersion === null && levelIds.length > 0) {
		const campaignRelease = expect(
			await request("POST", `/projects/${FIXED_PROJECT_ID}/campaign-releases`, { levelIds, campaignLevelIds }),
			[200, 201],
			"发布战役",
		)
		campaignVersion = String(campaignRelease.version)
		created.releases += 1
		log(`战役发布: v${campaignVersion}`)
	}

	const seeded = Boolean(created.project) || created.assets + created.maps + created.levels + created.releases > 0
	return {
		seeded,
		...(seeded ? {} : { reason: "exists" }),
		projectId: FIXED_PROJECT_ID,
		project,
		maps: Object.fromEntries(mapIds),
		assets: [...buildingAssets, ...characterAssets, ...placeableAssets].map((asset) => asset.id),
		campaignLevelIds,
		campaignVersion,
		battlefieldVersion,
		...(seeded ? { created } : {}),
	}
}

/** 角色图集描述符：64px 帧格 + idle/run/hurt/downed/attack 动作（帧索引行优先）。 */
function characterDescriptor(characterId, bytes) {
	const sheet = readPngSize(bytes)
	return {
		id: `char_${characterId}`,
		kind: "character",
		name: characterId,
		image: characterImageProvenance(characterId),
		sha256: sha256Of(bytes),
		bytes: bytes.length,
		width: sheet.width,
		height: sheet.height,
		animation: {
			frame_width: CHARACTER_FRAME,
			frame_height: CHARACTER_FRAME,
			actions: CHARACTER_ACTIONS(10, 7),
		},
		render: { pivot: { x: 0.5, y: 1 }, pivot_space: "frame", scale: 1 },
		tags: ["story_cast"],
	}
}

/** PNG 尺寸解析（IHDR）：只读魔数后的宽高，不解码像素。 */
function readPngSize(bytes) {
	const PNG_SIGNATURE = "89504e470d0a1a0a"
	if (bytes.length < 24 || bytes.subarray(0, 8).toString("hex") !== PNG_SIGNATURE) {
		throw new Error("角色图集必须是 PNG")
	}
	return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

/** 深拷贝战场文档，并把带图集的单位引用挂上 asset_id（attachment 仅供草稿与发布快照）。 */
function attachUnitAssets(document, characterAssets) {
	const byCharacterId = new Map(characterAssets.map((asset) => [asset.characterId, asset.id]))
	const attach = (units) =>
		(units ?? []).map((unit) =>
			isPlainObject(unit) && typeof unit.characterId === "string" && byCharacterId.has(unit.characterId)
				? { ...unit, asset_id: byCharacterId.get(unit.characterId) }
				: unit,
		)
	const result = {
		...document,
		playerUnits: attach(document.playerUnits),
		enemyUnits: attach(document.enemyUnits),
	}
	if (Array.isArray(document.reinforcements)) {
		result.reinforcements = document.reinforcements.map((wave) =>
			isPlainObject(wave) ? { ...wave, units: attach(wave.units) } : wave,
		)
	}
	return result
}
