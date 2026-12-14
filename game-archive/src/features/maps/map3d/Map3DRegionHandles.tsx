import type { RefObject } from "react"
import { RegionCornerHandles } from "../RegionCornerHandles"
import type { Rect } from "../regionOps.mjs"
import type { RegionResize } from "../regionResize"
import { dragProjection } from "./geometry"
import type { GridDimensions, Map3DViewProps, SceneRef } from "./types"

interface Map3DRegionHandlesProps extends Pick<GridDimensions, "cols" | "rows">, Pick<Map3DViewProps, "quadrant"> {
  handlesRef: RefObject<HTMLDivElement | null>
  containerRef: RefObject<HTMLDivElement | null>
  bundleRef: SceneRef
  rect: Rect
  resize: RegionResize
}

export function Map3DRegionHandles({ handlesRef, containerRef, bundleRef, rect, resize, cols, rows, quadrant }: Map3DRegionHandlesProps) {
  return (
    <div ref={handlesRef} className="pointer-events-none absolute inset-0 z-20">
      <RegionCornerHandles
        key={resize.selectionId}
        rect={rect}
        resize={resize}
        cols={cols}
        rows={rows}
        getProjection={() => {
          const camera = bundleRef.current?.camera
          const width = containerRef.current?.clientWidth ?? 0
          const pixelsPerUnit = camera && width ? width * camera.zoom / (camera.right - camera.left) : 20
          return dragProjection(quadrant * Math.PI / 2, pixelsPerUnit)
        }}
      />
    </div>
  )
}
