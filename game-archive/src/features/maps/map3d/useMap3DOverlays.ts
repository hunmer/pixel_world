import { useEffect, useMemo, type RefObject } from "react"
import * as THREE from "three"
import { LEVEL_HEIGHT_3D as LEVEL } from "../isoProjection.mjs"
import { brushRect, type Rect } from "../regionOps.mjs"
import { cellKeyOf } from "./geometry"
import type { Cell, GridDimensions, Map3DViewProps, SceneRef } from "./types"

export function useMap3DRegionBox(
  bundleRef: SceneRef,
  { regionRect, regionResize, cols, rows, hasGrid }: GridDimensions & Pick<Map3DViewProps, "regionRect" | "regionResize">,
) {
  const regionLow = regionResize?.low
  const regionHigh = regionResize?.high
  useEffect(() => {
    const box = bundleRef.current?.regionBox
    if (!box) return
    box.visible = Boolean(regionRect && regionLow !== undefined && regionHigh !== undefined)
    if (!regionRect || regionLow === undefined || regionHigh === undefined) return
    box.position.set(
      regionRect.x + regionRect.width / 2 - cols / 2,
      (regionLow + regionHigh) * LEVEL / 2 + 0.04,
      regionRect.y + regionRect.height / 2 - rows / 2,
    )
    box.scale.set(regionRect.width, (regionHigh - regionLow) * LEVEL, regionRect.height)
  }, [regionRect, regionLow, regionHigh, cols, rows, hasGrid])

}

type OverlayOptions = GridDimensions & Pick<Map3DViewProps, "strokeKeys" | "selectedSceneryCells" | "bandRect" | "regionRect" |
  "pasteRect" | "buildingMoveFootprint" | "grid" | "blockLayout"> & Required<Pick<Map3DViewProps, "plantBrush" | "brushPreviewSize">> & {
  hovered: Cell | null
  buildingBrush: Map3DViewProps["buildingBrush"]
}

export function useMap3DOverlays(
  bundleRef: SceneRef,
  topListRef: RefObject<number[]>,
  { hovered, buildingBrush, plantBrush, brushPreviewSize, strokeKeys, selectedSceneryCells, bandRect, regionRect, pasteRect, buildingMoveFootprint, grid, blockLayout,
    hasGrid, rows, cols }: OverlayOptions,
) {
  const previewRect = useMemo(() => {
    if (!hovered || (!buildingBrush && !plantBrush)) return null
    const width = buildingBrush?.w ?? 1
    const height = buildingBrush?.h ?? 1
    if (hovered.x + width > cols || hovered.y + height > rows) return null
    return { ...hovered, width, height }
  }, [hovered, buildingBrush, plantBrush, cols, rows])

  const brushPreview = useMemo(() => hovered && brushPreviewSize > 1
    ? brushRect(hovered.x, hovered.y, brushPreviewSize)
    : null, [hovered, brushPreviewSize])

  // —— 覆盖层（笔刷/框选/区域/粘贴/预览）——
  useEffect(() => {
    const bundle = bundleRef.current
    if (!bundle || !bundle.overlay || !hasGrid) return
    const overlay = bundle.overlay
    const entries: Array<{ key: string; x: number; y: number; color: string }> = []
    const seen = new Set<string>()
    const push = (rect: Rect | null | undefined, color: string) => {
      if (!rect) return
      for (let y = rect.y; y < rect.y + rect.height; y += 1) {
        for (let x = rect.x; x < rect.x + rect.width; x += 1) {
          const key = cellKeyOf(x, y)
          if (seen.has(key)) continue
          if (y < 0 || y >= rows || x < 0 || x >= cols) continue
          seen.add(key)
          entries.push({ key, x, y, color })
        }
      }
    }
    const pushKeys = (keys: Iterable<string> | null | undefined, color: string) => {
      for (const key of keys ?? []) {
        if (seen.has(key)) continue
        const [x, y] = key.split(",").map(Number)
        if (!Number.isFinite(x) || !Number.isFinite(y) || y < 0 || y >= rows || x < 0 || x >= cols) continue
        seen.add(key)
        entries.push({ key, x, y, color })
      }
    }
    pushKeys(buildingMoveFootprint?.cells, buildingMoveFootprint?.valid === false ? "#a32b37" : "#057a55")
    pushKeys(selectedSceneryCells, "#0891b2")
    pushKeys(strokeKeys, "#3b5b8c")
    push(bandRect, "#3b5b8c")
    push(brushPreview, "#f5f2e8")
    push(regionRect, "#3b5b8c")
    push(pasteRect?.rect, pasteRect?.valid === false ? "#a32b37" : "#057a55")
    push(previewRect, "#10b981")

    const capacity = bundle.overlayCapacity
    overlay.count = Math.min(entries.length, capacity)
    const dummy = new THREE.Object3D()
    const color = new THREE.Color()
    for (let index = 0; index < overlay.count; index += 1) {
      const entry = entries[index]
      dummy.position.set(entry.x + 0.5 - cols / 2, topListRef.current[entry.y * cols + entry.x] + 0.02, entry.y + 0.5 - rows / 2)
      dummy.scale.set(1, 1, 1)
      dummy.rotation.set(0, 0, 0)
      dummy.updateMatrix()
      overlay.setMatrixAt(index, dummy.matrix)
      overlay.setColorAt(index, color.set(entry.color))
    }
    overlay.instanceMatrix.needsUpdate = true
    if (overlay.instanceColor) overlay.instanceColor.needsUpdate = true
  }, [strokeKeys, selectedSceneryCells, bandRect, regionRect, pasteRect, buildingMoveFootprint, previewRect, brushPreview, grid, blockLayout, hasGrid, rows, cols])
}
