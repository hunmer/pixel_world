import { Button } from "@/components/ui/button"
import { BlockSelector, sameBlock, type BlockOption, type MapBlock } from "./BlockSelector"
import type { Rect } from "./regionOps.mjs"

export type ReplaceSlot = "source" | "target"

interface ReplacePanelProps {
  rect: Rect | null
  options: BlockOption[]
  source: MapBlock
  target: MapBlock
  picking: ReplaceSlot | null
  onChange: (slot: ReplaceSlot, block: MapBlock) => void
  onTogglePick: (slot: ReplaceSlot) => void
  onApply: () => void
}

export function ReplacePanel({
  rect,
  options,
  source,
  target,
  picking,
  onChange,
  onTogglePick,
  onApply,
}: ReplacePanelProps) {
  const scope = rect ? `选区 ${rect.width}×${rect.height}` : "全图"
  return (
    <div className="grid gap-2 rounded-lg border bg-card/60 p-3">
      <h3 className="text-sm font-medium">方块替换</h3>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2">
        <BlockSelector
          label="源方块"
          options={options}
          value={source}
          picking={picking === "source"}
          onChange={(block) => onChange("source", block)}
          onTogglePick={() => onTogglePick("source")}
        />
        <span aria-hidden className="pb-2 text-xs text-muted-foreground">→</span>
        <BlockSelector
          label="目标方块"
          options={options}
          value={target}
          picking={picking === "target"}
          onChange={(block) => onChange("target", block)}
          onTogglePick={() => onTogglePick("target")}
        />
      </div>
      <Button size="sm" variant="outline" disabled={picking !== null || sameBlock(source, target)} onClick={onApply}>
        替换（{scope}）
      </Button>
    </div>
  )
}
