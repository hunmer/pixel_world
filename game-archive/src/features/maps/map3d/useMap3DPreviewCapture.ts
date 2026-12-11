import { useEffect, type RefObject } from "react"
import * as THREE from "three"
import { LEVEL_HEIGHT_3D as LEVEL } from "../isoProjection.mjs"
import { preparePreviewCanvas } from "../mapPreviewCapture"
import { terrainPreviewAssetIds } from "../tileLayerPreview"
import type { BuildingView, GridDimensions, Map3DViewProps, SceneBundle, SceneRef } from "./types"

function framePreview(bundle: SceneBundle, terrain: NonNullable<SceneBundle["terrain"]>) {
  const { scene, camera, renderer, trees, buildingsGroup, unitsGroup } = bundle
  scene.updateMatrixWorld(true)
  camera.updateMatrixWorld(true)
  terrain.computeBoundingBox()
  const bounds = terrain.boundingBox!.clone().applyMatrix4(
    new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, terrain.matrixWorld),
  )
  for (const node of [...trees.children, ...buildingsGroup.children, ...unitsGroup.children]) {
    const worldBounds = new THREE.Box3().setFromObject(node)
    bounds.union(worldBounds.applyMatrix4(camera.matrixWorldInverse))
  }
  const center = bounds.getCenter(new THREE.Vector3())
  const size = bounds.getSize(new THREE.Vector3())
  const aspect = renderer.domElement.width / renderer.domElement.height
  const halfH = Math.max(size.y / 2 + 0.8, (size.x / 2 + 0.8) / aspect)
  camera.left = center.x - halfH * aspect
  camera.right = center.x + halfH * aspect
  camera.top = center.y + halfH
  camera.bottom = center.y - halfH
  camera.updateProjectionMatrix()
}

type CaptureOptions = GridDimensions & Pick<Map3DViewProps, "onPreviewCapture" | "previewCaptureOptions" |
  "tileOverrides" | "tileLayerStacks" | "buildings" | "propsList" | "blockLayout"> & {
  neededSpriteIds: string
  fixedPreviewCamera: boolean
  surfaceTop: (x: number, y: number) => number
  flatColor: boolean
}

export function useMap3DPreviewCapture(
  bundleRef: SceneRef,
  topListRef: RefObject<number[]>,
  { onPreviewCapture, previewCaptureOptions, tileOverrides, tileLayerStacks, buildings, propsList, blockLayout, neededSpriteIds,
    fixedPreviewCamera, surfaceTop, flatColor, cols, rows, hasGrid }: CaptureOptions,
) {
  useEffect(() => {
    const bundle = bundleRef.current
    if (!onPreviewCapture || !bundle) return
    const terrainIds = terrainPreviewAssetIds(tileOverrides, tileLayerStacks)
    const spriteIds = neededSpriteIds ? neededSpriteIds.split("|") : []
    const started = performance.now()
    let frame = requestAnimationFrame(capture)
    function capture() {
      if (!bundle) return
      const missing = flatColor ? [] : terrainIds.filter((id) => !bundle.terrainOverrideSlots.has(id))
      if (!flatColor) missing.push(...spriteIds.filter((id) => !bundle.sprites.has(id)))
      if (bundle.terrain && (flatColor || bundle.terrainMaterial.map) && missing.length === 0) {
        // 等场景实体 effect 用已加载的贴图替换回退网格，再读取 WebGL 帧。
        const buildingsReady = flatColor
          ? bundle.buildingsGroup.children.length === buildings.length
          : bundle.buildingsGroup.children.length === buildings.length &&
            bundle.buildingsGroup.children.every((child) => child.userData.visual)
        const propsReady = flatColor
          ? true
          : bundle.trees.children.length === propsList.length &&
            bundle.trees.children.every((child) => child.userData.visual)
        if (buildingsReady && propsReady) {
          try {
            if (!fixedPreviewCamera) framePreview(bundle, bundle.terrain)
            const { renderer, scene, camera, world, trees, buildingsGroup, unitsGroup } = bundle
            renderer.render(scene, camera)
            const source = renderer.domElement
            const position = new THREE.Vector3()
            const toPixel = (point: THREE.Vector3) => {
              point.project(camera)
              return { x: (point.x + 1) * source.width / 2, y: (1 - point.y) * source.height / 2 }
            }
            const { canvas, crop } = preparePreviewCanvas(source, previewCaptureOptions ?? {}, {
              cols, rows,
              bottom: blockLayout ? -LEVEL : 0,
              heightMargin: LEVEL * 2,
              surfaceTop: (x, y) => topListRef.current[y * cols + x] ?? surfaceTop(x, y),
              project: (x, height, y) => toPixel(position.set(x - cols / 2, height, y - rows / 2).applyMatrix4(world.matrixWorld)),
              entityPoints: (rect) => {
                const points = []
                for (const node of [...trees.children, ...buildingsGroup.children, ...unitsGroup.children]) {
                  const cell = node.userData.cell as Partial<BuildingView> | undefined
                  if (cell?.x === undefined || cell.y === undefined ||
                      cell.x >= rect.x + rect.width || cell.x + (cell.w ?? 1) <= rect.x ||
                      cell.y >= rect.y + rect.height || cell.y + (cell.h ?? 1) <= rect.y) continue
                  const bounds = new THREE.Box3().setFromObject(node)
                  if (bounds.isEmpty()) continue
                  for (const x of [bounds.min.x, bounds.max.x]) {
                    for (const height of [bounds.min.y, bounds.max.y]) {
                      for (const y of [bounds.min.z, bounds.max.z]) points.push(toPixel(position.set(x, height, y)))
                    }
                  }
                }
                return points
              },
            })
            canvas.toBlob((png) => onPreviewCapture?.(png ?? new Error("无法编码地图 PNG。"), crop))
          } catch (error) {
            onPreviewCapture?.(error instanceof Error ? error : new Error(String(error)))
          }
          return
        }
      }
      if (performance.now() - started >= 15_000) {
        onPreviewCapture?.(new Error(missing.length ? `预览素材未加载：${missing.join("、")}` : "预览场景未能绘制全部摆放。"))
        return
      }
      frame = requestAnimationFrame(capture)
    }
    return () => cancelAnimationFrame(frame)
  }, [onPreviewCapture, hasGrid, tileOverrides, tileLayerStacks, neededSpriteIds, buildings, propsList, fixedPreviewCamera, previewCaptureOptions, cols, rows, blockLayout, surfaceTop, flatColor])
}
