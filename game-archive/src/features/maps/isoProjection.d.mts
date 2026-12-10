// isoProjection.d.mts — 等距投影/拾取纯函数类型声明（对照 isoProjection.mjs）。
export interface ScreenPoint {
  x: number
  y: number
}

export interface CellPosition {
  x: number
  y: number
}

/** 视角常量（对照 iso_coords.gd / isometric_column_batch.gd）。 */
export const ISO: Readonly<{
  TILE_W: number
  TILE_H: number
  LEVEL_H: number
  BASIS_X: readonly [number, number]
  BASIS_Y: readonly [number, number]
  TOP_CENTER_OFFSET: readonly [number, number]
  PICK_MAX_LEVEL: number
}>
export const CAMERA_PITCH_3D: number
export const LEVEL_HEIGHT_3D: number

export function toScreen(x: number, y: number, level: number): ScreenPoint
export function toCell(sx: number, sy: number): CellPosition
export function standLevelAt(
  grid: readonly (readonly string[])[],
  blockLayout: { default_z?: number; cells?: ReadonlyArray<{ x: number; y: number; z: number }> } | undefined | null,
  x: number,
  y: number,
): number
export function visualTopLevelAt(
  grid: readonly (readonly string[])[],
  blockLayout: { default_z?: number; cells?: ReadonlyArray<{ x: number; y: number; z: number }> } | undefined | null,
  x: number,
  y: number,
): number
export function topCenter(
  x: number,
  y: number,
  grid: readonly (readonly string[])[],
  blockLayout: { default_z?: number; cells?: ReadonlyArray<{ x: number; y: number; z: number }> } | undefined | null,
): ScreenPoint
export function topPolygonCorners(center: ScreenPoint): [[number, number], [number, number], [number, number], [number, number]]
export function pointInDiamond(dx: number, dy: number): boolean
export function sortKey(viewX: number, viewY: number): number
export function docToView(x: number, y: number, quadrant: 0 | 1 | 2 | 3, width: number, height: number): CellPosition
export function viewToDoc(vx: number, vy: number, quadrant: 0 | 1 | 2 | 3, width: number, height: number): CellPosition
export function viewDimensions(width: number, height: number, quadrant: 0 | 1 | 2 | 3): [number, number]
export function pickCell(
  px: number,
  py: number,
  grid: readonly (readonly string[])[],
  blockLayout: { default_z?: number; cells?: ReadonlyArray<{ x: number; y: number; z: number }> } | undefined | null,
  quadrant?: 0 | 1 | 2 | 3,
): CellPosition | null
