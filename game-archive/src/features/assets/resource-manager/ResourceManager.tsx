// ResourceManager.tsx — 资源管理器主组件（纯渲染编排）：装配功能 hook 与区域
// 组件 —— 左目录树栏 + 中内容区（面包屑/工具栏〔含筛选 Popover 与搜索〕/内容网格
// /文本编辑器）+ 右详情常驻栏 + 对话框组；列表视图音频试听与全屏查看器在这里接线。
// 状态与操作全部来自 useResourceManager。
import { useCallback, useState } from "react"
import { openMediaGallery } from "@/components/ui/media-gallery"
import { resourceFileUrl, type ResourceFileNode } from "../resourceApi.mjs"
import { ContentGrid } from "./ContentGrid"
import { DetailSidebar } from "./DetailSidebar"
import { DirBreadcrumb } from "./DirBreadcrumb"
import { DirTreeSidebar } from "./DirTreeSidebar"
import { FileCard } from "./FileCard"
import { MarkdownPreviewDialog } from "./MarkdownPreviewDialog"
import { ResourceToolbar } from "./ResourceToolbar"
import { ResourceManagerDialogs } from "./ResourceManagerDialogs"
import { TextEditorPanel } from "./TextEditorPanel"
import { useAllFilesCache } from "./useAllFilesCache"
import { useAudioPreview } from "./useAudioPreview"
import { useColumnsPref } from "./useColumnsPref"
import { useLinkedAssets } from "./useLinkedAssets"
import { useReveal } from "./useReveal"
import { useScanMedia } from "./useScanMedia"
import { useResourceManager } from "./useResourceManager"
import { isTextMime } from "./utils"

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
  const [view, setView] = useState<"list" | "masonry">("masonry")
  const listView = view === "list"
  // 网格列数偏好：null = 自动（响应式断点），拖动滑条即时预览、松手才落盘。
  const columns = useColumnsPref()
  // 列表视图音频试听：页级共用一个隐藏 <audio>，事件驱动播放态。
  const audio = useAudioPreview(projectId, path, listView)
  // 定位到系统资源管理器（目录树 + 素材卡片菜单共用）。
  const handleReveal = useReveal(projectId)
  // 媒体元数据重扫（素材卡片右键菜单）：pending 在渲染层，API 与局部刷新在 hook。
  const { scanError, runScanMedia } = useScanMedia(rm.scanMedia)
  // 关联素材（descriptor 库）与父资源下拉候选（按 dataVersion 失效）。
  const linkedAssets = useLinkedAssets(projectId, rm.selectedNode)
  const allFiles = useAllFilesCache(projectId, rm.selectedNode !== null, rm.dataVersion)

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

  // 双击/右键打开的文本文件只读预览（MarkdownPreviewDialog）；null = 关闭。
  const [previewFile, setPreviewFile] = useState<ResourceFileNode | null>(null)

  // 双击与右键菜单“打开”共用：图片/视频进全屏查看器，文本进只读预览对话框
  // （编辑入口在预览对话框与详情面板里，转入 TextEditorPanel）。
  function handleOpenFile(file: ResourceFileNode) {
    if (file.mime.startsWith("image/") || file.mime.startsWith("video/")) {
      openFullscreenViewer(file)
    } else if (isTextMime(file.mime)) {
      setPreviewFile(file)
    }
  }

  function renderFile(file: ResourceFileNode) {
    return (
      <FileCard
        projectId={projectId}
        file={file}
        listView={listView}
        active={rm.selectedFilePath === file.path}
        classes={rm.classes}
        playingUrl={audio.playingUrl}
        onToggleAudioPreview={audio.toggleAudioPreview}
        onOpenFile={handleOpenFile}
        onSelect={rm.setSelectedFilePath}
        onReveal={handleReveal}
        onScanMedia={runScanMedia}
        onSetDialog={rm.setDialog}
      />
    )
  }

  // —— 渲染 ——
  return (
    <div className="flex h-full min-h-0 flex-col">
      <audio
        ref={audio.audioRef}
        hidden
        preload="none"
        onPlay={audio.handlePlay}
        onPause={audio.handleStop}
        onEnded={audio.handleStop}
        onError={audio.handleStop}
      />
      {audio.playbackError && listView && (
        <p role="alert" className="pb-2 text-sm text-destructive">{audio.playbackError}</p>
      )}
      <div className="grid min-h-0 flex-1 gap-4 md:h-full md:grid-cols-[260px_minmax(0,1fr)_320px]">
        {/* 左：目录树 */}
        <DirTreeSidebar rm={rm} onReveal={handleReveal} />

        {/* 中：内容区 */}
        <section className="flex min-h-0 flex-col gap-3">
          <DirBreadcrumb rows={rm.breadcrumb} onSelect={rm.changeDir} />
          <ResourceToolbar rm={rm} view={view} onViewChange={setView} columns={columns} />
          <ContentGrid rm={rm} listView={listView} masonryColumns={columns.masonryColumns} renderFile={renderFile} />
          {rm.editor && (
            <TextEditorPanel
              editor={rm.editor}
              onSave={() => void rm.saveEditor()}
              onClose={() => rm.setEditor(null)}
              onDraftChange={rm.setEditorDraft}
            />
          )}
        </section>

        {/* 右：文件详情面板（常驻侧栏） */}
        <DetailSidebar
          rm={rm}
          projectId={projectId}
          allFiles={allFiles}
          linkedAssets={linkedAssets}
          scanError={scanError}
        />
      </div>

      {/* 对话框们 */}
      <ResourceManagerDialogs rm={rm} projectId={projectId} />
      {previewFile && (
        <MarkdownPreviewDialog
          projectId={projectId}
          file={previewFile}
          onClose={() => setPreviewFile(null)}
          onEdit={(file) => {
            setPreviewFile(null)
            rm.openEditor(file)
          }}
        />
      )}
    </div>
  )
}
