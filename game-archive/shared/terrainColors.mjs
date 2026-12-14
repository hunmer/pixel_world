// terrainColors.mjs — 地形顶面色单一来源（server 缩略图与 src/features/maps/terrain.ts 共用）。
// 色值原出处：src/features/maps/terrain.ts 的 TERRAIN_META.color（等距/俯视网格同款）。

export const TERRAIN_COLORS = Object.freeze({
	plain: "#f3efe3",
	grass: "#cfe3bd",
	forest: "#9dbd8a",
	mountain: "#b3a184",
	fort: "#d9b382",
	village: "#e0c3a0",
	sand: "#ecdfae",
	snow: "#edf1f4",
	rocky: "#c4beb2",
	water: "#a7c8e4",
	wall: "#8f8f8f",
})

export const TERRAIN_COLOR_UNKNOWN = "#d8d3c8"

/** 等距侧壁取色：hex 按 amount（0..1）压暗；非法输入原样返回（同 src/features/maps/isoColors.ts）。 */
export function darkenHex(hex, amount) {
	if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return hex
	const r = Number.parseInt(hex.slice(1, 3), 16)
	const g = Number.parseInt(hex.slice(3, 5), 16)
	const b = Number.parseInt(hex.slice(5, 7), 16)
	const factor = 1 - Math.max(0, Math.min(1, amount))
	const channel = (value) => Math.max(0, Math.min(255, Math.round(value * factor)))
	return `#${[r, g, b].map((c) => channel(c).toString(16).padStart(2, "0")).join("")}`
}

/** 缩略图单位标记配色：与俯视网格 MapGridView.tsx 同款（我方蓝 / 敌方红）。 */
export const UNIT_COLORS = Object.freeze({ playerUnits: "#3b5b8c", enemyUnits: "#a32b37", npcUnits: "#bd8d32" })
