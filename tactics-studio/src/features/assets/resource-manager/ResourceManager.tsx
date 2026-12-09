// ResourceManager.tsx — 资源管理器主组件（纯渲染编排）：左目录树 + 中内容网格
// （面包屑/工具栏〔含筛选 Popover 与搜索〕/文件卡/文本编辑器）+ 右详情常驻栏 + 对话框组。
// 状态与操作全部来自 useResourceManager。
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Copy,
  Eye,
  FilePlus2,
  Folder,
  FolderInput,
  FolderPlus,
  FolderSearch,
  LayoutGrid,
  Link2,
  List,
  ListFilter,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  ScanSearch,
  Search,
  Shield,
  Trash2,
  Upload,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { Input } from "@/components/ui/input"
import { Masonry } from "@/components/ui/masonry"
import { openMediaGallery } from "@/components/ui/media-gallery"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { useStudioRouter } from "@/router/studioRouter"
import { listAssets } from "../api"
import { KIND_LABELS, type AssetDescriptor } from "../descriptor.mjs"
import { fetchResourceTree, resourceFileUrl, revealResource } from "../resourceApi.mjs"
import type { ResourceFileNode } from "../resourceApi.mjs"
import { DeleteConfirmDialog, MoveDialog, NameDialog } from "./dialogs"
import { DirTreeNodeRow } from "./DirTreeNodeRow"
import { FileDetailPanel } from "./FileDetailPanel"
import { ResourceAudioThumbnail } from "./ResourceAudioThumbnail"
import { useResourceManager } from "./useResourceManager"
import { errorText, fileIconFor, flattenFiles, formatBytes, formatDuration, isTextMime } from "./utils"

// —— 网格列数偏好（持久化到 localStorage，null = 自动按断点适配）——
const COLUMNS_PREF_STORAGE_KEY = "tactics-studio-resource-columns"
const COLUMNS_PREF_MIN = 2
const COLUMNS_PREF_MAX = 8
/** 自动档下滑条的展示位置（取响应式 xl 档列数）。 */
const COLUMNS_PREF_AUTO_SHOWN = 5
/** Masonry 默认响应式列数（与引入滑条前一致）。 */
const MASONRY_COLUMNS_AUTO = { base: 2, sm: 3, lg: 4, xl: 5 } as const

function readColumnsPref(): number | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(COLUMNS_PREF_STORAGE_KEY)
    if (!raw) return null
    const n = Number.parseInt(raw, 10)
    return n >= COLUMNS_PREF_MIN && n <= COLUMNS_PREF_MAX ? n : null
  } catch {
    return null
  }
}

function storeColumnsPref(value: number | null) {
  try {
    if (value === null) window.localStorage.removeItem(COLUMNS_PREF_STORAGE_KEY)
    else window.localStorage.setItem(COLUMNS_PREF_STORAGE_KEY, String(value))
  } catch {
    /* 隐私模式等写入失败时仅影响持久化，不影响当次会话。 */
  }
}

export function ResourceManager({
  projectId,
  path,
  onPathChange,
}: {
  projectId: string
  /** URL 深链目录（根目录为空串）。 */
  path?: string
  /** 目录切换 → 同步回 URL。 */
  onPathChange?: (path: string) => void
}) {
  const rm = useResourceManager(projectId, { path, onPathChange })
  const uploadInputRef = useRef<HTMLInputElement | null>(null)
  // const 捕获让对话框分支的收窄在 onSubmit 闭包内保持（rm.dialog 属性访问会失效）。
  const { dialog } = rm
  // 筛选激活态：任一筛选偏离默认值 → 工具栏筛选按钮高亮 + Popover 内出现“清除筛选”。
  const filterActive = rm.classFilter !== "all" || rm.scopeFilter !== "all"
  // 网格列数偏好：null = 自动（响应式断点），拖动滑条即时预览、松手才落盘。
  const [columnsPref, setColumnsPref] = useState<number | null>(readColumnsPref)
  const [view, setView] = useState<"list" | "masonry">("masonry")
  const listView = view === "list"
  const previewAudioRef = useRef<HTMLAudioElement>(null)
  const [playingUrl, setPlayingUrl] = useState<string | null>(null)
  const [playbackError, setPlaybackError] = useState("")

  useEffect(() => {
    const audio = previewAudioRef.current
    return () => audio?.pause()
  }, [projectId, path, listView])

  function toggleAudioPreview(file: ResourceFileNode, src: string) {
    const audio = previewAudioRef.current
    if (!audio) return
    setPlaybackError("")
    if (audio.getAttribute("src") === src && !audio.paused) {
      audio.pause()
      return
    }
    if (audio.getAttribute("src") !== src) audio.src = src
    void audio.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return
      if (audio.getAttribute("src") === src) setPlaybackError(`无法播放 ${file.name}`)
    })
  }

  /** 双击卡片 → 全屏查看器：图片/视频进 lightGallery（可翻页缩放），文本进编辑器。 */
  const openFullscreenViewer = useCallback(
    (file: ResourceFileNode) => {
      const previewable = rm.visibleFiles.filter(
        (item) => item.mime.startsWith("image/") || item.mime.startsWith("video/"),
      )
      const index = previewable.findIndex((item) => item.path === file.path)
      if (index < 0) return
      openMediaGallery(
        previewable.map((item) =>
          item.mime.startsWith("video/")
            ? {
                src: resourceFileUrl(projectId, item.path, item.sha256),
                type: "video" as const,
                alt: item.label || item.name,
                fileName: item.name,
              }
            : {
                src: resourceFileUrl(projectId, item.path, item.sha256),
                alt: item.label || item.name,
                fileName: item.name,
              },
        ),
        index,
      )
    },
    [projectId, rm.visibleFiles],
  )

  // 父资源下拉候选：增量树只包含已展开目录，选中文件时按需拉一次全量文件列表，
  // 按 dataVersion 缓存（写操作刷新目录后失效重拉）。
  const [allFilesCache, setAllFilesCache] = useState<{
    projectId: string
    version: number
    files: ResourceFileNode[]
  } | null>(null)
  const hasSelection = rm.selectedNode !== null
  useEffect(() => {
    if (!hasSelection) return
    if (allFilesCache && allFilesCache.projectId === projectId && allFilesCache.version === rm.dataVersion) {
      return
    }
    let cancelled = false
    fetchResourceTree(projectId)
      .then((data) => {
        if (!cancelled) setAllFilesCache({ projectId, version: rm.dataVersion, files: flattenFiles(data.tree) })
      })
      .catch(() => {
        // 拉取失败保持旧缓存或空列表，下拉降级为仅当前文件可见。
      })
    return () => {
      cancelled = true
    }
  }, [hasSelection, rm.dataVersion, projectId, allFilesCache])

  // 媒体元数据重扫（素材卡片右键菜单）：pending/错误在渲染层，API 与局部刷新在 hook。
  const [scanBusy, setScanBusy] = useState(false)
  const [scanError, setScanError] = useState("")
  // 定位到系统资源管理器（目录树 + 素材卡片菜单共用）：后端拉起 explorer/Finder，
  // 失败（后端异常/路径已消失）用 alert 直报——一次性动作，无内联状态可挂靠。
  const handleReveal = useCallback(
    async (path: string) => {
      try {
        await revealResource(projectId, path)
      } catch (caught) {
        window.alert(`定位失败：${errorText(caught)}`)
      }
    },
    [projectId],
  )
  const handleScanMedia = useCallback(
    async (file: ResourceFileNode) => {
      setScanBusy(true)
      setScanError("")
      try {
        await rm.scanMedia(file.path)
      } catch (caught) {
        setScanError(errorText(caught))
      } finally {
        setScanBusy(false)
      }
    },
    [rm.scanMedia],
  )

  // —— 关联素材（descriptor 库）：文件 ↔ 角色等素材档案的反查 ——————————————
  // 匹配规则（精确优先，同名兜底）：
  //   主图：asset.image === `res://assets/<相对路径>`（official/ 前缀剥离）或主图 sha256 相等；
  //   档案槽：character 的 profile（头像/三视图/表情/语音）里任一 sha256 相等；
  //   同名：文件名去扩展 === asset.name 且无精确命中（busts/<name>.png 这类衍生图走这里之外
  //         的档案槽命中，未登记档案的素材靠同名仍可跳转）。
  const [assetLibrary, setAssetLibrary] = useState<AssetDescriptor[]>([])
  useEffect(() => {
    let cancelled = false
    listAssets(projectId)
      .then((library) => {
        if (!cancelled) setAssetLibrary(library.assets ?? [])
      })
      .catch(() => {
        // 素材档案库不可用时静默降级：详情面板不显示关联区。
        if (!cancelled) setAssetLibrary([])
      })
    return () => {
      cancelled = true
    }
  }, [projectId])

  const selectedLinkedAssets = useMemo(() => {
    const file = rm.selectedNode
    if (!file || assetLibrary.length === 0) return []
    const relPath = file.path.startsWith("official/") ? file.path.slice("official/".length) : file.path
    const stem = file.name.replace(/\.[^.]+$/, "")
    const results: { id: string; label: string; relation: string }[] = []
    for (const asset of assetLibrary) {
      const relations = new Set<string>()
      if (asset.image === `res://assets/${relPath}` || (asset.sha256 !== undefined && asset.sha256 === file.sha256)) {
        relations.add("来源图")
      }
      const profile = asset.profile
      if (profile && file.sha256) {
        if (profile.avatar?.sha256 === file.sha256) relations.add("头像")
        if (profile.turnaround?.sha256 === file.sha256) relations.add("三视图")
        for (const [key, entry] of Object.entries(profile.expressions ?? {})) {
          if (entry?.sha256 === file.sha256) relations.add(key === "sheet" ? "表情表" : `表情·${key}`)
        }
        for (const [key, entry] of Object.entries(profile.voices ?? {})) {
          if (entry?.sha256 === file.sha256) relations.add(`语音·${key}`)
        }
      }
      if (relations.size === 0 && stem === asset.name) relations.add("同名")
      if (relations.size > 0) {
        results.push({
          id: asset.id,
          label: `${KIND_LABELS[asset.kind] ?? asset.kind}【${asset.name}】`,
          relation: [...relations].join(" / "),
        })
      }
    }
    return results
  }, [rm.selectedNode, assetLibrary])

  const { navigate } = useStudioRouter()

  function renderFile(file: ResourceFileNode) {
    const Icon = fileIconFor(file.mime)
    const src = resourceFileUrl(projectId, file.path, file.sha256)
    const isAudio = file.mime.startsWith("audio/")
    const isPlaying = playingUrl === src
    const active = rm.selectedFilePath === file.path
    // 媒体文件（图片/音频/视频）才能重新探测元数据。
    const isMediaFile =
      file.mime.startsWith("image/") ||
      file.mime.startsWith("audio/") ||
      file.mime.startsWith("video/")
    // 双击与右键菜单“打开”共用：图片/视频进全屏查看器，文本进编辑器。
    const canOpen =
      file.mime.startsWith("image/") || file.mime.startsWith("video/") || isTextMime(file.mime)
    const openFile = () => {
      if (file.mime.startsWith("image/") || file.mime.startsWith("video/")) {
        openFullscreenViewer(file)
      } else if (isTextMime(file.mime)) {
        rm.openEditor(file)
      }
    }
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="relative">
            <button
              type="button"
              aria-pressed={active}
              onClick={() => rm.setSelectedFilePath(file.path)}
              onDoubleClick={openFile}
              onContextMenu={() => rm.setSelectedFilePath(file.path)}
              title={
                file.mime.startsWith("image/") || file.mime.startsWith("video/")
                  ? "单击选中；双击全屏查看"
                  : isTextMime(file.mime)
                    ? "单击选中；双击打开文本编辑器"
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
                  {rm.classes.find((item) => item.key === file.class) && (
                    <Badge variant="outline" className="px-1.5 text-[10px]">
                      {rm.classes.find((item) => item.key === file.class)?.label}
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
                onClick={() => toggleAudioPreview(file, src)}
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
          <ContextMenuItem onSelect={() => void handleReveal(file.path)}>
            <FolderSearch />
            定位到目录
          </ContextMenuItem>
          {isMediaFile && (
            <ContextMenuItem onSelect={() => void handleScanMedia(file)}>
              <ScanSearch />
              重新探测媒体数据
            </ContextMenuItem>
          )}
          <ContextMenuItem
            onSelect={() => rm.setDialog({ kind: "rename", path: file.path, name: file.name })}
          >
            <Pencil />
            重命名
          </ContextMenuItem>
          <ContextMenuItem
            onSelect={() =>
              rm.setDialog({ kind: "move", path: file.path, name: file.name, isDir: false })
            }
          >
            <FolderInput />
            移动到…
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            variant="destructive"
            onSelect={() => rm.setDialog({ kind: "delete", path: file.path, name: file.name })}
          >
            <Trash2 />
            删除
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    )
  }

  // —— 渲染 ——
  return (
    <div className="flex h-full min-h-0 flex-col">
      <audio
        ref={previewAudioRef}
        hidden
        preload="none"
        onPlay={(event) => setPlayingUrl(event.currentTarget.getAttribute("src"))}
        onPause={() => setPlayingUrl(null)}
        onEnded={() => setPlayingUrl(null)}
        onError={() => setPlayingUrl(null)}
      />
      {playbackError && listView && (
        <p role="alert" className="pb-2 text-sm text-destructive">{playbackError}</p>
      )}
      <div className="grid min-h-0 flex-1 gap-4 md:h-full md:grid-cols-[260px_minmax(0,1fr)_320px]">
        {/* 左：目录树 */}
        <aside className="scroll-area flex min-h-0 flex-col rounded-xl border bg-card p-2" aria-label="资源目录树">
          <h2 className="px-2 pb-2 pt-1 text-xs font-medium text-muted-foreground">
            资源目录{rm.files.length > 0 ? ` · 当前 ${rm.files.length} 个文件` : ""}
          </h2>
          {rm.root && <DirTreeNodeRow
            node={rm.root}
            depth={0}
            selectedPath={rm.dirPath}
            expanded={rm.expanded}
            onSelect={rm.changeDir}
            onToggle={rm.toggleExpanded}
            onNewSubFolder={(path) => rm.setDialog({ kind: "new-folder", dirPath: path })}
            onReveal={(path) => void handleReveal(path)}
            onRename={(node) => rm.setDialog({ kind: "rename", path: node.path, name: node.name })}
            onMove={(node) => rm.setDialog({ kind: "move", path: node.path, name: node.name, isDir: true })}
            onDelete={(node) => rm.setDialog({ kind: "delete", path: node.path, name: node.name })}
          />}
        </aside>

        {/* 右：内容区 */}
        <section className="flex min-h-0 flex-col gap-3">
          {/* 面包屑 */}
          <nav aria-label="当前目录" className="flex min-w-0 flex-wrap items-center gap-1 text-sm">
            {rm.breadcrumb.map((row, index) => (
              <span key={row.path} className="flex min-w-0 items-center gap-1">
                {index > 0 && <span className="text-muted-foreground">/</span>}
                <button
                  type="button"
                  onClick={() => rm.changeDir(row.path)}
                  className={cn(
                    "min-w-0 truncate rounded-md px-1.5 py-0.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                    index === rm.breadcrumb.length - 1 ? "font-medium text-foreground" : "text-muted-foreground",
                  )}
                >
                  {row.label}
                </button>
              </span>
            ))}
          </nav>

          {/* 工具栏 */}
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={uploadInputRef}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                void rm.handleUploadFiles(event.target.files, () => {
                  if (uploadInputRef.current) uploadInputRef.current.value = ""
                })
              }}
            />
            <Button
              type="button"
              size="sm"
              disabled={rm.uploading}
              title={rm.uploading ? "上传中…" : "上传文件"}
              aria-label={rm.uploading ? "上传中" : "上传文件"}
              onClick={() => uploadInputRef.current?.click()}
            >
              <Upload aria-hidden />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              title="新建文件夹"
              aria-label="新建文件夹"
              onClick={() => rm.setDialog({ kind: "new-folder", dirPath: rm.dirPath })}
            >
              <FolderPlus aria-hidden />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              title="新建文本"
              aria-label="新建文本"
              onClick={() => rm.setDialog({ kind: "new-text", dirPath: rm.dirPath })}
            >
              <FilePlus2 aria-hidden />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!rm.opsTarget}
              title={rm.opsTarget ? `重命名 ${rm.opsTarget.name}` : "选中文件或进入子文件夹后可用"}
              aria-label="重命名"
              onClick={() => {
                if (rm.opsTarget) rm.setDialog({ kind: "rename", path: rm.opsTarget.path, name: rm.opsTarget.name })
              }}
            >
              <Pencil aria-hidden />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!rm.opsTarget}
              title={rm.opsTarget ? `移动 ${rm.opsTarget.name}` : "选中文件或进入子文件夹后可用"}
              aria-label="移动"
              onClick={() => {
                if (rm.opsTarget) rm.setDialog({ kind: "move", path: rm.opsTarget.path, name: rm.opsTarget.name, isDir: rm.opsTarget.isDir })
              }}
            >
              <FolderInput aria-hidden />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!rm.opsTarget}
              title={rm.opsTarget ? `删除 ${rm.opsTarget.name}` : "选中文件或进入子文件夹后可用"}
              aria-label="删除"
              onClick={() => {
                if (rm.opsTarget) rm.setDialog({ kind: "delete", path: rm.opsTarget.path, name: rm.opsTarget.name })
              }}
            >
              <Trash2 aria-hidden />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={rm.loading}
              title="刷新"
              aria-label="刷新"
              onClick={() => void rm.reload()}
            >
              <RefreshCw aria-hidden />
            </Button>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant={filterActive ? "default" : "outline"}
                  title={filterActive ? "筛选生效中，点击调整" : "筛选与显示选项"}
                  aria-label="筛选与显示选项"
                >
                  <ListFilter aria-hidden />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-64 p-3">
                <div className="grid gap-4">
                  <div className="grid gap-1.5">
                    <p className="text-xs font-medium text-muted-foreground">资源类</p>
                    <Select value={rm.classFilter} onValueChange={rm.setClassFilter}>
                      <SelectTrigger className="h-8 w-full" aria-label="按资源类筛选">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">全部类</SelectItem>
                        {rm.classes.map((item) => (
                          <SelectItem key={item.key} value={item.key}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1.5">
                    <p className="text-xs font-medium text-muted-foreground">内容范围</p>
                    <div className="flex gap-1" role="group" aria-label="内容范围">
                      {(
                        [
                          { key: "all", label: "全部" },
                          { key: "ingame", label: "游戏内容" },
                          { key: "dev", label: "开发资料" },
                        ] as const
                      ).map((item) => (
                        <Button
                          key={item.key}
                          type="button"
                          size="sm"
                          variant={rm.scopeFilter === item.key ? "default" : "outline"}
                          aria-pressed={rm.scopeFilter === item.key}
                          onClick={() => rm.setScopeFilter(item.key)}
                        >
                          {item.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                  {!listView && (
                    <div className="grid gap-1.5">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-medium text-muted-foreground">网格列数</p>
                        <Button
                          type="button"
                          size="sm"
                          variant={columnsPref === null ? "secondary" : "ghost"}
                          aria-pressed={columnsPref === null}
                          title="自动：按窗口宽度适配列数"
                          className="h-6 px-2 text-xs"
                          onClick={() => {
                            setColumnsPref(null)
                            storeColumnsPref(null)
                          }}
                        >
                          自动
                        </Button>
                      </div>
                      <div className="flex items-center gap-3 pt-1">
                        <Slider
                          min={COLUMNS_PREF_MIN}
                          max={COLUMNS_PREF_MAX}
                          step={1}
                          value={[columnsPref ?? COLUMNS_PREF_AUTO_SHOWN]}
                          onValueChange={([next]) => setColumnsPref(next)}
                          onValueCommit={([next]) => storeColumnsPref(next)}
                          aria-label="网格列数"
                          className="flex-1"
                        />
                        <span className="w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                          {columnsPref === null ? "自动" : `${columnsPref} 列`}
                        </span>
                      </div>
                    </div>
                  )}
                  {filterActive && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="justify-self-start text-muted-foreground"
                      onClick={() => {
                        rm.setClassFilter("all")
                        rm.setScopeFilter("all")
                      }}
                    >
                      清除筛选
                    </Button>
                  )}
                </div>
              </PopoverContent>
            </Popover>
            <div className="flex gap-1" role="group" aria-label="资源视图">
              <Button
                type="button"
                size="sm"
                variant={listView ? "default" : "outline"}
                aria-label="列表视图"
                aria-pressed={listView}
                title="列表视图"
                onClick={() => setView("list")}
              >
                <List aria-hidden />
              </Button>
              <Button
                type="button"
                size="sm"
                variant={listView ? "outline" : "default"}
                aria-label="瀑布流视图"
                aria-pressed={!listView}
                title="瀑布流视图"
                onClick={() => setView("masonry")}
              >
                <LayoutGrid aria-hidden />
              </Button>
            </div>
            <div className="relative ml-auto min-w-0">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                className="h-8 w-52 pl-8"
                placeholder="搜索全部资源…"
                value={rm.searchInput}
                onChange={(event) => rm.setSearchInput(event.target.value)}
                aria-label="搜索全部资源"
                type="search"
              />
            </div>
          </div>

          {rm.searchError && (
            <p className="text-sm text-destructive" role="alert">
              {rm.searchError}
            </p>
          )}

          {rm.uploadError && (
            <p className="text-sm text-destructive" role="alert">
              {rm.uploadError}
            </p>
          )}
          {rm.treeError && (
            <div className="text-sm" role="alert">
              <p className="text-destructive">{rm.treeError}</p>
              <Button className="mt-2" variant="outline" size="sm" onClick={() => void rm.reload()}>
                重试
              </Button>
            </div>
          )}

          {/* 内容网格（内部滚动） */}
          <div className="scroll-area min-h-0 flex-1 rounded-xl border bg-card p-3">
            {(rm.loading || rm.dirLoading) && !rm.root && !rm.searchActive && (
              <p className="py-2 text-sm text-muted-foreground" role="status">
                正在加载资源目录…
              </p>
            )}
            {rm.root && rm.dirLoading && (
              <p className="py-2 text-sm text-muted-foreground" role="status">
                正在加载目录…
              </p>
            )}
            {rm.searchActive && rm.searching && (
              <p className="py-2 text-sm text-muted-foreground" role="status">
                正在搜索“{rm.searchQuery}”…
              </p>
            )}
            {rm.searchActive && !rm.searching && (
              <p className="pb-2 text-sm text-muted-foreground">
                搜索“{rm.searchQuery}” · {rm.visibleDirs.length + rm.visibleFiles.length} 个结果
                {rm.visibleDirs.length + rm.visibleFiles.length < rm.files.length + rm.subDirs.length && "（部分被筛选隐藏）"}
              </p>
            )}
            {(rm.root || rm.searchActive) && !rm.dirLoading && (
              <>
                {rm.visibleDirs.length === 0 && rm.visibleFiles.length === 0 && (
                  <p className="py-2 text-sm text-muted-foreground">
                    {rm.searchActive
                      ? `没有找到匹配“${rm.searchQuery}”的资源。`
                      : rm.files.length === 0 && rm.subDirs.length === 0
                        ? "此目录为空。上传文件或新建文件夹开始整理资源。"
                        : "没有符合筛选条件的条目。"}
                  </p>
                )}
                {rm.visibleDirs.length > 0 && (
                  <ul className={cn("flex gap-2 pb-3", listView ? "flex-col" : "flex-wrap")}>
                    {rm.visibleDirs.map((node) => (
                      <li key={node.path}>
                        <button
                          type="button"
                          onClick={() => rm.changeDir(node.path)}
                          title={node.path}
                          className={cn(
                            "flex min-w-0 items-center gap-2 rounded-lg border bg-background px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                            listView && "w-full",
                          )}
                        >
                          <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                          <span className={cn("min-w-0 truncate", listView ? "flex-1" : "max-w-48")}>{node.name}</span>
                          {node.official && (
                            <Badge variant="warning" className="gap-0.5 px-1.5 text-[10px]">
                              <Shield aria-hidden />
                            </Badge>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {rm.visibleFiles.length > 0 && (listView ? (
                  <ul className="grid gap-2" aria-label="资源文件">
                    {rm.visibleFiles.map((file) => (
                      <li key={file.path}>{renderFile(file)}</li>
                    ))}
                  </ul>
                ) : (
                  <Masonry
                    data={rm.visibleFiles}
                    getKey={(file) => file.path}
                    autoHeight
                    rowHeight={176}
                    columns={columnsPref ?? MASONRY_COLUMNS_AUTO}
                    gap={10}
                    enterAnimation={{ from: { opacity: 0, y: 16, scale: 0.97 }, duration: 0.28 }}
                    staggerDelay={0.04}
                    className="pt-1"
                    renderItem={renderFile}
                  />
                ))}
              </>
            )}
          </div>

          {/* 文本编辑器（编辑时占据底部） */}
          {rm.editor && (
            <section className="shrink-0 rounded-xl border bg-card p-4" aria-label="文本编辑器">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{rm.editor.path.split("/").pop() ?? rm.editor.path}</p>
                  <p className="break-all font-mono text-[11px] text-muted-foreground">{rm.editor.path}</p>
                </div>
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    disabled={rm.editor.loading || rm.editor.saving || rm.editor.draft === rm.editor.original}
                    onClick={() => void rm.saveEditor()}
                  >
                    {rm.editor.saving ? "保存中…" : "保存"}
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={rm.editor.saving} onClick={() => rm.setEditor(null)}>
                    取消
                  </Button>
                </div>
              </div>
              {rm.editor.loading ? (
                <p className="py-4 text-sm text-muted-foreground" role="status">
                  正在加载文本…
                </p>
              ) : (
                <>
                  <Textarea
                    className="min-h-48 font-mono text-xs"
                    value={rm.editor.draft}
                    spellCheck={false}
                    aria-label="文本内容"
                    onChange={(event) => rm.setEditorDraft(event.target.value)}
                  />
                  {rm.editor.error && (
                    <p className="pt-2 text-sm text-destructive" role="alert">
                      {rm.editor.error}
                    </p>
                  )}
                </>
              )}
            </section>
          )}
        </section>

        {/* 右：文件详情面板（常驻侧栏） */}
        <aside className="flex min-h-0 flex-col" aria-label="文件详情">
            {rm.selectedNode ? (
              <FileDetailPanel
                projectId={projectId}
                file={rm.selectedNode}
                classes={rm.classes}
                allFiles={allFilesCache && allFilesCache.projectId === projectId ? allFilesCache.files : []}
                busy={rm.metaBusy}
                error={rm.metaError || scanError}
                linkedAssets={selectedLinkedAssets}
                onOpenAsset={(assetId) => navigate({ view: "asset-editor", assetId })}
                onPatchMeta={(patch) => void rm.patchMeta(rm.selectedNode!, patch)}
                onOpenEditor={rm.openEditor}
              />
            ) : (
              <div className="grid flex-1 place-items-center rounded-xl border border-dashed bg-card/50 p-6 text-center text-sm text-muted-foreground">
                选择文件查看详情
              </div>
            )}
          </aside>
        </div>

      {/* 对话框们 */}
      {dialog?.kind === "new-folder" && (
        <NameDialog
          open
          title="新建文件夹"
          description={`位置：${dialog.dirPath === "" ? "资源根目录" : dialog.dirPath}`}
          placeholder="文件夹名称"
          confirmLabel="创建"
          onClose={() => rm.setDialog(null)}
          onSubmit={(name) => rm.submitNewFolder(dialog!.dirPath, name)}
        />
      )}
      {dialog?.kind === "new-text" && (
        <NameDialog
          open
          title="新建文本文件"
          description={`位置：${dialog.dirPath === "" ? "资源根目录" : dialog.dirPath}（默认 .md，可含其他后缀）`}
          initialName="新文档.md"
          placeholder="文件名，如 剧本.md"
          confirmLabel="创建"
          onClose={() => rm.setDialog(null)}
          onSubmit={(name) => rm.submitNewText(dialog!.dirPath, name)}
        />
      )}
      {dialog?.kind === "rename" && (
        <NameDialog
          open
          title="重命名"
          description={dialog.path}
          initialName={dialog.name}
          placeholder="新名称"
          confirmLabel="重命名"
          onClose={() => rm.setDialog(null)}
          onSubmit={(name) => rm.submitRename(dialog!.path, name)}
        />
      )}
      {dialog?.kind === "move" && (
        <MoveDialog
          open
          projectId={projectId}
          nodePath={dialog.path}
          nodeName={dialog.name}
          isDir={dialog.isDir}
          onClose={() => rm.setDialog(null)}
          onSubmit={(targetDir) => rm.submitMove(dialog!.path, targetDir)}
        />
      )}
      {dialog?.kind === "delete" && (
        <DeleteConfirmDialog
          open
          name={dialog.name}
          path={dialog.path}
          onClose={() => rm.setDialog(null)}
          onSubmit={() => rm.submitDelete(dialog!.path)}
        />
      )}
    </div>
  )
}
