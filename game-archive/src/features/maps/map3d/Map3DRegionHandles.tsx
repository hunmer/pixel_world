import type { RefObject } from "react"
import { LEVEL_HEIGHT_3D as LEVEL } from "../isoProjection.mjs"
import { RegionCornerHandles } from "../RegionCornerHandles"
import type { Rect } from "../regionOps.mjs"
import type { RegionResize } from "../regionResize"
import { PITCH_COS, PITCH_SIN, YAW } from "./geometry"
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
  )
}
