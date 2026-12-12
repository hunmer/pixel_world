import { Keyboard, Pipette } from "lucide-react"
import { Button } from "@/components/ui/button"
import { standLevelAt } from "../isoProjection.mjs"
import { terrainMeta } from "../terrain"
import type { Cell, GridDimensions, Map3DViewProps } from "./types"

type Map3DStatusBarProps = Pick<GridDimensions, "cols" | "rows"> & Pick<Map3DViewProps,
  "quadrant" | "grid" | "blockLayout" | "regionRect" | "regionResize" | "blockPicking" | "onToggleBlockPicking" | "showHelp" | "onToggleHelp"
> & {
  hovered: Cell | null
  zoomPct: number
  resetView: () => void
}

export function Map3DStatusBar({
  quadrant, cols, rows, grid, blockLayout, regionRect, regionResize, hovered,
  blockPicking, onToggleBlockPicking, showHelp, onToggleHelp, zoomPct, resetView,
}: Map3DStatusBarProps) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-t px-3 py-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-live="off">
        <span>旋转角度 {quadrant * 90}°</span>
        <span>面积 {cols} × {rows} 格（{rows * cols} 格²）</span>
        <span>方块数 {rows * cols}</span>
        {regionRect && regionResize && (
          <span>选区 {regionRect.width}×{regionRect.height} · Z {regionResize.low}–{regionResize.high}</span>
        )}
        {hovered && (
          <span>
            第{hovered.y + 1}行 第{hovered.x + 1}列 · {terrainMeta(grid[hovered.y][hovered.x])?.label ?? "未知地形"} · 高度层 {standLevelAt(grid, blockLayout, hovered.x, hovered.y)}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {onToggleBlockPicking && (
          <Button
            type="button"
            size="icon-xs"
            variant={blockPicking ? "secondary" : "ghost"}
            aria-label="吸取方块"
            aria-pressed={blockPicking}
            aria-keyshortcuts="Alt"
            title="吸取方块（Alt）"
            onClick={onToggleBlockPicking}
          >
            <Pipette aria-hidden />
          </Button>
        )}
        {onToggleHelp && (
          <Button
            type="button"
            size="icon-xs"
            variant={showHelp ? "secondary" : "ghost"}
            aria-label="快捷键"
            aria-pressed={showHelp}
            aria-keyshortcuts="?"
            title="快捷键（?）"
            onClick={onToggleHelp}
          >
            <Keyboard aria-hidden />
          </Button>
        )}
        <span className="font-mono text-xs text-muted-foreground">
          {zoomPct}%
          {zoomPct !== 100 && (
            <button
              type="button"
              className="ml-1 rounded-sm text-xs underline decoration-dotted"
              onClick={resetView}
            >
              重置
            </button>
          )}
        </span>
      </div>
    </div>
  )
}
