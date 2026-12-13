// ChapterDetailDialog.tsx — 章节只读详情（双击列表章节 / 画布幕节点打开）：自取数展示
// story/captions/<chapter>.json 的完整对话（说话人配色 / 旁白斜体 / 情绪与音效徽标 /
// 选项与去向），focusSceneId 让对应幕滚动到视野并高亮。条件挂载：每次打开重新拉取。
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { getStoryChapterSource, StoryApiError, type StoryChapterSource } from "./api"
import { SpeakerAvatar } from "./SpeakerAvatar"

function speakerOf(speakers: StoryChapterSource["speakers"], speakerId: string | undefined) {
  const id = speakerId?.trim() || "unknown"
  const meta = speakers?.[id]
  return {
    label: meta?.name?.trim() ? meta.name.trim() : id,
    color: meta?.color?.trim() || null,
    title: meta?.title?.trim() || null,
    side: meta?.side ?? null,
    // res:// 立绘路径：无值/非 res://assets/ 前缀时 SpeakerAvatar 自行回退首字符圆标
    portrait: meta?.portrait?.trim() || null,
  }
}

export function ChapterDetailDialog({
  projectId,
  chapterId,
  focusSceneId,
  onClose,
}: {
  projectId: string
  chapterId: string
  focusSceneId: string | null
  onClose: () => void
}) {
  const [data, setData] = useState<StoryChapterSource | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    setData(null)
    getStoryChapterSource(projectId, chapterId)
      .then(({ chapter }) => {
        if (!cancelled) setData(chapter)
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof StoryApiError ? cause.message : "读取章节详情失败，请稍后重试。")
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [projectId, chapterId])

  useEffect(() => {
    if (!data || !focusSceneId) return
    window.document.getElementById(`story-detail-scene-${focusSceneId}`)?.scrollIntoView({ block: "center" })
  }, [data, focusSceneId])

  const scenes = data?.scenes ?? []
  const lineTotal = scenes.reduce(
    (sum, scene) => sum + (scene.lines?.length ?? 0),
    0,
  )
  const speakerEntries = Object.entries(data?.speakers ?? {})
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <div className="border-b border-slate-200 px-5 py-4 dark:border-white/[0.08]">
          <DialogHeader className="space-y-1.5 text-left">
            <DialogTitle className="text-base">{data?.chapter_title?.trim() || chapterId}</DialogTitle>
            <DialogDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">{chapterId}</span>
              {data?.stage_name && (
                <span className="text-[11px] text-slate-400 dark:text-slate-500">舞台 · {data.stage_name}</span>
              )}
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                {scenes.length} 幕 · {lineTotal} 台词
              </span>
            </DialogDescription>
          </DialogHeader>
          {speakerEntries.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {speakerEntries.map(([speakerId, meta]) => (
                <span
                  key={speakerId}
                  title={meta?.title || speakerId}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] text-slate-600 dark:border-white/[0.08] dark:bg-white/[0.05] dark:text-slate-300"
                >
                  <span
                    className="h-2 w-2 rounded-full border border-slate-300 dark:border-slate-600"
                    style={{ backgroundColor: meta?.color?.trim() || "var(--story-speaker-dot)" }}
                  />
                  {meta?.name?.trim() || speakerId}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading && (
            <p className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">读取章节详情…</p>
          )}
          {!loading && error && (
            <div className="py-8 text-center">
              <p className="text-xs text-rose-500">{error}</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={onClose}>
                关闭
              </Button>
            </div>
          )}
          {!loading && !error && scenes.length === 0 && (
            <p className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">该章节暂无场景数据。</p>
          )}
          {!loading && !error && scenes.length > 0 && (
            <div className="space-y-4">
              {scenes.map((scene) => (
                <section
                  key={scene.id}
                  id={`story-detail-scene-${scene.id}`}
                  className={cn(
                    "rounded-xl border border-slate-200 bg-white px-3.5 py-3 dark:border-white/[0.08] dark:bg-slate-900",
                    scene.id === focusSceneId && "ring-2 ring-indigo-300 dark:ring-indigo-400/50",
                  )}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <h4 className="text-sm font-medium text-slate-800 dark:text-slate-200">{scene.title || scene.id}</h4>
                    <div className="flex flex-wrap items-center gap-x-2 text-[10px] text-slate-400 dark:text-slate-500">
                      <span className="font-mono">{scene.id}</span>
                      {scene.trigger && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-white/10">{scene.trigger}</span>
                      )}
                      {scene.location && <span>{scene.location}</span>}
                      {scene.bgm && <span>BGM · {scene.bgm}</span>}
                      <span>{scene.lines?.length ?? 0} 台词</span>
                    </div>
                  </div>
                  {scene.lines && scene.lines.length > 0 && (
                    <ul className="mt-2.5 space-y-1.5">
                      {scene.lines.map((line, index) => {
                        const isNarrator = line.speaker === "narrator"
                        const speaker = speakerOf(data?.speakers ?? {}, line.speaker)
                        return (
                          <li
                            key={`${scene.id}-line-${index}`}
                            className="flex items-start gap-2 text-xs leading-relaxed"
                          >
                            {/* 旁白与角色行正文起点对齐（头像 28 + 间距 6 + 人名列 70 = 104） */}
                            {isNarrator ? (
                              <span className="w-[104px] shrink-0" />
                            ) : (
                              <span className="flex w-[104px] shrink-0 items-start gap-1.5">
                                <SpeakerAvatar
                                  speakerId={line.speaker ?? ""}
                                  name={speaker.label}
                                  color={speaker.color}
                                  portrait={speaker.portrait}
                                  title={speaker.title ?? line.speaker}
                                  className="size-7"
                                />
                                <span
                                  className="min-w-0 flex-1 truncate text-right font-medium leading-7"
                                  style={{ color: speaker.color ?? "var(--story-speaker-fg)" }}
                                  title={speaker.title ?? line.speaker}
                                >
                                  {speaker.label}
                                </span>
                              </span>
                            )}
                            <span
                              className={cn(
                                "min-w-0 flex-1",
                                isNarrator
                                  ? "italic text-slate-500 dark:text-slate-400"
                                  : "text-slate-700 dark:text-slate-300",
                              )}
                            >
                              {line.text}
                              {(line.emotion && line.emotion !== "neutral") || line.sfx ? (
                                <span className="ml-1.5 inline-flex translate-y-[-1px] gap-1 align-middle">
                                  {line.emotion && line.emotion !== "neutral" && (
                                    <span className="rounded bg-slate-100 px-1 py-px text-[9px] text-slate-400 dark:bg-white/10 dark:text-slate-500">
                                      {line.emotion}
                                    </span>
                                  )}
                                  {line.sfx && (
                                    <span className="rounded bg-emerald-50 px-1 py-px text-[9px] text-emerald-600 dark:bg-emerald-400/10 dark:text-emerald-300">
                                      {line.sfx}
                                    </span>
                                  )}
                                </span>
                              ) : null}
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                  {scene.choices && scene.choices.length > 0 && (
                    <div className="mt-2.5 border-t border-dashed border-slate-200 pt-2 dark:border-white/[0.08]">
                      <p className="mb-1.5 text-[10px] font-medium tracking-wide text-amber-600 dark:text-amber-400">选项</p>
                      <ul className="space-y-1">
                        {scene.choices.map((choice) => (
                          <li
                            key={choice.id}
                            className="flex items-baseline gap-1.5 text-xs text-slate-700 dark:text-slate-300"
                          >
                            <span className="text-amber-500">↳</span>
                            <span className="min-w-0 flex-1">{choice.label}</span>
                            {choice.next_scene && (
                              <span className="shrink-0 font-mono text-[10px] text-slate-400 dark:text-slate-500">
                                → {choice.next_scene}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
