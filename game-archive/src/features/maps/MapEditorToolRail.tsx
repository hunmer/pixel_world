// MapEditorToolRail.tsx — 画布与右栏之间的编辑工具栏（radiogroup）：TOOLS 十件套，
// 角标为快捷键。选中态高亮；点击经 onToolChange（setTool）切换工具。
import { TOOLS } from "./workspaceTools"
import type { EditorTool } from "./types"

export interface MapEditorToolRailProps {
  tool: EditorTool
  onToolChange: (tool: EditorTool) => void
}

export function MapEditorToolRail({ tool, onToolChange }: MapEditorToolRailProps) {
  return (
    <div
      className="flex flex-row flex-wrap items-start gap-1.5 lg:w-12 lg:flex-col lg:flex-nowrap lg:content-start lg:overflow-y-auto"
      role="radiogroup"
      aria-label="编辑工具"
    >
      {TOOLS.map((item) => {
        const selected = item.value === tool
        const Icon = item.icon
        return (
          <button
            key={item.value}
            type="button"
            role="radio"
            aria-checked={selected}
            title={item.label}
            onClick={() => onToolChange(item.value)}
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
      })}
    </div>
  )
}
