import { useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { ReleasePanel } from "../releases/ReleasePanel"
import { FeedbackProvider, useFeedback } from "./feedback"
import {
  ConfirmDialog,
  ConflictDialog,
  ImportDialog,
  NewMapDialog,
  SaveAsDialog,
  type ConfirmConfig,
} from "./dialogs"
import professions from "../../../../data/professions.json"
import { movementRange } from "./movementRange.mjs"
import { MapGridView } from "./MapGridView"
import { MapIsoGridView } from "./MapIsoGridView"
import { MapListPanel } from "./MapListPanel"
import { RegionPanel } from "./RegionPanel"
import { BatchPanel } from "./BatchPanel"
import { AssetBrushPanel, type AssetLibraryEntry } from "./AssetBrushPanel"
import { AssetApiError, listAssets } from "../assets/api"
import {
  applyRegionPaste,
  applyTerrainStroke,
  cellKey,
  dedupeCellKeys,
  normalizeRect,
  parseCellKey,
  rectCellKeys,
  rectWithinGrid,
  snapshotRegion,
} from "./regionOps.mjs"
import type { Rect, RegionSnapshot } from "./regionOps.mjs"
import { loadPresets, removePreset, savePresets, upsertPreset, type RegionPreset } from "./presetStore.mjs"
import { standLevelAt } from "./isoProjection.mjs"
import { TerrainPalette } from "./TerrainPalette"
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
  ensureBlockLayout,
  placeBuilding,
  placeProp,
  removeBuilding,
  removeProp,
  setBlockHeight,
  setTerrain,
  setTileOverride,
  setVictory,
  moveUnit,
  placeUnit,
  applyAiBatch,
  type BattlefieldDocument,
  type BatchCommand,
} from "./shared"
import { writeUrlState } from "./url"
import type { EditorTool, UnitSide } from "./types"
import type { Project } from "@/App"
import { useMapEditor } from "./useMapEditor"

const TOOLS: { value: EditorTool; label: string; hint: string }[] = [
  { value: "select", label: "选择 / 移动", hint: "点选单位，再点空格移动位置；从任意格按住拖动可框选区域。" },
  { value: "terrain", label: "地形绘制", hint: "在调色板选地形，点击或按住拖动连续绘制；一次拖动只记一步撤销。" },
  { value: "place", label: "放置单位", hint: "选择阵营与职业，点击网格空位放置新单位。" },
  { value: "height-raise", label: "升高高度", hint: "点击或按住拖动把格子高度层 +1（隐式地图将升级为显式 block_layout）；一次拖动只记一步撤销。" },
  { value: "height-lower", label: "降低高度", hint: "点击或按住拖动把格子高度层 -1（高度范围 0..16，到界自动截断）；一次拖动只记一步撤销。" },
  { value: "asset", label: "素材摆放", hint: "从项目素材库选择地皮/植物/建筑/角色，点击画布应用引用；建筑按所选朝向占旋转后占地。" },
]

interface MapWorkspaceProps {
  project: Project
  initialMapId: string | null
  onExit: () => void
}

// 显式 block_layout 的最小形状（供等距投影/高度命令读取）。
type BlockLayoutLike = { default_z?: number; cells?: Array<{ x: number; y: number; z: number }> }

function readBlockLayout(source: unknown): BlockLayoutLike | undefined {
  return (source as BattlefieldDocument & { block_layout?: unknown })?.block_layout as BlockLayoutLike | undefined
}

// 项目素材库条目（server library.json 的描述符）→ 面板需要的最小形状。
function toAssetEntry(raw: Record<string, unknown>): AssetLibraryEntry {
  const render = (raw.render ?? undefined) as { footprint?: { w?: unknown; h?: unknown } } | undefined
  const fw = Number(render?.footprint?.w)
  const fh = Number(render?.footprint?.h)
  return {
    id: String(raw.id ?? ""),
    kind: String(raw.kind ?? ""),
    name: String(raw.name ?? raw.id ?? ""),
    sha256: typeof raw.sha256 === "string" && raw.sha256.length > 0 ? raw.sha256 : undefined,
    bytes: typeof raw.bytes === "number" && Number.isFinite(raw.bytes) ? raw.bytes : undefined,
    footprint:
      Number.isInteger(fw) && Number.isInteger(fh) && fw >= 1 && fh >= 1 ? { w: fw, h: fh } : undefined,
  }
}

function MapWorkspaceInner({ project, initialMapId, onExit }: MapWorkspaceProps) {
  const { notify } = useFeedback()
  const editor = useMapEditor(project.id, initialMapId, (mapId) => writeUrlState({ map: mapId }))

  const [tool, setTool] = useState<EditorTool>("select")
  const [selectedTerrain, setSelectedTerrain] = useState("plain")
  const [placeSide, setPlaceSide] = useState<UnitSide>("playerUnits")
  const [placeClassId, setPlaceClassId] = useState(defaultProfessionId())
  const [selection, setSelection] = useState<{ side: UnitSide; index: number } | null>(null)
  const [showMovement, setShowMovement] = useState(false)
  const [movementTarget, setMovementTarget] = useState<{ x: number; y: number } | null>(null)
  const [seizePicking, setSeizePicking] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [showSaveAs, setShowSaveAs] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmConfig | null>(null)

  // 笔刷/区域状态：strokeKeys=拖动中的笔刷格子键；band=橡皮筋（anchor→current）；
  // regionRect=已定区域；clipboard=区域快照；pasteArmed=下一次网格点击为粘贴落点，
  // pasteCell=粘贴模式下的悬停格（只做落点预览）。
  const [strokeKeys, setStrokeKeys] = useState<string[] | null>(null)
  const [band, setBand] = useState<{ anchor: { x: number; y: number }; current: { x: number; y: number } } | null>(null)
  const [regionRect, setRegionRect] = useState<Rect | null>(null)
  const [clipboard, setClipboard] = useState<RegionSnapshot | null>(null)
  const [pasteArmed, setPasteArmed] = useState(false)
  const [pasteCell, setPasteCell] = useState<{ x: number; y: number } | null>(null)

  // 视图状态：俯视 / 等距（等距支持四象限旋转，对照 Godot 视角规则）。
  const [viewMode, setViewMode] = useState<"top" | "iso">("top")
  const [quadrant, setQuadrant] = useState<0 | 1 | 2 | 3>(0)

  // 区域预设：按地图 id 隔离存 localStorage，不进地图文档（导出形状零变化）。
  const [presets, setPresets] = useState<RegionPreset[]>([])

  // 素材摆放：项目素材库（来自 server /assets）、选中素材与建筑朝向。
  // buildingCell=建筑模式下的悬停格（旋转后占地预览）。
  const [assetLibrary, setAssetLibrary] = useState<AssetLibraryEntry[] | null>(null)
  const [assetsLoading, setAssetsLoading] = useState(false)
  const [assetsError, setAssetsError] = useState<string | null>(null)
  const [assetReloadToken, setAssetReloadToken] = useState(0)
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null)
  const [buildingRotation, setBuildingRotation] = useState<0 | 1 | 2 | 3>(0)
  const [buildingCell, setBuildingCell] = useState<{ x: number; y: number } | null>(null)

  const document = editor.document
  const inspect = editor.inspect

  const units = useMemo(() => (document ? documentUnits(document) : []), [document])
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
  function chooseMovementCell(x: number, y: number) {
    const hit = units.find((unit) => unit.x === x && unit.y === y)
    if (hit) setSelection({ side: hit.side, index: hit.index })
    setMovementTarget({ x, y })
  }
  const docOverrideCount = useMemo(() => {
    const overrides = document ? (document as { tile_overrides?: unknown }).tile_overrides : undefined
    return overrides !== null && typeof overrides === "object" ? Object.keys(overrides as object).length : 0
  }, [document])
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
  const assetPreviewRect = useMemo(() => {
    if (buildingCell === null || selectedAsset === null || selectedAsset.kind !== "building") return null
    const w = selectedAsset.footprint?.w ?? 1
    const h = selectedAsset.footprint?.h ?? 1
    return buildingRotation % 2 === 1
      ? { x: buildingCell.x, y: buildingCell.y, width: h, height: w }
      : { x: buildingCell.x, y: buildingCell.y, width: w, height: h }
  }, [buildingCell, selectedAsset, buildingRotation])

  // 打开的地图变化时重置选择/放置等瞬态状态，并载入该地图的区域预设。
  useEffect(() => {
    setSelection(null)
    setSeizePicking(false)
    setStrokeKeys(null)
    setBand(null)
    setRegionRect(null)
    setPasteArmed(false)
    setPasteCell(null)
    setSelectedAssetId(null)
    setBuildingRotation(0)
    setBuildingCell(null)
    setPresets(
      typeof window !== "undefined" && editor.record?.id
        ? loadPresets(window.localStorage, editor.record.id)
        : [],
    )
  }, [editor.record?.id])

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

  // 切换工具时清掉未完成的笔刷/区域（剪贴板保留，便于跨工具粘贴）。
  useEffect(() => {
    setStrokeKeys(null)
    setBand(null)
    setRegionRect(null)
  }, [tool])

  // 笔刷/橡皮筋在松开指针时整笔提交：一次拖动 = 一条撤销记录。
  // 地形笔刷与高度笔刷都逐格复用共享命令，任一格失败（越界/只读/未知地形）
  // 即整笔回滚（applyEdit 捕获后提示，不落盘不入撤销栈）。高度笔刷会把
  // 隐式地图先升级为显式 block_layout（ensureBlockLayout），再逐格 ±1 并
  // 截断到 0..16。
  useEffect(() => {
    if (!strokeKeys && !band) return
    function onPointerUp() {
      if (strokeKeys) {
        const keys = dedupeCellKeys(strokeKeys)
        if (tool === "height-raise" || tool === "height-lower") {
          const delta = tool === "height-raise" ? 1 : -1
          editor.applyEdit(
            `笔刷${delta > 0 ? "升高" : "降低"}高度（${keys.length} 格）`,
            (doc) => {
              let next = ensureBlockLayout(doc)
              for (const key of keys) {
                const { x, y } = parseCellKey(key)
                if (Number.isNaN(x) || Number.isNaN(y)) continue
                // ensureBlockLayout 之后布局必为显式，grid 参数不再参与取值。
                const layout = readBlockLayout(next)
                const current = standLevelAt([], layout, x, y)
                const target = Math.max(0, Math.min(16, current + delta))
                if (target !== current) next = setBlockHeight(next, x, y, target)
              }
              return next
            },
          )
        } else {
          editor.applyEdit(`笔刷绘制地形（${keys.length} 格）`, (doc) => applyTerrainStroke(doc, keys, selectedTerrain))
        }
        setStrokeKeys(null)
      }
      if (band) {
        if (band.current.x !== band.anchor.x || band.current.y !== band.anchor.y) {
          setRegionRect(normalizeRect(band.anchor, band.current))
        }
        setBand(null)
      }
    }
    function onPointerCancel() {
      setStrokeKeys(null)
      setBand(null)
    }
    window.addEventListener("pointerup", onPointerUp)
    window.addEventListener("pointercancel", onPointerCancel)
    return () => {
      window.removeEventListener("pointerup", onPointerUp)
      window.removeEventListener("pointercancel", onPointerCancel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokeKeys, band, selectedTerrain, tool, editor])

  // Esc：取消粘贴/目标格拾取/区域选择/单位选择。
  useEffect(() => {
    if (!seizePicking && !selection && !pasteArmed && !regionRect) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSeizePicking(false)
        setSelection(null)
        setPasteArmed(false)
        setRegionRect(null)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [seizePicking, selection, pasteArmed, regionRect])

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

  const terrainDisabled = inspect !== null && inspect.ok && inspect.terrainReadOnly

  const applyEdit = editor.applyEdit

  const activateCell = useCallback(
    (x: number, y: number) => {
      // 粘贴模式：本次点击为快照左上角落点；越界/碰撞由共享命令整笔拒绝。
      // 目标地图已有显式 block_layout 时地形层只读（shared setTerrain 语义），
      // 只粘贴高度与单位，避免整笔被拒绝。
      if (pasteArmed && clipboard) {
        applyEdit(
          `粘贴区域（${clipboard.width}×${clipboard.height}）`,
          (doc) =>
            applyRegionPaste(
              doc,
              clipboard,
              x,
              y,
              (doc as BattlefieldDocument & { block_layout?: unknown }).block_layout !== undefined
                ? { includeTerrain: false }
                : {},
            ),
        )
        setPasteArmed(false)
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
        if (terrainDisabled) {
          notify("info", "该地图地形由 block_layout 生成，不可在网页端修改。")
          return
        }
        applyEdit("绘制地形", (doc) => setTerrain(doc, x, y, selectedTerrain))
        return
      }
      if (tool === "place") {
        applyEdit("放置单位", (doc) => placeUnit(doc, placeSide, placeClassId, x, y))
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
    [seizePicking, pasteArmed, clipboard, victory, tool, terrainDisabled, notify, applyEdit, selectedTerrain, placeSide, placeClassId, units, selection, selectedAsset, buildingRotation, buildingFootprints],
  )

  // 网格指针流程（配合两种画布的拖动抑制 click）：
  // pointerdown 开启一笔；pointerenter 累积笔刷/推进橡皮筋/更新粘贴悬停。
  // 高度笔刷对 block_layout 地图同样可用（高度编辑正是为它服务）。
  const handlePointerDownCell = useCallback(
    (x: number, y: number) => {
      if (pasteArmed) return
      if (tool === "terrain" || tool === "height-raise" || tool === "height-lower") {
        if (tool === "terrain" && terrainDisabled) return
        setStrokeKeys([cellKey(x, y)])
        return
      }
      if (tool === "select" && !seizePicking) {
        setBand({ anchor: { x, y }, current: { x, y } })
      }
    },
    [pasteArmed, tool, terrainDisabled, seizePicking],
  )

  const handlePointerEnterCell = useCallback(
    (x: number, y: number) => {
      if (pasteArmed) {
        setPasteCell({ x, y })
        return
      }
      if (strokeKeys) {
        const key = cellKey(x, y)
        if (!strokeKeys.includes(key)) setStrokeKeys([...strokeKeys, key])
        return
      }
      if (band) {
        setBand({ ...band, current: { x, y } })
        return
      }
      if (tool === "asset" && selectedAsset !== null && selectedAsset.kind === "building") {
        setBuildingCell({ x, y })
      }
    },
    [pasteArmed, strokeKeys, band, tool, selectedAsset],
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

  if (editor.record === null) {
    return (
      <div className="grid gap-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">地图工作区</h1>
            <p className="mt-1 text-sm text-muted-foreground">{project.name} · 网页战场地图编辑</p>
          </div>
          <Button id="map-back" variant="outline" onClick={exitToOverview}>返回总览</Button>
        </div>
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
    )
  }

  // record 存在时 document/inspect 同批设置；此守卫仅用于类型收窄。
  if (!document || !inspect) return null

  if (inspect.ok === false) {
    return (
      <div className="grid gap-6">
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

  // 网格中实际出现的地形 id（去重，用于右侧图例）。
  const terrainInGrid: string[] = []
  {
    const seen = new Set<string>()
    for (const row of inspect.grid) {
      for (const id of row) {
        if (terrainMeta(id)) seen.add(id)
      }
    }
    terrainInGrid.push(...seen)
  }

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Button id="map-back" variant="ghost" size="sm" onClick={goToList} className="px-2">← 地图列表</Button>
            <Button variant="ghost" size="sm" onClick={exitToOverview} className="px-2">← 总览</Button>
            {editor.dirty && (
              <span className="rounded-full border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-600">
                未保存
              </span>
            )}
          </div>
          <h1 className="mt-1 truncate text-2xl font-semibold tracking-tight">{documentName(document)}</h1>
          <p className="mt-1 text-sm text-muted-foreground">修订 {editor.record.revision}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={editor.undoCount === 0} onClick={() => editor.undo()}>
            撤销{editor.undoCount > 0 ? `（${editor.undoCount}）` : ""}
          </Button>
          <Button disabled={editor.saving || !editor.dirty} onClick={() => void editor.save()}>
            {editor.saving ? "保存中…" : "保存"}
          </Button>
          <Button variant="outline" disabled={editor.saving} onClick={() => void editor.downloadExport()}>
            导出文件
          </Button>
        </div>
      </div>

      {terrainDisabled && (
        <div className="rounded-md border bg-muted/40 p-3 text-sm" role="note">
          该地图地形由 <code className="font-mono text-xs">block_layout</code> 生成，地形绘制已禁用，仍可移动或放置单位。
        </div>
      )}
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
      {shape !== "rows" && (
        <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground" role="note">
          {shape === "map-string" && "该地图以「map 空格分隔字符串」描述地形：按原形状编辑，保存时将写回同一格式。"}
          {shape === "map-array" && "该地图以「map 二维数组」描述地形：按原形状编辑，保存时将写回同一格式。"}
          {shape === "unknown" && "未识别到 rows 或 map 地形字段，仅可编辑单位与胜利条件。"}
        </div>
      )}
      {dualField && (
        <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground" role="note">
          文档同时包含 rows 与 map 字段：以 rows 为准编辑，map 字段保持原样输出。
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 content-start gap-4">
          <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="编辑工具">
            {TOOLS.map((item) => {
              const selected = item.value === tool
              return (
                <button
                  key={item.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setTool(item.value)}
                  className={`rounded-md border px-3 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                    selected ? "border-primary bg-accent font-medium" : "border-border hover:bg-muted"
                  }`}
                >
                  {item.label}
                </button>
              )
            })}
          </div>
          {activeTool && (
            <p className="text-xs text-muted-foreground">
              {seizePicking ? "点击网格选择目标格（Esc 取消）。" : activeTool.hint}
            </p>
          )}
          {tool === "terrain" && (
            <TerrainPalette
              selected={selectedTerrain}
              onSelect={setSelectedTerrain}
              disabled={terrainDisabled}
            />
          )}
          <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="视图模式">
            {([
              { value: "top", label: "俯视图" },
              { value: "iso", label: "等距视图" },
            ] as const).map((item) => {
              const selected = viewMode === item.value
              return (
                <button
                  key={item.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setViewMode(item.value)}
                  className={`rounded-md border px-3 py-1 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                    selected ? "border-primary bg-accent font-medium" : "border-border hover:bg-muted"
                  }`}
                >
                  {item.label}
                </button>
              )
            })}
            {viewMode === "iso" && (
              <Button
                variant="outline"
                size="xs"
                onClick={() => setQuadrant(((quadrant + 1) % 4) as 0 | 1 | 2 | 3)}
              >
                旋转 90°（当前 {quadrant * 90}°）
              </Button>
            )}
          </div>
          {tool === "select" && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="xs" aria-pressed={showMovement} onClick={() => {
                setShowMovement(!showMovement)
                setMovementTarget(null)
              }}>
                移动预览
              </Button>
              {movementActive && (
                <p className="text-xs text-muted-foreground">
                  点选单位，指向或点击目标格。蓝色为可达范围，深蓝为路径。使用内置职业和草稿占位，建筑按整块占地计算。
                </p>
              )}
            </div>
          )}
          {viewMode === "iso" ? (
            <MapIsoGridView
              grid={inspect.grid}
              blockLayout={blockLayout}
              quadrant={quadrant}
              units={units}
              selection={selection}
              targetCell={victory?.type === "seize" ? victory.cell ?? null : null}
              onActivate={movementActive ? chooseMovementCell : activateCell}
              movementCosts={movement?.costs}
              movementPath={movementPath}
              strokeKeys={strokeKeys}
              bandRect={bandRect}
              regionRect={regionRect}
              pasteRect={pasteRect}
              previewRect={assetPreviewRect}
              onPointerDownCell={movementActive ? undefined : handlePointerDownCell}
              onPointerEnterCell={movementActive ? (x, y) => setMovementTarget({ x, y }) : handlePointerEnterCell}
            />
          ) : (
            <MapGridView
              grid={inspect.grid}
              units={units}
              selection={selection}
              targetCell={victory?.type === "seize" ? victory.cell ?? null : null}
              onActivate={movementActive ? chooseMovementCell : activateCell}
              movementCosts={movement?.costs}
              movementPath={movementPath}
              strokeKeys={strokeKeys}
              bandRect={bandRect}
              regionRect={regionRect}
              pasteRect={pasteRect}
              previewRect={assetPreviewRect}
              onPointerDownCell={movementActive ? undefined : handlePointerDownCell}
              onPointerEnterCell={movementActive ? (x, y) => setMovementTarget({ x, y }) : handlePointerEnterCell}
            />
          )}
        </div>

        <div className="grid content-start gap-4">
          <UnitsPanel
            tool={tool}
            units={units}
            selection={selection}
            placeSide={placeSide}
            onPlaceSideChange={setPlaceSide}
            placeClassId={placeClassId}
            onPlaceClassIdChange={setPlaceClassId}
            onSelectUnit={setSelection}
          />
          <RegionPanel
            rect={regionRect}
            terrainDisabled={terrainDisabled}
            terrainLabel={terrainMeta(selectedTerrain)?.label ?? selectedTerrain}
            clipboard={clipboard}
            pasteArmed={pasteArmed}
            presets={presets}
            onFill={() => {
              if (!regionRect) return
              const keys = rectCellKeys(regionRect)
              applyEdit(`区域填充（${keys.length} 格）`, (doc) => applyTerrainStroke(doc, keys, selectedTerrain))
            }}
            onCopy={() => {
              if (!regionRect) return
              const snapshot = snapshotRegion({
                grid: inspect.grid,
                units,
                rect: regionRect,
                standLevels: (x, y) => standLevelAt(inspect.grid, blockLayout, x, y),
              })
              setClipboard(snapshot)
              notify("success", `已复制 ${snapshot.width}×${snapshot.height} 区域，含 ${snapshot.units.length} 个单位。`)
            }}
            onTogglePaste={() => setPasteArmed((value) => !value)}
            onClear={() => {
              setRegionRect(null)
              setPasteArmed(false)
            }}
            onSavePreset={savePresetFromRegion}
            onApplyPreset={applyPreset}
            onRemovePreset={removePresetById}
            onApplyOverride={applyRegionOverride}
            onClearOverride={clearRegionOverride}
          />
          <BatchPanel
            document={document as never}
            revision={editor.record.revision}
            selection={regionRect}
            assetIds={assetIdOptions}
            onApply={applyBatchCommands}
          />
          <AssetBrushPanel
            projectId={project.id}
            assets={assetLibrary ?? []}
            loading={assetsLoading || assetLibrary === null}
            error={assetsError}
            onRetry={() => setAssetReloadToken((token) => token + 1)}
            selectedId={selectedAssetId}
            onSelect={setSelectedAssetId}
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
          {victory && (
            <VictoryPanel
              victory={victory}
              bosses={bosses}
              seizing={seizePicking}
              onToggleSeize={() => setSeizePicking((value) => !value)}
              onChange={(next) => applyEdit("更新胜利条件", (doc) => setVictory(doc, next))}
              onRequestSwitchFromBoss={requestSwitchFromBoss}
            />
          )}
          <section aria-labelledby="terrain-legend-heading" className="rounded-xl border bg-card">
            <h2 id="terrain-legend-heading" className="border-b p-3 text-sm font-semibold">地形图例</h2>
            <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5 p-3 text-xs text-muted-foreground">
              {terrainInGrid.map((id) => {
                const meta = terrainMeta(id)
                if (!meta) return null
                return (
                  <li key={id} className="flex items-center gap-2">
                    <span
                      className="inline-block size-3 rounded-sm border"
                      style={{ backgroundColor: meta.color }}
                      aria-hidden
                    />
                    <span>{meta.label}</span>
                    {!meta.standable && <span aria-hidden>✕</span>}
                  </li>
                )
              })}
            </ul>
            <p className="border-t p-3 text-xs text-muted-foreground">✕ = 单位不可驻留。</p>
          </section>
        </div>
      </div>

      <ReleasePanel
        key={`${project.id}/${editor.record.id}`}
        projectId={project.id}
        mapId={editor.record.id}
        revision={editor.record.revision}
        dirty={editor.dirty}
      />

      {confirm && <ConfirmDialog config={confirm} onClose={() => setConfirm(null)} />}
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
