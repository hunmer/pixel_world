import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import { cn } from "@/lib/utils"
import { sideLabel, unitLabel } from "./documentView"
import { TERRAIN_COLOR_UNKNOWN, terrainMeta } from "./terrain"
import type { UnitSide, UnitView } from "./types"

interface MapGridViewProps {
  grid: string[][]
  units: UnitView[]
  selection: { side: UnitSide; index: number } | null
  targetCell: [number, number] | null
  onActivate: (x: number, y: number) => void
}

interface CellPosition {
  x: number
  y: number
}

export function MapGridView({ grid, units, selection, targetCell, onActivate }: MapGridViewProps) {
  const [focused, setFocused] = useState<CellPosition>({ x: 0, y: 0 })
  const cellRefs = useRef(new Map<string, HTMLButtonElement>())

  const rows = grid.length
  const cols = rows > 0 ? grid[0].length : 0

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
    <div className="overflow-auto rounded-lg border bg-card p-2">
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
                  title={label}
                  onClick={() => {
                    setFocused({ x, y })
                    onActivate(x, y)
                  }}
                  className={cn(
                    "relative aspect-square w-full rounded-[2px] text-[11px] font-semibold leading-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                    isTarget && "ring-2 ring-primary ring-offset-1",
                  )}
                  style={{ backgroundColor: meta?.color ?? TERRAIN_COLOR_UNKNOWN }}
                >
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
    </div>
  )
}
