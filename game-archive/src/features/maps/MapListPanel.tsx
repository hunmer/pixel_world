import { useEffect, useState } from "react"
import { LayoutGrid, List, Map as MapIcon, Pencil } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { MapMeta } from "./types"

const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" })

// 展示偏好持久化；读取失败回退列表视图。
const VIEW_STORAGE_KEY = "game-archive-maps-view"

type MapViewMode = "list" | "grid"

function loadViewMode(): MapViewMode {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === "grid" ? "grid" : "list"
  } catch {
    return "list"
  }
}

interface MapListPanelProps {
  maps: MapMeta[] | null
  mapsError: string
  onRefresh: () => void
  onOpen: (mapId: string) => void
  onNew: () => void
  onImport: () => void
  onEditMap: (map: MapMeta) => void
}

// 缩略图：data URI 直渲；缺失或解码失败回退占位图标。
// row = 列表行内小方图；tile = 网格卡片大图（悬停轻微放大）。
function MapThumbnail({ map, variant }: { map: MapMeta; variant: "row" | "tile" }) {
  const [failed, setFailed] = useState(false)
  if (!map.thumbnail || failed) {
    return (
      <div
        aria-hidden
        className={
          variant === "tile"
            ? "grid aspect-[4/3] w-full place-items-center bg-muted/40"
            : "grid size-10 shrink-0 place-items-center rounded-sm bg-muted/40"
        }
      >
        <MapIcon className={variant === "tile" ? "size-8 text-muted-foreground/40" : "size-4 text-muted-foreground/40"} />
      </div>
    )
  }
  return (
    <div
      className={
        variant === "tile"
          ? "grid aspect-[4/3] w-full place-items-center overflow-hidden bg-muted/30 p-2"
          : "grid size-10 shrink-0 place-items-center overflow-hidden rounded-sm bg-muted/30 p-0.5"
      }
    >
      <img
        src={map.thumbnail}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={
          variant === "tile"
            ? "max-h-full max-w-full object-contain transition-transform duration-200 group-hover:scale-[1.03]"
            : "max-h-full max-w-full object-contain"
        }
      />
    </div>
  )
}

// 列表/网格切换的分段按钮样式（对齐 Tabs 组件的 active 底色风格）。
function viewToggleClass(active: boolean): string {
  return [
    "grid size-7 place-items-center rounded-[5px] transition-colors focus-visible:outline-2 focus-visible:outline-ring",
    active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
  ].join(" ")
}

// 行/卡片悬浮编辑按钮：与「打开地图」的主体 button 平级（HTML 禁止 button 嵌套），
// 由 li 上的 group/item 命名组控制悬浮显隐——不与网格卡片内部缩略图的匿名 group
// （hover 放大）互相干扰。位置类由两种视图分别传入。
function EditMapButton({ map, onEditMap, className }: { map: MapMeta; onEditMap: (map: MapMeta) => void; className: string }) {
  return (
    <button
      type="button"
      aria-label={`编辑「${map.name}」的属性`}
      title="编辑属性"
      onClick={() => onEditMap(map)}
      className={
        "absolute z-10 grid size-7 place-items-center rounded-md border bg-card text-muted-foreground opacity-0 shadow-sm transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring group-focus-visible/item:opacity-100 group-hover/item:opacity-100 " +
        className
      }
    >
      <Pencil className="size-4" />
    </button>
  )
}

export function MapListPanel({ maps, mapsError, onRefresh, onOpen, onNew, onImport, onEditMap }: MapListPanelProps) {
  const [view, setView] = useState<MapViewMode>(loadViewMode)

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, view)
    } catch {
      // 持久化失败静默忽略（隐私模式等），仅当次会话生效。
    }
  }, [view])

  return (
    <section aria-label="战场地图列表" className="rounded-xl border bg-card">
      {maps !== null && maps.length > 0 && (
        <div className="flex justify-end border-b px-3 py-2">
          <div className="inline-flex items-center rounded-md bg-muted p-0.5" role="group" aria-label="地图展示方式">
            <button type="button" onClick={() => setView("list")} aria-pressed={view === "list"} title="列表视图" className={viewToggleClass(view === "list")}>
              <List className="size-4" />
            </button>
            <button type="button" onClick={() => setView("grid")} aria-pressed={view === "grid"} title="网格视图" className={viewToggleClass(view === "grid")}>
              <LayoutGrid className="size-4" />
            </button>
          </div>
        </div>
      )}

      <div className="p-2 sm:p-3">
        {mapsError && (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert">
            <p className="text-destructive">{mapsError}</p>
            <Button className="mt-2" variant="outline" size="sm" onClick={onRefresh}>重试</Button>
          </div>
        )}
        {!mapsError && maps === null && (
          <p className="py-6 text-center text-sm text-muted-foreground" role="status">正在加载地图列表…</p>
        )}
        {!mapsError && maps !== null && maps.length === 0 && (
          <div className="grid place-items-center gap-3 rounded-lg border border-dashed px-6 py-10 text-center">
            <p className="text-sm font-medium">还没有战场地图</p>
            <p className="max-w-xs text-xs text-muted-foreground">
              从 data/battlefields 的 JSON 样例导入一张，或新建空白地图开始绘制。
            </p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={onImport}>导入 JSON</Button>
              <Button size="sm" onClick={onNew}>新建地图</Button>
            </div>
          </div>
        )}
        {maps !== null && maps.length > 0 && view === "list" && (
          <ul className="divide-y">
            {maps.map((map) => (
              <li key={map.id} className="group/item relative">
                <button
                  type="button"
                  onClick={() => onOpen(map.id)}
                  className="flex w-full items-center gap-3 rounded-md px-2 py-2 pr-10 text-left transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <MapThumbnail map={map} variant="row" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium" title={map.name}>{map.name}</span>
                    <span className="block text-xs text-muted-foreground">修订 {map.revision}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {dateFormat.format(new Date(map.updatedAt))}
                  </span>
                </button>
                <EditMapButton map={map} onEditMap={onEditMap} className="right-1.5 top-1/2 -translate-y-1/2" />
              </li>
            ))}
          </ul>
        )}
        {maps !== null && maps.length > 0 && view === "grid" && (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
            {maps.map((map) => (
              <li key={map.id} className="group/item relative">
                <button
                  type="button"
                  onClick={() => onOpen(map.id)}
                  className="group flex w-full flex-col overflow-hidden rounded-lg border bg-card text-left transition-colors hover:border-ring hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <MapThumbnail map={map} variant="tile" />
                  <span className="flex min-w-0 flex-col gap-0.5 border-t p-2.5">
                    <span className="truncate text-sm font-medium" title={map.name}>{map.name}</span>
                    <span className="text-xs text-muted-foreground">
                      修订 {map.revision} · {dateFormat.format(new Date(map.updatedAt))}
                    </span>
                  </span>
                </button>
                <EditMapButton map={map} onEditMap={onEditMap} className="right-1.5 top-1.5" />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
