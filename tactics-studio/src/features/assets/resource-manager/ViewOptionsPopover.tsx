// ViewOptionsPopover.tsx — 工具栏"筛选与显示选项" Popover：资源类下拉 + 内容范围
// 分段按钮 + 网格列数滑条（列表视图下隐藏）+ 清除筛选（任一筛选偏离默认时出现）。
// 筛选激活态由本组件内计算（class/scope 任一 ≠ all）。
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { ListFilter } from "lucide-react"
import { COLUMNS_PREF_AUTO_SHOWN, COLUMNS_PREF_MAX, COLUMNS_PREF_MIN, type ColumnsPref } from "./useColumnsPref"
import type { ResourceManagerApi } from "./useResourceManager"

export function ViewOptionsPopover({
  rm,
  columns,
  listView,
}: {
  rm: ResourceManagerApi
  /** 网格列数偏好（useColumnsPref 返回值整包传入）。 */
  columns: ColumnsPref
  /** 列表视图下隐藏列数滑条。 */
  listView: boolean
}) {
  // 筛选激活态：任一筛选偏离默认值 → 工具栏筛选按钮高亮 + Popover 内出现“清除筛选”。
  const filterActive = rm.classFilter !== "all" || rm.scopeFilter !== "all"
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant={filterActive ? "default" : "outline"}
          title={filterActive ? "筛选生效中，点击调整" : "筛选与显示选项"}
          aria-label="筛选与显示选项"
        >
          <ListFilter aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-3">
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <p className="text-xs font-medium text-muted-foreground">资源类</p>
            <Select value={rm.classFilter} onValueChange={rm.setClassFilter}>
              <SelectTrigger className="h-8 w-full" aria-label="按资源类筛选">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部类</SelectItem>
                {rm.classes.map((item) => (
                  <SelectItem key={item.key} value={item.key}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <p className="text-xs font-medium text-muted-foreground">内容范围</p>
            <div className="flex gap-1" role="group" aria-label="内容范围">
              {(
                [
                  { key: "all", label: "全部" },
                  { key: "ingame", label: "游戏内容" },
                  { key: "dev", label: "开发资料" },
                ] as const
              ).map((item) => (
                <Button
                  key={item.key}
                  type="button"
                  size="sm"
                  variant={rm.scopeFilter === item.key ? "default" : "outline"}
                  aria-pressed={rm.scopeFilter === item.key}
                  onClick={() => rm.setScopeFilter(item.key)}
                >
                  {item.label}
                </Button>
              ))}
            </div>
          </div>
          {!listView && (
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-muted-foreground">网格列数</p>
                <Button
                  type="button"
                  size="sm"
                  variant={columns.columnsPref === null ? "secondary" : "ghost"}
                  aria-pressed={columns.columnsPref === null}
                  title="自动：按窗口宽度适配列数"
                  className="h-6 px-2 text-xs"
                  onClick={columns.resetColumnsPref}
                >
                  自动
                </Button>
              </div>
              <div className="flex items-center gap-3 pt-1">
                <Slider
                  min={COLUMNS_PREF_MIN}
                  max={COLUMNS_PREF_MAX}
                  step={1}
                  value={[columns.columnsPref ?? COLUMNS_PREF_AUTO_SHOWN]}
                  onValueChange={([next]) => columns.changeColumnsPref(next)}
                  onValueCommit={([next]) => columns.commitColumnsPref(next)}
                  aria-label="网格列数"
                  className="flex-1"
                />
                <span className="w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {columns.columnsPref === null ? "自动" : `${columns.columnsPref} 列`}
                </span>
              </div>
            </div>
          )}
          {filterActive && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="justify-self-start text-muted-foreground"
              onClick={() => {
                rm.setClassFilter("all")
                rm.setScopeFilter("all")
              }}
            >
              清除筛选
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
