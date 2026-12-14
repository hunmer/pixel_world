// Map3DView.tsx — three.js 正交 dimetric 3D 画布：柱地形/植物/建筑/单位/覆盖层。
// 对照 Godot 3D 等距渲染契约（scripts/iso/ 柱地形 + battlefield_renderer 高度语义）：
//   柱高取站立层，单位/植物/建筑落柱顶；
//   拾取 = 对柱体 InstancedMesh raycast（遮挡优先，点侧壁命中该格）；
//   Godot 像素贴图覆盖真实顶面与侧壁，保留烘焙面明暗；图集不可用时回退地形色；
//   象限旋转旋转世界组而非相机，烘焙面明暗不随象限漂移（对齐「视角旋转只动相机」语义）；
//   植物 / 建筑优先用素材库贴图。建筑尺寸按 Three.js 占地投影换算，使用素材的 pivot
//   和四朝向帧，贴图缺失时回退树锥与色块体块。
// 交互：左键绘制、Ctrl 拖拽复制建筑、Ctrl/⌘ 框选、滚轮缩放（70%–1800%）及平移；Q/E/R 控制旋转。

import { useEffect, useMemo, useRef } from "react"
import { canvasCells } from "./workspaceTools"
import { Box3, Matrix4, Mesh, Vector3 } from "three"
import { Map3DCoordinateLayer } from "./map3d/Map3DCoordinateLayer"
import { Map3DRegionHandles } from "./map3d/Map3DRegionHandles"
import { Map3DStatusBar } from "./map3d/Map3DStatusBar"
import { createTorchMarkers } from "./map3d/torchMarkers.mjs"
import type { Map3DViewProps, SceneBundle } from "./map3d/types"
import { useMap3DEntities, useMap3DSpriteAssets } from "./map3d/useMap3DEntities"
import { useMap3DInteraction } from "./map3d/useMap3DInteraction"
import { useMap3DOverlays, useMap3DRegionBox, useMap3DShapePresetPreview, useSelectedFootprint } from "./map3d/useMap3DOverlays"
import { useMap3DPreviewCapture } from "./map3d/useMap3DPreviewCapture"
import { clampZoom, useMap3DScene } from "./map3d/useMap3DScene"
import { useMap3DTerrain, useMap3DTerrainState } from "./map3d/useMap3DTerrain"

export function Map3DView({
  grid,
  blockLayout,
  torches,
  tileOverrides,
  quadrant,
  showCoordinates = false,
  units,
  portraits,
  pickPortraits,
  blockPicking,
  onToggleBlockPicking,
  showHelp,
  onToggleHelp,
  selection,
  targetCell,
  onActivate,
  onSelectBuilding,
  onOpenBuildingActions,
  onToggleScenery,
  selectedSceneryCells,
  selectedBuildingIds,
  onCopyBuilding,
  strokeKeys = null,
  brushPreviewSize = 1,
  bandRect = null,
  regionRect = null,
  regionResize,
  pasteRect = null,
  shapePresetPreview,
  buildingBrush = null,
  buildingMovePreview,
  buildingMoveFootprint,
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
  buildingFocus,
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
    pickPortraits, pickScenery, pickBuildingForMove, buildings, onActivate, onSelectBuilding, onOpenBuildingActions, onCopyBuilding,
    onPointerDownCell, onPointerEnterCell, onToggleScenery,
    onPointerLeaveCell, onRegionSelect, isTerrainShortcutHeld, onClearRegionSelection, onRotate, onPreviewCapture,
    fixedPreviewCamera, placingShape: Boolean(shapePresetPreview), cols, rows,
  })
  const visibleRegionRect = regionDrag ? null : regionRect

  const webglFailed = useMap3DScene({
    bundleRef, containerRef, coordinateLayerRef, regionHandlesRef, gridRef, topListRef, edgePan,
    showCoordinates, hasGrid, fixedPreviewCamera, applyMovementColors, setZoomPct, onPreviewCapture, onRelease, onCancel,
  })
  useMap3DRegionBox(bundleRef, { ...dimensions, regionRect: visibleRegionRect, regionResize })
  useMap3DTerrain(bundleRef, terrain, { ...dimensions, grid, blockLayout, tileOverrides, assetSources, movementCosts, movementPath })
  useEffect(() => {
    const world = bundleRef.current?.world
    if (!world || !hasGrid || !torches?.length) return
    const markers = createTorchMarkers(torches, cols, rows, topListRef.current)
    if (!markers) return
    world.add(markers.group)
    return markers.dispose
  }, [torches, hasGrid, cols, rows, grid, blockLayout, surfaceTop, topListRef])
  useMap3DShapePresetPreview(bundleRef, topListRef, {
    ...dimensions, grid, blockLayout, hovered, shapePresetPreview,
  })
  const { neededSpriteIds, spriteTick } = useMap3DSpriteAssets(bundleRef, { hasGrid, propsList, buildings, buildingBrush, assetSources })
  const occupied = useMemo(() => selectedBuildingIds && !buildingMoveFootprint
    ? (buildings ?? []).filter(b => b.instanceId && selectedBuildingIds.has(b.instanceId)).flatMap(canvasCells)
    : [], [buildings, selectedBuildingIds, buildingMoveFootprint])
  useSelectedFootprint(bundleRef, topListRef, occupied, { ...dimensions, grid, blockLayout })
  useMap3DOverlays(bundleRef, topListRef, {
    ...dimensions, hovered, buildingBrush, plantBrush, brushPreviewSize, strokeKeys,
    bandRect: regionDrag ?? bandRect, regionRect: visibleRegionRect, pasteRect, grid, blockLayout, selectedSceneryCells,
    buildingMoveFootprint,
  })
  useMap3DEntities(bundleRef, interactionRef, {
    ...dimensions, grid, blockLayout, quadrant, propsList, buildings, buildingBrush, assetSources, units, portraits, selection,
    targetCell, selectedBuildingIds, columnTop, flatColor, spriteTick, preserveRotationCenter: Boolean(onRotate), hovered,
    buildingDragPreview: copyPreview ? [copyPreview] : buildingMovePreview,
  })
  useEffect(() => {
    const bundle = bundleRef.current
    if (!buildingFocus || !bundle) return
    const { buildingsGroup, camera, world, panOffset, basePosition } = bundle
    world.updateMatrixWorld(true)
    camera.updateMatrixWorld(true)
    const bounds = new Box3()
    const cameraTransform = new Matrix4()
    for (const mesh of buildingsGroup.children) {
      if (!(mesh instanceof Mesh) || mesh.userData.cell?.instanceId !== buildingFocus.instanceId) continue
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
      const box = mesh.geometry.boundingBox
      if (box) {
        cameraTransform.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld)
        bounds.union(box.clone().applyMatrix4(cameraTransform))
      }
    }
    if (bounds.isEmpty()) return
    const size = bounds.getSize(new Vector3())
    camera.zoom = clampZoom(Math.min(
      (camera.right - camera.left) / Math.max(5, size.x * 1.8),
      (camera.top - camera.bottom) / Math.max(5, size.y * 1.8),
    ))
    edgePan.current.set(0, 0)
    panOffset.copy(camera.localToWorld(bounds.getCenter(new Vector3())))
    camera.position.copy(basePosition).add(panOffset)
    camera.lookAt(panOffset)
    camera.updateProjectionMatrix()
    setZoomPct(Math.round(camera.zoom * 100))
  }, [buildingFocus, edgePan, setZoomPct])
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
      <div
        ref={containerRef}
        role="group"
        aria-label="战场 3D 等距视图；鼠标靠边或空格+拖动平移，Q/E 旋转，R 重置旋转"
        tabIndex={0}
        className="relative h-[420px] w-full select-none overflow-hidden rounded-lg md:h-[480px] lg:min-h-0 lg:flex-1"
        style={{
          ...(onPreviewCapture ? { width: "100%", height: "100%" } : {}),
          cursor: spacePan ? (isPanning ? "grabbing" : "grab") : shapePresetPreview ? "crosshair" : undefined,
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
        {occupied.length > 0 && (
          <div className="pointer-events-none absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full bg-slate-950/85 px-3 py-1.5 text-xs font-medium text-white">
            <span className="size-2.5 rotate-45 rounded-[2px] bg-[#06e3ce]" />
            建筑占地 {occupied.length} 格
          </div>
        )}
        {regionDrag && (
          <p className="pointer-events-none absolute left-3 top-2 z-10 rounded bg-card/90 px-2 py-1 text-xs text-muted-foreground">
            框选中：{regionDrag.width}×{regionDrag.height}
          </p>
        )}
        {visibleRegionRect && regionResize?.interactive && (
          <Map3DRegionHandles
            handlesRef={regionHandlesRef}
            containerRef={containerRef}
            bundleRef={bundleRef}
            rect={visibleRegionRect}
            resize={regionResize}
            cols={cols}
            rows={rows}
            quadrant={quadrant}
          />
        )}
        <Map3DCoordinateLayer layerRef={coordinateLayerRef} showCoordinates={showCoordinates} cols={cols} rows={rows} />
      </div>
      <Map3DStatusBar
        quadrant={quadrant}
        cols={cols}
        rows={rows}
        grid={grid}
        blockLayout={blockLayout}
        regionRect={regionRect}
        regionResize={regionResize}
        hovered={hovered}
        blockPicking={blockPicking}
        onToggleBlockPicking={onToggleBlockPicking}
        showHelp={showHelp}
        onToggleHelp={onToggleHelp}
        zoomPct={zoomPct}
        resetView={resetView}
      />
    </div>
  )
}
