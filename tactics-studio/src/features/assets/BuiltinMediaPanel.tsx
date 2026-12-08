// BuiltinMediaPanel.tsx — 固定档案专属的「内置媒体」只读浏览区。
// 数据源是 server/media-library.mjs（media_manifest.json 白名单目录）：
// 支持类目筛选、关键词搜寻与点击预览（图片大图 / 音频内联播放）。
// 这些条目不属于四种可摆放素材（terrain/plant/building/character），
// 仅供查看与预览，不能被地图/战场引用；普通档案没有该目录（404 → 整块隐藏）。
import { useEffect, useMemo, useState } from "react"
import { AudioLines, Image as ImageIcon, Search } from "lucide-react"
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
import { builtinMediaFileUrl, listBuiltinMedia, type BuiltinMediaEntry } from "./mediaApi.mjs"

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

function isAudio(entry: BuiltinMediaEntry): boolean {
  return entry.mime.startsWith("audio/")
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
  const [category, setCategory] = useState<string>("all")
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<BuiltinMediaEntry | null>(null)

  useEffect(() => {
    let cancelled = false
    setDirectory(null)
    setAvailable(true)
    setCategory("all")
    setQuery("")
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
    }
  }, [projectId])

  const categoriesInUse = useMemo(() => {
    if (!directory) return []
    const counts = new Map<string, number>()
    for (const file of directory.files) counts.set(file.category, (counts.get(file.category) ?? 0) + 1)
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([id, count]) => ({ id, count, label: directory.categories[id] ?? id }))
  }, [directory])

  const visibleFiles = useMemo(() => {
    if (!directory) return []
    const needle = query.trim().toLowerCase()
    return directory.files.filter((file) => {
      if (category !== "all" && file.category !== category) return false
      if (needle && !file.path.toLowerCase().includes(needle)) return false
      return true
    })
  }, [directory, category, query])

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
    <section id="builtin-media" className="mt-10 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">内置媒体</h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            随服务端内置内容只读提供（{directory ? `${directory.files.length} 个文件` : "…"}），可按类目筛选、搜索与预览；
            这些媒体不属于可摆放素材，仅供浏览。
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={category === "all" ? "default" : "outline"}
          onClick={() => setCategory("all")}
          aria-pressed={category === "all"}
        >
          全部{directory ? ` · ${directory.files.length}` : ""}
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
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索路径或名称…"
            className="pl-8"
            aria-label="搜索内置媒体"
          />
        </div>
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
        <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
          {visibleFiles.map((file) => (
            <li key={file.path}>
              <button
                type="button"
                onClick={() => setSelected(file)}
                className={cn(
                  "group flex w-full flex-col rounded-lg border bg-background p-2 text-left transition-colors",
                  "hover:border-primary/60 focus-visible:outline-2 focus-visible:outline-ring",
                )}
              >
                <span className="grid aspect-square place-items-center overflow-hidden rounded-md bg-muted/40">
                  {isAudio(file) ? (
                    <AudioLines className="size-8 text-muted-foreground" aria-hidden />
                  ) : (
                    <img
                      src={builtinMediaFileUrl(projectId, file.path, file.sha256)}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-contain"
                    />
                  )}
                </span>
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
              </button>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
        <ImageIcon className="size-3.5" aria-hidden />
        图片点击放大预览；音频在预览中内联播放。清单以 media_manifest.json 为准。
      </p>

      <MediaPreviewDialog entry={selected} projectId={projectId} onClose={() => setSelected(null)} />
    </section>
  )
}
