// RecentTerrainPalette.tsx — 历史方块栏：按最近使用排序的地形方块快速选择，
// 缩略图复用 3D 图集顶面切片（terrainThumbnail）。选中会同步 selectedTerrain
// 与素材面板的地皮条目；素材面板选中地皮素材也会反向同步本栏高亮（双向
// 联动逻辑在 MapWorkspace 与 useTerrainPalette）。
import { cn } from "@/lib/utils"
import { Input } from "@/components/ui/input"
import { TERRAIN_META } from "./terrain"
import { terrainTileStyle } from "./terrainThumbnail"
import { TERRAIN_SLOT_KEYS } from "./workspaceTools"

interface RecentTerrainPaletteProps {
  /** 按最近使用排序的地形 id（最靠前 = 最近使用），由 MapWorkspace 维护。 */
  order: readonly string[]
  selected: string
  onSelect: (terrainId: string) => void
  onStartDrawing: (terrainId: string) => void
  brushSize: number
  onBrushSizeChange: (size: number) => void
  disabled?: boolean
}

export function RecentTerrainPalette({ order, selected, onSelect, onStartDrawing, brushSize, onBrushSizeChange, disabled }: RecentTerrainPaletteProps) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div role="radiogroup" aria-label="历史方块" className="flex flex-wrap gap-1.5">
        {order.map((id, index) => {
          const meta = TERRAIN_META[id]
          const isSelected = id === selected
          const shortcut = TERRAIN_SLOT_KEYS[index]
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              aria-keyshortcuts={shortcut ? `Control+${shortcut}` : undefined}
              disabled={disabled}
              onClick={() => onSelect(id)}
              onDoubleClick={() => onStartDrawing(id)}
              title={meta ? `${meta.label}${meta.standable ? "" : "（单位不可驻留）"}` : id}
              className={cn(
                "relative grid size-10 place-items-center rounded-md border bg-background transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50",
                isSelected && "border-primary bg-accent text-accent-foreground",
              )}
            >
              <span aria-hidden className="size-8 rounded-[3px] border border-black/10" style={terrainTileStyle(id)} />
              {meta && !meta.standable && (
                <span aria-hidden className="absolute right-0.5 top-0.5 text-[10px] leading-none text-destructive">
                  ✕
                </span>
              )}
              {shortcut && (
                <span aria-hidden className="absolute bottom-0 right-0 rounded-tl-sm bg-card px-0.5 font-mono text-[9px] leading-none text-foreground">
                  {shortcut === "Shift+1" ? "⇧1" : shortcut}
                </span>
              )}
              <span className="sr-only">{meta?.label ?? id}</span>
            </button>
          )
        })}
      </div>
      <label className="ml-1 flex items-center gap-1.5 text-xs text-muted-foreground">
        画笔大小
        <Input
          type="number"
          min={1}
          max={9}
          value={brushSize}
          onChange={(event) => onBrushSizeChange(Math.max(1, Math.min(9, Math.trunc(event.target.valueAsNumber) || 1)))}
          className="h-8 w-16 text-center text-xs"
        />
      </label>
    </div>
  )
}
