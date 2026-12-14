// useRegionEditing.ts — 区域与笔刷编辑：
// · 笔刷/区域状态：strokeKeys=拖动中的笔刷格子键；band=橡皮筋（anchor→current）；
//   regionRect=已定区域；clipboard=区域快照；pasteArmed=下一次网格点击为粘贴
//   落点，pasteCell=粘贴模式下的悬停格（只做落点预览）。
// · 笔刷在松开指针时整笔提交（一次拖动 = 一条撤销记录）：地形笔刷与高度笔
//   刷逐格复用共享命令，任一格失败即整笔回滚（applyEdit 捕获后提示，不落盘
//   不入撤销栈）；高度笔刷先把隐式地图升级为显式 block_layout
//   （applyHeightStroke），命中景物时整片占地同步 ±1。
// · 区域预设与贴图覆盖：预设按地图 id 隔离存 localStorage，不进地图文档
//   （内置地图导出形状零变化）；应用预设复用粘贴链路（点击落点 + 整笔撤销）。
//   贴图覆盖走 setTileOverride，与地形类型/通行完全独立。
// · 区域编辑五件套：复制（五层快照：地形/高度/覆盖/植物/单位）/ 剪切 / 清空
//   （paintOps clearRegion，建筑不动）/ 体积填充 / 条件替换之外的区域级命令。
//   粘贴丢弃单位计数在 useCellActivation 的粘贴分支提示。
// · 区域移动工具：拖动选区或用方向键整块平移；区域随内容平移；
//   不可驻留落点的单位丢弃并提示；越界整笔拒绝（applyEdit 捕获）。
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"
import { clearRegion, fillRegion } from "./paintOps.mjs"
import { SHAPE_PRESETS, applyShapePreset, type ShapePresetParams, type ShapePresetPlacement } from "./shapePresets.mjs"
import { loadPresets, removePreset, savePresets, upsertPreset, type RegionPreset } from "./presetStore.mjs"
import {
  applyBuildingsMove,
  applyHeightStroke,
  applyMoveHeight,
  applyRegionMove,
  applyRegionRotation,
  applyTerrainStroke,
  brushCellKeys,
  normalizeRect,
  parseCellKey,
  planBuildingSwap,
  rectCellKeys,
  rectContains,
  rectWithinGrid,
  rotatedRegionRect,
  snapshotRegion,
} from "./regionOps.mjs"
import type { Rect, RegionMoveSourceFill, RegionSnapshot } from "./regionOps.mjs"
import { standLevelAt } from "./isoProjection.mjs"
import { eraseScenery, setTileOverride, toSharedFailure, tryInspectEditor } from "./shared"
import type { ConfirmConfig } from "./dialogs"
import type { NotifyFn } from "./feedback"
import type { BattlefieldDocument } from "./shared"
import type { ApplyEdit } from "./useMapEditor"
import { isTypingTarget, readBlockLayout, type BlockLayoutLike } from "./workspaceTools"
import { clampRegionZ, resizeRegionHeight, type RegionHeights, type RegionResize } from "./regionResize"
import type { CanvasBuildingFootprint, EditorTool, UnitView } from "./types"

type RegionRotationPreview =
  | { ok: true; rect: Rect; document: BattlefieldDocument; grid: string[][] }
  | { ok: false; rect: Rect; error: string }

interface MoveTarget {
  dz: number
  rect: Rect
  buildingMove?: { ids: readonly string[]; dx: number; dy: number }
}

export interface RegionEditingOptions {
  workspaceRef: RefObject<HTMLElement | null>
  /** 当前工具：笔刷开笔判定 + 区域移动工具的方向键监听 + 提交分支选择。 */
  tool: EditorTool
  /** 目标格拾取（胜利条件）期间冻结笔刷/框选。 */
  seizePicking: boolean
  /** 打开的地图 id（预设隔离域）；变化时重置区域瞬态并重载该地图预设。 */
  mapId: string | undefined
  document: BattlefieldDocument | null
  inspectGrid: string[][]
  units: UnitView[]
  blockLayout: BlockLayoutLike | undefined
  selectedTerrain: string
  brushSize: number
  markTerrainUsed: (terrainId: string) => void
  buildingFootprints: Record<string, { w: number; h: number }>
  selectedBuildingIds: ReadonlySet<string> | undefined
  lockedBuildingIds: ReadonlySet<string>
  lockedBuildingError: (next: BattlefieldDocument) => string | undefined
  plantFootprints: Record<string, { w: number; h: number }>
  moveSourceFill: RegionMoveSourceFill
  applyEdit: ApplyEdit
  notify: NotifyFn
}

export function useRegionEditing({
  workspaceRef,
  tool,
  seizePicking,
  mapId,
  document,
  inspectGrid,
  units,
  blockLayout,
  selectedTerrain,
  brushSize,
  markTerrainUsed,
  buildingFootprints,
  selectedBuildingIds,
  lockedBuildingIds,
  lockedBuildingError,
  plantFootprints,
  moveSourceFill,
  applyEdit,
  notify,
}: RegionEditingOptions) {
  const [strokeKeys, setStrokeKeys] = useState<string[] | null>(null)
  const activeStroke = useRef<string[] | null>(null)
  const strokeTerrain = useRef(selectedTerrain)
  const strokeSize = useRef(1)
  const updateStroke = useCallback((keys: string[] | null) => {
    activeStroke.current = keys
    setStrokeKeys(keys)
  }, [])
  const [band, setBand] = useState<{ anchor: { x: number; y: number }; current: { x: number; y: number } } | null>(null)
  const [regionRect, setRegionRect] = useState<Rect | null>(null)
  const [regionHeights, setRegionHeights] = useState<RegionHeights>({ low: 0, high: 0 })
  const [regionSelectionId, setRegionSelectionId] = useState(0)
  const [clipboard, setClipboard] = useState<RegionSnapshot | null>(null)
  const [pasteArmed, setPasteArmed] = useState(false)
  const [pasteCell, setPasteCell] = useState<{ x: number; y: number } | null>(null)
  const [rotationTurns, setRotationTurns] = useState(0)
  const moveDrag = useRef<{ x: number; y: number; source: Rect; buildingIds?: readonly string[]; target: MoveTarget | null } | null>(null)
  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null)
  const clearMoveTarget = useCallback(() => {
    if (!moveDrag.current?.target) return
    moveDrag.current.target = null
    setMoveTarget(null)
  }, [])
  const cancelMoveDrag = useCallback(() => {
    moveDrag.current = null
    setMoveTarget(null)
  }, [])

  const selectRegion = useCallback((rect: Rect) => {
    setRegionRect(rect)
    setRegionSelectionId((id) => id + 1)
    const z = clampRegionZ(standLevelAt(inspectGrid, blockLayout, rect.x, rect.y))
    setRegionHeights({ low: z, high: z })
  }, [inspectGrid, blockLayout])

  const resizeRegion = useCallback((rect: Rect, heights?: RegionHeights) => {
    setRegionRect(rect)
    if (heights) setRegionHeights(heights)
  }, [])

  const regionResize: RegionResize = {
    selectionId: regionSelectionId,
    ...regionHeights,
    onResize: resizeRegion,
  }

  const clearRotation = useCallback(() => setRotationTurns(0), [])
  useEffect(clearRotation, [clearRotation, document, regionRect, tool, pasteArmed, seizePicking])

  const rotationPreview = useMemo<RegionRotationPreview | null>(() => {
    if (!document || !regionRect || rotationTurns === 0 || pasteArmed || seizePicking) return null
    try {
      const result = applyRegionRotation(document, regionRect, rotationTurns, buildingFootprints)
      const error = lockedBuildingError(result.document)
      if (error) return { ok: false, rect: result.rect, error }
      const inspected = tryInspectEditor(result.document)
      return inspected.ok
        ? { ok: true, rect: result.rect, document: result.document, grid: inspected.grid }
        : { ok: false, rect: result.rect, error: inspected.failure.message }
    } catch (error) {
      return { ok: false, rect: rotatedRegionRect(regionRect, rotationTurns), error: toSharedFailure(error).message }
    }
  }, [document, regionRect, rotationTurns, buildingFootprints, lockedBuildingError, pasteArmed, seizePicking])

  function turnRegion(direction: -1 | 1) {
    if (!regionRect || pasteArmed || seizePicking) return
    setRotationTurns((turns) => (turns + direction + 4) % 4)
  }

  function applyRotation() {
    if (!rotationPreview?.ok) return
    if (applyEdit(`旋转区域（${rotationTurns * 90}°）`, () => rotationPreview.document)) {
      clearRotation()
      setRegionRect(rotationPreview.rect)
    }
  }

  const moveRegion = useCallback((dx: number, dy: number, dz = 0) => {
    if (!regionRect || (!dx && !dy && !dz)) return
    let dropped = 0
    let selectionOnly = false
    const applied = applyEdit(`移动区域（${dx},${dy}）`, (doc) => {
      const result = applyRegionMove(doc, regionRect, dx, dy, buildingFootprints, moveSourceFill)
      dropped = result.droppedUnits
      selectionOnly = result.moved && result.document === doc
      return applyMoveHeight(result.document, { ...regionRect, x: regionRect.x + dx, y: regionRect.y + dy }, undefined, dz, { buildingFootprints, plantFootprints })
    })
    if (applied || selectionOnly) {
      setRegionRect({ ...regionRect, x: regionRect.x + dx, y: regionRect.y + dy })
      if (dropped > 0) notify("warning", `区域移动已丢弃 ${dropped} 个单位（落点不可驻留）。`)
    }
  }, [regionRect, applyEdit, notify, buildingFootprints, plantFootprints, moveSourceFill])

  const [swapRequest, setSwapRequest] = useState<{
    document: BattlefieldDocument; ids: readonly string[]; dx: number; dy: number
  } | null>(null)
  const swapDialog = useMemo<ConfirmConfig | null>(() => {
    if (!swapRequest) return null
    const { ids, dx, dy } = swapRequest
    const base = { title: "移动建筑 · 解决方案", confirmLabel: "互换位置" }
    try {
      if (!document || document !== swapRequest.document) throw new Error("地图已变更，请重新移动建筑。")
      const plan = planBuildingSwap(document, ids, dx, dy, buildingFootprints)
      const error = lockedBuildingError(plan.document)
      if (error) throw new Error(error)
      return {
        ...base,
        description: `将建筑「${ids[0]}」与「${plan.otherId}」互换位置，保留各自的朝向和缩放。地形高度不变。`,
        onConfirm: () => {
          if (applyEdit("互换建筑位置", (doc) => planBuildingSwap(doc, ids, dx, dy, buildingFootprints).document)) {
            notify("success", "已互换两座建筑的位置。")
          }
        },
      }
    } catch (error) {
      return { ...base, description: toSharedFailure(error).message, confirmDisabled: true, onConfirm: () => {} }
    }
  }, [swapRequest, document, buildingFootprints, lockedBuildingError, applyEdit, notify])

  const moveBuildings = useCallback((ids: readonly string[], dx: number, dy: number, dz = 0) => {
    if (!dx && !dy && !dz) return
    const label = ids.length === 1 ? `移动建筑 ${ids[0]}` : `移动 ${ids.length} 座建筑`
    applyEdit(label, (doc) => {
      const moved = applyBuildingsMove(doc, ids, dx, dy, buildingFootprints)
      return applyMoveHeight(moved, undefined, ids, dz, { buildingFootprints, plantFootprints })
    }, document ? {
      label: "解决方案",
      onClick: () => setSwapRequest({ document, ids, dx, dy }),
    } : undefined)
  }, [applyEdit, buildingFootprints, plantFootprints, document])

  useEffect(cancelMoveDrag, [cancelMoveDrag, mapId, tool, regionRect, pasteArmed, seizePicking, selectedBuildingIds])

  // 区域预设：按地图 id 隔离存 localStorage，不进地图文档（导出形状零变化）。
  const [presets, setPresets] = useState<RegionPreset[]>([])

  // 打开的地图变化时重置区域瞬态，并载入该地图的区域预设。
  useEffect(() => {
    updateStroke(null)
    setBand(null)
    setRegionRect(null)
    setRegionHeights({ low: 0, high: 0 })
    setPasteArmed(false)
    setPasteCell(null)
    setPresets(
      typeof window !== "undefined" && mapId
        ? loadPresets(window.localStorage, mapId)
        : [],
    )
  }, [mapId, updateStroke])

  // 笔刷/橡皮筋在松开指针时整笔提交：一次拖动 = 一条撤销记录。
  // 地形笔刷与高度笔刷都逐格复用共享命令，任一格失败（越界/未知地形）
  // 即整笔回滚（applyEdit 捕获后提示，不落盘不入撤销栈）。
  useEffect(() => {
    function onPointerUp(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0) return
      if (moveDrag.current) {
        const { target, source } = moveDrag.current
        cancelMoveDrag()
        if (tool === "move" && target && !pasteArmed && !seizePicking) {
          if (target.buildingMove) {
            const { ids, dx, dy } = target.buildingMove
            moveBuildings(ids, dx, dy, target.dz)
          } else {
            moveRegion(target.rect.x - source.x, target.rect.y - source.y, target.dz)
          }
        }
        return
      }
      const keys = activeStroke.current
      if (keys) {
        updateStroke(null)
        if (tool === "erase") {
          applyEdit("擦除建筑和植物", (doc) => eraseScenery(doc, keys, buildingFootprints, lockedBuildingIds))
        } else if (tool === "height-raise" || tool === "height-lower") {
          const delta = tool === "height-raise" ? 1 : -1
          applyEdit(
            `笔刷${delta > 0 ? "升高" : "降低"}高度`,
            (doc) => applyHeightStroke(doc, keys, delta, { buildingFootprints, plantFootprints }),
          )
        } else {
          const terrainId = strokeTerrain.current
          if (applyEdit(`笔刷绘制地形（${keys.length} 格）`, (doc) => applyTerrainStroke(doc, keys, terrainId))) {
            markTerrainUsed(terrainId)
          }
        }
      }
      if (band) {
        if (band.current.x !== band.anchor.x || band.current.y !== band.anchor.y) {
          selectRegion(normalizeRect(band.anchor, band.current))
        }
        setBand(null)
      }
    }
    function onPointerCancel(event: PointerEvent) {
      if (!event.isPrimary) return
      cancelMoveDrag()
      updateStroke(null)
      setBand(null)
    }
    window.addEventListener("pointerup", onPointerUp)
    window.addEventListener("pointercancel", onPointerCancel)
    return () => {
      window.removeEventListener("pointerup", onPointerUp)
      window.removeEventListener("pointercancel", onPointerCancel)
    }
  }, [band, tool, applyEdit, markTerrainUsed, updateStroke, buildingFootprints, lockedBuildingIds, plantFootprints, moveBuildings, moveRegion, cancelMoveDrag, pasteArmed, seizePicking, selectRegion])

  // 网格指针流程（配合两种画布的拖动抑制 click）：
  // pointerdown 开启一笔；pointerenter 累积笔刷/推进橡皮筋/更新粘贴悬停。
  // 高度笔刷对 block_layout 地图同样可用（高度编辑正是为它服务）。
  const addStrokeCells = useCallback((x: number, y: number, keys: string[]) => {
    const next = new Set([...keys, ...brushCellKeys(inspectGrid, x, y, strokeSize.current)])
    if (next.size !== keys.length) updateStroke([...next])
  }, [inspectGrid, updateStroke])

  const handlePointerDownCell = useCallback(
    (x: number, y: number, building?: CanvasBuildingFootprint) => {
      if (pasteArmed || seizePicking) return
      if (tool === "move") {
        const id = building?.instanceId
        const groupIds = id !== undefined && selectedBuildingIds?.has(id) ? selectedBuildingIds : undefined
        if (!groupIds && regionRect && rectContains(regionRect, x, y)) {
          moveDrag.current = { x, y, source: regionRect, target: null }
        } else if (building && id) {
          moveDrag.current = {
            x, y, buildingIds: groupIds ? [...groupIds] : [id], target: null,
            source: { x: building.x, y: building.y, width: building.w, height: building.h },
          }
        }
        return
      }
      if (tool === "terrain" || tool === "height-raise" || tool === "height-lower" || tool === "erase") {
        strokeTerrain.current = selectedTerrain
        strokeSize.current = brushSize
        addStrokeCells(x, y, [])
        return
      }
      if (tool === "select") {
        setBand({ anchor: { x, y }, current: { x, y } })
      }
    },
    [pasteArmed, tool, seizePicking, regionRect, selectedBuildingIds, selectedTerrain, brushSize, addStrokeCells],
  )

  const handlePointerEnterCell = useCallback(
    (x: number, y: number, dragging: boolean, dz = 0) => {
      if (pasteArmed) {
        setPasteCell({ x, y })
        return
      }
      const drag = moveDrag.current
      if (dragging && drag) {
        const { source, buildingIds } = drag
        const dx = x - drag.x
        const dy = y - drag.y
        const target = {
          dz,
          rect: { ...source, x: source.x + dx, y: source.y + dy },
          buildingMove: buildingIds ? { ids: buildingIds, dx, dy } : undefined,
        }
        drag.target = target
        setMoveTarget(target)
        return
      }
      const keys = activeStroke.current
      if (dragging && keys) {
        addStrokeCells(x, y, keys)
        return
      }
      if (dragging && band) {
        setBand({ ...band, current: { x, y } })
        return
      }
    },
    [pasteArmed, band, addStrokeCells],
  )

  const savePresetFromRegion = useCallback(
    (name: string) => {
      const trimmed = name.trim()
      if (!regionRect || !mapId || !trimmed) return
      const snapshot = snapshotRegion({
        grid: inspectGrid,
        units,
        rect: regionRect,
        standLevels: (x, y) => standLevelAt(inspectGrid, blockLayout, x, y),
        document: document as BattlefieldDocument,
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
    [regionRect, mapId, document, inspectGrid, units, blockLayout, presets, notify],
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
      if (!mapId) return
      const next = removePreset(presets, id)
      if (typeof window !== "undefined") savePresets(window.localStorage, mapId, next)
      setPresets(next)
    },
    [presets, mapId],
  )

  const renamePresetById = useCallback(
    (id: string, name: string) => {
      const trimmed = name.trim()
      if (!mapId || !trimmed) return
      const target = presets.find((preset) => preset.id === id)
      if (!target || target.name === trimmed) return
      const next = upsertPreset(presets, { ...target, name: trimmed })
      if (typeof window !== "undefined") savePresets(window.localStorage, mapId, next)
      setPresets(next)
    },
    [presets, mapId],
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

  // —— 区域编辑五件套：复制（五层快照）/ 剪切 / 清空 / 体积填充 ——
  // 复制与剪切共用五层快照（地形/高度/覆盖/植物/单位）；粘贴丢弃单位计数在
  // useCellActivation 的粘贴分支提示。清空走 paintOps clearRegion（建筑不动）。
  const snapshotCurrentRegion = useCallback(() => {
    if (!regionRect) return null
    return snapshotRegion({
      grid: inspectGrid,
      units,
      rect: regionRect,
      standLevels: (x, y) => standLevelAt(inspectGrid, blockLayout, x, y),
      document: document as BattlefieldDocument,
    })
  }, [regionRect, inspectGrid, units, blockLayout, document])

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
    if (!regionRect) return false
    const applied = applyEdit(
      `清空区域（${rectCellKeys(regionRect).length} 格）`,
      (doc) => clearRegion(doc as BattlefieldDocument, regionRect as Rect).document as BattlefieldDocument,
    )
    if (applied) {
      notify("success", "已清空区域：地形回平原、高度回默认、清除贴图覆盖并移除单位与植物。")
    }
    return applied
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

  // 方块预设（参数化高度场）：区域左上角为锚点，宽高独立于区域大小；
  // 高度与方块一次提交，越界格由内核裁剪。
  const applyShapePresetAt = useCallback(
    (anchor: Pick<Rect, "x" | "y">, presetId: string, params: ShapePresetParams, placement: ShapePresetPlacement) => {
      const preset = SHAPE_PRESETS.find((item) => item.id === presetId)
      const label = preset ? preset.label : presetId
      const heightLabel = preset?.water ? "水面下沉" : "最大抬升"
      const outcome = { count: 0, clipped: 0 }
      const applied = applyEdit(
        `应用方块预设 ${label}（${params.width}×${params.height}，${heightLabel} ${params.maxZ} 层）`,
        (doc) => {
          const result = applyShapePreset(doc as BattlefieldDocument, anchor, presetId, params, placement)
          outcome.count = result.count
          outcome.clipped = result.clipped
          return result.document as BattlefieldDocument
        },
      )
      if (applied) {
        notify(
          "success",
          `已生成「${label}」：写入 ${outcome.count} 格高度和方块` +
            (outcome.clipped > 0 ? `（${outcome.clipped} 格越出地图已裁剪）` : "") +
            "。",
        )
      }
    },
    [applyEdit, notify],
  )

  // Shift+上下调整选区高度；M 工具的方向键移动选中的建筑或区域。
  useEffect(() => {
    if ((tool !== "select" && tool !== "move") || (!regionRect && !(tool === "move" && selectedBuildingIds?.size)) ||
        pasteArmed || seizePicking || rotationTurns !== 0) return
    const deltas: Record<string, [number, number]> = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
          isTypingTarget(event.target) || moveDrag.current) return
      const workspace = workspaceRef.current
      if (!workspace || !(event.target instanceof Node)) return
      const body = workspace.ownerDocument.body
      if (!workspace.contains(event.target) && event.target !== body) return
      if (body.querySelector('[role="dialog"]')) return
      const delta = deltas[event.key]
      if (!delta) return
      if (event.shiftKey) {
        if (!regionRect || !delta[1]) return
        event.preventDefault()
        setRegionHeights((heights) => resizeRegionHeight(heights, -delta[1]))
        return
      }
      if (tool !== "move") return
      event.preventDefault()
      if (selectedBuildingIds?.size) moveBuildings([...selectedBuildingIds], ...delta)
      else moveRegion(...delta)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [workspaceRef, tool, regionRect, selectedBuildingIds, pasteArmed, seizePicking, rotationTurns, moveBuildings, moveRegion])

  const movePreview = useMemo(() => {
    if (!moveTarget) return null
    const { rect, buildingMove } = moveTarget
    let valid = rectWithinGrid(rect, inspectGrid[0]?.length ?? 0, inspectGrid.length)
    let previewLayout
    if (valid && document && (buildingMove || moveTarget.dz)) {
      try {
        const moved = buildingMove
          ? applyBuildingsMove(document, buildingMove.ids, buildingMove.dx, buildingMove.dy, buildingFootprints)
          : applyRegionMove(document, regionRect!, rect.x - regionRect!.x, rect.y - regionRect!.y, buildingFootprints, moveSourceFill).document
        if (moveTarget.dz) {
          previewLayout = readBlockLayout(applyMoveHeight(moved, rect, buildingMove?.ids, moveTarget.dz, { buildingFootprints, plantFootprints }))
        }
      } catch {
        valid = false
      }
    }
    return { ...moveTarget, valid, previewLayout }
  }, [moveTarget, inspectGrid, document, buildingFootprints, plantFootprints, regionRect, moveSourceFill])

  return {
    // 笔刷/区域状态与 setter（装配层画布 props / 跨工具清理用）。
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
    setClipboard,
    pasteArmed,
    setPasteArmed,
    pasteCell,
    setPasteCell,
    // 网格指针流程。
    handlePointerDownCell,
    handlePointerEnterCell,
    movePreview,
    swapDialog,
    closeSwapDialog: () => setSwapRequest(null),
    clearMoveTarget,
    cancelMoveDrag,
    // 区域预设。
    presets,
    savePresetFromRegion,
    applyPreset,
    removePresetById,
    renamePresetById,
    // 区域命令。
    copyRegion,
    cutRegion,
    clearRegionContent,
    applyVolumeFill,
    applyShapePresetAt,
    applyRegionOverride,
    clearRegionOverride,
  }
}
