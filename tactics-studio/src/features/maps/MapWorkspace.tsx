import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
	ArrowDownFromLine,
	ArrowUpToLine,
	Box,
	Eraser,
	Footprints,
	Map as MapIcon,
	Mountain,
	MousePointer2,
	Move,
	PaintBucket,
	Package,
	Pipette,
	Redo2,
	RotateCw,
	Undo2,
	UserPlus,
	type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { FeedbackProvider, useFeedback } from "./feedback"
import {
  ConfirmDialog,
  ConflictDialog,
  GenerateDialog,
  ImportDialog,
  NewMapDialog,
  SaveAsDialog,
  type ConfirmConfig,
  type GenerateInput,
} from "./dialogs"
import professions from "../../../../data/professions.json"
import { movementRange } from "./movementRange.mjs"
import { Map3DView } from "./Map3DView"
import { MapGridView } from "./MapGridView"
import { MapListPanel } from "./MapListPanel"
import { RegionPanel } from "./RegionPanel"
import { BatchPanel } from "./BatchPanel"
import { ReplacePanel, type ReplaceSlot } from "./ReplacePanel"
import { sameBlock, type BlockOption, type MapBlock } from "./BlockSelector"
import { AssetBrushPanel, type AssetLibraryEntry } from "./AssetBrushPanel"
import { AssetApiError, assetBlobUrl, listAssets } from "../assets/api"
import { useUnitPortraits } from "./unitPortraits"
import { effectiveRender, type AssetDescriptor } from "../assets/descriptor.mjs"
import type { SceneAssetSource } from "./sceneBillboard.mjs"
import {
  applyHeightStroke,
  applyRegionMove,
  applyRegionPaste,
  applyTerrainStroke,
  cellKey,
  normalizeRect,
  parseCellKey,
  rectCells,
  rectCellKeys,
  rectWithinGrid,
  snapshotRegion,
} from "./regionOps.mjs"
import type { Rect, RegionSnapshot } from "./regionOps.mjs"
import {
  clearRegion,
  fillRegion,
  floodFillTerrain,
  generateBattlefieldDocument,
  matchCells,
  writeCells,
} from "./paintOps.mjs"
import { loadPresets, removePreset, savePresets, upsertPreset, type RegionPreset } from "./presetStore.mjs"
import { standLevelAt } from "./isoProjection.mjs"
import { RecentTerrainPalette } from "./RecentTerrainPalette"
import { terrainIds } from "./shared"
import { UnitsPanel } from "./UnitsPanel"
import { VictoryPanel } from "./VictoryPanel"
import { terrainMeta } from "./terrain"
import {
  bossUnits,
  documentName,
  documentUnits,
  hasRowsAndMap,
  documentShape,
  victoryView,
} from "./documentView"
import { defaultProfessionId } from "./professions"
import {
  attachUnitAsset,
  eraseScenery,
  placeBuilding,
  placeProp,
  removeBuilding,
  removeProp,
  setTileOverride,
  setUnitMeta,
  setVictory,
  moveUnit,
  placeUnit,
  removeUnit,
  applyAiBatch,
  isTerrainId,
  type BattlefieldDocument,
  type BatchCommand,
} from "./shared"
import { useStudioRouter } from "@/router/studioRouter"
import type { EditorTool, UnitSide } from "./types"
import type { Project } from "@/features/projects/types"
import { useMapEditor } from "./useMapEditor"

const TOOLS: { value: EditorTool; label: string; hint: string; icon: LucideIcon; shortcut: string }[] = [
  { value: "select", label: "1 选择 / 移动", hint: "点选单位，再点空格移动位置；从任意格按住拖动可框选区域（区域跨工具保留，Esc 清除）。", icon: MousePointer2, shortcut: "1" },
  { value: "terrain", label: "2 地形绘制", hint: "点击或按住拖动绘制所选地形，保留格子高度。一次拖动只记一步撤销。", icon: Mountain, shortcut: "2" },
  { value: "fill", label: "3 洪水填充", hint: "点击格子把同地形四连通区域整片填充为调色板所选地形（填充格会清除贴图覆盖）；可撤销。", icon: PaintBucket, shortcut: "3" },
  { value: "place", label: "4 放置单位", hint: "选择阵营与职业，点击网格空位放置新单位。", icon: UserPlus, shortcut: "4" },
  { value: "pick", label: "6 取色", hint: "点击格子吸取贴图覆盖、植物素材或地形，成功后返回上一个工具。", icon: Pipette, shortcut: "6" },
  { value: "height-raise", label: "7 升高高度", hint: "点击或按住拖动把格子高度层 +1（隐式地图将升级为显式 block_layout）；一次拖动只记一步撤销。", icon: ArrowUpToLine, shortcut: "7" },
  { value: "height-lower", label: "8 降低高度", hint: "点击或按住拖动把格子高度层 -1（高度范围 0..16，到界自动截断）；一次拖动只记一步撤销。", icon: ArrowDownFromLine, shortcut: "8" },
  { value: "erase", label: "E 橡皮擦", hint: "点击或拖过植物、建筑及其占地即可擦除。每笔可撤销。", icon: Eraser, shortcut: "e" },
  { value: "asset", label: "9 素材摆放", hint: "从项目素材库选择地皮/植物/建筑/角色，点击画布应用引用；建筑按所选朝向占旋转后占地（T 键旋转）。", icon: Package, shortcut: "9" },
  { value: "move", label: "0 区域移动", hint: "先用选择工具框选区域，切到本工具后用方向键把区域内容整块平移；碰撞/越界整笔拒绝，落点不可驻留的单位会被丢弃并提示。", icon: Move, shortcut: "0" },
]

// 快捷键监听里忽略文本输入控件，避免打字触发工具切换。
function isTypingTarget(target: unknown): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT"
}

interface MapWorkspaceProps {
  project: Project
  initialMapId: string | null
  onExit: () => void
  // 全局工作区导航的退出通道：由 App 提供目标视图切换，脏地图时先过确认。
  onExitTo?: (target: string) => void
  registerExitGuard?: (guard: ((next: string) => void) | null) => void
}

// 显式 block_layout 的最小形状（供等距投影/高度命令读取）。
type BlockLayoutLike = { default_z?: number; cells?: Array<{ x: number; y: number; z: number }> }

function readBlockLayout(source: unknown): BlockLayoutLike | undefined {
  return (source as BattlefieldDocument & { block_layout?: unknown })?.block_layout as BlockLayoutLike | undefined
}

// 项目素材库条目（server library.json 的描述符）→ 面板需要的最小形状。
// render 元数据经 effectiveRender 归一化（pivot/pivotSpace/footprint/groundWidthPx/scale），
// 供 3D 视图按真实素材贴图摆放植物 / 建筑。
function toAssetEntry(raw: Record<string, unknown>): AssetLibraryEntry {
  const descriptor = raw as unknown as AssetDescriptor
  const render = effectiveRender(descriptor)
  const avatarSha = descriptor.profile?.avatar?.sha256
  return {
    id: String(raw.id ?? ""),
    kind: String(raw.kind ?? ""),
    name: String(raw.name ?? raw.id ?? ""),
    sha256: typeof raw.sha256 === "string" && raw.sha256.length > 0 ? raw.sha256 : undefined,
    avatarSha256: typeof avatarSha === "string" && avatarSha.length > 0 ? avatarSha : undefined,
    bytes: typeof raw.bytes === "number" && Number.isFinite(raw.bytes) ? raw.bytes : undefined,
    footprint: render.footprint,
    render: {
      pivot: render.pivot,
      pivotSpace: render.pivotSpace,
      footprint: render.footprint,
      groundWidthPx: render.groundWidthPx ?? undefined,
      scale: render.scale,
      directionMode: render.directionMode ?? null,
    },
  }
}

function MapWorkspaceInner({ project, initialMapId, onExit, onExitTo, registerExitGuard }: MapWorkspaceProps) {
  const { notify } = useFeedback()
  const router = useStudioRouter()
  // 地图打开/关闭用 replace 跳转：草稿深链可刷新恢复，但不打断浏览器后退。
  const editor = useMapEditor(project.id, initialMapId, (mapId) => router.navigate({ mapId }, { replace: true }))

  const [selectedTool, setSelectedTool] = useState<Exclude<EditorTool, "pick">>("select")
  const [picking, setPicking] = useState<"brush" | ReplaceSlot | null>(null)
  const tool = picking ? "pick" : selectedTool
  const setTool = useCallback((next: EditorTool) => {
    setPicking(next === "pick" ? "brush" : null)
    if (next !== "pick") setSelectedTool(next)
  }, [])
  const [selectedTerrain, setSelectedTerrain] = useState("plain")
  // 历史方块：最近实际涂抹的地形排最前（初始为全量地形顺序；仅选中不计入，
  // 由 markTerrainUsed 在各涂写提交点记账），驱动画布上方的历史方块栏。
  const [recentTerrainOrder, setRecentTerrainOrder] = useState<readonly string[]>(terrainIds)
  const [placeSide, setPlaceSide] = useState<UnitSide>("playerUnits")
  const [placeClassId, setPlaceClassId] = useState(defaultProfessionId())
  const [selection, setSelection] = useState<{ side: UnitSide; index: number } | null>(null)
  const [showMovement, setShowMovement] = useState(false)
  const [movementTarget, setMovementTarget] = useState<{ x: number; y: number } | null>(null)
  const [seizePicking, setSeizePicking] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [showSaveAs, setShowSaveAs] = useState(false)
  const [showGenerate, setShowGenerate] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmConfig | null>(null)
  const [editorTab, setEditorTab] = useState("units")
  const [replaceSource, setReplaceSource] = useState<MapBlock>({ kind: "terrain", id: "water" })
  const [replaceTarget, setReplaceTarget] = useState<MapBlock>({ kind: "terrain", id: "plain" })
  const changeReplaceBlock = useCallback((slot: ReplaceSlot, block: MapBlock) => {
    if (slot === "source") setReplaceSource(block)
    else setReplaceTarget(block)
    setPicking(null)
  }, [])

  // 笔刷/区域状态：strokeKeys=拖动中的笔刷格子键；band=橡皮筋（anchor→current）；
  // regionRect=已定区域；clipboard=区域快照；pasteArmed=下一次网格点击为粘贴落点，
  // pasteCell=粘贴模式下的悬停格（只做落点预览）。
  const [strokeKeys, setStrokeKeys] = useState<string[] | null>(null)
  const activeStroke = useRef<string[] | null>(null)
  const updateStroke = useCallback((keys: string[] | null) => {
    activeStroke.current = keys
    setStrokeKeys(keys)
  }, [])
  const [band, setBand] = useState<{ anchor: { x: number; y: number }; current: { x: number; y: number } } | null>(null)
  const [regionRect, setRegionRect] = useState<Rect | null>(null)
  const [clipboard, setClipboard] = useState<RegionSnapshot | null>(null)
  const [pasteArmed, setPasteArmed] = useState(false)
  const [pasteCell, setPasteCell] = useState<{ x: number; y: number } | null>(null)

  // 视图状态：3D / 俯视（3D 本身就是等距视图，支持四象限旋转，对照 Godot 视角规则）。
  const [viewMode, setViewMode] = useState<"top" | "3d">("3d")
  const [quadrant, setQuadrant] = useState<0 | 1 | 2 | 3>(0)

  // 区域预设：按地图 id 隔离存 localStorage，不进地图文档（导出形状零变化）。
  const [presets, setPresets] = useState<RegionPreset[]>([])

  // 素材摆放：项目素材库（来自 server /assets）、选中素材与建筑朝向。
  const [assetLibrary, setAssetLibrary] = useState<AssetLibraryEntry[] | null>(null)
  const [assetsLoading, setAssetsLoading] = useState(false)
  const [assetsError, setAssetsError] = useState<string | null>(null)
  const [assetReloadToken, setAssetReloadToken] = useState(0)
  const [assetKind, setAssetKind] = useState("terrain")
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null)
  const [buildingRotation, setBuildingRotation] = useState<0 | 1 | 2 | 3>(0)

  function changeAssetKind(kind: string) {
    if (kind === assetKind) return
    setAssetKind(kind)
    setSelectedAssetId(null)
  }

  function selectPlacementAsset(id: string | null) {
    setSelectedAssetId(id)
    if (id === null) return
    setTool("asset")
    setSeizePicking(false)
    setPasteArmed(false)
    setPasteCell(null)
  }

  const document = editor.document
  const inspect = editor.inspect

  const units = useMemo(() => (document ? documentUnits(document) : []), [document])
  const portraits = useUnitPortraits(project.id, assetLibrary, units)
  const bosses = useMemo(() => (document ? bossUnits(document) : []), [document])
  const victory = useMemo(() => (document ? victoryView(document) : null), [document])
  const shape = useMemo(() => (document ? documentShape(document) : null), [document])
  const dualField = useMemo(() => (document ? hasRowsAndMap(document) : false), [document])
  // 钩子/回调里可安全使用的网格与布局（render 段的窄化不影响这里）。
  const inspectGrid = inspect !== null && inspect.ok ? inspect.grid : ([] as string[][])

  // 素材摆放数据：选中素材、建筑占地表（网页侧 BuildingLayout 校验用）、
  // 文档引用统计（植物/建筑/地皮覆盖/角色引用）与建筑悬停预览矩形。
  const selectedAsset = useMemo(
    () => (assetLibrary ?? []).find((item) => item.id === selectedAssetId) ?? null,
    [assetLibrary, selectedAssetId],
  )
  // 历史方块选择：更新地形画笔并同步素材面板的地皮条目（种子库约定地皮素材
  // id = terrain_<key>；面板会自动切到「地皮」页签并高亮该条目）。是否记入
  // 历史看实际涂抹（markTerrainUsed），点击选中本身不算使用。
  const selectRecentTerrain = useCallback(
    (terrainId: string) => {
      setSelectedTerrain(terrainId)
      const syncedAssetId = `terrain_${terrainId}`
      if ((assetLibrary ?? []).some((item) => item.kind === "terrain" && item.id === syncedAssetId)) {
        setAssetKind("terrain")
        setSelectedAssetId(syncedAssetId)
      }
    },
    [assetLibrary],
  )

  // 实际涂抹（笔刷拖动 / 点格 / 洪水填充 / 区域填充的整笔提交）才把该地形顶到历史最前。
  const markTerrainUsed = useCallback((terrainId: string) => {
    setRecentTerrainOrder((prev) => [terrainId, ...prev.filter((item) => item !== terrainId)])
  }, [])
  const buildingFootprints = useMemo(() => {
    const table: Record<string, { w: number; h: number }> = {}
    for (const entry of assetLibrary ?? []) {
      if (entry.kind === "building") table[entry.id] = entry.footprint ?? { w: 1, h: 1 }
    }
    return table
  }, [assetLibrary])
  const assetIdOptions = useMemo(() => (assetLibrary ?? []).map((entry) => entry.id), [assetLibrary])
  const docProps = useMemo(() => {
    const props = document ? (document as { props?: unknown }).props : undefined
    return Array.isArray(props) ? (props as { x: number; y: number; asset_id: string }[]) : []
  }, [document])
  const docBuildings = useMemo(() => {
    const buildings = document ? (document as { buildings?: unknown }).buildings : undefined
    return Array.isArray(buildings)
      ? (buildings as { instance_id: string; asset_id: string; x: number; y: number; rotation: number }[])
      : []
  }, [document])
  const movementActive = showMovement && tool === "select" && !seizePicking && !pasteArmed
  const movement = useMemo(() => {
    if (!movementActive || !selection || !inspect?.ok) return null
    const origin = units.find((unit) => unit.side === selection.side && unit.index === selection.index)
    const rule = professions.professions.find((entry) => entry.id === origin?.classId)
    if (!origin || !rule) return null
    const blocked = new Set<string>()
    for (const { x, y, asset_id, rotation } of docBuildings) {
      const { w, h } = buildingFootprints[asset_id] ?? { w: 1, h: 1 }
      const [width, height] = rotation % 2 ? [h, w] : [w, h]
      for (let dy = 0; dy < height; dy += 1) {
        for (let dx = 0; dx < width; dx += 1) blocked.add(cellKey(x + dx, y + dy))
      }
    }
    return movementRange(inspect.grid, origin, units, blocked, rule.moveType, rule.mov)
  }, [movementActive, selection, inspect, units, docBuildings, buildingFootprints])
  const movementPath = new Set(movementTarget ? movement?.pathTo(movementTarget.x, movementTarget.y) : [])
  // 3D 画布的建筑占地（含旋转展宽，与移动预览/等距画布同一换算）；assetId/rotation 供真实贴图摆放。
  const sceneBuildings = useMemo(() => {
    return docBuildings.map(({ x, y, asset_id, rotation }) => {
      const { w, h } = buildingFootprints[asset_id] ?? { w: 1, h: 1 }
      const [width, height] = rotation % 2 ? [h, w] : [w, h]
      return { x, y, w: width, h: height, assetId: asset_id, rotation }
    })
  }, [docBuildings, buildingFootprints])
  // 3D 画布的植物引用（docProps → assetId）。
  const sceneProps = useMemo(
    () => docProps.map(({ x, y, asset_id }) => ({ x, y, assetId: asset_id })),
    [docProps],
  )
  // 3D 视图的真实贴图来源：plant / building 素材（有内容哈希）的 blob URL + render 元数据。
  const sceneAssetSources = useMemo(() => {
    const map = new Map<string, SceneAssetSource>()
    for (const entry of assetLibrary ?? []) {
      if (entry.kind !== "plant" && entry.kind !== "building") continue
      if (!entry.sha256) continue
      map.set(entry.id, {
        url: assetBlobUrl(project.id, entry.id, entry.sha256),
        render: entry.render ?? null,
      })
    }
    return map
  }, [assetLibrary, project.id])
  function chooseMovementCell(x: number, y: number) {
    const hit = units.find((unit) => unit.x === x && unit.y === y)
    if (hit) setSelection({ side: hit.side, index: hit.index })
    setMovementTarget({ x, y })
  }
  const docOverrideCount = useMemo(() => {
    const overrides = document ? (document as { tile_overrides?: unknown }).tile_overrides : undefined
    return overrides !== null && typeof overrides === "object" ? Object.keys(overrides as object).length : 0
  }, [document])
  const docTileOverrides = useMemo(() => {
    const overrides = document ? (document as { tile_overrides?: unknown }).tile_overrides : undefined
    const assets = new Map<string, string>()
    if (overrides !== null && typeof overrides === "object" && !Array.isArray(overrides)) {
      for (const [key, entry] of Object.entries(overrides)) {
        const assetId = (entry as { asset_id?: unknown } | null)?.asset_id
        if (typeof assetId === "string" && assetId.length > 0) assets.set(key, assetId)
      }
    }
    return assets
  }, [document])
  const blockOptions = useMemo<BlockOption[]>(() => {
    const assets = new Map<string, BlockOption>()
    for (const id of docTileOverrides.values()) assets.set(id, { kind: "asset", id, label: id })
    for (const asset of assetLibrary ?? []) {
      if (asset.kind !== "terrain") continue
      assets.set(asset.id, {
        kind: "asset",
        id: asset.id,
        label: `${asset.name || asset.id}（地皮素材）`,
        thumbnailUrl: asset.sha256 ? assetBlobUrl(project.id, asset.id, asset.sha256) : undefined,
      })
    }
    return [
      ...terrainIds.map((id): BlockOption => ({ kind: "terrain", id, label: terrainMeta(id)?.label ?? id })),
      ...assets.values(),
    ]
  }, [assetLibrary, docTileOverrides, project.id])
  const blockLayoutMemo = useMemo(() => (document ? readBlockLayout(document) : undefined), [document])
  const docUnitAssetCount = useMemo(() => {
    if (!document) return 0
    let count = 0
    const doc = document as Record<string, unknown>
    for (const side of ["playerUnits", "enemyUnits"]) {
      const list = doc[side]
      if (!Array.isArray(list)) continue
      for (const entry of list) {
        const assetId = (entry as { asset_id?: unknown } | null)?.asset_id
        if (typeof assetId === "string" && assetId.length > 0) count += 1
      }
    }
    return count
  }, [document])
  const buildingBrush = useMemo(() => {
    if (tool !== "asset" || movementActive || pasteArmed || seizePicking || selectedAsset?.kind !== "building") return null
    const { w, h } = buildingFootprints[selectedAsset.id] ?? { w: 1, h: 1 }
    const [width, height] = buildingRotation % 2 ? [h, w] : [w, h]
    return { assetId: selectedAsset.id, rotation: buildingRotation, w: width, h: height }
  }, [tool, movementActive, pasteArmed, seizePicking, selectedAsset, buildingFootprints, buildingRotation])
  const plantBrush = tool === "asset" && !pasteArmed && !seizePicking && selectedAsset?.kind === "plant"
  const placementFootprint = buildingBrush ?? (plantBrush ? { w: 1, h: 1 } : null)

  // 打开的地图变化时重置选择/放置等瞬态状态，并载入该地图的区域预设。
  useEffect(() => {
    setSelection(null)
    setSeizePicking(false)
    setPicking(null)
    updateStroke(null)
    setBand(null)
    setRegionRect(null)
    setPasteArmed(false)
    setPasteCell(null)
    setAssetKind("terrain")
    setSelectedAssetId(null)
    setBuildingRotation(0)
    setPresets(
      typeof window !== "undefined" && editor.record?.id
        ? loadPresets(window.localStorage, editor.record.id)
        : [],
    )
  }, [editor.record?.id, updateStroke])

  // 加载项目素材库（摆放面板数据源）：项目切换/手动重试时重新拉取，
  // cancelled 标志保证慢响应不污染新项目。
  useEffect(() => {
    let cancelled = false
    setAssetsLoading(true)
    setAssetsError(null)
    listAssets(project.id)
      .then((library) => {
        if (cancelled) return
        setAssetLibrary(library.assets.map((raw) => toAssetEntry(raw as Record<string, unknown>)))
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setAssetLibrary([])
        setAssetsError(
          error instanceof AssetApiError ? error.message : "素材库加载失败，请稍后重试。",
        )
      })
      .finally(() => {
        if (!cancelled) setAssetsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [project.id, assetReloadToken])

  // 切换工具时清掉未完成的笔刷/橡皮筋；已定区域跨工具保留（Godot 语义：
  // 选区供替换/移动/填充等工具复用，Esc 或「清除选择」才丢弃）。
  useEffect(() => {
    updateStroke(null)
    setBand(null)
  }, [tool, viewMode, updateStroke])

  // 笔刷/橡皮筋在松开指针时整笔提交：一次拖动 = 一条撤销记录。
  // 地形笔刷与高度笔刷都逐格复用共享命令，任一格失败（越界/未知地形）
  // 即整笔回滚（applyEdit 捕获后提示，不落盘不入撤销栈）。高度笔刷会把
  // 隐式地图先升级为显式 block_layout（ensureBlockLayout），再逐格 ±1 并
  // 截断到 0..16。
  useEffect(() => {
    function onPointerUp(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0) return
      const keys = activeStroke.current
      if (keys) {
        updateStroke(null)
        if (tool === "erase") {
          editor.applyEdit("擦除建筑和植物", (doc) => eraseScenery(doc, keys, buildingFootprints))
        } else if (tool === "height-raise" || tool === "height-lower") {
          const delta = tool === "height-raise" ? 1 : -1
          editor.applyEdit(
            `笔刷${delta > 0 ? "升高" : "降低"}高度（${keys.length} 格）`,
            (doc) => applyHeightStroke(doc, keys, delta),
          )
        } else {
          if (editor.applyEdit(`笔刷绘制地形（${keys.length} 格）`, (doc) => applyTerrainStroke(doc, keys, selectedTerrain))) {
            markTerrainUsed(selectedTerrain)
          }
        }
      }
      if (band) {
        if (band.current.x !== band.anchor.x || band.current.y !== band.anchor.y) {
          setRegionRect(normalizeRect(band.anchor, band.current))
        }
        setBand(null)
      }
    }
    function onPointerCancel(event: PointerEvent) {
      if (!event.isPrimary) return
      updateStroke(null)
      setBand(null)
    }
    window.addEventListener("pointerup", onPointerUp)
    window.addEventListener("pointercancel", onPointerCancel)
    return () => {
      window.removeEventListener("pointerup", onPointerUp)
      window.removeEventListener("pointercancel", onPointerCancel)
    }
  }, [band, selectedTerrain, tool, editor.applyEdit, markTerrainUsed, updateStroke, buildingFootprints])

  // Esc 优先退出吸管，保留当前选区以便继续替换。
  useEffect(() => {
    if (!picking && !seizePicking && !selection && !pasteArmed && !regionRect) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented && !isTypingTarget(event.target)) {
        if (picking) {
          setPicking(null)
          return
        }
        setSeizePicking(false)
        setSelection(null)
        setPasteArmed(false)
        setRegionRect(null)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [picking, seizePicking, selection, pasteArmed, regionRect])

  // 有未保存修改时拦截关闭页签。
  useEffect(() => {
    if (!editor.dirty) return
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => window.removeEventListener("beforeunload", onBeforeUnload)
  }, [editor.dirty])

  const applyEdit = editor.applyEdit

  const activateCell = useCallback(
    (x: number, y: number, fromKeyboard = false) => {
      if (picking === "source" || picking === "target") {
        const overrideId = docTileOverrides.get(cellKey(x, y))
        const terrainId = inspectGrid[y]?.[x]
        if (overrideId) changeReplaceBlock(picking, { kind: "asset", id: overrideId })
        else if (isTerrainId(terrainId)) changeReplaceBlock(picking, { kind: "terrain", id: terrainId })
        return
      }
      // 粘贴模式：本次点击为快照左上角落点；越界/碰撞由共享命令整笔拒绝。
      if (pasteArmed && clipboard) {
        let dropped = 0
        applyEdit(
          `粘贴区域（${clipboard.width}×${clipboard.height}）`,
          (doc) => {
            const result = applyRegionPaste(doc, clipboard, x, y)
            dropped = result.droppedUnits
            return result.document
          },
        )
        setPasteArmed(false)
        if (dropped > 0) {
          notify("warning", `粘贴已丢弃 ${dropped} 个单位（落点不可驻留或已被占用）。`)
        }
        return
      }
      if (seizePicking && victory?.editable) {
        applyEdit("设置目标格", (doc) => setVictory(doc, { type: "seize", cell: [x, y] }))
        setSeizePicking(false)
        return
      }
      if (tool === "asset") {
        if (selectedAsset === null) {
          notify("info", "先在右侧素材面板选择一个素材。")
          return
        }
        if (selectedAsset.kind === "terrain") {
          applyEdit("地皮覆盖", (doc) => setTileOverride(doc, x, y, selectedAsset.id))
        } else if (selectedAsset.kind === "plant") {
          applyEdit("摆放植物", (doc) => placeProp(doc, selectedAsset.id, x, y))
        } else if (selectedAsset.kind === "building") {
          applyEdit("摆放建筑", (doc) =>
            placeBuilding(doc, { assetId: selectedAsset.id, x, y, rotation: buildingRotation }, { footprints: buildingFootprints }),
          )
        } else if (selectedAsset.kind === "character") {
          applyEdit("放置角色单位", (doc) => {
            const side = (doc as Record<string, unknown>)[placeSide]
            const index = Array.isArray(side) ? side.length : 0
            return attachUnitAsset(placeUnit(doc, placeSide, placeClassId, x, y), placeSide, index, selectedAsset.id)
          })
        } else {
          notify("info", "未知素材类型，无法摆放。")
        }
        return
      }
      if (tool === "terrain") {
        // 指针绘制已在 pointerup 提交，键盘激活则直接绘制一格。
        if (fromKeyboard && applyEdit("绘制地形", (doc) => applyTerrainStroke(doc, [cellKey(x, y)], selectedTerrain))) {
          markTerrainUsed(selectedTerrain)
        }
        return
      }
      if (tool === "erase") {
        if (fromKeyboard) applyEdit("擦除建筑和植物", (doc) => eraseScenery(doc, [cellKey(x, y)], buildingFootprints))
        return
      }
      if (tool === "place") {
        applyEdit("放置单位", (doc) => placeUnit(doc, placeSide, placeClassId, x, y))
        return
      }
      // 洪水填充：单击即整片连通域填充（一次一步撤销）。
      if (tool === "fill") {
        let fillCount = 0
        applyEdit("地形填充", (doc) => {
          const result = floodFillTerrain(doc, x, y, selectedTerrain)
          fillCount = result.count
          return result.document as BattlefieldDocument
        })
        markTerrainUsed(selectedTerrain)
        if (fillCount === 0) notify("info", "该连通域已是所选地形。")
        return
      }
      // 取色：覆盖 → 植物 → 地形（Godot 三元组取色顺序）。
      if (tool === "pick") {
        const pickAsset = (assetId: string, what: string) => {
          const entry = (assetLibrary ?? []).find((item) => item.id === assetId)
          if (entry) {
            setAssetKind(entry.kind)
            setSelectedAssetId(assetId)
            setPicking(null)
            notify("success", `已选中${what}素材：${assetId}。`)
          } else {
            notify("error", `该格${what}素材 ${assetId} 不在项目素材库中，无法选中。`)
          }
        }
        const overrideId = docTileOverrides.get(cellKey(x, y))
        if (overrideId) {
          pickAsset(overrideId, "贴图覆盖")
          return
        }
        const prop = docProps.find((item) => item.x === x && item.y === y)
        if (prop) {
          pickAsset(prop.asset_id, "植物")
          return
        }
        const terrainId = inspectGrid[y]?.[x]
        if (typeof terrainId === "string" && isTerrainId(terrainId)) {
          selectRecentTerrain(terrainId)
          setPicking(null)
          notify("success", `已选中地形笔刷：${terrainMeta(terrainId)?.label ?? terrainId}。`)
        }
        return
      }
      // 区域移动：点击无操作（方向键驱动，见下方键盘监听）。
      if (tool === "move") {
        return
      }
      // 高度工具的提交走 pointerup 的笔刷路径（单击=单格笔刷），click 不再做事，
      // 更不能落入 select 分支误选/移动单位。
      if (tool === "height-raise" || tool === "height-lower") {
        return
      }
      // select：优先选中新单位；否则移动已选单位。
      const hit = units.find((unit) => unit.x === x && unit.y === y) ?? null
      if (hit) {
        setSelection({ side: hit.side, index: hit.index })
        return
      }
      if (selection) {
        const from = units.find((unit) => unit.side === selection.side && unit.index === selection.index)
        if (from && (from.x !== x || from.y !== y)) {
          applyEdit("移动单位", (doc) => moveUnit(doc, selection.side, selection.index, x, y))
        }
        setSelection(null)
      }
    },
    [picking, changeReplaceBlock, seizePicking, pasteArmed, clipboard, victory, tool, notify, applyEdit, markTerrainUsed, selectedTerrain, placeSide, placeClassId, units, selection, selectedAsset, buildingRotation, buildingFootprints, inspectGrid, docTileOverrides, docProps, assetLibrary, selectRecentTerrain],
  )

  // 网格指针流程（配合两种画布的拖动抑制 click）：
  // pointerdown 开启一笔；pointerenter 累积笔刷/推进橡皮筋/更新粘贴悬停。
  // 高度笔刷对 block_layout 地图同样可用（高度编辑正是为它服务）。
  const handlePointerDownCell = useCallback(
    (x: number, y: number) => {
      if (pasteArmed || seizePicking) return
      if (tool === "terrain" || tool === "height-raise" || tool === "height-lower" || tool === "erase") {
        updateStroke([cellKey(x, y)])
        return
      }
      if (tool === "select") {
        setBand({ anchor: { x, y }, current: { x, y } })
      }
    },
    [pasteArmed, tool, seizePicking, updateStroke],
  )

  const handlePointerEnterCell = useCallback(
    (x: number, y: number, dragging: boolean) => {
      if (pasteArmed) {
        setPasteCell({ x, y })
        return
      }
      const keys = activeStroke.current
      if (dragging && keys) {
        const key = cellKey(x, y)
        if (!keys.includes(key)) updateStroke([...keys, key])
        return
      }
      if (dragging && band) {
        setBand({ ...band, current: { x, y } })
        return
      }
    },
    [pasteArmed, band, updateStroke],
  )

  // 区域预设与贴图覆盖：预设只存 localStorage（不进地图文档，内置地图导出
  // 形状零变化）；应用预设复用粘贴链路（点击落点 + 整笔撤销）。贴图覆盖走
  // setTileOverride，与地形类型/通行完全独立。
  const savePresetFromRegion = useCallback(
    (name: string) => {
      const mapId = editor.record?.id
      const trimmed = name.trim()
      if (!regionRect || !mapId || !trimmed) return
      const layout = readBlockLayout(editor.document)
      const snapshot = snapshotRegion({
        grid: inspectGrid,
        units,
        rect: regionRect,
        standLevels: (x, y) => standLevelAt(inspectGrid, layout, x, y),
        document: editor.document as BattlefieldDocument,
      })
      const preset: RegionPreset = {
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        name: trimmed,
        createdAt: new Date().toISOString(),
        snapshot,
      }
      const next = upsertPreset(presets, preset)
      if (typeof window !== "undefined" && savePresets(window.localStorage, mapId, next)) {
        setPresets(next)
        notify("success", `预设「${trimmed}」已保存（${snapshot.width}×${snapshot.height}，含 ${snapshot.units.length} 个单位）。`)
      } else {
        notify("error", "预设保存失败：本地存储不可用。")
      }
    },
    [regionRect, editor, inspectGrid, units, presets, notify],
  )

  const applyPreset = useCallback(
    (preset: RegionPreset) => {
      setClipboard(preset.snapshot)
      setPasteArmed(true)
      notify("info", `预设「${preset.name}」已装载：点击网格选择落点（Esc 取消）。`)
    },
    [notify],
  )

  const removePresetById = useCallback(
    (id: string) => {
      const mapId = editor.record?.id
      if (!mapId) return
      const next = removePreset(presets, id)
      if (typeof window !== "undefined") savePresets(window.localStorage, mapId, next)
      setPresets(next)
    },
    [presets, editor.record?.id],
  )

  const applyBatchCommands = useCallback(
    (commands: BatchCommand[], label: string) => {
      const revision = editor.record?.revision ?? 0
      applyEdit(label, (doc) => {
        const result = applyAiBatch(doc, commands, {
          assetIds: assetIdOptions,
          footprints: buildingFootprints,
          baseRevision: revision,
          revision,
        })
        if (!result.ok) {
          notify("error", `${label}被拒绝：`, result.message)
          return doc
        }
        return result.document
      })
    },
    [applyEdit, assetIdOptions, buildingFootprints, editor.record?.revision, notify],
  )

  const applyRegionOverride = useCallback(
    (assetId: string) => {
      if (!regionRect) return
      const trimmed = assetId.trim()
      if (!trimmed) return
      const keys = rectCellKeys(regionRect)
      applyEdit(`区域贴图覆盖（${keys.length} 格）`, (doc) => {
        let next = doc
        for (const key of keys) {
          const { x, y } = parseCellKey(key)
          if (Number.isNaN(x) || Number.isNaN(y)) continue
          next = setTileOverride(next, x, y, trimmed)
        }
        return next
      })
    },
    [regionRect, applyEdit],
  )

  const clearRegionOverride = useCallback(() => {
    if (!regionRect) return
    const keys = rectCellKeys(regionRect)
    applyEdit(`清除区域贴图（${keys.length} 格）`, (doc) => {
      let next = doc
      for (const key of keys) {
        const { x, y } = parseCellKey(key)
        if (Number.isNaN(x) || Number.isNaN(y)) continue
        next = setTileOverride(next, x, y, null)
      }
      return next
    })
  }, [regionRect, applyEdit])

  // —— 区域编辑五件套：复制（五层快照）/ 剪切 / 清空 / 体积填充 / 条件替换 ——
  // 复制与剪切共用五层快照（地形/高度/覆盖/植物/单位）；粘贴丢弃单位计数在
  // activateCell 的粘贴分支提示。清空走 paintOps clearRegion（建筑不动）。
  const snapshotCurrentRegion = useCallback(() => {
    if (!regionRect) return null
    return snapshotRegion({
      grid: inspectGrid,
      units,
      rect: regionRect,
      standLevels: (x, y) => standLevelAt(inspectGrid, blockLayoutMemo, x, y),
      document: document as BattlefieldDocument,
    })
  }, [regionRect, inspectGrid, units, blockLayoutMemo, document])

  const copyRegion = useCallback(() => {
    const snapshot = snapshotCurrentRegion()
    if (!snapshot) return
    setClipboard(snapshot)
    notify("success", `已复制 ${snapshot.width}×${snapshot.height} 区域，含 ${snapshot.units.length} 个单位。`)
  }, [snapshotCurrentRegion, notify])

  const cutRegion = useCallback(() => {
    const snapshot = snapshotCurrentRegion()
    if (!snapshot) return
    setClipboard(snapshot)
    applyEdit(`剪切区域（${snapshot.width}×${snapshot.height}）`, (doc) =>
      clearRegion(doc as BattlefieldDocument, regionRect as Rect).document as BattlefieldDocument,
    )
    notify("success", `已剪切 ${snapshot.width}×${snapshot.height} 区域（含 ${snapshot.units.length} 个单位）。`)
  }, [snapshotCurrentRegion, applyEdit, regionRect, notify])

  const clearRegionContent = useCallback(() => {
    if (!regionRect) return
    const applied = applyEdit(
      `清空区域（${rectCellKeys(regionRect).length} 格）`,
      (doc) => clearRegion(doc as BattlefieldDocument, regionRect as Rect).document as BattlefieldDocument,
    )
    if (applied) {
      notify("success", "已清空区域：地形回平原、高度回默认、清除贴图覆盖并移除单位与植物。")
    }
  }, [regionRect, applyEdit, notify])

  const applyVolumeFill = useCallback(
    (zLow: number, zHigh: number) => {
      if (!regionRect) return
      applyEdit(
        zLow === zHigh ? `区域填充（z=${zLow}）` : `区域体积填充（z ${zLow}..${zHigh}）`,
        (doc) =>
          fillRegion(doc as BattlefieldDocument, regionRect as Rect, {
            kind: "terrain",
            id: selectedTerrain,
            zLow,
            zHigh,
          }).document as BattlefieldDocument,
      )
    },
    [regionRect, selectedTerrain, applyEdit],
  )

  const applyReplaceBlocks = useCallback(() => {
    if (!document) return
    if (sameBlock(replaceSource, replaceTarget)) return
    const cells = regionRect
      ? rectCells(regionRect)
      : inspectGrid.flatMap((row, y) => row.map((_, x) => ({ x, y })))
    const matched = matchCells(document, cells, replaceSource.kind, replaceSource.id)
    if (matched.length === 0) {
      notify("info", regionRect ? "选区内没有匹配的源方块。" : "全图没有匹配的源方块。")
      return
    }
    const sourceLabel = blockOptions.find((option) => sameBlock(option, replaceSource))?.label ?? replaceSource.id
    const targetLabel = blockOptions.find((option) => sameBlock(option, replaceTarget))?.label ?? replaceTarget.id
    if (applyEdit(
      `替换方块 ${sourceLabel} → ${targetLabel}（${matched.length} 格）`,
      (doc) => writeCells(doc, matched, replaceTarget.kind, replaceTarget.id).document,
    )) {
      notify("success", `已替换 ${matched.length} 格。`)
    }
  }, [document, replaceSource, replaceTarget, regionRect, inspectGrid, blockOptions, applyEdit, notify])

  // 种子生成（battlefield_doc.gd 同构算法）：替换地形/高度/覆盖/植物/建筑，
  // 保留 id/name，单位清空（保存门槛要求补员，同 Godot）。
  const applyGenerate = useCallback(
    ({ seed, width, height }: GenerateInput) => {
      const applied = applyEdit(`生成地图（${width}×${height}，种子 ${seed}）`, (doc) => {
        const generated = generateBattlefieldDocument({ seed, width, height })
        const preserved = doc as Record<string, unknown>
        return { ...generated, id: preserved.id, name: preserved.name } as unknown as BattlefieldDocument
      })
      if (applied) {
        notify("success", `已按种子「${seed}」生成 ${width}×${height} 地图；单位已清空，补充双方单位后即可保存。`)
      }
    },
    [applyEdit, notify],
  )

  const renamePresetById = useCallback(
    (id: string, name: string) => {
      const mapId = editor.record?.id
      const trimmed = name.trim()
      if (!mapId || !trimmed) return
      const target = presets.find((preset) => preset.id === id)
      if (!target || target.name === trimmed) return
      const next = upsertPreset(presets, { ...target, name: trimmed })
      if (typeof window !== "undefined") savePresets(window.localStorage, mapId, next)
      setPresets(next)
    },
    [presets, editor.record?.id],
  )

  const doUndo = useCallback(() => {
    const label = editor.undo()
    if (label) notify("info", `已撤销：${label}`)
  }, [editor, notify])

  const doRedo = useCallback(() => {
    const label = editor.redo()
    if (label) notify("info", `已重做：${label}`)
  }, [editor, notify])

  // 区域移动工具：方向键整块平移（同 Godot region move）。区域随内容平移；
  // 不可驻留落点的单位丢弃并提示；越界整笔拒绝（applyEdit 捕获）。
  useEffect(() => {
    if (tool !== "move" || !regionRect) return
    const deltas: Record<string, [number, number]> = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    }
    function onKeyDown(event: KeyboardEvent) {
      if (isTypingTarget(event.target)) return
      const delta = deltas[event.key]
      if (!delta) return
      event.preventDefault()
      const [dx, dy] = delta
      let dropped = 0
      const applied = applyEdit(`移动区域（${dx >= 0 ? "+" : ""}${dx},${dy >= 0 ? "+" : ""}${dy}）`, (doc) => {
        const result = applyRegionMove(doc as BattlefieldDocument, regionRect as Rect, dx, dy)
        dropped = result.droppedUnits
        return result.document as BattlefieldDocument
      })
      if (applied) {
        setRegionRect((rect) => (rect ? { ...rect, x: rect.x + dx, y: rect.y + dy } : rect))
        if (dropped > 0) notify("warning", `区域移动已丢弃 ${dropped} 个单位（落点不可驻留）。`)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [tool, regionRect, applyEdit, notify])

  // 全局快捷键（对齐 Godot map_editor_shortcuts.gd）：工具数字键 1–9/0、
  // 撤销/重做、复制/剪切/装载粘贴、建筑旋转 T、生成 G、帮助 ?。
  // 文本输入控件与打开中的对话框内不触发。
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || isTypingTarget(event.target)) return
      if (showNew || showImport || showSaveAs || showGenerate || confirm !== null || editor.conflict !== null) return
      const key = event.key.toLowerCase()
      const meta = event.ctrlKey || event.metaKey
      if (meta && key === "z" && !event.shiftKey) {
        event.preventDefault()
        doUndo()
        return
      }
      if ((meta && key === "y") || (meta && key === "z" && event.shiftKey)) {
        event.preventDefault()
        doRedo()
        return
      }
      if (meta && key === "c" && regionRect) {
        event.preventDefault()
        copyRegion()
        return
      }
      if (meta && key === "x" && regionRect) {
        event.preventDefault()
        cutRegion()
        return
      }
      if (meta && key === "v" && clipboard) {
        event.preventDefault()
        setPasteArmed(true)
        return
      }
      if (meta || event.altKey) return
      if (key === "5") {
        setEditorTab("region")
        return
      }
      const shortcut = TOOLS.find((item) => item.shortcut === key)
      if (shortcut) {
        setTool(shortcut.value)
        return
      }
      switch (key) {
        case "t":
          setBuildingRotation((rotation) => ((rotation + 1) % 4) as 0 | 1 | 2 | 3)
          return
        case "g":
          setShowGenerate(true)
          return
        case "b":
          setTool("terrain")
          return
        case "f":
          setTool("fill")
          return
      }
      if (event.key === "?" || event.key === "？") setShowHelp((value) => !value)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [showNew, showImport, showSaveAs, showGenerate, confirm, editor.conflict, regionRect, clipboard, doUndo, doRedo, copyRegion, cutRegion, setTool])

  const requestSwitchFromBoss = () => {
    setConfirm({
      title: "切换为常规胜利条件？",
      description: "当前地图使用「首领存活」作为胜利条件（由首领字段推导）。切换后将写入 rout 胜利条件；此操作可通过撤销恢复。",
      confirmLabel: "切换为歼灭全部敌人",
      onConfirm: () => {
        if (!document) return
        applyEdit("切换胜利条件", (doc) => setVictory(doc, { type: "rout" }))
      },
    })
  }

  function goToList() {
    if (editor.dirty) {
      setConfirm({
        title: "放弃未保存的修改？",
        description: "返回列表将丢失未保存的本地修改（可先另存为新地图）。",
        confirmLabel: "放弃修改并返回",
        destructive: true,
        onConfirm: () => {
          editor.closeMap()
        },
      })
      return
    }
    editor.closeMap()
  }

  function exitToOverview() {
    if (editor.dirty) {
      setConfirm({
        title: "放弃未保存的修改？",
        description: "返回总览将丢失未保存的本地修改（可先另存为新地图）。",
        confirmLabel: "放弃修改并返回总览",
        destructive: true,
        onConfirm: onExit,
      })
      return
    }
    onExit()
  }

  // 全局工作区标签的退出请求：与「返回总览」共用同一脏地图确认，确认后交给 App 切换视图。
  function exitTo(target: string) {
    if (!onExitTo) return
    if (editor.dirty) {
      setConfirm({
        title: "放弃未保存的修改？",
        description: "离开地图工作区将丢失未保存的本地修改（可先另存为新地图）。",
        confirmLabel: "放弃修改并继续",
        destructive: true,
        onConfirm: () => onExitTo(target),
      })
      return
    }
    onExitTo(target)
  }

  useEffect(() => {
    registerExitGuard?.(exitTo)
    return () => registerExitGuard?.(null)
  })

  // 列表态副标题里的地图计数（原属 MapListPanel 面板 header，面板 header 已移除）。
  const mapsCountLabel = editor.maps ? ` · 共 ${editor.maps.length} 张` : ""

  if (editor.record === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 px-5 pb-4 pt-6 sm:px-9 lg:pt-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">地图工作区</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {project.name} · 网页战场地图编辑{mapsCountLabel}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button id="map-back" variant="outline" onClick={exitToOverview}>返回总览</Button>
              <Button variant="outline" onClick={() => void editor.refreshMaps()}>刷新</Button>
              <Button variant="outline" onClick={() => setShowImport(true)}>导入 JSON</Button>
              <Button onClick={() => setShowNew(true)}>新建地图</Button>
            </div>
          </div>
        </div>
        <div className="scroll-area min-h-0 flex-1 px-5 pb-16 sm:px-9">
          <MapListPanel
            maps={editor.maps}
            mapsError={editor.mapsError}
            onRefresh={() => void editor.refreshMaps()}
            onOpen={(mapId) => void editor.openMap(mapId)}
            onNew={() => setShowNew(true)}
            onImport={() => setShowImport(true)}
          />
          {showNew && <NewMapDialog onClose={() => setShowNew(false)} onCreate={editor.createNewMap} />}
          {showImport && <ImportDialog onClose={() => setShowImport(false)} onImport={editor.importJson} />}
        </div>
      </div>
    )
  }

  // record 存在时 document/inspect 同批设置；此守卫仅用于类型收窄。
  if (!document || !inspect) return null

  if (inspect.ok === false) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 px-5 pb-4 pt-6 sm:px-9 lg:pt-7">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">地图工作区</h1>
              <p className="mt-1 text-sm text-muted-foreground">无法解析地图文档</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={goToList}>返回列表</Button>
              <Button variant="outline" onClick={exitToOverview}>返回总览</Button>
            </div>
          </div>
        </div>
        <div className="scroll-area min-h-0 flex-1 px-5 pb-16 sm:px-9">
          <div className="rounded-md border border-destructive/40 bg-destructive/5 p-4" role="alert">
            <p className="text-sm text-destructive">{inspect.failure.message}</p>
            {inspect.failure.path && (
              <p className="mt-1 font-mono text-xs text-muted-foreground">{inspect.failure.path}</p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              可以返回列表重新打开，或导入修正后的 JSON。
            </p>
          </div>
        </div>
      </div>
    )
  }

  const activeTool = TOOLS.find((item) => item.value === tool)

  const gridHeight = inspect.grid.length
  const gridWidth = gridHeight > 0 ? inspect.grid[0].length : 0
  const blockLayout = readBlockLayout(document)
  const bandRect = band ? normalizeRect(band.anchor, band.current) : null
  const pasteRect =
    pasteArmed && clipboard && pasteCell
      ? {
          rect: { x: pasteCell.x, y: pasteCell.y, width: clipboard.width, height: clipboard.height },
          valid: rectWithinGrid(
            { x: pasteCell.x, y: pasteCell.y, width: clipboard.width, height: clipboard.height },
            gridWidth,
            gridHeight,
          ),
        }
      : null
  const undoLabel = editor.undoCount > 0 ? `撤销（${editor.undoCount}）` : "撤销"
  const redoLabel = editor.redoCount > 0 ? `重做（${editor.redoCount}）` : "重做"

  return (
    // 编辑态锁定为视口高度（外层 StudioShell workspace 已是 h-dvh + overflow-hidden）：
    // 页面不滚动，h1/工具行固定，画布 flex-1 自适应、右栏 Tabs 内容区各自内部滚动。
    <div className="flex min-h-0 flex-1 flex-col gap-4 px-5 pb-5 pt-6 sm:px-9 lg:pt-7">
      <div className="flex flex-wrap items-center justify-between gap-3 lg:shrink-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-2xl font-semibold tracking-tight">{documentName(document)}</h1>
            {editor.dirty && (
              <span className="rounded-full border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-600">
                未保存
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">修订 {editor.record.revision}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setShowGenerate(true)}>
            种子生成…
          </Button>
          <Button variant="outline" onClick={() => setShowHelp((value) => !value)} aria-pressed={showHelp}>
            快捷键 ?
          </Button>
          <Button disabled={editor.saving || !editor.dirty} onClick={() => void editor.save()}>
            {editor.saving ? "保存中…" : "保存"}
          </Button>
          <Button variant="outline" disabled={editor.saving} onClick={() => void editor.downloadExport()}>
            导出文件
          </Button>
        </div>
      </div>

      <div className="grid gap-2 lg:shrink-0">
      {inspect.warnings.length > 0 && (
        <div className="rounded-md border border-amber-500/50 bg-amber-500/5 p-3" role="note">
          <p className="text-sm font-medium text-amber-600">解析警告</p>
          <ul className="mt-1 list-inside list-disc space-y-0.5 text-xs text-muted-foreground">
            {inspect.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}
      </div>

      <div className="grid gap-6 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_auto_minmax(320px,360px)] lg:grid-rows-[minmax(0,1fr)] lg:gap-4 lg:overflow-hidden">
        <div className="flex min-w-0 flex-col gap-3 lg:min-h-0">
          {activeTool && (
            <p className="min-w-0 truncate text-xs text-muted-foreground">
              {picking === "source" || picking === "target"
                ? `点击地图吸取${picking === "source" ? "源方块" : "目标方块"}（Esc 取消）。`
                : seizePicking ? "点击网格选择目标格（Esc 取消）。" : activeTool.hint}
            </p>
          )}
          {tool === "terrain" && (
            <RecentTerrainPalette
              order={recentTerrainOrder}
              selected={selectedTerrain}
              onSelect={selectRecentTerrain}
            />
          )}
          <div className="flex min-h-0 w-full flex-row gap-2 lg:flex-1">
            <div className="flex shrink-0 flex-col gap-1.5" role="group" aria-label="地图画布工具">
              <button
                type="button"
                title={viewMode === "3d" ? "切换到俯视图" : "切换到 3D 视图"}
                aria-label={viewMode === "3d" ? "切换到俯视图" : "切换到 3D 视图"}
                onClick={() => setViewMode(viewMode === "3d" ? "top" : "3d")}
                className="grid size-9 shrink-0 place-items-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                {viewMode === "3d" ? <MapIcon className="size-4" aria-hidden /> : <Box className="size-4" aria-hidden />}
              </button>
              <button
                type="button"
                title={`旋转 90°（当前 ${quadrant * 90}°）`}
                aria-label={`旋转 90°，当前 ${quadrant * 90}°`}
                disabled={viewMode === "top"}
                onClick={() => setQuadrant(((quadrant + 1) % 4) as 0 | 1 | 2 | 3)}
                className="grid size-9 shrink-0 place-items-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40"
              >
                <RotateCw className="size-4" aria-hidden />
              </button>
              <div aria-hidden className="mx-auto h-px w-6 bg-border" />
              <button
                type="button"
                title="移动预览"
                aria-label="移动预览"
                aria-pressed={showMovement}
                disabled={tool !== "select"}
                onClick={() => {
                  setShowMovement(!showMovement)
                  setMovementTarget(null)
                }}
                className={`grid size-9 shrink-0 place-items-center rounded-md border transition-colors focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40 ${
                  showMovement
                    ? "border-primary bg-accent text-primary"
                    : "border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <Footprints className="size-4" aria-hidden />
              </button>
              <div aria-hidden className="mx-auto h-px w-6 bg-border" />
              <button
                type="button"
                title={undoLabel}
                aria-label={undoLabel}
                disabled={editor.undoCount === 0}
                onClick={doUndo}
                className="grid size-9 shrink-0 place-items-center rounded-md border border-border text-muted-foreground transition-colors enabled:hover:bg-muted enabled:hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40"
              >
                <Undo2 className="size-4" aria-hidden />
              </button>
              <button
                type="button"
                title={redoLabel}
                aria-label={redoLabel}
                disabled={editor.redoCount === 0}
                onClick={doRedo}
                className="grid size-9 shrink-0 place-items-center rounded-md border border-border text-muted-foreground transition-colors enabled:hover:bg-muted enabled:hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40"
              >
                <Redo2 className="size-4" aria-hidden />
              </button>
            </div>
            <div className="min-h-0 min-w-0 flex-1">
          {viewMode === "3d" ? (
            <Map3DView
              grid={inspect.grid}
              blockLayout={blockLayout}
              quadrant={quadrant}
              units={units}
              portraits={portraits}
              pickPortraits={tool === "select" && !seizePicking && !pasteArmed}
              selection={selection}
              targetCell={victory?.type === "seize" ? victory.cell ?? null : null}
              onActivate={movementActive ? chooseMovementCell : activateCell}
              movementCosts={movement?.costs}
              movementPath={movementPath}
              strokeKeys={strokeKeys}
              bandRect={bandRect}
              regionRect={regionRect}
              pasteRect={pasteRect}
              buildingBrush={buildingBrush}
              plantBrush={plantBrush}
              pickScenery={tool === "erase" && !seizePicking && !pasteArmed}
              onPointerDownCell={movementActive ? undefined : handlePointerDownCell}
              onPointerEnterCell={movementActive ? (x, y) => setMovementTarget({ x, y }) : handlePointerEnterCell}
              onRegionSelect={setRegionRect}
              propsList={sceneProps}
              buildings={sceneBuildings}
              assetSources={sceneAssetSources}
            />
          ) : (
            <MapGridView
              grid={inspect.grid}
              units={units}
              portraits={portraits}
              selection={selection}
              targetCell={victory?.type === "seize" ? victory.cell ?? null : null}
              onActivate={movementActive ? chooseMovementCell : activateCell}
              movementCosts={movement?.costs}
              movementPath={movementPath}
              strokeKeys={strokeKeys}
              bandRect={bandRect}
              regionRect={regionRect}
              pasteRect={pasteRect}
              placementFootprint={placementFootprint}
              plants={sceneProps}
              buildings={sceneBuildings}
              onPointerDownCell={movementActive ? undefined : handlePointerDownCell}
              onPointerEnterCell={movementActive ? (x, y) => setMovementTarget({ x, y }) : handlePointerEnterCell}
              onRegionSelect={setRegionRect}
            />
          )}
          </div>
          </div>
        </div>

        <div
          className="flex flex-row flex-wrap items-start gap-1.5 lg:w-12 lg:flex-col lg:flex-nowrap lg:content-start lg:overflow-y-auto"
          role="radiogroup"
          aria-label="编辑工具"
        >
          {TOOLS.map((item) => {
            const selected = item.value === tool
            const Icon = item.icon
            return (
              <button
                key={item.value}
                type="button"
                role="radio"
                aria-checked={selected}
                title={item.label}
                onClick={() => setTool(item.value)}
                className={`relative grid size-9 shrink-0 place-items-center rounded-md border transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                  selected
                    ? "border-primary bg-accent text-primary"
                    : "border-border text-muted-foreground hover:bg-muted"
                }`}
              >
                <Icon className="size-4" aria-hidden />
                <span
                  className="absolute -right-1 -top-1 grid size-3.5 place-items-center rounded-full border bg-card text-[9px] font-medium leading-none text-muted-foreground"
                  aria-hidden
                >
                  {item.shortcut.toUpperCase()}
                </span>
              </button>
            )
          })}
        </div>

        <Tabs value={editorTab} onValueChange={(tab) => {
          setEditorTab(tab)
          if (tab !== "region") setPicking((mode) => mode === "brush" ? mode : null)
        }} className="min-h-0 lg:flex-1">
          <TabsList className="grid w-full grid-cols-5" aria-label="编辑面板">
            <TabsTrigger value="units">单位</TabsTrigger>
            <TabsTrigger value="region">区域</TabsTrigger>
            <TabsTrigger value="batch">批量</TabsTrigger>
            <TabsTrigger value="asset">素材</TabsTrigger>
            <TabsTrigger value="victory">胜利</TabsTrigger>
          </TabsList>
          <TabsContent value="units" className="grid content-start gap-4 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
          <UnitsPanel
            tool={tool}
            units={units}
            portraits={portraits}
            selection={selection}
            placeSide={placeSide}
            onPlaceSideChange={setPlaceSide}
            placeClassId={placeClassId}
            onPlaceClassIdChange={setPlaceClassId}
            onSelectUnit={setSelection}
            onEditUnitMeta={(side, index, meta) =>
              applyEdit("编辑单位属性", (doc) => setUnitMeta(doc, side, index, meta))
            }
            onRemoveUnit={(side, index) => applyEdit("删除单位", (doc) => removeUnit(doc, side, index))}
          />
          </TabsContent>
          <TabsContent value="region" className="grid content-start gap-4 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
           <ReplacePanel
             rect={regionRect}
             options={blockOptions}
             source={replaceSource}
             target={replaceTarget}
             picking={picking === "brush" ? null : picking}
             onChange={changeReplaceBlock}
             onTogglePick={(slot) => setPicking((mode) => mode === slot ? null : slot)}
             onApply={applyReplaceBlocks}
           />
           <RegionPanel
            rect={regionRect}
            terrainLabel={terrainMeta(selectedTerrain)?.label ?? selectedTerrain}
            clipboard={clipboard}
            pasteArmed={pasteArmed}
            presets={presets}
            onFill={() => {
              if (!regionRect) return
              const keys = rectCellKeys(regionRect)
              applyEdit(`区域填充（${keys.length} 格）`, (doc) => applyTerrainStroke(doc, keys, selectedTerrain))
              markTerrainUsed(selectedTerrain)
            }}
            onCopy={copyRegion}
            onCut={cutRegion}
            onClearRegion={clearRegionContent}
            onVolumeFill={applyVolumeFill}
            onTogglePaste={() => setPasteArmed((value) => !value)}
            onClear={() => {
              setRegionRect(null)
              setPasteArmed(false)
            }}
            onSavePreset={savePresetFromRegion}
            onApplyPreset={applyPreset}
            onRenamePreset={renamePresetById}
            onRemovePreset={removePresetById}
            onApplyOverride={applyRegionOverride}
            onClearOverride={clearRegionOverride}
          />
          </TabsContent>
          <TabsContent value="batch" className="grid content-start gap-4 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
          <BatchPanel
            document={document as never}
            revision={editor.record.revision}
            selection={regionRect}
            assetIds={assetIdOptions}
            onApply={applyBatchCommands}
          />
          </TabsContent>
          <TabsContent value="asset" className="flex min-h-0 flex-col gap-4 text-sm">
          <AssetBrushPanel
            projectId={project.id}
            assets={assetLibrary ?? []}
            loading={assetsLoading || assetLibrary === null}
            error={assetsError}
            onRetry={() => setAssetReloadToken((token) => token + 1)}
            activeKind={assetKind}
            onKindChange={changeAssetKind}
            selectedId={selectedAssetId}
            onSelect={selectPlacementAsset}
            rotation={buildingRotation}
            onRotationChange={setBuildingRotation}
            placeSide={placeSide}
            onPlaceSideChange={setPlaceSide}
            placeClassId={placeClassId}
            onPlaceClassIdChange={setPlaceClassId}
            docProps={docProps}
            docBuildings={docBuildings}
            docOverrideCount={docOverrideCount}
            docUnitAssetCount={docUnitAssetCount}
            onRemoveProp={(index) => applyEdit(`删除植物 #${index + 1}`, (doc) => removeProp(doc, index))}
            onRemoveBuilding={(instanceId) =>
              applyEdit(`删除建筑 ${instanceId}`, (doc) => removeBuilding(doc, instanceId))
            }
          />
          </TabsContent>
          <TabsContent value="victory" className="grid content-start gap-4 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
            {victory ? (
              <VictoryPanel
                victory={victory}
                bosses={bosses}
                seizing={seizePicking}
                onToggleSeize={() => setSeizePicking((value) => !value)}
                onChange={(next) => applyEdit("更新胜利条件", (doc) => setVictory(doc, next))}
                onRequestSwitchFromBoss={requestSwitchFromBoss}
              />
            ) : (
              <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground" role="note">
                当前关卡未设置胜利条件；切到其他工具在「胜利条件」区添加。
              </p>
            )}
          </TabsContent>
        </Tabs>
      </div>

      {confirm && <ConfirmDialog config={confirm} onClose={() => setConfirm(null)} />}
      {showGenerate && <GenerateDialog onClose={() => setShowGenerate(false)} onGenerate={applyGenerate} />}
      {showHelp && <HelpOverlay onClose={() => setShowHelp(false)} />}
      {showSaveAs && (
        <SaveAsDialog defaultName={documentName(document)} onClose={() => setShowSaveAs(false)} onSaveAs={editor.saveAs} />
      )}
      {editor.conflict && (
        <ConflictDialog
          conflict={editor.conflict}
          onKeepLocal={() => editor.setConflict(null)}
          onSaveAs={() => {
            editor.setConflict(null)
            setShowSaveAs(true)
          }}
          onReload={() => void editor.reloadFromServer()}
        />
      )}
    </div>
  )
}

function HelpOverlay({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ["1 – 4 / 6 – 9 / 0", "切换编辑工具"],
    ["5", "打开区域页进行方块替换"],
    ["Ctrl/⌘ + Z / Y", "撤销 / 重做"],
    ["Ctrl/⌘ + C / X / V", "复制 / 剪切选区 / 装载粘贴（再点网格选落点）"],
    ["方向键", "区域移动工具：整块平移选区内容"],
    ["T", "素材工具：建筑顺时针旋转 90°"],
    ["G", "打开种子生成对话框"],
    ["B / F", "地形笔刷 / 洪水填充工具"],
    ["E", "橡皮擦：擦除建筑和植物"],
    ["Esc", "退出吸管 / 取消粘贴、目标格拾取与选择"],
    ["?", "开关本快捷键说明"],
  ]
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
      role="dialog"
      aria-label="快捷键说明"
      onClick={onClose}
    >
      <div
        className="grid max-w-lg gap-3 rounded-xl border bg-card p-4 shadow-lg"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="text-sm font-semibold">键盘快捷键</h2>
        <table className="text-xs text-muted-foreground">
          <tbody className="grid gap-1.5">
            {rows.map(([keys, description]) => (
              <tr key={keys} className="grid grid-cols-[150px_1fr] gap-2">
                <td className="font-mono text-foreground">{keys}</td>
                <td>{description}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="justify-self-end">
          <Button variant="outline" size="xs" onClick={onClose}>
            关闭
          </Button>
        </div>
      </div>
    </div>
  )
}

export function MapWorkspace(props: MapWorkspaceProps) {
  return (
    <FeedbackProvider>
      <MapWorkspaceInner {...props} />
    </FeedbackProvider>
  )
}
