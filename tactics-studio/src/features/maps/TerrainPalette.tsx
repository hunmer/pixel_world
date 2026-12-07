import { cn } from "@/lib/utils"
import { terrainIds } from "./shared"
import { TERRAIN_COLOR_UNKNOWN, TERRAIN_META } from "./terrain"

interface TerrainPaletteProps {
  selected: string
  onSelect: (terrainId: string) => void
  disabled?: boolean
}

export function TerrainPalette({ selected, onSelect, disabled }: TerrainPaletteProps) {
  return (
    <div role="radiogroup" aria-label="地形画笔" className="flex flex-wrap gap-1.5">
      {terrainIds.map((id) => {
        const meta = TERRAIN_META[id]
        const isSelected = id === selected
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={isSelected}
            disabled={disabled}
            onClick={() => onSelect(id)}
            title={meta ? `${meta.label}${meta.standable ? "" : "（单位不可驻留）"}` : id}
            className={cn(
              "flex items-center gap-1.5 rounded-md border bg-background px-2 py-1.5 text-xs font-medium transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50",
              isSelected && "border-primary bg-accent text-accent-foreground",
            )}
          >
            <span
              aria-hidden
              className="size-3.5 shrink-0 rounded-[2px] border border-black/10"
              style={{ backgroundColor: meta?.color ?? TERRAIN_COLOR_UNKNOWN }}
            />
            <span>{meta?.label ?? id}</span>
            {meta && !meta.standable && (
              <span aria-hidden className="text-destructive">
                ✕
              </span>
            )}
            {!meta && <span className="sr-only">未知地形</span>}
          </button>
        )
      })}
    </div>
  )
}
