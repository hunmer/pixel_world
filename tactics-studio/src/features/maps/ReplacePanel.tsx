import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { TERRAIN_META } from "./terrain"
import type { Rect } from "./regionOps.mjs"

interface ReplacePanelProps {
  rect: Rect | null
  terrainDisabled: boolean
  sourceId: string
  targetId: string
  onSourceChange: (id: string) => void
  onTargetChange: (id: string) => void
  onApply: () => void
}

const TERRAIN_IDS = [
  "plain", "grass", "forest", "mountain", "fort", "village",
  "sand", "snow", "rocky", "water", "wall",
] as const

/**
 * 地形替换面板（对齐 Godot map_editor_replace_panel.gd）：
 * 源地形 → 目标地形，作用于选区或全图，water→standable 等可站性变化
 * 不影响已有单位（同 Godot 语义），可整笔撤销。
 */
export function ReplacePanel({
  rect,
  terrainDisabled,
  sourceId,
  targetId,
  onSourceChange,
  onTargetChange,
  onApply,
}: ReplacePanelProps) {
  const scope = rect ? `选区 ${rect.width}×${rect.height}` : "全图（未选区域）"
  return (
    <div className="grid gap-2 rounded-lg border bg-card/60 p-3">
      <p className="text-xs font-medium text-foreground">地形替换</p>
      <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
        <TerrainSelect
          label="源地形"
          value={sourceId}
          disabled={terrainDisabled}
          onChange={onSourceChange}
        />
        <span className="pb-1.5 text-xs text-muted-foreground">→</span>
        <TerrainSelect
          label="目标地形"
          value={targetId}
          disabled={terrainDisabled}
          onChange={onTargetChange}
        />
      </div>
      <Button size="sm" variant="outline" disabled={terrainDisabled || sourceId === targetId} onClick={onApply}>
        替换（{scope}）
      </Button>
      <p className="text-xs text-muted-foreground">
        作用于{scope}；区域工具点击格子可直接设置源地形。可撤销。
      </p>
    </div>
  )
}

function TerrainSelect({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string
  value: string
  disabled: boolean
  onChange: (id: string) => void
}) {
  return (
    <label className={cn("grid gap-1 text-xs text-muted-foreground", disabled && "opacity-60")}>
      <span>{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        className="h-8 rounded-md border border-input bg-background px-1.5 text-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {TERRAIN_IDS.map((id) => (
          <option key={id} value={id}>
            {TERRAIN_META[id]?.label ?? id}
          </option>
        ))}
      </select>
    </label>
  )
}
