// FileCard.tsx — 素材卡片：缩略图（图片/视频/音频波形/文件图标，列表视图下切横排
// 小图）+ 名称/大小/时长 + 资源类·引用·游戏内容徽标；列表视图下音频卡叠加圆形
// 播放按钮（复用页级 <audio>）。右键菜单：打开/复制路径/定位/重扫/重命名/移动/删除。
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  Copy,
  Eye,
  FolderInput,
  FolderSearch,
  Link2,
  Pause,
  Pencil,
  Play,
  ScanSearch,
  Shield,
  Trash2,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { resourceFileUrl, type ResourceClassDef, type ResourceFileNode } from "../resourceApi.mjs"
import { ResourceAudioThumbnail } from "./ResourceAudioThumbnail"
import { type DialogState } from "./types"
import { fileIconFor, formatBytes, formatDuration, isTextMime } from "./utils"

export function FileCard({
  projectId,
  file,
  listView,
  active,
  classes,
  playingUrl,
  onToggleAudioPreview,
  onOpenFile,
  onSelect,
  onReveal,
  onScanMedia,
  onSetDialog,
}: {
  projectId: string
  file: ResourceFileNode
  /** 列表视图（true）：横排小缩略图 + 播放按钮叠加。 */
  listView: boolean
  /** 当前选中（选中路径与卡片路径相等）。 */
  active: boolean
  /** 资源类定义（卡片显示类徽标）。 */
  classes: ResourceClassDef[]
  /** 正在试听的音频 URL（页级 <audio> 播放态）。 */
  playingUrl: string | null
  /** 列表视图音频试听切换。 */
  onToggleAudioPreview: (file: ResourceFileNode, src: string) => void
  /** 双击与右键"打开"共用（图片/视频进查看器，文本进只读预览对话框）。 */
  onOpenFile: (file: ResourceFileNode) => void
  /** 单击/右键选中。 */
  onSelect: (path: string) => void
  /** 定位到系统资源管理器。 */
  onReveal: (path: string) => void
  /** 重新探测媒体数据（仅媒体文件入口显示）。 */
  onScanMedia: (file: ResourceFileNode) => void
  /** 打开对话框（rename/move/delete）。 */
  onSetDialog: (dialog: DialogState) => void
}) {
  const Icon = fileIconFor(file.mime)
  const src = resourceFileUrl(projectId, file.path, file.sha256)
  const isAudio = file.mime.startsWith("audio/")
  const isPlaying = playingUrl === src
  const classDef = classes.find((item) => item.key === file.class)
  // 媒体文件（图片/音频/视频）才能重新探测元数据。
  const isMediaFile =
    file.mime.startsWith("image/") ||
    file.mime.startsWith("audio/") ||
    file.mime.startsWith("video/")
  // 双击与右键菜单“打开”共用：图片/视频进全屏查看器，文本进只读预览对话框。
  const canOpen =
    file.mime.startsWith("image/") || file.mime.startsWith("video/") || isTextMime(file.mime)
  const openFile = () => onOpenFile(file)
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="relative">
          <button
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(file.path)}
            onDoubleClick={openFile}
            onContextMenu={() => onSelect(file.path)}
            title={
              file.mime.startsWith("image/") || file.mime.startsWith("video/")
                ? "单击选中；双击全屏查看"
                : isTextMime(file.mime)
                  ? "单击选中；双击预览文本内容"
                  : file.path
            }
            className={cn(
              "relative flex w-full min-w-0 gap-2 rounded-xl border bg-background text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
              listView ? "items-center px-3 py-2" : "flex-col p-3",
              active && "border-primary bg-accent/40",
            )}
          >
            {file.official && (
              <Badge
                variant="warning"
                className={cn("absolute right-2 top-2 z-10 gap-0.5 px-1.5 py-0.5 text-[10px] shadow-sm", listView && "top-1/2 -translate-y-1/2")}
                title="官方资源：全局共享，改动影响所有项目"
              >
                <Shield aria-hidden />
              </Badge>
            )}
            <div className={cn("overflow-hidden rounded-lg bg-muted/40", listView && "h-10 w-16 shrink-0")}>
              {file.mime.startsWith("image/") ? (
                <img
                  src={src}
                  alt=""
                  loading="lazy"
                  width={file.width || undefined}
                  height={file.height || undefined}
                  className={cn("block w-full object-contain", listView ? "h-full" : "h-auto")}
                  style={!listView && (!file.width || !file.height) ? { aspectRatio: "auto 16 / 9" } : undefined}
                />
              ) : file.mime.startsWith("video/") ? (
                <video
                  src={src}
                  preload="metadata"
                  muted
                  playsInline
                  tabIndex={-1}
                  className={cn("block w-full object-contain", listView ? "h-full" : "h-auto")}
                  style={!listView ? { aspectRatio: file.width && file.height ? `auto ${file.width} / ${file.height}` : "auto 16 / 9" } : undefined}
                />
              ) : isAudio ? (
                <div className={listView ? "h-full" : "aspect-video"}>
                  <ResourceAudioThumbnail key={src} projectId={projectId} path={file.path} sha256={file.sha256} />
                </div>
              ) : (
                <div className={cn("grid place-items-center", listView ? "h-full" : "min-h-20")}>
                  <Icon className={cn("text-muted-foreground", listView ? "size-5" : "size-8")} aria-hidden />
                </div>
              )}
            </div>
            <span className={cn("min-w-0", listView ? "flex-1 pr-8" : "shrink-0")}>
              <span className="block truncate text-sm font-medium">{file.name || file.label}</span>
              <span className="mt-0.5 block text-[11px] text-muted-foreground">
                {formatBytes(file.bytes)}
                {file.duration !== null && ` · ${formatDuration(file.duration)}`}
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-1">
                {classDef && (
                  <Badge variant="outline" className="px-1.5 text-[10px]">
                    {classDef.label}
                  </Badge>
                )}
                {file.parentId !== null && (
                  <Badge variant="outline" className="gap-0.5 px-1.5 text-[10px]" title={`父资源 ${file.parentId}`}>
                    <Link2 aria-hidden />
                    引用
                  </Badge>
                )}
                {file.effectiveInGame ? (
                  <span className="ml-0.5 inline-flex items-center gap-1 text-[10px] text-emerald-700 dark:text-emerald-300" title="游戏内容：进入游戏包">
                    <span className="size-2 rounded-full bg-emerald-500" aria-hidden />
                    游戏内容
                  </span>
                ) : (
                  <Badge variant="secondary" className="px-1.5 text-[10px]" title="开发资料：不进入游戏包">
                    开发资料
                  </Badge>
                )}
              </span>
            </span>
          </button>
          {listView && isAudio && (
            <Button
              type="button"
              size="icon"
              aria-label={`${isPlaying ? "暂停" : "播放"} ${file.name}`}
              className="absolute left-[calc(2.75rem+1px)] top-1/2 size-7 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-sm"
              onClick={() => onToggleAudioPreview(file, src)}
            >
              {isPlaying ? <Pause aria-hidden /> : <Play aria-hidden />}
            </Button>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {canOpen && (
          <ContextMenuItem onSelect={openFile}>
            <Eye />
            打开
          </ContextMenuItem>
        )}
        <ContextMenuItem
          onSelect={() => {
            void navigator.clipboard?.writeText(file.path).catch(() => {
              /* 剪贴板不可用时静默失败（非安全上下文等）。 */
            })
          }}
        >
          <Copy />
          复制路径
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => onReveal(file.path)}>
          <FolderSearch />
          定位到目录
        </ContextMenuItem>
        {isMediaFile && (
          <ContextMenuItem onSelect={() => onScanMedia(file)}>
            <ScanSearch />
            重新探测媒体数据
          </ContextMenuItem>
        )}
        <ContextMenuItem
          onSelect={() => onSetDialog({ kind: "rename", path: file.path, name: file.name })}
        >
          <Pencil />
          重命名
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() =>
            onSetDialog({ kind: "move", path: file.path, name: file.name, isDir: false })
          }
        >
          <FolderInput />
          移动到…
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          variant="destructive"
          onSelect={() => onSetDialog({ kind: "delete", path: file.path, name: file.name })}
        >
          <Trash2 />
          删除
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
