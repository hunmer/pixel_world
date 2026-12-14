/** 锚点九宫格（Photoshop「画布大小」口径：原内容按锚点对齐）。 */
export type ResizeAnchor =
	| "top-left"
	| "top"
	| "top-right"
	| "left"
	| "center"
	| "right"
	| "bottom-left"
	| "bottom"
	| "bottom-right"

/**
 * 画布调整计划：
 *   * absolute — 固定大小：新宽高 + 锚点；
 *   * edges — 指定边扩展：四边独立增量（可负 = 向内裁剪）。
 */
export type ResizeCanvasPlan =
	| { mode: "absolute"; width: number; height: number; anchor: ResizeAnchor }
	| { mode: "edges"; left: number; top: number; right: number; bottom: number }

/** 调整结果：removed 记录被裁掉的实体条数与占领格是否越界清除。 */
export function resizeCanvas(
	document: object,
	plan: ResizeCanvasPlan,
	options?: {
		footprints?: { [assetId: string]: { w: number; h: number } }
	},
): {
	document: object
	width: number
	height: number
	removed: {
		playerUnits: number
		enemyUnits: number
		npcUnits?: number
		props: number
		buildings: number
		seizeCleared: boolean
	}
}
