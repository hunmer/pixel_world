// regionOps.d.mts — regionOps.mjs 的类型声明（模式同 shared/battlefield.d.mts）。

export type RegionUnitSide = "playerUnits" | "enemyUnits"

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface CellPosition {
  x: number
  y: number
}

export interface RegionSnapshotUnit {
  side: RegionUnitSide
  classId: string
  dx: number
  dy: number
}

export interface RegionSnapshot {
  width: number
  height: number
  terrain: string[][]
  units: RegionSnapshotUnit[]
  /** 每格站立层（提供 standLevels 时才有；与 terrain 同形状）。 */
  z?: number[][]
}

export interface RegionSnapshotInput {
  grid: string[][]
  units: ReadonlyArray<{
    side: RegionUnitSide
    x: number
    y: number
    classId?: string
  }>
  rect: Rect
  /** 可选：返回每格站立层的取值函数（显式布局取 z_at，隐式取地形表）。 */
  standLevels?: (x: number, y: number) => number
}

export interface RegionPasteOptions {
  includeTerrain?: boolean
  includeUnits?: boolean
  /** 粘贴高度层（snapshot 带 z 时；隐式地图会先升级为显式 block_layout）。 */
  includeHeights?: boolean
}

export function cellKey(x: number, y: number): string
export function parseCellKey(key: string): CellPosition
export function dedupeCellKeys(keys: ReadonlyArray<string>): string[]
export function normalizeRect(a: CellPosition, b: CellPosition): Rect
export function rectCells(rect: Rect): CellPosition[]
export function rectCellKeys(rect: Rect): string[]
export function rectWithinGrid(rect: Rect, width: number, height: number): boolean
export function rectContains(rect: Rect, x: number, y: number): boolean
export function snapshotRegion(input: RegionSnapshotInput): RegionSnapshot
export function applyTerrainStroke(document: object, keys: ReadonlyArray<string>, terrainId: string): object
export function applyRegionPaste(
  document: object,
  snapshot: RegionSnapshot,
  targetX: number,
  targetY: number,
  options?: RegionPasteOptions,
): object
