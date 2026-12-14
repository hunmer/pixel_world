import { useEffect, useRef, useState, type PointerEvent } from "react"
import { Button } from "@/components/ui/button"
import { localCells, MARGIN, rotateCell, type Cell } from "../../../../shared/footprint.mjs"
import { effectiveRender, footprintAfterRotation, type AssetDescriptor } from "../descriptor.mjs"
import { anchorPixel, buildingDisplayScale, computeFrameBounds, frameForDirection,
  BUILDING_TARGET_WIDTH_STEP_PX as STEP, type PixelBounds } from "../../maps/sceneBillboard.mjs"

export function BuildingFootprint({ form, url, rotation, onChange }: {
  form: AssetDescriptor
  url: string
  rotation: number
  onChange: (cells: Cell[]) => void
}) {
  const render = effectiveRender(form)
  const base = render.footprint
  const cells = localCells(form.id, base)
  const size = footprintAfterRotation(base, rotation)
  const [image, setImage] = useState<{ widthPx: number; heightPx: number; frameBounds: PixelBounds[] }>()
  const [showImage, setShowImage] = useState(true)
  const stroke = useRef<{ add: boolean; cells: Map<string, Cell> } | null>(null)
  useEffect(() => {
    setImage(undefined)
    if (!url) return
    const source = new Image()
    source.onload = () => {
      const { naturalWidth: widthPx, naturalHeight: heightPx } = source
      setImage({ widthPx, heightPx, frameBounds: computeFrameBounds(source, widthPx, heightPx, 4) })
    }
    source.src = url
    return () => { source.onload = null }
  }, [url])

  const frameIndex = frameForDirection(0, rotation)
  const anchor = image && anchorPixel({ ...image, render, frames: 4, frameIndex })
  const first = image?.frameBounds[0]
  const scale = first ? buildingDisplayScale(render, first.maxX - first.minX) / STEP : 1
  const width = size.w + 2 * MARGIN
  const height = size.h + 2 * MARGIN
  const span = width + height
  const occupied = new Set(cells.map(String))
  const tiles = Array.from({ length: width * height }, (_, i) => {
    const x = i % width - MARGIN
    const y = Math.floor(i / width) - MARGIN
    const local = rotateCell([x, y], size, -rotation)
    const dx = x - (size.w - 1) / 2
    const dy = y - (size.h - 1) / 2
    return { local, u: dx - dy, v: (dx + dy) / 2, inside: x >= 0 && y >= 0 && x < size.w && y < size.h }
  })

  function paint(event: PointerEvent<SVGSVGElement>, start: boolean) {
    if (!start && !stroke.current) return
    const svg = event.currentTarget
    const matrix = svg.getScreenCTM()
    if (!matrix) return
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    const tile = tiles.find(({ u, v }) => Math.abs(u - point.x) + 2 * Math.abs(v - point.y) <= 1)
    if (!tile) return
    const key = String(tile.local)
    if (start) {
      svg.setPointerCapture(event.pointerId)
      stroke.current = { add: event.button !== 2 && !occupied.has(key), cells: new Map(cells.map(c => [String(c), c])) }
    }
    const drag = stroke.current
    if (!drag || drag.cells.has(key) === drag.add) return
    if (drag.add) drag.cells.set(key, tile.local)
    else if (drag.cells.size > 1) drag.cells.delete(key)
    else return
    onChange([...drag.cells.values()])
  }

  return <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <strong>实际占地 {cells.length} 格</strong>
      <div className="flex gap-1">
        <Button type="button" size="sm" variant="outline" disabled={!image} onClick={() => setShowImage(!showImage)}>
          {showImage ? "隐藏建筑" : "显示建筑"}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onChange(localCells("", { w: base.w, h: base.h }))}>恢复矩形</Button>
      </div>
    </div>
    <svg className="w-full touch-none select-none rounded-lg border bg-muted/30 cursor-crosshair"
      viewBox={[-span/2 - 0.3, -span/4 - 1.6, span + 0.6, span/2 + 1.9].join(" ")}
      aria-label="绘制建筑占地" onContextMenu={e => e.preventDefault()}
      onPointerDown={e => paint(e, true)} onPointerMove={e => paint(e, false)}
      onLostPointerCapture={() => { stroke.current = null }}>
      {showImage && image && anchor && (
        <svg x={-anchor.ax * scale} y={-anchor.ay * scale} width={image.widthPx / 4 * scale}
          height={image.heightPx * scale} overflow="hidden">
          <image href={url} width="400%" height="100%" x={-100 * frameIndex + "%"} opacity=".88" />
        </svg>
      )}
      {tiles.map(({local, u, v, inside}) => (
        <polygon key={String(local)} transform={`translate(${u} ${v})`} points="0,-.5 1,0 0,.5 -1,0"
          className="hover:brightness-125" stroke={inside ? "#e0f2fe" : "#94a3b8"} strokeWidth=".034"
          fill={occupied.has(String(local)) ? "#0891b2" : "#475569"} fillOpacity={occupied.has(String(local)) ? .65 : inside ? .22 : .08} />
      ))}
      <circle r=".11" fill="#fbbf24" stroke="#713f12" strokeWidth=".035" />
    </svg>
    <p className="text-xs text-muted-foreground">蓝格为占地，黄点为地基中心。按住拖动可连续绘制或擦除，右键只擦除。四周可外扩两格。</p>
  </div>
}
