// StoryWorkspace.tsx — 故事分支工作区装配层：数据层 useStoryEditor（story 文档读取 /
// 保存 / 撤销 / 导入 + 章节 / 幕源编辑），画布 StoryCanvas（ReactFlow 浏览章节幕次与
// 派生连线：顺序 / 选项 / 路线；手绘自定义连线保存到 story 文档，revision 乐观锁，
// 节点布局可拖拽保存），章节侧栏 ChapterSidebar 与对话框层（连线标签 / 章节 / 幕编辑
// dialogs + 只读详情 ChapterDetailDialog + 退出确认）。顶部工具栏 / 提示横幅 / 退出
// 守卫（脏连线确认）在这里，具体功能实现都在同目录各模块里。
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ReactFlowProvider,
  type Connection,
  type Edge,
  type EdgeMouseHandler,
  type NodeMouseHandler,
  type OnEdgesDelete,
  type OnNodeDrag,
} from "@xyflow/react"
import { GitBranch, RefreshCw, Save, Undo2, Upload, Workflow } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { ConfirmDialog, type ConfirmConfig } from "@/features/maps/dialogs"
import type { Project } from "../projects/types"
import type { StoryChapter } from "./api"
import { buildSceneNodes, toFlowEdge, toManualFlowEdge, type SceneNodeType } from "./flowGraph"
import { buildDefaultPositions } from "./layout"
import { StoryCanvas, type CanvasApi } from "./StoryCanvas"
import { ChapterSidebar } from "./ChapterSidebar"
import { ChapterEditorDialog, EdgeEditorDialog, SceneEditorDialog } from "./dialogs"
import { ChapterDetailDialog } from "./ChapterDetailDialog"
import { useStoryEditor } from "./useStoryEditor"

export function StoryWorkspace({
  project,
  onExitTo,
  registerExitGuard,
}: {
  project: Project
  /** 退出守卫确认后的放行通道（切视图 / 切档案）。 */
  onExitTo: (target: string) => void
  /** 注册 / 注销退出守卫（脏连线确认）。 */
  registerExitGuard: (guard: ((next: string) => void) | null) => void
}) {
  const [notice, setNotice] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<ConfirmConfig | null>(null)
  const [edgeEditor, setEdgeEditor] = useState<{ id: string; label: string } | null>(null)
  const [chapterEditor, setChapterEditor] = useState<{ id: string; title: string; stageName: string } | null>(null)
  const [sceneEditor, setSceneEditor] = useState<{ id: string; title: string; trigger: string } | null>(null)
  const [detail, setDetail] = useState<{ chapterId: string; focusSceneId: string | null } | null>(null)
  const [activeChapterId, setActiveChapterId] = useState<string | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const canvasApiRef = useRef<CanvasApi | null>(null)

  const {
    envelope,
    positions,
    manualEdges,
    loading,
    error,
    saving,
    saveError,
    saveErrorPath,
    conflictRevision,
    sourceStale,
    importing,
    dirty,
    reload,
    save,
    revert,
    importFiles,
    updateChapter,
    updateScene,
    setPositions,
    setManualEdges,
  } = useStoryEditor(project.id, { onNotice: setNotice })

  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty

  const chapters = envelope.source.chapters

  // 顶部提示自动消退。
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 3200)
    return () => clearTimeout(timer)
  }, [notice])

  // 退出守卫协议：脏连线（布局或手绘连线）未保存时弹确认。
  useEffect(() => {
    const guard = (target: string) => {
      if (!dirtyRef.current) {
        onExitTo(target)
        return
      }
      setConfirm({
        title: "放弃未保存的故事连线？",
        description: "画布布局或自定义连线尚未保存，离开将丢失本次修改。",
        confirmLabel: "放弃修改",
        destructive: true,
        onConfirm: () => onExitTo(target),
      })
    }
    registerExitGuard?.(guard)
    return () => registerExitGuard?.(null)
  })

  const flowEdges = useMemo(
    () => [...envelope.source.derivedEdges.map(toFlowEdge), ...manualEdges.map(toManualFlowEdge)],
    [envelope.source.derivedEdges, manualEdges],
  )

  const stats = useMemo(() => {
    const sceneCount = chapters.reduce((sum, chapter) => sum + chapter.scenes.length, 0)
    return {
      chapterCount: chapters.length,
      sceneCount,
      derivedCount: envelope.source.derivedEdges.length,
      manualCount: manualEdges.length,
    }
  }, [chapters, envelope.source.derivedEdges, manualEdges])

  const handleConnect = useCallback((connection: Connection) => {
    const { source, target } = connection
    if (!source || !target || source === target) return
    setManualEdges((prev) => {
      if (prev.some((edge) => edge.from === source && edge.to === target)) {
        setNotice("这条连线已存在，请在画布上选中后编辑。")
        return prev
      }
      const id = `c-${Date.now().toString(36)}-${prev.length + 1}`
      return [...prev, { id, from: source, to: target }]
    })
  }, [setManualEdges])

  const handleEdgesDelete = useCallback((edges: Edge[]) => {
    const ids = new Set(edges.map((edge) => edge.id))
    setManualEdges((prev) => prev.filter((edge) => !ids.has(edge.id)))
  }, [setManualEdges])

  const handleNodeDragStop = useCallback<OnNodeDrag<SceneNodeType>>((_event, node) => {
    setPositions((prev) => ({ ...prev, [node.id]: { x: node.position.x, y: node.position.y } }))
  }, [setPositions])

  const handleEdgeClick = useCallback<EdgeMouseHandler<Edge>>(
    (_event, edge) => {
      const draft = manualEdges.find((item) => item.id === edge.id)
      if (draft) {
        setEdgeEditor({ id: draft.id, label: draft.label ?? "" })
      }
    },
    [manualEdges],
  )

  // hover 铅笔编辑源数据：列表 = 章节 / 节点 = 幕，写回 story/captions JSON（fingerprint 乐观锁）。
  const openChapterEditor = useCallback((chapter: StoryChapter) => {
    setChapterEditor({ id: chapter.id, title: chapter.title ?? "", stageName: chapter.stageName ?? "" })
  }, [])

  const onEditNode = useCallback(
    (sceneId: string) => {
      const scene = chapters
        .flatMap((chapter) => chapter.scenes)
        .find((item) => item.id === sceneId)
      setSceneEditor({ id: sceneId, title: scene?.title ?? "", trigger: scene?.trigger ?? "" })
    },
    [chapters],
  )

  // 双击 = 只读详情：列表双击章节、画布双击幕节点（focusSceneId 让对应幕滚动到视野并高亮）。
  const openDetail = useCallback((chapterId: string, focusSceneId: string | null = null) => {
    setDetail({ chapterId, focusSceneId })
  }, [])

  const handleNodeDoubleClick = useCallback<NodeMouseHandler<SceneNodeType>>((_event, node) => {
    openDetail(node.data.chapterId, node.id)
  }, [openDetail])

  const sceneNodes = useMemo(
    () => buildSceneNodes(chapters, positions, onEditNode),
    [chapters, positions, onEditNode],
  )

  const handleReady = useCallback((api: CanvasApi) => {
    canvasApiRef.current = api
  }, [])

  // 源编辑保存：返回 null（成功 / 409 冲突已置横幅）时关闭编辑器，错误文案留在对话框内。
  const commitChapterEdit = useCallback(
    async (patch: { title: string; stageName: string }) => {
      if (!chapterEditor) return null
      const result = await updateChapter(chapterEditor.id, patch)
      if (result === null) setChapterEditor(null)
      return result
    },
    [chapterEditor, updateChapter],
  )

  const commitSceneEdit = useCallback(
    async (patch: { title: string; trigger: string }) => {
      if (!sceneEditor) return null
      const result = await updateScene(sceneEditor.id, patch)
      if (result === null) setSceneEditor(null)
      return result
    },
    [sceneEditor, updateScene],
  )

  const emptySource = !loading && chapters.length === 0

  return (
    // 锁定为视口高度（外层 StudioShell 已是 h-dvh + overflow-hidden）：
    // 页面不滚动，左侧章节列表与右侧画布各自独立，列表内部用 scroll-area 细滚动条。
    <div className="flex min-h-0 flex-1 flex-col bg-white dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3 dark:border-white/[0.08]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-violet-500" />
            <h1 className="text-sm font-semibold text-slate-900 dark:text-slate-100">故事分支</h1>
            <Badge variant="secondary" className="font-normal">
              {stats.chapterCount} 章 · {stats.sceneCount} 幕 · {stats.derivedCount} 派生连线 · {stats.manualCount} 自定义
            </Badge>
            {envelope.revision > 0 && (
              <span className="text-[11px] text-slate-400 dark:text-slate-500">v{envelope.revision}</span>
            )}
            {dirty && <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">未保存</span>}
          </div>
          <div className="mt-1 line-clamp-1 text-[11px] text-slate-400 dark:text-slate-500">
            数据源：{envelope.source.root || "story/captions"}（项目源目录 · 由导入章节 JSON 建立）
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={loading || saving || !dirty}
            onClick={revert}
          >
            <Undo2 className="h-4 w-4" />
            撤销修改
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={loading || saving || chapters.length === 0}
            onClick={() => setPositions(buildDefaultPositions(chapters))}
          >
            <Workflow className="h-4 w-4" />
            自动重排
          </Button>
          <Button size="sm" disabled={loading || saving || !dirty} onClick={() => void save()}>
            <Save className="h-4 w-4" />
            {saving ? "保存中…" : "保存连线"}
          </Button>
        </div>
      </div>

      {(error || saveError || notice) && (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 px-5 py-2 text-xs",
            saveError
              ? "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
              : error
                ? "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
                : "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
          )}
        >
          <span>
            {error ?? saveError ?? notice}
            {saveErrorPath && <span className="ml-1 text-rose-400">（{saveErrorPath}）</span>}
            {conflictRevision !== null && <span className="ml-1">最新版本 v{conflictRevision}。</span>}
          </span>
          <div className="flex items-center gap-2">
            {(conflictRevision !== null || sourceStale) && (
              <Button variant="outline" size="sm" onClick={() => void reload()}>
                <RefreshCw className="h-4 w-4" />
                放弃本地，重新加载
              </Button>
            )}
            {error && !conflictRevision && (
              <Button variant="outline" size="sm" onClick={() => void reload()}>
                重试
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {/* 导入入口共享一个隐藏 file input：空态与侧栏按钮都触发它 */}
        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          multiple
          className="hidden"
          onChange={(event) => {
            void importFiles(event.target.files)
            event.target.value = ""
          }}
        />
        {loading ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400 dark:text-slate-500">
            正在读取故事数据…
          </div>
        ) : emptySource ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <GitBranch className="h-8 w-8 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-600 dark:text-slate-400">还没有章节数据</p>
            <p className="max-w-md text-xs leading-relaxed text-slate-400 dark:text-slate-500">
              选择本地章节 JSON 文件导入：文件会拷贝到项目源目录（story/captions），
              之后编辑也作用于这份拷贝；不导入就没有章节数据（服务端不读取仓库或其它本机目录）。
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-1"
              disabled={importing}
              onClick={() => importInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              {importing ? "导入中…" : "导入章节 JSON"}
            </Button>
          </div>
        ) : (
          <ReactFlowProvider>
            <div className="flex h-full w-full">
              {/* 左侧章节列表侧边栏：单击定位画布到对应章节，双击打开只读详情，hover 铅笔编辑 */}
              <ChapterSidebar
                chapters={chapters}
                activeChapterId={activeChapterId}
                importing={importing}
                onSelect={(chapterId) => {
                  setActiveChapterId(chapterId)
                  canvasApiRef.current?.focusChapter(chapterId)
                }}
                onOpenDetail={openDetail}
                onEditChapter={openChapterEditor}
                onImport={() => importInputRef.current?.click()}
                onFitAll={() => {
                  setActiveChapterId(null)
                  canvasApiRef.current?.fit()
                }}
              />
              <div className="h-full min-w-0 flex-1">
                <StoryCanvas
                  sceneNodes={sceneNodes}
                  flowEdges={flowEdges}
                  onConnect={handleConnect}
                  onEdgesDelete={handleEdgesDelete}
                  onNodeDragStop={handleNodeDragStop}
                  onEdgeClick={handleEdgeClick}
                  onNodeDoubleClick={handleNodeDoubleClick}
                  onReady={handleReady}
                />
              </div>
            </div>
          </ReactFlowProvider>
        )}
      </div>

      {/* 自定义连线：标签编辑 / 删除 */}
      {edgeEditor && (
        <EdgeEditorDialog
          initial={edgeEditor}
          onClose={() => setEdgeEditor(null)}
          onDelete={(id) => {
            setManualEdges((prev) => prev.filter((edge) => edge.id !== id))
            setEdgeEditor(null)
          }}
          onCommit={(id, label) => {
            setManualEdges((prev) => prev.map((edge) => (edge.id === id ? { ...edge, label } : edge)))
            setEdgeEditor(null)
          }}
        />
      )}

      {/* 源数据编辑：hover 章节列表铅笔图标，编辑章节标题 / 舞台名，写回 story JSON */}
      {chapterEditor && (
        <ChapterEditorDialog
          initial={chapterEditor}
          onSave={commitChapterEdit}
          onClose={() => setChapterEditor(null)}
        />
      )}

      {/* 源数据编辑：hover 画布幕节点铅笔图标，编辑幕标题 / 触发器 */}
      {sceneEditor && (
        <SceneEditorDialog
          initial={sceneEditor}
          onSave={commitSceneEdit}
          onClose={() => setSceneEditor(null)}
        />
      )}

      {/* 未保存退出确认（与 MapWorkspace 同协议） */}
      {confirm && <ConfirmDialog config={confirm} onClose={() => setConfirm(null)} />}

      {/* 章节详情（只读）：双击列表章节 / 画布幕节点展示 captions JSON 的完整对话信息 */}
      {detail && (
        <ChapterDetailDialog
          projectId={project.id}
          chapterId={detail.chapterId}
          focusSceneId={detail.focusSceneId}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  )
}
