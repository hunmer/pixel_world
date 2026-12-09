// FileDetailPanel.tsx — 右侧常驻详情栏：预览（图/音/视/文本入口）、只读属性、
// 可编辑元数据（资源类 / 父资源 / 游戏内容三态）；meta 保存失败内联展示。
import { File as FileIcon, FileText, Music, ScanSearch } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  resourceFileUrl,
  type ResourceClassDef,
  type ResourceFileNode,
} from "../resourceApi.mjs"
import { formatBytes, formatDuration, formatUpdatedAt, isTextMime } from "./utils"

export function FileDetailPanel({
  projectId,
  file,
  classes,
  allFiles,
  busy,
  error,
  mediaBusy,
  onPatchMeta,
  onOpenEditor,
  onScanMedia,
}: {
  projectId: string
  file: ResourceFileNode
  classes: ResourceClassDef[]
  allFiles: ResourceFileNode[]
  busy: boolean
  error: string
  mediaBusy: boolean
  onPatchMeta: (patch: { class?: string; parentId?: string | null; inGame?: boolean | null }) => void
  onOpenEditor: (file: ResourceFileNode) => void
  onScanMedia: (file: ResourceFileNode) => void
}) {
  const parentOptions = allFiles.filter((candidate) => candidate.id !== file.id)
  const inGameValue = file.inGame === null ? "default" : file.inGame ? "yes" : "no"
  const classLabel = classes.find((item) => item.key === file.class)?.label

  return (
    <section className="scroll-area min-h-0 flex-1 overflow-y-auto rounded-xl border bg-card p-4" aria-label="资源详情">
      <div className="grid gap-4">
        {/* 预览区：图片直接显示；音频/视频控件播放；文本给编辑入口。 */}
        <div className="grid min-h-32 place-items-center rounded-lg border bg-muted/30 p-3">
          {file.mime.startsWith("image/") ? (
            <img
              src={resourceFileUrl(projectId, file.path, file.sha256)}
              alt={`${file.name} 预览`}
              className="max-h-48 object-contain"
            />
          ) : file.mime.startsWith("audio/") ? (
            <div className="w-full space-y-2 text-center">
              <Music className="mx-auto size-8 text-muted-foreground" aria-hidden />
              <audio controls preload="none" src={resourceFileUrl(projectId, file.path, file.sha256)} className="w-full" />
            </div>
          ) : file.mime.startsWith("video/") ? (
            <video controls preload="metadata" src={resourceFileUrl(projectId, file.path, file.sha256)} className="max-h-48 w-full bg-black" />
          ) : isTextMime(file.mime) ? (
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenEditor(file)}>
              <FileText aria-hidden />
              打开文本编辑器
            </Button>
          ) : (
            <FileIcon className="size-8 text-muted-foreground" aria-hidden />
          )}
        </div>

        {/* 字段区：只读属性 + 可编辑元数据（类 / 父引用 / 游戏内容三态）。 */}
        <div className="min-w-0 space-y-3">
          <div className="space-y-1">
            <p className="truncate text-sm font-medium">{file.name}</p>
            <p className="break-all font-mono text-[11px] text-muted-foreground">{file.path}</p>
            <p className="font-mono text-[11px] text-muted-foreground">
              id {file.id} · {file.mime} · {formatBytes(file.bytes)} · {formatUpdatedAt(file.updatedAt)}
            </p>
            {(file.width !== null || file.duration !== null) && (
              <p className="font-mono text-[11px] text-muted-foreground">
                {file.width !== null && file.height !== null ? `${file.width}×${file.height}` : ""}
                {file.width !== null && file.height !== null && file.duration !== null ? " · " : ""}
                {file.duration !== null ? formatDuration(file.duration) : ""}
              </p>
            )}
            {(file.mime.startsWith("image/") || file.mime.startsWith("audio/") || file.mime.startsWith("video/")) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="justify-self-start"
                disabled={mediaBusy}
                onClick={() => onScanMedia(file)}
                title="后端重新探测媒体元数据：图片读图片头，音视频用 ffprobe 解析。"
              >
                <ScanSearch aria-hidden />
                {mediaBusy ? "探测中…" : "重新探测媒体数据"}
              </Button>
            )}
          </div>

          <div className="grid gap-2">
            <label className="space-y-1 text-xs text-muted-foreground">
              <span>资源类</span>
              <Select
                value={file.class}
                disabled={busy}
                onValueChange={(key) => onPatchMeta({ class: key })}
              >
                <SelectTrigger className="h-8 w-full text-xs" aria-label="资源类">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {classes.map((item) => (
                    <SelectItem key={item.key} value={item.key}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>

            <label className="space-y-1 text-xs text-muted-foreground">
              <span>父资源</span>
              <Select
                value={file.parentId ?? "__none__"}
                disabled={busy}
                onValueChange={(value) => onPatchMeta({ parentId: value === "__none__" ? null : value })}
              >
                <SelectTrigger className="h-8 w-full text-xs" aria-label="父资源">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">无</SelectItem>
                  {parentOptions.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      {candidate.label || candidate.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>

            <label className="space-y-1 text-xs text-muted-foreground">
              <span>游戏内容（当前生效：{file.effectiveInGame ? "游戏内容" : "开发资料"}）</span>
              <Select value={inGameValue} disabled={busy} onValueChange={(value) => onPatchMeta({ inGame: value === "default" ? null : value === "yes" })}>
                <SelectTrigger className="h-8 w-full text-xs" aria-label="游戏内容">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">跟随类默认{classLabel ? `（${classLabel}）` : ""}</SelectItem>
                  <SelectItem value="yes">是（游戏内容）</SelectItem>
                  <SelectItem value="no">否（开发资料）</SelectItem>
                </SelectContent>
              </Select>
            </label>
          </div>

          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
