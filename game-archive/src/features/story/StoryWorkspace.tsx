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
  type OnNodeDrag,
} from "@xyflow/react"
import { GitBranch, Plus, RefreshCw, Save, Undo2, Workflow } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { fetchResourceTree, type ResourceFileNode, type ResourceNode } from "../assets/resourceApi.mjs"
import { listMaps } from "../maps/api"
import { ConfirmDialog, type ConfirmConfig } from "@/features/maps/dialogs"
import type { MapMeta } from "../maps/types"
import type { Project } from "../projects/types"
import { playStoryFlow, StoryApiError, type StoryChapter, type StoryEdgeDraft, type StoryFlow, type StoryPosition } from "./api"
import { buildFlowGroups, buildSceneNodes, toFlowEdge, toManualFlowEdge, type StoryCanvasNode } from "./flowGraph"
import type { FlowDropItem } from "./flowDrag"
import { buildDefaultPositions, FLOW_HEADER_HEIGHT, FLOW_NODE_HEIGHT, FLOW_PADDING } from "./layout"
import { StoryCanvas, type CanvasApi } from "./StoryCanvas"
import { ChapterSidebar } from "./ChapterSidebar"
import { ChapterEditorDialog, EdgeEditorDialog, SceneEditorDialog } from "./dialogs"
import { ChapterDetailDialog } from "./ChapterDetailDialog"
import { useStoryEditor } from "./useStoryEditor"

function collectProjectVideos(node: ResourceNode, videos: ResourceFileNode[] = []) {
  if (node.official || node.path === "official" || node.path.startsWith("official/")) return videos
  if (node.type === "dir") {
    for (const child of node.children) collectProjectVideos(child, videos)
  } else if (node.path.length <= 512 && /\.ogv$/i.test(node.path)) {
    videos.push(node)
  }
  return videos
}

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
  const [edgeEditor, setEdgeEditor] = useState<{ id: string; label: string; flowId?: string } | null>(null)
  const [chapterEditor, setChapterEditor] = useState<{ id: string; title: string; stageName: string } | null>(null)
  const [sceneEditor, setSceneEditor] = useState<{ id: string; title: string; trigger: string } | null>(null)
  const [detail, setDetail] = useState<{ chapterId: string; focusSceneId: string | null } | null>(null)
  const [activeChapterId, setActiveChapterId] = useState<string | null>(null)
  const [view, setView] = useState<"flows" | "overview">("flows")
  const [flowName, setFlowName] = useState<string | null>(null)
  const [focusFlowId, setFocusFlowId] = useState<string | null>(null)
  const [selectedBranches, setSelectedBranches] = useState<Record<string, string>>({})
  const [maps, setMaps] = useState<MapMeta[]>([])
  const [mapsLoading, setMapsLoading] = useState(true)
  const [mapsError, setMapsError] = useState<string | null>(null)
  const [mapsAttempt, setMapsAttempt] = useState(0)
  const [videos, setVideos] = useState<ResourceFileNode[] | null>(null)
  const [videosLoading, setVideosLoading] = useState(true)
  const [videosError, setVideosError] = useState<string | null>(null)
  const [videosAttempt, setVideosAttempt] = useState(0)
  const [addItem, setAddItem] = useState<{ item: FlowDropItem; title: string; flowId: string } | null>(null)
  const [launching, setLaunching] = useState<{ flowId: string; nodeId?: string } | null>(null)
  const [playError, setPlayError] = useState<string | null>(null)
  const launchingRef = useRef(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const canvasApiRef = useRef<CanvasApi | null>(null)

  const {
    envelope,
    positions,
    manualEdges,
    flows,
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
    setFlows,
  } = useStoryEditor(project.id, { onNotice: setNotice })

  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty

  const chapters = envelope.source.chapters
  const editable = !loading && !error && !saving && !importing

  useEffect(() => {
    let cancelled = false
    setMaps([])
    setMapsError(null)
    setMapsLoading(true)
    void listMaps(project.id).then(
      (items) => { if (!cancelled) setMaps(items) },
      (cause: unknown) => { if (!cancelled) setMapsError(cause instanceof Error ? cause.message : "读取地图失败。") },
    ).finally(() => { if (!cancelled) setMapsLoading(false) })
    return () => { cancelled = true }
  }, [mapsAttempt, project.id])

  useEffect(() => {
    let cancelled = false
    setVideos(null)
    setVideosError(null)
    setVideosLoading(true)
    void fetchResourceTree(project.id).then(({ tree }) => {
      if (!cancelled) setVideos(collectProjectVideos(tree).sort((a, b) => a.path.localeCompare(b.path)))
    }).catch((cause: unknown) => {
      if (!cancelled) setVideosError(cause instanceof Error ? cause.message : "读取项目视频失败。")
    }).finally(() => { if (!cancelled) setVideosLoading(false) })
    return () => { cancelled = true }
  }, [project.id, videosAttempt])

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
        title: "放弃未保存的故事修改？",
        description: "流程、画布布局或自定义连线尚未保存，离开将丢失本次修改。",
        confirmLabel: "放弃修改",
        destructive: true,
        onConfirm: () => onExitTo(target),
      })
    }
    registerExitGuard?.(guard)
    return () => registerExitGuard?.(null)
  })

  const overviewEdges = useMemo(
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

  const updateFlow = useCallback((flowId: string, update: (flow: StoryFlow) => StoryFlow) => {
    setFlows((prev) => prev.map((flow) => flow.id === flowId ? update(flow) : flow))
  }, [setFlows])

  const deleteFlow = useCallback((flowId: string) => {
    if (!editable) return
    const flow = flows.find((item) => item.id === flowId)
    if (!flow) return
    setConfirm({
      title: `删除流程「${flow.name}」？`,
      description: "流程里的节点和连线将从画布移除，源文件会保留。",
      confirmLabel: "删除流程",
      destructive: true,
      onConfirm: () => {
        setFlows((prev) => prev.filter((item) => item.id !== flowId).map((item) => (
          item.transitions?.some((edge) => edge.to === flowId)
            ? { ...item, transitions: item.transitions.filter((edge) => edge.to !== flowId) }
            : item
        )))
        setFocusFlowId((prev) => prev === flowId ? null : prev)
      },
    })
  }, [editable, flows, setFlows])

  const selectBranch = useCallback((flowId: string, edgeId: string) => {
    setSelectedBranches((prev) => ({ ...prev, [flowId]: edgeId }))
  }, [])

  const playDisabledReason = launching ? "正在启动 Godot。"
    : dirty || envelope.revision === 0 ? "请先保存故事。"
      : !editable || conflictRevision !== null || sourceStale ? "故事数据尚未就绪，请刷新后再试。" : null
  const playFlow = useCallback(async (flowId: string, nodeId?: string) => {
    if (playDisabledReason || launchingRef.current) return
    launchingRef.current = true
    setLaunching({ flowId, nodeId })
    setPlayError(null)
    try {
      await playStoryFlow(project.id, envelope.revision, flowId, nodeId)
      setNotice("已启动 Godot 试玩，请切换到游戏窗口。")
    } catch (cause) {
      const message = cause instanceof StoryApiError
        ? `${cause.message}${cause.path ? `（${cause.path}）` : ""}`
        : "启动失败，请稍后重试。"
      setPlayError(`无法启动 Godot 试玩：${message}`)
    } finally {
      launchingRef.current = false
      setLaunching(null)
    }
  }, [project.id, envelope.revision, playDisabledReason])

  const groupedCanvas = useMemo(
    () => buildFlowGroups(flows, chapters, maps, videos, selectedBranches, selectBranch, deleteFlow, {
      disabledReason: playDisabledReason, launching, onPlay: playFlow,
    }),
    [flows, chapters, maps, videos, selectedBranches, selectBranch, deleteFlow, playDisabledReason, launching, playFlow],
  )

  function addFlow(name: string) {
    if (!editable || flows.length >= 64) return
    const id = crypto.randomUUID()
    setFlows((prev) => [...prev, { id, name, nodes: [], edges: [] }])
    setFocusFlowId(id)
    setFlowName(null)
    setView("flows")
  }

  function addFlowItem(flowId: string, item: FlowDropItem, position: StoryPosition) {
    if (!editable) return
    const exists = item.kind === "chapter" ? chapters.some((chapter) => chapter.id === item.refId)
      : item.kind === "map" ? maps.some((map) => map.id === item.refId)
        : item.kind === "scene" ? chapters.some((chapter) => chapter.scenes.some((scene) => scene.id === item.refId))
          : videos?.some((video) => video.path === item.refId)
    const flow = flows.find((candidate) => candidate.id === flowId)
    if (!exists || !flow) return
    if (flow.nodes.length >= 500) {
      setNotice("每个流程最多可添加 500 个节点。")
      return
    }
    const id = crypto.randomUUID()
    updateFlow(flowId, (current) => ({ ...current, nodes: [...current.nodes, { id, ...item, position }] }))
  }

  function addPaletteItem() {
    if (!addItem) return
    const flow = flows.find((candidate) => candidate.id === addItem.flowId)
    if (!flow) return
    const y = flow.nodes.reduce((bottom, node) => (
      Math.max(bottom, Math.max(FLOW_HEADER_HEIGHT, node.position.y) + FLOW_NODE_HEIGHT + FLOW_PADDING)
    ), FLOW_HEADER_HEIGHT)
    addFlowItem(flow.id, addItem.item, { x: FLOW_PADDING, y })
    setAddItem(null)
  }

  function changeFlowEdges(flowId: string | undefined, change: (edges: StoryEdgeDraft[]) => StoryEdgeDraft[]) {
    if (flowId) updateFlow(flowId, (flow) => ({ ...flow, edges: change(flow.edges) }))
    else setManualEdges(change)
  }

  const handleConnect = useCallback((connection: Connection) => {
    const { source, target } = connection
    if (!editable || !source || !target || source === target) return
    let from = source
    let to = target
    let flow: StoryFlow | undefined
    if (view === "flows") {
      const fromNode = groupedCanvas.nodes.find((node) => node.id === source)
      const toNode = groupedCanvas.nodes.find((node) => node.id === target)
      if (fromNode?.type !== "flowItem" || toNode?.type !== "flowItem" || fromNode.data.flowId !== toNode.data.flowId) return
      flow = flows.find((item) => item.id === fromNode.data.flowId)
      if (!flow) return
      from = fromNode.data.nodeId
      to = toNode.data.nodeId
      if (flow.edges.length >= 1000) {
        setNotice("每个流程最多可添加 1000 条连线。")
        return
      }
    }
    if ((flow?.edges ?? manualEdges).some((edge) => edge.from === from && edge.to === to)) {
      setNotice("这条连线已存在，请在画布上选中后编辑。")
      return
    }
    const draft = { id: crypto.randomUUID(), from, to }
    if (flow) updateFlow(flow.id, (current) => ({ ...current, edges: [...current.edges, draft] }))
    else setManualEdges((prev) => [...prev, draft])
  }, [editable, view, groupedCanvas.nodes, flows, manualEdges, updateFlow, setManualEdges])

  function handleEdgesDelete(edges: Edge[]) {
    if (!editable) return
    const idsByFlow = new Map<string | undefined, Set<string>>()
    for (const edge of edges) {
      const flowId = typeof edge.data?.flowId === "string" ? edge.data.flowId : undefined
      const edgeId = typeof edge.data?.edgeId === "string" ? edge.data.edgeId : edge.id
      const ids = idsByFlow.get(flowId) ?? new Set<string>()
      ids.add(edgeId)
      idsByFlow.set(flowId, ids)
    }
    for (const [flowId, ids] of idsByFlow) changeFlowEdges(flowId, (prev) => prev.filter((edge) => !ids.has(edge.id)))
  }

  function handleNodesDelete(nodes: StoryCanvasNode[]) {
    if (!editable) return
    const idsByFlow = new Map<string, Set<string>>()
    for (const node of nodes) {
      if (node.type !== "flowItem") continue
      const ids = idsByFlow.get(node.data.flowId) ?? new Set<string>()
      ids.add(node.data.nodeId)
      idsByFlow.set(node.data.flowId, ids)
    }
    for (const [flowId, ids] of idsByFlow) {
      updateFlow(flowId, (flow) => ({
        ...flow,
        nodes: flow.nodes.filter((node) => !ids.has(node.id)),
        edges: flow.edges.filter((edge) => !ids.has(edge.from) && !ids.has(edge.to)),
      }))
    }
  }

  const handleNodeDragStop: OnNodeDrag<StoryCanvasNode> = (_event, _node, nodes) => {
    if (!editable) return
    const scenePositions: Record<string, StoryPosition> = {}
    for (const node of nodes) {
      if (node.type === "scene") {
        scenePositions[node.id] = node.position
      } else if (node.type === "flowItem") {
        const position = { x: Math.max(FLOW_PADDING, node.position.x), y: Math.max(FLOW_HEADER_HEIGHT, node.position.y) }
        updateFlow(node.data.flowId, (flow) => ({
          ...flow,
          nodes: flow.nodes.map((item) => item.id === node.data.nodeId ? { ...item, position } : item),
        }))
      }
    }
    if (Object.keys(scenePositions).length) setPositions((prev) => ({ ...prev, ...scenePositions }))
  }

  const handleEdgeClick = useCallback<EdgeMouseHandler<Edge>>(
    (_event, edge) => {
      if (!editable) return
      const flowId = typeof edge.data?.flowId === "string" ? edge.data.flowId : undefined
      const edgeId = typeof edge.data?.edgeId === "string" ? edge.data.edgeId : edge.id
      const edges = flowId ? flows.find((item) => item.id === flowId)?.edges : manualEdges
      const draft = edges?.find((item) => item.id === edgeId)
      if (draft) {
        setEdgeEditor({ id: draft.id, label: draft.label ?? "", flowId })
      }
    },
    [editable, flows, manualEdges],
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

  const handleNodeDoubleClick = useCallback<NodeMouseHandler<StoryCanvasNode>>((_event, node) => {
    if (node.type === "scene") openDetail(node.data.chapterId, node.id)
    if (node.type === "flowItem" && node.data.chapterId) {
      openDetail(node.data.chapterId, node.data.kind === "scene" ? node.data.refId : null)
    }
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
              {view === "flows"
                ? `${flows.length} 个流程`
                : `${stats.chapterCount} 章 · ${stats.sceneCount} 幕 · ${stats.derivedCount} 派生连线 · ${stats.manualCount} 自定义`}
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
          <div className="flex items-center gap-1 rounded-lg border p-0.5" role="group" aria-label="故事画布视图">
            <Button variant={view === "flows" ? "secondary" : "ghost"} size="sm" aria-pressed={view === "flows"} onClick={() => setView("flows")}>
              游戏流程
            </Button>
            <Button variant={view === "overview" ? "secondary" : "ghost"} size="sm" aria-pressed={view === "overview"} onClick={() => setView("overview")}>
              章幕总览
            </Button>
          </div>
          {view === "flows" && (
            <Button variant="outline" size="sm" disabled={!editable || flows.length >= 64} onClick={() => setFlowName("")}>
              <Plus className="h-4 w-4" />
              添加流程
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={loading || saving || !dirty}
            onClick={revert}
          >
            <Undo2 className="h-4 w-4" />
            撤销修改
          </Button>
          {view === "overview" && <Button
            variant="outline"
            size="sm"
            disabled={!editable || chapters.length === 0}
            onClick={() => setPositions(buildDefaultPositions(chapters))}
          >
            <Workflow className="h-4 w-4" />
            自动重排
          </Button>}
          <Button size="sm" disabled={!editable || !dirty} onClick={() => void save()}>
            <Save className="h-4 w-4" />
            {saving ? "保存中…" : "保存故事"}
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

      {playError && (
        <div className="flex items-center justify-between gap-2 bg-destructive/10 px-5 py-2 text-xs text-destructive" role="alert">
          <span>{playError}</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => setPlayError(null)}>关闭</Button>
        </div>
      )}

      <div className="relative min-h-0 flex-1 overflow-hidden">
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
        ) : (
            <div className="flex h-full w-full">
              <ChapterSidebar
                chapters={chapters}
                maps={maps}
                mapsLoading={mapsLoading}
                mapsError={mapsError}
                onRetryMaps={() => setMapsAttempt((attempt) => attempt + 1)}
                onSelectMap={(mapId) => canvasApiRef.current?.focusMap(mapId)}
                videos={videos}
                videosError={videosError}
                videosLoading={videosLoading}
                onRefreshVideos={() => setVideosAttempt((attempt) => attempt + 1)}
                onAddItem={(item, title) => {
                  const flow = flows.find((candidate) => candidate.id === focusFlowId) ?? flows[0]
                  if (editable && view === "flows" && flow) setAddItem({ item, title, flowId: flow.id })
                }}
                activeChapterId={activeChapterId}
                importing={importing}
                canImport={!saving && !importing}
                draggableItems={editable && view === "flows" && flows.length > 0}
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
              <div className="relative h-full min-w-0 flex-1">
                <ReactFlowProvider key={view}>
                  <StoryCanvas
                    canvasNodes={view === "flows" ? groupedCanvas.nodes : sceneNodes}
                    flowEdges={view === "flows" ? groupedCanvas.edges : overviewEdges}
                    overview={view === "overview"}
                    editable={editable}
                    focusFlowId={view === "flows" ? focusFlowId : null}
                    onDropItem={addFlowItem}
                    onConnect={handleConnect}
                    onNodesDelete={handleNodesDelete}
                    onEdgesDelete={handleEdgesDelete}
                    onNodeDragStop={handleNodeDragStop}
                    onEdgeClick={handleEdgeClick}
                    onNodeDoubleClick={handleNodeDoubleClick}
                    onReady={handleReady}
                  />
                </ReactFlowProvider>
                {view === "flows" && flows.length === 0 && !error && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
                    <p className="rounded-lg border bg-background px-4 py-3 text-sm text-muted-foreground shadow-sm">
                      添加流程，再从侧栏拖入章节、地图、视频或对话。
                    </p>
                  </div>
                )}
                {view === "overview" && chapters.length === 0 && !error && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
                    <p className="rounded-lg border bg-background px-4 py-3 text-sm text-muted-foreground shadow-sm">导入章节 JSON 后可查看幕次与派生连线。</p>
                  </div>
                )}
              </div>
            </div>
        )}
      </div>

      {flowName !== null && (
        <Dialog open onOpenChange={(open) => { if (!open) setFlowName(null) }}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>添加游戏流程</DialogTitle>
              <DialogDescription>创建一个分组，用来编排章节、地图、视频与对话。</DialogDescription>
            </DialogHeader>
            <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); if (flowName.trim()) addFlow(flowName.trim()) }}>
              <Label htmlFor="story-flow-name">流程名称</Label>
              <Input id="story-flow-name" value={flowName} maxLength={120} onChange={(event) => setFlowName(event.target.value)} />
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setFlowName(null)}>取消</Button>
                <Button type="submit" disabled={!flowName.trim()}>添加流程</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {addItem && (
        <Dialog open onOpenChange={(open) => { if (!open) setAddItem(null) }}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>添加到流程</DialogTitle>
              <DialogDescription className="break-words">{addItem.title}</DialogDescription>
            </DialogHeader>
            <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); addPaletteItem() }}>
              <Label htmlFor="story-add-item-flow">目标流程</Label>
              <select id="story-add-item-flow" className="min-w-0 rounded-md border border-input bg-background px-2 py-1.5 text-sm"
                value={addItem.flowId}
                onChange={(event) => setAddItem({ ...addItem, flowId: event.target.value })}>
                {flows.map((flow) => <option key={flow.id} value={flow.id}>{flow.name}</option>)}
              </select>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setAddItem(null)}>取消</Button>
                <Button type="submit" disabled={!editable || !flows.some((flow) => flow.id === addItem.flowId)}>添加节点</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {/* 自定义连线：标签编辑 / 删除 */}
      {edgeEditor && (
        <EdgeEditorDialog
          initial={edgeEditor}
          onClose={() => setEdgeEditor(null)}
          onDelete={(id) => {
            changeFlowEdges(edgeEditor.flowId, (prev) => prev.filter((edge) => edge.id !== id))
            setEdgeEditor(null)
          }}
          onCommit={(id, label) => {
            changeFlowEdges(edgeEditor.flowId, (prev) => prev.map((edge) => (edge.id === id ? { ...edge, label } : edge)))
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
