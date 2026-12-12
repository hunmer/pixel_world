// shapePresets.d.mts — shapePresets.mjs 的类型声明（模式同 paintOps.d.mts）。
// 参数化高度场与水域预设：纯函数生成，按锚点写入地图。

import type { MapBlock } from "./BlockSelector"
import type { Rect } from "./regionOps.d.mts"

/** 预设可调参数（宽高独立于区域大小，锚点=区域左上角）。 */
export interface ShapePresetParams {
	width: number
	height: number
	maxZ: number
	steepness: number
}

export interface ShapePresetDef {
	id: string
	label: string
	description: string
	water?: boolean
	params: ShapePresetParams
}

/** 内置预设清单（顺序即面板顺序）。 */
export const SHAPE_PRESETS: ShapePresetDef[]

/** 形状预设的宽高参数上限。 */
export const SHAPE_PRESET_MAX_SIZE: 40

/** 生成相对高度矩阵。水域预设中 null 表示水面范围外。 */
export function generateShapeZ(presetId: string, params?: Partial<ShapePresetParams>): (number | null)[][]

export interface ShapePresetPreview {
	field: (number | null)[][]
	water?: boolean
}

export function projectShapePreset(
	field: ShapePresetPreview["field"],
	anchor: Pick<Rect, "x" | "y">,
	grid: string[][],
	blockLayout?: object | null,
): { cells: Array<{ x: number; y: number; z: number; offset: number }>; clipped: number }

export interface ApplyShapePresetResult {
	document: object
	count: number
	clipped: number
}

export type ShapePresetBlocks = Partial<Record<number, MapBlock>>
/** 按高度层指定方块，或从候选数组中逐格随机选取。 */
export type ShapePresetPlacement = ShapePresetBlocks | readonly MapBlock[]

/**
 * 把预设高度场写入文档：锚点=rect 左上角，宽高取参数（独立于 rect 尺寸），
 * 高度以锚点原有站立层为基准。水域仅写入水面格，其他预设按配置写入方块。
 * 越界目标格计入 clipped。
 */
export function applyShapePreset(
	document: object,
	rect: Pick<Rect, "x" | "y">,
	presetId: string,
	params?: Partial<ShapePresetParams>,
	placement?: ShapePresetPlacement,
): ApplyShapePresetResult
