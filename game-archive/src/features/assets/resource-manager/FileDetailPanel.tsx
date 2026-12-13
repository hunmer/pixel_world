// FileDetailPanel.tsx — 右侧常驻详情栏：预览（图/音/视/文本入口）、只读属性（路径
// 行内联复制按钮）、可编辑元数据（资源类 / 父资源 / 游戏内容三态 / 描述文本域）；
// meta 保存失败内联展示。
import { useEffect, useState } from "react"
import { Check, Copy, ExternalLink, File as FileIcon, FileText, Link2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  fetchResourceWaveform,
  resourceFileUrl,
  type ResourceClassDef,
  type ResourceFileNode,
} from "../resourceApi.mjs"
import { formatBytes, formatDuration, formatUpdatedAt, isTextMime } from "./utils"
import { AudioPlayback } from "./AudioPlayback"
import { VideoPlayback } from "./VideoPlayback"

// 描述字符上限：与后端 RESOURCE_DESCRIPTION_MAX（server/resource-tree.mjs）保持同步。
const DESCRIPTION_MAX = 500

export function FileDetailPanel({
  projectId,
  file,
  classes,
  allFiles,
  busy,
  error,
  linkedAssets,
  onOpenAsset,
  onPatchMeta,
  onOpenEditor,
}: {
  projectId: string
  file: ResourceFileNode
  classes: ResourceClassDef[]
  allFiles: ResourceFileNode[]
  busy: boolean
  error: string
  /** 反查到的素材档案关联（主图/档案槽 sha256/同名），空数组不渲染。 */
  linkedAssets: { id: string; label: string; relation: string }[]
  /** 点击关联跳转素材编辑工作区（?view=asset-editor&asset=<id>）。 */
  onOpenAsset: (assetId: string) => void
  onPatchMeta: (patch: { class?: string; parentId?: string | null; inGame?: boolean | null; description?: string | null }) => void
  onOpenEditor: (file: ResourceFileNode) => void
}) {
  const parentOptions = allFiles.filter((candidate) => candidate.id !== file.id)
  const inGameValue = file.inGame === null ? "default" : file.inGame ? "yes" : "no"
  const classLabel = classes.find((item) => item.key === file.class)?.label

  // 描述本地草稿：与后端 RESOURCE_DESCRIPTION_MAX 同步的字符上限；
  // 文件切换（含保存后 reload）时以服务端值重置。
  const [descriptionDraft, setDescriptionDraft] = useState(file.description ?? "")
  useEffect(() => {
    setDescriptionDraft(file.description ?? "")
  }, [file.id, file.description])
  const descriptionDirty = descriptionDraft !== (file.description ?? "")
  const descriptionOverLimit = descriptionDraft.length > DESCRIPTION_MAX

  // 路径复制：成功后 2 秒内图标换勾、title 显示“已复制”；切换文件时复位。
  // 剪贴板不可用（非安全上下文等）静默失败——路径本身已明文展示，可手动选中复制。
  const [pathCopied, setPathCopied] = useState(false)
  useEffect(() => {
    setPathCopied(false)
  }, [file.id])
  const copyPath = () => {
    void navigator.clipboard
      ?.writeText(file.path)
      .then(() => {
        setPathCopied(true)
        window.setTimeout(() => setPathCopied(false), 2000)
      })
      .catch(() => {})
  }

  return (
    <section className="scroll-area min-h-0 flex-1 overflow-y-auto rounded-xl border bg-card p-4" aria-label="资源详情">
      <div className="grid gap-4">
        {/* 预览区：图片直接显示（max-w 自适应面板宽）；音频/视频走自定义播放组件（波形+控制条）；文本给编辑入口。 */}
        <div className="grid min-h-32 min-w-0 place-items-center overflow-hidden rounded-lg border bg-muted/30 p-3">
          {file.mime.startsWith("image/") ? (
            <img
              src={resourceFileUrl(projectId, file.path, file.sha256)}
              alt={`${file.name} 预览`}
              className="max-h-48 max-w-full object-contain"
            />
          ) : file.mime.startsWith("audio/") ? (
            <AudioPlayback
              className="w-full"
              src={resourceFileUrl(projectId, file.path, file.sha256)}
              name={file.name}
              duration={file.duration}
              fetchPeaks={(signal) => fetchResourceWaveform(projectId, file.path, file.sha256, signal)}
            />
          ) : file.mime.startsWith("video/") ? (
            <VideoPlayback
              className="w-full"
              src={resourceFileUrl(projectId, file.path, file.sha256)}
              name={file.name}
            />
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
            <div className="flex items-start justify-between gap-1">
              <p className="min-w-0 break-all font-mono text-[11px] text-muted-foreground">{file.path}</p>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="shrink-0 text-muted-foreground"
                aria-label={pathCopied ? "已复制路径" : "复制文件路径"}
                title={pathCopied ? "已复制" : "复制文件路径"}
                onClick={copyPath}
              >
                {pathCopied ? <Check aria-hidden /> : <Copy aria-hidden />}
              </Button>
            </div>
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
            {linkedAssets.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {linkedAssets.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => onOpenAsset(asset.id)}
                    title={`在素材编辑工作区打开 ${asset.label}（${asset.relation}）`}
                    className="inline-flex max-w-full items-center gap-1 rounded-md border bg-muted/40 px-2 py-1 text-xs transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <Link2 className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{asset.label}</span>
                    <span className="shrink-0 text-muted-foreground">{asset.relation}</span>
                    <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                  </button>
                ))}
              </div>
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

            <div className="space-y-1 text-xs text-muted-foreground">
              <div className="flex items-center justify-between">
                <label htmlFor="resource-description">描述</label>
                <span className={descriptionOverLimit ? "font-medium text-destructive" : undefined}>
                  {descriptionDraft.length}/{DESCRIPTION_MAX}
                </span>
              </div>
              <Textarea
                id="resource-description"
                value={descriptionDraft}
                rows={3}
                disabled={busy}
                aria-label="资源描述"
                placeholder="可选：写一句素材说明（来源、用途、注意事项…）"
                className="min-h-0 resize-y text-xs"
                onChange={(event) => setDescriptionDraft(event.target.value)}
              />
              <div className="flex items-center justify-between">
                {descriptionOverLimit && (
                  <p className="text-destructive" role="alert">
                    超出 {descriptionDraft.length - DESCRIPTION_MAX} 字符
                  </p>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="ml-auto"
                  disabled={busy || !descriptionDirty || descriptionOverLimit}
                  onClick={() => onPatchMeta({ description: descriptionDraft.trim() || null })}
                >
                  保存描述
                </Button>
              </div>
            </div>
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
