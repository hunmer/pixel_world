import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react"
import { cn } from "@/lib/utils"
import { sideLabel, unitLabel } from "./documentView"
import { rectContains } from "./regionOps.mjs"
import type { Rect } from "./regionOps.mjs"
import { TERRAIN_COLOR_UNKNOWN, terrainMeta } from "./terrain"
import atlasLayout from "./terrain-atlas.json"
import atlasUrl from "./terrain-atlas.png"
import type { UnitSide, UnitView } from "./types"

// 俯视图地形块复用 3D 视图地形图集的顶面切片（列 0），与 3D 材质同源，不用纯色填充。
const ATLAS_TERRAIN_ROW = new Map(
  atlasLayout.terrainIds.flatMap((id, row) => (typeof id === "string" ? [[id, row] as const] : [])),
)

function terrainCellBackground(terrainId: string): CSSProperties {
  const row = ATLAS_TERRAIN_ROW.get(terrainId)
  if (row === undefined) return { backgroundColor: TERRAIN_COLOR_UNKNOWN }
  const rows = atlasLayout.terrainIds.length
  return {
    backgroundImage: `url(${atlasUrl})`,
    backgroundSize: `${atlasLayout.columns * 100}% ${rows * 100}%`,
    backgroundPosition: `0% ${rows > 1 ? (row / (rows - 1)) * 100 : 0}%`,
    imageRendering: "pixelated",
  }
}

interface MapGridViewProps {
  grid: string[][]
  units: UnitView[]
  selection: { side: UnitSide; index: number } | null
  targetCell: [number, number] | null
  onActivate: (x: number, y: number) => void
  // 笔刷/区域扩展（可选，缺省保持纯点击行为）：
  strokeKeys?: readonly string[] | null
  bandRect?: Rect | null
  regionRect?: Rect | null
  pasteRect?: { rect: Rect; valid: boolean } | null
  previewRect?: Rect | null
  movementCosts?: ReadonlyMap<string, number>
  movementPath?: ReadonlySet<string>
  onPointerDownCell?: (x: number, y: number) => void
  onPointerEnterCell?: (x: number, y: number) => void
  // Ctrl/⌘ + 左键拖动 = 框选编辑区域（对齐 Godot 编辑器），拖动中经 bandRect 高亮。
  onRegionSelect?: (rect: Rect) => void
}

interface CellPosition {
  x: number
  y: number
}

export function MapGridView({
  grid,
  units,
  selection,
  targetCell,
  onActivate,
  strokeKeys = null,
  bandRect = null,
  regionRect = null,
  pasteRect = null,
  previewRect = null,
  movementCosts,
  movementPath,
  onPointerDownCell,
  onPointerEnterCell,
  onRegionSelect,
}: MapGridViewProps) {
  const [focused, setFocused] = useState<CellPosition>({ x: 0, y: 0 })
  const [hovered, setHovered] = useState<CellPosition | null>(null)
  const [regionDrag, setRegionDrag] = useState<Rect | null>(null)
  const cellRefs = useRef(new Map<string, HTMLButtonElement>())
  // 指针流程：按住拖动（跨格）后抑制紧随的 click——单击路径完全不变，
  // 拖动路径由父级在 window pointerup 时整笔提交。
  const draggingRef = useRef(false)
  const regionDragStartRef = useRef<CellPosition | null>(null)
  const regionDragRef = useRef<Rect | null>(null)
  const lastCellRef = useRef<string | null>(null)
  const suppressClickRef = useRef(false)

  const rows = grid.length
  const cols = rows > 0 ? grid[0].length : 0

  useEffect(() => {
    function endDrag() {
      if (regionDragStartRef.current) {
        regionDragStartRef.current = null
        const rect = regionDragRef.current
        regionDragRef.current = null
        if (rect && onRegionSelect) onRegionSelect(rect)
        suppressClickRef.current = true
        setRegionDrag(null)
      }
      draggingRef.current = false
    }
    function cancelDrag() {
      regionDragStartRef.current = null
      regionDragRef.current = null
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
    if (event.button !== 0) return
    if (event.ctrlKey || event.metaKey) {
      regionDragStartRef.current = { x, y }
      regionDragRef.current = { x, y, width: 1, height: 1 }
      setRegionDrag(regionDragRef.current)
      return
    }
    lastCellRef.current = `${x},${y}`
    draggingRef.current = true
    onPointerDownCell?.(x, y)
  }

  function handlePointerEnter(x: number, y: number) {
    setHovered({ x, y })
    if (regionDragStartRef.current) {
      const start = regionDragStartRef.current
      regionDragRef.current = {
        x: Math.min(start.x, x),
        y: Math.min(start.y, y),
        width: Math.abs(x - start.x) + 1,
        height: Math.abs(y - start.y) + 1,
      }
      setRegionDrag(regionDragRef.current)
      return
    }
    if (!draggingRef.current) {
      onPointerEnterCell?.(x, y)
      return
    }
    const key = `${x},${y}`
    if (key === lastCellRef.current) return
    lastCellRef.current = key
    suppressClickRef.current = true
    onPointerEnterCell?.(x, y)
  }

  function moveFocus(dx: number, dy: number) {
    setFocused((current) => ({
      x: Math.min(Math.max(current.x + dx, 0), Math.max(cols - 1, 0)),
      y: Math.min(Math.max(current.y + dy, 0), Math.max(rows - 1, 0)),
    }))
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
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

  return (
    <div className="overflow-auto rounded-lg border bg-card p-2 lg:h-full">
      {regionDrag && <p className="mb-1 px-1 text-xs text-muted-foreground">框选中：{regionDrag.width}×{regionDrag.height}</p>}
      <div
        role="grid"
        aria-label="战场网格"
        aria-rowcount={rows}
        aria-colcount={cols}
        className="inline-grid gap-px rounded-[4px] bg-border"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(22px, 44px))` }}
        onKeyDown={handleKeyDown}
      >
        {grid.map((row, y) => (
          <div role="row" key={y} className="contents">
            {row.map((cell, x) => {
              const key = `${x},${y}`
              const unit = unitByCell.get(key)
              const meta = terrainMeta(cell)
              const isFocused = focused.x === x && focused.y === y
              const isSelected = Boolean(
                unit && selection && unit.side === selection.side && unit.index === selection.index,
              )
                const isTarget = Boolean(targetCell && targetCell[0] === x && targetCell[1] === y)
                const inStroke = strokeSet.has(key)
                const inBand = regionDrag !== null ? rectContains(regionDrag, x, y) : bandRect !== null && rectContains(bandRect, x, y)
              const inRegion = regionRect !== null && rectContains(regionRect, x, y)
              const inPaste = pasteRect !== null && rectContains(pasteRect.rect, x, y)
              const inPreview = previewRect !== null && rectContains(previewRect, x, y)
              const label = `第${y + 1}行第${x + 1}列 ${meta?.label ?? `未知地形 ${cell}`}${
                unit ? `，${sideLabel(unit.side)} ${unitLabel(unit)}` : ""
              }`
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
                  aria-selected={isSelected || undefined}
                  aria-label={label}
                  title={movementCosts?.has(key) ? `${label}，移动消耗 ${movementCosts.get(key)}` : label}
                  onPointerDown={(event) => handlePointerDown(event, x, y)}
                  onPointerEnter={() => handlePointerEnter(x, y)}
                  onClick={() => {
                    if (suppressClickRef.current) {
                      suppressClickRef.current = false
                      return
                    }
                    setFocused({ x, y })
                    onActivate(x, y)
                  }}
                  className={cn(
                    "relative aspect-square w-full rounded-[2px] text-[11px] font-semibold leading-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                    isTarget && "ring-2 ring-primary ring-offset-1",
                    inBand && "ring-2 ring-primary/40",
                    inRegion && "ring-2 ring-primary",
                    inPaste && pasteRect?.valid === false && "ring-2 ring-destructive",
                    inPaste && pasteRect?.valid === true && "ring-2 ring-emerald-600/70",
                    inPreview && "ring-2 ring-emerald-500/60",
                  )}
                  style={terrainCellBackground(cell)}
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
                  {unit && (
                    <span
                      className={cn(
                        "absolute inset-0.5 flex items-center justify-center rounded-[2px] text-white",
                        isSelected && "outline-2 outline-offset-1 outline-ring",
                      )}
                      style={{ backgroundColor: unit.side === "playerUnits" ? "#3b5b8c" : "#a32b37" }}
                      aria-hidden
                    >
                      {unit.isBoss ? "★" : unit.index}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        ))}
      </div>
      <p className="mt-1 px-1 text-xs text-muted-foreground" aria-live="off">
        {hovered
          ? `第${hovered.y + 1}行 第${hovered.x + 1}列 · ${terrainMeta(grid[hovered.y][hovered.x])?.label ?? "未知地形"}${units.find((u) => u.x === hovered.x && u.y === hovered.y) ? " · 有单位" : ""}`
          : "悬停网格查看坐标与地形。Ctrl/⌘+拖动框选区域。"}
      </p>
    </div>
  )
}
