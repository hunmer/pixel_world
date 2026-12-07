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
          <ul className="grid gap-1.5">
            {maps.map((map) => (
              <li key={map.id}>
                <button
                  type="button"
                  onClick={() => onOpen(map.id)}
                  className="flex w-full items-center justify-between gap-3 rounded-md border border-transparent px-3 py-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{map.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      修订 {map.revision} · {dateFormat.format(new Date(map.updatedAt))}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground" aria-hidden>
                    打开 →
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
