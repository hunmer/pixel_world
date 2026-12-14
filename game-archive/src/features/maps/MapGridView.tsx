import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react"
import { cn } from "@/lib/utils"
import { isBlockCellEmpty, type BlockLayoutLike } from "../../../shared/battlefield.mjs"
import { sideLabel, unitLabel } from "./documentView"
import { brushRect, rectContains } from "./regionOps.mjs"
import type { Rect } from "./regionOps.mjs"
import { RegionCornerHandles } from "./RegionCornerHandles"
import { projectShapePreset, type ShapePresetPreview } from "./shapePresets.mjs"
import type { RegionResize } from "./regionResize"
import { terrainMeta } from "./terrain"
import { terrainTileStyle } from "./terrainThumbnail"
import type { BuildingFocusRequest, BuildingMoveFootprint, CanvasBuildingFootprint, CanvasPlant, OpenBuildingActions, SceneryTarget, UnitSide, UnitView } from "./types"
import { UnitPortrait, type UnitPortraits } from "./unitPortraits"
import { buildingAtCell, canvasCells, buildingContainsCell } from "./workspaceTools"

interface MapGridViewProps {
  grid: string[][]
  blockLayout?: BlockLayoutLike
  units: UnitView[]
  portraits: UnitPortraits
  selection: { side: UnitSide; index: number } | null
  targetCell: [number, number] | null
  showCoordinates?: boolean
  onActivate: (x: number, y: number, fromKeyboard?: boolean) => void
  onSelectBuilding?: (instanceId: string) => void
  onOpenBuildingActions?: OpenBuildingActions
  onToggleScenery?: (target: SceneryTarget) => void
  selectedSceneryCells?: ReadonlySet<string>
  // 笔刷/区域扩展（可选，缺省保持纯点击行为）：
  strokeKeys?: readonly string[] | null
  brushPreviewSize?: number
  bandRect?: Rect | null
  regionRect?: Rect | null
  regionResize?: RegionResize
  pasteRect?: { rect: Rect; valid: boolean } | null
  shapePresetPreview?: ShapePresetPreview
  moveRegionWithArrows?: boolean
  pickBuildingForMove?: boolean
  buildingMoveFootprint?: BuildingMoveFootprint
  placementFootprint?: Pick<CanvasBuildingFootprint, "w" | "h" | "offsets"> | null
  plants?: readonly CanvasPlant[]
  buildings?: ReadonlyArray<CanvasBuildingFootprint>
  buildingFocus?: BuildingFocusRequest | null
  movementCosts?: ReadonlyMap<string, number>
  movementPath?: ReadonlySet<string>
  onPointerDownCell?: (x: number, y: number, building?: CanvasBuildingFootprint) => void
  onPointerEnterCell?: (x: number, y: number, dragging: boolean) => void
  onPointerLeaveCell?: () => void
  // Ctrl/⌘ + 左键拖动 = 框选编辑区域（对齐 Godot 编辑器），拖动中经 bandRect 高亮。
  onRegionSelect?: (rect: Rect) => void
  isTerrainShortcutHeld?: () => boolean
  onClearRegionSelection?: () => void
}

interface CellPosition {
  x: number
  y: number
}

export function MapGridView({
  grid,
  blockLayout,
  units,
  portraits,
  selection,
  targetCell,
  showCoordinates = false,
  onActivate,
  onSelectBuilding,
  onOpenBuildingActions,
  onToggleScenery,
  selectedSceneryCells,
  strokeKeys = null,
  brushPreviewSize = 1,
  bandRect = null,
  regionRect = null,
  regionResize,
  pasteRect = null,
  shapePresetPreview,
  moveRegionWithArrows = false,
  pickBuildingForMove = false,
  buildingMoveFootprint,
  placementFootprint = null,
  plants,
  buildings,
  buildingFocus,
  movementCosts,
  movementPath,
  onPointerDownCell,
  onPointerEnterCell,
  onPointerLeaveCell,
  onRegionSelect,
  isTerrainShortcutHeld,
  onClearRegionSelection,
}: MapGridViewProps) {
  const [focused, setFocused] = useState<CellPosition>({ x: 0, y: 0 })
  const [hovered, setHovered] = useState<CellPosition | null>(null)
  const shapePreviewCells = useMemo(() => {
    if (!hovered || !shapePresetPreview) return null
    const { cells } = projectShapePreset(shapePresetPreview.field, hovered, grid, blockLayout)
    return new Map(cells.map(({ x, y, z }) => [`${x},${y}`, z]))
  }, [hovered, shapePresetPreview, grid, blockLayout])
  const brushPreview = hovered && brushPreviewSize > 1
    ? brushRect(hovered.x, hovered.y, brushPreviewSize)
    : null
  const [regionDrag, setRegionDrag] = useState<Rect | null>(null)
  const cellRefs = useRef(new Map<string, HTMLButtonElement>())
  const viewportRef = useRef<HTMLDivElement>(null)
  const handledFocus = useRef<BuildingFocusRequest | null>(null)
  const [buildingFrame, setBuildingFrame] = useState<{ building: CanvasBuildingFootprint; cellSize: number } | null>(null)
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!buildingFocus || buildingFocus === handledFocus.current || !viewport) return
    const building = buildings?.find(({ instanceId }) => instanceId === buildingFocus.instanceId)
    if (!building) return
    handledFocus.current = buildingFocus
    const cellSize = Math.max(10, Math.floor(Math.min(
      viewport.clientWidth * 0.55 / building.w,
      viewport.clientHeight * 0.55 / building.h,
      72,
    )))
    setBuildingFrame({ building, cellSize })
  }, [buildingFocus, buildings])

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!buildingFrame || !viewport) return
    const { x, y, w, h } = buildingFrame.building
    const first = cellRefs.current.get(`${x},${y}`)?.getBoundingClientRect()
    const last = cellRefs.current.get(`${x + w - 1},${y + h - 1}`)?.getBoundingClientRect()
    if (!first || !last) return
    const bounds = viewport.getBoundingClientRect()
    viewport.scrollTo({
      left: viewport.scrollLeft + (first.left + last.right - viewport.clientWidth) / 2 - bounds.left - viewport.clientLeft,
      top: viewport.scrollTop + (first.top + last.bottom - viewport.clientHeight) / 2 - bounds.top - viewport.clientTop,
    })
  }, [buildingFrame])
  // 指针流程：按住拖动（跨格）后抑制紧随的 click——单击路径完全不变，
  // 拖动路径由父级在 window pointerup 时整笔提交。
  const draggingRef = useRef(false)
  const regionDragStartRef = useRef<CellPosition | null>(null)
  const regionDragRef = useRef<Rect | null>(null)
  const sceneryClick = useRef<{ target: SceneryTarget; x: number; y: number } | null>(null)
  const regionCallbacks = useRef({ onToggleScenery, onRegionSelect })
  regionCallbacks.current = { onToggleScenery, onRegionSelect }
  const lastCellRef = useRef<string | null>(null)
  const suppressClickRef = useRef(false)

  const rows = grid.length
  const cols = rows > 0 ? grid[0].length : 0
  const previewRect = hovered && placementFootprint &&
    hovered.x + placementFootprint.w <= cols && hovered.y + placementFootprint.h <= rows
    ? { ...hovered, width: placementFootprint.w, height: placementFootprint.h }
    : null
  const sceneryByCell = useMemo(() => {
    const cells = new Map<string, string>()
    for (const plant of plants ?? []) cells.set(`${plant.x},${plant.y}`, "植物")
    for (const building of buildings ?? []) {
      for (const [x, y] of canvasCells(building)) {
        const key = `${x},${y}`
        cells.set(key, cells.has(key) ? "建筑、植物" : "建筑")
      }
    }
    return cells
  }, [plants, buildings])

  useEffect(() => {
    function endDrag(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0) return
      const start = regionDragStartRef.current
      if (start) {
        regionDragStartRef.current = null
        const rect = regionDragRef.current
        regionDragRef.current = null
        const click = sceneryClick.current
        sceneryClick.current = null
        const sameCell = event.target instanceof Node && cellRefs.current.get(`${start.x},${start.y}`)?.contains(event.target)
        if (click && (sameCell || Math.hypot(event.clientX - click.x, event.clientY - click.y) < 4)) {
          regionCallbacks.current.onToggleScenery?.(click.target)
        } else if (rect) {
          regionCallbacks.current.onRegionSelect?.(rect)
        }
        suppressClickRef.current = true
        setRegionDrag(null)
      }
      draggingRef.current = false
    }
    function cancelDrag(event: PointerEvent) {
      if (!event.isPrimary) return
      regionDragStartRef.current = null
      regionDragRef.current = null
      sceneryClick.current = null
      setRegionDrag(null)
      draggingRef.current = false
      suppressClickRef.current = false
    }
    window.addEventListener("pointerup", endDrag)
    window.addEventListener("pointercancel", cancelDrag)
    return () => {
      window.removeEventListener("pointerup", endDrag)
      window.removeEventListener("pointercancel", cancelDrag)
    }
  }, [])

  useEffect(() => {
    setFocused({ x: 0, y: 0 })
  }, [rows, cols])

  useEffect(() => {
    const cell = cellRefs.current.get(`${focused.x},${focused.y}`)
    if (cell) {
      if (document.activeElement?.closest('[role="grid"]') === cell.closest('[role="grid"]')) {
        cell.focus()
      }
    }
  }, [focused])

  const strokeSet = useMemo(() => new Set(strokeKeys), [strokeKeys])

  function handlePointerDown(event: ReactPointerEvent<HTMLButtonElement>, x: number, y: number) {
    if (!event.isPrimary || event.button !== 0) return
    suppressClickRef.current = false
    sceneryClick.current = null
    const ctrlSelect = event.ctrlKey && !isTerrainShortcutHeld?.()
    if (!shapePresetPreview && (ctrlSelect || event.metaKey)) {
      if (ctrlSelect && onToggleScenery) {
        const instanceId = buildingAtCell(buildings, x, y)?.instanceId
        const plant = plants?.find((item) => item.x === x && item.y === y)?.documentProp
        const target: SceneryTarget | null = instanceId ? { kind: "building", instanceId }
          : plant ? { kind: "plant", plant } : null
        sceneryClick.current = target && { target, x: event.clientX, y: event.clientY }
      }
      regionDragStartRef.current = { x, y }
      regionDragRef.current = sceneryClick.current ? null : { x, y, width: 1, height: 1 }
      setRegionDrag(regionDragRef.current)
      return
    }
    lastCellRef.current = `${x},${y}`
    draggingRef.current = true
    onPointerDownCell?.(x, y, pickBuildingForMove ? buildingAtCell(buildings, x, y) : undefined)
  }

  function handlePointerEnter(event: ReactPointerEvent<HTMLButtonElement>, x: number, y: number) {
    if (!event.isPrimary) return
    setHovered({ x, y })
    const primaryPressed = (event.buttons & 1) !== 0
    if (primaryPressed && regionDragStartRef.current) {
      const start = regionDragStartRef.current
      const click = sceneryClick.current
      if (click && ((x === start.x && y === start.y) || Math.hypot(event.clientX - click.x, event.clientY - click.y) < 4)) return
      sceneryClick.current = null
      regionDragRef.current = {
        x: Math.min(start.x, x),
        y: Math.min(start.y, y),
        width: Math.abs(x - start.x) + 1,
        height: Math.abs(y - start.y) + 1,
      }
      setRegionDrag(regionDragRef.current)
      return
    }
    if (!primaryPressed || !draggingRef.current) {
      onPointerEnterCell?.(x, y, false)
      return
    }
    const key = `${x},${y}`
    if (key === lastCellRef.current) return
    lastCellRef.current = key
    suppressClickRef.current = true
    onPointerEnterCell?.(x, y, true)
  }

  function moveFocus(dx: number, dy: number) {
    setFocused((current) => ({
      x: Math.min(Math.max(current.x + dx, 0), Math.max(cols - 1, 0)),
      y: Math.min(Math.max(current.y + dy, 0), Math.max(rows - 1, 0)),
    }))
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (moveRegionWithArrows && event.key.startsWith("Arrow")) return
    if (regionRect && regionResize?.interactive && event.shiftKey &&
        (event.key === "ArrowUp" || event.key === "ArrowDown")) return
    switch (event.key) {
      case "ArrowUp":
        event.preventDefault()
        moveFocus(0, -1)
        break
      case "ArrowDown":
        event.preventDefault()
        moveFocus(0, 1)
        break
      case "ArrowLeft":
        event.preventDefault()
        moveFocus(-1, 0)
        break
      case "ArrowRight":
        event.preventDefault()
        moveFocus(1, 0)
        break
      case "Home":
        event.preventDefault()
        moveFocus(-cols, 0)
        break
      case "End":
        event.preventDefault()
        moveFocus(cols - 1, 0)
        break
      default:
        break
    }
  }

  if (rows === 0 || cols === 0) {
    return <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">该地图没有可显示的网格。</p>
  }

  const unitByCell = new Map<string, UnitView>()
  for (const unit of units) {
    if (unit.x >= 0 && unit.y >= 0) unitByCell.set(`${unit.x},${unit.y}`, unit)
  }
  const cellWidth = buildingFrame ? `${buildingFrame.cellSize}px` : "minmax(22px, 44px)"

  return (
    <div
      ref={viewportRef}
      className="h-[420px] overflow-auto rounded-lg border bg-card p-2 [container-type:size] md:h-[480px] lg:h-full"
      onDoubleClick={(event) => {
        if (event.ctrlKey || event.metaKey) return
        event.preventDefault()
        regionDragStartRef.current = null
        regionDragRef.current = null
        sceneryClick.current = null
        draggingRef.current = false
        setRegionDrag(null)
        onClearRegionSelection?.()
      }}
    >
      {regionDrag && <p className="mb-1 px-1 text-xs text-muted-foreground">框选中：{regionDrag.width}×{regionDrag.height}</p>}
      <div className={buildingFrame ? "w-max px-[50cqw] py-[50cqh]" : undefined}>
      <div
        role="grid"
        aria-label="战场网格"
        aria-rowcount={rows}
        aria-colcount={cols}
        className="relative inline-grid gap-px rounded-[4px] bg-border"
        style={{
          gridTemplateColumns: showCoordinates
            ? `24px repeat(${cols}, ${cellWidth}) 24px`
            : `repeat(${cols}, ${cellWidth})`,
        }}
        onKeyDown={handleKeyDown}
        onPointerLeave={() => {
          setHovered(null)
          lastCellRef.current = null
          onPointerLeaveCell?.()
        }}
      >
        {showCoordinates && (
          <>
            <div aria-hidden className="min-h-6" />
            {Array.from({ length: cols }, (_, x) => (
              <div key={`column-top-${x}`} aria-hidden className="grid min-h-6 place-items-center text-[10px] font-medium text-muted-foreground">
                {x + 1}
              </div>
            ))}
            <div aria-hidden className="min-h-6" />
          </>
        )}
        {grid.map((row, y) => (
          <div role="row" key={y} className="contents">
            {showCoordinates && (
              <div aria-hidden className="grid place-items-center text-[10px] font-medium text-muted-foreground">
                {y + 1}
              </div>
            )}
            {row.map((cell, x) => {
              const key = `${x},${y}`
              const unit = unitByCell.get(key)
              const meta = terrainMeta(cell)
              const empty = isBlockCellEmpty(blockLayout, x, y)
              const isFocused = focused.x === x && focused.y === y
              const isSelected = Boolean(
                unit && selection && unit.side === selection.side && unit.index === selection.index,
              )
                const isTarget = Boolean(targetCell && targetCell[0] === x && targetCell[1] === y)
                const inStroke = strokeSet.has(key)
                const inBand = regionDrag !== null ? rectContains(regionDrag, x, y) : bandRect !== null && rectContains(bandRect, x, y)
              const inRegion = regionRect !== null && rectContains(regionRect, x, y)
              const targetValid = buildingMoveFootprint?.cells.has(key) ? buildingMoveFootprint.valid
                : pasteRect && rectContains(pasteRect.rect, x, y) ? pasteRect.valid : undefined
              const inPreview = previewRect !== null && placementFootprint && buildingContainsCell({ ...placementFootprint, ...previewRect }, x, y)
              const inBrushPreview = brushPreview !== null && rectContains(brushPreview, x, y)
              const previewZ = shapePreviewCells?.get(key)
              const scenery = sceneryByCell.get(key)
              const scenerySelected = selectedSceneryCells?.has(key)
              const label = `第${y + 1}行第${x + 1}列 ${empty ? "空格" : meta?.label ?? `未知地形 ${cell}`}${
                unit ? `，${sideLabel(unit.side)} ${unitLabel(unit)}` : ""
              }${scenery ? `，${scenery}` : ""}`
              return (
                <button
                  key={key}
                  ref={(element) => {
                    if (element) cellRefs.current.set(key, element)
                    else cellRefs.current.delete(key)
                  }}
                  type="button"
                  role="gridcell"
                  tabIndex={isFocused ? 0 : -1}
                  aria-selected={isSelected || scenerySelected || undefined}
                  aria-label={label}
                  title={previewZ !== undefined ? `${label}，预览高度 z=${previewZ}` : movementCosts?.has(key) ? `${label}，移动消耗 ${movementCosts.get(key)}` : label}
                  onPointerDown={(event) => handlePointerDown(event, x, y)}
                  onPointerEnter={(event) => handlePointerEnter(event, x, y)}
                   onClick={(event) => {
                    const fromKeyboard = event.detail === 0
                    if (!fromKeyboard && suppressClickRef.current) {
                      suppressClickRef.current = false
                      return
                    }
                    setFocused({ x, y })
                    const building = buildingAtCell(buildings, x, y)
                    if (building?.instanceId && onSelectBuilding) onSelectBuilding(building.instanceId)
                     else onActivate(x, y, fromKeyboard)
                   }}
                   onDoubleClick={(event) => {
                     if (event.ctrlKey || event.metaKey) return
                     event.preventDefault()
                     const building = buildingAtCell(buildings, x, y)
                     if (building?.instanceId) {
                       if (onOpenBuildingActions) onOpenBuildingActions(building.instanceId, event.clientX, event.clientY)
                       else onSelectBuilding?.(building.instanceId)
                     }
                   }}
                   className={cn(
                    "relative aspect-square w-full rounded-[2px] text-[11px] font-semibold leading-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                    empty && "bg-card",
                    isTarget && "ring-2 ring-primary ring-offset-1",
                    inBand && "ring-2 ring-primary/40",
                    inRegion && "ring-2 ring-primary",
                    inPreview && "ring-2 ring-emerald-500/60",
                    scenerySelected && "ring-2 ring-cyan-500",
                    targetValid === false && "ring-2 ring-destructive",
                    targetValid === true && "ring-2 ring-emerald-600/70",
                  )}
                  style={empty ? undefined : terrainTileStyle(cell)}
                >
                  {movementCosts?.has(key) && (
                    <span className={cn("pointer-events-none absolute inset-0 rounded-[2px]", movementPath?.has(key) ? "bg-blue-800/80" : "bg-sky-300/65")} aria-hidden />
                  )}
                  {inStroke && (
                    <span
                      className="pointer-events-none absolute inset-0 rounded-[2px] bg-primary/30"
                      aria-hidden
                    />
                  )}
                  {inBrushPreview && !inStroke && (
                    <span className="pointer-events-none absolute inset-0 rounded-[2px] bg-white/35" aria-hidden />
                  )}
                  {previewZ !== undefined && (
                    <span className={cn("pointer-events-none absolute inset-0 rounded-[2px] border border-white/70", shapePresetPreview?.water ? "bg-sky-500/50" : "bg-teal-400/50")} aria-hidden />
                  )}
                  {scenery && (
                    <span className="pointer-events-none absolute inset-0.5 rounded-[2px] border border-white/80 bg-black/25" aria-hidden>
                      <span className="absolute bottom-0.5 right-0.5 text-white">{scenery.startsWith("建筑") ? "建" : "植"}</span>
                    </span>
                  )}
                  {unit && (
                    <UnitPortrait
                      unit={unit}
                      portraits={portraits}
                      className={cn(
                        "absolute inset-0.5",
                        isSelected && "outline-2 outline-offset-1 outline-ring",
                      )}
                    />
                  )}
                </button>
              )
            })}
            {showCoordinates && (
              <div aria-hidden className="grid place-items-center text-[10px] font-medium text-muted-foreground">
                {y + 1}
              </div>
            )}
          </div>
        ))}
        {showCoordinates && (
          <>
            <div aria-hidden className="min-h-6" />
            {Array.from({ length: cols }, (_, x) => (
              <div key={`column-bottom-${x}`} aria-hidden className="grid min-h-6 place-items-center text-[10px] font-medium text-muted-foreground">
                {x + 1}
              </div>
            ))}
            <div aria-hidden className="min-h-6" />
          </>
        )}
        {regionRect && regionResize?.interactive && (
          <RegionCornerHandles
            key={regionResize.selectionId}
            rect={regionRect}
            resize={regionResize}
            cols={cols}
            rows={rows}
            getProjection={() => {
              const cell = cellRefs.current.get(`${regionRect.x},${regionRect.y}`)?.getBoundingClientRect()
              const width = (cell?.width ?? 22) + 1
              const height = (cell?.height ?? 22) + 1
              return {
                xAxis: { x: width, y: 0 },
                depthAxis: { x: 0, y: height },
                pixelsPerLevel: height,
              }
            }}
            position={(corner) => {
              const x = regionRect.x + (corner.right ? regionRect.width - 1 : 0)
              const y = regionRect.y + (corner.bottom ? regionRect.height - 1 : 0)
              const start = showCoordinates ? 2 : 1
              return {
                gridColumn: `${x + start} / span 1`,
                gridRow: `${y + start} / span 1`,
                [corner.right ? "right" : "left"]: 0,
                [corner.bottom ? "bottom" : "top"]: 0,
              }
            }}
          />
        )}
      </div>
      </div>
      <p className="mt-1 px-1 text-xs text-muted-foreground" aria-live="off">
        {hovered
          ? `第${hovered.y + 1}行 第${hovered.x + 1}列 · ${terrainMeta(grid[hovered.y][hovered.x])?.label ?? "未知地形"}${units.find((u) => u.x === hovered.x && u.y === hovered.y) ? " · 有单位" : ""}`
          : "悬停网格查看坐标与地形。Ctrl/⌘+拖动框选区域。"}
        {regionRect && regionResize && ` · 选区 ${regionRect.width}×${regionRect.height} · Z ${regionResize.low}–${regionResize.high}`}
      </p>
    </div>
  )
}
