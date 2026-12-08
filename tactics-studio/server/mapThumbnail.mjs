import { terrainGrid, terrainStandLevel } from "../shared/battlefield.mjs"
import { TERRAIN_COLOR_UNKNOWN, TERRAIN_COLORS, UNIT_COLORS, darkenHex } from "../shared/terrainColors.mjs"

// mapThumbnail.mjs — 战场草稿缩略图：从 document 渲染等距 SVG 并编码为 data URI。
// 契约对照 src/features/maps/MapIsoGridView.tsx 与 isoProjection.mjs（Godot 等距同款）：
//   TILE_W 32 / TILE_H 16（半宽 16 / 半高 8）、LEVEL_H 10、TOP_CENTER_OFFSET (0,-2)、
//   左壁 darken 0.28 / 右壁 darken 0.42、遮挡序 (x+y, x) 升序、顶面画在视觉顶层
//  （隐式地图 water 与邻格平齐：visual = stand - (water ? 0 : 1)）。
// 体积策略：<use> 复用按（地形, 高度档）生成的 <path> 定义；最长边超过 MAX_SIDE 的
// 网格先按块多数投票下采样（高度取块内最大，保山峰轮廓）；SVG 超过 MAX_SVG_BYTES
// 直接放弃（返回 null，字段为 null，前端显示占位）。

const HALF_W = 16
const HALF_H = 8
const LEVEL_H = 10
const TOP_DY = -2
const MAX_SIDE = 40
const MAX_SVG_BYTES = 262144
const PAD = 8

function isPlainObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** 站立层（对照 isoProjection.mjs standLevelAt）：显式 block_layout 稀疏表 + default_z 兜底；隐式用地形默认表。 */
function standLevelAt(grid, blockLayout, x, y) {
	if (y < 0 || y >= grid.length || x < 0 || x >= grid[y].length) return 0
	if (blockLayout) {
		for (const entry of blockLayout.cells ?? []) {
			if (entry && entry.x === x && entry.y === y) return entry.z
		}
		return typeof blockLayout.default_z === "number" ? blockLayout.default_z : 0
	}
	return terrainStandLevel(grid[y][x])
}

/** 视觉顶面层（对照 visualTopLevelAt）：显式 = 站立层；隐式 = 站立层 - (water ? 0 : 1)。 */
function visualTopLevelAt(grid, blockLayout, x, y) {
	const stand = standLevelAt(grid, blockLayout, x, y)
	if (blockLayout) return stand
	return grid[y][x] === "water" ? stand : stand - 1
}

function terrainColor(terrainId) {
	return TERRAIN_COLORS[terrainId] ?? TERRAIN_COLOR_UNKNOWN
}

/** 单位标记（x/y 已下采样换算；boss 半径加大并描白边）。 */
function parseUnits(document, scale, width, height) {
	const units = []
	for (const side of ["playerUnits", "enemyUnits"]) {
		for (const entry of document[side] ?? []) {
			if (!isPlainObject(entry)) continue
			const x = Math.floor((entry.x ?? -1) / scale)
			const y = Math.floor((entry.y ?? -1) / scale)
			if (x < 0 || y < 0 || x >= width || y >= height) continue
			units.push({ side, x, y, isBoss: entry.is_boss === true })
		}
	}
	return units
}

/**
 * 渲染 document 为等距缩略图 data URI。网格无法解析或体积超限时返回 null
 * （调用方容忍 null：列表照常返回，前端显示占位）。
 */
export function renderMapThumbnail(document) {
	if (!isPlainObject(document)) return null
	let terrain
	try {
		terrain = terrainGrid(document)
	} catch {
		return null
	}
	try {
		const svg = buildSvg(terrain, document)
		if (!svg || svg.length > MAX_SVG_BYTES) return null
		return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`
	} catch {
		return null
	}
}

function buildSvg(terrain, document) {
	const { width, height } = terrain
	if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null

	// 下采样：块多数投票选地形，高度取块内最大（保山峰轮廓）。
	const scale = Math.ceil(Math.max(width, height) / MAX_SIDE)
	const downWidth = Math.ceil(width / scale)
	const downHeight = Math.ceil(height / scale)
	const cells = []
	for (let y = 0; y < downHeight; y += 1) {
		for (let x = 0; x < downWidth; x += 1) {
			const votes = new Map()
			let visualTop = 0
			for (let sy = y * scale; sy < Math.min((y + 1) * scale, height); sy += 1) {
				for (let sx = x * scale; sx < Math.min((x + 1) * scale, width); sx += 1) {
					const id = terrain.grid[sy][sx]
					votes.set(id, (votes.get(id) ?? 0) + 1)
					visualTop = Math.max(visualTop, visualTopLevelAt(terrain.grid, document.block_layout, sx, sy))
				}
			}
			let best = null
			let bestCount = -1
			for (const [id, count] of votes) {
				if (count > bestCount || (count === bestCount && id < best)) {
					best = id
					bestCount = count
				}
			}
			cells.push({ x, y, terrainId: best ?? "plain", visualTop })
		}
	}

	const units = parseUnits(document, scale, downWidth, downHeight)
	const unitByCell = new Map()
	for (const unit of units) {
		unitByCell.set(`${unit.x},${unit.y}`, unit)
	}

	// <path> 定义按（面, 地形, 高度档）懒建，<use> 复用压缩体积。
	const defs = new Map()
	function defId(kind, terrainId, visualTop) {
		const colorIndex = terrainId in TERRAIN_COLORS ? Object.keys(TERRAIN_COLORS).indexOf(terrainId) : 99
		const id = kind === "top" ? `t${colorIndex}` : `${kind}${colorIndex}_${Math.max(0, visualTop)}`
		if (!defs.has(id)) {
			const fill = kind === "top" ? terrainColor(terrainId) : darkenHex(terrainColor(terrainId), kind === "left" ? 0.28 : 0.42)
			const wall = Math.max(0, visualTop) * LEVEL_H
			const d =
				kind === "top"
					? `M0 ${-HALF_H} ${HALF_W} 0 0 ${HALF_H} ${-HALF_W} 0Z`
					: kind === "left"
						? `M${-HALF_W} 0 0 ${HALF_H}v${wall}l${-HALF_W} ${-HALF_H}Z`
						: `M0 ${HALF_H} ${HALF_W} 0v${wall}l${-HALF_W} ${HALF_H}Z`
			defs.set(id, `<path id="${id}" d="${d}" fill="${fill}"/>`)
		}
		return id
	}

	// 遮挡序：(x+y) 对角线升序，同对角线内 x 递增（远格先画，近格覆盖）。
	cells.sort((a, b) => a.x + a.y - (b.x + b.y) || a.x - b.x)

	let minX = Infinity
	let maxX = -Infinity
	let minY = Infinity
	let maxY = -Infinity
	const body = []
	for (const cell of cells) {
		const cx = (cell.x - cell.y) * HALF_W
		const cy = (cell.x + cell.y) * HALF_H - cell.visualTop * LEVEL_H + TOP_DY
		const wall = Math.max(0, cell.visualTop) * LEVEL_H
		const leftId = defId("left", cell.terrainId, cell.visualTop)
		const rightId = defId("right", cell.terrainId, cell.visualTop)
		const topId = defId("top", cell.terrainId, cell.visualTop)
		body.push(`<use href="#${leftId}" x="${cx}" y="${cy}"/><use href="#${rightId}" x="${cx}" y="${cy}"/><use href="#${topId}" x="${cx}" y="${cy}"/>`)
		const unit = unitByCell.get(`${cell.x},${cell.y}`)
		if (unit) {
			const radius = unit.isBoss ? HALF_H - 1 : HALF_H - 3
			const stroke = unit.isBoss ? ` stroke="#fff" stroke-width="2"` : ""
			body.push(`<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${UNIT_COLORS[unit.side]}"${stroke}/>`)
		}
		minX = Math.min(minX, cx - HALF_W)
		maxX = Math.max(maxX, cx + HALF_W)
		minY = Math.min(minY, cy - HALF_H)
		maxY = Math.max(maxY, cy + HALF_H + wall + (unitByCell.has(`${cell.x},${cell.y}`) ? HALF_H : 0))
	}
	if (body.length === 0) return null
	const viewBox = `${minX - PAD} ${minY - PAD} ${maxX - minX + PAD * 2} ${maxY - minY + PAD * 2}`
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"><defs>${[...defs.values()].join("")}</defs>${body.join("")}</svg>`
}
