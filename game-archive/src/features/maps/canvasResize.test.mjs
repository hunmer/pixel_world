import assert from "node:assert/strict"
import { test } from "node:test"
import { BattlefieldError, blockLayoutLevelAt, inspectBattlefield, isBlockCellEmpty } from "../../../shared/battlefield.mjs"
import { MAP_MIN_SIZE } from "./paintOps.mjs"
import { MAP_GENERATION_MAX_CELLS } from "./biomes/generate.mjs"
import { resizeCanvas } from "./canvasResize.mjs"

// canvasResize.test.mjs — 画布尺寸调整（Photoshop「画布大小」口径）契约测试：
//   * absolute 模式：九宫格锚点决定原内容去向（居中时奇数差扩在右/下、
//     裁在左/上）；
//   * edges 模式：四边独立增量（可负 = 向内裁剪），扩出格补 plain；
//   * 实体整体平移：单位/植物/建筑/地块覆盖/显式 block_layout.cells/胜利
//     条件占领格随画布移动，越界实体剔除（建筑按占用格整栋判断）；
//   * seize 占领格被裁出界时清除胜利条件（保存侧校验拒绝越界占领格）；
//   * 纯函数：幂等（无变化返回原引用）、deepFreeze 输入不被 mutate。

function isPlainObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value)
}

function deepFreeze(value) {
	if (Array.isArray(value)) value.forEach(deepFreeze)
	else if (isPlainObject(value)) Object.values(value).forEach(deepFreeze)
	return Object.freeze(value)
}

function assertBattlefieldError(action, path, ...fragments) {
	let caught
	try {
		action()
	} catch (error) {
		caught = error
	}
	assert.ok(caught instanceof BattlefieldError, `应抛 BattlefieldError，实际: ${caught && caught.constructor.name}`)
	assert.equal(caught.path, path)
	for (const fragment of fragments) {
		assert.ok(caught.message.includes(fragment), `消息应包含「${fragment}」，实际: ${caught.message}`)
	}
	return caught
}

// 4×4 字符画草稿：森林 + 水域 + 雪地 + 平原，双层实体齐备。
const rowsDraft = {
	id: "rows_draft",
	name: "字符画草稿",
	rows: ["ff..", ".ww.", "..ss", "...."],
	legend: { f: "forest", w: "water", s: "snow" },
	playerUnits: [{ class: "swordsman", name: "罗兰", x: 0, y: 0 }],
	enemyUnits: [{ class: "berserker", name: "血斧", x: 3, y: 2 }],
	props: [{ x: 1, y: 1, asset_id: "bush" }],
	tile_overrides: { "1,1": { asset_id: "t_grass" } },
	victory: { type: "seize", cell: [3, 2] },
}

const clone = (value) => JSON.parse(JSON.stringify(value))

test("absolute + top-left：扩出的格补 plain，原内容不动", () => {
	const result = resizeCanvas(rowsDraft, { mode: "absolute", width: 6, height: 5, anchor: "top-left" })
	assert.equal(result.width, 6)
	assert.equal(result.height, 5)
	assert.deepEqual(result.document.rows, ["ff....", ".ww...", "..ss..", "......", "......"])
	assert.deepEqual(result.document.playerUnits, [{ class: "swordsman", name: "罗兰", x: 0, y: 0 }])
	assert.equal(result.document.enemyUnits[0].x, 3)
	assert.deepEqual(result.document.tile_overrides, { "1,1": { asset_id: "t_grass" } })
	assert.deepEqual(result.document.victory, { type: "seize", cell: [3, 2] })
	assert.equal(result.removed.playerUnits, 0)
	assert.equal(result.removed.enemyUnits, 0)
})

test("absolute + center：奇数差扩在右（4×4 → 5×4 只宽 +1）", () => {
	const result = resizeCanvas(rowsDraft, { mode: "absolute", width: 5, height: 4, anchor: "center" })
	// dx = floor((5-4)*0.5) = 0（左 0 右 1）；dy = floor(0*0.5) = 0。
	assert.deepEqual(result.document.rows, ["ff...", ".ww..", "..ss.", "....."])
	assert.equal(result.document.playerUnits[0].x, 0)
	assert.equal(result.document.enemyUnits[0].x, 3)
	assert.equal(result.document.enemyUnits[0].y, 2)
})

// 6×5 裁剪专用草稿（MAP_MIN_SIZE=4：4×4 无法再缩，裁剪场景用大图）。
const cropDraft = {
	...clone(rowsDraft),
	rows: ["ff....", ".ww...", "..ss..", "....m.", "......"],
	enemyUnits: [{ class: "berserker", name: "血斧", x: 5, y: 3 }],
	victory: { type: "seize", cell: [5, 3] },
}

test("absolute + center：奇数差裁在左上（6×5 → 4×4）", () => {
	const result = resizeCanvas(cropDraft, { mode: "absolute", width: 4, height: 4, anchor: "center" })
	// dx = floor((4-6)*0.5) = -1，dy = floor((4-5)*0.5) = -1（裁在左/上）。
	assert.deepEqual(result.document.rows, ["ww..", ".ss.", "...m", "...."])
	// 罗兰 (0,0)、植物 (1,1)→(0,0) 保留；血斧 (5,3) → (4,2)：x=4 ≥ 新宽 4，越界剔除。
	assert.deepEqual(result.document.playerUnits, [])
	assert.deepEqual(result.document.enemyUnits, [])
	assert.deepEqual(result.document.props, [{ x: 0, y: 0, asset_id: "bush" }])
	assert.deepEqual(result.document.tile_overrides, { "0,0": { asset_id: "t_grass" } })
	assert.equal(result.document.victory, undefined)
	assert.deepEqual(result.removed, { playerUnits: 1, enemyUnits: 1, props: 0, buildings: 0, seizeCleared: true })
	inspectBattlefield(result.document, { allowEmptySides: true })
})

test("absolute + bottom-right 缩：裁左上，内容右下角对齐", () => {
	const result = resizeCanvas(cropDraft, { mode: "absolute", width: 4, height: 4, anchor: "bottom-right" })
	// dx = floor((4-6)*1) = -2，dy = floor((4-5)*1) = -1：旧右下角贴新右下角。
	assert.deepEqual(result.document.rows, ["w...", "ss..", "..m.", "...."])
	assert.deepEqual(result.document.playerUnits, [])
	assert.deepEqual(result.document.enemyUnits, [{ class: "berserker", name: "血斧", x: 3, y: 2 }])
	assert.deepEqual(result.document.victory, { type: "seize", cell: [3, 2] })
	assert.equal(result.document.tile_overrides, undefined)
	assert.deepEqual(result.removed, { playerUnits: 1, enemyUnits: 0, props: 1, buildings: 0, seizeCleared: false })
	inspectBattlefield(result.document, { allowEmptySides: true })
})

test("edges：四边独立增量，可负（右扩 1、左裁 1）", () => {
	const result = resizeCanvas(rowsDraft, { mode: "edges", left: -1, top: 0, right: 1, bottom: 0 })
	assert.equal(result.width, 4)
	// dx = -1：原 (x,y) → 新 (x-1,y)，首列被裁，尾列补 plain。
	assert.deepEqual(result.document.rows, ["f...", "ww..", ".ss.", "...."])
	assert.deepEqual(result.document.playerUnits, [])
	assert.equal(result.document.enemyUnits[0].x, 2)
	assert.deepEqual(result.document.tile_overrides, { "0,1": { asset_id: "t_grass" } })
	assert.deepEqual(result.document.victory, { type: "seize", cell: [2, 2] })
})

test("edges：下方扩两行，地形与实体原位保留", () => {
	const result = resizeCanvas(rowsDraft, { mode: "edges", left: 0, top: 0, right: 0, bottom: 2 })
	assert.deepEqual(result.document.rows, ["ff..", ".ww.", "..ss", "....", "....", "...."])
	assert.equal(result.document.enemyUnits[0].y, 2)
	assert.deepEqual(result.document.victory, { type: "seize", cell: [3, 2] })
})

test("seize 占领格被裁出界时清除胜利条件", () => {
	const result = resizeCanvas(cropDraft, { mode: "edges", left: 0, top: 0, right: -1, bottom: 0 })
	// 血斧 (5,3) 与占领格 (5,3) 都越界：单位剔除、victory 清除。
	assert.deepEqual(result.document.enemyUnits, [])
	assert.equal(result.document.victory, undefined)
	assert.equal(result.removed.enemyUnits, 1)
	assert.equal(result.removed.seizeCleared, true)
	inspectBattlefield(result.document, { allowEmptySides: true })
})

test("显式 block_layout：cells 平移，z 与 empty 标记保留", () => {
	const draft = {
		...clone(rowsDraft),
		block_layout: { version: 1, default_z: 0, cells: [{ x: 0, y: 0, z: 5 }, { x: 3, y: 2, z: 1, empty: true }] },
	}
	const result = resizeCanvas(draft, { mode: "edges", left: 1, top: 1, right: 0, bottom: 0 })
	assert.equal(result.width, 5)
	assert.equal(result.height, 5)
	assert.equal(blockLayoutLevelAt(result.document.block_layout, 1, 1), 5)
	assert.equal(isBlockCellEmpty(result.document.block_layout, 4, 3), true)
	// 重建后的显式布局仍与原语义一致（差异格保留，其余 default_z）。
	assert.equal(blockLayoutLevelAt(result.document.block_layout, 0, 0), 0)
})

test("建筑：占用格整栋判断（2×2 footprint 部分越界整删）", () => {
	const draft = {
		...clone(cropDraft),
		buildings: [
			{ instance_id: "keep", asset_id: "fort", x: 4, y: 3, rotation: 0, scale: 1 },
			{ instance_id: "hut", asset_id: "hut", x: 0, y: 0, rotation: 0, scale: 1 },
		],
	}
	const footprints = { fort: { w: 2, h: 2 }, hut: { w: 1, h: 1 } }
	// 右侧裁 2 列（6×5 → 4×5）：fort 占 (4..5,3..4) 整栋越界删除；hut 完整保留。
	const result = resizeCanvas(draft, { mode: "edges", left: 0, top: 0, right: -2, bottom: 0 }, { footprints })
	assert.deepEqual(result.document.buildings, [{ instance_id: "hut", asset_id: "hut", x: 0, y: 0, rotation: 0, scale: 1 }])
	assert.equal(result.removed.buildings, 1)
	// 左侧扩 1：两栋都整体平移且完整保留。
	const shifted = resizeCanvas(draft, { mode: "edges", left: 1, top: 0, right: 0, bottom: 0 }, { footprints })
	assert.deepEqual(shifted.document.buildings.map((entry) => entry.x), [5, 1])
	assert.equal(shifted.removed.buildings, 0)
})

test("自定义图例下扩出格为 plain：'.' 被占用时反查备选字形", () => {
	const draft = {
		...clone(rowsDraft),
		legend: { ".": "forest", f: "forest", w: "water", s: "snow" },
	}
	const result = resizeCanvas(draft, { mode: "edges", left: 0, top: 0, right: 2, bottom: 0 })
	// "." 在该图例里指 forest：plain 反查到默认表的 "p" 字形。
	assert.deepEqual(result.document.rows.map((row) => row.slice(4)), ["pp", "pp", "pp", "pp"])
	inspectBattlefield(result.document, { allowEmptySides: true })
})

test("map-array 形状：保持矩阵形状平移扩展", () => {
	const draft = {
		id: "map_draft",
		name: "矩阵草稿",
		map: [
			["plain", "forest"],
			["water", "plain"],
		],
		playerUnits: [{ class: "swordsman", x: 1, y: 0 }],
	}
	const result = resizeCanvas(draft, { mode: "edges", left: 1, top: 1, right: 1, bottom: 1 })
	assert.deepEqual(result.document.map, [
		["plain", "plain", "plain", "plain"],
		["plain", "plain", "forest", "plain"],
		["plain", "water", "plain", "plain"],
		["plain", "plain", "plain", "plain"],
	])
	assert.deepEqual(result.document.playerUnits, [{ class: "swordsman", x: 2, y: 1 }])
})

test("幂等：尺寸与偏移均无变化时返回原引用", () => {
	const frozen = deepFreeze(clone(rowsDraft))
	const result = resizeCanvas(frozen, { mode: "absolute", width: 4, height: 4, anchor: "top-left" })
	assert.equal(result.document, frozen)
	assert.deepEqual(result.removed, { playerUnits: 0, enemyUnits: 0, props: 0, buildings: 0, seizeCleared: false })
})

test("纯函数：deepFreeze 输入不被 mutate（含平移路径）", () => {
	const frozen = deepFreeze({
		...clone(rowsDraft),
		block_layout: { version: 1, default_z: 0, cells: [{ x: 0, y: 0, z: 3 }] },
		buildings: [{ instance_id: "b", asset_id: "fort", x: 2, y: 1, rotation: 0, scale: 1 }],
	})
	const result = resizeCanvas(frozen, { mode: "edges", left: -1, top: 1, right: 2, bottom: -1 })
	// 4×4 → 5×4：旧 (x,y) → 新 (x-1,y+1)。
	assert.deepEqual(frozen.rows, ["ff..", ".ww.", "..ss", "...."])
	assert.deepEqual(frozen.playerUnits, [{ class: "swordsman", name: "罗兰", x: 0, y: 0 }])
	assert.equal(result.height, 4)
	// 罗兰 (0,0)→(-1,1) 剔除；血斧 (3,2)→(2,3) 保留；建筑 1×1 (2,1)→(1,2) 保留。
	assert.deepEqual(result.document.playerUnits, [])
	assert.equal(result.document.enemyUnits[0].x, 2)
	assert.equal(result.document.enemyUnits[0].y, 3)
	assert.equal(result.document.buildings[0].x, 1)
	assert.equal(result.document.buildings[0].y, 2)
	inspectBattlefield(result.document, { allowEmptySides: true })
})

test("校验：调整后过小 / 面积超限 / 非整数均抛错", () => {
	assertBattlefieldError(
		() => resizeCanvas(rowsDraft, { mode: "absolute", width: 2, height: 3, anchor: "center" }),
		"size", `${MAP_MIN_SIZE}×${MAP_MIN_SIZE}`,
	)
	assertBattlefieldError(
		() => resizeCanvas(rowsDraft, { mode: "edges", left: 0, top: 0, right: -1, bottom: 0 }),
		"size", `${MAP_MIN_SIZE}×${MAP_MIN_SIZE}`,
	)
	assertBattlefieldError(
		() => resizeCanvas(rowsDraft, { mode: "absolute", width: MAP_GENERATION_MAX_CELLS, height: 2, anchor: "center" }),
		"size", `${MAP_GENERATION_MAX_CELLS}`,
	)
	assertBattlefieldError(
		() => resizeCanvas(rowsDraft, { mode: "edges", left: 1.5, top: 0, right: 0, bottom: 0 }),
		"size", "整数",
	)
})
