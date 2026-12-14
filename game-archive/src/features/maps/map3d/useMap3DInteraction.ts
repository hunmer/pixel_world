import { useCallback, useEffect, useRef, useState, type RefObject } from "react"
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  MouseEvent as ReactMouseEvent,
} from "react"
import * as THREE from "three"
import type { Rect } from "../regionOps.mjs"
import { buildingAtCell, buildingContainsCell, canvasCells } from "../workspaceTools"
import { regionFootprintDragSteps, roundDragSteps } from "../regionResize"
import { cellKeyOf, dragProjection } from "./geometry"
import { canEdgePan } from "./edgePan.mjs"
import { portraitUvCenter, updateBuildingHover, visibleSceneryHit } from "./entityVisuals"
import type { BuildingView, Cell, GridDimensions, InteractionState, Map3DViewProps, SceneBundle, SceneRef } from "./types"
import type { CanvasPlant, SceneryTarget } from "../types"

const EDGE_PAN_MARGIN = 28

type InteractionOptions = Pick<Map3DViewProps, "pickPortraits" | "pickScenery" | "pickBuildingForMove" | "buildings" | "onActivate" |
  "onSelectBuilding" | "onOpenBuildingActions" | "onToggleScenery" | "onCopyBuilding" | "onPointerDownCell" | "onPointerEnterCell" | "onPointerLeaveCell" |
  "onRegionSelect" | "isTerrainShortcutHeld" | "onClearRegionSelection" | "onRotate" | "onPreviewCapture"> &
  Pick<GridDimensions, "rows" | "cols"> & { fixedPreviewCamera: boolean; placingShape: boolean }

export function useMap3DInteraction(
  bundleRef: SceneRef,
  cellListRef: RefObject<Cell[]>,
  topListRef: RefObject<number[]>,
  {
    pickPortraits, pickScenery, pickBuildingForMove, buildings, onActivate, onSelectBuilding, onOpenBuildingActions, onCopyBuilding,
    onPointerDownCell, onPointerEnterCell, onToggleScenery,
    onPointerLeaveCell, onRegionSelect, isTerrainShortcutHeld, onClearRegionSelection, onRotate, onPreviewCapture,
    fixedPreviewCamera, placingShape, cols, rows,
  }: InteractionOptions,
) {
  const [hovered, setHovered] = useState<Cell | null>(null)
  const [zoomPct, setZoomPct] = useState(100)
  const [regionDrag, setRegionDrag] = useState<Rect | null>(null)
  const moveAxis = useRef<{
    cell: Cell
    lastY: number
    levels: number
    anchor?: { clientX: number; clientY: number; cell: Cell }
  } | null>(null)
  const [copyPreview, setCopyPreview] = useState<BuildingView | null>(null)
  const buildingCopy = useRef<{
    pointerId: number
    source: BuildingView
    startX: number
    startY: number
    moved: boolean
    offsetX: number
    offsetY: number
  } | null>(null)
  const sceneryClick = useRef<{ target: SceneryTarget; x: number; y: number } | null>(null)
  const [spacePan, setSpacePan] = useState(false)
  const [isPanning, setIsPanning] = useState(false)
  const edgePan = useRef(new THREE.Vector2())
  const interactionRef = useRef<InteractionState>({
    dragging: false,
    suppressClick: false,
    downCell: null,
    downBuildingId: null,
    downPoint: null,
    lastCellKey: null,
    regionStart: null,
    regionRect: null,
    pan: null,
  })
  const onActivateRef = useRef(onActivate)
  onActivateRef.current = onActivate
  const placingShapeRef = useRef(placingShape)
  placingShapeRef.current = placingShape
  const onSelectBuildingRef = useRef(onSelectBuilding)
  onSelectBuildingRef.current = onSelectBuilding
  const onRegionSelectRef = useRef(onRegionSelect)
  onRegionSelectRef.current = onRegionSelect
  const onToggleSceneryRef = useRef(onToggleScenery)
  onToggleSceneryRef.current = onToggleScenery

  useEffect(() => {
    function releaseSpace() {
      setSpacePan(false)
    }
    function onBlur() {
      releaseSpace()
      edgePan.current.set(0, 0)
      buildingCopy.current = null
      sceneryClick.current = null
      setCopyPreview(null)
      interactionRef.current.regionStart = null
      interactionRef.current.regionRect = null
      setRegionDrag(null)
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.code === "Space") releaseSpace()
    }
    window.addEventListener("keyup", onKeyUp)
    window.addEventListener("blur", onBlur)
    return () => {
      window.removeEventListener("keyup", onKeyUp)
      window.removeEventListener("blur", onBlur)
    }
  }, [])

  function onRelease(event: PointerEvent) {
    if (!event.isPrimary) return
    const state = interactionRef.current
    state.pan = null
    setIsPanning(false)
    if (event.button !== 0) return
    const click = sceneryClick.current
    sceneryClick.current = null
    if (click) {
      const start = state.regionStart
      const withinClickDistance = Math.hypot(event.clientX - click.x, event.clientY - click.y) < 4
      const end = !withinClickDistance && start ? cellFromPointer(event.clientX, event.clientY, false) : null
      state.regionStart = null
      state.regionRect = null
      setRegionDrag(null)
      if (withinClickDistance || (start && end && start.x === end.x && start.y === end.y)) {
        onToggleSceneryRef.current?.(click.target)
      }
      return
    }
    if (state.regionStart) {
      state.regionStart = null
      const rect = state.regionRect
      state.regionRect = null
      setRegionDrag(null)
      if (rect && onRegionSelectRef.current) onRegionSelectRef.current(rect)
      state.suppressClick = true
    }
    if (state.dragging) {
      if (!state.suppressClick && state.downCell) {
        const { x, y } = state.downCell
        if (placingShapeRef.current) {
          const bounds = bundleRef.current?.renderer.domElement.getBoundingClientRect()
          const inside = bounds && event.clientX >= bounds.left && event.clientX < bounds.right &&
            event.clientY >= bounds.top && event.clientY < bounds.bottom
          const end = inside ? cellFromPointer(event.clientX, event.clientY, false) : null
          if (end?.x === x && end.y === y) onActivateRef.current(x, y)
        } else if (state.downBuildingId) onSelectBuildingRef.current?.(state.downBuildingId)
        else onActivateRef.current(x, y)
      }
      state.dragging = false
      state.suppressClick = false
      state.downCell = null
      state.downBuildingId = null
      state.downPoint = null
      state.lastCellKey = null
    }
  }
  function onCancel(event: PointerEvent) {
    if (!event.isPrimary) return
    sceneryClick.current = null
    edgePan.current.set(0, 0)
    if (buildingCopy.current?.pointerId === event.pointerId) {
      buildingCopy.current = null
      setCopyPreview(null)
    }
    const state = interactionRef.current
    state.regionStart = null
    state.regionRect = null
    state.dragging = false
    state.suppressClick = false
    state.downCell = null
    state.downBuildingId = null
    state.downPoint = null
    state.lastCellKey = null
    state.pan = null
    setIsPanning(false)
    setRegionDrag(null)
  }

  /** 指针 → 文档格。选取头像和擦除素材可直接命中可见贴图。 */
  const cellFromPointer = useCallback(
    (clientX: number, clientY: number, includeEntities: boolean): { x: number; y: number } | null => {
      const bundle = bundleRef.current
      if (!bundle || !bundle.terrain) return null
      const canvas = bundle.renderer.domElement
      const rect = canvas.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return null
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      )
      bundle.raycaster.setFromCamera(ndc, bundle.camera)
      const hits = bundle.raycaster.intersectObject(bundle.terrain, false)
      if (includeEntities && pickPortraits) {
        for (const hit of bundle.raycaster.intersectObjects(bundle.unitsGroup.children, false)) {
          if (hits[0] && hits[0].distance < hit.distance) break
          // Sprite raycast 返回矩形命中，过滤透明边角。
          if (hit.uv && hit.uv.distanceToSquared(portraitUvCenter) > 0.25) continue
          return hit.object.userData.cell as { x: number; y: number }
        }
      }
      if (includeEntities && pickScenery) {
        const scenery = [...bundle.trees.children, ...bundle.buildingsGroup.children]
        for (const hit of bundle.raycaster.intersectObjects(scenery, false)) {
          if (hits[0] && hits[0].distance < hit.distance) break
          if (visibleSceneryHit(hit)) return hit.object.userData.cell as { x: number; y: number }
        }
      }
      for (const hit of hits) {
        const id = hit.instanceId
        if (id === undefined || id < 0 || id >= cellListRef.current.length) continue
        return cellListRef.current[id]
      }
      return null
    },
    [pickPortraits, pickScenery],
  )

  function sceneryFromPointer(bundle: SceneBundle, clientX: number, clientY: number): THREE.Object3D | null {
    if (!bundle.terrain) return null
    const canvas = bundle.renderer.domElement
    const rect = canvas.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    )
    bundle.raycaster.setFromCamera(ndc, bundle.camera)
    const terrainHit = bundle.raycaster.intersectObject(bundle.terrain, false)[0]
    const objects = [...bundle.trees.children, ...bundle.buildingsGroup.children]
    for (const hit of bundle.raycaster.intersectObjects(objects, false)) {
      if (terrainHit && terrainHit.distance < hit.distance) break
      if (visibleSceneryHit(hit)) return hit.object
    }
    return null
  }

  function buildingFromPointer(bundle: SceneBundle, clientX: number, clientY: number): BuildingView | null {
    const object = sceneryFromPointer(bundle, clientX, clientY)
    const building = object?.parent === bundle.buildingsGroup ? object.userData.cell as BuildingView : null
    return building?.locked ? null : building
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" && buildingCopy.current) {
      event.preventDefault()
      event.stopPropagation()
      buildingCopy.current = null
      setCopyPreview(null)
      return
    }
    if (event.code === "Space") {
      event.preventDefault()
      setSpacePan(true)
      return
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const direction = event.key.toLowerCase() === "q"
      ? "counterclockwise"
      : event.key.toLowerCase() === "e"
        ? "clockwise"
        : event.key.toLowerCase() === "r"
          ? "reset"
          : null
    if (!direction || !onRotate) return
    event.preventDefault()
    onRotate(direction)
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!event.isPrimary) return
    edgePan.current.set(0, 0)
    event.currentTarget.focus({ preventScroll: true })
    const bundle = bundleRef.current
    const state = interactionRef.current
    if (event.button === 1 || event.button === 2 || (event.button === 0 && spacePan)) {
      event.preventDefault()
      if (placingShape) setHovered(null)
      if (bundle) {
        state.pan = { x: event.clientX, y: event.clientY, offset: bundle.panOffset.clone() }
        setIsPanning(true)
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }
    if (event.button !== 0) return
    sceneryClick.current = null
    state.suppressClick = false
    state.downBuildingId = null
    const ctrlSelect = event.ctrlKey && !isTerrainShortcutHeld?.()
    const regionModifier = !placingShape && (ctrlSelect || event.metaKey)
    const cell = cellFromPointer(event.clientX, event.clientY, !regionModifier)
    if (regionModifier) {
      const scenery = ctrlSelect && bundle && (onCopyBuilding || onToggleScenery)
        ? sceneryFromPointer(bundle, event.clientX, event.clientY)
        : null
      const hitBuilding = scenery && scenery.parent === bundle?.buildingsGroup ? scenery.userData.cell as BuildingView : null
      const source = hitBuilding?.locked ? null : hitBuilding
      const plant = scenery && scenery.parent === bundle?.trees ? (scenery.userData.cell as CanvasPlant).documentProp : undefined
      const footprintBuilding = !scenery && ctrlSelect && onToggleScenery && cell ? buildingAtCell(buildings, cell.x, cell.y) : undefined
      const instanceId = source?.instanceId ?? footprintBuilding?.instanceId
      const target: SceneryTarget | null = instanceId ? { kind: "building", instanceId }
        : plant ? { kind: "plant", plant } : null
      if (target && onToggleScenery) sceneryClick.current = { target, x: event.clientX, y: event.clientY }
      if (source?.instanceId && onCopyBuilding) {
        const grabbedCell = cell && buildingContainsCell(source, cell.x, cell.y)
          ? cell : source
        buildingCopy.current = {
          pointerId: event.pointerId, source,
          startX: event.clientX, startY: event.clientY, moved: false,
          offsetX: grabbedCell.x - source.x, offsetY: grabbedCell.y - source.y,
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        setHovered(null)
        if (bundle) {
          bundle.hoverBox.visible = false
          updateBuildingHover(bundle, null)
        }
        return
      }
      state.regionStart = cell
      state.regionRect = cell && !sceneryClick.current ? { x: cell.x, y: cell.y, width: 1, height: 1 } : null
      setRegionDrag(state.regionRect)
      return
    }
    const clickedBuilding = bundle && (onSelectBuildingRef.current || pickBuildingForMove)
      ? buildingFromPointer(bundle, event.clientX, event.clientY)
      : null
    const dragBuilding = pickBuildingForMove
      ? clickedBuilding ?? (cell ? buildingAtCell(buildings, cell.x, cell.y) : undefined)
      : undefined
    // 点到屋顶/立面时，地面射线可能落在建筑外；此时用建筑锚点开拖。
    const start = dragBuilding && (!cell || !buildingContainsCell(dragBuilding, cell.x, cell.y))
      ? dragBuilding
      : cell
    if (!start) return
    state.downCell = start
    state.downBuildingId = clickedBuilding?.instanceId ?? null
    state.downPoint = { x: event.clientX, y: event.clientY }
    state.lastCellKey = cellKeyOf(start.x, start.y)
    state.dragging = true
    moveAxis.current = pickBuildingForMove
      ? { cell: start, lastY: event.clientY, levels: 0 }
      : null
    onPointerDownCell?.(start.x, start.y, dragBuilding)
  }

  function copyDestination(event: ReactPointerEvent<HTMLDivElement>, drag: NonNullable<typeof buildingCopy.current>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    if (event.clientX < bounds.left || event.clientX >= bounds.right || event.clientY < bounds.top || event.clientY >= bounds.bottom) return null
    const cell = cellFromPointer(event.clientX, event.clientY, false)
    if (!cell) return null
    const x = cell.x - drag.offsetX
    const y = cell.y - drag.offsetY
    const { source } = drag
    if (x < 0 || y < 0 || x >= cols || y >= rows || (x === source.x && y === source.y)) return null
    if (canvasCells({ ...source, x, y }).some(([cx, cy]) => cx < 0 || cy < 0 || cx >= cols || cy >= rows)) return null
    return { ...source, x, y }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!event.isPrimary) return
    const bundle = bundleRef.current
    const state = interactionRef.current
    const direction = edgePan.current.set(0, 0)
    const copy = buildingCopy.current
    if (copy?.pointerId === event.pointerId) {
      if (!copy.moved && Math.hypot(event.clientX - copy.startX, event.clientY - copy.startY) < 4) return
      sceneryClick.current = null
      copy.moved = true
      const next = copyDestination(event, copy)
      setCopyPreview((current) => current?.x === next?.x && current?.y === next?.y ? current : next)
      return
    }
    if (bundle && event.pointerType === "mouse" && event.buttons === 0 && !state.pan && !fixedPreviewCamera && !onPreviewCapture && !placingShape) {
      const rect = event.currentTarget.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      if (x >= 0 && y >= 0 && x < rect.width && y < rect.height) {
        const horizontalMargin = Math.min(EDGE_PAN_MARGIN, rect.width / 2)
        const verticalMargin = Math.min(EDGE_PAN_MARGIN, rect.height / 2)
        direction.set(
          Math.max(0, 1 - (rect.width - x) / horizontalMargin) - Math.max(0, 1 - x / horizontalMargin),
          Math.max(0, 1 - (rect.height - y) / verticalMargin) - Math.max(0, 1 - y / verticalMargin),
        ).clampLength(0, 1)
      }
      if (direction.lengthSq() > 0 && canEdgePan(bundle)) {
        setHovered(null)
        bundle.hoverBox.visible = false
        updateBuildingHover(bundle, null)
        return
      }
      direction.set(0, 0)
    }
    if (state.pan && bundle) {
      const canvas = bundle.renderer.domElement
      const worldPerPixel = (bundle.camera.right - bundle.camera.left) / (bundle.camera.zoom * Math.max(canvas.clientWidth, 1))
      const right = new THREE.Vector3().setFromMatrixColumn(bundle.camera.matrix, 0)
      const up = new THREE.Vector3().setFromMatrixColumn(bundle.camera.matrix, 1)
      bundle.panOffset
        .copy(state.pan.offset)
        .addScaledVector(right, -(event.clientX - state.pan.x) * worldPerPixel)
        .addScaledVector(up, (event.clientY - state.pan.y) * worldPerPixel)
      bundle.camera.position.copy(bundle.basePosition).add(bundle.panOffset)
      bundle.camera.lookAt(bundle.panOffset)
      return
    }
    const regionModifier = (event.ctrlKey && !isTerrainShortcutHeld?.()) || event.metaKey
    const includeEntities = !placingShape && !state.regionStart && !regionModifier
    if (bundle) {
      updateBuildingHover(bundle, includeEntities ? buildingFromPointer(bundle, event.clientX, event.clientY) : null)
    }
    const cell = cellFromPointer(event.clientX, event.clientY, includeEntities)
    setHovered((previous) => previous?.x === cell?.x && previous?.y === cell?.y ? previous : cell)
    if (bundle) {
      if (cell) {
        bundle.hoverBox.position.set(
          cell.x + 0.5 - cols / 2,
          topListRef.current[cell.y * cols + cell.x] + 0.09,
          cell.y + 0.5 - rows / 2,
        )
        bundle.hoverBox.visible = true
      } else {
        bundle.hoverBox.visible = false
      }
    }
    const primaryPressed = (event.buttons & 1) !== 0
    if (primaryPressed && state.regionStart && cell) {
      const start = state.regionStart
      const click = sceneryClick.current
      if (click && ((cell.x === start.x && cell.y === start.y) || Math.hypot(event.clientX - click.x, event.clientY - click.y) < 4)) return
      sceneryClick.current = null
      state.regionRect = {
        x: Math.min(start.x, cell.x),
        y: Math.min(start.y, cell.y),
        width: Math.abs(cell.x - start.x) + 1,
        height: Math.abs(cell.y - start.y) + 1,
      }
      setRegionDrag(state.regionRect)
      return
    }
    const axis = moveAxis.current
    if (bundle && axis && primaryPressed && state.dragging && state.downPoint) {
      if (!state.suppressClick && Math.hypot(event.clientX - state.downPoint.x, event.clientY - state.downPoint.y) < 4) return
      const previousY = axis.lastY
      axis.lastY = event.clientY
      if (event.shiftKey || axis.anchor) {
        const { camera, renderer, world } = bundle
        const pixelsPerUnit = renderer.domElement.clientWidth * camera.zoom / (camera.right - camera.left)
        const projection = dragProjection(world.rotation.y, pixelsPerUnit)
        state.suppressClick = true
        if (event.shiftKey) {
          const previous = roundDragSteps(axis.levels)
          axis.levels += (previousY - event.clientY) / Math.max(1, projection.pixelsPerLevel)
          axis.anchor = { clientX: event.clientX, clientY: event.clientY, cell: axis.cell }
          if (previous === roundDragSteps(axis.levels)) return
        } else if (axis.anchor) {
          // 升降会改变射线命中格，松开 Shift 后从最后的升降位置按屏幕位移平移。
          const anchor = axis.anchor
          const steps = regionFootprintDragSteps(projection, event.clientX - anchor.clientX, event.clientY - anchor.clientY)
          const x = anchor.cell.x + steps.x
          const y = anchor.cell.y + steps.depth
          if (axis.cell.x === x && axis.cell.y === y) return
          axis.cell = { x, y }
        }
        onPointerEnterCell?.(axis.cell.x, axis.cell.y, true, roundDragSteps(axis.levels))
        return
      }
    }
    if (!cell) {
      state.lastCellKey = null
      onPointerLeaveCell?.()
      return
    }
    const key = cellKeyOf(cell.x, cell.y)
    if (primaryPressed && state.dragging && state.downPoint) {
      // 斜视角下，方块边缘的轻微抖动也可能命中邻格。
      if (!state.suppressClick && Math.hypot(event.clientX - state.downPoint.x, event.clientY - state.downPoint.y) < 4) return
      if (key === state.lastCellKey) return
      state.lastCellKey = key
      state.suppressClick = true
      if (axis) axis.cell = cell
      onPointerEnterCell?.(cell.x, cell.y, true)
      return
    }
    onPointerEnterCell?.(cell.x, cell.y, false)
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const copy = buildingCopy.current
    if (copy?.pointerId === event.pointerId && event.button === 0) {
      const destination = copy.moved ? copyDestination(event, copy) : null
      buildingCopy.current = null
      setCopyPreview(null)
      if (destination?.instanceId) onCopyBuilding?.(destination.instanceId, destination.x, destination.y)
      return
    }
    if (event.button === 1 || event.button === 2 || (event.button === 0 && spacePan)) {
      interactionRef.current.pan = null
      setIsPanning(false)
      return
    }
  }

  function resetView() {
    const bundle = bundleRef.current
    if (!bundle) return
    bundle.camera.zoom = 1
    edgePan.current.set(0, 0)
    bundle.panOffset.set(0, 0, 0)
    bundle.camera.position.copy(bundle.basePosition)
    bundle.camera.lookAt(0, 0, 0)
    bundle.camera.updateProjectionMatrix()
    setZoomPct(100)
  }

  function handleLostPointerCapture(event: ReactPointerEvent<HTMLDivElement>) {
    if (buildingCopy.current?.pointerId !== event.pointerId) return
    buildingCopy.current = null
    setCopyPreview(null)
  }

  function handlePointerLeave() {
    edgePan.current.set(0, 0)
    setHovered(null)
    interactionRef.current.lastCellKey = null
    onPointerLeaveCell?.()
    if (bundleRef.current) {
      bundleRef.current.hoverBox.visible = false
      updateBuildingHover(bundleRef.current, null)
    }
  }

  function handleDoubleClick(event: ReactMouseEvent<HTMLDivElement>) {
    if (placingShape || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    const building = bundleRef.current
      ? buildingFromPointer(bundleRef.current, event.clientX, event.clientY)
      : null
    if (building?.instanceId) {
      if (onOpenBuildingActions) onOpenBuildingActions(building.instanceId, event.clientX, event.clientY)
      else onSelectBuildingRef.current?.(building.instanceId)
    }
    interactionRef.current.regionStart = null
    interactionRef.current.regionRect = null
    setRegionDrag(null)
    onClearRegionSelection?.()
  }

  return {
    hovered, zoomPct, regionDrag, copyPreview, spacePan, isPanning, edgePan, interactionRef,
    setZoomPct, resetView, onRelease, onCancel,
    handleKeyDown, handlePointerDown, handlePointerMove, handlePointerUp,
    handleLostPointerCapture, handlePointerLeave, handleDoubleClick,
  }
}
