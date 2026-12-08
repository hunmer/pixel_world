import { useState } from "react"
import { Map as MapIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { MapMeta } from "./types"

const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" })

interface MapListPanelProps {
  maps: MapMeta[] | null
  mapsError: string
  onRefresh: () => void
  onOpen: (mapId: string) => void
  onNew: () => void
  onImport: () => void
}

// 缩略图卡片：data URI 直渲；缺失或解码失败回退占位图标。
function MapThumbnail({ map }: { map: MapMeta }) {
  const [failed, setFailed] = useState(false)
  if (!map.thumbnail || failed) {
    return (
      <div className="grid aspect-[4/3] w-full place-items-center bg-muted/40" aria-hidden>
        <MapIcon className="size-8 text-muted-foreground/40" />
      </div>
    )
  }
  return (
    <div className="grid aspect-[4/3] w-full place-items-center overflow-hidden bg-muted/30 p-2">
      <img
        src={map.thumbnail}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className="max-h-full max-w-full object-contain transition-transform duration-200 group-hover:scale-[1.03]"
      />
    </div>
  )
}

export function MapListPanel({ maps, mapsError, onRefresh, onOpen, onNew, onImport }: MapListPanelProps) {
  return (
    <section aria-labelledby="maps-heading" className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div>
          <h2 id="maps-heading" className="text-lg font-semibold tracking-tight">战场地图</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {maps === null ? "正在加载…" : `共 ${maps.length} 张`}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onRefresh}>刷新</Button>
          <Button variant="outline" size="sm" onClick={onImport}>导入 JSON</Button>
          <Button size="sm" onClick={onNew}>新建地图</Button>
        </div>
      </div>

      <div className="p-4">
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
        {maps !== null && maps.length > 0 && (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
            {maps.map((map) => (
              <li key={map.id}>
                <button
                  type="button"
                  onClick={() => onOpen(map.id)}
                  className="group flex w-full flex-col overflow-hidden rounded-lg border bg-card text-left transition-colors hover:border-ring hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <MapThumbnail map={map} />
                  <span className="flex min-w-0 flex-col gap-0.5 border-t p-2.5">
                    <span className="truncate text-sm font-medium" title={map.name}>{map.name}</span>
                    <span className="text-xs text-muted-foreground">
                      修订 {map.revision} · {dateFormat.format(new Date(map.updatedAt))}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
