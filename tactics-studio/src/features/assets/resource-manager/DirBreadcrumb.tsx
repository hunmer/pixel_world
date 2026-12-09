// DirBreadcrumb.tsx — 当前目录面包屑：资源根目录 + 逐段路径；点击段跳目录
// （changeDir，含退出搜索态）。
import { cn } from "@/lib/utils"

export function DirBreadcrumb({
  rows,
  onSelect,
}: {
  rows: { label: string; path: string }[]
  onSelect: (path: string) => void
}) {
  return (
    <nav aria-label="当前目录" className="flex min-w-0 flex-wrap items-center gap-1 text-sm">
      {rows.map((row, index) => (
        <span key={row.path} className="flex min-w-0 items-center gap-1">
          {index > 0 && <span className="text-muted-foreground">/</span>}
          <button
            type="button"
            onClick={() => onSelect(row.path)}
            className={cn(
              "min-w-0 truncate rounded-md px-1.5 py-0.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
              index === rows.length - 1 ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            {row.label}
          </button>
        </span>
      ))}
    </nav>
  )
}
