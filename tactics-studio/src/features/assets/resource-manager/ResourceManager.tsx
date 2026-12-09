// ResourceManager.tsx — 资源管理器主组件（纯渲染编排）：左目录树 + 中内容网格
// （面包屑/工具栏/筛选/文件卡/文本编辑器）+ 右详情常驻栏 + 对话框组。
// 状态与操作全部来自 useResourceManager。
import { useCallback, useEffect, useRef, useState } from "react"
import {
  FilePlus2,
  Folder,
  FolderInput,
  FolderPlus,
  Link2,
  Pencil,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Upload,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Masonry, type MasonryItemMeta } from "@/components/ui/masonry"
import { openMediaGallery } from "@/components/ui/media-gallery"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { fetchResourceTree, resourceFileUrl } from "../resourceApi.mjs"
import type { ResourceFileNode } from "../resourceApi.mjs"
import { DeleteConfirmDialog, MoveDialog, NameDialog } from "./dialogs"
import { DirTreeNodeRow } from "./DirTreeNodeRow"
import { FileDetailPanel } from "./FileDetailPanel"
import { useResourceManager } from "./useResourceManager"
import { errorText, fileIconFor, flattenFiles, formatBytes, formatDuration, isTextMime } from "./utils"

/** 图片尺寸缓存：path → 自然宽高（瀑布流 aspect 布局用，客户端 onLoad 测量）。 */
type ImageSize = { width: number; height: number }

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
  // 瀑布流图片比例：首次渲染后 img onLoad 回填，重布局由 getMeta 依赖触发。
  const [imageSizes, setImageSizes] = useState<Record<string, ImageSize>>({})
  const rememberImageSize = useCallback((key: string, width: number, height: number) => {
    setImageSizes((current) => {
      const prev = current[key]
      if (prev && prev.width === width && prev.height === height) return current
      return { ...current, [key]: { width, height } }
    })
  }, [])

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
  const fileMetaOf = useCallback(
    (file: ResourceFileNode): MasonryItemMeta => {
      if (!file.mime.startsWith("image/") && !file.mime.startsWith("video/")) return { height: 176 }
      // 图片/视频：入库时已存储像素宽高，直接定初始比例；图片历史数据靠 onLoad 测量回填。
      if (file.width && file.height) return { aspect: `${file.width}:${file.height}` }
      if (file.mime.startsWith("video/")) return { height: 208 }
      const size = imageSizes[file.path]
      if (!size) return { height: 208 }
      // 一律按图片原始比例布局，不做钳制。
      return { aspect: `${size.width}:${size.height}` }
    },
    [imageSizes],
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

  // 媒体元数据重扫（详情面板按钮）：pending/错误在渲染层，API 与局部刷新在 hook。
  const [scanBusy, setScanBusy] = useState(false)
  const [scanError, setScanError] = useState("")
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

  // —— 渲染 ——
  return (
    <div className="flex h-full min-h-0 flex-col">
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
          </div>

          {/* 筛选条 */}
          <div className="flex flex-wrap items-center gap-2">
            <Select value={rm.classFilter} onValueChange={rm.setClassFilter}>
              <SelectTrigger className="h-8 w-40" aria-label="按资源类筛选">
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
            <div className="relative ml-auto">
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
                  <ul className="flex flex-wrap gap-2 pb-3">
                    {rm.visibleDirs.map((node) => (
                      <li key={node.path}>
                        <button
                          type="button"
                          onClick={() => rm.changeDir(node.path)}
                          title={node.path}
                          className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2 text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                          <span className="max-w-48 truncate">{node.name}</span>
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
                {rm.visibleFiles.length > 0 && (
                  <Masonry
                    data={rm.visibleFiles}
                    getKey={(file) => file.path}
                    getMeta={fileMetaOf}
                    columns={{ base: 2, sm: 3, lg: 4, xl: 5 }}
                    gap={10}
                    enterAnimation={{ from: { opacity: 0, y: 16, scale: 0.97 }, duration: 0.28 }}
                    staggerDelay={0.04}
                    className="pt-1"
                    renderItem={(file) => {
                      const Icon = fileIconFor(file.mime)
                      const active = rm.selectedFilePath === file.path
                      return (
                        <button
                          type="button"
                          aria-pressed={active}
                          onClick={() => rm.setSelectedFilePath(file.path)}
                          onDoubleClick={() => {
                            if (file.mime.startsWith("image/") || file.mime.startsWith("video/")) {
                              openFullscreenViewer(file)
                            } else if (isTextMime(file.mime)) {
                              rm.openEditor(file)
                            }
                          }}
                          title={
                            file.mime.startsWith("image/") || file.mime.startsWith("video/")
                              ? "单击选中；双击全屏查看"
                              : isTextMime(file.mime)
                                ? "单击选中；双击打开文本编辑器"
                                : file.path
                          }
                          className={cn(
                            "relative flex h-full w-full flex-col gap-2 rounded-xl border bg-background p-3 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                            active && "border-primary bg-accent/40",
                          )}
                        >
                          {file.official && (
                            <Badge
                              variant="warning"
                              className="absolute right-2 top-2 z-10 gap-0.5 px-1.5 py-0.5 text-[10px] shadow-sm"
                              title="官方资源：全局共享，改动影响所有项目"
                            >
                              <Shield aria-hidden />
                            </Badge>
                          )}
                          <div className="grid min-h-0 flex-1 place-items-center overflow-hidden rounded-lg bg-muted/40">
                            {file.mime.startsWith("image/") ? (
                              <img
                                src={resourceFileUrl(projectId, file.path, file.sha256)}
                                alt=""
                                loading="lazy"
                                onLoad={(event) => {
                                  const img = event.currentTarget
                                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                                    rememberImageSize(file.path, img.naturalWidth, img.naturalHeight)
                                  }
                                }}
                                className="h-full w-full object-contain"
                              />
                            ) : file.mime.startsWith("video/") ? (
                              <video
                                src={resourceFileUrl(projectId, file.path, file.sha256)}
                                preload="metadata"
                                muted
                                playsInline
                                tabIndex={-1}
                                className="h-full w-full object-contain"
                              />
                            ) : (
                              <Icon className="size-8 text-muted-foreground" aria-hidden />
                            )}
                          </div>
                          <span className="min-w-0 shrink-0">
                            <span className="block truncate text-sm font-medium">{file.name || file.label }</span>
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
                      )
                    }}
                  />
                )}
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
                mediaBusy={scanBusy}
                onPatchMeta={(patch) => void rm.patchMeta(rm.selectedNode!, patch)}
                onOpenEditor={rm.openEditor}
                onScanMedia={handleScanMedia}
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
