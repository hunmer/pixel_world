import { useRef, useState, type CSSProperties, type PointerEvent } from "react"
import { cn } from "@/lib/utils"
import {
  REGION_CORNERS, regionFootprintDragSteps, resizeRegionFootprint, resizeRegionHeight, roundDragSteps,
  type RegionCorner, type RegionDragProjection, type RegionHeights, type RegionResize,
} from "./regionResize"
import type { Rect } from "./regionOps.mjs"

interface DragPoint {
  x: number
  y: number
}

interface DragOrigin extends DragPoint {
  rect: Rect
  heights: RegionHeights
}

type DragMode = "free" | "square" | "height"

interface CornerDrag {
  pointerId: number
  initial: DragOrigin
  origin: DragOrigin
  last: DragPoint
  projection: RegionDragProjection
  mode: DragMode
  moved: boolean
}

interface RegionCornerHandlesProps {
  rect: Rect
  resize: RegionResize
  cols: number
  rows: number
  getProjection: () => RegionDragProjection
  position?: (corner: RegionCorner) => CSSProperties
}

function dragMode({ shiftKey, ctrlKey }: PointerEvent<HTMLButtonElement>): DragMode {
  if (shiftKey) return "height"
  return ctrlKey ? "square" : "free"
}

export function RegionCornerHandles({ rect, resize, cols, rows, getProjection, position }: RegionCornerHandlesProps) {
  const [active, setActive] = useState<RegionCorner["id"] | null>(null)
  const drag = useRef<CornerDrag | null>(null)

  function startDrag(event: PointerEvent<HTMLButtonElement>, corner: RegionCorner) {
    event.stopPropagation()
    if (!event.isPrimary || event.button !== 0 || active !== corner.id) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const initial = {
      x: event.clientX, y: event.clientY, rect, heights: { low: resize.low, high: resize.high },
    }
    drag.current = {
      pointerId: event.pointerId, initial, origin: initial, last: initial,
      projection: getProjection(), mode: dragMode(event), moved: false,
    }
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>, corner: RegionCorner) {
    event.stopPropagation()
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    const mode = dragMode(event)
    if (mode !== current.mode) {
      // 从切换修饰键前的选区继续拖动，保留已经调整的范围和高度。
      current.origin = { ...current.last, rect, heights: { low: resize.low, high: resize.high } }
      current.mode = mode
    }
    current.last = { x: event.clientX, y: event.clientY }
    const { origin } = current
    const dx = event.clientX - origin.x
    const dy = event.clientY - origin.y
    if (!current.moved && Math.max(Math.abs(dx), Math.abs(dy)) < 5) return
    current.moved = true
    if (mode === "height") {
      const steps = roundDragSteps(-dy / current.projection.pixelsPerLevel)
      const heights = resizeRegionHeight(origin.heights, steps)
      if (heights.low !== resize.low || heights.high !== resize.high) resize.onResize(rect, heights)
    } else {
      const steps = regionFootprintDragSteps(current.projection, dx, dy)
      const next = resizeRegionFootprint(origin.rect, corner, steps.x, steps.depth, cols, rows, mode === "square")
      if (next.x !== rect.x || next.y !== rect.y || next.width !== rect.width || next.height !== rect.height) {
        resize.onResize(next)
      }
    }
  }

  function finishDrag(event: PointerEvent<HTMLButtonElement>, cancel: boolean) {
    event.stopPropagation()
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    drag.current = null
    if (cancel && current.moved) {
      resize.onResize(current.initial.rect, current.initial.heights)
    }
  }

  return REGION_CORNERS.map((corner) => {
    const selected = active === corner.id
    const label = `选区${corner.label}`
    return (
      <button
        key={corner.id}
        type="button"
        aria-label={label}
        aria-pressed={selected}
        title={selected ? "拖动调范围，Ctrl + 拖动保持 1:1，Shift + 上下拖动调高度" : `点击激活${label}`}
        data-corner-x={corner.right ? 1 : -1}
        data-corner-y={corner.bottom ? 1 : -1}
        className={cn(
          "pointer-events-auto absolute z-20 grid size-3 touch-none place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-white",
          selected ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
          position ? "" : "-translate-x-1/2 -translate-y-1/2",
        )}
        style={position ? position(corner) : { visibility: "hidden" }}
        onPointerDown={(event) => startDrag(event, corner)}
        onPointerMove={(event) => moveDrag(event, corner)}
        onPointerUp={(event) => finishDrag(event, false)}
        onPointerCancel={(event) => finishDrag(event, true)}
        onLostPointerCapture={(event) => finishDrag(event, true)}
        onClick={(event) => {
          event.stopPropagation()
          setActive(corner.id)
        }}
        onDoubleClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          const { key } = event
          if (key === " ") event.stopPropagation()
          if (!selected || event.shiftKey || event.altKey || event.metaKey || !key.startsWith("Arrow")) return
          event.preventDefault()
          event.stopPropagation()
          const dx = Number(key === "ArrowRight") - Number(key === "ArrowLeft")
          const dy = Number(key === "ArrowDown") - Number(key === "ArrowUp")
          resize.onResize(resizeRegionFootprint(rect, corner, dx, dy, cols, rows, event.ctrlKey))
        }}
      >
        <span className={cn(
          "size-2.5 rounded-full border border-slate-950 bg-amber-300 shadow-sm",
          selected && "ring-2 ring-white",
        )} />
      </button>
    )
  })
}
