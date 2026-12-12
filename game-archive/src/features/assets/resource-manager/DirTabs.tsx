// DirTabs.tsx — 目录标签栏：浏览器式多标签（点击切换 / × 关闭 / + 新开根目录 /
// 中键关闭）。激活样式对齐 tabs.tsx 视觉语言（胶囊 + border-input + shadow-sm），
// 标签文案与悬浮完整路径走 dirTabsState；导航动作全部由 ResourceManager 接线。
import { Plus, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { dirTabLabel, type DirTab } from "./dirTabsState.mjs"

export function DirTabs({
  tabs,
  activeId,
  onSelect,
  onClose,
  onNew,
}: {
  tabs: DirTab[]
  activeId: string
  /** 点击标签 → 激活并导航到该目录。 */
  onSelect: (tab: DirTab) => void
  /** 关闭标签（× / 中键）；是否导航由父级决定。 */
  onClose: (id: string) => void
  /** 新标签页（打开资源根目录；已有根标签则激活它）。 */
  onNew: () => void
}) {
  return (
    <div role="tablist" aria-label="目录标签页" className="flex min-w-0 flex-wrap items-center gap-1">
      {tabs.map((tab) => {
        const active = tab.id === activeId
        const label = dirTabLabel(tab.path)
        return (
          <div
            key={tab.id}
            className={cn(
              "flex items-stretch overflow-hidden rounded-md border transition-colors",
              active
                ? "border-input bg-background text-foreground shadow-sm"
                : "border-transparent bg-muted/60 text-muted-foreground hover:bg-muted",
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={active}
              title={tab.path === "" ? "资源根目录" : tab.path}
              onClick={() => onSelect(tab)}
              // 中键：浏览器习惯关闭标签。
              onAuxClick={(event) => {
                if (event.button === 1) onClose(tab.id)
              }}
              className="max-w-44 truncate px-2.5 py-1 text-sm focus-visible:outline-2 focus-visible:outline-ring"
            >
              {label}
            </button>
            {/* 最后一个标签不可关（保持至少一个标签）。 */}
            {tabs.length > 1 && (
              <button
                type="button"
                aria-label={`关闭标签页 ${label}`}
                title={`关闭标签页 ${label}`}
                onClick={() => onClose(tab.id)}
                className="flex items-center px-1.5 text-muted-foreground/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </div>
        )
      })}
      <button
        type="button"
        title="新标签页（资源根目录）"
        aria-label="新标签页"
        onClick={onNew}
        className="flex items-center rounded-md border border-transparent p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  )
}
