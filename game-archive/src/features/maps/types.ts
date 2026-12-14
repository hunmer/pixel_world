import type { DocumentPropRef } from "./useDocumentProjections"

export type UnitSide = "playerUnits" | "enemyUnits" | "npcUnits"

export interface MapMeta {
  id: string
  name: string
  revision: number
  updatedAt: string
  /** 等距缩略图 data URI；服务端无法渲染时为 null（显示占位）。 */
  thumbnail: string | null
}

export interface MapRecord {
  id: string
  revision: number
  updatedAt: string
  document: unknown
}

export interface SharedFailure {
  message: string
  path?: string
}

export interface UnitView {
  side: UnitSide
  index: number
  x: number
  y: number
  classId?: string
  name?: string
  level?: number
  characterId?: string
  assetId?: string
  /** 固定对话组 id（unit.dialogue_id）；缺省 = 自动匹配。 */
  dialogueId?: string
  resistances?: Record<string, number>
  immunities?: string[]
  isBoss: boolean
}

export interface CanvasBuildingFootprint {
  /** 已旋转的局部格，随实例移动。 */
  offsets?: [number, number][]
  instanceId?: string
  locked?: boolean
  x: number
  y: number
  w: number
  h: number
}

export interface BuildingFocusRequest {
  instanceId: string
}

export interface BuildingMoveFootprint {
  cells: ReadonlySet<string>
  valid: boolean
}

export type OpenBuildingActions = (instanceId: string, clientX: number, clientY: number) => void

export type SceneryTarget = { kind: "building"; instanceId: string } | { kind: "plant"; plant: DocumentPropRef }

export interface CanvasPlant {
  x: number
  y: number
  assetId?: string
  documentProp?: DocumentPropRef
}

/** 网格/单位列表里定位一个单位的坐标（阵营 + 列表序号）。 */
export interface UnitSelection {
  side: UnitSide
  index: number
}

export interface VictoryView {
  type: string
  turns?: number
  cell?: [number, number]
  editable: boolean
  hasRaw: boolean
}

export type EditorTool =
  | "select"
  | "terrain"
  | "fill"
  | "pick"
  | "height-raise"
  | "height-lower"
  | "asset"
  | "erase"
  | "move"

export type GridShape = "rows" | "map-array" | "map-string" | "unknown"
