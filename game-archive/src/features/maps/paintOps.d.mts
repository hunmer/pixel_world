// paintOps.d.mts — paintOps.mjs 的类型声明（模式同 shared/battlefield.d.mts）。
// 地图编辑器笔刷/生成/替换/清空/调尺寸内核（map_editor_paint_ops.gd /
// battlefield_doc.gd / region_clipboard.gd 的 JS 端口，均为纯函数）。

import type { Rect } from "./regionOps.d.mts"

export const MAP_MIN_SIZE: 4
export const MAP_MAX_SIZE: 40
export const MAP_DEFAULT_WIDTH: 12
export const MAP_DEFAULT_HEIGHT: 9

/** 种子生成结果（默认图例 rows 形状，无单位）。 */
export interface GeneratedBattlefield {
  width: number
  height: number
  rows: string[]
}

/** 种子地形生成（同 seed + 同尺寸 → 同地图）。 */
export function generateBattlefieldDocument(options?: {
  seed?: string
  width?: number
  height?: number
}): GeneratedBattlefield

export interface FloodFillResult {
  document: object
  count: number
}

/** 地形洪水填充（同地形四连通扩散，填充格清地块覆盖）。 */
export function floodFillTerrain(document: object, x: number, y: number, terrainId: string): FloodFillResult

/** 素材洪水填充（同地形+同覆盖四连通，只写 tile_overrides）。 */
export function floodFillAsset(document: object, x: number, y: number, assetId: string): FloodFillResult

export interface FillRegionOptions {
  kind?: "terrain" | "asset"
  id?: string
  zLow?: number
  zHigh?: number
}

export interface FillRegionResult {
  document: object
  count: number
  leveled: number
  volume: boolean
  zHi: number
}

/**
 * 区域（体积）填充：矩形内逐格应用选择器内容；zLow !== zHigh 时为体积
 * 语义（全 footprint 填充 + 每列顶面找平 zHi）。
 */
export function fillRegion(document: object, rect: Rect, options?: FillRegionOptions): FillRegionResult

export interface CellPosition {
  x: number
  y: number
}

/** 条件替换·匹配（只读）：返回命中格数组。 */
export function matchCells(
  document: object,
  cells: ReadonlyArray<CellPosition>,
  sourceKind: "terrain" | "asset",
  sourceValue: string,
): CellPosition[]

/** 条件替换·写入：对命中格写目标（高度不动）。 */
export function writeCells(
  document: object,
  matched: ReadonlyArray<CellPosition>,
  destKind: "terrain" | "asset",
  destValue: string,
): { document: object; count: number }

/** 区域清空（地形回平原/高度回 default_z/清覆盖/删 units+props；建筑不动）。 */
export function clearRegion(
  document: object,
  rect: Rect,
  options?: { includeUnits?: boolean; includeProps?: boolean },
): { document: object; count: number }

/** 调整尺寸（保留左上交集；越界实体剔除；建筑整栋保留或剔除）。 */
export function resizeDocument(
  document: object,
  width: number,
  height: number,
  options?: {
    footprints?: { [assetId: string]: { w: number; h: number } }
  },
): object
