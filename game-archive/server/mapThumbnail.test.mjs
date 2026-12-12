import assert from "node:assert/strict"
import { test } from "node:test"
import { renderMapThumbnail } from "./mapThumbnail.mjs"
import { clearBlockCell, ensureBlockLayout, setBlockHeight } from "../shared/battlefield.mjs"

// mapThumbnail.test.mjs — 缩略图生成器单测：结构、下采样、显式高度与容错。

const rowsDocument = {
	id: "thumb_draft",
	name: "缩略图草稿",
	rows: ["...", ".f.", "..."],
	playerUnits: [{ class: "swordsman", name: "罗兰", x: 0, y: 1 }],
	enemyUnits: [{ class: "berserker", name: "血斧", x: 2, y: 1, is_boss: true }],
}

function decode(thumbnail) {
	assert.match(thumbnail, /^data:image\/svg\+xml;base64,/)
	return Buffer.from(thumbnail.split(",")[1], "base64").toString("utf8")
}

test("极小草稿：生成含 defs/use/单位圆点的等距 SVG", () => {
	const thumbnail = renderMapThumbnail(rowsDocument)
	assert.ok(thumbnail)
	const svg = decode(thumbnail)
	assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="-?\d+/)
	// 9 格 × 3 面 = 27 个 use；双方单位各一个圆点（boss 带白描边）。
	assert.equal((svg.match(/<use /g) ?? []).length, 27)
	assert.equal((svg.match(/<circle /g) ?? []).length, 2)
	assert.ok(svg.includes('stroke="#fff"'), "boss 单位应有白描边")
	// 顶面菱形 def 以 (0,-8) 起点（TILE_W 32 / TILE_H 16 契约）。
	assert.ok(svg.includes('d="M0 -8 16 0 0 8 -16 0Z"'))
})

test("超宽网格下采样：最长边收敛到 40 以内", () => {
	const wide = {
		...rowsDocument,
		rows: Array.from({ length: 2 }, () => ".".repeat(100)),
		playerUnits: [{ class: "swordsman", name: "罗兰", x: 0, y: 0 }],
		enemyUnits: [{ class: "berserker", name: "血斧", x: 99, y: 0 }],
	}
	const svg = decode(renderMapThumbnail(wide))
	// ceil(100/3)=34 列；2 行按 scale=3 合并为 1 行 → 34 格 × 3 面 = 102 个 use。
	assert.equal((svg.match(/<use /g) ?? []).length, 102)
})

test("显式 block_layout：高度档进入侧壁 def 且缩略图仍生成", () => {
	const lifted = setBlockHeight(ensureBlockLayout(rowsDocument), 1, 1, 6)
	const svg = decode(renderMapThumbnail(lifted))
	// 显式布局视觉顶层 = 站立层（无 water 折减），z=6 应直接进入侧壁 def id。
	assert.ok(svg.includes("_6"), "站立层 6 应产生对应高度档侧壁 def")
})

test("缩略图跳过显式空格，普通 0 层格仍有方块", () => {
	const layout = setBlockHeight(ensureBlockLayout(rowsDocument), 0, 0, 0)
	const cleared = clearBlockCell(layout, 1, 1)
	const svg = decode(renderMapThumbnail(cleared))
	assert.equal((svg.match(/<use /g) ?? []).length, 24)
})

test("无法渲染的输入返回 null 而不抛错", () => {
	assert.equal(renderMapThumbnail(null), null)
	assert.equal(renderMapThumbnail({ no: "grid" }), null)
	assert.equal(renderMapThumbnail({ ...rowsDocument, rows: ["..", "..."] }), null, "参差行应解析失败")
})
