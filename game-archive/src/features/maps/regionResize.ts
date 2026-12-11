import { BLOCK_LAYOUT_MAX_Z, BLOCK_LAYOUT_MIN_Z } from "../../../shared/battlefield.mjs"
import type { Rect } from "./regionOps.mjs"

export const REGION_CORNERS = [
  { id: "nw", label: "左上角", right: false, bottom: false },
  { id: "ne", label: "右上角", right: true, bottom: false },
  { id: "se", label: "右下角", right: true, bottom: true },
  { id: "sw", label: "左下角", right: false, bottom: true },
] as const

export type RegionCorner = (typeof REGION_CORNERS)[number]
export type RegionHeights = { low: number; high: number }
type ScreenVector = { x: number; y: number }

export interface RegionDragProjection {
  xAxis: ScreenVector
  depthAxis: ScreenVector
  pixelsPerLevel: number
}

export function clampRegionZ(value: number) {
  return Math.min(BLOCK_LAYOUT_MAX_Z, Math.max(BLOCK_LAYOUT_MIN_Z, value))
}

export interface RegionResize extends RegionHeights {
  selectionId: number
  interactive?: boolean
  onResize: (rect: Rect, heights?: RegionHeights) => void
}

export function resizeRegionHeight({ low, high }: RegionHeights, delta: number): RegionHeights {
  const nextHigh = clampRegionZ(high + delta)
  return { low: Math.min(low, nextHigh), high: nextHigh }
}

function resizeRegionEdge(start: number, end: number, far: boolean, delta: number, limit: number) {
  const nextStart = far ? start : Math.max(0, Math.min(end - 1, start + delta))
  const nextEnd = far ? Math.min(limit, Math.max(start + 1, end + delta)) : end
  return { start: nextStart, size: nextEnd - nextStart }
}

export function resizeRegionFootprint(
  rect: Rect, corner: RegionCorner, dx: number, dy: number, cols: number, rows: number, square = false,
): Rect {
  if (square) {
    const xDirection = corner.right ? 1 : -1
    const yDirection = corner.bottom ? 1 : -1
    const width = rect.width + xDirection * dx
    const depth = rect.height + yDirection * dy
    const availableX = corner.right ? cols - rect.x : rect.x + rect.width
    const availableY = corner.bottom ? rows - rect.y : rect.y + rect.height
    const desired = Math.abs(dx) >= Math.abs(dy) ? width : depth
    const side = Math.max(1, Math.min(availableX, availableY, desired))
    dx = (side - rect.width) * xDirection
    dy = (side - rect.height) * yDirection
  }
  const x = resizeRegionEdge(rect.x, rect.x + rect.width, corner.right, dx, cols)
  const y = resizeRegionEdge(rect.y, rect.y + rect.height, corner.bottom, dy, rows)
  return { x: x.start, y: y.start, width: x.size, height: y.size }
}

export function roundDragSteps(value: number) {
  return (value < 0 ? -Math.round(-value) : Math.round(value)) || 0
}

/** 将屏幕位移分解到当前视角下的两条地面轴，再按格对齐。 */
export function regionFootprintDragSteps({ xAxis, depthAxis }: RegionDragProjection, dx: number, dy: number) {
  const determinant = xAxis.x * depthAxis.y - xAxis.y * depthAxis.x
  return {
    x: roundDragSteps((dx * depthAxis.y - dy * depthAxis.x) / determinant),
    depth: roundDragSteps((dy * xAxis.x - dx * xAxis.y) / determinant),
  }
}
