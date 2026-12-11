import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react"
import { cn } from "@/lib/utils"
import { sideLabel, unitLabel } from "./documentView"
import { brushRect, rectContains } from "./regionOps.mjs"
import type { Rect } from "./regionOps.mjs"
import { RegionCornerHandles } from "./RegionCornerHandles"
import type { RegionResize } from "./regionResize"
import { terrainMeta } from "./terrain"
import terrainAtlas from "./terrain-atlas.json"
import { loadTerrainFaces } from "./terrainOverrides"
import { terrainTileStyle } from "./terrainThumbnail"
import type { SceneAssetSource } from "./sceneBillboard.mjs"
import { terrainPreviewAssetIds, type TileLayerStacks } from "./tileLayerPreview"
import type { CanvasBuildingFootprint, UnitSide, UnitView } from "./types"
import { UnitPortrait, type UnitPortraits } from "./unitPortraits"
import { buildingAtCell } from "./workspaceTools"

interface MapGridViewProps {
  grid: string[][]
  tileLayerStacks?: TileLayerStacks
  assetSources?: ReadonlyMap<string, SceneAssetSource>
  units: UnitView[]
  portraits: UnitPortraits
  selection: { side: UnitSide; index: number } | null
  targetCell: [number, number] | null
  showCoordinates?: boolean
  onActivate: (x: number, y: number, fromKeyboard?: boolean) => void
  onSelectBuilding?: (instanceId: string) => void
  // 笔刷/区域扩展（可选，缺省保持纯点击行为）：
  strokeKeys?: readonly string[] | null
  brushPreviewSize?: number
  bandRect?: Rect | null
  regionRect?: Rect | null
  regionResize?: RegionResize
  pasteRect?: { rect: Rect; valid: boolean } | null
  moveRegionWithArrows?: boolean
  pickBuildingForMove?: boolean
  placementFootprint?: { w: number; h: number } | null
  plants?: ReadonlyArray<CellPosition>
  buildings?: ReadonlyArray<CanvasBuildingFootprint & { opacity?: number }>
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
  opacity?: number
}

const EMPTY_OVERRIDES = new Map<string, string>()

function useTileLayerImages(stacks: TileLayerStacks | undefined, assetSources: MapGridViewProps["assetSources"]) {
  const [images, setImages] = useState<ReadonlyMap<string, string>>(() => new Map())
  const cache = useRef(new WeakMap<SceneAssetSource, Promise<string | null>>())
  const assetIds = useMemo(() => JSON.stringify(terrainPreviewAssetIds(EMPTY_OVERRIDES, stacks)), [stacks])
  useEffect(() => {
    let cancelled = false
    const size = terrainAtlas.tileSize
    const sources = (JSON.parse(assetIds) as string[]).flatMap((id) => {
      const source = assetSources?.get(id)
      return source ? [{ id, source }] : []
    })
    void Promise.all(sources.map(async ({ id, source }) => {
      let pending = cache.current.get(source)
      if (!pending) {
        pending = loadTerrainFaces(source, size).then((faces) => {
          if (!faces) return null
          const canvas = document.createElement("canvas")
          canvas.width = canvas.height = size
          const context = canvas.getContext("2d")
          if (!context) return null
          context.putImageData(faces, 0, 0, 0, 0, size, size)
          return canvas.toDataURL()
        })
        cache.current.set(source, pending)
      }
      try {
        const image = await pending
        return image ? [[id, image] as const] : []
      } catch (error) {
        cache.current.delete(source)
        console.warn(`[MapGridView] 方块贴图加载失败：${id}`, error)
        return []
      }
    })).then((results) => {
      if (!cancelled) setImages(new Map(results.flat()))
    })
    return () => { cancelled = true }
  }, [assetIds, assetSources])
  return images
}

function addMarkerOpacity(previous: number | undefined, opacity = 1): number {
  return opacity + (previous ?? 0) * (1 - opacity)
}

export function MapGridView({
  grid,
  tileLayerStacks,
  assetSources,
  units,
  portraits,
  selection,
  targetCell,
  showCoordinates = false,
  onActivate,
  onSelectBuilding,
  strokeKeys = null,
  brushPreviewSize = 1,
  bandRect = null,
  regionRect = null,
  regionResize,
  pasteRect = null,
  moveRegionWithArrows = false,
  pickBuildingForMove = false,
  placementFootprint = null,
  plants,
  buildings,
  movementCosts,
  movementPath,
  onPointerDownCell,
  onPointerEnterCell,
  onPointerLeaveCell,
  onRegionSelect,
  isTerrainShortcutHeld,
  onClearRegionSelection,
}: MapGridViewProps) {
  const tileImages = useTileLayerImages(tileLayerStacks, assetSources)
  const [focused, setFocused] = useState<CellPosition>({ x: 0, y: 0 })
  const [hovered, setHovered] = useState<CellPosition | null>(null)
  const brushPreview = hovered && brushPreviewSize > 1
    ? brushRect(hovered.x, hovered.y, brushPreviewSize)
    : null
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
  const previewRect = hovered && placementFootprint &&
    hovered.x + placementFootprint.w <= cols && hovered.y + placementFootprint.h <= rows
    ? { ...hovered, width: placementFootprint.w, height: placementFootprint.h }
    : null
  const sceneryByCell = useMemo(() => {
    const cells = new Map<string, { plant?: number; building?: number }>()
    for (const plant of plants ?? []) {
      const key = `${plant.x},${plant.y}`
      cells.set(key, { plant: addMarkerOpacity(cells.get(key)?.plant, plant.opacity) })
    }
    for (const building of buildings ?? []) {
      for (let y = building.y; y < building.y + building.h; y += 1) {
        for (let x = building.x; x < building.x + building.w; x += 1) {
          const key = `${x},${y}`
          const current = cells.get(key)
          cells.set(key, { ...current, building: addMarkerOpacity(current?.building, building.opacity) })
        }
      }
    }
    return cells
  }, [plants, buildings])

  useEffect(() => {
    function endDrag(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0) return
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
    function cancelDrag(event: PointerEvent) {
      if (!event.isPrimary) return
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
    if (!event.isPrimary || event.button !== 0) return
    suppressClickRef.current = false
    if ((event.ctrlKey && !isTerrainShortcutHeld?.()) || event.metaKey) {
      regionDragStartRef.current = { x, y }
      regionDragRef.current = { x, y, width: 1, height: 1 }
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

  return (
    <div
      className="overflow-auto rounded-lg border bg-card p-2 lg:h-full"
      onDoubleClick={(event) => {
        event.preventDefault()
        regionDragStartRef.current = null
        regionDragRef.current = null
        draggingRef.current = false
        setRegionDrag(null)
        onClearRegionSelection?.()
      }}
    >
      {regionDrag && <p className="mb-1 px-1 text-xs text-muted-foreground">框选中：{regionDrag.width}×{regionDrag.height}</p>}
      <div
        role="grid"
        aria-label="战场网格"
        aria-rowcount={rows}
        aria-colcount={cols}
        className="relative inline-grid gap-px rounded-[4px] bg-border"
        style={{
          gridTemplateColumns: showCoordinates
            ? `24px repeat(${cols}, minmax(22px, 44px)) 24px`
            : `repeat(${cols}, minmax(22px, 44px))`,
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
              const inBrushPreview = brushPreview !== null && rectContains(brushPreview, x, y)
               const scenery = sceneryByCell.get(key)
               const sceneryLabel = scenery?.building !== undefined
                 ? scenery.plant === undefined ? "建筑" : "建筑、植物"
                 : scenery ? "植物" : ""
               const markerOpacity = scenery?.building ?? scenery?.plant
              const label = `第${y + 1}行第${x + 1}列 ${meta?.label ?? `未知地形 ${cell}`}${
                unit ? `，${sideLabel(unit.side)} ${unitLabel(unit)}` : ""
               }${sceneryLabel ? `，${sceneryLabel}` : ""}`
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
                     event.preventDefault()
                     const building = buildingAtCell(buildings, x, y)
                     if (building?.instanceId && onSelectBuilding) onSelectBuilding(building.instanceId)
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
                  style={terrainTileStyle(cell)}
                >
                  {tileLayerStacks?.get(key)?.map(({ assetId, opacity }, index) => {
                    const image = tileImages.get(assetId)
                    return image && opacity > 0 ? (
                      <span
                        key={index}
                        className="pointer-events-none absolute inset-0 rounded-[2px]"
                        style={{ backgroundImage: `url(${image})`, backgroundSize: "100% 100%", imageRendering: "pixelated", opacity }}
                        aria-hidden
                      />
                    ) : null
                  })}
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
                  {scenery && (
                    <span className="pointer-events-none absolute inset-0.5 rounded-[2px] border border-white/80 bg-black/25" style={{ opacity: markerOpacity }} aria-hidden>
                      <span className="absolute bottom-0.5 right-0.5 text-white">{scenery.building !== undefined ? "建" : "植"}</span>
                    </span>
                  )}
                  {scenery?.building !== undefined && scenery.building < 1 && scenery.plant !== undefined && (
                    <span className="pointer-events-none absolute bottom-1 left-1 text-white" style={{ opacity: scenery.plant }} aria-hidden>植</span>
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
      <p className="mt-1 px-1 text-xs text-muted-foreground" aria-live="off">
        {hovered
          ? `第${hovered.y + 1}行 第${hovered.x + 1}列 · ${terrainMeta(grid[hovered.y][hovered.x])?.label ?? "未知地形"}${units.find((u) => u.x === hovered.x && u.y === hovered.y) ? " · 有单位" : ""}`
          : "悬停网格查看坐标与地形。Ctrl/⌘+拖动框选区域。"}
        {regionRect && regionResize && ` · 选区 ${regionRect.width}×${regionRect.height} · Z ${regionResize.low}–${regionResize.high}`}
      </p>
    </div>
  )
}
