import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react"
import * as THREE from "three"
import { BLOCK_LAYOUT_MAX_Z } from "../../../../shared/battlefield.mjs"
import { CAMERA_PITCH_3D as PITCH, LEVEL_HEIGHT_3D as LEVEL } from "../isoProjection.mjs"
import atlasLayout from "../terrain-atlas.json"
import atlasUrl from "../terrain-atlas.png"
import { configureTerrainAtlasTexture, createTerrainMaterial } from "../terrainMaterial"
import { createBakedBoxGeometry, YAW } from "./geometry"
import { canEdgePan } from "./edgePan.mjs"
import { clearBuildingHighlights, disposePortraitMaterial, disposeSpriteVisual } from "./entityVisuals"
import type { Map3DViewProps, SceneBundle, SceneRef } from "./types"

const CAMERA_DISTANCE = 60
const EDGE_PAN_SPEED = 480

// 缩放范围（状态栏 zoomPct 百分比口径）：最小 70%，最大 1800%。
export const ZOOM_MIN = 0.7
export const ZOOM_MAX = 18

export function clampZoom(zoom: number) {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom))
}

interface SceneOptions {
  bundleRef: SceneRef
  containerRef: RefObject<HTMLDivElement | null>
  coordinateLayerRef: RefObject<HTMLDivElement | null>
  regionHandlesRef: RefObject<HTMLDivElement | null>
  gridRef: RefObject<Map3DViewProps["grid"]>
  topListRef: RefObject<number[]>
  edgePan: RefObject<THREE.Vector2>
  showCoordinates: boolean
  hasGrid: boolean
  fixedPreviewCamera: boolean
  applyMovementColors: () => void
  setZoomPct: Dispatch<SetStateAction<number>>
  onPreviewCapture: Map3DViewProps["onPreviewCapture"]
  onRelease: (event: PointerEvent) => void
  onCancel: (event: PointerEvent) => void
}

export function useMap3DScene({
  bundleRef, containerRef, coordinateLayerRef, regionHandlesRef, gridRef, topListRef, edgePan,
  showCoordinates, hasGrid, fixedPreviewCamera, applyMovementColors, setZoomPct, onPreviewCapture, onRelease, onCancel,
}: SceneOptions) {
  const [webglFailed, setWebglFailed] = useState(false)
  const showCoordinatesRef = useRef(showCoordinates)
  showCoordinatesRef.current = showCoordinates

  // —— 场景装配（一次性；hasGrid 翻转时重建）——
  useEffect(() => {
    if (!hasGrid) return
    const container = containerRef.current
    if (!container) return
    const mount = container
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true })
    } catch (error) {
      console.error("WebGL 初始化失败", error)
      setWebglFailed(true)
      onPreviewCapture?.(new Error("无法创建 WebGL 上下文。"))
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))

    const scene = new THREE.Scene()
    scene.background = new THREE.Color("#2a2723")
    const camera = new THREE.OrthographicCamera(-20, 20, 15, -15, 1, 200)
    const pitchCos = Math.cos(PITCH)
    const basePosition = new THREE.Vector3(
      Math.sin(YAW) * pitchCos,
      Math.sin(PITCH),
      Math.cos(YAW) * pitchCos,
    ).multiplyScalar(CAMERA_DISTANCE)
    const panOffset = new THREE.Vector3()
    const world = new THREE.Group()
    scene.add(world)

    const bakedBox = createBakedBoxGeometry()
    const treeGeo = new THREE.ConeGeometry(0.26, 0.6, 6)
    treeGeo.translate(0, 0.3, 0)
    const roofGeo = new THREE.ConeGeometry(1, 1, 4)
    roofGeo.rotateY(Math.PI / 4)
    roofGeo.translate(0, 0.5, 0)

    const terrainOverrides = { texture: { value: null as THREE.Texture | null }, size: { value: new THREE.Vector2(1, 1) } }
    const terrainMaterial = createTerrainMaterial(atlasLayout, terrainOverrides)
    const overlayMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const treeMaterial = new THREE.MeshBasicMaterial({ color: "#3f7a44" })
    const wallMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, color: "#b09070" })
    const roofMaterial = new THREE.MeshBasicMaterial({ color: "#7c563f" })
    const ringMaterial = new THREE.MeshBasicMaterial({ color: "#f5f2e8" })
    const markerMaterial = new THREE.MeshBasicMaterial({ color: "#e0b13c" })
    const hoverMaterial = new THREE.LineBasicMaterial({ color: "#f5f2e8" })
    const regionMaterial = new THREE.LineBasicMaterial({ color: "#67e8f9", depthTest: false, depthWrite: false })

    const trees = new THREE.Group()
    const buildingsGroup = new THREE.Group()
    const buildingHighlightGroup = new THREE.Group()
    const unitsGroup = new THREE.Group()
    world.add(trees, buildingsGroup, buildingHighlightGroup, unitsGroup)

    const ringGeo = new THREE.TorusGeometry(0.34, 0.04, 8, 32)
    ringGeo.rotateX(Math.PI / 2)
    const ring = new THREE.Mesh(ringGeo, ringMaterial)
    ring.visible = false
    world.add(ring)

    const marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.18), markerMaterial)
    marker.visible = false
    world.add(marker)

    const hoverGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.98, 0.18, 0.98))
    const hoverBox = new THREE.LineSegments(hoverGeo, hoverMaterial)
    hoverBox.visible = false
    world.add(hoverBox)

    const regionGeometry = new THREE.BoxGeometry(1, 1, 1)
    const regionEdges = new THREE.EdgesGeometry(regionGeometry)
    regionGeometry.dispose()
    const regionBox = new THREE.LineSegments(regionEdges, regionMaterial)
    regionBox.visible = false
    regionBox.renderOrder = 4
    world.add(regionBox)

    const bundle: SceneBundle = {
      renderer,
      scene,
      camera,
      world,
      terrain: null,
      terrainMaterial,
      terrainOverrides,
      terrainOverrideSlots: new Map(),
      overlay: null,
      overlayCapacity: 0,
      trees,
      buildingsGroup,
      buildingHighlightGroup,
      buildingHighlights: new Map(),
      selectedBuildingIds: undefined,
      hoveredBuilding: null,
      unitsGroup,
      portraitMaterials: new Map(),
      ring,
      marker,
      hoverBox,
      regionBox,
      raycaster: new THREE.Raycaster(),
      bakedBox,
      treeGeo,
      roofGeo,
      materials: [
        terrainMaterial,
        overlayMaterial,
        treeMaterial,
        wallMaterial,
        roofMaterial,
        ringMaterial,
        markerMaterial,
        hoverMaterial,
        regionMaterial,
      ],
      basePosition,
      panOffset,
      sprites: new Map(),
    }
    bundleRef.current = bundle
    let disposed = false
    const atlasTexture = new THREE.TextureLoader().load(atlasUrl, (texture) => {
      if (disposed) return
      const image = texture.image as HTMLImageElement
      if (image.width !== atlasLayout.tileSize * atlasLayout.columns ||
          image.height !== atlasLayout.tileSize * atlasLayout.terrainIds.length) return
      configureTerrainAtlasTexture(texture)
      terrainMaterial.map = texture
      terrainMaterial.needsUpdate = true
      applyMovementColors()
    }, undefined, () => onPreviewCapture?.(new Error("无法加载内置地形图集。")))

    function applyCameraTransform() {
      camera.position.copy(basePosition).add(panOffset)
      camera.lookAt(panOffset)
      camera.updateProjectionMatrix()
    }

    function fitCamera() {
      const localGrid = gridRef.current
      const gridRows = localGrid.length
      const gridCols = gridRows > 0 ? localGrid[0].length : 0
      const width = mount.clientWidth || 640
      const height = mount.clientHeight || 420
      const diag = Math.max(gridCols + gridRows, 6)
      const needHalfW = diag * 0.42
      let needHalfH = diag * 0.27 + 3.5
      if (fixedPreviewCamera) {
        // 只按网格尺寸给出固定取景，给高度上限和底板留空间。
        const heightMargin = (BLOCK_LAYOUT_MAX_Z + 2) * LEVEL
        needHalfH = Math.max(needHalfH, diag / (2 * Math.SQRT2) * Math.sin(PITCH) + heightMargin * pitchCos)
        const distance = Math.max(CAMERA_DISTANCE, diag + heightMargin)
        basePosition.setLength(distance)
        camera.far = distance + diag + heightMargin
      }
      const aspect = width / Math.max(height, 1)
      let halfW = needHalfW
      let halfH = needHalfH
      if (needHalfH >= needHalfW / aspect) {
        halfH = needHalfH
        halfW = halfH * aspect
      } else {
        halfW = needHalfW
        halfH = halfW / aspect
      }
      camera.left = -halfW
      camera.right = halfW
      camera.top = halfH
      camera.bottom = -halfH
      renderer.setSize(width, height)
      applyCameraTransform()
    }

    fitCamera()
    const resizeObserver = new ResizeObserver(() => {
      edgePan.current.set(0, 0)
      fitCamera()
      renderer.render(scene, camera)
    })
    resizeObserver.observe(mount)

    renderer.domElement.style.touchAction = "none"
    renderer.domElement.style.display = "block"
    mount.appendChild(renderer.domElement)

    function onWheel(event: WheelEvent) {
      event.preventDefault()
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
      camera.zoom = clampZoom(camera.zoom * factor)
      applyCameraTransform()
      setZoomPct(Math.round(camera.zoom * 100))
    }
    mount.addEventListener("wheel", onWheel, { passive: false })
    window.addEventListener("pointerup", onRelease)
    window.addEventListener("pointercancel", onCancel)

    let frame = 0
    let lastFrameTime = performance.now()
    const coordinatePoint = new THREE.Vector3()
    const cornerPoint = new THREE.Vector3()
    const cameraRight = new THREE.Vector3()
    const cameraUp = new THREE.Vector3()
    function loop(now: number) {
      frame = requestAnimationFrame(loop)
      const elapsed = Math.min((now - lastFrameTime) / 1000, 0.05)
      lastFrameTime = now
      const direction = edgePan.current
      if (direction.lengthSq() > 0 && !canEdgePan(bundle)) direction.set(0, 0)
      if (direction.lengthSq() > 0) {
        const worldPerPixel = (camera.right - camera.left) / (camera.zoom * Math.max(mount.clientWidth, 1))
        const distance = EDGE_PAN_SPEED * elapsed * worldPerPixel
        cameraRight.setFromMatrixColumn(camera.matrix, 0)
        cameraUp.setFromMatrixColumn(camera.matrix, 1)
        panOffset.addScaledVector(cameraRight, direction.x * distance)
        panOffset.addScaledVector(cameraUp, -direction.y * distance)
        applyCameraTransform()
      }
      marker.rotation.y += 0.02
      const handles = regionHandlesRef.current
      if (regionBox.visible && handles) {
        const width = mount.clientWidth
        const height = mount.clientHeight
        world.updateMatrixWorld(true)
        camera.updateMatrixWorld(true)
        for (const button of handles.children) {
          if (!(button instanceof HTMLButtonElement)) continue
          const { cornerX, cornerY } = button.dataset
          cornerPoint.set(
            regionBox.position.x + Number(cornerX) * regionBox.scale.x / 2,
            regionBox.position.y + regionBox.scale.y / 2,
            regionBox.position.z + Number(cornerY) * regionBox.scale.z / 2,
          ).applyMatrix4(world.matrixWorld).project(camera)
          button.style.left = `${(cornerPoint.x + 1) * width / 2}px`
          button.style.top = `${(1 - cornerPoint.y) * height / 2}px`
          button.style.visibility = "visible"
        }
      }
      const coordinateLayer = coordinateLayerRef.current
      if (showCoordinatesRef.current && coordinateLayer) {
        const canvasWidth = mount.clientWidth
        const canvasHeight = mount.clientHeight
        const currentGrid = gridRef.current
        const gridRows = currentGrid.length
        const gridCols = gridRows > 0 ? currentGrid[0].length : 0
        world.updateMatrixWorld(true)
        camera.updateMatrixWorld(true)
        const projectedByEdge = new Map<string, Array<{ index: number; element: HTMLElement; x: number; y: number }>>()
        for (const element of coordinateLayer.children) {
          if (!(element instanceof HTMLElement)) continue
          const index = Number(element.dataset.index)
          const axis = element.dataset.axis
          const edge = element.dataset.edge
          if (!Number.isInteger(index) || (axis !== "x" && axis !== "y") || !edge) continue

          let edgeKey: string
          if (axis === "x") {
            const farEdge = edge === "far"
            const row = farEdge ? gridRows - 1 : 0
            const z = farEdge ? gridRows / 2 + 0.65 : -gridRows / 2 - 0.65
            coordinatePoint.set(index + 0.5 - gridCols / 2, topListRef.current[row * gridCols + index] ?? 0, z)
            edgeKey = `x-${edge}`
          } else {
            const farEdge = edge === "far"
            const col = farEdge ? gridCols - 1 : 0
            const x = farEdge ? gridCols / 2 + 0.65 : -gridCols / 2 - 0.65
            coordinatePoint.set(x, topListRef.current[index * gridCols + col] ?? 0, index + 0.5 - gridRows / 2)
            edgeKey = `y-${edge}`
          }

          coordinatePoint.applyMatrix4(world.matrixWorld).project(camera)
          const visible = coordinatePoint.z >= -1 && coordinatePoint.z <= 1
          element.hidden = !visible
          if (visible) {
            const x = ((coordinatePoint.x + 1) / 2) * canvasWidth
            const y = ((1 - coordinatePoint.y) / 2) * canvasHeight
            element.style.left = `${x}px`
            element.style.top = `${y}px`
            const entries = projectedByEdge.get(edgeKey) ?? []
            entries.push({ index, element, x, y })
            projectedByEdge.set(edgeKey, entries)
          }
        }
        for (const entries of projectedByEdge.values()) {
          entries.sort((a, b) => a.index - b.index)
          const widestLabel = entries.reduce((width, entry) => Math.max(width, entry.element.offsetWidth), 0)
          const minSpacing = Math.max(20, widestLabel + 4)
          const crowded = entries.some((entry, index) => {
            const next = entries[index + 1]
            return next !== undefined && next.index === entry.index + 1 && Math.hypot(next.x - entry.x, next.y - entry.y) < minSpacing
          })
          if (crowded) {
            for (const entry of entries) entry.element.hidden = true
          }
        }
      }
      renderer.render(scene, camera)
    }
    frame = requestAnimationFrame(loop)

    return () => {
      cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      mount.removeEventListener("wheel", onWheel)
      window.removeEventListener("pointerup", onRelease)
      window.removeEventListener("pointercancel", onCancel)
      disposed = true
      atlasTexture?.dispose()
      terrainOverrides.texture.value?.dispose()
      if (bundle.terrain) {
        world.remove(bundle.terrain)
        bundle.terrain.geometry.dispose()
        bundle.terrain.dispose()
      }
      if (bundle.overlay) {
        world.remove(bundle.overlay)
        bundle.overlay.dispose()
      }
      for (const material of bundle.materials) material.dispose()
      clearBuildingHighlights(bundle)
      for (const material of bundle.portraitMaterials.values()) disposePortraitMaterial(material)
      for (const visual of bundle.sprites.values()) disposeSpriteVisual(visual)
      bundle.sprites.clear()
      for (const geometry of [bakedBox, treeGeo, roofGeo, ringGeo, hoverGeo, regionEdges, marker.geometry]) {
        geometry.dispose()
      }
      renderer.dispose()
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement)
      bundleRef.current = null
    }
    // hasGrid 翻转时整体重建（挂载/卸载语义；grid 内容变化由地形 effect 处理）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasGrid])

  return webglFailed
}
