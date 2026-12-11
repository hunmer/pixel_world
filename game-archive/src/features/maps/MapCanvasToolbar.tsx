// MapCanvasToolbar.tsx — 画布左缘竖排工具条：3D/俯视切换、旋转、长宽坐标与移动预览开关、撤销/重做。
// 撤销/重做的点击提示与计数由 MapWorkspace 传入。
import { Box, Footprints, Map as MapIcon, Redo2, RotateCw, Ruler, Undo2 } from "lucide-react"
import type { Dispatch, SetStateAction } from "react"

export interface MapCanvasToolbarProps {
  viewMode: "top" | "3d"
  setViewMode: Dispatch<SetStateAction<"top" | "3d">>
  quadrant: 0 | 1 | 2 | 3
  setQuadrant: Dispatch<SetStateAction<0 | 1 | 2 | 3>>
  showCoordinates: boolean
  onToggleCoordinates: () => void
  showMovement: boolean
  movementAvailable: boolean
  onToggleMovement: () => void
  undoLabel: string
  redoLabel: string
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
}

export function MapCanvasToolbar({
  viewMode,
  setViewMode,
  quadrant,
  setQuadrant,
  showCoordinates,
  onToggleCoordinates,
  showMovement,
  movementAvailable,
  onToggleMovement,
  undoLabel,
  redoLabel,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: MapCanvasToolbarProps) {
  return (
    <div className="flex shrink-0 flex-col gap-1.5" role="group" aria-label="地图画布工具">
      <button
        type="button"
        title={viewMode === "3d" ? "切换到俯视图" : "切换到 3D 视图"}
        aria-label={viewMode === "3d" ? "切换到俯视图" : "切换到 3D 视图"}
        onClick={() => setViewMode(viewMode === "3d" ? "top" : "3d")}
        className="grid size-9 shrink-0 place-items-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        {viewMode === "3d" ? <MapIcon className="size-4" aria-hidden /> : <Box className="size-4" aria-hidden />}
      </button>
      <button
        type="button"
        title={`旋转 90°（当前 ${quadrant * 90}°）`}
        aria-label={`旋转 90°，当前 ${quadrant * 90}°`}
        disabled={viewMode === "top"}
        onClick={() => setQuadrant(((quadrant + 1) % 4) as 0 | 1 | 2 | 3)}
        className="grid size-9 shrink-0 place-items-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40"
      >
        <RotateCw className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        title={showCoordinates ? "隐藏地图坐标" : "显示地图坐标"}
        aria-label={showCoordinates ? "隐藏地图长宽坐标" : "显示地图长宽坐标"}
        aria-pressed={showCoordinates}
        onClick={onToggleCoordinates}
        className={`grid size-9 shrink-0 place-items-center rounded-md border transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
          showCoordinates
            ? "border-primary bg-accent text-primary"
            : "border-border text-muted-foreground hover:bg-muted hover:text-foreground"
        }`}
      >
        <Ruler className="size-4" aria-hidden />
      </button>
      <div aria-hidden className="mx-auto h-px w-6 bg-border" />
      <button
        type="button"
        title="移动预览"
        aria-label="移动预览"
        aria-pressed={showMovement}
        disabled={!movementAvailable}
        onClick={onToggleMovement}
        className={`grid size-9 shrink-0 place-items-center rounded-md border transition-colors focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40 ${
          showMovement
            ? "border-primary bg-accent text-primary"
            : "border-border text-muted-foreground hover:bg-muted hover:text-foreground"
        }`}
      >
        <Footprints className="size-4" aria-hidden />
      </button>
      <div aria-hidden className="mx-auto h-px w-6 bg-border" />
      <button
        type="button"
        title={undoLabel}
        aria-label={undoLabel}
        disabled={!canUndo}
        onClick={onUndo}
        className="grid size-9 shrink-0 place-items-center rounded-md border border-border text-muted-foreground transition-colors enabled:hover:bg-muted enabled:hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40"
      >
        <Undo2 className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        title={redoLabel}
        aria-label={redoLabel}
        disabled={!canRedo}
        onClick={onRedo}
        className="grid size-9 shrink-0 place-items-center rounded-md border border-border text-muted-foreground transition-colors enabled:hover:bg-muted enabled:hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40"
      >
        <Redo2 className="size-4" aria-hidden />
      </button>
    </div>
  )
}
