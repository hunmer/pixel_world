import type { RefObject } from "react"
import type { GridDimensions } from "./types"

interface Map3DCoordinateLayerProps extends Pick<GridDimensions, "cols" | "rows"> {
  layerRef: RefObject<HTMLDivElement | null>
  showCoordinates: boolean
}

export function Map3DCoordinateLayer({ layerRef, showCoordinates, cols, rows }: Map3DCoordinateLayerProps) {
  return (
    <div
      ref={layerRef}
      aria-hidden={!showCoordinates}
      hidden={!showCoordinates}
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
    >
      {showCoordinates && (["x", "y"] as const).flatMap((axis) =>
        ["near", "far"].flatMap((edge) =>
          Array.from({ length: axis === "x" ? cols : rows }, (_, index) => (
            <span
              key={`${axis}-${edge}-${index}`}
              data-axis={axis}
              data-edge={edge}
              data-index={index}
              className="absolute -translate-x-1/2 -translate-y-1/2 rounded bg-card/90 px-1 text-[10px] font-medium text-muted-foreground shadow-sm"
            >
              {axis.toUpperCase()}{index + 1}
            </span>
          )),
        ),
      )}
    </div>
  )
}
