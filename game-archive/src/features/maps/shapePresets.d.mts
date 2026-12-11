// shapePresets.d.mts — shapePresets.mjs 的类型声明（模式同 paintOps.d.mts）。
// 参数化方块高度场预设（山峰/圆丘/高原/山脊/火山口/台阶）：纯函数生成 +
// 锚点写入（只动高度层，隐式地图自动升级显式 block_layout）。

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
	params: ShapePresetParams
}

/** 内置预设清单（顺序即面板顺序）。 */
export const SHAPE_PRESETS: ShapePresetDef[]

/** 宽/高参数上限（与地图尺寸上限一致）。 */
export const SHAPE_PRESET_MAX_SIZE: 40

/** 生成高度场矩阵（椭圆归一半径；值已 clamp 到 0..16）。 */
export function generateShapeZ(presetId: string, params?: Partial<ShapePresetParams>): number[][]

export interface ApplyShapePresetResult {
	document: object
	count: number
	clipped: number
}

/**
 * 把预设高度场写入文档：锚点=rect 左上角，宽高取参数（独立于 rect 尺寸），
 * 只写高度层；越出地图边界的格跳过并计入 clipped。
 */
export function applyShapePreset(
	document: object,
	rect: Rect,
	presetId: string,
	params?: Partial<ShapePresetParams>,
): ApplyShapePresetResult
