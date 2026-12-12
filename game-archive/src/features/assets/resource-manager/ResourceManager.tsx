// ResourceManager.tsx — 资源管理器主组件（纯渲染编排）：装配功能 hook 与区域
// 组件 —— 目录标签栏（多开 + 持久化）+ 左目录树栏 + 中内容区（面包屑/工具栏〔含
// 筛选 Popover 与搜索〕/内容网格/文本编辑器）+ 右详情常驻栏 + 对话框组；列表视图
// 音频试听与全屏查看器在这里接线。状态与操作全部来自 useResourceManager。
import { useCallback, useEffect, useState } from "react"
import { openMediaGallery } from "@/components/ui/media-gallery"
import { resourceFileUrl, type ResourceFileNode } from "../resourceApi.mjs"
import { ContentGrid } from "./ContentGrid"
import { DetailSidebar } from "./DetailSidebar"
import { DirBreadcrumb } from "./DirBreadcrumb"
import { DirTabs } from "./DirTabs"
import { DirTreeSidebar } from "./DirTreeSidebar"
import { FileCard } from "./FileCard"
import { MarkdownPreviewDialog } from "./MarkdownPreviewDialog"
import { ResourceToolbar } from "./ResourceToolbar"
import { ResourceManagerDialogs } from "./ResourceManagerDialogs"
import { TextEditorPanel } from "./TextEditorPanel"
import { useAllFilesCache } from "./useAllFilesCache"
import { useAudioPreview } from "./useAudioPreview"
import { useColumnsPref } from "./useColumnsPref"
import { useDirTabs } from "./useDirTabs"
import { useLinkedAssets } from "./useLinkedAssets"
import { useReveal } from "./useReveal"
import { useScanMedia } from "./useScanMedia"
import { useResourceManager } from "./useResourceManager"
import type { DirTab } from "./dirTabsState.mjs"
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
  // 目录标签页（浏览器式多开 + localStorage 持久化）：切换 / 新开 / 关闭最终都落到
  // rm.changeDir；目录内导航（树 / 面包屑 / 双击 / 搜索跳转 / 失效回退）经
  // onPathChange 包装反向同步激活标签的目录。
  const dirTabs = useDirTabs(projectId, path ?? "")
  const handlePathChange = useCallback(
    (next: string) => {
      onPathChange?.(next)
      dirTabs.syncActivePath(next)
    },
    [onPathChange, dirTabs.syncActivePath],
  )
  const rm = useResourceManager(projectId, { path, onPathChange: handlePathChange })

  // 挂载对齐（仅一次）：URL 无深链（根目录）而持久化激活标签在子目录 → 恢复该目录；
  // 深链非空时 useDirTabs 初始化已让激活标签对齐深链，此处 dirPath 已等、no-op。
  useEffect(() => {
    const restored = dirTabs.activeTab.path
    if (restored !== "" && rm.dirPath === "") rm.changeDir(restored)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅挂载对齐一次；后续同步走 handlePathChange 与各 handler。
  }, [])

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

  /** 点击标签：激活并导航（已在该目录则不动）。 */
  function handleSelectTab(tab: DirTab) {
    dirTabs.activate(tab.id)
    if (tab.path !== rm.dirPath) rm.changeDir(tab.path)
  }

  /** 新标签页：打开资源根目录（已有根标签则等价于激活它）。 */
  function handleNewTab() {
    dirTabs.open("")
    if (rm.dirPath !== "") rm.changeDir("")
  }

  /** 目录树「在新标签页打开」目录：新增标签（已有同目录标签则激活它）并导航。 */
  function handleOpenInNewTab(path: string) {
    dirTabs.open(path)
    if (path !== rm.dirPath) rm.changeDir(path)
  }

  /** 关闭标签：关的是激活标签时，导航到接替标签（右优先，无则左）的目录。 */
  function handleCloseTab(id: string) {
    const navigatePath = dirTabs.close(id)
    if (navigatePath !== null && navigatePath !== rm.dirPath) rm.changeDir(navigatePath)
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
        <DirTreeSidebar rm={rm} onOpenInNewTab={handleOpenInNewTab} onReveal={handleReveal} />

        {/* 中：内容区 */}
        <section className="flex min-h-0 flex-col gap-3">
          <DirTabs
            tabs={dirTabs.tabs}
            activeId={dirTabs.activeId}
            onSelect={handleSelectTab}
            onClose={handleCloseTab}
            onNew={handleNewTab}
          />
          <DirBreadcrumb rows={rm.breadcrumb} onSelect={rm.changeDir} />
          <ResourceToolbar rm={rm} view={view} onViewChange={setView} columns={columns} />
          <ContentGrid rm={rm} projectId={projectId} listView={listView} masonryColumns={columns.masonryColumns} renderFile={renderFile} />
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
