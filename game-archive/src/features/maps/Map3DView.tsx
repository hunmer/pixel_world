// Map3DView.tsx — three.js 正交 dimetric 3D 画布：柱地形/植物/建筑/单位/覆盖层。
// 对照 Godot 3D 等距渲染契约（scripts/iso/ 柱地形 + battlefield_renderer 高度语义）：
//   柱高取站立层，单位/植物/建筑落柱顶；
//   拾取 = 对柱体 InstancedMesh raycast（遮挡优先，点侧壁命中该格）；
//   Godot 像素贴图覆盖真实顶面与侧壁，保留烘焙面明暗；图集不可用时回退地形色；
//   象限旋转旋转世界组而非相机，烘焙面明暗不随象限漂移（对齐「视角旋转只动相机」语义）；
//   植物 / 建筑优先用素材库贴图。建筑尺寸按 Three.js 占地投影换算，使用素材的 pivot
//   和四朝向帧，贴图缺失时回退树锥与色块体块。
// 交互：左键绘制、Ctrl 拖拽复制建筑、Ctrl/⌘ 框选、滚轮缩放及平移；Q/E/R 控制旋转。
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react"
import * as THREE from "three"
import { Pipette } from "lucide-react"
import { Button } from "@/components/ui/button"
import { studioFetch } from "../../studioFetch.mjs"
import { BLOCK_LAYOUT_MAX_Z, scaledBuildingFootprint } from "../../../shared/battlefield.mjs"
import { CAMERA_PITCH_3D as PITCH, LEVEL_HEIGHT_3D as LEVEL, standLevelAt } from "./isoProjection.mjs"
import { preparePreviewCanvas, type PreviewCaptureOptions } from "./mapPreviewCapture"
import { brushRect, rectContains } from "./regionOps.mjs"
import type { Rect } from "./regionOps.mjs"
import { RegionCornerHandles } from "./RegionCornerHandles"
import type { RegionResize } from "./regionResize"
import {
	billboardPlacement,
	depthLift,
	disposeSpriteSheet,
	frameForDirection,
	loadSpriteSheet,
	type LoadedSpriteSheet,
	type PixelBounds,
	type SceneAssetRenderMeta,
	type SceneAssetSource,
	type SpriteSheetLayoutInput,
} from "./sceneBillboard.mjs"
import { TERRAIN_COLOR_UNKNOWN, terrainMeta } from "./terrain"
import atlasLayout from "./terrain-atlas.json"
import atlasUrl from "./terrain-atlas.png"
import { addTerrainAtlasFaces, configureTerrainAtlasTexture, createTerrainMaterial, TERRAIN_DATA_ATTRIBUTE } from "./terrainMaterial"
import { loadTerrainFaces } from "./terrainOverrides"
import type { UnitSide, UnitView } from "./types"
import { unitKey, unitSideColor, type UnitPortraits } from "./unitPortraits"

const YAW = Math.PI / 4
const CAMERA_DISTANCE = 60
const EDGE_PAN_MARGIN = 28
const EDGE_PAN_SPEED = 480
const TERRAIN_ATLAS_ROWS = new Map(atlasLayout.terrainIds.flatMap(
  (id, row) => typeof id === "string" ? [[id, row] as const] : [],
))

interface BuildingView {
  x: number
  y: number
  w: number
  h: number
  instanceId?: string
  /** 素材库建筑 ID（缺省/无贴图时回退色块体块）。 */
  assetId?: string
  /** 摆放朝向 0-3（帧选择：posmod(quadrant - rotation, 4)）。 */
  rotation?: number
  /** 建筑实例缩放；同时影响有效占地。 */
  scale?: number
}

interface Map3DViewProps {
  grid: string[][]
  blockLayout: { default_z?: number; cells?: Array<{ x: number; y: number; z: number }> } | undefined
  tileOverrides: ReadonlyMap<string, string>
  quadrant: 0 | 1 | 2 | 3
  showCoordinates?: boolean
  units: UnitView[]
  portraits: UnitPortraits
  pickPortraits: boolean
  blockPicking?: boolean
  onToggleBlockPicking?: () => void
  selection: { side: UnitSide; index: number } | null
  targetCell: [number, number] | null
  onActivate: (x: number, y: number) => void
  onSelectBuilding?: (instanceId: string) => void
  onCopyBuilding?: (instanceId: string, x: number, y: number) => void
  strokeKeys?: readonly string[] | null
  brushPreviewSize?: number
  bandRect?: Rect | null
  regionRect?: Rect | null
  regionResize?: RegionResize
  pasteRect?: { rect: Rect; valid: boolean } | null
  buildingBrush?: Omit<BuildingView, "x" | "y"> | null
  plantBrush?: boolean
  pickScenery?: boolean
  movementCosts?: ReadonlyMap<string, number>
  movementPath?: ReadonlySet<string>
  onPointerDownCell?: (x: number, y: number) => void
  onPointerEnterCell?: (x: number, y: number, dragging: boolean) => void
  onPointerLeaveCell?: () => void
  // Ctrl/⌘ + 左键拖动 = 框选编辑区域；滚轮缩放、中/右键或空格+左键拖拽平移。
  onRegionSelect?: (rect: Rect) => void
  isTerrainShortcutHeld?: () => boolean
  onClearRegionSelection?: () => void
  onRotate?: (direction: "counterclockwise" | "clockwise" | "reset") => void
  // 场景实体：植物与建筑（占地已含旋转展宽；assetId 命中素材贴图时用真实 billboard）。
  propsList: Array<{ x: number; y: number; assetId?: string }>
  buildings: BuildingView[]
  // 素材贴图来源（assetId → blob URL + render 元数据）；缺省时全部回退几何色块。
  assetSources?: ReadonlyMap<string, SceneAssetSource>
  /** 地图包自审：在所需纹理和实体都已绘制后捕获画布。 */
  onPreviewCapture?: (result: Blob | Error, crop?: Rect) => void
  previewCaptureOptions?: PreviewCaptureOptions
  /** 纯语义色块模式：关闭贴图纹理、建筑改用纯色盒体，便于与原图色块标注直接对比布局。 */
  flatColor?: boolean
}

interface SceneBundle {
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
  buildingHoverGroup: THREE.Group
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

function framePreview(bundle: SceneBundle, terrain: NonNullable<SceneBundle["terrain"]>) {
  const { scene, camera, renderer, trees, buildingsGroup, unitsGroup } = bundle
  scene.updateMatrixWorld(true)
  camera.updateMatrixWorld(true)
  terrain.computeBoundingBox()
  const bounds = terrain.boundingBox!.clone().applyMatrix4(
    new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, terrain.matrixWorld),
  )
  for (const node of [...trees.children, ...buildingsGroup.children, ...unitsGroup.children]) {
    const worldBounds = new THREE.Box3().setFromObject(node)
    bounds.union(worldBounds.applyMatrix4(camera.matrixWorldInverse))
  }
  const center = bounds.getCenter(new THREE.Vector3())
  const size = bounds.getSize(new THREE.Vector3())
  const aspect = renderer.domElement.width / renderer.domElement.height
  const halfH = Math.max(size.y / 2 + 0.8, (size.x / 2 + 0.8) / aspect)
  camera.left = center.x - halfH * aspect
  camera.right = center.x + halfH * aspect
  camera.top = center.y + halfH
  camera.bottom = center.y - halfH
  camera.updateProjectionMatrix()
}

/** 已装配的素材 sprite：纹理 + 材质 + 逐帧 UV 几何 + 摆放元数据。 */
interface SpriteVisual {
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

// billboard 世界向量（相机固定正交：视线 / 屏幕右方向为常量；象限只旋转 world 组）。
const UP_AXIS = new THREE.Vector3(0, 1, 0)
const WORLD_VIEW = new THREE.Vector3(
  Math.sin(YAW) * Math.cos(PITCH),
  Math.sin(PITCH),
  Math.cos(YAW) * Math.cos(PITCH),
)
const WORLD_RIGHT = new THREE.Vector3(Math.cos(YAW), 0, -Math.sin(YAW))
const PITCH_COS = Math.cos(PITCH)
const PITCH_SIN = Math.sin(PITCH)
const SPRITE_ALPHA_TEST = 0.1
const portraitUvCenter = new THREE.Vector2(0.5, 0.5)

/** 加载完成的 sprite 图 → 场景资源（纹理 Nearest/无 mipmap，alphaTest 对齐 Godot 0.1 裁剪）。 */
function createSpriteVisual(
  assetId: string,
  sheet: LoadedSpriteSheet,
  render: SceneAssetRenderMeta | null,
): SpriteVisual {
  const texture = new THREE.Texture(sheet.image)
  configureTerrainAtlasTexture(texture)
  texture.needsUpdate = true
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    alphaTest: SPRITE_ALPHA_TEST,
    side: THREE.DoubleSide,
  })
  const geometries: THREE.PlaneGeometry[] = []
  for (let frame = 0; frame < sheet.frames; frame += 1) {
    const geometry = new THREE.PlaneGeometry(1, 1)
    const uv = geometry.attributes.uv as THREE.BufferAttribute
    for (let vertex = 0; vertex < uv.count; vertex += 1) {
      uv.setX(vertex, (frame + uv.getX(vertex)) / sheet.frames)
    }
    geometries.push(geometry)
  }
  return {
    assetId,
    frames: sheet.frames,
    widthPx: sheet.widthPx,
    heightPx: sheet.heightPx,
    frameBounds: sheet.frameBounds,
    alpha: sheet.alpha,
    render,
    texture,
    material,
    geometries,
    objectUrl: sheet.objectUrl,
  }
}

function disposeSpriteVisual(visual: SpriteVisual): void {
  visual.material.dispose()
  visual.texture.dispose()
  for (const geometry of visual.geometries) geometry.dispose()
  URL.revokeObjectURL(visual.objectUrl)
}

function toLayoutInput(visual: SpriteVisual, frameIndex: number): SpriteSheetLayoutInput {
  return {
    widthPx: visual.widthPx,
    heightPx: visual.heightPx,
    frames: visual.frames,
    frameIndex,
    frameBounds: visual.frameBounds,
    render: visual.render,
  }
}

/** 建筑 displayScale 的源宽回退：帧 0 不透明内容宽（ground_width_px 缺失时）。 */
function contentWidthPxOf(visual: SpriteVisual): number {
  const bounds = visual.frameBounds[0]
  if (bounds && bounds.maxX > bounds.minX) return bounds.maxX - bounds.minX
  return visual.widthPx / Math.max(1, visual.frames)
}

function cellKeyOf(x: number, y: number): string {
  return `${x},${y}`
}

function visibleSceneryHit(hit: THREE.Intersection): boolean {
  const visual = hit.object.userData.visual as SpriteVisual | undefined
  if (!visual || !hit.uv) return true
  const x = Math.min(visual.widthPx - 1, Math.floor(hit.uv.x * visual.widthPx))
  const y = Math.min(visual.heightPx - 1, Math.floor((1 - hit.uv.y) * visual.heightPx))
  return visual.alpha[y * visual.widthPx + x] / 255 >= SPRITE_ALPHA_TEST
}

function clearBuildingHover(bundle: SceneBundle) {
  for (const root of bundle.buildingHoverGroup.children) {
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return
      const materials = Array.isArray(node.material) ? node.material : [node.material]
      for (const material of materials) material.dispose()
    })
  }
  bundle.buildingHoverGroup.clear()
  bundle.hoveredBuilding = null
}

function updateBuildingHover(bundle: SceneBundle, building: BuildingView | null) {
  if (bundle.hoveredBuilding === building) return
  clearBuildingHover(bundle)
  bundle.hoveredBuilding = building
  if (!building) return

  const tint = new THREE.Color("#8bdcff")
  for (const source of bundle.buildingsGroup.children) {
    if (source.userData.cell !== building) continue
    const highlight = source.clone()
    highlight.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return
      const tintMaterial = (material: THREE.Material) => {
        const copy = material.clone()
        const color = (copy as THREE.Material & { color?: THREE.Color }).color
        if (color instanceof THREE.Color) color.lerp(tint, 0.58)
        copy.transparent = true
        copy.opacity = 0.86
        copy.depthWrite = false
        copy.polygonOffset = true
        copy.polygonOffsetFactor = -1
        copy.polygonOffsetUnits = -1
        return copy
      }
      node.material = Array.isArray(node.material)
        ? node.material.map(tintMaterial)
        : tintMaterial(node.material)
      node.renderOrder = 10
    })
    bundle.buildingHoverGroup.add(highlight)
  }
}

function createPortraitMaterial(unit: UnitView, image?: HTMLImageElement): THREE.SpriteMaterial {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext("2d")!
  ctx.beginPath()
  ctx.arc(64, 64, 59, 0, Math.PI * 2)
  ctx.save()
  ctx.clip()
  ctx.fillStyle = "#172033"
  ctx.fillRect(0, 0, 128, 128)
  if (image) {
    const size = Math.min(image.naturalWidth, image.naturalHeight)
    ctx.drawImage(image, (image.naturalWidth - size) / 2, 0, size, size, 5, 5, 118, 118)
  } else {
    ctx.fillStyle = "#fff"
    ctx.font = "bold 52px sans-serif"
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(unit.side === "playerUnits" ? "我" : "敌", 64, 64)
  }
  ctx.restore()
  ctx.lineWidth = 8
  ctx.strokeStyle = unitSideColor[unit.side]
  ctx.stroke()
  if (unit.isBoss) {
    ctx.beginPath()
    ctx.arc(105, 23, 21, 0, Math.PI * 2)
    ctx.fillStyle = "#45270a"
    ctx.fill()
    ctx.fillStyle = "#ffe089"
    ctx.font = "bold 30px sans-serif"
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText("★", 105, 24)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return new THREE.SpriteMaterial({ map: texture, alphaTest: 0.5 })
}

function disposePortraitMaterial(material: THREE.SpriteMaterial) {
  material.map?.dispose()
  material.dispose()
}

/** 纯色块对比模式下的地形语义色（与 semantic_compare.py 严格共用同一调色板）。 */
function flatTerrainColor(terrainId: string | undefined, assetId: string | undefined): string {
  const aid = (assetId ?? "").toLowerCase()
  if (aid.includes("flagstone") || aid.includes("gravel_road") || aid.includes("cobble")) return "#CBD5E1"
  if (aid.includes("mud_rut") || aid.includes("wet_mud")) return "#92400E"
  switch (terrainId) {
    case "water": return "#0EA5E9"
    case "forest": return "#1B5E20"
    case "grass": return "#52C41A"
    case "rocky":
    case "mountain": return "#64748B"
    case "fort":
    case "wall": return "#475569"
    case "sand": return "#FDE047"
    case "snow": return "#F8FAFC"
    default: return "#F5C76E"
  }
}

/** 纯色块对比模式下的建筑语义色与盒高。 */
function flatBuildingStyle(assetId: string | undefined): { color: string; height: number } {
  const aid = (assetId ?? "").toLowerCase()
  if (aid.includes("bridge") || aid.includes("causeway")) return { color: "#F97316", height: 0.72 }
  if (aid.includes("wagon") || aid.includes("cart") || aid.includes("cage")) return { color: "#A855F7", height: 0.85 }
  if (aid.includes("crate") || aid.includes("barricade") || aid.includes("prop")) return { color: "#EC4899", height: 0.55 }
  if (aid.includes("wall") || aid.includes("gate") || aid.includes("palisade")) return { color: "#14B8A6", height: 0.65 }
  return { color: "#EF4444", height: 1.45 }
}

/** 烘焙面色的单位盒（几何底部在 y=0）：顶面 1.0、+X 0.72、+Z 0.58，其余 0.5。 */
function createBakedBoxGeometry(): THREE.BoxGeometry {
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  geometry.translate(0, 0.5, 0)
  const faceShade = [0.72, 0.72, 1.0, 0.5, 0.58, 0.58]
  const colors = new Float32Array(geometry.attributes.position.count * 3)
  for (let face = 0; face < 6; face += 1) {
    const shade = faceShade[face]
    for (let vertex = 0; vertex < 4; vertex += 1) {
      const index = (face * 4 + vertex) * 3
      colors[index] = shade
      colors[index + 1] = shade
      colors[index + 2] = shade
    }
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3))
  return geometry
}

export function Map3DView({
  grid,
  blockLayout,
  tileOverrides,
  quadrant,
  showCoordinates = false,
  units,
  portraits,
  pickPortraits,
  blockPicking,
  onToggleBlockPicking,
  selection,
  targetCell,
  onActivate,
  onSelectBuilding,
  onCopyBuilding,
  strokeKeys = null,
  brushPreviewSize = 1,
  bandRect = null,
  regionRect = null,
  regionResize,
  pasteRect = null,
  buildingBrush = null,
  plantBrush = false,
  pickScenery = false,
  movementCosts,
  movementPath,
  onPointerDownCell,
  onPointerEnterCell,
  onPointerLeaveCell,
  onRegionSelect,
  isTerrainShortcutHeld,
  onClearRegionSelection,
  onRotate,
  propsList,
  buildings,
  assetSources,
  onPreviewCapture,
  previewCaptureOptions,
  flatColor = false,
}: Map3DViewProps) {
  const fixedPreviewCamera = Boolean(previewCaptureOptions?.region || previewCaptureOptions?.crop)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const coordinateLayerRef = useRef<HTMLDivElement | null>(null)
  const regionHandlesRef = useRef<HTMLDivElement | null>(null)
  const bundleRef = useRef<SceneBundle | null>(null)
  const [webglFailed, setWebglFailed] = useState(false)
  const [hovered, setHovered] = useState<{ x: number; y: number } | null>(null)
  const [zoomPct, setZoomPct] = useState(100)
  const [regionDrag, setRegionDrag] = useState<Rect | null>(null)
  const [copyPreview, setCopyPreview] = useState<BuildingView | null>(null)
  const buildingCopy = useRef<{
    pointerId: number
    source: BuildingView
    startX: number
    startY: number
    moved: boolean
    offsetX: number
    offsetY: number
  } | null>(null)
  const [spacePan, setSpacePan] = useState(false)
  const [isPanning, setIsPanning] = useState(false)
  // 素材贴图装配完成时自增，驱动实体 effect 用真图重建 billboard。
  const [spriteTick, setSpriteTick] = useState(0)

  const rows = grid.length
  const cols = rows > 0 ? grid[0].length : 0
  const hasGrid = rows > 0 && cols > 0

  // 最新值引用（供挂载期一次性注册的监听与跨 effect 读取，避免陈旧闭包）。
  const gridRef = useRef(grid)
  gridRef.current = grid
  const blockRef = useRef(blockLayout)
  blockRef.current = blockLayout
  const overridesRef = useRef(tileOverrides)
  overridesRef.current = tileOverrides
  const terrainFacesCache = useRef(new WeakMap<SceneAssetSource, Promise<ImageData | null>>())
  const movementRef = useRef({ costs: movementCosts, path: movementPath })
  movementRef.current = { costs: movementCosts, path: movementPath }
  const cellListRef = useRef<Array<{ x: number; y: number }>>([])
  const topListRef = useRef<number[]>([])
  const edgePan = useRef(new THREE.Vector2())
  const interactionRef = useRef({
    dragging: false,
    suppressClick: false,
    downCell: null as { x: number; y: number } | null,
    downBuildingId: null as string | null,
    downPoint: null as { x: number; y: number } | null,
    lastCellKey: null as string | null,
    regionStart: null as { x: number; y: number } | null,
    regionRect: null as Rect | null,
    pan: null as { x: number; y: number; offset: THREE.Vector3 } | null,
  })
  const onActivateRef = useRef(onActivate)
  onActivateRef.current = onActivate
  const onSelectBuildingRef = useRef(onSelectBuilding)
  onSelectBuildingRef.current = onSelectBuilding
  const onRegionSelectRef = useRef(onRegionSelect)
  onRegionSelectRef.current = onRegionSelect
  const showCoordinatesRef = useRef(showCoordinates)
  showCoordinatesRef.current = showCoordinates

  const pathKey = useMemo(() => (movementPath ? [...movementPath].sort().join("|") : ""), [movementPath])

  useEffect(() => {
    function releaseSpace() {
      setSpacePan(false)
    }
    function onBlur() {
      releaseSpace()
      edgePan.current.set(0, 0)
      buildingCopy.current = null
      setCopyPreview(null)
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.code === "Space") releaseSpace()
    }
    window.addEventListener("keyup", onKeyUp)
    window.addEventListener("blur", onBlur)
    return () => {
      window.removeEventListener("keyup", onKeyUp)
      window.removeEventListener("blur", onBlur)
    }
  }, [])

  /** 水面方块比正常方块下沉半格以形成岸壁视差。 */
  const WATER_SURFACE_DROP = LEVEL * 0.5

  /** 显式布局的 z 指向方块顶面，z=0 仍有完整一层厚度（供建筑/单位基准使用）。 */
  const columnTop = useCallback(
    (x: number, y: number) => standLevelAt(gridRef.current, blockRef.current, x, y) * LEVEL,
    [],
  )

  /** 地形可视化顶面高度：水面格比正常方块向下偏移半格。 */
  const surfaceTop = useCallback(
    (x: number, y: number) =>
      columnTop(x, y) - (gridRef.current[y]?.[x] === "water" ? WATER_SURFACE_DROP : 0),
    [columnTop],
  )

  const applyMovementColors = useCallback(() => {
    const bundle = bundleRef.current
    if (!bundle || !bundle.terrain) return
    const { costs, path } = movementRef.current
    const localGrid = gridRef.current
    const terrain = bundle.terrain
    const data = terrain.geometry.getAttribute(TERRAIN_DATA_ATTRIBUTE)
    const tint = new THREE.Color()
    for (let index = 0; index < cellListRef.current.length; index += 1) {
      const cell = cellListRef.current[index]
      const key = cellKeyOf(cell.x, cell.y)
      const onPath = path?.has(key)
      const reachable = costs?.has(key)
      const assetId = overridesRef.current.get(key)
      if (flatColor) {
        data.setX(index, 0)
        terrain.setColorAt(index, tint.set(flatTerrainColor(localGrid[cell.y]?.[cell.x], assetId)))
        data.setY(index, 1)
        continue
      }
      const slot = assetId === undefined ? undefined : bundle.terrainOverrideSlots.get(assetId)
      const row = slot === undefined ? TERRAIN_ATLAS_ROWS.get(localGrid[cell.y]?.[cell.x]) ?? 0 : -1 - slot
      data.setX(index, row)
      const textured = bundle.terrainMaterial.map !== null && row !== 0
      const color = onPath ? "#1e40af" : reachable ? "#7dd3fc" : textured ? "#fff" :
        terrainMeta(localGrid[cell.y]?.[cell.x])?.color ?? TERRAIN_COLOR_UNKNOWN
      terrain.setColorAt(index, tint.set(color))
      // 保留可辨认的路径/可达颜色，仍可看见底下的贴图纹理。
      data.setY(index, onPath ? 0.86 : reachable ? 0.64 : 0)
    }
    data.needsUpdate = true
    if (terrain.instanceColor) terrain.instanceColor.needsUpdate = true
  }, [flatColor])

  // —— 场景装配（一次性；hasGrid 翻转时重建）——
  useEffect(() => {
    if (!hasGrid) return
    const container = containerRef.current
    if (!container) return
    const mount = container
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true })
    } catch (error) {
      console.error("WebGL 初始化失败", error)
      setWebglFailed(true)
      onPreviewCapture?.(new Error("无法创建 WebGL 上下文。"))
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))

    const scene = new THREE.Scene()
    scene.background = new THREE.Color("#2a2723")
    const camera = new THREE.OrthographicCamera(-20, 20, 15, -15, 1, 200)
    const pitchCos = Math.cos(PITCH)
    const basePosition = new THREE.Vector3(
      Math.sin(YAW) * pitchCos,
      Math.sin(PITCH),
      Math.cos(YAW) * pitchCos,
    ).multiplyScalar(CAMERA_DISTANCE)
    const panOffset = new THREE.Vector3()
    const world = new THREE.Group()
    scene.add(world)

    const bakedBox = createBakedBoxGeometry()
    const treeGeo = new THREE.ConeGeometry(0.26, 0.6, 6)
    treeGeo.translate(0, 0.3, 0)
    const roofGeo = new THREE.ConeGeometry(1, 1, 4)
    roofGeo.rotateY(Math.PI / 4)
    roofGeo.translate(0, 0.5, 0)

    const terrainOverrides = { texture: { value: null as THREE.Texture | null }, size: { value: new THREE.Vector2(1, 1) } }
    const terrainMaterial = createTerrainMaterial(atlasLayout, terrainOverrides)
    const overlayMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const treeMaterial = new THREE.MeshBasicMaterial({ color: "#3f7a44" })
    const wallMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, color: "#b09070" })
    const roofMaterial = new THREE.MeshBasicMaterial({ color: "#7c563f" })
    const ringMaterial = new THREE.MeshBasicMaterial({ color: "#f5f2e8" })
    const markerMaterial = new THREE.MeshBasicMaterial({ color: "#e0b13c" })
    const hoverMaterial = new THREE.LineBasicMaterial({ color: "#f5f2e8" })
    const regionMaterial = new THREE.LineBasicMaterial({ color: "#67e8f9", depthTest: false, depthWrite: false })

    const trees = new THREE.Group()
    const buildingsGroup = new THREE.Group()
    const buildingHoverGroup = new THREE.Group()
    const unitsGroup = new THREE.Group()
    world.add(trees, buildingsGroup, buildingHoverGroup, unitsGroup)

    const ringGeo = new THREE.TorusGeometry(0.34, 0.04, 8, 32)
    ringGeo.rotateX(Math.PI / 2)
    const ring = new THREE.Mesh(ringGeo, ringMaterial)
    ring.visible = false
    world.add(ring)

    const marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.18), markerMaterial)
    marker.visible = false
    world.add(marker)

    const hoverGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.98, 0.18, 0.98))
    const hoverBox = new THREE.LineSegments(hoverGeo, hoverMaterial)
    hoverBox.visible = false
    world.add(hoverBox)

    const regionGeometry = new THREE.BoxGeometry(1, 1, 1)
    const regionEdges = new THREE.EdgesGeometry(regionGeometry)
    regionGeometry.dispose()
    const regionBox = new THREE.LineSegments(regionEdges, regionMaterial)
    regionBox.visible = false
    regionBox.renderOrder = 4
    world.add(regionBox)

    const bundle: SceneBundle = {
      renderer,
      scene,
      camera,
      world,
      terrain: null,
      terrainMaterial,
      terrainOverrides,
      terrainOverrideSlots: new Map(),
      overlay: null,
      overlayCapacity: 0,
      trees,
      buildingsGroup,
      buildingHoverGroup,
      hoveredBuilding: null,
      unitsGroup,
      portraitMaterials: new Map(),
      ring,
      marker,
      hoverBox,
      regionBox,
      raycaster: new THREE.Raycaster(),
      bakedBox,
      treeGeo,
      roofGeo,
      materials: [
        terrainMaterial,
        overlayMaterial,
        treeMaterial,
        wallMaterial,
        roofMaterial,
        ringMaterial,
        markerMaterial,
        hoverMaterial,
        regionMaterial,
      ],
      basePosition,
      panOffset,
      sprites: new Map(),
    }
    bundleRef.current = bundle
    let disposed = false
    const atlasTexture = new THREE.TextureLoader().load(atlasUrl, (texture) => {
      if (disposed) return
      const image = texture.image as HTMLImageElement
      if (image.width !== atlasLayout.tileSize * atlasLayout.columns ||
          image.height !== atlasLayout.tileSize * atlasLayout.terrainIds.length) return
      configureTerrainAtlasTexture(texture)
      terrainMaterial.map = texture
      terrainMaterial.needsUpdate = true
      applyMovementColors()
    }, undefined, () => onPreviewCapture?.(new Error("无法加载内置地形图集。")))

    function applyCameraTransform() {
      camera.position.copy(basePosition).add(panOffset)
      camera.lookAt(panOffset)
      camera.updateProjectionMatrix()
    }

    function fitCamera() {
      const localGrid = gridRef.current
      const gridRows = localGrid.length
      const gridCols = gridRows > 0 ? localGrid[0].length : 0
      const width = mount.clientWidth || 640
      const height = mount.clientHeight || 420
      const diag = Math.max(gridCols + gridRows, 6)
      const needHalfW = diag * 0.42
      let needHalfH = diag * 0.27 + 3.5
      if (fixedPreviewCamera) {
        // 只按网格尺寸给出固定取景，给高度上限和底板留空间。
        const heightMargin = (BLOCK_LAYOUT_MAX_Z + 2) * LEVEL
        needHalfH = Math.max(needHalfH, diag / (2 * Math.SQRT2) * Math.sin(PITCH) + heightMargin * pitchCos)
        const distance = Math.max(CAMERA_DISTANCE, diag + heightMargin)
        basePosition.setLength(distance)
        camera.far = distance + diag + heightMargin
      }
      const aspect = width / Math.max(height, 1)
      let halfW = needHalfW
      let halfH = needHalfH
      if (needHalfH >= needHalfW / aspect) {
        halfH = needHalfH
        halfW = halfH * aspect
      } else {
        halfW = needHalfW
        halfH = halfW / aspect
      }
      camera.left = -halfW
      camera.right = halfW
      camera.top = halfH
      camera.bottom = -halfH
      renderer.setSize(width, height)
      applyCameraTransform()
    }

    fitCamera()
    const resizeObserver = new ResizeObserver(() => {
      edgePan.current.set(0, 0)
      fitCamera()
      renderer.render(scene, camera)
    })
    resizeObserver.observe(mount)

    renderer.domElement.style.touchAction = "none"
    renderer.domElement.style.display = "block"
    mount.appendChild(renderer.domElement)

    function onWheel(event: WheelEvent) {
      event.preventDefault()
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
      camera.zoom *= factor
      applyCameraTransform()
      setZoomPct(Math.round(camera.zoom * 100))
    }
    mount.addEventListener("wheel", onWheel, { passive: false })

    function onRelease(event: PointerEvent) {
      if (!event.isPrimary) return
      const state = interactionRef.current
      state.pan = null
      setIsPanning(false)
      if (event.button !== 0) return
      if (state.regionStart) {
        state.regionStart = null
        const rect = state.regionRect
        state.regionRect = null
        setRegionDrag(null)
        if (rect && onRegionSelectRef.current) onRegionSelectRef.current(rect)
        state.suppressClick = true
      }
      if (state.dragging) {
        if (!state.suppressClick && state.downCell) {
          if (state.downBuildingId) onSelectBuildingRef.current?.(state.downBuildingId)
          else onActivateRef.current(state.downCell.x, state.downCell.y)
        }
        state.dragging = false
        state.suppressClick = false
        state.downCell = null
        state.downBuildingId = null
        state.downPoint = null
        state.lastCellKey = null
      }
    }
    function onCancel(event: PointerEvent) {
      if (!event.isPrimary) return
      edgePan.current.set(0, 0)
      if (buildingCopy.current?.pointerId === event.pointerId) {
        buildingCopy.current = null
        setCopyPreview(null)
      }
      const state = interactionRef.current
      state.regionStart = null
      state.regionRect = null
      state.dragging = false
      state.suppressClick = false
      state.downCell = null
      state.downBuildingId = null
      state.downPoint = null
      state.lastCellKey = null
      state.pan = null
      setIsPanning(false)
      setRegionDrag(null)
    }
    window.addEventListener("pointerup", onRelease)
    window.addEventListener("pointercancel", onCancel)

    let frame = 0
    let lastFrameTime = performance.now()
    const coordinatePoint = new THREE.Vector3()
    const cornerPoint = new THREE.Vector3()
    const cameraRight = new THREE.Vector3()
    const cameraUp = new THREE.Vector3()
    function loop(now: number) {
      frame = requestAnimationFrame(loop)
      const elapsed = Math.min((now - lastFrameTime) / 1000, 0.05)
      lastFrameTime = now
      const direction = edgePan.current
      if (direction.lengthSq() > 0) {
        const worldPerPixel = (camera.right - camera.left) / (camera.zoom * Math.max(mount.clientWidth, 1))
        const distance = EDGE_PAN_SPEED * elapsed * worldPerPixel
        cameraRight.setFromMatrixColumn(camera.matrix, 0)
        cameraUp.setFromMatrixColumn(camera.matrix, 1)
        panOffset.addScaledVector(cameraRight, direction.x * distance)
        panOffset.addScaledVector(cameraUp, -direction.y * distance)
        applyCameraTransform()
      }
      marker.rotation.y += 0.02
      const handles = regionHandlesRef.current
      if (regionBox.visible && handles) {
        const width = mount.clientWidth
        const height = mount.clientHeight
        world.updateMatrixWorld(true)
        camera.updateMatrixWorld(true)
        for (const button of handles.children) {
          if (!(button instanceof HTMLButtonElement)) continue
          const { cornerX, cornerY } = button.dataset
          cornerPoint.set(
            regionBox.position.x + Number(cornerX) * regionBox.scale.x / 2,
            regionBox.position.y + regionBox.scale.y / 2,
            regionBox.position.z + Number(cornerY) * regionBox.scale.z / 2,
          ).applyMatrix4(world.matrixWorld).project(camera)
          button.style.left = `${(cornerPoint.x + 1) * width / 2}px`
          button.style.top = `${(1 - cornerPoint.y) * height / 2}px`
          button.style.visibility = "visible"
        }
      }
      const coordinateLayer = coordinateLayerRef.current
      if (showCoordinatesRef.current && coordinateLayer) {
        const canvasWidth = mount.clientWidth
        const canvasHeight = mount.clientHeight
        const currentGrid = gridRef.current
        const gridRows = currentGrid.length
        const gridCols = gridRows > 0 ? currentGrid[0].length : 0
        world.updateMatrixWorld(true)
        camera.updateMatrixWorld(true)
        const projectedByEdge = new Map<string, Array<{ index: number; element: HTMLElement; x: number; y: number }>>()
        for (const element of coordinateLayer.children) {
          if (!(element instanceof HTMLElement)) continue
          const index = Number(element.dataset.index)
          const axis = element.dataset.axis
          const edge = element.dataset.edge
          if (!Number.isInteger(index) || (axis !== "x" && axis !== "y") || !edge) continue

          let edgeKey: string
          if (axis === "x") {
            const farEdge = edge === "far"
            const row = farEdge ? gridRows - 1 : 0
            const z = farEdge ? gridRows / 2 + 0.65 : -gridRows / 2 - 0.65
            coordinatePoint.set(index + 0.5 - gridCols / 2, topListRef.current[row * gridCols + index] ?? 0, z)
            edgeKey = `x-${edge}`
          } else {
            const farEdge = edge === "far"
            const col = farEdge ? gridCols - 1 : 0
            const x = farEdge ? gridCols / 2 + 0.65 : -gridCols / 2 - 0.65
            coordinatePoint.set(x, topListRef.current[index * gridCols + col] ?? 0, index + 0.5 - gridRows / 2)
            edgeKey = `y-${edge}`
          }

          coordinatePoint.applyMatrix4(world.matrixWorld).project(camera)
          const visible = coordinatePoint.z >= -1 && coordinatePoint.z <= 1
          element.hidden = !visible
          if (visible) {
            const x = ((coordinatePoint.x + 1) / 2) * canvasWidth
            const y = ((1 - coordinatePoint.y) / 2) * canvasHeight
            element.style.left = `${x}px`
            element.style.top = `${y}px`
            const entries = projectedByEdge.get(edgeKey) ?? []
            entries.push({ index, element, x, y })
            projectedByEdge.set(edgeKey, entries)
          }
        }
        for (const entries of projectedByEdge.values()) {
          entries.sort((a, b) => a.index - b.index)
          const widestLabel = entries.reduce((width, entry) => Math.max(width, entry.element.offsetWidth), 0)
          const minSpacing = Math.max(20, widestLabel + 4)
          const crowded = entries.some((entry, index) => {
            const next = entries[index + 1]
            return next !== undefined && next.index === entry.index + 1 && Math.hypot(next.x - entry.x, next.y - entry.y) < minSpacing
          })
          if (crowded) {
            for (const entry of entries) entry.element.hidden = true
          }
        }
      }
      renderer.render(scene, camera)
    }
    frame = requestAnimationFrame(loop)

    return () => {
      cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      mount.removeEventListener("wheel", onWheel)
      window.removeEventListener("pointerup", onRelease)
      window.removeEventListener("pointercancel", onCancel)
      disposed = true
      atlasTexture?.dispose()
      terrainOverrides.texture.value?.dispose()
      if (bundle.terrain) {
        world.remove(bundle.terrain)
        bundle.terrain.geometry.dispose()
        bundle.terrain.dispose()
      }
      if (bundle.overlay) {
        world.remove(bundle.overlay)
        bundle.overlay.dispose()
      }
      for (const material of bundle.materials) material.dispose()
      clearBuildingHover(bundle)
      for (const material of bundle.portraitMaterials.values()) disposePortraitMaterial(material)
      for (const visual of bundle.sprites.values()) disposeSpriteVisual(visual)
      bundle.sprites.clear()
      for (const geometry of [bakedBox, treeGeo, roofGeo, ringGeo, hoverGeo, regionEdges, marker.geometry]) {
        geometry.dispose()
      }
      renderer.dispose()
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement)
      bundleRef.current = null
    }
    // hasGrid 翻转时整体重建（挂载/卸载语义；grid 内容变化由地形 effect 处理）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasGrid])

  const regionLow = regionResize?.low
  const regionHigh = regionResize?.high
  useEffect(() => {
    const box = bundleRef.current?.regionBox
    if (!box) return
    box.visible = Boolean(regionRect && regionLow !== undefined && regionHigh !== undefined)
    if (!regionRect || regionLow === undefined || regionHigh === undefined) return
    box.position.set(
      regionRect.x + regionRect.width / 2 - cols / 2,
      (regionLow + regionHigh) * LEVEL / 2 + 0.04,
      regionRect.y + regionRect.height / 2 - rows / 2,
    )
    box.scale.set(regionRect.width, (regionHigh - regionLow) * LEVEL, regionRect.height)
  }, [regionRect, regionLow, regionHigh, cols, rows, hasGrid])

  // —— 地形重建（网格/高度变化；同时重配覆盖层容量并刷移动着色）——
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !hasGrid) return
    if (bundle.terrain) {
      bundle.world.remove(bundle.terrain)
      bundle.terrain.geometry.dispose()
      bundle.terrain.dispose()
      bundle.terrain = null
    }
    const count = rows * cols
    const terrainGeometry = createBakedBoxGeometry()
    addTerrainAtlasFaces(terrainGeometry)
    const terrain = new THREE.InstancedMesh(terrainGeometry, bundle.terrainMaterial, count)
    const materialData = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)
    materialData.setUsage(THREE.DynamicDrawUsage)
    terrain.geometry.setAttribute(TERRAIN_DATA_ATTRIBUTE, materialData)
    const dummy = new THREE.Object3D()
    const cellList: Array<{ x: number; y: number }> = []
    const topList: number[] = []
    const bottom = blockLayout ? -LEVEL : 0
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        const index = cellList.length
        const top = surfaceTop(x, y)
        const height = Math.max(LEVEL * 0.5, top - bottom)
        materialData.setZ(index, height / LEVEL)
        dummy.position.set(x + 0.5 - cols / 2, bottom, y + 0.5 - rows / 2)
        dummy.scale.set(1, height, 1)
        dummy.rotation.set(0, 0, 0)
        dummy.updateMatrix()
        terrain.setMatrixAt(index, dummy.matrix)
        cellList.push({ x, y })
        topList.push(top)
      }
    }
    terrain.instanceMatrix.needsUpdate = true
    bundle.terrain = terrain
    cellListRef.current = cellList
    topListRef.current = topList
    bundle.world.add(terrain)

    if (bundle.overlayCapacity < count) {
      if (bundle.overlay) {
        bundle.world.remove(bundle.overlay)
        bundle.overlay.dispose()
        bundle.overlay = null
      }
      const quad = new THREE.PlaneGeometry(0.92, 0.92)
      quad.rotateX(-Math.PI / 2)
      const overlay = new THREE.InstancedMesh(quad, bundle.materials[1], count)
      overlay.count = 0
      overlay.frustumCulled = false
      overlay.renderOrder = 1
      bundle.overlay = overlay
      bundle.overlayCapacity = count
      bundle.world.add(overlay)
    }
    applyMovementColors()
  }, [grid, blockLayout, hasGrid, rows, cols, surfaceTop, applyMovementColors])

  // —— 移动着色与地块画笔；保留原实例几何及拾取 ——
  useEffect(() => {
    applyMovementColors()
  }, [applyMovementColors, movementCosts, pathKey, tileOverrides])

  const terrainOverrideIds = useMemo(() => JSON.stringify([...new Set(tileOverrides.values())].sort()), [tileOverrides])
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !assetSources) return
    let cancelled = false
    const size = atlasLayout.tileSize
    const stripWidth = size * atlasLayout.columns
    const columns = Math.min(16, Math.floor(bundle.renderer.capabilities.maxTextureSize / stripWidth))
    if (columns < 1) return
    const capacity = columns * Math.floor(bundle.renderer.capabilities.maxTextureSize / size)
    const sources = (JSON.parse(terrainOverrideIds) as string[]).flatMap((id) => {
      const source = assetSources.get(id)
      return source ? [{ id, source }] : []
    }).slice(0, capacity)
    void Promise.all(sources.map(async ({ id, source }) => {
      let pending = terrainFacesCache.current.get(source)
      if (!pending) {
        pending = loadTerrainFaces(source, size)
        terrainFacesCache.current.set(source, pending)
      }
      try {
        const faces = await pending
        return faces ? [{ id, faces }] : []
      } catch (error) {
        terrainFacesCache.current.delete(source)
        console.warn(`[Map3DView] 方块贴图加载失败：${id}`, error)
        return []
      }
    })).then((images) => {
      if (cancelled || bundleRef.current !== bundle) return
      const tiles = images.flat()
      bundle.terrainOverrides.texture.value?.dispose()
      bundle.terrainOverrides.texture.value = null
      bundle.terrainOverrideSlots.clear()
      if (tiles.length > 0) {
        const canvas = document.createElement("canvas")
        const slotsPerRow = Math.min(columns, tiles.length)
        canvas.width = slotsPerRow * stripWidth
        canvas.height = Math.ceil(tiles.length / slotsPerRow) * size
        const context = canvas.getContext("2d")
        if (context) {
          tiles.forEach(({ id, faces }, slot) => {
            context.putImageData(faces, (slot % slotsPerRow) * stripWidth, Math.floor(slot / slotsPerRow) * size)
            bundle.terrainOverrideSlots.set(id, slot)
          })
          const texture = new THREE.CanvasTexture(canvas)
          configureTerrainAtlasTexture(texture)
          bundle.terrainOverrides.texture.value = texture
          bundle.terrainOverrides.size.value.set(canvas.width, canvas.height)
        }
      }
      applyMovementColors()
    })
    return () => { cancelled = true }
  }, [hasGrid, assetSources, terrainOverrideIds, applyMovementColors])

  // —— 素材贴图装配（assetId → 纹理/材质/逐帧几何；失败静默回退几何色块）——
  const neededSpriteIds = useMemo(() => {
    const ids = new Set<string>()
    for (const prop of propsList) if (prop.assetId) ids.add(prop.assetId)
    for (const building of buildings) if (building.assetId) ids.add(building.assetId)
    if (buildingBrush?.assetId) ids.add(buildingBrush.assetId)
    return [...ids].sort().join("|")
  }, [propsList, buildings, buildingBrush?.assetId])
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle) return
    const wanted = new Set(neededSpriteIds === "" ? [] : neededSpriteIds.split("|"))
    let changed = false
    for (const [assetId, visual] of [...bundle.sprites]) {
      if (wanted.has(assetId)) continue
      bundle.sprites.delete(assetId)
      disposeSpriteVisual(visual)
      changed = true
    }
    let cancelled = false
    for (const assetId of wanted) {
      if (bundle.sprites.has(assetId)) continue
      const source = assetSources?.get(assetId)
      if (!source) continue
      // 四朝向素材按 1×4 横排切片；单帧素材整图一帧。
      const frames = source.render?.directionMode === "four_directions" ? 4 : 1
      loadSpriteSheet(source.url, studioFetch, frames)
        .then((sheet) => {
          if (cancelled || bundleRef.current !== bundle || bundle.sprites.has(assetId)) {
            disposeSpriteSheet(sheet)
            return
          }
          bundle.sprites.set(assetId, createSpriteVisual(assetId, sheet, source.render ?? null))
          setSpriteTick((tick) => tick + 1)
        })
        .catch((error) => {
          console.warn(`[Map3DView] 素材贴图加载失败（回退几何色块）：${assetId}`, error)
        })
    }
    if (changed) setSpriteTick((tick) => tick + 1)
    return () => {
      cancelled = true
    }
  }, [hasGrid, assetSources, neededSpriteIds])

  const previewRect = useMemo(() => {
    if (!hovered || (!buildingBrush && !plantBrush)) return null
    const width = buildingBrush?.w ?? 1
    const height = buildingBrush?.h ?? 1
    if (hovered.x + width > cols || hovered.y + height > rows) return null
    return { ...hovered, width, height }
  }, [hovered, buildingBrush, plantBrush, cols, rows])

  const brushPreview = useMemo(() => hovered && brushPreviewSize > 1
    ? brushRect(hovered.x, hovered.y, brushPreviewSize)
    : null, [hovered, brushPreviewSize])

  // —— 覆盖层（笔刷/框选/区域/粘贴/预览）——
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !bundle.overlay || !hasGrid) return
    const overlay = bundle.overlay
    const strokeSet = strokeKeys ? new Set(strokeKeys) : null
    const entries: Array<{ key: string; x: number; y: number; color: string }> = []
    const seen = new Set<string>()
    const push = (rect: Rect | null | undefined, color: string) => {
      if (!rect) return
      for (let y = rect.y; y < rect.y + rect.height; y += 1) {
        for (let x = rect.x; x < rect.x + rect.width; x += 1) {
          const key = cellKeyOf(x, y)
          if (seen.has(key)) continue
          if (y < 0 || y >= rows || x < 0 || x >= cols) continue
          seen.add(key)
          entries.push({ key, x, y, color })
        }
      }
    }
    if (strokeSet) {
      for (const key of strokeSet) {
        if (seen.has(key)) continue
        const [x, y] = key.split(",").map(Number)
        if (!Number.isFinite(x) || !Number.isFinite(y) || y < 0 || y >= rows || x < 0 || x >= cols) continue
        seen.add(key)
        entries.push({ key, x, y, color: "#3b5b8c" })
      }
    }
    push(bandRect, "#3b5b8c")
    push(brushPreview, "#f5f2e8")
    push(regionRect, "#3b5b8c")
    push(pasteRect?.rect, pasteRect?.valid === false ? "#a32b37" : "#057a55")
    push(previewRect, "#10b981")

    const capacity = bundle.overlayCapacity
    overlay.count = Math.min(entries.length, capacity)
    const dummy = new THREE.Object3D()
    const color = new THREE.Color()
    for (let index = 0; index < overlay.count; index += 1) {
      const entry = entries[index]
      dummy.position.set(entry.x + 0.5 - cols / 2, topListRef.current[entry.y * cols + entry.x] + 0.02, entry.y + 0.5 - rows / 2)
      dummy.scale.set(1, 1, 1)
      dummy.rotation.set(0, 0, 0)
      dummy.updateMatrix()
      overlay.setMatrixAt(index, dummy.matrix)
      overlay.setColorAt(index, color.set(entry.color))
    }
    overlay.instanceMatrix.needsUpdate = true
    if (overlay.instanceColor) overlay.instanceColor.needsUpdate = true
  }, [strokeKeys, bandRect, regionRect, pasteRect, previewRect, brushPreview, grid, blockLayout, hasGrid, rows, cols])

  const preserveRotationCenter = Boolean(onRotate)
  const rotationFocus = useRef<{
    point: THREE.Vector3
    subject?: { group: THREE.Object3D; index: number; cell: unknown }
  } | null>(null)

  // 在植物和建筑按新角度重建前，读取旧画面中央的可见物体。
  useEffect(() => {
    const bundle = bundleRef.current
    rotationFocus.current = null
    if (!bundle || !preserveRotationCenter || bundle.world.rotation.y === quadrant * Math.PI / 2) return
    const { world, camera, terrain, raycaster, trees, buildingsGroup, unitsGroup, panOffset } = bundle
    world.updateMatrixWorld(true)
    camera.updateMatrixWorld(true)
    raycaster.setFromCamera(new THREE.Vector2(), camera)
    const ground = terrain ? raycaster.intersectObject(terrain, false)[0] : undefined
    const subject = raycaster.intersectObjects([...unitsGroup.children, ...trees.children, ...buildingsGroup.children], false)
      .find((hit) => (!ground || hit.distance <= ground.distance) && (
        hit.object instanceof THREE.Sprite
          ? !hit.uv || hit.uv.distanceToSquared(portraitUvCenter) <= 0.25
          : visibleSceneryHit(hit)
      ))
    const object = subject?.object
    const group = object?.parent
    rotationFocus.current = object && group
      ? {
          point: object.getWorldPosition(new THREE.Vector3()),
          subject: { group, index: group.children.indexOf(object), cell: object.userData.cell },
        }
      : { point: ground?.point ?? panOffset.clone() }
  }, [quadrant, hasGrid, preserveRotationCenter])

  // —— 场景实体：植物/建筑（素材贴图 billboard，缺贴图回退树锥/色块体块）——
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !hasGrid) return
    bundle.trees.clear()
    // billboard 世界向量随象限补偿（world 组旋转 quadrant*π/2，面片在组内反向对齐相机）。
    const worldYaw = (quadrant * Math.PI) / 2
    const rightLocal = WORLD_RIGHT.clone().applyAxisAngle(UP_AXIS, -worldYaw)
    const spriteYaw = Math.PI / 4 - worldYaw
    for (const prop of propsList) {
      if (prop.x < 0 || prop.x >= cols || prop.y < 0 || prop.y >= rows) continue
      const top = columnTop(prop.x, prop.y)
      const visual = prop.assetId ? bundle.sprites.get(prop.assetId) : undefined
      if (visual) {
        const placement = billboardPlacement(toLayoutInput(visual, 0), PITCH_COS, contentWidthPxOf(visual))
        const sprite = new THREE.Mesh(visual.geometries[0], visual.material)
        sprite.userData = { cell: prop, visual }
        sprite.scale.set(placement.worldW, placement.worldH, 1)
        sprite.rotation.y = spriteYaw
        sprite.position
          .set(prop.x + 0.5 - cols / 2, top + 0.01, prop.y + 0.5 - rows / 2)
          .addScaledVector(rightLocal, placement.rightDx)
          .addScaledVector(UP_AXIS, placement.upDy)
        bundle.trees.add(sprite)
        continue
      }
      const tree = new THREE.Mesh(bundle.treeGeo, bundle.materials[2])
      tree.userData.cell = prop
      tree.position.set(prop.x + 0.5 - cols / 2, top + 0.02, prop.y + 0.5 - rows / 2)
      bundle.trees.add(tree)
    }
  }, [propsList, grid, blockLayout, hasGrid, rows, cols, columnTop, quadrant, spriteTick, assetSources])

  const drawBuilding = useCallback((
    bundle: SceneBundle,
    group: THREE.Group,
    building: BuildingView,
    materialFor: (material: THREE.Material) => THREE.Material = (material) => material,
  ) => {
    const width = Math.max(1, building.w)
    const depth = Math.max(1, building.h)
    let base = Infinity
    for (let dy = 0; dy < depth; dy += 1) {
      for (let dx = 0; dx < width; dx += 1) {
        base = Math.min(base, columnTop(building.x + dx, building.y + dy))
      }
    }
    if (!Number.isFinite(base)) base = 0
    if (flatColor) {
      const style = flatBuildingStyle(building.assetId)
      const mat = materialFor(new THREE.MeshBasicMaterial({ color: style.color, vertexColors: true }))
      const box = new THREE.Mesh(bundle.bakedBox, mat)
      box.userData = { cell: building, flatBlock: true }
      box.scale.set(width - 0.06, style.height, depth - 0.06)
      box.position.set(building.x + width / 2 - cols / 2, base, building.y + depth / 2 - rows / 2)
      group.add(box)
      return
    }
    const visual = building.assetId ? bundle.sprites.get(building.assetId) : undefined
    if (visual && visual.frames === 4) {
      // 四朝向帧：quadrant 补偿旋转（对齐 Godot frame_for_direction）。
      const frame = frameForDirection(quadrant, building.rotation ?? 0)
      const buildingScale = building.scale ?? 1
      const render = {
        ...visual.render,
        scale: (visual.render?.scale ?? 1) * buildingScale,
        footprint: scaledBuildingFootprint(visual.render?.footprint ?? undefined, buildingScale),
      }
      const placement = billboardPlacement(toLayoutInput({ ...visual, render }, frame), PITCH_COS, contentWidthPxOf(visual))
      const anchor = new THREE.Vector3(
        building.x + width / 2 - cols / 2,
        base,
        building.y + depth / 2 - rows / 2,
      )
      const worldYaw = (quadrant * Math.PI) / 2
      const rightLocal = WORLD_RIGHT.clone().applyAxisAngle(UP_AXIS, -worldYaw)
      const viewLocal = WORLD_VIEW.clone().applyAxisAngle(UP_AXIS, -worldYaw)
      const center = anchor
        .clone()
        .addScaledVector(rightLocal, placement.rightDx)
        .addScaledVector(UP_AXIS, placement.upDy)
      center.addScaledVector(viewLocal, depthLift(placement, visual.heightPx, anchor.y, center.y, PITCH_SIN))
      const sprite = new THREE.Mesh(visual.geometries[frame], materialFor(visual.material))
      sprite.userData = { cell: building, visual }
      sprite.scale.set(placement.worldW, placement.worldH, 1)
      sprite.rotation.y = Math.PI / 4 - worldYaw
      sprite.position.copy(center)
      group.add(sprite)
      return
    }
    const walls = new THREE.Mesh(bundle.bakedBox, materialFor(bundle.materials[3]))
    walls.userData.cell = building
    walls.scale.set(width - 0.08, 0.55, depth - 0.08)
    walls.position.set(building.x + width / 2 - cols / 2, base, building.y + depth / 2 - rows / 2)
    group.add(walls)
    const roof = new THREE.Mesh(bundle.roofGeo, materialFor(bundle.materials[4]))
    roof.userData.cell = building
    roof.scale.set((width / 2) * 1.12, 0.4, (depth / 2) * 1.12)
    roof.position.set(walls.position.x, base + 0.55, walls.position.z)
    group.add(roof)
  }, [cols, rows, columnTop, quadrant, flatColor])

  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !hasGrid) return
    clearBuildingHover(bundle)
    bundle.buildingsGroup.clear()
    for (const building of buildings) drawBuilding(bundle, bundle.buildingsGroup, building)
  }, [buildings, grid, blockLayout, hasGrid, drawBuilding, spriteTick])

  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !hasGrid) return
    const previewBuilding = copyPreview ?? (buildingBrush && hovered ? { ...buildingBrush, ...hovered } : null)
    if (!previewBuilding || previewBuilding.x + previewBuilding.w > cols || previewBuilding.y + previewBuilding.h > rows) return
    const preview = new THREE.Group()
    const materials: THREE.Material[] = []
    drawBuilding(bundle, preview, previewBuilding, (material) => {
      const ghost = material.clone()
      ghost.transparent = true
      ghost.opacity = 0.45
      ghost.alphaTest *= ghost.opacity
      ghost.depthWrite = false
      materials.push(ghost)
      return ghost
    })
    bundle.world.add(preview)
    return () => {
      bundle.world.remove(preview)
      for (const material of materials) material.dispose()
    }
  }, [copyPreview, buildingBrush, hovered, grid, blockLayout, hasGrid, cols, rows, drawBuilding, spriteTick])

  // —— 单位头像 / 选中环 / 目标点标记 ——
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !hasGrid) return
    bundle.unitsGroup.clear()
    const activeMaterials = new Set<string>()
    let ringPlaced = false
    for (const unit of units) {
      if (unit.x < 0 || unit.x >= cols || unit.y < 0 || unit.y >= rows) continue
      const image = portraits.get(unitKey(unit))
      const key = `${unit.side}:${unit.isBoss}:${image?.src ?? ""}`
      activeMaterials.add(key)
      let material = bundle.portraitMaterials.get(key)
      if (!material) {
        material = createPortraitMaterial(unit, image)
        bundle.portraitMaterials.set(key, material)
      }
      const portrait = new THREE.Sprite(material)
      portrait.center.set(0.5, 0)
      portrait.scale.setScalar(unit.isBoss ? 0.9 : 0.78)
      portrait.userData.cell = unit
      const top = columnTop(unit.x, unit.y)
      portrait.position.set(unit.x + 0.5 - cols / 2, top + 0.06, unit.y + 0.5 - rows / 2)
      bundle.unitsGroup.add(portrait)
      if (selection && selection.side === unit.side && selection.index === unit.index) {
        bundle.ring.position.set(portrait.position.x, top + 0.04, portrait.position.z)
        bundle.ring.scale.setScalar(unit.isBoss ? 1.25 : 1)
        bundle.ring.visible = true
        ringPlaced = true
      }
    }
    for (const [key, material] of bundle.portraitMaterials) {
      if (activeMaterials.has(key)) continue
      disposePortraitMaterial(material)
      bundle.portraitMaterials.delete(key)
    }
    if (!ringPlaced) bundle.ring.visible = false
    if (targetCell && targetCell[0] >= 0 && targetCell[0] < cols && targetCell[1] >= 0 && targetCell[1] < rows) {
      bundle.marker.position.set(
        targetCell[0] + 0.5 - cols / 2,
        columnTop(targetCell[0], targetCell[1]) + 0.6,
        targetCell[1] + 0.5 - rows / 2,
      )
      bundle.marker.visible = true
    } else {
      bundle.marker.visible = false
    }
  }, [units, portraits, selection, targetCell, grid, blockLayout, hasGrid, rows, cols, columnTop])

  // 跟随物体重建后的实际位置，补偿不同朝向贴图的轴心和位置偏移。
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle) return
    const { world, camera, panOffset, basePosition } = bundle
    const yaw = (quadrant * Math.PI) / 2
    const delta = yaw - world.rotation.y
    if (delta === 0) return
    const focus = rotationFocus.current
    rotationFocus.current = null
    world.rotation.y = yaw
    world.updateMatrixWorld(true)
    if (focus) {
      const subject = focus.subject
      const updatedSubject = subject?.group.children[subject.index]
      const destination = updatedSubject && updatedSubject.userData.cell === subject.cell
        ? updatedSubject.getWorldPosition(new THREE.Vector3())
        : focus.point.clone().applyAxisAngle(UP_AXIS, delta)
      const shift = destination.sub(focus.point)
      panOffset.add(shift)
      interactionRef.current.pan?.offset.add(shift)
      camera.position.copy(basePosition).add(panOffset)
      camera.lookAt(panOffset)
      camera.updateMatrixWorld(true)
    }
  }, [quadrant, hasGrid, preserveRotationCenter])

  useEffect(() => {
    const bundle = bundleRef.current
    if (!onPreviewCapture || !bundle) return
    const terrainIds = new Set(tileOverrides.values())
    const spriteIds = neededSpriteIds ? neededSpriteIds.split("|") : []
    const started = performance.now()
    let frame = requestAnimationFrame(capture)
    function capture() {
      if (!bundle) return
      const missing = flatColor ? [] : [...terrainIds].filter((id) => !bundle.terrainOverrideSlots.has(id))
      if (!flatColor) missing.push(...spriteIds.filter((id) => !bundle.sprites.has(id)))
      if (bundle.terrain && (flatColor || bundle.terrainMaterial.map) && missing.length === 0) {
        // 等场景实体 effect 用已加载的贴图替换回退网格，再读取 WebGL 帧。
        const buildingsReady = flatColor
          ? bundle.buildingsGroup.children.length === buildings.length
          : bundle.buildingsGroup.children.length === buildings.length &&
            bundle.buildingsGroup.children.every((child) => child.userData.visual)
        const propsReady = flatColor
          ? true
          : bundle.trees.children.length === propsList.length &&
            bundle.trees.children.every((child) => child.userData.visual)
        if (buildingsReady && propsReady) {
          try {
            if (!fixedPreviewCamera) framePreview(bundle, bundle.terrain)
            const { renderer, scene, camera, world, trees, buildingsGroup, unitsGroup } = bundle
            renderer.render(scene, camera)
            const source = renderer.domElement
            const position = new THREE.Vector3()
            const toPixel = (point: THREE.Vector3) => {
              point.project(camera)
              return { x: (point.x + 1) * source.width / 2, y: (1 - point.y) * source.height / 2 }
            }
            const { canvas, crop } = preparePreviewCanvas(source, previewCaptureOptions ?? {}, {
              cols, rows,
              bottom: blockLayout ? -LEVEL : 0,
              heightMargin: LEVEL * 2,
              surfaceTop: (x, y) => topListRef.current[y * cols + x] ?? surfaceTop(x, y),
              project: (x, height, y) => toPixel(position.set(x - cols / 2, height, y - rows / 2).applyMatrix4(world.matrixWorld)),
              entityPoints: (rect) => {
                const points = []
                for (const node of [...trees.children, ...buildingsGroup.children, ...unitsGroup.children]) {
                  const cell = node.userData.cell as Partial<BuildingView> | undefined
                  if (cell?.x === undefined || cell.y === undefined ||
                      cell.x >= rect.x + rect.width || cell.x + (cell.w ?? 1) <= rect.x ||
                      cell.y >= rect.y + rect.height || cell.y + (cell.h ?? 1) <= rect.y) continue
                  const bounds = new THREE.Box3().setFromObject(node)
                  if (bounds.isEmpty()) continue
                  for (const x of [bounds.min.x, bounds.max.x]) {
                    for (const height of [bounds.min.y, bounds.max.y]) {
                      for (const y of [bounds.min.z, bounds.max.z]) points.push(toPixel(position.set(x, height, y)))
                    }
                  }
                }
                return points
              },
            })
            canvas.toBlob((png) => onPreviewCapture?.(png ?? new Error("无法编码地图 PNG。"), crop))
          } catch (error) {
            onPreviewCapture?.(error instanceof Error ? error : new Error(String(error)))
          }
          return
        }
      }
      if (performance.now() - started >= 15_000) {
        onPreviewCapture?.(new Error(missing.length ? `预览素材未加载：${missing.join("、")}` : "预览场景未能绘制全部摆放。"))
        return
      }
      frame = requestAnimationFrame(capture)
    }
    return () => cancelAnimationFrame(frame)
  }, [onPreviewCapture, hasGrid, tileOverrides, neededSpriteIds, buildings, propsList, fixedPreviewCamera, previewCaptureOptions, cols, rows, blockLayout, surfaceTop, flatColor])

  /** 指针 → 文档格。选取头像和擦除素材可直接命中可见贴图。 */
  const cellFromPointer = useCallback(
    (clientX: number, clientY: number, includeEntities: boolean): { x: number; y: number } | null => {
      const bundle = bundleRef.current
      if (!bundle || !bundle.terrain) return null
      const canvas = bundle.renderer.domElement
      const rect = canvas.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return null
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      )
      bundle.raycaster.setFromCamera(ndc, bundle.camera)
      const hits = bundle.raycaster.intersectObject(bundle.terrain, false)
      if (includeEntities && pickPortraits) {
        for (const hit of bundle.raycaster.intersectObjects(bundle.unitsGroup.children, false)) {
          if (hits[0] && hits[0].distance < hit.distance) break
          // Sprite raycast 返回矩形命中，过滤透明边角。
          if (hit.uv && hit.uv.distanceToSquared(portraitUvCenter) > 0.25) continue
          return hit.object.userData.cell as { x: number; y: number }
        }
      }
      if (includeEntities && pickScenery) {
        const scenery = [...bundle.trees.children, ...bundle.buildingsGroup.children]
        for (const hit of bundle.raycaster.intersectObjects(scenery, false)) {
          if (hits[0] && hits[0].distance < hit.distance) break
          if (visibleSceneryHit(hit)) return hit.object.userData.cell as { x: number; y: number }
        }
      }
      for (const hit of hits) {
        const id = hit.instanceId
        if (id === undefined || id < 0 || id >= cellListRef.current.length) continue
        return cellListRef.current[id]
      }
      return null
    },
    [pickPortraits, pickScenery],
  )

  function buildingFromPointer(bundle: SceneBundle, clientX: number, clientY: number): BuildingView | null {
    if (!bundle.terrain) return null
    const canvas = bundle.renderer.domElement
    const rect = canvas.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    )
    bundle.raycaster.setFromCamera(ndc, bundle.camera)
    const terrainHit = bundle.raycaster.intersectObject(bundle.terrain, false)[0]
    const objects = [...bundle.trees.children, ...bundle.buildingsGroup.children]
    for (const hit of bundle.raycaster.intersectObjects(objects, false)) {
      if (terrainHit && terrainHit.distance < hit.distance) break
      if (!visibleSceneryHit(hit)) continue
      if (hit.object.parent === bundle.buildingsGroup) {
        return hit.object.userData.cell as BuildingView
      }
      return null
    }
    return null
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" && buildingCopy.current) {
      event.preventDefault()
      event.stopPropagation()
      buildingCopy.current = null
      setCopyPreview(null)
      return
    }
    if (event.code === "Space") {
      event.preventDefault()
      setSpacePan(true)
      return
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const direction = event.key.toLowerCase() === "q"
      ? "counterclockwise"
      : event.key.toLowerCase() === "e"
        ? "clockwise"
        : event.key.toLowerCase() === "r"
          ? "reset"
          : null
    if (!direction || !onRotate) return
    event.preventDefault()
    onRotate(direction)
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!event.isPrimary) return
    edgePan.current.set(0, 0)
    event.currentTarget.focus({ preventScroll: true })
    const bundle = bundleRef.current
    const state = interactionRef.current
    if (event.button === 1 || event.button === 2 || (event.button === 0 && spacePan)) {
      event.preventDefault()
      if (bundle) {
        state.pan = { x: event.clientX, y: event.clientY, offset: bundle.panOffset.clone() }
        setIsPanning(true)
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }
    if (event.button !== 0) return
    state.suppressClick = false
    state.downBuildingId = null
    const regionModifier = (event.ctrlKey && !isTerrainShortcutHeld?.()) || event.metaKey
    const cell = cellFromPointer(event.clientX, event.clientY, !regionModifier)
    if (regionModifier) {
      const source = event.ctrlKey && !isTerrainShortcutHeld?.() && bundle && onCopyBuilding
        ? buildingFromPointer(bundle, event.clientX, event.clientY)
        : null
      if (source?.instanceId) {
        const grabbedCell = cell && rectContains({ x: source.x, y: source.y, width: source.w, height: source.h }, cell.x, cell.y)
          ? cell : source
        buildingCopy.current = {
          pointerId: event.pointerId, source,
          startX: event.clientX, startY: event.clientY, moved: false,
          offsetX: grabbedCell.x - source.x, offsetY: grabbedCell.y - source.y,
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        setHovered(null)
        if (bundle) {
          bundle.hoverBox.visible = false
          updateBuildingHover(bundle, null)
        }
        return
      }
      state.regionStart = cell
      if (cell) {
        state.regionRect = { x: cell.x, y: cell.y, width: 1, height: 1 }
        setRegionDrag(state.regionRect)
      }
      return
    }
    if (!cell) return
    state.downCell = cell
    const clickedBuilding = bundle && onSelectBuildingRef.current
      ? buildingFromPointer(bundle, event.clientX, event.clientY)
      : null
    state.downBuildingId = clickedBuilding?.instanceId ?? null
    state.downPoint = { x: event.clientX, y: event.clientY }
    state.lastCellKey = cellKeyOf(cell.x, cell.y)
    state.dragging = true
    onPointerDownCell?.(cell.x, cell.y)
  }

  function copyDestination(event: ReactPointerEvent<HTMLDivElement>, drag: NonNullable<typeof buildingCopy.current>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    if (event.clientX < bounds.left || event.clientX >= bounds.right || event.clientY < bounds.top || event.clientY >= bounds.bottom) return null
    const cell = cellFromPointer(event.clientX, event.clientY, false)
    if (!cell) return null
    const x = cell.x - drag.offsetX
    const y = cell.y - drag.offsetY
    const { source } = drag
    if (x < 0 || y < 0 || x + source.w > cols || y + source.h > rows || (x === source.x && y === source.y)) return null
    return { ...source, x, y }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!event.isPrimary) return
    const bundle = bundleRef.current
    const state = interactionRef.current
    const direction = edgePan.current.set(0, 0)
    const copy = buildingCopy.current
    if (copy?.pointerId === event.pointerId) {
      if (!copy.moved && Math.hypot(event.clientX - copy.startX, event.clientY - copy.startY) < 4) return
      copy.moved = true
      const next = copyDestination(event, copy)
      setCopyPreview((current) => current?.x === next?.x && current?.y === next?.y ? current : next)
      return
    }
    if (bundle && event.pointerType === "mouse" && event.buttons === 0 && !state.pan && !fixedPreviewCamera && !onPreviewCapture) {
      const rect = event.currentTarget.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      if (x >= 0 && y >= 0 && x < rect.width && y < rect.height) {
        const horizontalMargin = Math.min(EDGE_PAN_MARGIN, rect.width / 2)
        const verticalMargin = Math.min(EDGE_PAN_MARGIN, rect.height / 2)
        direction.set(
          Math.max(0, 1 - (rect.width - x) / horizontalMargin) - Math.max(0, 1 - x / horizontalMargin),
          Math.max(0, 1 - (rect.height - y) / verticalMargin) - Math.max(0, 1 - y / verticalMargin),
        ).clampLength(0, 1)
      }
      if (direction.lengthSq() > 0) {
        setHovered(null)
        bundle.hoverBox.visible = false
        updateBuildingHover(bundle, null)
        return
      }
    }
    if (state.pan && bundle) {
      const canvas = bundle.renderer.domElement
      const worldPerPixel = (bundle.camera.right - bundle.camera.left) / (bundle.camera.zoom * Math.max(canvas.clientWidth, 1))
      const right = new THREE.Vector3().setFromMatrixColumn(bundle.camera.matrix, 0)
      const up = new THREE.Vector3().setFromMatrixColumn(bundle.camera.matrix, 1)
      bundle.panOffset
        .copy(state.pan.offset)
        .addScaledVector(right, -(event.clientX - state.pan.x) * worldPerPixel)
        .addScaledVector(up, (event.clientY - state.pan.y) * worldPerPixel)
      bundle.camera.position.copy(bundle.basePosition).add(bundle.panOffset)
      bundle.camera.lookAt(bundle.panOffset)
      return
    }
    const regionModifier = (event.ctrlKey && !isTerrainShortcutHeld?.()) || event.metaKey
    const includeEntities = !state.regionStart && !regionModifier
    if (bundle) {
      updateBuildingHover(bundle, includeEntities ? buildingFromPointer(bundle, event.clientX, event.clientY) : null)
    }
    const cell = cellFromPointer(event.clientX, event.clientY, includeEntities)
    setHovered((previous) => previous?.x === cell?.x && previous?.y === cell?.y ? previous : cell)
    if (bundle) {
      if (cell) {
        bundle.hoverBox.position.set(
          cell.x + 0.5 - cols / 2,
          topListRef.current[cell.y * cols + cell.x] + 0.09,
          cell.y + 0.5 - rows / 2,
        )
        bundle.hoverBox.visible = true
      } else {
        bundle.hoverBox.visible = false
      }
    }
    const primaryPressed = (event.buttons & 1) !== 0
    if (primaryPressed && state.regionStart && cell) {
      const start = state.regionStart
      state.regionRect = {
        x: Math.min(start.x, cell.x),
        y: Math.min(start.y, cell.y),
        width: Math.abs(cell.x - start.x) + 1,
        height: Math.abs(cell.y - start.y) + 1,
      }
      setRegionDrag(state.regionRect)
      return
    }
    if (!cell) {
      state.lastCellKey = null
      onPointerLeaveCell?.()
      return
    }
    const key = cellKeyOf(cell.x, cell.y)
    if (primaryPressed && state.dragging && state.downPoint) {
      // 斜视角下，方块边缘的轻微抖动也可能命中邻格。
      if (!state.suppressClick && Math.hypot(event.clientX - state.downPoint.x, event.clientY - state.downPoint.y) < 4) return
      if (key === state.lastCellKey) return
      state.lastCellKey = key
      state.suppressClick = true
      onPointerEnterCell?.(cell.x, cell.y, true)
      return
    }
    onPointerEnterCell?.(cell.x, cell.y, false)
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const copy = buildingCopy.current
    if (copy?.pointerId === event.pointerId && event.button === 0) {
      const destination = copy.moved ? copyDestination(event, copy) : null
      buildingCopy.current = null
      setCopyPreview(null)
      if (destination?.instanceId) onCopyBuilding?.(destination.instanceId, destination.x, destination.y)
      return
    }
    if (event.button === 1 || event.button === 2 || (event.button === 0 && spacePan)) {
      interactionRef.current.pan = null
      setIsPanning(false)
      return
    }
  }

  function resetView() {
    const bundle = bundleRef.current
    if (!bundle) return
    bundle.camera.zoom = 1
    edgePan.current.set(0, 0)
    bundle.panOffset.set(0, 0, 0)
    bundle.camera.position.copy(bundle.basePosition)
    bundle.camera.lookAt(0, 0, 0)
    bundle.camera.updateProjectionMatrix()
    setZoomPct(100)
  }

  if (webglFailed) {
    return (
      <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
        当前浏览器无法创建 WebGL 上下文，3D 视图不可用；请切回俯视或等距视图。
      </p>
    )
  }
  if (rows === 0 || cols === 0) {
    return <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">该地图没有可显示的网格。</p>
  }

  return (
    <div className="flex min-h-0 flex-col rounded-lg border bg-card lg:h-full">
      {regionDrag && (
        <p className="shrink-0 px-3 pt-2 text-xs text-muted-foreground">
          框选中：{regionDrag.width}×{regionDrag.height}
        </p>
      )}
      <div
        ref={containerRef}
        role="group"
        aria-label="战场 3D 等距视图；鼠标靠边或空格+拖动平移，Q/E 旋转，R 重置旋转"
        tabIndex={0}
        className="relative h-[420px] w-full select-none overflow-hidden rounded-lg md:h-[480px] lg:min-h-0 lg:flex-1"
        style={{
          ...(onPreviewCapture ? { width: "100%", height: "100%" } : {}),
          cursor: spacePan ? (isPanning ? "grabbing" : "grab") : undefined,
        }}
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onLostPointerCapture={(event) => {
          if (buildingCopy.current?.pointerId !== event.pointerId) return
          buildingCopy.current = null
          setCopyPreview(null)
        }}
        onPointerLeave={() => {
          edgePan.current.set(0, 0)
          setHovered(null)
          interactionRef.current.lastCellKey = null
          onPointerLeaveCell?.()
          if (bundleRef.current) {
            bundleRef.current.hoverBox.visible = false
            updateBuildingHover(bundleRef.current, null)
          }
        }}
        onDoubleClick={(event) => {
           event.preventDefault()
           const building = bundleRef.current
             ? buildingFromPointer(bundleRef.current, event.clientX, event.clientY)
             : null
           if (building?.instanceId) onSelectBuildingRef.current?.(building.instanceId)
           interactionRef.current.regionStart = null
          interactionRef.current.regionRect = null
          setRegionDrag(null)
          onClearRegionSelection?.()
        }}
        onContextMenu={(event) => event.preventDefault()}
      >
        {regionRect && regionResize?.interactive && (
          <div ref={regionHandlesRef} className="pointer-events-none absolute inset-0 z-20">
            <RegionCornerHandles
              key={regionResize.selectionId}
              rect={regionRect}
              resize={regionResize}
              cols={cols}
              rows={rows}
              getProjection={() => {
                const camera = bundleRef.current?.camera
                const width = containerRef.current?.clientWidth ?? 0
                const pixelsPerUnit = camera && width ? width * camera.zoom / (camera.right - camera.left) : 20
                const turn = quadrant * Math.PI / 2 - YAW
                const cos = Math.cos(turn) * pixelsPerUnit
                const sin = Math.sin(turn) * pixelsPerUnit
                return {
                  xAxis: { x: cos, y: -sin * PITCH_SIN },
                  depthAxis: { x: sin, y: cos * PITCH_SIN },
                  pixelsPerLevel: pixelsPerUnit * LEVEL * PITCH_COS,
                }
              }}
            />
          </div>
        )}
        <div
          ref={coordinateLayerRef}
          aria-hidden={!showCoordinates}
          hidden={!showCoordinates}
          className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
        >
          {showCoordinates && (
            <>
              {Array.from({ length: cols }, (_, x) => (
                <span
                  key={`x-near-${x}`}
                  data-axis="x"
                  data-edge="near"
                  data-index={x}
                  className="absolute -translate-x-1/2 -translate-y-1/2 rounded bg-card/90 px-1 text-[10px] font-medium text-muted-foreground shadow-sm"
                >
                  X{x + 1}
                </span>
              ))}
              {Array.from({ length: cols }, (_, x) => (
                <span
                  key={`x-far-${x}`}
                  data-axis="x"
                  data-edge="far"
                  data-index={x}
                  className="absolute -translate-x-1/2 -translate-y-1/2 rounded bg-card/90 px-1 text-[10px] font-medium text-muted-foreground shadow-sm"
                >
                  X{x + 1}
                </span>
              ))}
              {Array.from({ length: rows }, (_, y) => (
                <span
                  key={`y-near-${y}`}
                  data-axis="y"
                  data-edge="near"
                  data-index={y}
                  className="absolute -translate-x-1/2 -translate-y-1/2 rounded bg-card/90 px-1 text-[10px] font-medium text-muted-foreground shadow-sm"
                >
                  Y{y + 1}
                </span>
              ))}
              {Array.from({ length: rows }, (_, y) => (
                <span
                  key={`y-far-${y}`}
                  data-axis="y"
                  data-edge="far"
                  data-index={y}
                  className="absolute -translate-x-1/2 -translate-y-1/2 rounded bg-card/90 px-1 text-[10px] font-medium text-muted-foreground shadow-sm"
                >
                  Y{y + 1}
                </span>
              ))}
            </>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-2 border-t px-3 py-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-live="off">
          <span>旋转角度 {quadrant * 90}°</span>
          <span>面积 {cols} × {rows} 格（{rows * cols} 格²）</span>
          <span>方块数 {rows * cols}</span>
          {regionRect && regionResize && (
            <span>选区 {regionRect.width}×{regionRect.height} · Z {regionResize.low}–{regionResize.high}</span>
          )}
          {hovered && (
            <span>
              第{hovered.y + 1}行 第{hovered.x + 1}列 · {terrainMeta(grid[hovered.y][hovered.x])?.label ?? "未知地形"} · 高度层 {standLevelAt(grid, blockLayout, hovered.x, hovered.y)}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onToggleBlockPicking && (
            <Button
              type="button"
              size="icon-xs"
              variant={blockPicking ? "secondary" : "ghost"}
              aria-label="吸取方块"
              aria-pressed={blockPicking}
              aria-keyshortcuts="Alt"
              title="吸取方块（Alt）"
              onClick={onToggleBlockPicking}
            >
              <Pipette aria-hidden />
            </Button>
          )}
          <span className="font-mono text-xs text-muted-foreground">
            {zoomPct}%
            {zoomPct !== 100 && (
              <button
                type="button"
                className="ml-1 rounded-sm text-xs underline decoration-dotted"
                onClick={resetView}
              >
                重置
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  )
}
