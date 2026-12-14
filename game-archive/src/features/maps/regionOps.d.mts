// regionOps.d.mts — regionOps.mjs 的类型声明（模式同 shared/battlefield.d.mts）。

import type { BuildingFootprint } from "../../../shared/battlefield.mjs"

export type RegionUnitSide = "playerUnits" | "enemyUnits" | "npcUnits"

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

export function brushRect(x: number, y: number, size: number): Rect
export function brushCellKeys(grid: string[][], x: number, y: number, size: number): string[]

export interface RegionSnapshotUnit {
  side: RegionUnitSide
  classId: string
  dx: number
  dy: number
  /** 1..9；缺省 1。 */
  level?: number
  name?: string
  assetId?: string
  characterId?: string
  isBoss?: boolean
}

/** 地块覆盖层（键 "dx,dy" 相对快照左上角）。 */
export interface RegionTileOverrides {
  [key: string]: string
}

export interface RegionSnapshotProp {
  dx: number
  dy: number
  assetId: string
}

export interface RegionSnapshot {
  width: number
  height: number
  terrain: string[][]
  units: RegionSnapshotUnit[]
  /** 每格站立层（提供 standLevels 时才有；与 terrain 同形状）。 */
  z?: number[][]
  /** 无方块格子的相对坐标键。 */
  emptyCells?: string[]
  /** 地块覆盖层（提供 document 时才有）。 */
  tileOverrides?: RegionTileOverrides
  /** 植物层（提供 document 时才有）。 */
  props?: RegionSnapshotProp[]
}

export interface RegionSnapshotInput {
  grid: string[][]
  units: ReadonlyArray<{
    side: RegionUnitSide
    x: number
    y: number
    classId?: string
    level?: number
    name?: string
    assetId?: string
    characterId?: string
    isBoss?: boolean
  }>
  rect: Rect
  /** 可选：返回每格站立层的取值函数（显式布局取 z_at，隐式取地形表）。 */
  standLevels?: (x: number, y: number) => number
  /** 可选：地图文档——提供时抓取五层快照（覆盖/植物随行）。 */
  document?: object
}

export interface RegionPasteOptions {
  includeTerrain?: boolean
  includeUnits?: boolean
  /** 粘贴高度层（snapshot 带 z 时；隐式地图会先升级为显式 block_layout）。 */
  includeHeights?: boolean
  includeOverrides?: boolean
  includeProps?: boolean
}

export interface RegionPasteResult {
  document: object
  /** 落在不可站人地形（water/wall）上被丢弃的快照单位数。 */
  droppedUnits: number
}

export interface RegionMoveResult {
  document: object
  droppedUnits: number
  moved: boolean
}

export type RegionMoveSourceFill =
  | { mode: "empty" | "edge" }
  | { mode: "block"; block: { kind: "terrain" | "asset"; id: string } }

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
export function applyHeightStroke(
  document: object, keys: ReadonlyArray<string>, delta: 1 | -1,
  footprints?: { buildingFootprints?: Record<string, BuildingFootprint>; plantFootprints?: Record<string, BuildingFootprint> },
): object
export function applyMoveHeight(
  document: object, rect: Rect | undefined, ids: readonly string[] | undefined, delta: number,
  footprints: NonNullable<Parameters<typeof applyHeightStroke>[3]>,
): object
export function applyRegionPaste(
  document: object,
  snapshot: RegionSnapshot,
  targetX: number,
  targetY: number,
  options?: RegionPasteOptions,
): RegionPasteResult
/** 粘贴预检（预览绿/红框）：目标矩形完整界内即合法。 */
export function isRegionPasteValid(
  document: object,
  snapshot: RegionSnapshot,
  targetX: number,
  targetY: number,
): boolean
/** 区域移动：标准区域层、原始植物记录和完整落在源区内的建筑一起平移。 */
export function applyRegionMove(
  document: object, rect: Rect, dx: number, dy: number, footprints?: Record<string, BuildingFootprint>,
  sourceFill?: RegionMoveSourceFill,
): RegionMoveResult
export function applyBuildingMove(
  document: object, instanceId: string, x: number, y: number, footprints?: Record<string, BuildingFootprint>,
): object
export function applyBuildingsMove(
  document: object, instanceIds: readonly string[], dx: number, dy: number, footprints?: Record<string, BuildingFootprint>,
): object
export function planBuildingSwap(
  document: object, ids: readonly string[], dx: number, dy: number, footprints?: Record<string, BuildingFootprint>,
): { document: object; otherId: string }
export type BuildingBatchAction = "clockwise" | "counterclockwise" | "grow" | "shrink"
export function applyBuildingBatchAdjustment(
  document: object, instanceIds: readonly string[], action: BuildingBatchAction, footprints?: Record<string, BuildingFootprint>,
): object
export function buildingGridWidth(rotation: number, footprint?: BuildingFootprint): number
export function stepBuildingScale(baseWidth: number, scale: number, step: 1 | -1): number | undefined
export function removeSelectedScenery(document: object, buildingIds: readonly string[], plantIndices: readonly number[]): object
export function rotatedRegionRect(rect: Rect, turns: number): Rect
export function applyRegionRotation(
  document: object, rect: Rect, quarterTurns: number, footprints?: Record<string, BuildingFootprint>,
): { document: object; rect: Rect }
