// MapIsoGridView.tsx — 等距（dimetric）SVG 画布：投影/遮挡/高度对照 Godot 契约
// （isoProjection.mjs）。渲染顺序按 sortKey 升序，近格覆盖远格（DOM 后画覆盖
// 先画 = 遮挡优先）；每格 <g> 含左右侧壁 + 顶面菱形，点击侧壁同样命中该格，
// 非零高度格可直接点选。事件流（pointerdown/enter + click 抑制）与俯视
// MapGridView 完全同构，父级接线无需区分。
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react"
import { sideLabel, unitLabel } from "./documentView"
import {
  ISO,
  docToView,
  sortKey,
  standLevelAt,
  toScreen,
  topPolygonCorners,
  visualTopLevelAt,
} from "./isoProjection.mjs"
import { rectContains } from "./regionOps.mjs"
import type { Rect } from "./regionOps.mjs"
import { TERRAIN_COLOR_UNKNOWN, terrainMeta } from "./terrain"
import type { UnitSide, UnitView } from "./types"
import { darkenHex } from "./isoColors"

interface MapIsoGridViewProps {
  grid: string[][]
  blockLayout: { default_z?: number; cells?: Array<{ x: number; y: number; z: number }> } | undefined
  quadrant: 0 | 1 | 2 | 3
  units: UnitView[]
  selection: { side: UnitSide; index: number } | null
  targetCell: [number, number] | null
  onActivate: (x: number, y: number) => void
  strokeKeys?: readonly string[] | null
  bandRect?: Rect | null
  regionRect?: Rect | null
  pasteRect?: { rect: Rect; valid: boolean } | null
  previewRect?: Rect | null
  movementCosts?: ReadonlyMap<string, number>
  movementPath?: ReadonlySet<string>
  onPointerDownCell?: (x: number, y: number) => void
  onPointerEnterCell?: (x: number, y: number) => void
  // Ctrl/⌘ + 左键拖动 = 框选编辑区域；滚轮缩放、中/右键拖拽平移（对齐 Godot 相机）。
  onRegionSelect?: (rect: Rect) => void
}

interface CellPosition {
  x: number
  y: number
}

function shade(color: string | undefined, fallback: string): string {
  return color ?? fallback
}

export function MapIsoGridView({
  grid,
  blockLayout,
  quadrant,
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
}: MapIsoGridViewProps) {
  const [focused, setFocused] = useState<CellPosition>({ x: 0, y: 0 })
  const [hovered, setHovered] = useState<CellPosition | null>(null)
  const [regionDrag, setRegionDrag] = useState<Rect | null>(null)
  const [zoom, setZoom] = useState(1)
  const draggingRef = useRef(false)
  const regionDragStartRef = useRef<CellPosition | null>(null)
  const regionDragRef = useRef<Rect | null>(null)
  const lastCellRef = useRef<string | null>(null)
  const suppressClickRef = useRef(false)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const panRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null)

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
      panRef.current = null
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

  // 滚轮缩放（0.5×–2.5×）：原生非 passive 监听才能 preventDefault 阻止页面滚动。
  useEffect(() => {
    const element = svgRef.current
    if (!element) return
    function onWheel(event: WheelEvent) {
      event.preventDefault()
      setZoom((current) => Math.min(2.5, Math.max(0.5, current * (event.deltaY < 0 ? 1.12 : 1 / 1.12))))
    }
    element.addEventListener("wheel", onWheel, { passive: false })
    return () => element.removeEventListener("wheel", onWheel)
  }, [])

  useEffect(() => {
    setFocused({ x: 0, y: 0 })
  }, [rows, cols])

  const strokeSet = useMemo(() => new Set(strokeKeys), [strokeKeys])

  function handlePointerDown(event: ReactPointerEvent<SVGGElement>, x: number, y: number) {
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

  function handleKeyDown(event: KeyboardEvent<SVGSVGElement>) {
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
      default:
        break
    }
  }

  // 中键/右键拖拽 = 平移画布（对齐 Godot 编辑器拖拽平移；松开后右键菜单不触发）。
  function handleContainerPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 1 && event.button !== 2) return
    event.preventDefault()
    panRef.current = {
      x: event.clientX,
      y: event.clientY,
      left: event.currentTarget.scrollLeft,
      top: event.currentTarget.scrollTop,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function handleContainerPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const pan = panRef.current
    if (!pan) return
    event.currentTarget.scrollLeft = pan.left - (event.clientX - pan.x)
    event.currentTarget.scrollTop = pan.top - (event.clientY - pan.y)
  }

  if (rows === 0 || cols === 0) {
    return <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">该地图没有可显示的网格。</p>
  }

  const unitByCell = new Map<string, UnitView>()
  for (const unit of units) {
    if (unit.x >= 0 && unit.y >= 0) unitByCell.set(`${unit.x},${unit.y}`, unit)
  }

  // 逐格视图数据：视图坐标（决定屏幕位置与遮挡序）+ 文档坐标（事件/数据）。
  const cells = [] as Array<{
    x: number
    y: number
    vx: number
    vy: number
    center: { x: number; y: number }
    wallHeight: number
    stand: number
    meta: { color: string; label: string } | null
    unit: UnitView | undefined
    key: string
  }>
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const view = docToView(x, y, quadrant, cols, rows)
      const visualTop = visualTopLevelAt(grid, blockLayout, x, y)
      const stand = standLevelAt(grid, blockLayout, x, y)
      // 顶面中心画在视觉顶层（水面与邻格平齐语义）
      const s = toScreen(view.x, view.y, visualTop)
      const center = { x: s.x + ISO.TOP_CENTER_OFFSET[0], y: s.y + ISO.TOP_CENTER_OFFSET[1] }
      const wallHeight = Math.max(0, visualTop) * ISO.LEVEL_H
      const corners = topPolygonCorners(center)
      const leftWall = [
        [corners[3][0], corners[3][1] + wallHeight],
        [corners[2][0], corners[2][1] + wallHeight],
        corners[2],
        corners[3],
      ]
      const rightWall = [
        [corners[2][0], corners[2][1] + wallHeight],
        [corners[1][0], corners[1][1] + wallHeight],
        corners[1],
        corners[2],
      ]
      for (const [px, py] of [...corners, ...leftWall, ...rightWall]) {
        minX = Math.min(minX, px)
        maxX = Math.max(maxX, px)
        minY = Math.min(minY, py)
        maxY = Math.max(maxY, py)
      }
      cells.push({
        x,
        y,
        vx: view.x,
        vy: view.y,
        center,
        wallHeight,
        stand,
        meta: terrainMeta(grid[y][x]),
        unit: unitByCell.get(`${x},${y}`),
        key: `${x},${y}`,
      })
    }
  }
  // 遮挡序：sortKey 升序（远对角线先画），同序内 vx 递增
  cells.sort((a, b) => sortKey(a.vx, a.vy) - sortKey(b.vx, b.vy))

  const padding = 8
  const vbMinX = minX - padding
  const vbMinY = minY - padding
  const vbW = maxX - minX + padding * 2
  const vbH = maxY - minY + padding * 2

  function polygonPoints(points: Array<[number, number]>): string {
    return points.map(([px, py]) => `${px},${py}`).join(" ")
  }

  return (
    <div
      className="overflow-auto rounded-lg border bg-card p-2 lg:h-full"
      onPointerDown={handleContainerPointerDown}
      onPointerMove={handleContainerPointerMove}
      onContextMenu={(event) => event.preventDefault()}
    >
      {regionDrag && <p className="mb-1 px-1 text-xs text-muted-foreground">框选中：{regionDrag.width}×{regionDrag.height}</p>}
      <svg
        ref={svgRef}
        role="grid"
        aria-label="战场等距网格"
        aria-rowcount={rows}
        aria-colcount={cols}
        viewBox={`${vbMinX} ${vbMinY} ${vbW} ${vbH}`}
        style={{ minWidth: `calc(min(100%, 560px) * ${zoom})`, width: `${zoom * 100}%`, touchAction: "none" }}
        className="select-none"
        onKeyDown={handleKeyDown}
        tabIndex={0}
      >
        {cells.map((cell) => {
          const corners = topPolygonCorners(cell.center)
          const leftWall: Array<[number, number]> = [
            [corners[3][0], corners[3][1] + cell.wallHeight],
            [corners[2][0], corners[2][1] + cell.wallHeight],
            [corners[2][0], corners[2][1]],
            [corners[3][0], corners[3][1]],
          ]
          const rightWall: Array<[number, number]> = [
            [corners[2][0], corners[2][1] + cell.wallHeight],
            [corners[1][0], corners[1][1] + cell.wallHeight],
            [corners[1][0], corners[1][1]],
            [corners[2][0], corners[2][1]],
          ]
          const key = cell.key
          const unit = cell.unit
          const meta = cell.meta
          const isSelected = Boolean(
            unit && selection && unit.side === selection.side && unit.index === selection.index,
          )
          const isTarget = Boolean(targetCell && targetCell[0] === cell.x && targetCell[1] === cell.y)
          const inStroke = strokeSet.has(key)
          const inBand = regionDrag !== null
            ? rectContains(regionDrag, cell.x, cell.y)
            : bandRect !== null && rectContains(bandRect, cell.x, cell.y)
          const inRegion = regionRect !== null && rectContains(regionRect, cell.x, cell.y)
          const inPaste = pasteRect !== null && rectContains(pasteRect.rect, cell.x, cell.y)
          const inPreview = previewRect !== null && rectContains(previewRect, cell.x, cell.y)
          const isFocused = focused.x === cell.x && focused.y === cell.y
          const topColor = shade(meta?.color, TERRAIN_COLOR_UNKNOWN)
          const wallColor = darkenHex(topColor, 0.28)
          const label = `第${cell.y + 1}行第${cell.x + 1}列 ${meta?.label ?? `未知地形 ${grid[cell.y][cell.x]}`} 高度层 ${cell.stand}${
            unit ? `，${sideLabel(unit.side)} ${unitLabel(unit)}` : ""
          }`
          const overlay =
            inStroke
              ? "rgba(59,91,140,0.35)"
              : inBand
                ? "rgba(59,91,140,0.18)"
                : inRegion
                  ? "rgba(59,91,140,0.32)"
                  : inPaste
                    ? pasteRect?.valid === false
                      ? "rgba(163,43,55,0.35)"
                      : "rgba(5,122,85,0.30)"
                    : inPreview
                      ? "rgba(16,185,129,0.24)"
                      : null
          return (
            <g
              key={key}
              role="gridcell"
              aria-selected={isSelected || undefined}
              aria-label={label}
              onPointerDown={(event) => handlePointerDown(event, cell.x, cell.y)}
              onPointerEnter={() => handlePointerEnter(cell.x, cell.y)}
              onClick={() => {
                if (suppressClickRef.current) {
                  suppressClickRef.current = false
                  return
                }
                setFocused({ x: cell.x, y: cell.y })
                onActivate(cell.x, cell.y)
              }}
              tabIndex={-1}
            >
              {/* 左右 侧壁（点击侧壁命中该格：非零高度格可选中） */}
              <polygon points={polygonPoints(leftWall)} fill={wallColor} stroke="rgba(0,0,0,0.18)" strokeWidth={0.5} />
              <polygon points={polygonPoints(rightWall)} fill={darkenHex(topColor, 0.42)} stroke="rgba(0,0,0,0.18)" strokeWidth={0.5} />
              {/* 顶面菱形 */}
              <polygon
                points={polygonPoints(corners)}
                fill={movementPath?.has(key) ? "#1e40af" : movementCosts?.has(key) ? "#7dd3fc" : topColor}
                stroke={isTarget ? "#1f3050" : isFocused ? "rgba(31,48,80,0.9)" : "rgba(0,0,0,0.22)"}
                strokeWidth={isTarget || isFocused ? 1.5 : 0.5}
              />
              {overlay && <polygon points={polygonPoints(corners)} fill={overlay} stroke="none" pointerEvents="none" />}
              {(isTarget || inRegion || (inPaste && pasteRect?.valid === false)) && (
                <polygon
                  points={polygonPoints(corners)}
                  fill="none"
                  stroke={inRegion || isTarget ? "#1f3050" : "#a32b37"}
                  strokeWidth={1.4}
                  pointerEvents="none"
                />
              )}
              {unit && (
                <g pointerEvents="none">
                  <circle
                    cx={cell.center.x}
                    cy={cell.center.y - 2}
                    r={7}
                    fill={unit.side === "playerUnits" ? "#3b5b8c" : "#a32b37"}
                    stroke={isSelected ? "#f5f2e8" : "rgba(0,0,0,0.35)"}
                    strokeWidth={isSelected ? 1.6 : 0.6}
                  />
                  <text
                    x={cell.center.x}
                    y={cell.center.y + 1}
                    textAnchor="middle"
                    fontSize={unit.isBoss ? 9 : 8}
                    fill="#ffffff"
                    style={{ userSelect: "none" }}
                  >
                    {unit.isBoss ? "★" : unit.index}
                  </text>
                </g>
              )}
            </g>
          )
        })}
      </svg>
      <div className="mt-1 flex items-center justify-between gap-2 px-1">
        <p className="text-xs text-muted-foreground" aria-live="off">
          {hovered
            ? `第${hovered.y + 1}行 第${hovered.x + 1}列 · ${terrainMeta(grid[hovered.y][hovered.x])?.label ?? "未知地形"} · 高度层 ${standLevelAt(grid, blockLayout, hovered.x, hovered.y)}`
            : "悬停网格查看坐标与地形。Ctrl/⌘+拖动框选区域，滚轮缩放，中/右键拖拽平移。"}
        </p>
        <span className="shrink-0 font-mono text-xs text-muted-foreground">
          {Math.round(zoom * 100)}%{zoom !== 1 ? "" : ""}
          {zoom !== 1 && (
            <button
              type="button"
              className="ml-1 rounded-sm text-xs underline decoration-dotted"
              onClick={() => setZoom(1)}
            >
              重置
            </button>
          )}
        </span>
      </div>
    </div>
  )
}
