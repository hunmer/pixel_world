// seed-placeables.test.mjs — 固定档案可摆放地皮/植物播种契约。
// 真实生产种子目录（server/seed/content + 仓库 tiles/）+ 隔离 createApp：
// ① 全新播种收录 terrain_×11 与 plant_<组>_<文件>，描述符哈希与磁盘字节一致、blob 可取；
// ② 旧固定档案（includePlaceables:false 模拟）补齐 placeables 且不动已有资产/地图/发布；
// ③ 走 Web 画笔同款 helper（shared/battlefield.mjs）摆 tile_overrides + props 并发布，
//    断言发布 manifest/ZIP 收录地皮与植物两类素材。
import assert from "node:assert/strict"
import { once } from "node:events"
import { createHash } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { unzipSync } from "fflate"
import { createApp } from "./app.mjs"
import { FIXED_PROJECT_ID, seedBuiltinContent } from "./seed-builtin.mjs"
import { placeProp, setTileOverride } from "../shared/battlefield.mjs"

const gameRoot = fileURLToPath(new URL("../..", import.meta.url))

// 原生战棋地形 11 种（对齐 Battlefields TERRAIN_CN / 派工口径），地皮 PNG 在 server/seed/terrain/。
const TERRAIN_ASSETS = {
	terrain_plain: "平原",
	terrain_grass: "草地",
	terrain_forest: "森林",
	terrain_mountain: "山地",
	terrain_fort: "要塞",
	terrain_village: "村庄",
	terrain_sand: "沙地",
	terrain_snow: "雪地",
	terrain_rocky: "岩坡",
	terrain_water: "水域",
	terrain_wall: "城墙",
}

// 具名植物：id → 仓库内真实 PNG（Tiles 目录由游戏地图编辑器共享）。
const NAMED_PLANT_FILES = {
	plant_trees_broadleaf_tree: "tiles/trees/broadleaf_tree.png",
	plant_trees_pine_tree: "tiles/trees/pine_tree.png",
	plant_trees_birch_tree: "tiles/trees/birch_tree.png",
	plant_trees_apple_tree: "tiles/trees/apple_tree.png",
	plant_decorations_mossy_boulder_large: "tiles/decorations/mossy_boulder_large.png",
	plant_decorations_mossy_boulder_small: "tiles/decorations/mossy_boulder_small.png",
	plant_decorations_snowy_tree_stump: "tiles/decorations/snowy_tree_stump.png",
	plant_decorations_snowy_tree_stump_tall: "tiles/decorations/snowy_tree_stump_tall.png",
}

const PLANT_ID_PATTERN = /^plant_(trees|plants|decorations)_[a-z0-9][a-z0-9_.-]{0,63}$/

function sha256Of(bytes) {
	return createHash("sha256").update(bytes).digest("hex")
}

function startServer(database) {
	const server = createApp({ database }).listen(0, "127.0.0.1")
	return { server, started: once(server, "listening") }
}

async function stop(server) {
	// 全局 fetch 的 keep-alive 连接会挂住 close()：先断连接再关服务。
	server.server.closeAllConnections?.()
	await new Promise((resolve, reject) => server.server.close((error) => (error ? reject(error) : resolve())))
}

async function json(fetchImpl, url, init) {
	const response = await fetchImpl(url, init)
	return { status: response.status, json: await response.json() }
}

async function bytes(fetchImpl, url) {
	const response = await fetchImpl(url)
	const buffer = Buffer.from(await response.arrayBuffer())
	return { status: response.status, buffer }
}

/** 断言 library 收录全部地皮与具名植物：描述符字段、sha256/bytes 与磁盘 PNG 一致。 */
function assertPlaceablesInLibrary(library) {
	const byId = new Map(library.assets.map((asset) => [asset.id, asset]))
	const terrainIds = Object.keys(TERRAIN_ASSETS).sort()
	assert.deepEqual(
		library.assets.filter((asset) => asset.kind === "terrain").map((asset) => asset.id).sort(),
		terrainIds,
		"地皮素材应恰好收录 11 种原生地形",
	)
	for (const [id, name] of Object.entries(TERRAIN_ASSETS)) {
		const asset = byId.get(id)
		assert.ok(asset, `缺少地皮素材 ${id}`)
		assert.equal(asset.name, name)
		assert.equal(asset.image, `seed/terrain/${id.slice("terrain_".length)}.png`)
		assert.ok(asset.tags.includes("战棋内置"), `${id} 应带"战棋内置"标签`)
		const disk = readFileSync(join(gameRoot, "tactics-studio/server/seed/terrain", `${id.slice("terrain_".length)}.png`))
		assert.equal(asset.sha256, sha256Of(disk), `${id} 描述符哈希应与磁盘一致`)
		assert.equal(asset.bytes, disk.length, `${id} bytes 应与磁盘一致`)
	}
	assert.deepEqual(
		library.assets
			.filter((asset) => asset.kind === "plant")
			.every((asset) => PLANT_ID_PATTERN.test(asset.id)),
		true,
		"植物 id 应为 plant_<组>_<文件名>（trees/plants/decorations）",
	)
	for (const [id, relativePath] of Object.entries(NAMED_PLANT_FILES)) {
		const asset = byId.get(id)
		assert.ok(asset, `缺少具名植物 ${id}`)
		assert.ok(asset.tags.includes("战棋内置"), `${id} 应带"战棋内置"标签`)
		const disk = readFileSync(join(gameRoot, relativePath))
		assert.equal(asset.sha256, sha256Of(disk), `${id} 描述符哈希应与磁盘一致`)
		assert.equal(asset.bytes, disk.length, `${id} bytes 应与磁盘一致`)
	}
	assert.ok(
		library.assets.some((asset) => asset.kind === "plant" && asset.id.startsWith("plant_plants_")),
		"plants 组应至少收录一个植物素材",
	)
	// 画笔消费口径：地皮按整格渲染、植物贴地（pivot 底边中点）。
	const water = byId.get("terrain_water")
	assert.deepEqual(water.render, { mode: "full", pivot: { x: 0.5, y: 1 }, scale: 1, footprint: { w: 1, h: 1 } })
	const pine = byId.get("plant_trees_pine_tree")
	assert.deepEqual(pine.render, { mode: "full", pivot: { x: 0.5, y: 1 }, scale: 1, footprint: { w: 1, h: 1 } })
	return byId
}

async function librarySnapshot(fetchImpl, base) {
	const maps = (await json(fetchImpl, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/maps`)).json.maps
	const mapDetails = []
	for (const map of maps) {
		const detail = (await json(fetchImpl, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/maps/${map.id}`)).json
		mapDetails.push({ id: map.id, name: map.name, document: detail.document })
	}
	const assets = (await json(fetchImpl, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets`)).json.library.assets
	const releases = await json(fetchImpl, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/releases`)
	return { mapDetails, assetIds: assets.map((asset) => asset.id).sort(), releasesJson: JSON.stringify(releases.json) }
}

test("全新播种收录地皮与植物：描述符与磁盘字节一致、blob 可取", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tactics-studio-placeables-"))
	const database = join(directory, "projects.json")
	let server
	try {
		server = startServer(database)
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const result = await seedBuiltinContent({ baseUrl: base, gameRoot })
		assert.equal(result.projectId, FIXED_PROJECT_ID)

		const library = (await json(fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets`)).json.library
		const byId = assertPlaceablesInLibrary(library)

		// 真实 blob 可取：字节级比对磁盘 PNG。
		for (const [id, relativePath] of [
			["terrain_water", "tactics-studio/server/seed/terrain/water.png"],
			["plant_trees_pine_tree", "tiles/trees/pine_tree.png"],
		]) {
			const response = await bytes(fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets/${id}/blob`)
			assert.equal(response.status, 200, `${id} blob 应可取`)
			assert.ok(response.buffer.equals(readFileSync(join(gameRoot, relativePath))), `${id} blob 字节应与磁盘一致`)
			assert.equal(sha256Of(response.buffer), byId.get(id).sha256)
		}
	} finally {
		if (server) await stop(server)
		await rm(directory, { recursive: true, force: true })
	}
})

test("旧固定档案补齐地皮与植物，且已有资产/地图/发布保持不变", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tactics-studio-placeables-"))
	const database = join(directory, "projects.json")
	let server
	try {
		server = startServer(database)
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`

		// 第一遍：无 placeables 的旧档案（隔离 fixture 同款开关）。
		const legacy = await seedBuiltinContent({ baseUrl: base, gameRoot, includePlaceables: false })
		const legacyLibrary = (await json(fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets`)).json.library
		assert.ok(
			legacyLibrary.assets.every((asset) => !asset.id.startsWith("terrain_") && !asset.id.startsWith("plant_")),
			"旧档案不应包含可摆放素材",
		)
		const snapshot = await librarySnapshot(fetch, base)

		// 第二遍：新代码播种到旧档案 → 补齐 placeables，其余不动。
		await seedBuiltinContent({ baseUrl: base, gameRoot })
		const reconciled = (await json(fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets`)).json.library
		assertPlaceablesInLibrary(reconciled)
		const keptIds = reconciled.assets.map((asset) => asset.id).filter((id) => !id.startsWith("terrain_") && !id.startsWith("plant_")).sort()
		assert.deepEqual(keptIds, snapshot.assetIds, "已有建筑/角色素材不应增删")
		const after = await librarySnapshot(fetch, base)
		assert.deepEqual(after.mapDetails, snapshot.mapDetails, "种子地图草稿不应被覆盖")
		assert.equal(after.releasesJson, snapshot.releasesJson, "旧发布目录不应重发")

		// 用户编辑保留：改名后重播种不被覆盖。
		const pine = (await json(fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets/plant_trees_pine_tree`)).json.asset
		const renamed = await json(fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets/plant_trees_pine_tree`, {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ ...pine, name: "我的松树" }),
		})
		assert.equal(renamed.status, 200)
		await seedBuiltinContent({ baseUrl: base, gameRoot })
		const edited = (await json(fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/assets/plant_trees_pine_tree`)).json.asset
		assert.equal(edited.name, "我的松树", "用户改名不应被播种覆盖")
		assert.equal(legacy.projectId, FIXED_PROJECT_ID)
	} finally {
		if (server) await stop(server)
		await rm(directory, { recursive: true, force: true })
	}
})

test("画笔 helper 摆放地皮覆盖与植物引用并发布，manifest/ZIP 收录两类素材", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tactics-studio-placeables-"))
	const database = join(directory, "projects.json")
	let server
	try {
		server = startServer(database)
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		await seedBuiltinContent({ baseUrl: base, gameRoot })

		// 与 Web 画笔（AssetBrushPanel → shared/battlefield.mjs）同一套 helper。
		let document = {
			id: "placeable_showcase",
			name: "地皮植物发布演练",
			rows: ["...", ".f.", "..."],
			playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
			enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
		}
		document = setTileOverride(document, 0, 0, "terrain_water")
		document = placeProp(document, "plant_trees_pine_tree", 1, 1)
		assert.equal(document.tile_overrides["0,0"].asset_id, "terrain_water")
		assert.equal(document.props[0].asset_id, "plant_trees_pine_tree")

		const created = await json(fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/maps`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ document }),
		})
		assert.equal(created.status, 201)

		const level = await json(fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/levels`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ document: { mapId: created.json.id } }),
		})
		assert.equal(level.status, 201)
		const published = await json(fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/campaign-releases`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ levelIds: [level.json.id] }),
		})
		assert.ok([200, 201].includes(published.status), `发布应成功，实际 ${published.status}`)
		const manifest = published.json.manifest
		const files = manifest.files
		const byPath = new Map(files.map((file) => [file.path, file]))
		assert.ok(byPath.has("campaign/levels/1.json"), "发布应收录战役关卡")
		assert.ok(byPath.has("assets/library.json"), "发布应收录素材库清单")

		const waterDisk = readFileSync(join(gameRoot, "tactics-studio/server/seed/terrain/water.png"))
		const pineDisk = readFileSync(join(gameRoot, "tiles/trees/pine_tree.png"))
		const blobEntries = files.filter((file) => file.sha256 === sha256Of(waterDisk) || file.sha256 === sha256Of(pineDisk))
		assert.equal(blobEntries.length, 2, "manifest 应收录地皮与植物两个素材 blob")

		// 公共目录 manifest 可取，library.json blob 含两个素材描述符。
		const catalogManifest = await json(fetch, `${base}${published.json.release.manifest}`)
		assert.equal(catalogManifest.status, 200)
		const libraryFile = byPath.get("assets/library.json")
		const libraryBlob = await bytes(fetch, `${base}/api/v1/blobs/${libraryFile.sha256}`)
		assert.equal(libraryBlob.status, 200)
		const publishedLibrary = JSON.parse(libraryBlob.buffer.toString("utf8"))
		const publishedIds = publishedLibrary.assets.map((asset) => asset.id)
		assert.ok(publishedIds.includes("terrain_water"), "发布库应含地皮素材")
		assert.ok(publishedIds.includes("plant_trees_pine_tree"), "发布库应含植物素材")

		// 发布 ZIP：manifest 声明的文件全部在包内，素材字节与磁盘一致。
		const zipResponse = await bytes(
			fetch,
			`${base}/api/v1/catalog/${FIXED_PROJECT_ID}/releases/${published.json.version}/package.zip`,
		)
		assert.equal(zipResponse.status, 200)
		const archive = unzipSync(new Uint8Array(zipResponse.buffer))
		for (const file of files) assert.ok(archive[file.path] !== undefined, `ZIP 应含 ${file.path}`)
		for (const entry of blobEntries) {
			const expected = entry.sha256 === sha256Of(waterDisk) ? waterDisk : pineDisk
			assert.ok(Buffer.from(archive[entry.path]).equals(expected), `ZIP 内 ${entry.path} 字节应与磁盘一致`)
		}
	} finally {
		if (server) await stop(server)
		await rm(directory, { recursive: true, force: true })
	}
})
