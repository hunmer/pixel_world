import assert from "node:assert/strict"
import { once } from "node:events"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { cp, symlink, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BUILTIN_CONTENT_ROOT } from "../game-paths.mjs"
import { test } from "node:test"
import { createApp } from "./app.mjs"
import { FIXED_PROJECT_ID, FIXED_PROJECT_NAME, seedBuiltinContent } from "./seed-builtin.mjs"
import { GAME_ROOT as sourceRoot } from "../game-paths.mjs"

// The shipped game no longer contains editable maps. Materialize the six
// legacy levels alongside both fixture maps so seed still exercises 8 IDs.
async function fixtureRoot(directory) {
	const root = join(directory, "game")
	const fields = join(root, "data/battlefields")
	const fixtures = join(sourceRoot, "tests/fixtures")
	await cp(join(fixtures, "battlefields"), fields, { recursive: true })
	for (const dir of ["tiles", "assets"]) await symlink(join(sourceRoot, dir), join(root, dir), "dir")
	const campaign = JSON.parse(readFileSync(join(fixtures, "campaign/legacy_campaign.json")))
	for (const level of campaign.levels) {
		const field = JSON.parse(readFileSync(join(fields, "building_demo.json")))
		level.source = "res://data/battlefields/" + level.id + ".json"
		await writeFile(join(fields, level.id + ".json"), JSON.stringify({...field, id:level.id, name:level.name}))
	}
	await writeFile(join(root, "data/campaign.json"), JSON.stringify(campaign))
	return root
}

/** SHA-256 校验和格式：64 位小写十六进制。 */
const SHA256_PATTERN = /^[0-9a-f]{64}$/

/** 构造最小合法 PNG：签名 + IHDR 宽高 + 尾部标记字节（服务端按头部探尺寸）。 */
function fakePng(width, height, marker) {
	const bytes = Buffer.alloc(48, 0)
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0)
	bytes.writeUInt32BE(width, 16)
	bytes.writeUInt32BE(height, 20)
	bytes.write(marker, 32, "ascii")
	return bytes
}

function startServer(database) {
	const server = createApp({ database }).listen(0, "127.0.0.1")
	return { server, started: once(server, "listening") }
}

async function stop(server) {
	await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
}

async function json(fetchImpl, url, init) {
	const response = await fetchImpl(url, init)
	return { status: response.status, json: await response.json() }
}

test("播种内置战棋内容到固定 UUID 档案，且幂等不覆盖用户编辑", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-seed-"))
	const gameRoot = await fixtureRoot(directory)
	const database = join(directory, "projects.json")
	let server
	try {
		server = startServer(database)
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`

		const seeded = await seedBuiltinContent({ baseUrl: base, gameRoot })
		assert.equal(seeded.seeded, true, seeded.error)
		assert.equal(seeded.projectId, FIXED_PROJECT_ID)
		// 1 建筑 + 79 地皮植物 + 9 武器 + 16 张角色图集（不限地图引用），ID 稳定（重跑不漂移）。
		assert.equal(seeded.assets.length, 105)
		assert.ok(seeded.assets.includes("char_hero"))
		assert.equal(seeded.assets.filter((id) => id.startsWith("char_")).length, 16)
		assert.equal(Object.keys(seeded.maps).length, 8)
		assert.equal(seeded.campaignVersion, "1")
		assert.equal(seeded.battlefieldVersion, undefined)
		assert.deepEqual(seeded.campaignLevelIds, [
			"plains_skirmish",
			"river_crossing",
			"ambush_reinforce",
			"mountain_pass",
			"last_stand",
			"arena_1v1",
		])

		// 网页可见固定档案；目录（catalog）也登记该档案与推荐版本。
		const { json: projectList } = await json(globalThis.fetch, `${base}/api/v1/projects`)
		const fixed = projectList.projects.find((project) => project.id === FIXED_PROJECT_ID)
		assert.equal(fixed.name, FIXED_PROJECT_NAME)
		const { json: catalog } = await json(globalThis.fetch, `${base}/api/v1/catalog`)
		const entry = catalog.projects.find((project) => project.id === FIXED_PROJECT_ID)
		assert.ok(entry, "固定档案应进入目录")
		assert.equal(entry.recommendedVersion, seeded.campaignVersion)

		// 战役发布产物：清单能力 + 关卡/内容快照 + 角色素材库文件齐全。
		const { json: manifest } = await json(
			globalThis.fetch,
			`${base}/api/v1/catalog/${FIXED_PROJECT_ID}/releases/${seeded.campaignVersion}/manifest`,
		)
		assert.ok(manifest.requires.includes("campaign.v1"))
		assert.ok(manifest.requires.includes("project_content.v1"))
		// 六关战场引用 11 张角色图集（asset_id）→ 战役发布固化素材快照。
		assert.ok(manifest.requires.includes("user_assets.v1"))
		const paths = manifest.files.map((file) => file.path)
		assert.ok(paths.includes("campaign/campaign.json"))
		assert.ok(paths.includes("campaign/levels/6.json"))
		assert.ok(paths.includes("campaign/content.json"))
		assert.ok(paths.includes("assets/library.json"))
		assert.ok(paths.some((path) => path.startsWith("blobs/")))
		const { json: history } = await json(globalThis.fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/releases`)
		assert.deepEqual(history.releases.map(({ version, kind }) => ({ version, kind })), [{ version: "1", kind: "campaign" }])

		// 素材描述符与字节经权威 API 可读，校验和与真实 png 一致。
		const { json: library } = await json(
			globalThis.fetch,
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets`,
		)
		assert.equal(library.library.assets.length, 105)
		const hero = library.library.assets.find((asset) => asset.id === "char_hero")
		assert.ok(hero, "角色 hero 图集应入库")
		assert.equal(hero.kind, "character")
		assert.equal(hero.height, 1600)
		assert.deepEqual(hero.animation.actions.attack.frames, Array.from({length:16}, (_,i)=>132+i))
		const weapons = library.library.assets.filter(asset=>asset.kind==="weapon")
		assert.equal(weapons.length,9)
		for (const {weapon} of weapons) assert.equal(weapon.tracks[weapon.action].bakedFrames.length,16)
		const blob = await globalThis.fetch(
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets/${hero.id}/blob`,
		)
		assert.equal(blob.status, 200)
		const bytes = Buffer.from(await blob.arrayBuffer())
		assert.equal(createHash("sha256").update(bytes).digest("hex"), hero.sha256)

		// 角色档案（profile）播种：头像（半身立绘）+ 表情集（整张 webp）+ 样本语音。
		assert.ok(hero.profile, "角色应带 profile 档案")
		const bustBytes = readFileSync(join(BUILTIN_CONTENT_ROOT, "characters/busts/hero.png"))
		assert.equal(hero.profile.avatar?.sha256, createHash("sha256").update(bustBytes).digest("hex"))
		assert.ok(hero.profile.avatar.width > 64 && hero.profile.avatar.height > 64, "头像应是半身立绘而非精灵图裁帧")
		const expressionBytes = readFileSync(join(BUILTIN_CONTENT_ROOT, "characters/expressions/hero.webp"))
		assert.equal(hero.profile.expressions?.sheet?.sha256, createHash("sha256").update(expressionBytes).digest("hex"))
		const turnaroundBytes = readFileSync(join(BUILTIN_CONTENT_ROOT, "characters/turnarounds/hero.webp"))
		assert.equal(hero.profile.turnaround?.sha256, createHash("sha256").update(turnaroundBytes).digest("hex"))
		assert.ok(hero.profile.turnaround.width > 0 && hero.profile.turnaround.height > 0, "三视图应带已知尺寸")
		// 旧「精灵图姿态帧」表情已被整张表情集取代，不应残留。
		for (const key of ["attack", "hurt", "downed"]) {
			assert.equal(hero.profile.expressions?.[key], undefined, `旧姿态帧表情 ${key} 应被清理`)
		}
		assert.match(hero.profile.voices?.sample?.sha256 ?? "", SHA256_PATTERN)
		assert.equal(hero.profile.voices.sample.mime, "audio/wav")
		const avatarResponse = await globalThis.fetch(
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets/${hero.id}/profile/avatar/blob`,
		)
		assert.equal(avatarResponse.status, 200)
		// 图像条目不落 mime（音频专用字段），下载回退通用类型；前端走 blob URL 消费。
		assert.equal(avatarResponse.headers.get("content-type"), "application/octet-stream")
		const voiceResponse = await globalThis.fetch(
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets/${hero.id}/profile/voices/sample/blob`,
		)
		assert.equal(voiceResponse.status, 200)
		assert.equal(voiceResponse.headers.get("content-type"), "audio/wav")

		// 8 张地图作为可编辑草稿存在（name 取自文档，unknown 键 preserved 进草稿）。
		const { json: maps } = await json(
			globalThis.fetch,
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/maps`,
		)
		assert.equal(maps.maps.length, 8)
		const showcase = await json(
			globalThis.fetch,
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/maps/${seeded.maps.building_demo}`,
		)
		assert.equal(showcase.status, 200)
		assert.ok(showcase.json.document.user_assets !== undefined)
		assert.equal(showcase.json.revision, 1)

		// 幂等：用户改名后重播种 → 整体跳过，编辑保留。
		await json(globalThis.fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ name: "我的战役改" }),
		})
		const again = await seedBuiltinContent({ baseUrl: base, gameRoot })
		assert.equal(again.seeded, false)
		assert.equal(again.reason, "exists")
		const { json: afterRename } = await json(globalThis.fetch, `${base}/api/v1/projects`)
		assert.equal(afterRename.projects.find((project) => project.id === FIXED_PROJECT_ID).name, "我的战役改")
		// 幂等重跑不重复播种 profile：资产总数不变，hero 档案条目仍可读。
		const { json: libraryAgain } = await json(
			globalThis.fetch,
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets`,
		)
		assert.equal(libraryAgain.library.assets.length, 105)
		const heroAgain = libraryAgain.library.assets.find((asset) => asset.id === "char_hero")
		assert.match(heroAgain.profile.voices.sample.sha256, SHA256_PATTERN)
		assert.equal(heroAgain.profile.expressions?.sheet?.sha256, createHash("sha256").update(expressionBytes).digest("hex"))

		// 地图改名后重播种：按草稿文档保留的战场源 ID 认出同一草稿，不产生重复。
		const showcaseId = seeded.maps.plains_skirmish
		const beforeRename = await json(
			globalThis.fetch,
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/maps/${showcaseId}`,
		)
		const renamed = JSON.parse(JSON.stringify(beforeRename.json.document))
		renamed.name = "我的平原改"
		const put = await json(
			globalThis.fetch,
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/maps/${showcaseId}`,
			{
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ revision: beforeRename.json.revision, document: renamed }),
			},
		)
		assert.equal(put.status, 200)
		await seedBuiltinContent({ baseUrl: base, gameRoot })
		const { json: mapsAfterRename } = await json(
			globalThis.fetch,
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/maps`,
		)
		assert.equal(mapsAfterRename.maps.length, 8, "改名地图重播种不应复制")

		const heroPath = `/api/v1/projects/${FIXED_PROJECT_ID}/assets/${hero.id}`
		const clearedSheet = { sha256: "", bytes: 0 }
		const clear = await json(globalThis.fetch, `${base}${heroPath}`, {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				...heroAgain,
				profile: { ...heroAgain.profile, expressions: { sheet: clearedSheet } },
			}),
		})
		assert.equal(clear.status, 200)

		// 重启（同库）后播种依旧跳过：不产生第二份档案或重复发布。
		await stop(server.server)
		server = startServer(database)
		await server.started
		const base2 = `http://127.0.0.1:${server.server.address().port}`
		const third = await seedBuiltinContent({ baseUrl: base2, gameRoot })
		assert.equal(third.seeded, false)
		assert.equal(third.reason, "exists")
		const { json: clearedHero } = await json(globalThis.fetch, `${base2}${heroPath}`)
		assert.deepEqual(clearedHero.asset.profile.expressions.sheet, clearedSheet)
		const clearedBlob = await globalThis.fetch(`${base2}${heroPath}/profile/expressions/sheet/blob`)
		assert.equal(clearedBlob.status, 409)
		const { json: finalList } = await json(globalThis.fetch, `${base2}/api/v1/projects`)
		assert.equal(finalList.projects.filter((project) => project.id === FIXED_PROJECT_ID).length, 1)
		const { json: releases } = await json(
			globalThis.fetch,
			`${base2}/api/v1/projects/${FIXED_PROJECT_ID}/releases`,
		)
		assert.equal(releases.releases.length, 1)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("种子内容根独立注入：素材字节读 contentRoot 而非 gameRoot（素材实体已迁出 Godot）", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-seed-content-"))
	const gameRootDir = join(directory, "game")
	const contentRoot = join(directory, "content")
	let server
	try {
		// gameRoot 只放 data/ 文档（战场 + 战役），刻意不放任何 assets/ 素材目录。
		await mkdir(join(gameRootDir, "data", "battlefields"), { recursive: true })
		// 角色字节需满足 64px 帧格契约（宽为 frame_width 的整数倍）。
		const heroSheet = fakePng(384, 832, "HEROSHT1")
		// 建筑字节需满足四方向精灵图契约（宽 = 高 × 4）。
		const towerSheet = fakePng(32, 8, "TOWERSHT")
		const towerSha = createHash("sha256").update(towerSheet).digest("hex")
		const towerId = `synth_tower_${towerSha.slice(0, 12)}`
		const battlefield = {
			id: "synth_field",
			name: "合成战场",
			description: "种子内容根注入用合成战场",
			rows: ["............", "............", "............", "............"],
			legend: { ".": "plain" },
			playerUnits: [{ class: "swordsman", level: 3, name: "合成友军", x: 2, y: 1, characterId: "hero" }],
			enemyUnits: [{ class: "berserker", level: 3, name: "合成敌军", x: 9, y: 1 }],
			user_assets: {
				[towerId]: {
					id: towerId,
					kind: "building",
					name: "合成塔",
					image: "res://assets/buildings/synth_tower/sheet.png",
					sha256: towerSha,
					bytes: towerSheet.length,
					render: {
						crop: null,
						direction_mode: "four_directions",
						footprint: { w: 2, h: 2 },
						mode: "full",
						pivot: { x: 0.5, y: 0.75 },
						pivot_space: "frame",
						ground_width_px: 64,
						scale: 1,
					},
				},
			},
			buildings: [{ instance_id: "synth_tower_1", asset_id: towerId, x: 4, y: 1, rotation: 0 }],
		}
		await writeFile(join(gameRootDir, "data", "battlefields", "synth_field.json"), JSON.stringify(battlefield))
		await writeFile(
			join(gameRootDir, "data", "campaign.json"),
			JSON.stringify({
				levels: [{ id: "synth_level", name: "合成关卡", source: "res://data/battlefields/synth_field.json" }],
			}),
		)
		// 种子内容根：独立目录持有素材字节（角色 1 张 + 建筑 1 张），与 gameRoot 无任何重叠。
		await mkdir(join(contentRoot, "characters", "story_cast"), { recursive: true })
		await mkdir(join(contentRoot, "buildings", "synth_tower"), { recursive: true })
		await writeFile(join(contentRoot, "characters", "story_cast", "hero.png"), heroSheet)
		await writeFile(join(contentRoot, "buildings", "synth_tower", "sheet.png"), towerSheet)

		server = startServer(join(directory, "projects.json"))
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`

		const seeded = await seedBuiltinContent({ baseUrl: base, gameRoot: gameRootDir, contentRoot, includePlaceables: false })
		assert.equal(seeded.error, undefined, `播种不应失败: ${seeded.error}`)
		assert.equal(seeded.seeded, true)
		// 素材 = 注入内容根的 1 建筑 + 1 角色（建筑在前），绝不混入真实仓库的 11 角色默认集。
		assert.deepEqual(seeded.assets, [towerId, "char_hero"])
		assert.equal(Object.keys(seeded.maps).length, 1)
		assert.deepEqual(seeded.campaignLevelIds, ["synth_level"])
		assert.equal(seeded.battlefieldVersion, undefined)

		// 字节回读：哈希与尺寸均来自注入的合成 PNG（宽 6 高 4），证明字节源是 contentRoot。
		const { json: library } = await json(globalThis.fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets`)
		const hero = library.library.assets.find((asset) => asset.id === "char_hero")
		assert.ok(hero, "合成 hero 图集应入库")
		assert.equal(hero.width, 384)
		assert.equal(hero.height, 832)
		const blob = await globalThis.fetch(`${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets/char_hero/blob`)
		const bytes = Buffer.from(await blob.arrayBuffer())
		assert.equal(blob.status, 200)
		assert.deepEqual(bytes, heroSheet)
		const tower = library.library.assets.find((asset) => asset.id === towerId)
		assert.equal(tower.width, 32)
		assert.equal(tower.height, 8)

		// 幂等：同参重跑整体跳过。
		const again = await seedBuiltinContent({ baseUrl: base, gameRoot: gameRootDir, contentRoot, includePlaceables: false })
		assert.equal(again.seeded, false)
		assert.equal(again.reason, "exists")
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("目录列举收集保留必需校验：战场引用的角色缺图集时报错，不静默跳过", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-seed-missing-"))
	const gameRootDir = join(directory, "game")
	const contentRoot = join(directory, "content")
	let server
	try {
		// 合成战场引用 hero，但内容根 story_cast 只放了另一张图集。
		await mkdir(join(gameRootDir, "data", "battlefields"), { recursive: true })
		const battlefield = {
			id: "synth_missing",
			name: "缺图战场",
			rows: ["....", "...."],
			legend: { ".": "plain" },
			playerUnits: [{ class: "swordsman", level: 3, name: "主角", x: 1, y: 0, characterId: "hero" }],
		}
		await writeFile(join(gameRootDir, "data", "battlefields", "synth_missing.json"), JSON.stringify(battlefield))
		await mkdir(join(contentRoot, "characters", "story_cast"), { recursive: true })
		await writeFile(join(contentRoot, "characters", "story_cast", "rogue.png"), fakePng(384, 832, "ROGUESHT"))

		server = startServer(join(directory, "projects.json"))
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`

		const seeded = await seedBuiltinContent({ baseUrl: base, gameRoot: gameRootDir, contentRoot, includePlaceables: false })
		assert.equal(seeded.seeded, false)
		assert.ok(
			typeof seeded.error === "string" && seeded.error.includes("种子内容缺失必需角色图集: characters/story_cast/hero.png"),
			`应报缺失必需图集，实际: ${seeded.error}`,
		)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("中断恢复：素材字节上传半途失败后重跑补齐，不产生重复", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-seed-recover-"))
	const gameRoot = await fixtureRoot(directory)
	const database = join(directory, "projects.json")
	let server
	try {
		server = startServer(database)
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`

		// 第 3 个素材的 blob 上传中途崩溃（描述符已登记、字节缺失）。
		let blobUploads = 0
		const crashingFetch = async (url, init) => {
			if (init?.method === "POST" && /\/assets\/[^/]+\/blob$/.test(String(url))) {
				blobUploads += 1
				if (blobUploads === 3) throw new Error("模拟崩溃：磁盘掉电")
			}
			return globalThis.fetch(url, init)
		}
		const crashed = await seedBuiltinContent({ baseUrl: base, gameRoot, fetch: crashingFetch })
		assert.equal(crashed.seeded, false)
		assert.match(crashed.error, /模拟崩溃/)
		assert.equal(blobUploads, 3)

		// 重跑：前 2 个素材跳过、第 3 个补字节、其余照常入库 → 终态与一次成功一致。
		const recovered = await seedBuiltinContent({ baseUrl: base, gameRoot })
		assert.equal(recovered.seeded, true)
		const { json: library } = await json(
			globalThis.fetch,
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets`,
		)
		assert.equal(library.library.assets.length, 105)
		for (const asset of library.library.assets) {
			const blob = await globalThis.fetch(
				`${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets/${asset.id}/blob`,
			)
			assert.equal(blob.status, 200, `素材 ${asset.id} 字节应补齐`)
			const bytes = Buffer.from(await blob.arrayBuffer())
			assert.equal(createHash("sha256").update(bytes).digest("hex"), asset.sha256)
		}
		const { json: maps } = await json(
			globalThis.fetch,
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/maps`,
		)
		assert.equal(maps.maps.length, 8)
		const { json: releases } = await json(
			globalThis.fetch,
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/releases`,
		)
		assert.equal(releases.releases.length, 1)

		// 再跑一次：完全幂等。
		const third = await seedBuiltinContent({ baseUrl: base, gameRoot })
		assert.equal(third.seeded, false)
		assert.equal(third.reason, "exists")
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("显式 id 创建档案：非法 id 拒绝、重复 id 冲突、缺省行为不变", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-explicit-id-"))
	const database = join(directory, "projects.json")
	let server
	try {
		server = startServer(database)
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}/api/v1/projects`

		const bad = await json(globalThis.fetch, base, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ name: "x", id: "not-a-uuid" }),
		})
		assert.equal(bad.status, 400)

		const first = await json(globalThis.fetch, base, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ name: "显式档案", id: FIXED_PROJECT_ID }),
		})
		assert.equal(first.status, 201)
		assert.equal(first.json.project.id, FIXED_PROJECT_ID)

		const duplicate = await json(globalThis.fetch, base, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ name: "显式档案", id: FIXED_PROJECT_ID }),
		})
		assert.equal(duplicate.status, 409)

		const implicit = await json(globalThis.fetch, base, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ name: "普通档案" }),
		})
		assert.equal(implicit.status, 201)
		assert.notEqual(implicit.json.project.id, FIXED_PROJECT_ID)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})
