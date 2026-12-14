// canvasResize.mjs — 画布尺寸调整内核（Photoshop「画布大小」口径）。
// 两种模式：
//   * absolute：指定新宽高 + 九宫格锚点，原内容按锚点对齐（锚点居中时
//     四边均分，奇数差右/下多一格）；
//   * edges：上下左右四边独立增量（可负 = 向内裁剪），参考 Photoshop
//     的 Relative 扩边。
// 实现组合复用 paintOps.resizeDocument：本模块负责锚点→平移量换算、
// 全量实体平移（单位/植物/建筑/地块覆盖/显式 block_layout.cells/胜利
// 条件占领格）与 seize 越界兜底，resizeDocument 负责地形交集重建、
// 扩出格补平原与越界实体剔除（建筑按占用格整栋判断）。
// 纯函数：不改输入；尺寸与偏移均无变化时返回原引用（幂等）。

import {
	BattlefieldError,
	DEFAULT_LEGEND,
	glyphForTerrain,
	terrainGrid,
} from "../../../shared/battlefield.mjs"
import { MAP_MIN_SIZE, resizeDocument } from "./paintOps.mjs"
import { MAP_GENERATION_MAX_CELLS } from "./biomes/generate.mjs"

const SIDES = ["playerUnits", "enemyUnits", "npcUnits"]

function isLayoutObject(value) {
	return value !== undefined && value !== null && typeof value === "object" && !Array.isArray(value)
}

function stripField(document, field) {
	const next = { ...document }
	delete next[field]
	return next
}

function assertInt(value, label) {
	if (!Number.isSafeInteger(value)) {
		throw new BattlefieldError(`「${label}」需为整数`, "size")
	}
	return value
}

// 锚点九宫格 → 水平/垂直分量（0 = 贴左/上，0.5 = 居中，1 = 贴右/下）。
function anchorFractions(anchor) {
	const horizontal = String(anchor).includes("left") ? 0 : String(anchor).includes("right") ? 1 : 0.5
	const vertical = String(anchor).includes("top") ? 0 : String(anchor).includes("bottom") ? 1 : 0.5
	return { horizontal, vertical }
}

// plan → { width, height, dx, dy }（新尺寸 + 原内容平移量）。
function resolvePlan(terrain, plan) {
	let width
	let height
	let dx
	let dy
	if (plan.mode === "edges") {
		assertInt(plan.left, "左")
		assertInt(plan.top, "上")
		assertInt(plan.right, "右")
		assertInt(plan.bottom, "下")
		width = terrain.width + plan.left + plan.right
		height = terrain.height + plan.top + plan.bottom
		dx = plan.left
		dy = plan.top
	} else {
		assertInt(plan.width, "宽度")
		assertInt(plan.height, "高度")
		width = plan.width
		height = plan.height
		const { horizontal, vertical } = anchorFractions(plan.anchor)
		// 旧内容平移量 = 新旧差 × 锚点分量（floor：奇数差时扩在右/下、
		// 裁在左/上——旧 (0,0) 在锚点 top-left 时不动，bottom-right 时
		// 旧右下角对齐新右下角）。
		dx = Math.floor((width - terrain.width) * horizontal)
		dy = Math.floor((height - terrain.height) * vertical)
	}
	if (width < MAP_MIN_SIZE || height < MAP_MIN_SIZE) {
		throw new BattlefieldError(`调整后画布至少需为 ${MAP_MIN_SIZE}×${MAP_MIN_SIZE}（得到 ${width}×${height}）`, "size")
	}
	if (width * height > MAP_GENERATION_MAX_CELLS) {
		throw new BattlefieldError(`画布面积最多为 ${MAP_GENERATION_MAX_CELLS} 格（得到 ${width}×${height}）`, "size")
	}
	return { width, height, dx, dy }
}

// 平移单位/植物/建筑：旧 (x,y) → 新 (x+dx,y+dy)。resizeDocument 只剔除
// 右/下越界（top-left 锚定前提），平移后坐标为负的条目在此自行剔除
// （缺坐标的异常条目原样保留，交给加载器校验——同 resizeDocument 惯例）。
function shiftPointList(list, dx, dy) {
	if (!Array.isArray(list)) return list
	const kept = []
	for (const entry of list) {
		if (!isLayoutObject(entry) || !Number.isInteger(entry.x) || !Number.isInteger(entry.y)) {
			kept.push(entry)
			continue
		}
		const x = entry.x + dx
		const y = entry.y + dy
		if (x < 0 || y < 0) continue
		kept.push({ ...entry, x, y })
	}
	return kept
}

function shiftOverrides(overrides, dx, dy) {
	if (!isLayoutObject(overrides)) return overrides
	const next = {}
	for (const [key, value] of Object.entries(overrides)) {
		const comma = key.indexOf(",")
		const kx = Number(key.slice(0, comma))
		const ky = Number(key.slice(comma + 1))
		if (comma <= 0 || !Number.isInteger(kx) || !Number.isInteger(ky)) {
			next[key] = value
			continue
		}
		next[`${kx + dx},${ky + dy}`] = value
	}
	return next
}

function shiftBlockCells(cells, dx, dy) {
	if (!Array.isArray(cells)) return cells
	return cells.map((entry) => {
		if (!isLayoutObject(entry) || !Number.isInteger(entry.x) || !Number.isInteger(entry.y)) return entry
		return { ...entry, x: entry.x + dx, y: entry.y + dy }
	})
}

// 平移地形：新格 (x,y) 取旧格 (x-dx,y-dy)，出界补 plain。
// rows 形状直接平移原字符（不经过地形名往返，保留原图例字形）；新格的
// plain 字形由 glyphForTerrain 反查（必要时返回扩展后的 legend）。
function shiftTerrain(document, terrain, width, height, dx, dy) {
	if (terrain.shape === "rows") {
		// terrainGrid 不返回图例：按 mergedLegend 同口径自行合并
		// （parseTerrain 已校验过文档 legend 的键形状）。
		const legend = isLayoutObject(document.legend)
			? { ...DEFAULT_LEGEND, ...document.legend }
			: { ...DEFAULT_LEGEND }
		const plain = glyphForTerrain(document, { legend }, "plain")
		const rows = []
		for (let y = 0; y < height; y += 1) {
			const cells = new Array(width)
			for (let x = 0; x < width; x += 1) {
				const sx = x - dx
				const sy = y - dy
				cells[x] = sx >= 0 && sy >= 0 && sx < terrain.width && sy < terrain.height
					? document.rows[sy][sx]
					: plain.glyph
			}
			rows.push(cells.join(""))
		}
		return { rows, legend: plain.legend }
	}
	const map = []
	const tokenized = terrain.shape === "map-string"
		? document.map.map((row) => String(row).split(/\s+/).filter((token) => token !== ""))
		: null
	for (let y = 0; y < height; y += 1) {
		const cells = new Array(width)
		for (let x = 0; x < width; x += 1) {
			const sx = x - dx
			const sy = y - dy
			if (sx >= 0 && sy >= 0 && sx < terrain.width && sy < terrain.height) {
				cells[x] = terrain.shape === "map-array" ? document.map[sy][sx] : tokenized[sy][sx]
			} else {
				cells[x] = "plain"
			}
		}
		map.push(terrain.shape === "map-array" ? cells : cells.join(" "))
	}
	return { map }
}

/**
 * 调整画布尺寸。plan 见模块头注释；options.footprints 为建筑占地表
 * （{ [assetId]: {w, h} }，UI 从项目素材库构建，缺失按 1×1）。
 * 返回 { document, width, height, removed }：removed 记录被裁掉的
 * 单位/植物/建筑条数与胜利条件占领格是否越界清除，供调用方提示。
 */
export function resizeCanvas(document, plan, options = {}) {
	const terrain = terrainGrid(document)
	const { width, height, dx, dy } = resolvePlan(terrain, plan)
	if (width === terrain.width && height === terrain.height && dx === 0 && dy === 0) {
		return {
			document,
			width,
			height,
			removed: { playerUnits: 0, enemyUnits: 0, props: 0, buildings: 0, seizeCleared: false },
		}
	}

	let shifted = { ...document }
	const nextTerrain = shiftTerrain(document, terrain, width, height, dx, dy)
	if (terrain.shape === "rows") {
		shifted.rows = nextTerrain.rows
		if (nextTerrain.legend !== undefined) shifted.legend = nextTerrain.legend
	} else {
		shifted.map = nextTerrain.map
	}
	for (const side of SIDES) {
		if (Array.isArray(shifted[side])) shifted[side] = shiftPointList(shifted[side], dx, dy)
	}
	if (Array.isArray(shifted.props)) shifted.props = shiftPointList(shifted.props, dx, dy)
	if (Array.isArray(shifted.buildings)) shifted.buildings = shiftPointList(shifted.buildings, dx, dy)
	if (isLayoutObject(shifted.tile_overrides)) shifted.tile_overrides = shiftOverrides(shifted.tile_overrides, dx, dy)
	const layout = shifted.block_layout
	if (isLayoutObject(layout)) {
		shifted.block_layout = { ...layout, cells: shiftBlockCells(layout.cells, dx, dy) }
	}
	const victory = shifted.victory
	if (isLayoutObject(victory) && victory.type === "seize" && Array.isArray(victory.cell)
		&& Number.isInteger(victory.cell[0]) && Number.isInteger(victory.cell[1])) {
		shifted.victory = { ...victory, cell: [victory.cell[0] + dx, victory.cell[1] + dy] }
	}

	let next = resizeDocument(shifted, width, height, options)

	// resizeDocument 不感知胜利条件：seize 占领格被裁出界时清除字段
	// （保存侧校验会拒绝越界占领格；清除后回到「未设置胜利条件」状态）。
	let seizeCleared = false
	const finalVictory = next.victory
	if (isLayoutObject(finalVictory) && finalVictory.type === "seize" && Array.isArray(finalVictory.cell)
		&& Number.isInteger(finalVictory.cell[0]) && Number.isInteger(finalVictory.cell[1])) {
		const [cx, cy] = finalVictory.cell
		if (cx < 0 || cy < 0 || cx >= width || cy >= height) {
			next = stripField(next, "victory")
			seizeCleared = true
		}
	}

	const removed = { playerUnits: 0, enemyUnits: 0, props: 0, buildings: 0, seizeCleared }
	for (const side of SIDES) {
		const before = Array.isArray(document[side]) ? document[side].length : 0
		const after = Array.isArray(next[side]) ? next[side].length : 0
		if (side !== "npcUnits" || before) removed[side] = Math.max(0, before - after)
	}
	removed.props = Math.max(0, (Array.isArray(document.props) ? document.props.length : 0) - (Array.isArray(next.props) ? next.props.length : 0))
	removed.buildings = Math.max(0, (Array.isArray(document.buildings) ? document.buildings.length : 0) - (Array.isArray(next.buildings) ? next.buildings.length : 0))

	return { document: next, width, height, removed }
}
