// Map3DView.tsx — three.js 正交 dimetric 3D 画布：柱地形/植物/建筑/单位/覆盖层。
// 对照 Godot 3D 等距渲染契约（scripts/iso/ 柱地形 + battlefield_renderer 高度语义）：
//   柱高取站立层，单位/植物/建筑落柱顶；
//   拾取 = 对柱体 InstancedMesh raycast（遮挡优先，点侧壁命中该格）；
//   Godot 像素贴图覆盖真实顶面与侧壁，保留烘焙面明暗；图集不可用时回退地形色；
//   象限旋转旋转世界组而非相机，烘焙面明暗不随象限漂移（对齐「视角旋转只动相机」语义）；
//   植物 / 建筑优先用素材库贴图。建筑尺寸按 Three.js 占地投影换算，使用素材的 pivot
//   和四朝向帧，贴图缺失时回退树锥与色块体块。
// 交互：左键绘制、Ctrl 拖拽复制建筑、Ctrl/⌘ 框选、滚轮缩放及平移；Q/E/R 控制旋转。

import { useRef } from "react"
import { Pipette } from "lucide-react"
import { Button } from "@/components/ui/button"
import { LEVEL_HEIGHT_3D as LEVEL, standLevelAt } from "./isoProjection.mjs"
import { RegionCornerHandles } from "./RegionCornerHandles"
import { terrainMeta } from "./terrain"
import { PITCH_COS, PITCH_SIN, YAW } from "./map3d/geometry"
import type { Map3DViewProps, SceneBundle } from "./map3d/types"
import { useMap3DEntities, useMap3DSpriteAssets } from "./map3d/useMap3DEntities"
import { useMap3DInteraction } from "./map3d/useMap3DInteraction"
import { useMap3DOverlays, useMap3DRegionBox } from "./map3d/useMap3DOverlays"
import { useMap3DPreviewCapture } from "./map3d/useMap3DPreviewCapture"
import { useMap3DScene } from "./map3d/useMap3DScene"
import { useMap3DTerrain, useMap3DTerrainState } from "./map3d/useMap3DTerrain"

export function Map3DView({
  grid,
  blockLayout,
  tileOverrides,
  quadrant,
  showCoordinates = false,
  units,
  portraits,
  pickPortraits,
  blockPicking,
  onToggleBlockPicking,
  selection,
  targetCell,
  onActivate,
  onSelectBuilding,
  onCopyBuilding,
  strokeKeys = null,
  brushPreviewSize = 1,
  bandRect = null,
  regionRect = null,
  regionResize,
  pasteRect = null,
  buildingBrush = null,
  buildingMovePreview = null,
  pickBuildingForMove = false,
  plantBrush = false,
  pickScenery = false,
  movementCosts,
  movementPath,
  onPointerDownCell,
  onPointerEnterCell,
  onPointerLeaveCell,
  onRegionSelect,
  isTerrainShortcutHeld,
  onClearRegionSelection,
  onRotate,
  propsList,
  buildings,
  assetSources,
  onPreviewCapture,
  previewCaptureOptions,
  flatColor = false,
}: Map3DViewProps) {
  const fixedPreviewCamera = Boolean(previewCaptureOptions?.region || previewCaptureOptions?.crop)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const coordinateLayerRef = useRef<HTMLDivElement | null>(null)
  const regionHandlesRef = useRef<HTMLDivElement | null>(null)
  const bundleRef = useRef<SceneBundle | null>(null)

  const rows = grid.length
  const cols = rows > 0 ? grid[0].length : 0
  const hasGrid = rows > 0 && cols > 0

  const dimensions = { rows, cols, hasGrid }

  const terrain = useMap3DTerrainState(bundleRef, { grid, blockLayout, tileOverrides, movementCosts, movementPath, flatColor })
  const { gridRef, cellListRef, topListRef, columnTop, surfaceTop, applyMovementColors } = terrain
  const {
    hovered, zoomPct, regionDrag, copyPreview, spacePan, isPanning, edgePan, interactionRef,
    setZoomPct, resetView, onRelease, onCancel,
    handleKeyDown, handlePointerDown, handlePointerMove, handlePointerUp,
    handleLostPointerCapture, handlePointerLeave, handleDoubleClick,
  } = useMap3DInteraction(bundleRef, cellListRef, topListRef, {
    pickPortraits, pickScenery, pickBuildingForMove, buildings, onActivate, onSelectBuilding, onCopyBuilding,
    onPointerDownCell, onPointerEnterCell,
    onPointerLeaveCell, onRegionSelect, isTerrainShortcutHeld, onClearRegionSelection, onRotate, onPreviewCapture,
    fixedPreviewCamera, cols, rows,
  })

  const webglFailed = useMap3DScene({
    bundleRef, containerRef, coordinateLayerRef, regionHandlesRef, gridRef, topListRef, edgePan,
    showCoordinates, hasGrid, fixedPreviewCamera, applyMovementColors, setZoomPct, onPreviewCapture, onRelease, onCancel,
  })
  useMap3DRegionBox(bundleRef, { ...dimensions, regionRect, regionResize })
  useMap3DTerrain(bundleRef, terrain, { ...dimensions, grid, blockLayout, tileOverrides, assetSources, movementCosts, movementPath })
  const { neededSpriteIds, spriteTick } = useMap3DSpriteAssets(bundleRef, { hasGrid, propsList, buildings, buildingBrush, assetSources })
  useMap3DOverlays(bundleRef, topListRef, {
    ...dimensions, hovered, buildingBrush, plantBrush, brushPreviewSize, strokeKeys, bandRect, regionRect, pasteRect, grid, blockLayout,
  })
  useMap3DEntities(bundleRef, interactionRef, {
    ...dimensions, grid, blockLayout, quadrant, propsList, buildings, buildingBrush, assetSources, units, portraits, selection,
    targetCell, columnTop, flatColor, spriteTick, preserveRotationCenter: Boolean(onRotate), hovered,
    buildingDragPreview: copyPreview ?? buildingMovePreview,
  })
  useMap3DPreviewCapture(bundleRef, topListRef, {
    ...dimensions, onPreviewCapture, previewCaptureOptions, tileOverrides, buildings, propsList, blockLayout,
    neededSpriteIds, fixedPreviewCamera, surfaceTop, flatColor,
  })

  if (webglFailed) {
    return (
      <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
        当前浏览器无法创建 WebGL 上下文，3D 视图不可用；请切回俯视或等距视图。
      </p>
    )
  }
  if (rows === 0 || cols === 0) {
    return <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">该地图没有可显示的网格。</p>
  }

  return (
    <div className="flex min-h-0 flex-col rounded-lg border bg-card lg:h-full">
      {regionDrag && (
        <p className="shrink-0 px-3 pt-2 text-xs text-muted-foreground">
          框选中：{regionDrag.width}×{regionDrag.height}
        </p>
      )}
      <div
        ref={containerRef}
        role="group"
        aria-label="战场 3D 等距视图；鼠标靠边或空格+拖动平移，Q/E 旋转，R 重置旋转"
        tabIndex={0}
        className="relative h-[420px] w-full select-none overflow-hidden rounded-lg md:h-[480px] lg:min-h-0 lg:flex-1"
        style={{
          ...(onPreviewCapture ? { width: "100%", height: "100%" } : {}),
          cursor: spacePan ? (isPanning ? "grabbing" : "grab") : undefined,
        }}
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onLostPointerCapture={handleLostPointerCapture}
        onPointerLeave={handlePointerLeave}
        onDoubleClick={handleDoubleClick}
        onContextMenu={(event) => event.preventDefault()}
      >
        {regionRect && regionResize?.interactive && (
          <div ref={regionHandlesRef} className="pointer-events-none absolute inset-0 z-20">
            <RegionCornerHandles
              key={regionResize.selectionId}
              rect={regionRect}
              resize={regionResize}
              cols={cols}
              rows={rows}
              getProjection={() => {
                const camera = bundleRef.current?.camera
                const width = containerRef.current?.clientWidth ?? 0
                const pixelsPerUnit = camera && width ? width * camera.zoom / (camera.right - camera.left) : 20
                const turn = quadrant * Math.PI / 2 - YAW
                const cos = Math.cos(turn) * pixelsPerUnit
                const sin = Math.sin(turn) * pixelsPerUnit
                return {
                  xAxis: { x: cos, y: -sin * PITCH_SIN },
                  depthAxis: { x: sin, y: cos * PITCH_SIN },
                  pixelsPerLevel: pixelsPerUnit * LEVEL * PITCH_COS,
                }
              }}
            />
          </div>
        )}
        <div
          ref={coordinateLayerRef}
          aria-hidden={!showCoordinates}
          hidden={!showCoordinates}
          className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
        >
          {showCoordinates && (
            <>
              {Array.from({ length: cols }, (_, x) => (
                <span
                  key={`x-near-${x}`}
                  data-axis="x"
                  data-edge="near"
                  data-index={x}
                  className="absolute -translate-x-1/2 -translate-y-1/2 rounded bg-card/90 px-1 text-[10px] font-medium text-muted-foreground shadow-sm"
                >
                  X{x + 1}
                </span>
              ))}
              {Array.from({ length: cols }, (_, x) => (
                <span
                  key={`x-far-${x}`}
                  data-axis="x"
                  data-edge="far"
                  data-index={x}
                  className="absolute -translate-x-1/2 -translate-y-1/2 rounded bg-card/90 px-1 text-[10px] font-medium text-muted-foreground shadow-sm"
                >
                  X{x + 1}
                </span>
              ))}
              {Array.from({ length: rows }, (_, y) => (
                <span
                  key={`y-near-${y}`}
                  data-axis="y"
                  data-edge="near"
                  data-index={y}
                  className="absolute -translate-x-1/2 -translate-y-1/2 rounded bg-card/90 px-1 text-[10px] font-medium text-muted-foreground shadow-sm"
                >
                  Y{y + 1}
                </span>
              ))}
              {Array.from({ length: rows }, (_, y) => (
                <span
                  key={`y-far-${y}`}
                  data-axis="y"
                  data-edge="far"
                  data-index={y}
                  className="absolute -translate-x-1/2 -translate-y-1/2 rounded bg-card/90 px-1 text-[10px] font-medium text-muted-foreground shadow-sm"
                >
                  Y{y + 1}
                </span>
              ))}
            </>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-2 border-t px-3 py-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-live="off">
          <span>旋转角度 {quadrant * 90}°</span>
          <span>面积 {cols} × {rows} 格（{rows * cols} 格²）</span>
          <span>方块数 {rows * cols}</span>
          {regionRect && regionResize && (
            <span>选区 {regionRect.width}×{regionRect.height} · Z {regionResize.low}–{regionResize.high}</span>
          )}
          {hovered && (
            <span>
              第{hovered.y + 1}行 第{hovered.x + 1}列 · {terrainMeta(grid[hovered.y][hovered.x])?.label ?? "未知地形"} · 高度层 {standLevelAt(grid, blockLayout, hovered.x, hovered.y)}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onToggleBlockPicking && (
            <Button
              type="button"
              size="icon-xs"
              variant={blockPicking ? "secondary" : "ghost"}
              aria-label="吸取方块"
              aria-pressed={blockPicking}
              aria-keyshortcuts="Alt"
              title="吸取方块（Alt）"
              onClick={onToggleBlockPicking}
            >
              <Pipette aria-hidden />
            </Button>
          )}
          <span className="font-mono text-xs text-muted-foreground">
            {zoomPct}%
            {zoomPct !== 100 && (
              <button
                type="button"
                className="ml-1 rounded-sm text-xs underline decoration-dotted"
                onClick={resetView}
              >
                重置
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  )
}
