import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"
import * as THREE from "three"
import { studioFetch } from "../../../studioFetch.mjs"
import { scaledBuildingFootprint } from "../../../../shared/battlefield.mjs"
import { CAMERA_PITCH_3D as PITCH } from "../isoProjection.mjs"
import { billboardPlacement, depthLift, disposeSpriteSheet, frameForDirection, loadSpriteSheet } from "../sceneBillboard.mjs"
import { unitKey } from "../unitPortraits"
import {
  clearBuildingHover,
  contentWidthPxOf,
  createPortraitMaterial,
  createSpriteVisual,
  disposePortraitMaterial,
  disposeSpriteVisual,
  portraitUvCenter,
  toLayoutInput,
  visibleSceneryHit,
} from "./entityVisuals"
import { PITCH_COS, PITCH_SIN, UP_AXIS, YAW } from "./geometry"
import type { BuildingView, Cell, GridDimensions, InteractionState, Map3DViewProps, SceneBundle, SceneRef } from "./types"

// billboard 世界向量（相机固定正交：视线 / 屏幕右方向为常量；象限只旋转 world 组）。
const WORLD_VIEW = new THREE.Vector3(
  Math.sin(YAW) * Math.cos(PITCH),
  Math.sin(PITCH),
  Math.cos(YAW) * Math.cos(PITCH),
)
const WORLD_RIGHT = new THREE.Vector3(Math.cos(YAW), 0, -Math.sin(YAW))

function setPreviewOpacity(material: THREE.Material, opacity: number): THREE.Material {
  if (opacity < 1) {
    material.transparent = true
    material.opacity = opacity
    material.alphaTest *= opacity
    material.depthWrite = false
    material.forceSinglePass = true
    // Keep the mesh available for raycasts, even when it contributes no pixels.
    material.colorWrite = opacity > 0
  }
  return material
}

function sceneryMaterials() {
  const variants = new Map<THREE.Material, Map<number, THREE.Material>>()
  const owned = new Set<THREE.Material>()
  return {
    forOpacity(material: THREE.Material, opacity = 1) {
      if (opacity >= 1) return material
      let byOpacity = variants.get(material)
      if (!byOpacity) variants.set(material, byOpacity = new Map())
      let variant = byOpacity.get(opacity)
      if (!variant) {
        variant = setPreviewOpacity(material.clone(), opacity)
        byOpacity.set(opacity, variant)
        owned.add(variant)
      }
      return variant
    },
    own(material: THREE.Material, opacity = 1) {
      owned.add(material)
      return setPreviewOpacity(material, opacity)
    },
    dispose() {
      for (const material of owned) material.dispose()
    },
  }
}

/** 纯色块对比模式下的建筑语义色与盒高。 */
function flatBuildingStyle(assetId: string | undefined): { color: string; height: number } {
  const aid = (assetId ?? "").toLowerCase()
  if (aid.includes("bridge") || aid.includes("causeway")) return { color: "#F97316", height: 0.72 }
  if (aid.includes("wagon") || aid.includes("cart") || aid.includes("cage")) return { color: "#A855F7", height: 0.85 }
  if (aid.includes("crate") || aid.includes("barricade") || aid.includes("prop")) return { color: "#EC4899", height: 0.55 }
  if (aid.includes("wall") || aid.includes("gate") || aid.includes("palisade")) return { color: "#14B8A6", height: 0.65 }
  return { color: "#EF4444", height: 1.45 }
}

type SpriteOptions = Pick<Map3DViewProps, "assetSources" | "propsList" | "buildings" | "buildingBrush"> & { hasGrid: boolean }

export function useMap3DSpriteAssets(
  bundleRef: SceneRef,
  { assetSources, propsList, buildings, buildingBrush, hasGrid }: SpriteOptions,
) {
  // 素材贴图装配完成时自增，驱动实体 effect 用真图重建 billboard。
  const [spriteTick, setSpriteTick] = useState(0)

  // —— 素材贴图装配（assetId → 纹理/材质/逐帧几何；失败静默回退几何色块）——
  const neededSpriteIds = useMemo(() => {
    const ids = new Set<string>()
    for (const prop of propsList) if (prop.assetId) ids.add(prop.assetId)
    for (const building of buildings) if (building.assetId) ids.add(building.assetId)
    if (buildingBrush?.assetId) ids.add(buildingBrush.assetId)
    return [...ids].sort().join("|")
  }, [propsList, buildings, buildingBrush?.assetId])
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle) return
    const wanted = new Set(neededSpriteIds === "" ? [] : neededSpriteIds.split("|"))
    let changed = false
    for (const [assetId, visual] of [...bundle.sprites]) {
      if (wanted.has(assetId)) continue
      bundle.sprites.delete(assetId)
      disposeSpriteVisual(visual)
      changed = true
    }
    let cancelled = false
    for (const assetId of wanted) {
      if (bundle.sprites.has(assetId)) continue
      const source = assetSources?.get(assetId)
      if (!source) continue
      // 四朝向素材按 1×4 横排切片；单帧素材整图一帧。
      const frames = source.render?.directionMode === "four_directions" ? 4 : 1
      loadSpriteSheet(source.url, studioFetch, frames)
        .then((sheet) => {
          if (cancelled || bundleRef.current !== bundle || bundle.sprites.has(assetId)) {
            disposeSpriteSheet(sheet)
            return
          }
          bundle.sprites.set(assetId, createSpriteVisual(assetId, sheet, source.render ?? null))
          setSpriteTick((tick) => tick + 1)
        })
        .catch((error) => {
          console.warn(`[Map3DView] 素材贴图加载失败（回退几何色块）：${assetId}`, error)
        })
    }
    if (changed) setSpriteTick((tick) => tick + 1)
    return () => {
      cancelled = true
    }
  }, [hasGrid, assetSources, neededSpriteIds])

  return { neededSpriteIds, spriteTick }
}

type EntityOptions = GridDimensions & Pick<Map3DViewProps, "grid" | "blockLayout" | "quadrant" |
  "propsList" | "buildings" | "buildingBrush" | "assetSources" | "units" | "portraits" | "selection" | "targetCell"> & {
  columnTop: (x: number, y: number) => number
  flatColor: boolean
  spriteTick: number
  preserveRotationCenter: boolean
  hovered: Cell | null
  buildingDragPreview: BuildingView | null
}

export function useMap3DEntities(
  bundleRef: SceneRef,
  interactionRef: RefObject<InteractionState>,
  {
    grid, blockLayout, quadrant, propsList, buildings, buildingBrush, assetSources, units, portraits, selection, targetCell,
    rows, cols, hasGrid, columnTop, flatColor, spriteTick, preserveRotationCenter, hovered, buildingDragPreview,
  }: EntityOptions,
) {
  const rotationFocus = useRef<{
    point: THREE.Vector3
    subject?: { group: THREE.Object3D; index: number; cell: unknown }
  } | null>(null)

  // 在植物和建筑按新角度重建前，读取旧画面中央的可见物体。
  useEffect(() => {
    const bundle = bundleRef.current
    rotationFocus.current = null
    if (!bundle || !preserveRotationCenter || bundle.world.rotation.y === quadrant * Math.PI / 2) return
    const { world, camera, terrain, raycaster, trees, buildingsGroup, unitsGroup, panOffset } = bundle
    world.updateMatrixWorld(true)
    camera.updateMatrixWorld(true)
    raycaster.setFromCamera(new THREE.Vector2(), camera)
    const ground = terrain ? raycaster.intersectObject(terrain, false)[0] : undefined
    const subject = raycaster.intersectObjects([...unitsGroup.children, ...trees.children, ...buildingsGroup.children], false)
      .find((hit) => (!ground || hit.distance <= ground.distance) && (
        hit.object instanceof THREE.Sprite
          ? !hit.uv || hit.uv.distanceToSquared(portraitUvCenter) <= 0.25
          : visibleSceneryHit(hit)
      ))
    const object = subject?.object
    const group = object?.parent
    rotationFocus.current = object && group
      ? {
          point: object.getWorldPosition(new THREE.Vector3()),
          subject: { group, index: group.children.indexOf(object), cell: object.userData.cell },
        }
      : { point: ground?.point ?? panOffset.clone() }
  }, [quadrant, hasGrid, preserveRotationCenter])

  // —— 场景实体：植物/建筑（素材贴图 billboard，缺贴图回退树锥/色块体块）——
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !hasGrid) return
    bundle.trees.clear()
    const materials = sceneryMaterials()
    // billboard 世界向量随象限补偿（world 组旋转 quadrant*π/2，面片在组内反向对齐相机）。
    const worldYaw = (quadrant * Math.PI) / 2
    const rightLocal = WORLD_RIGHT.clone().applyAxisAngle(UP_AXIS, -worldYaw)
    const spriteYaw = Math.PI / 4 - worldYaw
    for (const prop of propsList) {
      if (prop.x < 0 || prop.x >= cols || prop.y < 0 || prop.y >= rows) continue
      const top = columnTop(prop.x, prop.y)
      const visual = prop.assetId ? bundle.sprites.get(prop.assetId) : undefined
      if (visual) {
        const placement = billboardPlacement(toLayoutInput(visual, 0), PITCH_COS, contentWidthPxOf(visual))
        const sprite = new THREE.Mesh(visual.geometries[0], materials.forOpacity(visual.material, prop.opacity))
        sprite.userData = { cell: prop, visual }
        sprite.scale.set(placement.worldW, placement.worldH, 1)
        sprite.rotation.y = spriteYaw
        sprite.position
          .set(prop.x + 0.5 - cols / 2, top + 0.01, prop.y + 0.5 - rows / 2)
          .addScaledVector(rightLocal, placement.rightDx)
          .addScaledVector(UP_AXIS, placement.upDy)
        bundle.trees.add(sprite)
        continue
      }
      const tree = new THREE.Mesh(bundle.treeGeo, materials.forOpacity(bundle.materials[2], prop.opacity))
      tree.userData.cell = prop
      tree.position.set(prop.x + 0.5 - cols / 2, top + 0.02, prop.y + 0.5 - rows / 2)
      bundle.trees.add(tree)
    }
    return () => materials.dispose()
  }, [propsList, grid, blockLayout, hasGrid, rows, cols, columnTop, quadrant, spriteTick, assetSources])

  const drawBuilding = useCallback((
    bundle: SceneBundle,
    group: THREE.Group,
    building: BuildingView,
    materialFor: (material: THREE.Material) => THREE.Material,
    ownMaterial: (material: THREE.Material) => THREE.Material,
  ) => {
    const width = Math.max(1, building.w)
    const depth = Math.max(1, building.h)
    let base = Infinity
    for (let dy = 0; dy < depth; dy += 1) {
      for (let dx = 0; dx < width; dx += 1) {
        base = Math.min(base, columnTop(building.x + dx, building.y + dy))
      }
    }
    if (!Number.isFinite(base)) base = 0
    if (flatColor) {
      const style = flatBuildingStyle(building.assetId)
      const mat = ownMaterial(new THREE.MeshBasicMaterial({ color: style.color, vertexColors: true }))
      const box = new THREE.Mesh(bundle.bakedBox, mat)
      box.userData = { cell: building, flatBlock: true }
      box.scale.set(width - 0.06, style.height, depth - 0.06)
      box.position.set(building.x + width / 2 - cols / 2, base, building.y + depth / 2 - rows / 2)
      group.add(box)
      return
    }
    const visual = building.assetId ? bundle.sprites.get(building.assetId) : undefined
    if (visual && visual.frames === 4) {
      // 四朝向帧：quadrant 补偿旋转（对齐 Godot frame_for_direction）。
      const frame = frameForDirection(quadrant, building.rotation ?? 0)
      const buildingScale = building.scale ?? 1
      const render = {
        ...visual.render,
        scale: (visual.render?.scale ?? 1) * buildingScale,
        footprint: scaledBuildingFootprint(visual.render?.footprint ?? undefined, buildingScale),
      }
      const placement = billboardPlacement(toLayoutInput({ ...visual, render }, frame), PITCH_COS, contentWidthPxOf(visual))
      const anchor = new THREE.Vector3(
        building.x + width / 2 - cols / 2,
        base,
        building.y + depth / 2 - rows / 2,
      )
      const worldYaw = (quadrant * Math.PI) / 2
      const rightLocal = WORLD_RIGHT.clone().applyAxisAngle(UP_AXIS, -worldYaw)
      const viewLocal = WORLD_VIEW.clone().applyAxisAngle(UP_AXIS, -worldYaw)
      const center = anchor
        .clone()
        .addScaledVector(rightLocal, placement.rightDx)
        .addScaledVector(UP_AXIS, placement.upDy)
      center.addScaledVector(viewLocal, depthLift(placement, visual.heightPx, anchor.y, center.y, PITCH_SIN))
      const sprite = new THREE.Mesh(visual.geometries[frame], materialFor(visual.material))
      sprite.userData = { cell: building, visual }
      sprite.scale.set(placement.worldW, placement.worldH, 1)
      sprite.rotation.y = Math.PI / 4 - worldYaw
      sprite.position.copy(center)
      group.add(sprite)
      return
    }
    const walls = new THREE.Mesh(bundle.bakedBox, materialFor(bundle.materials[3]))
    walls.userData.cell = building
    walls.scale.set(width - 0.08, 0.55, depth - 0.08)
    walls.position.set(building.x + width / 2 - cols / 2, base, building.y + depth / 2 - rows / 2)
    group.add(walls)
    const roof = new THREE.Mesh(bundle.roofGeo, materialFor(bundle.materials[4]))
    roof.userData.cell = building
    roof.scale.set((width / 2) * 1.12, 0.4, (depth / 2) * 1.12)
    roof.position.set(walls.position.x, base + 0.55, walls.position.z)
    group.add(roof)
  }, [cols, rows, columnTop, quadrant, flatColor])

  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !hasGrid) return
    clearBuildingHover(bundle)
    bundle.buildingsGroup.clear()
    const materials = sceneryMaterials()
    for (const building of buildings) {
      drawBuilding(bundle, bundle.buildingsGroup, building,
        (material) => materials.forOpacity(material, building.opacity),
        (material) => materials.own(material, building.opacity))
    }
    return () => materials.dispose()
  }, [buildings, grid, blockLayout, hasGrid, drawBuilding, spriteTick])

  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !hasGrid) return
    const previewBuilding = buildingDragPreview ?? (buildingBrush && hovered ? { ...buildingBrush, ...hovered } : null)
    if (!previewBuilding || previewBuilding.x + previewBuilding.w > cols || previewBuilding.y + previewBuilding.h > rows) return
    const preview = new THREE.Group()
    const materials = sceneryMaterials()
    drawBuilding(bundle, preview, previewBuilding,
      (material) => materials.forOpacity(material, 0.45),
      (material) => materials.own(material, 0.45))
    bundle.world.add(preview)
    return () => {
      bundle.world.remove(preview)
      materials.dispose()
    }
  }, [buildingDragPreview, buildingBrush, hovered, grid, blockLayout, hasGrid, cols, rows, drawBuilding, spriteTick])

  // —— 单位头像 / 选中环 / 目标点标记 ——
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !hasGrid) return
    bundle.unitsGroup.clear()
    const activeMaterials = new Set<string>()
    let ringPlaced = false
    for (const unit of units) {
      if (unit.x < 0 || unit.x >= cols || unit.y < 0 || unit.y >= rows) continue
      const image = portraits.get(unitKey(unit))
      const key = `${unit.side}:${unit.isBoss}:${image?.src ?? ""}`
      activeMaterials.add(key)
      let material = bundle.portraitMaterials.get(key)
      if (!material) {
        material = createPortraitMaterial(unit, image)
        bundle.portraitMaterials.set(key, material)
      }
      const portrait = new THREE.Sprite(material)
      portrait.center.set(0.5, 0)
      portrait.scale.setScalar(unit.isBoss ? 0.9 : 0.78)
      portrait.userData.cell = unit
      const top = columnTop(unit.x, unit.y)
      portrait.position.set(unit.x + 0.5 - cols / 2, top + 0.06, unit.y + 0.5 - rows / 2)
      bundle.unitsGroup.add(portrait)
      if (selection && selection.side === unit.side && selection.index === unit.index) {
        bundle.ring.position.set(portrait.position.x, top + 0.04, portrait.position.z)
        bundle.ring.scale.setScalar(unit.isBoss ? 1.25 : 1)
        bundle.ring.visible = true
        ringPlaced = true
      }
    }
    for (const [key, material] of bundle.portraitMaterials) {
      if (activeMaterials.has(key)) continue
      disposePortraitMaterial(material)
      bundle.portraitMaterials.delete(key)
    }
    if (!ringPlaced) bundle.ring.visible = false
    if (targetCell && targetCell[0] >= 0 && targetCell[0] < cols && targetCell[1] >= 0 && targetCell[1] < rows) {
      bundle.marker.position.set(
        targetCell[0] + 0.5 - cols / 2,
        columnTop(targetCell[0], targetCell[1]) + 0.6,
        targetCell[1] + 0.5 - rows / 2,
      )
      bundle.marker.visible = true
    } else {
      bundle.marker.visible = false
    }
  }, [units, portraits, selection, targetCell, grid, blockLayout, hasGrid, rows, cols, columnTop])

  // 跟随物体重建后的实际位置，补偿不同朝向贴图的轴心和位置偏移。
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle) return
    const { world, camera, panOffset, basePosition } = bundle
    const yaw = (quadrant * Math.PI) / 2
    const delta = yaw - world.rotation.y
    if (delta === 0) return
    const focus = rotationFocus.current
    rotationFocus.current = null
    world.rotation.y = yaw
    world.updateMatrixWorld(true)
    if (focus) {
      const subject = focus.subject
      const updatedSubject = subject?.group.children[subject.index]
      const destination = updatedSubject && updatedSubject.userData.cell === subject.cell
        ? updatedSubject.getWorldPosition(new THREE.Vector3())
        : focus.point.clone().applyAxisAngle(UP_AXIS, delta)
      const shift = destination.sub(focus.point)
      panOffset.add(shift)
      interactionRef.current.pan?.offset.add(shift)
      camera.position.copy(basePosition).add(panOffset)
      camera.lookAt(panOffset)
      camera.updateMatrixWorld(true)
    }
  }, [quadrant, hasGrid, preserveRotationCenter])
}
