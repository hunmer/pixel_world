// MapEditorToolRail.tsx — 画布与右栏之间的编辑工具栏（radiogroup）：TOOLS 十件套，
// 角标为快捷键。选中态高亮；点击经 onToolChange（setTool）切换工具。
import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { TOOLS } from "./workspaceTools"
import type { EditorTool } from "./types"

export type HeightBrushTool = "height-raise" | "height-lower"

export interface MapEditorToolRailProps {
  tool: EditorTool
  onToolChange: (tool: EditorTool) => void
  heightBrushSizes: Record<HeightBrushTool, number>
  onHeightBrushSizeChange: (tool: HeightBrushTool, size: number) => void
}

export function MapEditorToolRail({ tool, onToolChange, heightBrushSizes, onHeightBrushSizeChange }: MapEditorToolRailProps) {
  const [openBrush, setOpenBrush] = useState<HeightBrushTool | null>(null)

  return (
    <div
      className="flex flex-row flex-wrap items-start gap-1.5 lg:w-12 lg:flex-col lg:flex-nowrap lg:content-start lg:overflow-y-auto"
      role="radiogroup"
      aria-label="编辑工具"
    >
      {TOOLS.map((item) => {
        if (item.value === "pick") return null
        const selected = item.value === tool
        const Icon = item.icon
        const heightTool = item.value === "height-raise" || item.value === "height-lower" ? item.value : null
        const button = (
          <button
            key={item.value}
            type="button"
            role="radio"
            aria-checked={selected}
            title={heightTool ? `${item.label}（右键设置画笔大小）` : item.label}
            onClick={(event) => {
              if (heightTool) event.preventDefault()
              setOpenBrush(null)
              onToolChange(item.value)
            }}
            onContextMenu={heightTool ? (event) => {
              event.preventDefault()
              setOpenBrush(heightTool)
            } : undefined}
            className={`relative grid size-9 shrink-0 place-items-center rounded-md border transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
              selected
                ? "border-primary bg-accent text-primary"
                : "border-border text-muted-foreground hover:bg-muted"
            }`}
          >
            <Icon className="size-4" aria-hidden />
            <span
              className="absolute -right-1 -top-1 grid size-3.5 place-items-center rounded-full border bg-card text-[9px] font-medium leading-none text-muted-foreground"
              aria-hidden
            >
              {item.shortcut.toUpperCase()}
            </span>
          </button>
        )
        if (!heightTool) return button
        const label = heightTool === "height-raise" ? "升高高度" : "降低高度"
        return (
          <Popover key={heightTool} open={openBrush === heightTool} onOpenChange={(open) => setOpenBrush((current) => (
            open ? heightTool : current === heightTool ? null : current
          ))}>
            <PopoverTrigger asChild>{button}</PopoverTrigger>
            <PopoverContent side="right" align="start" sideOffset={8} className="w-auto p-3" aria-label={`${label}画笔设置`}>
              <label className="flex items-center gap-2 text-xs">
                画笔大小
                <Input
                  type="number"
                  min={1}
                  max={9}
                  value={heightBrushSizes[heightTool]}
                  onChange={(event) => onHeightBrushSizeChange(heightTool, Math.max(1, Math.min(9, Math.trunc(event.target.valueAsNumber) || 1)))}
                  className="h-8 w-16 text-center text-xs"
                />
              </label>
            </PopoverContent>
          </Popover>
        )
      })}
    </div>
  )
}
