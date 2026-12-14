// MapWorkspace.tsx — 地图工作区装配层：组合各功能模块（素材库 useAssetLibrary /
// 素材摆放 useAssetPlacement / 地形画笔 useTerrainPalette / 文档投影
// useDocumentProjections / 场景层 useSceneLayers / 移动预览 useMovementPreview /
// 区域编辑 useRegionEditing / 方块替换 useReplaceBlocks / 格点激活
// useCellActivation / 快捷键 useWorkspaceShortcuts / 退出守卫 useExitGuards），
// 渲染三种状态：列表态与解析失败态（MapWorkspaceStates）、编辑态（页头 +
// 画布 + 工具栏 + 右栏 Tabs，见 MapCanvasToolbar /
// MapEditorToolRail / MapEditorPanels）与对话框层。这里只做装配与跨模块联动，
// 具体功能实现都在同目录各模块里。
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { FeedbackProvider, useFeedback } from "./feedback"
import {
  ConfirmDialog,
  ConflictDialog,
  GenerateDialog,
  ImportDialog,
  NewMapDialog,
  ResizeDialog,
  SaveAsDialog,
  VictoryDialog,
  type ConfirmConfig,
  type GenerateInput,
} from "./dialogs"
import { resizeCanvas, type ResizeCanvasPlan } from "./canvasResize.mjs"
import { Map3DView } from "./Map3DView"
import { MapGridView } from "./MapGridView"
import { RecentTerrainPalette } from "./RecentTerrainPalette"
import { useUnitPortraits } from "./unitPortraits"
import {
  applyBuildingBatchAdjustment, cellKey, normalizeRect, rectWithinGrid, removeSelectedScenery,
  type BuildingBatchAction, type RegionMoveSourceFill,
} from "./regionOps.mjs"
import { standLevelAt } from "./isoProjection.mjs"
import { generateShapeZ, projectShapePreset, SHAPE_PRESETS, type ShapePresetParams, type ShapePresetPlacement, type ShapePresetPreview } from "./shapePresets.mjs"
import { clearRegion } from "./paintOps.mjs"
import { BIOMES, generateBattlefieldDocument } from "./biomes/generate.mjs"
import { applyAiBatch, placeBuilding, removeBuilding, setVictory, type BattlefieldDocument, type BatchCommand } from "./shared"
import { readMapTorches, setMapTorch } from "./torchBrush.mjs"
import { documentName } from "./documentView"
import { defaultProfessionId } from "./professions"
import { useMapEditor, type ApplyEdit } from "./useMapEditor"
import { useStudioRouter } from "@/router/studioRouter"
import { buildingOccupiedCells } from "../../../shared/battlefield.mjs"
import { TOOLS, canvasCells, isTypingTarget } from "./workspaceTools"
import { useAssetLibrary } from "./useAssetLibrary"
import { useAssetPlacement } from "./useAssetPlacement"
import { useTerrainPalette } from "./useTerrainPalette"
import { useDocumentProjections, type DocumentBuildingRef } from "./useDocumentProjections"
import { useSceneLayers } from "./useSceneLayers"
import { useMovementPreview } from "./useMovementPreview"
import { useRegionEditing } from "./useRegionEditing"
import { useReplaceBlocks } from "./useReplaceBlocks"
import { useCellActivation } from "./useCellActivation"
import { useWorkspaceShortcuts } from "./useWorkspaceShortcuts"
import { useExitGuards } from "./useExitGuards"
import { MapErrorStateView, MapListStateView } from "./MapWorkspaceStates"
import { MapLevelDialog } from "./MapLevelDialog"
import { Button } from "@/components/ui/button"
import {
  Menubar,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarSeparator,
  MenubarShortcut,
  MenubarTrigger,
} from "@/components/ui/menubar"
import { revealMap } from "./api"
import { MapCanvasToolbar } from "./MapCanvasToolbar"
import { MapEditorToolRail, type HeightBrushTool } from "./MapEditorToolRail"
import { MapEditorPanels } from "./MapEditorPanels"
import { BuildingActionsPopover, type SelectedMapItem } from "./SelectedPanel"
import { HelpOverlay } from "./HelpOverlay"
import type { Project } from "@/features/projects/types"
import type { ReplaceSlot } from "./ReplacePanel"
import type { BuildingFocusRequest, EditorTool, OpenBuildingActions, SceneryTarget, UnitSelection, UnitSide } from "./types"

interface MapWorkspaceProps {
  project: Project
  initialMapId: string | null
  onExit: () => void
  // 全局工作区导航的退出通道：由 App 提供目标视图切换，脏地图时先过确认。
  onExitTo?: (target: string) => void
  registerExitGuard?: (guard: ((next: string) => void) | null) => void
  // 编辑态地图名上报（App 层工作区面包屑末项）：进入地图→文档名；列表态/卸载→null。
  onMapTitle?: (title: string | null) => void
}

function MapWorkspaceInner({ project, initialMapId, onExit, onExitTo, registerExitGuard, onMapTitle }: MapWorkspaceProps) {
  const { notify } = useFeedback()
  const router = useStudioRouter()
  // 地图打开/关闭用 replace 跳转：草稿深链可刷新恢复，但不打断浏览器后退。
  const editor = useMapEditor(project.id, initialMapId, (mapId) => router.navigate({ mapId }, { replace: true }))
  const mapId = editor.record?.id

  // —— 工具与吸管模式 ——
  const [selectedTool, setSelectedTool] = useState<Exclude<EditorTool, "pick">>("select")
  const [picking, setPicking] = useState<"brush" | ReplaceSlot | null>(null)
  const tool = picking ? "pick" : selectedTool
  const setTool = useCallback((next: EditorTool) => {
    setPicking(next === "pick" ? "brush" : null)
    if (next !== "pick") setSelectedTool(next)
  }, [])

  // —— 单位选择 / 放置参数 / 目标格拾取 ——
  const [selection, setSelection] = useState<UnitSelection | null>(null)
  const [selectedMapItem, setSelectedMapItem] = useState<SelectedMapItem | null>(null)
  const [buildingActions, setBuildingActions] = useState<{ instanceId: string; clientX: number; clientY: number } | null>(null)
  const [chosenSide, setPlaceSide] = useState<UnitSide>("enemyUnits")
  const [placeClassId, setPlaceClassId] = useState(defaultProfessionId())
  const [seizePicking, setSeizePicking] = useState(false)

  // —— 对话框开关 ——
  const [showImport, setShowImport] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [showSaveAs, setShowSaveAs] = useState(false)
  const [showGenerate, setShowGenerate] = useState(false)
  const [showResize, setShowResize] = useState(false)
  const [showVictory, setShowVictory] = useState(false)
  const [showLevel, setShowLevel] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmConfig | null>(null)
  const [editorTab, setEditorTab] = useState("units")
  const [pendingShape, setPendingShape] = useState<{
    id: string
    params: ShapePresetParams
    placement: ShapePresetPlacement
    preview: ShapePresetPreview
  } | null>(null)
  const workspaceRef = useRef<HTMLDivElement | null>(null)

  // —— 视图状态：3D / 俯视（3D 本身就是等距视图，支持四象限旋转，对照 Godot 视角规则）。——
  const [viewMode, setViewMode] = useState<"top" | "3d">("3d")
  const [quadrant, setQuadrant] = useState<0 | 1 | 2 | 3>(0)
  const [showCoordinates, setShowCoordinates] = useState(false)
  const [hiddenBuildingIds, setHiddenBuildingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [lockedBuildingIds, setLockedBuildingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [buildingFocus, setBuildingFocus] = useState<BuildingFocusRequest | null>(null)

  // —— 素材库 / 素材摆放 / 地形画笔（历史方块） ——
  const { assetLibrary, assetsLoading, assetsError, reloadAssets } = useAssetLibrary(project.id)
  const placement = useAssetPlacement({ assetLibrary, mapId })
  const [preferAssetBlock, setPreferAssetBlock] = useState(false)
  const [brushSize, setBrushSize] = useState(1)
  const [heightBrushSizes, setHeightBrushSizes] = useState<Record<HeightBrushTool, number>>({ "height-raise": 1, "height-lower": 1 })
  const [moveSourceMode, setMoveSourceMode] = useState<RegionMoveSourceFill["mode"]>("empty")
  const activeBrushSize = tool === "height-raise" || tool === "height-lower"
    ? heightBrushSizes[tool]
    : tool === "terrain" ? brushSize : 1
  const palette = useTerrainPalette({
    assetLibrary,
    // 选中地形同步素材面板的地皮条目（种子库约定地皮素材 id = terrain_<key>；
    // 面板会自动切到「地皮」页签并高亮该条目）。
    onTerrainAssetSync: (assetId) => {
      placement.setAssetKind("terrain")
      placement.setSelectedAssetId(assetId)
    },
  })
  const { selectedTerrain, recentTerrainOrder, selectRecentTerrain: selectPaletteTerrain, selectTerrainFromAsset, markTerrainUsed } = palette
  const selectRecentTerrain = useCallback((terrainId: string) => {
    setPreferAssetBlock(false)
    selectPaletteTerrain(terrainId)
  }, [selectPaletteTerrain])
  const selectAssetBlock = useCallback<typeof placement.setSelectedAssetId>((id) => {
    setPreferAssetBlock(true)
    placement.setSelectedAssetId(id)
  }, [placement.setSelectedAssetId])
  const terrainAsset = placement.selectedAsset?.kind === "terrain" ? placement.selectedAsset : null
  const presetDefaultBlock = useMemo(() => terrainAsset && preferAssetBlock
    ? { kind: "asset" as const, id: terrainAsset.id }
    : { kind: "terrain" as const, id: selectedTerrain }, [terrainAsset, preferAssetBlock, selectedTerrain])
  const moveSourceFill = useMemo<RegionMoveSourceFill>(() => moveSourceMode === "block"
    ? { mode: moveSourceMode, block: presetDefaultBlock }
    : { mode: moveSourceMode }, [moveSourceMode, presetDefaultBlock])

  // —— 文档投影（单位/胜利条件/引用统计）与头像 ——
  const document = editor.document
  const isScene = (document as { mapType?: string } | null)?.mapType === "scene"
  const placeSide: UnitSide = chosenSide === "playerUnits" ? chosenSide : isScene ? "npcUnits" : "enemyUnits"
  const inspect = editor.inspect
  const projections = useDocumentProjections(document)
  const { units, bosses, victory, docProps, docBuildings, docTileOverrides, blockLayout } =
    projections
  const lockedBuildingError = useCallback((next: BattlefieldDocument) => {
    if (!lockedBuildingIds.size) return
    const buildings = (next as { buildings?: DocumentBuildingRef[] }).buildings ?? []
    if (buildings === docBuildings) return
    const byId = new Map(buildings.map((building) => [building.instance_id, building]))
    for (const original of docBuildings) {
      if (!lockedBuildingIds.has(original.instance_id)) continue
      const updated = byId.get(original.instance_id)
      if (!updated || updated.x !== original.x || updated.y !== original.y ||
          updated.asset_id !== original.asset_id || updated.rotation !== original.rotation ||
          (updated.scale ?? 1) !== (original.scale ?? 1)) {
        return `建筑 ${original.instance_id} 已锁定，请先解锁。`
      }
    }
  }, [docBuildings, lockedBuildingIds])
  const applyEdit: ApplyEdit = (label, operation, failureAction) => editor.applyEdit(label, (doc) => {
    const next = operation(doc)
    const error = lockedBuildingError(next)
    if (error) throw new Error(error)
    return next
  }, failureAction)
  useEffect(() => {
    const existing = new Set(docBuildings.map(({ instance_id }) => instance_id))
    const prune = (ids: ReadonlySet<string>) => {
      const remaining = new Set([...ids].filter((id) => existing.has(id)))
      return remaining.size === ids.size ? ids : remaining
    }
    setHiddenBuildingIds(prune)
    setLockedBuildingIds(prune)
  }, [docBuildings])
  const portraits = useUnitPortraits(project.id, assetLibrary, units)
  // 钩子/回调里可安全使用的网格与布局（render 段的窄化不影响这里）。
  const inspectGrid = inspect !== null && inspect.ok ? inspect.grid : ([] as string[][])

  const selectedScenery = useMemo(() => selectedMapItem?.kind === "scenery" ? {
    ...selectedMapItem,
    buildingIds: selectedMapItem.buildingIds.filter((id) => docBuildings.some((building) => building.instance_id === id)),
    plants: selectedMapItem.plants.filter((plant) => docProps.includes(plant)),
  } : null, [selectedMapItem, docBuildings, docProps])
  const selectedBuildingIds = useMemo(() => {
    if (selectedMapItem?.kind === "building") return new Set([selectedMapItem.instanceId])
    if (selectedScenery?.buildingIds.length) return new Set(selectedScenery.buildingIds)
    return undefined
  }, [selectedMapItem, selectedScenery])

  // —— 区域与笔刷编辑（含区域预设）/ 画布场景层 / 移动预览 / 方块替换面板 ——
  const region = useRegionEditing({
    workspaceRef,
    tool,
    seizePicking,
    mapId,
    document,
    inspectGrid,
    units,
    blockLayout,
    selectedTerrain,
    brushSize: activeBrushSize,
    markTerrainUsed,
    buildingFootprints: placement.buildingFootprints,
    selectedBuildingIds,
    lockedBuildingIds,
    lockedBuildingError,
    plantFootprints: placement.plantFootprints,
    moveSourceFill,
    applyEdit,
    notify,
  })
  const {
    strokeKeys,
    updateStroke,
    band,
    setBand,
    regionRect,
    setRegionRect,
    selectRegion,
    regionResize,
    rotationTurns,
    rotationPreview,
    turnRegion,
    applyRotation,
    clearRotation,
    clipboard,
    pasteArmed,
    setPasteArmed,
    pasteCell,
    setPasteCell,
    handlePointerDownCell,
    handlePointerEnterCell,
    movePreview,
    clearMoveTarget,
    cancelMoveDrag,
    presets,
    savePresetFromRegion,
    applyPreset,
    removePresetById,
    renamePresetById,
    copyRegion,
    cutRegion,
    clearRegionContent,
    applyVolumeFill,
    applyShapePresetAt,
    applyRegionOverride,
    clearRegionOverride,
  } = region
  const rotationActive = editorTab === "region" && rotationPreview !== null
  const cancelShapePlacement = useCallback(() => setPendingShape(null), [])

  useEffect(cancelShapePlacement, [cancelShapePlacement, mapId, editorTab, tool, regionRect, pasteArmed, seizePicking])

  const requestShapePreset = useCallback((id: string, params: ShapePresetParams, placement: ShapePresetPlacement) => {
    if (regionRect) {
      applyShapePresetAt(regionRect, id, params, placement)
      return
    }
    setPendingShape({
      id, params, placement,
      preview: { field: generateShapeZ(id, params), water: SHAPE_PRESETS.find((preset) => preset.id === id)?.water },
    })
  }, [applyShapePresetAt, regionRect])
  const rotatedView = rotationActive && rotationPreview?.ok ? rotationPreview : null
  const previewProjections = useDocumentProjections(rotatedView?.document ?? null)
  const canvasProjections = rotatedView ? previewProjections : projections
  const canvasDocument = rotatedView?.document ?? document
  const canvasTorches = useMemo(() => readMapTorches(canvasDocument), [canvasDocument])
  const { sceneBuildings, sceneProps, sceneAssetSources } = useSceneLayers({
    projectId: project.id,
    assetLibrary,
    docProps: canvasProjections.docProps,
    docBuildings: canvasProjections.docBuildings,
    buildingFootprints: placement.buildingFootprints,
  })
  const visibleBuildings = useMemo(() => hiddenBuildingIds.size || lockedBuildingIds.size
    ? sceneBuildings.filter(({ instanceId }) => !hiddenBuildingIds.has(instanceId)).map((building) => ({
      ...building, locked: lockedBuildingIds.has(building.instanceId),
    }))
    : sceneBuildings, [hiddenBuildingIds, lockedBuildingIds, sceneBuildings])
  const movementPreview = useMovementPreview({
    tool,
    seizePicking,
    pasteArmed,
    selection,
    setSelection,
    inspect,
    units,
    docBuildings,
    buildingFootprints: placement.buildingFootprints,
  })
  const { showMovement, movementActive, movementPath, setMovementTarget, chooseMovementCell, toggleMovement } =
    movementPreview
  const { replaceSource, replaceTarget, changeReplaceBlock, blockOptions, applyReplaceBlocks } = useReplaceBlocks({
    document,
    regionRect,
    inspectGrid,
    docTileOverrides,
    assetLibrary,
    projectId: project.id,
    applyEdit,
    notify,
    setPicking,
  })

  const selectMapBuilding = useCallback((instanceId: string) => {
    if (lockedBuildingIds.has(instanceId)) return
    setBuildingActions(null)
    setSelectedMapItem({ kind: "building", instanceId })
    setSelection(null)
    setEditorTab("selected")
  }, [lockedBuildingIds])

  const openBuildingActions = useCallback<OpenBuildingActions>((instanceId, clientX, clientY) => {
    if (lockedBuildingIds.has(instanceId)) return
    selectMapBuilding(instanceId)
    setBuildingActions({ instanceId, clientX, clientY })
  }, [lockedBuildingIds, selectMapBuilding])

  const toggleScenery = useCallback((target: SceneryTarget) => {
    if (target.kind === "building" && lockedBuildingIds.has(target.instanceId)) return
    if (target.kind === "plant" && !docProps.includes(target.plant)) return
    setBuildingActions(null)
    setSelection(null)
    setBand(null)
    setRegionRect(null)
    setEditorTab("selected")
    setSelectedMapItem((current) => {
      let buildingIds = current?.kind === "scenery" ? current.buildingIds
        : current?.kind === "building" ? [current.instanceId] : []
      let plants = current?.kind === "scenery" ? current.plants : []
      if (target.kind === "building") {
        const { instanceId } = target
        buildingIds = buildingIds.includes(instanceId)
          ? buildingIds.filter((id) => id !== instanceId) : [...buildingIds, instanceId]
      } else {
        const { plant } = target
        plants = plants.includes(plant) ? plants.filter((item) => item !== plant) : [...plants, plant]
      }
      return buildingIds.length || plants.length ? { kind: "scenery", buildingIds, plants } : null
    })
  }, [docProps, lockedBuildingIds, setBand, setRegionRect])
  const selectedPlantCells = useMemo(() =>
    selectedScenery?.plants.length ? new Set(selectedScenery.plants.map(({ x, y }) => cellKey(x, y))) : undefined,
  [selectedScenery])
  const selectedSceneryCells = useMemo(() => {
    if (!selectedBuildingIds && !selectedPlantCells) return undefined
    const cells = new Set(selectedPlantCells)
    for (const building of visibleBuildings) {
      if (selectedBuildingIds?.has(building.instanceId)) {
        for (const [x, y] of canvasCells(building)) cells.add(cellKey(x, y))
      }
    }
    return cells
  }, [selectedPlantCells, selectedBuildingIds, visibleBuildings])

  const toggleBuildingVisibility = (instanceId: string) => {
    if (!hiddenBuildingIds.has(instanceId) && selectedBuildingIds?.has(instanceId)) {
      setSelectedMapItem(null)
      setBuildingActions(null)
    }
    setHiddenBuildingIds((hidden) => {
      const next = new Set(hidden)
      if (!next.delete(instanceId)) next.add(instanceId)
      return next
    })
  }

  const toggleBuildingLock = (instanceId: string) => {
    if (!lockedBuildingIds.has(instanceId) && selectedBuildingIds?.has(instanceId)) {
      setSelectedMapItem(null)
      setBuildingActions(null)
    }
    setLockedBuildingIds((locked) => {
      const next = new Set(locked)
      if (!next.delete(instanceId)) next.add(instanceId)
      return next
    })
  }

  const focusBuilding = (instanceId: string) => {
    if (hiddenBuildingIds.has(instanceId)) toggleBuildingVisibility(instanceId)
    setBuildingFocus({ instanceId })
  }

  const canSelectBuilding = !pendingShape && tool === "select" && !movementActive && !seizePicking && !pasteArmed

  // 素材摆放笔刷：建筑（含旋转展宽）/ 植物（1×1）。两种画布共用。
  const buildingBrush = useMemo(() => {
    if (tool !== "asset" || movementActive || pasteArmed || seizePicking || placement.selectedAsset?.kind !== "building") return null
    const { w, h } = placement.buildingFootprints[placement.selectedAsset.id] ?? { w: 1, h: 1 }
    const [width, height] = placement.buildingRotation % 2 ? [h, w] : [w, h]
    const offsets = buildingOccupiedCells({ asset_id: placement.selectedAsset.id, x: 0, y: 0, rotation: placement.buildingRotation }, placement.buildingFootprints)
    return { offsets, assetId: placement.selectedAsset.id, rotation: placement.buildingRotation, w: width, h: height }
  }, [tool, movementActive, pasteArmed, seizePicking, placement.selectedAsset, placement.buildingFootprints, placement.buildingRotation])
  const plantBrush = tool === "asset" && !pasteArmed && !seizePicking && placement.selectedAsset?.kind === "plant"
  const placementFootprint = buildingBrush ?? (plantBrush ? { w: 1, h: 1 } : null)

  // 网格点击调度（两种画布 onActivate 公共实现）。
  const activateCell = useCellActivation({
    picking,
    changeReplaceBlock,
    docTileOverrides,
    inspectGrid,
    pasteArmed,
    clipboard,
    applyEdit,
    notify,
    setPasteArmed,
    seizePicking,
    setSeizePicking,
    victory,
    tool,
    selectedAsset: placement.selectedAsset,
    torchLight: placement.assetKind === "light" ? placement.torchLight : null,
    buildingRotation: placement.buildingRotation,
    buildingFootprints: placement.buildingFootprints,
    lockedBuildingIds,
    placeSide,
    placeClassId,
    units,
    selection,
    setSelection,
    selectedTerrain,
    brushSize,
    markTerrainUsed,
    selectRecentTerrain,
    docProps,
    assetLibrary,
    setAssetKind: placement.setAssetKind,
    setSelectedAssetId: selectAssetBlock,
    setPicking,
  })

  const activateCanvasCell = useCallback((x: number, y: number, fromKeyboard?: boolean) => {
    if (pendingShape) {
      const anchor = { x, y }
      if (projectShapePreset(pendingShape.preview.field, anchor, inspectGrid, blockLayout).cells.length === 0) {
        notify("info", "预设范围没有可写入的格子，请换一个位置。")
        return
      }
      cancelShapePlacement()
      applyShapePresetAt(anchor, pendingShape.id, pendingShape.params, pendingShape.placement)
      return
    }
    if (rotationActive) return
    if (tool === "select" && !movementActive && !seizePicking && !pasteArmed) {
      const unitAtCell = units.some((unit) => unit.x === x && unit.y === y)
      setSelectedMapItem(selection || unitAtCell ? null : { kind: "cell", x, y })
    }
    activateCell(x, y, fromKeyboard)
  }, [pendingShape, inspectGrid, blockLayout, notify, cancelShapePlacement, applyShapePresetAt, activateCell, rotationActive, movementActive, pasteArmed, seizePicking, selection, tool, units])

  const applyBatchCommands = useCallback(
    (commands: BatchCommand[], label: string) => {
      const revision = editor.record?.revision ?? 0
      applyEdit(label, (doc) => {
        const result = applyAiBatch(doc, commands, {
          assetIds: placement.assetIdOptions,
          footprints: placement.buildingFootprints,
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
    [applyEdit, placement.assetIdOptions, placement.buildingFootprints, editor.record?.revision, notify],
  )

  const applyGenerate = useCallback(
    ({ biome, width, height }: GenerateInput) => {
      const label = BIOMES[biome].label
      const applied = applyEdit(`生成${label}（${width}×${height}）`, (doc) => {
        const generated = generateBattlefieldDocument({ biome, width, height })
        const preserved = doc as Record<string, unknown>
        return { ...generated, id: preserved.id, name: preserved.name } as unknown as BattlefieldDocument
      })
      if (applied) {
        notify("success", `已生成 ${width}×${height} 的${label}地图，补充双方单位后即可保存。`)
      }
    },
    [applyEdit, notify],
  )

  // 画布调整尺寸成功后，提示被裁出界的内容。
  const applyResize = useCallback(
    (plan: ResizeCanvasPlan) => {
      let message = ""
      let details: string | undefined
      const applied = applyEdit("调整画布尺寸", (doc) => {
        const result = resizeCanvas(doc, plan, { footprints: placement.buildingFootprints })
        const { removed } = result
        const parts: string[] = []
        if (removed.npcUnits) parts.push(`${removed.npcUnits} 个中立 NPC`)
        if (removed.playerUnits) parts.push(`${removed.playerUnits} 个单位`)
        if (removed.props) parts.push(`${removed.props} 个植物`)
        if (removed.buildings) parts.push(`${removed.buildings} 栋建筑`)
        if (removed.seizeCleared) parts.push("占领目标格")
        message = `画布已调整为 ${result.width}×${result.height}。`
        details = parts.length ? `越界内容已移除：${parts.join("、")}（可撤销）。` : undefined
        return result.document as unknown as BattlefieldDocument
      })
      if (applied) notify("success", message, details)
    },
    [applyEdit, placement.buildingFootprints, notify],
  )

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

  const doUndo = useCallback(() => {
    const label = editor.undo(lockedBuildingError)
    if (label) notify("info", `已撤销：${label}`)
  }, [editor, lockedBuildingError, notify])

  const doRedo = useCallback(() => {
    const label = editor.redo(lockedBuildingError)
    if (label) notify("info", `已重做：${label}`)
  }, [editor, lockedBuildingError, notify])

  const rotateSelectedBuilding = useCallback((rotation: 0 | 1 | 2 | 3) => {
    if (selectedMapItem?.kind !== "building") return
    const building = docBuildings.find((item) => item.instance_id === selectedMapItem.instanceId)
    if (!building || building.rotation === rotation) return
    applyEdit(`旋转建筑 ${building.instance_id}`, (doc) => placeBuilding(
      removeBuilding(doc, building.instance_id),
      {
        instanceId: building.instance_id,
        assetId: building.asset_id,
        x: building.x,
        y: building.y,
        rotation,
        scale: building.scale,
      },
      { footprints: placement.buildingFootprints },
    ) as BattlefieldDocument)
  }, [applyEdit, docBuildings, placement.buildingFootprints, selectedMapItem])

  const scaleSelectedBuilding = useCallback((scale: number) => {
    if (selectedMapItem?.kind !== "building") return
    const building = docBuildings.find((item) => item.instance_id === selectedMapItem.instanceId)
    if (!building || building.scale === scale || !Number.isFinite(scale)) return
    applyEdit(`缩放建筑 ${building.instance_id}`, (doc) => placeBuilding(
      removeBuilding(doc, building.instance_id),
      {
        instanceId: building.instance_id,
        assetId: building.asset_id,
        x: building.x,
        y: building.y,
        rotation: building.rotation,
        scale,
      },
      { footprints: placement.buildingFootprints },
    ) as BattlefieldDocument)
  }, [applyEdit, docBuildings, placement.buildingFootprints, selectedMapItem])

  function copyBuilding(instanceId: string, x: number, y: number) {
    if (lockedBuildingIds.has(instanceId)) return
    const source = docBuildings.find((building) => building.instance_id === instanceId)
    if (!source) return
    applyEdit(`复制建筑 ${instanceId}`, (doc) => placeBuilding(doc, {
      assetId: source.asset_id, x, y, rotation: source.rotation,
    }, { footprints: placement.buildingFootprints }) as BattlefieldDocument)
  }

  const adjustSelectedBuildings = useCallback((action: BuildingBatchAction) => {
    if (!selectedScenery?.buildingIds.length) return
    const labels = { clockwise: "顺时针旋转", counterclockwise: "逆时针旋转", grow: "放大", shrink: "缩小" }
    applyEdit(`批量${labels[action]}建筑`, (doc) =>
      applyBuildingBatchAdjustment(doc, selectedScenery.buildingIds, action, placement.buildingFootprints) as BattlefieldDocument)
  }, [applyEdit, selectedScenery, placement.buildingFootprints])

  const deleteBuilding = useCallback((instanceId: string) => {
    if (!applyEdit(`删除建筑 ${instanceId}`, (doc) => removeBuilding(doc, instanceId) as BattlefieldDocument)) return
    setSelectedMapItem((current) => current?.kind === "building" && current.instanceId === instanceId ? null : current)
    setBuildingActions((current) => current?.instanceId === instanceId ? null : current)
  }, [applyEdit])

  const deleteSelectedMapContent = useCallback(() => {
    if (selectedScenery) {
      const plants = new Set(selectedScenery.plants)
      const indices = docProps.flatMap((plant, index) => plants.has(plant) ? [index] : [])
      if (applyEdit("批量删除建筑和植物", (doc) =>
        removeSelectedScenery(doc, selectedScenery.buildingIds, indices) as BattlefieldDocument)) {
        setSelectedMapItem(null)
      }
      return
    }
    if (selectedMapItem?.kind === "building") {
      const exists = docBuildings.some((building) => building.instance_id === selectedMapItem.instanceId)
      if (exists) {
        deleteBuilding(selectedMapItem.instanceId)
      } else {
        setSelectedMapItem(null)
        setBuildingActions(null)
      }
      return
    }
    if (selectedMapItem?.kind === "cell") {
      const rect = { x: selectedMapItem.x, y: selectedMapItem.y, width: 1, height: 1 }
      if (applyEdit("删除方块", (doc) => clearRegion(doc, rect).document as BattlefieldDocument)) {
        setSelectedMapItem(null)
      }
      return
    }
    if (regionRect && clearRegionContent()) {
      setRegionRect(null)
      setPasteArmed(false)
    }
  }, [applyEdit, clearRegionContent, deleteBuilding, docBuildings, docProps, regionRect, selectedMapItem, selectedScenery, setPasteArmed, setRegionRect])

  // 素材面板选中素材：切到素材工具并清理吸管/粘贴等跨工具瞬态；地皮素材按
  // terrain_<key> 种子约定反向同步历史方块高亮（selectTerrainFromAsset）。
  function selectPlacementAsset(id: string | null) {
    selectAssetBlock(id)
    if (id === null) return
    selectTerrainFromAsset(id)
    setTool("asset")
    setSeizePicking(false)
    setPasteArmed(false)
    setPasteCell(null)
  }

  // —— 全局快捷键 / 退出守卫 ——
  function saveMap() {
    if (!editor.saving && editor.dirty) void editor.save()
  }

  function startBlockPicking() {
    setTool("pick")
    setSeizePicking(false)
    setPasteArmed(false)
    setPasteCell(null)
  }

  function cancelBlockPicking() {
    setPicking((current) => current === "brush" ? null : current)
  }

  const isTerrainShortcutHeld = useWorkspaceShortcuts({
    workspaceRef,
    onSave: saveMap,
    startPickShortcut: () => {
      startBlockPicking()
      return cancelBlockPicking
    },
    mapId,
    recentTerrainOrder,
    selectTerrainShortcut: (terrainId) => {
      selectRecentTerrain(terrainId)
      return () => {
        selectPaletteTerrain(selectedTerrain)
        setPreferAssetBlock(preferAssetBlock)
        placement.setAssetKind(placement.assetKind)
        placement.setSelectedAssetId(placement.selectedAssetId)
      }
    },
    showNew,
    showImport,
    showSaveAs,
    showGenerate,
    confirm,
    conflict: editor.conflict,
    regionRect,
    clipboard,
    doUndo,
    doRedo,
    copyRegion,
    cutRegion,
    setPasteArmed,
    setTool,
    setEditorTab,
    setBuildingRotation: placement.setBuildingRotation,
    deleteSelection: deleteSelectedMapContent,
    setShowGenerate,
    setShowHelp,
  })
  const { goToList, exitToOverview } = useExitGuards({
    dirty: editor.dirty,
    closeMap: editor.closeMap,
    onExit,
    onExitTo,
    registerExitGuard,
    setConfirm,
  })

  // —— 工作区面包屑上报（App 层「… / 战旗地图编辑器 / 当前地图」的末项）——
  // 编辑态上报文档名（另存/导入改名随 document 变化自动更新）；列表态、加载态
  // 与卸载清理都上报 null，App 侧标题不跨视图残留旧地图名。
  const mapTitle = editor.record !== null && document !== null ? documentName(document) : null
  useEffect(() => {
    onMapTitle?.(mapTitle)
    return () => onMapTitle?.(null)
  }, [mapTitle, onMapTitle])

  // —— 装配层自身的瞬态重置 / 清理 ——
  // 打开的地图变化时重置选择/放置等瞬态状态（区域/素材摆放部分在各自 hook 内重置）。
  useEffect(() => {
    setSelection(null)
    setSelectedMapItem(null)
    setSeizePicking(false)
    setPicking(null)
    setHiddenBuildingIds(new Set())
    setLockedBuildingIds(new Set())
    setBuildingFocus(null)
  }, [mapId])

  // 建筑命中后无论来自单击、双击还是键盘路径，都把右栏切到可用的详情面板。
  useEffect(() => {
    if (selectedMapItem?.kind === "building") setEditorTab("selected")
  }, [selectedMapItem])

  // 切换工具时清掉未完成的笔刷/橡皮筋；已定区域跨工具保留（Godot 语义：
  // 选区供替换/移动/填充等工具复用，Esc 或「清除选择」才丢弃）。
  useEffect(() => {
    updateStroke(null)
    setBand(null)
    cancelMoveDrag()
  }, [tool, viewMode, updateStroke, cancelMoveDrag])

  useEffect(() => setBuildingActions(null), [mapId, viewMode, canSelectBuilding, rotationActive])

  // Esc 优先退出吸管，保留当前选区以便继续替换。
  useEffect(() => {
    if (!pendingShape && !picking && !seizePicking && !selection && !pasteArmed && !regionRect && !selectedScenery && !selectedBuildingIds) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented && !isTypingTarget(event.target)) {
        if (pendingShape) {
          cancelShapePlacement()
          return
        }
        if (rotationActive) {
          clearRotation()
          return
        }
        if (picking) {
          setPicking(null)
          return
        }
        setSeizePicking(false)
        setSelection(null)
        if (selectedScenery || selectedBuildingIds) setSelectedMapItem(null)
        setPasteArmed(false)
        setRegionRect(null)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [pendingShape, cancelShapePlacement, picking, seizePicking, selection, pasteArmed, regionRect, rotationActive, selectedScenery, selectedBuildingIds, clearRotation])

  const clearRegionSelection = useCallback(() => {
    setRegionRect(null)
    setPasteArmed(false)
  }, [])

  // 列表态副标题里的地图计数（原属 MapListPanel 面板 header，面板 header 已移除）。
  const mapsCountLabel = editor.maps ? ` · 共 ${editor.maps.length} 张` : ""

  // 导入对话框抽离到两态公共层：列表态与编辑态（menubar「文件 → 导入」）共用，
  // 导入成功后 useMapEditor 内部 adopt 会自动切换到新地图的编辑态。
  const importDialog = showImport ? (
    <ImportDialog onClose={() => setShowImport(false)} onImport={editor.importJson} />
  ) : null

  if (editor.record === null) {
    return (
      <>
        <MapListStateView
          projectName={project.name}
          projectId={project.id}
          mapsCountLabel={mapsCountLabel}
          maps={editor.maps}
          mapsError={editor.mapsError}
          onRefresh={() => void editor.refreshMaps()}
          onOpen={(mapId) => void editor.openMap(mapId)}
          onNew={() => setShowNew(true)}
          onImport={() => setShowImport(true)}
          showNew={showNew}
          onCloseNew={() => setShowNew(false)}
          onCreateNewMap={editor.createNewMap}
          onImportBundle={async (bundle) => {
            try {
              await editor.importBundle(bundle)
            } finally {
              reloadAssets()
            }
          }}
          onUpdateMapName={editor.renameMap}
          onDeleteMap={editor.removeMap}
        />
        {importDialog}
      </>
    )
  }

  // record 存在时 document/inspect 同批设置；此守卫仅用于类型收窄。
  if (!document || !inspect) return null

  if (inspect.ok === false) {
    return <MapErrorStateView failure={inspect.failure} goToList={goToList} exitToOverview={exitToOverview} />
  }

  const activeTool = TOOLS.find((item) => item.value === tool)

  const gridHeight = inspect.grid.length
  const gridWidth = gridHeight > 0 ? inspect.grid[0].length : 0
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
  const brushPreviewSize = !pendingShape && !movementActive && !pasteArmed && !seizePicking ? activeBrushSize : 1
  const canvasRegion = rotatedView?.rect ?? regionRect
  const targetPreview = pendingShape ? null : rotationActive && rotationPreview && !rotationPreview.ok
    ? { rect: rotationPreview.rect, valid: false }
    : movePreview && !movePreview.buildingMove ? movePreview : pasteRect
  const pickBuildingForMove = !rotationActive && tool === "move" && !pasteArmed && !seizePicking
  const buildingMove = pickBuildingForMove ? movePreview?.buildingMove : undefined
  const movedBuildings = buildingMove
    ? visibleBuildings.filter((building) => buildingMove.ids.includes(building.instanceId)).map((building) => ({
        ...building, x: building.x + buildingMove.dx, y: building.y + buildingMove.dy,
      }))
    : undefined
  const buildingMoveFootprint = movedBuildings && movePreview ? {
    cells: new Set(movedBuildings.flatMap(canvasCells).map(([x, y]) => cellKey(x, y))),
    valid: movePreview.valid,
  } : undefined
  const canvasActivate = !pendingShape && !rotationActive && movementActive ? chooseMovementCell : activateCanvasCell
  const canvasPointerDown = pendingShape || rotationActive || movementActive ? undefined : handlePointerDownCell
  const canvasPointerEnter = pendingShape || rotationActive ? undefined
    : movementActive ? (x: number, y: number) => setMovementTarget({ x, y }) : handlePointerEnterCell
  const canvasSelectBuilding = !rotationActive && canSelectBuilding ? selectMapBuilding : undefined
  const canvasBuildingActions = canvasSelectBuilding ? openBuildingActions : undefined
  const actionBuilding = canvasBuildingActions && buildingActions && selectedMapItem?.kind === "building" &&
    selectedMapItem.instanceId === buildingActions.instanceId
    ? docBuildings.find((building) => building.instance_id === buildingActions.instanceId)
    : undefined
  const resizeHandles = {
    ...regionResize,
    interactive: !rotationActive && (tool === "select" || tool === "move") && !movementActive && !pasteArmed && !seizePicking,
  }

  return (
    // 编辑态锁定为视口高度（外层 StudioShell workspace 已是 h-dvh + overflow-hidden）：
    // 画布自适应，右栏页签内容内部滚动，操作按钮固定在右栏底部。
    <div ref={workspaceRef} className="flex min-h-0 flex-1 flex-col gap-4 px-5 pb-5 pt-6 sm:px-9 lg:pt-7">
      <Menubar>
        <MenubarMenu>
          <MenubarTrigger>文件</MenubarTrigger>
          <MenubarContent>
            <MenubarItem onClick={() => setShowImport(true)}>导入…</MenubarItem>
            <MenubarItem disabled={editor.saving} onClick={() => void editor.downloadExport()}>导出</MenubarItem>
            <MenubarSeparator />
            <MenubarItem disabled={editor.saving || !editor.dirty} onClick={saveMap} aria-keyshortcuts="Control+S Meta+S">
              保存
              <MenubarShortcut>Ctrl+S</MenubarShortcut>
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>
        <MenubarMenu>
          <MenubarTrigger>地图</MenubarTrigger>
          <MenubarContent>
            <MenubarItem onClick={() => setShowResize(true)}>调整尺寸…</MenubarItem>
            <MenubarItem onClick={() => setShowVictory(true)}>胜利条件…</MenubarItem>
            <MenubarSeparator />
            <MenubarItem disabled={!mapId} onClick={() => setShowLevel(true)}>关卡设置…</MenubarItem>
          </MenubarContent>
        </MenubarMenu>
        <MenubarMenu>
          <MenubarTrigger>调试</MenubarTrigger>
          <MenubarContent>
            <MenubarItem disabled={editor.previewing} onClick={() => void editor.openGodotPreview()}>
              在 Godot 测试
            </MenubarItem>
            <MenubarItem
              disabled={!mapId}
              onClick={() => {
                if (!mapId) return
                void revealMap(project.id, mapId).catch((error: unknown) => {
                  notify("error", "打开地图所在文件夹失败：", error instanceof Error ? error.message : String(error))
                })
              }}
            >
              打开地图所在文件夹
            </MenubarItem>
          </MenubarContent>
        </MenubarMenu>
      </Menubar>
      <div className="grid gap-6 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_auto_minmax(320px,360px)] lg:grid-rows-[minmax(0,1fr)] lg:gap-4 lg:overflow-hidden">
        <div className="flex min-w-0 flex-col gap-3 lg:min-h-0">
          {activeTool && (
            <p className="min-w-0 truncate text-xs text-muted-foreground">
              {pendingShape ? "移动鼠标预览，点击地图放置（Esc 取消）。"
                : picking === "source" || picking === "target"
                ? `点击地图吸取${picking === "source" ? "源方块" : "目标方块"}（Esc 取消）。`
                : seizePicking ? "点击网格选择目标格（Esc 取消）。" : activeTool.hint}
            </p>
          )}
          <RecentTerrainPalette
            order={recentTerrainOrder}
            selected={selectedTerrain}
            brushSize={brushSize}
            onBrushSizeChange={setBrushSize}
            onSelect={selectRecentTerrain}
            onStartDrawing={(terrainId) => {
              selectRecentTerrain(terrainId)
              setTool("terrain")
              setSeizePicking(false)
              setPasteArmed(false)
              setPasteCell(null)
            }}
          />
          <div className="flex min-h-0 w-full flex-row gap-2 lg:flex-1">
            <MapCanvasToolbar
              viewMode={viewMode}
              setViewMode={(mode) => {
                if (mode !== viewMode) setBuildingFocus(null)
                setViewMode(mode)
              }}
              quadrant={quadrant}
              setQuadrant={setQuadrant}
              showCoordinates={showCoordinates}
              onToggleCoordinates={() => setShowCoordinates((visible) => !visible)}
              showMovement={showMovement}
              movementAvailable={tool === "select"}
              onToggleMovement={toggleMovement}
              undoLabel={undoLabel}
              redoLabel={redoLabel}
              canUndo={editor.undoCount > 0}
              canRedo={editor.redoCount > 0}
              onUndo={doUndo}
              onRedo={doRedo}
            />
            <div className="min-h-0 min-w-0 flex-1">
              {viewMode === "3d" ? (
                <Map3DView
                  grid={rotatedView?.grid ?? inspect.grid}
                  blockLayout={movePreview?.previewLayout ?? canvasProjections.blockLayout}
                  torches={canvasTorches}
                  tileOverrides={canvasProjections.docTileOverrides}
                  quadrant={quadrant}
                  showCoordinates={showCoordinates}
                  onRotate={(direction) => {
                    if (direction === "reset") {
                      setQuadrant(0)
                      return
                    }
                    setQuadrant((current) =>
                      ((current + (direction === "clockwise" ? 1 : 3)) % 4) as 0 | 1 | 2 | 3,
                    )
                  }}
                  units={canvasProjections.units}
                  portraits={portraits}
                  pickPortraits={!pendingShape && tool === "select" && !seizePicking && !pasteArmed}
                  blockPicking={picking === "brush"}
                  onToggleBlockPicking={picking === "brush" ? cancelBlockPicking : startBlockPicking}
                  showHelp={showHelp}
                  onToggleHelp={() => setShowHelp((value) => !value)}
                  selection={selection}
                  targetCell={victory?.type === "seize" ? victory.cell ?? null : null}
                  onActivate={canvasActivate}
                  onSelectBuilding={canvasSelectBuilding}
                  onOpenBuildingActions={canvasBuildingActions}
                  onToggleScenery={canvasSelectBuilding ? toggleScenery : undefined}
                  selectedSceneryCells={rotationActive ? undefined : selectedPlantCells}
                  selectedBuildingIds={rotationActive ? undefined : selectedBuildingIds}
                  onCopyBuilding={!rotationActive && canSelectBuilding ? copyBuilding : undefined}
                  movementCosts={pendingShape || rotationActive ? undefined : movementPreview.movement?.costs}
                  movementPath={pendingShape || rotationActive ? undefined : movementPath}
                  strokeKeys={strokeKeys}
                  brushPreviewSize={rotationActive ? 1 : brushPreviewSize}
                  bandRect={bandRect}
                  regionRect={canvasRegion}
                  regionResize={resizeHandles}
                  pasteRect={targetPreview}
                  shapePresetPreview={pendingShape?.preview}
                  buildingBrush={pendingShape || rotationActive ? null : buildingBrush}
                  buildingMoveFootprint={buildingMoveFootprint}
                  buildingMovePreview={movePreview?.valid ? movedBuildings : undefined}
                  pickBuildingForMove={!pendingShape && pickBuildingForMove}
                  plantBrush={!pendingShape && !rotationActive && plantBrush}
                  pickScenery={!pendingShape && (tool === "erase" || tool === "height-raise" || tool === "height-lower") && !seizePicking && !pasteArmed}
                  onPointerDownCell={canvasPointerDown}
                  onPointerEnterCell={canvasPointerEnter}
                  onPointerLeaveCell={clearMoveTarget}
                  onRegionSelect={pendingShape || rotationActive ? undefined : (rect) => {
                    setSelectedMapItem(null)
                    selectRegion(rect)
                  }}
                  isTerrainShortcutHeld={isTerrainShortcutHeld}
                  onClearRegionSelection={clearRegionSelection}
                  propsList={sceneProps}
                  buildings={visibleBuildings}
                  buildingFocus={buildingFocus}
                  assetSources={sceneAssetSources}
                />
              ) : (
                <MapGridView
                  grid={rotatedView?.grid ?? inspect.grid}
                  blockLayout={canvasProjections.blockLayout}
                  units={canvasProjections.units}
                  portraits={portraits}
                  selection={selection}
                  targetCell={victory?.type === "seize" ? victory.cell ?? null : null}
                  showCoordinates={showCoordinates}
                  onActivate={canvasActivate}
                  onSelectBuilding={canvasSelectBuilding}
                  onOpenBuildingActions={canvasBuildingActions}
                  onToggleScenery={canvasSelectBuilding ? toggleScenery : undefined}
                  selectedSceneryCells={rotationActive ? undefined : selectedSceneryCells}
                  movementCosts={pendingShape || rotationActive ? undefined : movementPreview.movement?.costs}
                  movementPath={pendingShape || rotationActive ? undefined : movementPath}
                  strokeKeys={strokeKeys}
                  brushPreviewSize={rotationActive ? 1 : brushPreviewSize}
                  bandRect={bandRect}
                  regionRect={canvasRegion}
                  regionResize={resizeHandles}
                  pasteRect={targetPreview}
                  shapePresetPreview={pendingShape?.preview}
                  buildingMoveFootprint={buildingMoveFootprint}
                  moveRegionWithArrows={pickBuildingForMove && (regionRect !== null || Boolean(selectedBuildingIds?.size))}
                  pickBuildingForMove={!pendingShape && pickBuildingForMove}
                  placementFootprint={pendingShape || rotationActive ? null : placementFootprint}
                  plants={sceneProps}
                  buildings={visibleBuildings}
                  buildingFocus={buildingFocus}
                  onPointerDownCell={canvasPointerDown}
                  onPointerEnterCell={canvasPointerEnter}
                  onPointerLeaveCell={clearMoveTarget}
                  onRegionSelect={pendingShape || rotationActive ? undefined : (rect) => {
                    setSelectedMapItem(null)
                    selectRegion(rect)
                  }}
                  isTerrainShortcutHeld={isTerrainShortcutHeld}
                  onClearRegionSelection={clearRegionSelection}
                />
              )}
            </div>
          </div>
        </div>

        <MapEditorToolRail
          tool={tool}
          onToolChange={setTool}
          heightBrushSizes={heightBrushSizes}
          onHeightBrushSizeChange={(heightTool, size) => setHeightBrushSizes((current) => ({ ...current, [heightTool]: size }))}
          moveSourceMode={moveSourceMode}
          onMoveSourceModeChange={setMoveSourceMode}
          moveFillBlockLabel={blockOptions.find(({ kind, id }) => kind === presetDefaultBlock.kind && id === presetDefaultBlock.id)?.label ?? presetDefaultBlock.id}
        />

        {actionBuilding && buildingActions && (
          <BuildingActionsPopover
            building={actionBuilding}
            footprint={placement.buildingFootprints[actionBuilding.asset_id]}
            clientX={buildingActions.clientX}
            clientY={buildingActions.clientY}
            onBuildingRotationChange={rotateSelectedBuilding}
            onBuildingScaleChange={scaleSelectedBuilding}
            onDelete={deleteSelectedMapContent}
            onClose={() => setBuildingActions(null)}
          />
        )}

        <MapEditorPanels
          difficulty={editor.difficulty}
          onDifficultyChange={(key) => {
            setSelection(null)
            setSelectedMapItem(null)
            editor.setDifficulty(key)
          }}
          editorTab={editorTab}
          footerActions={
            <>
              <Button size="sm" variant="outline" onClick={() => setShowGenerate(true)}>按群系生成…</Button>
            </>
          }
          onTabChange={(tab) => {
            setEditorTab(tab)
            if (tab !== "region") {
              clearRotation()
              setPicking((mode) => (mode === "brush" ? mode : null))
            }
          }}
          applyEdit={applyEdit}
          units={units}
          portraits={portraits}
          selection={selection}
          onAddCharacter={() => {
            setEditorTab("asset")
            placement.setAssetKind("character")
            setTool("asset")
          }}
          selectedMapItem={selectedScenery ?? selectedMapItem}
          grid={inspect.grid}
          onSelectUnit={setSelection}
          placeSide={placeSide}
          onPlaceSideChange={setPlaceSide}
          placeClassId={placeClassId}
          onPlaceClassIdChange={setPlaceClassId}
          regionRect={regionRect}
          regionResize={regionResize}
          rotationTurns={rotationTurns}
          rotationError={rotationPreview && !rotationPreview.ok ? rotationPreview.error : null}
          onTurnRegion={turnRegion}
          onApplyRotation={applyRotation}
          selectedTerrain={selectedTerrain}
          markTerrainUsed={markTerrainUsed}
          clipboard={clipboard}
          pasteArmed={pasteArmed}
          presets={presets}
          blockOptions={blockOptions}
          replaceSource={replaceSource}
          replaceTarget={replaceTarget}
          replacePicking={picking === "brush" ? null : picking}
          onReplaceBlockChange={changeReplaceBlock}
          onToggleReplacePick={(slot) => setPicking((mode) => (mode === slot ? null : slot))}
          onApplyReplace={applyReplaceBlocks}
          onCopyRegion={copyRegion}
          onCutRegion={cutRegion}
          onClearRegionContent={clearRegionContent}
          onVolumeFill={applyVolumeFill}
          presetDefaultBlock={presetDefaultBlock}
          presetBaseZ={regionRect ? standLevelAt(inspect.grid, blockLayout, regionRect.x, regionRect.y) : null}
          placingShapePreset={pendingShape !== null}
          onCancelShapePlacement={cancelShapePlacement}
          onApplyShapePreset={requestShapePreset}
          onTogglePaste={() => setPasteArmed((value) => !value)}
          onClearRegionSelection={clearRegionSelection}
          onSavePreset={savePresetFromRegion}
          onApplyPreset={applyPreset}
          onRenamePreset={renamePresetById}
          onRemovePreset={removePresetById}
          onApplyOverride={applyRegionOverride}
          onClearOverride={clearRegionOverride}
          document={document}
          revision={editor.record.revision}
          assetIds={placement.assetIdOptions}
          onApplyBatch={applyBatchCommands}
          projectId={project.id}
          assets={assetLibrary ?? []}
          assetsLoading={assetsLoading || assetLibrary === null}
          assetsError={assetsError}
          onRetryAssets={reloadAssets}
          torchBrush={{
            torchLight: placement.torchLight,
            onTorchLightChange: placement.setTorchLight,
            torches: readMapTorches(document),
            onArmTorch: () => {
              setTool("asset")
              setPicking(null)
              setSeizePicking(false)
              setPasteArmed(false)
              setPasteCell(null)
            },
            onRemoveTorch: (x, y) => applyEdit("删除火把", (doc) => setMapTorch(doc, x, y, null)),
            torchArmed: tool === "asset" && placement.assetKind === "light" && !pasteArmed && !seizePicking && picking === null,
          }}
          activeKind={placement.assetKind}
          onKindChange={placement.changeAssetKind}
          selectedAssetId={placement.selectedAssetId}
          onSelectAsset={selectPlacementAsset}
          rotation={placement.buildingRotation}
          onRotationChange={placement.setBuildingRotation}
          onSelectedBuildingRotationChange={rotateSelectedBuilding}
          onSelectedBuildingScaleChange={scaleSelectedBuilding}
          onSelectedBuildingBatchAction={adjustSelectedBuildings}
          onDeleteSelected={deleteSelectedMapContent}
          docProps={docProps}
          docBuildings={docBuildings}
          hiddenBuildingIds={hiddenBuildingIds}
          lockedBuildingIds={lockedBuildingIds}
          onToggleBuildingVisibility={toggleBuildingVisibility}
          onToggleBuildingLock={toggleBuildingLock}
          onFocusBuilding={focusBuilding}
          onRemoveBuilding={deleteBuilding}
          docTileOverrides={docTileOverrides}
        />
      </div>

      {region.swapDialog && <ConfirmDialog config={region.swapDialog} onClose={region.closeSwapDialog} />}
      {confirm && <ConfirmDialog config={confirm} onClose={() => setConfirm(null)} />}
      {showGenerate && (
        <GenerateDialog
          currentWidth={gridWidth}
          currentHeight={gridHeight}
          onClose={() => setShowGenerate(false)}
          onGenerate={applyGenerate}
        />
      )}
      {showResize && (
        <ResizeDialog
          currentWidth={gridWidth}
          currentHeight={gridHeight}
          onClose={() => setShowResize(false)}
          onResize={applyResize}
        />
      )}
      {showVictory && (
        <VictoryDialog
          victory={victory}
          bosses={bosses}
          seizing={seizePicking}
          onChange={(next) => applyEdit("更新胜利条件", (doc) => setVictory(doc, next))}
          onToggleSeize={() => setSeizePicking((value) => !value)}
          onRequestSwitchFromBoss={requestSwitchFromBoss}
          onClose={() => setShowVictory(false)}
        />
      )}
      {importDialog}
      {showHelp && <HelpOverlay onClose={() => setShowHelp(false)} />}
      {showLevel && mapId && (
        <MapLevelDialog
          projectId={project.id}
          mapId={mapId}
          mapName={mapTitle ?? ""}
          onClose={() => setShowLevel(false)}
        />
      )}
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

export function MapWorkspace(props: MapWorkspaceProps) {
  return (
    <FeedbackProvider>
      <MapWorkspaceInner {...props} />
    </FeedbackProvider>
  )
}
