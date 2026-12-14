import type { RefObject } from "react"
import type * as THREE from "three"
import type { PreviewCaptureOptions } from "../mapPreviewCapture"
import type { Rect } from "../regionOps.mjs"
import type { ShapePresetPreview } from "../shapePresets.mjs"
import type { RegionResize } from "../regionResize"
import type { PixelBounds, SceneAssetRenderMeta, SceneAssetSource } from "../sceneBillboard.mjs"
import type { createTerrainMaterial } from "../terrainMaterial"
import type { BuildingFocusRequest, BuildingMoveFootprint, CanvasBuildingFootprint, CanvasPlant, OpenBuildingActions, SceneryTarget, UnitSide, UnitView } from "../types"
import type { MapTorch } from "../torchBrush.mjs"
import type { UnitPortraits } from "../unitPortraits"

export interface BuildingView extends CanvasBuildingFootprint {
  /** 素材库建筑 ID（缺省/无贴图时回退色块体块）。 */
  assetId?: string
  /** 摆放朝向 0-3（帧选择：posmod(quadrant - rotation, 4)）。 */
  rotation?: number
  /** 建筑实例缩放；同时影响有效占地。 */
  scale?: number
}

export interface Map3DViewProps {
  grid: string[][]
  blockLayout: { default_z?: number; cells?: Array<{ x: number; y: number; z: number }> } | undefined
  torches?: readonly MapTorch[]
  tileOverrides: ReadonlyMap<string, string>
  quadrant: 0 | 1 | 2 | 3
  showCoordinates?: boolean
  units: UnitView[]
  portraits: UnitPortraits
  pickPortraits: boolean
  blockPicking?: boolean
  onToggleBlockPicking?: () => void
  /** 快捷键帮助浮层开关（状态栏图标按钮）。 */
  showHelp?: boolean
  onToggleHelp?: () => void
  selection: { side: UnitSide; index: number } | null
  targetCell: [number, number] | null
  onActivate: (x: number, y: number) => void
  onSelectBuilding?: (instanceId: string) => void
  onOpenBuildingActions?: OpenBuildingActions
  onToggleScenery?: (target: SceneryTarget) => void
  selectedSceneryCells?: ReadonlySet<string>
  selectedBuildingIds?: ReadonlySet<string>
  onCopyBuilding?: (instanceId: string, x: number, y: number) => void
  strokeKeys?: readonly string[] | null
  brushPreviewSize?: number
  bandRect?: Rect | null
  regionRect?: Rect | null
  regionResize?: RegionResize
  pasteRect?: { rect: Rect; valid: boolean } | null
  shapePresetPreview?: ShapePresetPreview
  buildingBrush?: Omit<BuildingView, "x" | "y"> | null
  buildingMovePreview?: readonly BuildingView[]
  buildingMoveFootprint?: BuildingMoveFootprint
  pickBuildingForMove?: boolean
  plantBrush?: boolean
  pickScenery?: boolean
  movementCosts?: ReadonlyMap<string, number>
  movementPath?: ReadonlySet<string>
  onPointerDownCell?: (x: number, y: number, building?: CanvasBuildingFootprint) => void
  onPointerEnterCell?: (x: number, y: number, dragging: boolean, dz?: number) => void
  onPointerLeaveCell?: () => void
  // Ctrl/⌘ + 左键拖动 = 框选编辑区域；滚轮缩放、中/右键或空格+左键拖拽平移。
  onRegionSelect?: (rect: Rect) => void
  isTerrainShortcutHeld?: () => boolean
  onClearRegionSelection?: () => void
  onRotate?: (direction: "counterclockwise" | "clockwise" | "reset") => void
  // 场景实体：植物与建筑（占地已含旋转展宽；assetId 命中素材贴图时用真实 billboard）。
  propsList: CanvasPlant[]
  buildings: BuildingView[]
  buildingFocus?: BuildingFocusRequest | null
  // 素材贴图来源（assetId → blob URL + render 元数据）；缺省时全部回退几何色块。
  assetSources?: ReadonlyMap<string, SceneAssetSource>
  /** 地图包自审：在所需纹理和实体都已绘制后捕获画布。 */
  onPreviewCapture?: (result: Blob | Error, crop?: Rect) => void
  previewCaptureOptions?: PreviewCaptureOptions
  /** 纯语义色块模式：关闭贴图纹理、建筑改用纯色盒体，便于与原图色块标注直接对比布局。 */
  flatColor?: boolean
}

export interface SceneBundle {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.OrthographicCamera
  world: THREE.Group
  terrain: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshBasicMaterial> | null
  terrainMaterial: THREE.MeshBasicMaterial
  terrainOverrides: Parameters<typeof createTerrainMaterial>[1]
  terrainOverrideSlots: Map<string, number>
  overlay: THREE.InstancedMesh | null
  overlayCapacity: number
  trees: THREE.Group
  buildingsGroup: THREE.Group
  buildingHighlightGroup: THREE.Group
  buildingHighlights: Map<THREE.Object3D, THREE.Object3D>
  selectedBuildingIds: ReadonlySet<string> | undefined
  hoveredBuilding: BuildingView | null
  unitsGroup: THREE.Group
  portraitMaterials: Map<string, THREE.SpriteMaterial>
  ring: THREE.Mesh
  marker: THREE.Mesh
  hoverBox: THREE.LineSegments
  regionBox: THREE.LineSegments
  raycaster: THREE.Raycaster
  bakedBox: THREE.BoxGeometry
  treeGeo: THREE.BufferGeometry
  roofGeo: THREE.BufferGeometry
  materials: THREE.Material[]
  basePosition: THREE.Vector3
  panOffset: THREE.Vector3
  /** 已装配的素材贴图（assetId → 纹理/材质/逐帧几何/元数据）。 */
  sprites: Map<string, SpriteVisual>
}

/** 已装配的素材 sprite：纹理 + 材质 + 逐帧 UV 几何 + 摆放元数据。 */
export interface SpriteVisual {
  assetId: string
  frames: number
  widthPx: number
  heightPx: number
  frameBounds: PixelBounds[]
  alpha: Uint8Array
  render: SceneAssetRenderMeta | null
  texture: THREE.Texture
  material: THREE.MeshBasicMaterial
  geometries: THREE.PlaneGeometry[]
  objectUrl: string
}

export type SceneRef = RefObject<SceneBundle | null>

export interface GridDimensions {
  rows: number
  cols: number
  hasGrid: boolean
}

export interface Cell {
  x: number
  y: number
}

export interface InteractionState {
  dragging: boolean
  suppressClick: boolean
  downCell: Cell | null
  downBuildingId: string | null
  downPoint: Cell | null
  lastCellKey: string | null
  regionStart: Cell | null
  regionRect: Rect | null
  pan: { x: number; y: number; offset: THREE.Vector3 } | null
}
