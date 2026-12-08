// BuiltinMediaPanel.tsx — 固定档案专属的「内置媒体」只读浏览区。
// 数据源是 server/media-library.mjs（media_manifest.json 白名单目录）：
// 支持两级筛选（媒体类型：图片/音频/视频 + 内容分类：BGM/特效音/角色语音等，
// 分类由服务端按路径拆分）、关键词搜寻与点击预览（图片大图 / 音频卡片上直接
// 播放 / 视频在详情对话框内播放）。
// 这些条目不属于四种可摆放素材（terrain/plant/building/character），
// 仅供查看与预览，不能被地图/战场引用；普通档案没有该目录（404 → 整块隐藏）。
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AudioLines, Film, Image as ImageIcon, LayoutGrid, Pause, Play, Search } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { AudioWaveform } from "./AudioWaveform"
import {
  builtinMediaFileUrl,
  builtinMediaThumbnailUrl,
  fetchAudioWaveform,
  listBuiltinMedia,
  type AudioWaveformData,
  type BuiltinMediaEntry,
} from "./mediaApi.mjs"

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

function isAudio(entry: BuiltinMediaEntry): boolean {
  return entry.mime.startsWith("audio/")
}

function isVideo(entry: BuiltinMediaEntry): boolean {
  return entry.mime.startsWith("video/")
}

/** 媒体类型大类（按 mime 推导；其余归 other，只在「全部」里出现）。 */
type MediaKind = "image" | "audio" | "video"

function mediaKindOf(entry: BuiltinMediaEntry): MediaKind | null {
  if (entry.mime.startsWith("image/")) return "image"
  if (entry.mime.startsWith("audio/")) return "audio"
  if (entry.mime.startsWith("video/")) return "video"
  return null
}

const KIND_LABELS: Record<MediaKind, string> = {
  image: "图片",
  audio: "音频",
  video: "视频",
}

// 分类 chips 的固定展示顺序：音频子分类（服务端拆分）在前，内容类随后；
// 未列出的分类排在末尾按标签字母序。
const CATEGORY_ORDER: Readonly<Record<string, number>> = {
  "audio-bgm": 0,
  "audio-sfx": 1,
  "audio-voice": 2,
  "audio-ambience": 3,
  audio: 4,
  characters: 5,
  buildings: 6,
  bg: 7,
  ui: 8,
  video: 9,
  misc: 10,
}

function MediaPreviewDialog({
  entry,
  projectId,
  onClose,
}: {
  entry: BuiltinMediaEntry | null
  projectId: string
  onClose: () => void
}) {
  if (!entry) return null
  return (
    <Dialog open={entry !== null} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent showCloseButton className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="break-all text-left">{entry.name}</DialogTitle>
          <DialogDescription className="break-all text-left font-mono text-[11px]">{entry.path}</DialogDescription>
        </DialogHeader>
        {isAudio(entry) ? (
          <div className="space-y-2">
            <AudioLines className="mx-auto size-10 text-muted-foreground" aria-hidden />
            <audio controls preload="none" src={builtinMediaFileUrl(projectId, entry.path, entry.sha256)} className="w-full" />
          </div>
        ) : isVideo(entry) ? (
          <div className="grid place-items-center rounded-lg border bg-muted/30 p-3">
            <video
              controls
              preload="metadata"
              src={builtinMediaFileUrl(projectId, entry.path, entry.sha256)}
              className="max-h-[62vh] w-full bg-black"
            />
          </div>
        ) : (
          <div className="grid place-items-center rounded-lg border bg-muted/30 p-3">
            <img
              src={builtinMediaFileUrl(projectId, entry.path, entry.sha256)}
              alt={`${entry.name} 预览`}
              className="max-h-[62vh] object-contain"
            />
          </div>
        )}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg border bg-muted/30 p-3 text-xs sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">类型</dt>
            <dd className="font-mono">{entry.mime}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">大小</dt>
            <dd>{formatBytes(entry.bytes)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">SHA-256</dt>
            <dd className="font-mono">{entry.sha256.slice(0, 12)}…</dd>
          </div>
        </dl>
      </DialogContent>
    </Dialog>
  )
}

export function BuiltinMediaPanel({ projectId, standalone = false }: { projectId: string; standalone?: boolean }) {
  const [directory, setDirectory] = useState<Awaited<ReturnType<typeof listBuiltinMedia>> | null>(null)
  const [available, setAvailable] = useState(true)
  const [kind, setKind] = useState<"all" | MediaKind>("all")
  const [category, setCategory] = useState<string>("all")
  const [query, setQuery] = useState("")
  // 网格列数：默认值沿用原响应式断点（2/3/5/6），之后以滑块为准。
  const [gridCols, setGridCols] = useState(() => {
    const width = typeof window === "undefined" ? 1280 : window.innerWidth
    if (width < 640) return 2
    if (width < 1024) return 3
    if (width < 1280) return 5
    return 6
  })
  const [selected, setSelected] = useState<BuiltinMediaEntry | null>(null)
  // 音频波形数据缓存（path → 数据；null = 加载失败，回退音频图标）。
  const [waveforms, setWaveforms] = useState<ReadonlyMap<string, AudioWaveformData | null>>(new Map())
  // 已请求过波形的路径（防止 effect 重入时重复拉取）。
  const requestedWaveformsRef = useRef<Set<string>>(new Set())

  // —— 卡片内联音频播放（单例：同一时间只有一个条目出声）——
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioPathRef = useRef<string | null>(null)
  const [playingPath, setPlayingPath] = useState<string | null>(null)
  const [playbackProgress, setPlaybackProgress] = useState(0)

  const stopCardAudio = useCallback(() => {
    const audio = audioRef.current
    if (audio) {
      audio.pause()
      audio.removeAttribute("src")
      audio.load()
    }
    audioRef.current = null
    audioPathRef.current = null
    setPlayingPath(null)
    setPlaybackProgress(0)
  }, [])

  const toggleCardAudio = useCallback(
    (entry: BuiltinMediaEntry) => {
      const audio = audioRef.current
      if (audio && audioPathRef.current === entry.path) {
        if (!audio.paused) {
          // 播放中 → 暂停（保留实例，下次从暂停处继续）
          audio.pause()
          setPlayingPath(null)
          return
        }
        // 暂停中 → 继续
        setPlayingPath(entry.path)
        void audio.play().catch(() => stopCardAudio())
        return
      }
      // 切换条目：销毁旧实例，从头播放新条目
      stopCardAudio()
      const next = new Audio(builtinMediaFileUrl(projectId, entry.path, entry.sha256))
      next.preload = "auto"
      next.addEventListener("ended", () => {
        if (audioRef.current === next) stopCardAudio()
      })
      next.addEventListener("timeupdate", () => {
        if (audioRef.current !== next) return
        const duration = next.duration
        setPlaybackProgress(
          Number.isFinite(duration) && duration > 0 ? Math.min(1, next.currentTime / duration) : 0,
        )
      })
      audioRef.current = next
      audioPathRef.current = entry.path
      setPlayingPath(entry.path)
      setPlaybackProgress(0)
      void next.play().catch(() => {
        if (audioRef.current === next) stopCardAudio()
      })
    },
    [projectId, stopCardAudio],
  )

  // 打开详情对话框前先停掉卡片内联播放，避免与对话框播放器双声道。
  const openPreview = useCallback(
    (entry: BuiltinMediaEntry) => {
      stopCardAudio()
      setSelected(entry)
    },
    [stopCardAudio],
  )

  useEffect(() => {
    let cancelled = false
    setDirectory(null)
    setAvailable(true)
    setKind("all")
    setCategory("all")
    setQuery("")
    setWaveforms(new Map())
    requestedWaveformsRef.current = new Set()
    listBuiltinMedia(projectId)
      .then((result) => {
        if (!cancelled) setDirectory(result)
      })
      .catch(() => {
        // 普通档案没有内置媒体目录（404），或权限不足/网络失败：整块隐藏。
        if (!cancelled) setAvailable(false)
      })
    return () => {
      cancelled = true
      stopCardAudio()
    }
  }, [projectId, stopCardAudio])

  // 目录就绪后拉取音频波形数据（服务端 ffmpeg 提取，小 JSON + immutable 缓存，
  // 失败标 null 回退图标；不做滚动懒加载——一次性并发请求量可控）。
  useEffect(() => {
    if (!directory) return
    const pending = directory.files.filter(
      (file) => isAudio(file) && !requestedWaveformsRef.current.has(file.path),
    )
    if (!pending.length) return
    for (const file of pending) requestedWaveformsRef.current.add(file.path)
    let cancelled = false
    void Promise.all(
      pending.map(async (file) => {
        try {
          return { path: file.path, waveform: await fetchAudioWaveform(projectId, file.path, file.sha256) }
        } catch {
          return { path: file.path, waveform: null }
        }
      }),
    ).then((results) => {
      if (cancelled) return
      setWaveforms((previous) => {
        const next = new Map(previous)
        for (const { path, waveform } of results) next.set(path, waveform)
        return next
      })
    })
    return () => {
      cancelled = true
    }
  }, [directory, projectId])

  // 媒体类型计数（第一级筛选按钮）：全部 + 图片/音频/视频各计数一次。
  const kindCounts = useMemo(() => {
    if (!directory) return null
    const counts: Record<"all" | MediaKind, number> = { all: directory.files.length, image: 0, audio: 0, video: 0 }
    for (const file of directory.files) {
      const fileKind = mediaKindOf(file)
      if (fileKind) counts[fileKind] += 1
    }
    return counts
  }, [directory])

  // 当前媒体类型下的文件集合：分类 chips 与网格都从这里出发。
  const filesOfKind = useMemo(() => {
    if (!directory) return []
    if (kind === "all") return directory.files
    return directory.files.filter((file) => mediaKindOf(file) === kind)
  }, [directory, kind])

  const categoriesInUse = useMemo(() => {
    if (!directory) return []
    const counts = new Map<string, number>()
    for (const file of filesOfKind) counts.set(file.category, (counts.get(file.category) ?? 0) + 1)
    const order = (id: string) => CATEGORY_ORDER[id] ?? Number.MAX_SAFE_INTEGER
    return [...counts.entries()]
      .sort(
        (a, b) =>
          order(a[0]) - order(b[0]) ||
          (directory.categories[a[0]] ?? a[0]).localeCompare(directory.categories[b[0]] ?? b[0]),
      )
      .map(([id, count]) => ({ id, count, label: directory.categories[id] ?? id }))
  }, [directory, filesOfKind])

  const visibleFiles = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return filesOfKind.filter((file) => {
      if (category !== "all" && file.category !== category) return false
      if (needle && !file.path.toLowerCase().includes(needle)) return false
      return true
    })
  }, [filesOfKind, category, query])

  // 切换媒体类型后，当前分类可能不属于该类型（如 audio-bgm 切到图片），重置分类。
  const chooseKind = useCallback((next: "all" | MediaKind) => {
    setKind(next)
    setCategory("all")
  }, [])

  // 加载失败 / 非固定档案：嵌入模式不渲染任何内容（不显示错误占位）；
  // 独立页模式（standalone）下本组件就是整页内容，给出空态说明而非空白。
  if (!available) {
    if (!standalone) return null
    return (
      <section id="builtin-media" className="mt-8 grid min-h-72 place-items-center rounded-xl border border-dashed bg-card px-6 py-10 text-center">
        <div className="max-w-sm space-y-2">
          <h2 className="text-base font-semibold">没有内置媒体目录</h2>
          <p className="text-sm text-muted-foreground">
            内置媒体仅固定档案随服务端提供；当前档案没有该目录或暂不可用。
          </p>
        </div>
      </section>
    )
  }

  return (
    <section id="builtin-media" className="mt-10">
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={kind === "all" ? "default" : "outline"}
          onClick={() => chooseKind("all")}
          aria-pressed={kind === "all"}
        >
          全部{kindCounts ? ` · ${kindCounts.all}` : ""}
        </Button>
        {(Object.keys(KIND_LABELS) as MediaKind[]).map((candidate) => (
          <Button
            key={candidate}
            type="button"
            size="sm"
            variant={kind === candidate ? "default" : "outline"}
            onClick={() => chooseKind(candidate)}
            aria-pressed={kind === candidate}
          >
            {KIND_LABELS[candidate]}{kindCounts ? ` · ${kindCounts[candidate]}` : ""}
          </Button>
        ))}
        <div className="ml-auto flex w-full items-center gap-3 sm:w-auto">
          <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索路径或名称…"
              className="pl-8"
              aria-label="搜索内置媒体"
            />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <LayoutGrid className="size-3.5 text-muted-foreground" aria-hidden />
            <input
              type="range"
              min={2}
              max={8}
              step={1}
              value={gridCols}
              onChange={(event) => setGridCols(Number(event.target.value))}
              aria-label="网格列数"
              className="h-4 w-20 cursor-pointer accent-primary sm:w-24"
            />
            <span className="font-mono text-[10px] text-muted-foreground" aria-hidden>
              {gridCols} 列
            </span>
          </div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground" aria-hidden>
          分类
        </span>
        <Button
          type="button"
          size="sm"
          variant={category === "all" ? "default" : "outline"}
          onClick={() => setCategory("all")}
          aria-pressed={category === "all"}
        >
          全部{directory ? ` · ${filesOfKind.length}` : ""}
        </Button>
        {categoriesInUse.map((candidate) => (
          <Button
            key={candidate.id}
            type="button"
            size="sm"
            variant={category === candidate.id ? "default" : "outline"}
            onClick={() => setCategory(candidate.id)}
            aria-pressed={category === candidate.id}
          >
            {candidate.label} · {candidate.count}
          </Button>
        ))}
      </div>

      {directory === null && (
        <p className="mt-6 text-sm text-muted-foreground" role="status">
          正在加载内置媒体目录…
        </p>
      )}

      {directory !== null && visibleFiles.length === 0 && (
        <p className="mt-6 text-sm text-muted-foreground">没有匹配的媒体文件。</p>
      )}

      {directory !== null && visibleFiles.length > 0 && (
        <ul
          className="mt-5 grid gap-3"
          style={{ gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}
        >
          {visibleFiles.map((file) => {
            const filePlaying = playingPath === file.path
            const audio = isAudio(file)
            return (
              // 音频横条卡片与图片同网格多列并排：宽网格（≥4 列）跨 2 格
              // 保持横条可读，窄网格（2-3 列）单格已够宽。不再独占整行。
              <li key={file.path} style={audio ? { gridColumn: gridCols >= 4 ? "span 2" : "span 1" } : undefined}>
                {/* 外层用 role="button" 而非 <button>：音频卡片封面区要内嵌真正的播放按钮，
                    避免按钮嵌套按钮的无效 HTML；键盘 Enter/Space 在此自行处理。 */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => openPreview(file)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault()
                      openPreview(file)
                    }
                  }}
                  className={cn(
                    "group flex w-full cursor-pointer flex-col rounded-lg border bg-background p-2 text-left transition-colors",
                    "hover:border-primary/60 focus-visible:outline-2 focus-visible:outline-ring",
                    filePlaying && "border-primary/70",
                    audio && "flex-row items-center gap-3 pr-3",
                  )}
                >
                  <span
                    className={cn(
                      "relative grid place-items-center overflow-hidden rounded-md bg-muted/40",
                      audio ? "h-16 w-28 shrink-0" : "aspect-square",
                    )}
                  >
                    {audio ? (
                      <>
                        {/* 波形数据由服务端 ffmpeg 提取、组件渲染（无图片）；
                            无 ffmpeg/失败时回退音频图标。 */}
                        {waveforms.get(file.path) ? (
                          <AudioWaveform
                            peaks={waveforms.get(file.path)!.peaks}
                            progress={playbackProgress}
                            playing={filePlaying}
                            className="px-1.5"
                          />
                        ) : (
                          <AudioLines
                            className={cn(
                              "size-7",
                              filePlaying ? "animate-pulse text-primary" : "text-muted-foreground",
                            )}
                            aria-hidden
                          />
                        )}
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            toggleCardAudio(file)
                          }}
                          className="absolute inset-0 grid place-items-center rounded-md focus-visible:outline-2 focus-visible:outline-ring -outline-offset-2"
                          aria-label={filePlaying ? `暂停播放 ${file.name}` : `播放 ${file.name}`}
                        >
                          <span
                            className={cn(
                              "grid size-9 place-items-center rounded-full border bg-background/85 shadow-sm transition-transform group-hover:scale-105",
                              filePlaying && "border-primary/40",
                            )}
                          >
                            {filePlaying ? (
                              <Pause className="size-4" aria-hidden />
                            ) : (
                              <Play className="size-4 translate-x-px" aria-hidden />
                            )}
                          </span>
                        </button>
                        {/* 播放进度直接体现在波形双色上（已播放柱高亮），不再叠底条。 */}
                      </>
                    ) : isVideo(file) ? (
                      // 视频没有缩略图端点（非图片 404），用图标占位；点击卡片在对话框里播放。
                      <Film className="size-8 text-muted-foreground" aria-hidden />
                    ) : (
                      <img
                        src={builtinMediaThumbnailUrl(projectId, file.path, file.sha256)}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-contain"
                      />
                    )}
                  </span>
                  {audio ? (
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium" title={file.path}>
                          {file.name}
                        </span>
                        <span className="mt-1 flex flex-wrap items-center gap-1">
                          <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                            {directory.categories[file.category] ?? file.category}
                          </Badge>
                          {file.group && (
                            <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                              {file.group}
                            </Badge>
                          )}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                        {formatBytes(file.bytes)}
                      </span>
                    </span>
                  ) : (
                    <>
                      <span className="mt-1.5 flex items-center gap-1">
                        <span className="truncate text-xs font-medium" title={file.name}>{file.name}</span>
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1">
                        <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                          {directory.categories[file.category] ?? file.category}
                        </Badge>
                        {file.group && (
                          <Badge variant="outline" className="px-1.5 py-0 text-[10px]">{file.group}</Badge>
                        )}
                        <span className="ml-auto font-mono text-[10px] text-muted-foreground">{formatBytes(file.bytes)}</span>
                      </span>
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
        <ImageIcon className="size-3.5" aria-hidden />
        图片点击放大预览；音频点击封面区直接播放/暂停，点击名称区查看详情；视频点击卡片在详情中播放。
        顶部按媒体类型（图片/音频/视频）筛选，第二行按内容分类（BGM/特效音/角色语音等）细分。清单以 media_manifest.json 为准。
      </p>

      <MediaPreviewDialog entry={selected} projectId={projectId} onClose={() => setSelected(null)} />
    </section>
  )
}
