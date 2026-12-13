// ChapterSidebar.tsx — 左侧章节列表侧栏：单击定位画布到对应章节（高亮当前项），双击
// 打开只读详情，hover 铅笔编辑章节源信息；底部为章节 JSON 导入（onImport 触发工作区
// 共享的隐藏 file input）与「适配全部章节」入口（onFitAll 同时清除高亮）。
import { BookOpen, Map, Maximize2, Pencil, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import type { MapMeta } from "../maps/types"
import type { StoryChapter } from "./api"
import { writeFlowItem } from "./flowDrag"
import { chapterLane, LANE_STYLE } from "./layout"

export function ChapterSidebar({
  chapters,
  maps,
  mapsLoading,
  mapsError,
  onRetryMaps,
  onSelectMap,
  activeChapterId,
  importing,
  canImport,
  draggableItems,
  onSelect,
  onOpenDetail,
  onEditChapter,
  onImport,
  onFitAll,
}: {
  chapters: StoryChapter[]
  maps: MapMeta[]
  mapsLoading: boolean
  mapsError: string | null
  onRetryMaps: () => void
  onSelectMap: (mapId: string) => void
  activeChapterId: string | null
  importing: boolean
  canImport: boolean
  draggableItems: boolean
  /** 单击章节：定位画布并设为高亮当前项。 */
  onSelect: (chapterId: string) => void
  /** 双击章节：打开只读详情。 */
  onOpenDetail: (chapterId: string) => void
  /** hover 铅笔：编辑章节源信息（标题 / 舞台名）。 */
  onEditChapter: (chapter: StoryChapter) => void
  /** 导入章节 JSON：触发工作区共享的隐藏 file input。 */
  onImport: () => void
  /** 适配全部章节：重置缩放并清除章节高亮。 */
  onFitAll: () => void
}) {
  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-slate-200 bg-slate-50/70 dark:border-white/[0.08] dark:bg-white/[0.03]">
      <Tabs defaultValue="chapters" className="min-h-0 flex-1 gap-0">
        <div className="border-b border-slate-200 p-2 dark:border-white/[0.08]">
          <TabsList aria-label="流程素材" className="w-full">
            <TabsTrigger value="chapters"><BookOpen />章节</TabsTrigger>
            <TabsTrigger value="maps"><Map />地图</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="chapters" className="scroll-area min-h-0 p-2">
        {chapters.length === 0 && <p className="p-2 text-xs text-muted-foreground">导入章节 JSON 后可拖入流程。</p>}
        <ul className="space-y-1">
          {chapters.map((chapter) => {
            const lane = LANE_STYLE[chapterLane(chapter.id)]
            const lineCount = chapter.scenes.reduce((sum, scene) => sum + scene.lineCount, 0)
            const active = activeChapterId === chapter.id
            return (
              <li key={chapter.id} className="group/item relative">
                <button
                  type="button"
                  draggable={draggableItems}
                  onDragStart={(event) => writeFlowItem(event.dataTransfer, { kind: "chapter", refId: chapter.id })}
                  onClick={() => onSelect(chapter.id)}
                  onDoubleClick={() => onOpenDetail(chapter.id)}
                  className={cn(
                    "w-full rounded-lg border px-2.5 py-2 pr-7 text-left transition-colors",
                    draggableItems && "cursor-grab active:cursor-grabbing",
                    active
                      ? "border-indigo-300 bg-white shadow-sm ring-1 ring-indigo-300 dark:border-indigo-400/50 dark:bg-indigo-400/10 dark:ring-indigo-400/30"
                      : "border-transparent hover:border-slate-200 hover:bg-white dark:hover:border-white/[0.08] dark:hover:bg-white/[0.05]",
                  )}
                >
                  <div className="flex items-center gap-1.5">
                    <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium", lane.badge)}>
                      {chapter.id}
                    </span>
                    <span className="truncate text-[10px] text-slate-400 dark:text-slate-500">
                      {chapter.scenes.length} 幕 · {lineCount} 台词
                    </span>
                  </div>
                  <div className="mt-1 line-clamp-2 text-xs font-medium leading-relaxed text-slate-700 dark:text-slate-300">
                    {chapter.title ?? chapter.id}
                  </div>
                </button>
                <button
                  type="button"
                  title="编辑章节信息"
                  aria-label="编辑章节信息"
                  className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-md text-slate-400 opacity-0 transition-opacity hover:bg-indigo-50 hover:text-indigo-600 focus-visible:opacity-100 group-hover/item:opacity-100 dark:text-slate-500 dark:hover:bg-indigo-400/15 dark:hover:text-indigo-300"
                  onClick={(event) => {
                    event.stopPropagation()
                    onEditChapter(chapter)
                  }}
                >
                  <Pencil className="h-3 w-3" />
                </button>
              </li>
            )
          })}
        </ul>
        </TabsContent>
        <TabsContent value="maps" className="scroll-area min-h-0 p-2">
          {mapsLoading && <p className="p-2 text-xs text-muted-foreground" role="status">正在读取地图…</p>}
          {mapsError && (
            <div className="space-y-2 p-2 text-xs text-muted-foreground">
              <p role="alert">{mapsError}</p>
              <Button variant="outline" size="sm" onClick={onRetryMaps}>重试</Button>
            </div>
          )}
          {!mapsLoading && !mapsError && maps.length === 0 && <p className="p-2 text-xs text-muted-foreground">档案里还没有地图。</p>}
          <ul className="space-y-1">
            {maps.map((map) => (
              <li key={map.id}>
                <button
                  type="button"
                  draggable={draggableItems}
                  onClick={() => onSelectMap(map.id)}
                  onDragStart={(event) => writeFlowItem(event.dataTransfer, { kind: "map", refId: map.id })}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg border border-transparent p-2 text-left text-xs font-medium hover:border-slate-200 hover:bg-white dark:hover:border-white/[0.08] dark:hover:bg-white/[0.05]",
                    draggableItems && "cursor-grab active:cursor-grabbing",
                  )}
                >
                  {map.thumbnail ? (
                    <img src={map.thumbnail} alt="" draggable={false} loading="lazy" className="h-8 w-10 shrink-0 rounded object-contain" />
                  ) : <Map className="h-8 w-10 shrink-0 rounded bg-muted p-2 text-muted-foreground" />}
                  <span className="min-w-0 truncate">{map.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </TabsContent>
      </Tabs>
      <div className="border-t border-slate-200 p-2 dark:border-white/[0.08]">
        <Button variant="outline" size="sm" className="w-full text-[11px]" disabled={!canImport} onClick={onImport}>
          <Upload className="h-3.5 w-3.5" />
          {importing ? "导入中…" : "导入章节 JSON"}
        </Button>
        <Button variant="outline" size="sm" className="mt-1 w-full text-[11px]" onClick={onFitAll}>
          <Maximize2 className="h-3.5 w-3.5" />
          适配整个画布
        </Button>
      </div>
    </aside>
  )
}
