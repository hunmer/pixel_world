// ChapterSidebar.tsx — 左侧章节列表侧栏：单击定位画布到对应章节（高亮当前项），双击
// 打开详情，hover 铅笔编辑章节源信息；底部为章节 JSON 导入（onImport 触发工作区
// 共享的隐藏 file input）与「适配全部章节」入口（onFitAll 同时清除高亮）。
import { BookOpen, Film, Map, Maximize2, MessageSquare, Pencil, Upload, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import type { ResourceFileNode } from "../assets/resourceApi.mjs"
import type { MapMeta } from "../maps/types"
import type { StoryChapter } from "./api"
import { writeFlowItem, type FlowDropItem } from "./flowDrag"
import { chapterLane, LANE_STYLE } from "./layout"

function PaletteItem({ item, title, subtitle, icon: Icon, canAdd, onAdd }: {
  item: FlowDropItem
  title: string
  subtitle: string
  icon: LucideIcon
  canAdd: boolean
  onAdd: (item: FlowDropItem, title: string) => void
}) {
  return (
    <li>
      <button
        type="button"
        disabled={!canAdd}
        draggable={canAdd}
        onDragStart={(event) => writeFlowItem(event.dataTransfer, item)}
        onClick={() => onAdd(item, title)}
        title={subtitle}
        className={cn(
          "flex w-full items-center gap-2 rounded-lg border border-transparent p-2 text-left text-xs",
          canAdd && "cursor-grab hover:border-border hover:bg-background active:cursor-grabbing",
        )}
      >
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0">
          <span className="block truncate font-medium">{title}</span>
          <span className="block truncate text-[10px] text-muted-foreground">{subtitle}</span>
        </span>
      </button>
    </li>
  )
}

export function ChapterSidebar({
  chapters,
  maps,
  mapsLoading,
  mapsError,
  onRetryMaps,
  onSelectMap,
  videos,
  videosError,
  videosLoading,
  onRefreshVideos,
  onAddItem,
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
  videos: ResourceFileNode[] | null
  videosError: string | null
  videosLoading: boolean
  onRefreshVideos: () => void
  onAddItem: (item: FlowDropItem, title: string) => void
  activeChapterId: string | null
  importing: boolean
  canImport: boolean
  draggableItems: boolean
  /** 单击章节：定位画布并设为高亮当前项。 */
  onSelect: (chapterId: string) => void
  /** 双击章节：打开详情。 */
  onOpenDetail: (chapterId: string) => void
  /** hover 铅笔：编辑章节源信息（标题 / 舞台名）。 */
  onEditChapter: (chapter: StoryChapter) => void
  /** 导入章节 JSON：触发工作区共享的隐藏 file input。 */
  onImport: () => void
  /** 适配全部章节：重置缩放并清除章节高亮。 */
  onFitAll: () => void
}) {
  // 流程的 scene 只存幕 ID；重复 ID 统一展示并使用服务端实际解析的首项。
  const seenScenes = new Set<string>()
  const dialogues = chapters.flatMap((chapter) => chapter.scenes.flatMap((scene) => {
    if (seenScenes.has(scene.id)) return []
    seenScenes.add(scene.id)
    return [{ chapter, scene }]
  }))
  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-slate-200 bg-slate-50/70 dark:border-white/[0.08] dark:bg-white/[0.03]">
      <Tabs defaultValue="chapters" className="min-h-0 flex-1 gap-0">
        <div className="border-b border-slate-200 p-2 dark:border-white/[0.08]">
          <TabsList aria-label="流程素材" className="w-full">
            <TabsTrigger value="chapters" className="gap-1 px-1.5 text-xs"><BookOpen className="size-3.5" />章节</TabsTrigger>
            <TabsTrigger value="maps" className="gap-1 px-1.5 text-xs"><Map className="size-3.5" />地图</TabsTrigger>
            <TabsTrigger value="videos" className="gap-1 px-1.5 text-xs"><Film className="size-3.5" />视频</TabsTrigger>
            <TabsTrigger value="dialogues" className="gap-1 px-1.5 text-xs"><MessageSquare className="size-3.5" />对话</TabsTrigger>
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
        <TabsContent value="videos" className="scroll-area min-h-0 p-2">
          <div className="flex items-center justify-between gap-2 p-2 text-xs text-muted-foreground">
            <span>剧情视频 · {videos?.length ?? "…"}</span>
            <Button type="button" variant="outline" size="sm" disabled={videosLoading} onClick={onRefreshVideos}>
              {videosError ? "重试" : "刷新"}
            </Button>
          </div>
          {videosLoading && <p className="p-2 text-xs text-muted-foreground" role="status">正在读取视频…</p>}
          {videosError && <p className="p-2 text-xs text-destructive" role="alert">{videosError}</p>}
          {!videosLoading && !videosError && videos?.length === 0 && (
            <p className="p-2 text-xs text-muted-foreground">还没有可用视频。请先在资源管理器中导入 Ogg Theora（.ogv）视频，再刷新。</p>
          )}
          {draggableItems && !!videos?.length && <p className="p-2 text-xs text-muted-foreground">拖入流程，或点击选择流程。</p>}
          <ul className="space-y-1">
            {videos?.map((video) => (
              <PaletteItem key={video.path} item={{ kind: "video", refId: video.path }} title={video.description || video.name} subtitle={video.path}
                icon={Film} canAdd={draggableItems} onAdd={onAddItem} />
            ))}
          </ul>
        </TabsContent>
        <TabsContent value="dialogues" className="scroll-area min-h-0 p-2">
          {dialogues.length === 0 && <p className="p-2 text-xs text-muted-foreground">导入含有对话幕的章节 JSON 后，可将对话加入流程。</p>}
          {draggableItems && dialogues.length > 0 && <p className="p-2 text-xs text-muted-foreground">拖入流程，或点击选择流程。</p>}
          <ul className="space-y-1">
            {dialogues.map(({ chapter, scene }) => (
              <PaletteItem key={scene.id} item={{ kind: "scene", refId: scene.id }} title={scene.title ?? scene.id}
                subtitle={`${chapter.title ?? chapter.id} · ${scene.lineCount} 台词`} icon={MessageSquare}
                canAdd={draggableItems} onAdd={onAddItem} />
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
