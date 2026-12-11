// 离屏渲染的像素裁切和坐标标注。投影由捕获当帧的 Three.js 场景提供。
import type { Rect } from "./regionOps.mjs"

export type PreviewCaptureOptions = {
  region?: Rect
  padding?: number
  crop?: Rect
  labelGrid?: boolean
}

type Point = { x: number; y: number }
type MapProjection = {
  cols: number
  rows: number
  bottom: number
  heightMargin: number
  surfaceTop: (x: number, y: number) => number
  project: (x: number, height: number, y: number) => Point
  entityPoints: (rect: Rect) => Point[]
}

function withNeighbors(region: Rect, padding: number, cols: number, rows: number): Rect {
  const x = Math.max(0, region.x - padding)
  const y = Math.max(0, region.y - padding)
  return {
    x, y,
    width: Math.min(cols, region.x + region.width + padding) - x,
    height: Math.min(rows, region.y + region.height + padding) - y,
  }
}

function calculateCrop(source: HTMLCanvasElement, rect: Rect, map: MapProjection): Rect {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const include = ({ x, y }: Point) => {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      const top = map.surfaceTop(x, y) + map.heightMargin
      for (const cx of [x, x + 1]) {
        for (const cy of [y, y + 1]) {
          include(map.project(cx, map.bottom, cy))
          include(map.project(cx, top, cy))
        }
      }
    }
  }
  for (const point of map.entityPoints(rect)) include(point)
  // 亚像素边缘和选区描边留一圈像素。裁图坐标以全图 PNG 左上角为原点。
  const inset = 6
  const x = Math.max(0, Math.floor(minX) - inset)
  const y = Math.max(0, Math.floor(minY) - inset)
  const right = Math.min(source.width, Math.ceil(maxX) + inset)
  const bottom = Math.min(source.height, Math.ceil(maxY) + inset)
  if (right <= x || bottom <= y) throw new Error("选区在渲染画布之外。")
  return { x, y, width: right - x, height: bottom - y }
}

export function cropToCanvas(source: CanvasImageSource, crop: Rect): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas")
  canvas.width = crop.width
  canvas.height = crop.height
  const context = canvas.getContext("2d")
  if (!context) throw new Error("无法创建裁图画布。")
  context.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height)
  return context
}

function drawGrid(context: CanvasRenderingContext2D, crop: Rect, rect: Rect, region: Rect | undefined, map: MapProjection) {
  context.translate(-crop.x, -crop.y)
  context.lineJoin = "round"
  const line = (a: Point, b: Point) => {
    context.moveTo(a.x, a.y)
    context.lineTo(b.x, b.y)
  }
  if (region) {
    context.beginPath()
    for (let y = region.y; y < region.y + region.height; y += 1) {
      for (let x = region.x; x < region.x + region.width; x += 1) {
        const top = map.surfaceTop(x, y)
        const p = (dx: number, dy: number) => map.project(x + dx, top, y + dy)
        if (x === region.x) line(p(0, 0), p(0, 1))
        if (x === region.x + region.width - 1) line(p(1, 0), p(1, 1))
        if (y === region.y) line(p(0, 0), p(1, 0))
        if (y === region.y + region.height - 1) line(p(0, 1), p(1, 1))
      }
    }
    context.lineWidth = 4
    context.strokeStyle = "#181410"
    context.stroke()
    context.lineWidth = 2
    context.strokeStyle = "#ffd75a"
    context.stroke()
  }

  const a = map.project(0, 0, 0)
  const b = map.project(1, 0, 0)
  const fontSize = Math.max(7, Math.min(16, Math.floor(Math.abs(b.x - a.x) * 0.55)))
  context.font = `bold ${fontSize}px monospace`
  context.textAlign = "center"
  context.textBaseline = "middle"
  context.strokeStyle = "#141318"
  context.lineWidth = 2.5
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      const point = map.project(x + 0.5, map.surfaceTop(x, y), y + 0.5)
      if (point.x < crop.x || point.x >= crop.x + crop.width || point.y < crop.y || point.y >= crop.y + crop.height) continue
      const selected = !region || (x >= region.x && x < region.x + region.width && y >= region.y && y < region.y + region.height)
      context.fillStyle = selected ? "#fff7cf" : "#bdc9d4"
      const label = `${x},${y}`
      context.strokeText(label, point.x, point.y)
      context.fillText(label, point.x, point.y)
    }
  }
}

export function preparePreviewCanvas(source: HTMLCanvasElement, options: PreviewCaptureOptions, map: MapProjection) {
  const { region, padding = 2, labelGrid } = options
  const rect = region ? withNeighbors(region, padding, map.cols, map.rows) : { x: 0, y: 0, width: map.cols, height: map.rows }
  const crop = options.crop ?? (region ? calculateCrop(source, rect, map) : undefined)
  if (!crop && !labelGrid) return { canvas: source }
  const context = cropToCanvas(source, crop ?? { x: 0, y: 0, width: source.width, height: source.height })
  if (labelGrid) drawGrid(context, crop ?? { x: 0, y: 0, width: source.width, height: source.height }, rect, region, map)
  return { canvas: context.canvas, crop }
}
