import { useCallback, useEffect, useMemo, useRef } from "react"
import * as THREE from "three"
import { LEVEL_HEIGHT_3D as LEVEL, standLevelAt } from "../isoProjection.mjs"
import type { SceneAssetSource } from "../sceneBillboard.mjs"
import { TERRAIN_COLOR_UNKNOWN, terrainMeta } from "../terrain"
import atlasLayout from "../terrain-atlas.json"
import { addTerrainAtlasFaces, configureTerrainAtlasTexture, TERRAIN_DATA_ATTRIBUTE, TERRAIN_STACK_ATTRIBUTE } from "../terrainMaterial"
import { loadTerrainFaces } from "../terrainOverrides"
import { terrainPreviewAssetIds } from "../tileLayerPreview"
import type { TileLayerStacks } from "../tileLayerPreview"
import { cellKeyOf, createBakedBoxGeometry } from "./geometry"
import type { Cell, GridDimensions, Map3DViewProps, SceneBundle, SceneRef } from "./types"

const TERRAIN_ATLAS_ROWS = new Map(atlasLayout.terrainIds.flatMap(
  (id, row) => typeof id === "string" ? [[id, row] as const] : [],
))

/** 纯色块对比模式下的地形语义色（与 semantic_compare.py 严格共用同一调色板）。 */
function flatTerrainColor(terrainId: string | undefined, assetId: string | undefined): string {
  const aid = (assetId ?? "").toLowerCase()
  if (aid.includes("flagstone") || aid.includes("gravel_road") || aid.includes("cobble")) return "#CBD5E1"
  if (aid.includes("mud_rut") || aid.includes("wet_mud")) return "#92400E"
  switch (terrainId) {
    case "water": return "#0EA5E9"
    case "forest": return "#1B5E20"
    case "grass": return "#52C41A"
    case "rocky":
    case "mountain": return "#64748B"
    case "fort":
    case "wall": return "#475569"
    case "sand": return "#FDE047"
    case "snow": return "#F8FAFC"
    default: return "#F5C76E"
  }
}

function updateStackRanges(
  bundle: SceneBundle,
  ranges: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  cells: Cell[],
  stacks: TileLayerStacks | undefined,
): void {
  const widthLimit = bundle.renderer.capabilities.maxTextureSize
  // Stack offsets up to 2^24 are represented exactly by the instance's float attributes.
  const capacity = Math.min(widthLimit ** 2, 2 ** 24)
  const entries: number[] = []
  const sharedRanges = new Map<string, [number, number]>()
  for (const [index, { x, y }] of cells.entries()) {
    const stack = stacks?.get(cellKeyOf(x, y))
    const pairs: number[] = []
    for (const { assetId, opacity } of stack ?? []) {
      const slot = bundle.terrainOverrideSlots.get(assetId)
      if (slot === undefined || !(opacity > 0)) continue
      // An opaque entry completely covers every override below it.
      if (opacity >= 1) pairs.length = 0
      pairs.push(slot, Math.min(1, opacity))
    }
    if (pairs.length === 0) {
      ranges.setXY(index, 0, 0)
      continue
    }
    if (pairs.length === 2 && pairs[1] === 1) {
      // A single opaque material uses the original atlas path with no stack lookup.
      ranges.setXY(index, pairs[0], -1)
      continue
    }
    const key = pairs.join(",")
    let range = sharedRanges.get(key)
    if (!range) {
      const start = entries.length / 2
      const count = Math.min(pairs.length / 2, capacity - start)
      range = [start, count]
      sharedRanges.set(key, range)
      for (let i = pairs.length - count * 2; i < pairs.length; i += 1) entries.push(pairs[i])
    }
    ranges.setXY(index, ...range)
  }
  ranges.needsUpdate = true
  bundle.terrainOverrides.stacks.value?.dispose()
  bundle.terrainOverrides.stacks.value = null
  if (entries.length > 0) {
    const width = Math.min(widthLimit, entries.length / 2)
    const height = Math.ceil(entries.length / 2 / width)
    const data = new Float32Array(width * height * 2)
    data.set(entries)
    const texture = new THREE.DataTexture(data, width, height, THREE.RGFormat, THREE.FloatType)
    texture.needsUpdate = true
    bundle.terrainOverrides.stacks.value = texture
    bundle.terrainOverrides.stackWidth.value = width
  }
}

type TerrainStateOptions = Pick<Map3DViewProps, "grid" | "blockLayout" | "tileOverrides" | "tileLayerStacks" | "movementCosts" | "movementPath">
  & { flatColor: boolean }

export function useMap3DTerrainState(
  bundleRef: SceneRef,
  { grid, blockLayout, tileOverrides, tileLayerStacks, movementCosts, movementPath, flatColor }: TerrainStateOptions,
) {
  // 场景监听与高度查询从引用读取当前网格。
  const gridRef = useRef(grid)
  gridRef.current = grid
  const blockRef = useRef(blockLayout)
  blockRef.current = blockLayout
  const overridesRef = useRef(tileOverrides)
  overridesRef.current = tileOverrides
  const stacksRef = useRef(tileLayerStacks)
  stacksRef.current = tileLayerStacks
  const lastStackUpdate = useRef<{
    terrain: SceneBundle["terrain"]
    stacks: TileLayerStacks | undefined
    atlas: THREE.Texture | null
  } | null>(null)
  const movementRef = useRef({ costs: movementCosts, path: movementPath })
  movementRef.current = { costs: movementCosts, path: movementPath }
  const cellListRef = useRef<Cell[]>([])
  const topListRef = useRef<number[]>([])

  /** 水面方块比正常方块下沉半格以形成岸壁视差。 */
  const WATER_SURFACE_DROP = LEVEL * 0.5

  /** 显式布局的 z 指向方块顶面，z=0 仍有完整一层厚度（供建筑/单位基准使用）。 */
  const columnTop = useCallback(
    (x: number, y: number) => standLevelAt(gridRef.current, blockRef.current, x, y) * LEVEL,
    [],
  )

  /** 地形可视化顶面高度：水面格比正常方块向下偏移半格。 */
  const surfaceTop = useCallback(
    (x: number, y: number) =>
      columnTop(x, y) - (gridRef.current[y]?.[x] === "water" ? WATER_SURFACE_DROP : 0),
    [columnTop],
  )

  const applyMovementColors = useCallback(() => {
    const bundle = bundleRef.current
    if (!bundle || !bundle.terrain) return
    const { costs, path } = movementRef.current
    const localGrid = gridRef.current
    const terrain = bundle.terrain
    const stacks = stacksRef.current
    const materialStacks = flatColor ? undefined : stacks
    const atlas = bundle.terrainOverrides.texture.value
    const stackRanges = terrain.geometry.getAttribute(TERRAIN_STACK_ATTRIBUTE)
    const last = lastStackUpdate.current
    if (last?.terrain !== terrain || last.stacks !== materialStacks || last.atlas !== atlas) {
      updateStackRanges(bundle, stackRanges, cellListRef.current, materialStacks)
      lastStackUpdate.current = { terrain, stacks: materialStacks, atlas }
    }
    const data = terrain.geometry.getAttribute(TERRAIN_DATA_ATTRIBUTE)
    const tint = new THREE.Color()
    const layerTint = new THREE.Color()
    for (let index = 0; index < cellListRef.current.length; index += 1) {
      const cell = cellListRef.current[index]
      const key = cellKeyOf(cell.x, cell.y)
      const onPath = path?.has(key)
      const reachable = costs?.has(key)
      const terrainId = localGrid[cell.y]?.[cell.x]
      const assetId = stacks ? undefined : overridesRef.current.get(key)
      if (flatColor) {
        data.setX(index, 0)
        tint.set(flatTerrainColor(terrainId, assetId))
        for (const layer of stacks?.get(key) ?? []) {
          tint.lerp(layerTint.set(flatTerrainColor(terrainId, layer.assetId)), layer.opacity)
        }
        terrain.setColorAt(index, tint)
        data.setY(index, 1)
        continue
      }
      const slot = assetId === undefined ? undefined : bundle.terrainOverrideSlots.get(assetId)
      const stackCount = stackRanges.getY(index)
      const overrideSlot = stackCount < 0 ? stackRanges.getX(index) : slot
      const row = overrideSlot === undefined ? TERRAIN_ATLAS_ROWS.get(terrainId) ?? 0 : -1 - overrideSlot
      data.setX(index, row)
      const textured = bundle.terrainMaterial.map !== null && (row !== 0 || stackCount > 0)
      const color = onPath ? "#1e40af" : reachable ? "#7dd3fc" : textured ? "#fff" :
        terrainMeta(terrainId)?.color ?? TERRAIN_COLOR_UNKNOWN
      terrain.setColorAt(index, tint.set(color))
      // 保留可辨认的路径/可达颜色，仍可看见底下的贴图纹理。
      data.setY(index, onPath ? 0.86 : reachable ? 0.64 : 0)
    }
    data.needsUpdate = true
    if (terrain.instanceColor) terrain.instanceColor.needsUpdate = true
  }, [flatColor])

  return { gridRef, cellListRef, topListRef, columnTop, surfaceTop, applyMovementColors }
}

type TerrainOptions = GridDimensions & Pick<Map3DViewProps, "grid" | "blockLayout" | "tileOverrides" | "tileLayerStacks" |
  "assetSources" | "movementCosts" | "movementPath">

export function useMap3DTerrain(
  bundleRef: SceneRef,
  { cellListRef, topListRef, surfaceTop, applyMovementColors }: ReturnType<typeof useMap3DTerrainState>,
  { grid, blockLayout, tileOverrides, tileLayerStacks, assetSources, movementCosts, movementPath, rows, cols, hasGrid }: TerrainOptions,
) {
  const terrainFacesCache = useRef(new WeakMap<SceneAssetSource, Promise<ImageData | null>>())
  const pathKey = useMemo(() => (movementPath ? [...movementPath].sort().join("|") : ""), [movementPath])

  // —— 地形重建（网格/高度变化；同时重配覆盖层容量并刷移动着色）——
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !hasGrid) return
    if (bundle.terrain) {
      bundle.world.remove(bundle.terrain)
      bundle.terrain.geometry.dispose()
      bundle.terrain.dispose()
      bundle.terrain = null
    }
    const count = rows * cols
    const terrainGeometry = createBakedBoxGeometry()
    addTerrainAtlasFaces(terrainGeometry)
    const terrain = new THREE.InstancedMesh(terrainGeometry, bundle.terrainMaterial, count)
    const materialData = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)
    materialData.setUsage(THREE.DynamicDrawUsage)
    terrain.geometry.setAttribute(TERRAIN_DATA_ATTRIBUTE, materialData)
    const stackRanges = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2)
    stackRanges.setUsage(THREE.DynamicDrawUsage)
    terrain.geometry.setAttribute(TERRAIN_STACK_ATTRIBUTE, stackRanges)
    const dummy = new THREE.Object3D()
    const cellList: Array<{ x: number; y: number }> = []
    const topList: number[] = []
    const bottom = blockLayout ? -LEVEL : 0
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        const index = cellList.length
        const top = surfaceTop(x, y)
        const height = Math.max(LEVEL * 0.5, top - bottom)
        materialData.setZ(index, height / LEVEL)
        dummy.position.set(x + 0.5 - cols / 2, bottom, y + 0.5 - rows / 2)
        dummy.scale.set(1, height, 1)
        dummy.rotation.set(0, 0, 0)
        dummy.updateMatrix()
        terrain.setMatrixAt(index, dummy.matrix)
        cellList.push({ x, y })
        topList.push(top)
      }
    }
    terrain.instanceMatrix.needsUpdate = true
    bundle.terrain = terrain
    cellListRef.current = cellList
    topListRef.current = topList
    bundle.world.add(terrain)

    if (bundle.overlayCapacity < count) {
      if (bundle.overlay) {
        bundle.world.remove(bundle.overlay)
        bundle.overlay.dispose()
        bundle.overlay = null
      }
      const quad = new THREE.PlaneGeometry(0.92, 0.92)
      quad.rotateX(-Math.PI / 2)
      const overlay = new THREE.InstancedMesh(quad, bundle.materials[1], count)
      overlay.count = 0
      overlay.frustumCulled = false
      overlay.renderOrder = 1
      bundle.overlay = overlay
      bundle.overlayCapacity = count
      bundle.world.add(overlay)
    }
    applyMovementColors()
  }, [grid, blockLayout, hasGrid, rows, cols, surfaceTop, applyMovementColors])

  // —— 移动着色与地块画笔；保留原实例几何及拾取 ——
  useEffect(() => {
    applyMovementColors()
  }, [applyMovementColors, movementCosts, pathKey, tileOverrides, tileLayerStacks])

  const terrainOverrideIds = useMemo(() => JSON.stringify(terrainPreviewAssetIds(tileOverrides, tileLayerStacks)), [tileOverrides, tileLayerStacks])
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !assetSources) return
    let cancelled = false
    const size = atlasLayout.tileSize
    const stripWidth = size * atlasLayout.columns
    const columns = Math.min(16, Math.floor(bundle.renderer.capabilities.maxTextureSize / stripWidth))
    if (columns < 1) return
    const capacity = columns * Math.floor(bundle.renderer.capabilities.maxTextureSize / size)
    const sources = (JSON.parse(terrainOverrideIds) as string[]).flatMap((id) => {
      const source = assetSources.get(id)
      return source ? [{ id, source }] : []
    }).slice(0, capacity)
    void Promise.all(sources.map(async ({ id, source }) => {
      let pending = terrainFacesCache.current.get(source)
      if (!pending) {
        pending = loadTerrainFaces(source, size)
        terrainFacesCache.current.set(source, pending)
      }
      try {
        const faces = await pending
        return faces ? [{ id, faces }] : []
      } catch (error) {
        terrainFacesCache.current.delete(source)
        console.warn(`[Map3DView] 方块贴图加载失败：${id}`, error)
        return []
      }
    })).then((images) => {
      if (cancelled || bundleRef.current !== bundle) return
      const tiles = images.flat()
      bundle.terrainOverrides.texture.value?.dispose()
      bundle.terrainOverrides.texture.value = null
      bundle.terrainOverrideSlots.clear()
      if (tiles.length > 0) {
        const canvas = document.createElement("canvas")
        const slotsPerRow = Math.min(columns, tiles.length)
        canvas.width = slotsPerRow * stripWidth
        canvas.height = Math.ceil(tiles.length / slotsPerRow) * size
        const context = canvas.getContext("2d")
        if (context) {
          tiles.forEach(({ id, faces }, slot) => {
            context.putImageData(faces, (slot % slotsPerRow) * stripWidth, Math.floor(slot / slotsPerRow) * size)
            bundle.terrainOverrideSlots.set(id, slot)
          })
          const texture = new THREE.CanvasTexture(canvas)
          configureTerrainAtlasTexture(texture)
          bundle.terrainOverrides.texture.value = texture
          bundle.terrainOverrides.size.value.set(canvas.width, canvas.height)
        }
      }
      applyMovementColors()
    })
    return () => { cancelled = true }
  }, [hasGrid, assetSources, terrainOverrideIds, applyMovementColors])
}
