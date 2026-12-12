// StoryWorkspace.tsx — 故事分支工作区：ReactFlow 画布浏览章节幕次与派生连线（顺序/选项/路线），
// 手绘自定义连线（保存到 story 文档，revision 乐观锁），节点布局可拖拽保存。
// 双击章节列表项 / 画布幕节点打开只读详情（captions JSON 完整对话）；hover 铅笔图标编辑源数据（标题等），
// 经 fingerprint 乐观锁写回 story JSON。
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Background,
  ConnectionLineType,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeMouseHandler,
  type Node,
  type NodeMouseHandler,
  type NodeProps,
  type OnConnect,
  type OnEdgesDelete,
  type OnNodeDrag,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import { GitBranch, Maximize2, Pencil, RefreshCw, Save, Undo2, Upload, Workflow } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { ConfirmDialog, type ConfirmConfig } from "@/features/maps/dialogs"
import type { Project } from "../projects/types"
import {
  StoryApiError,
  emptyStoryDocument,
  getStory,
  getStoryChapterSource,
  importStoryChapters,
  saveStory,
  updateStoryChapter,
  updateStoryScene,
  type StoryChapter,
  type StoryChapterSource,
  type StoryDerivedEdge,
  type StoryEdgeDraft,
  type StoryEnvelope,
  type StoryPosition,
  type StorySource,
} from "./api"

/* ------------------------------------------------------------------ */
/* 布局常量与工具                                                       */
/* ------------------------------------------------------------------ */

const COLUMN_WIDTH = 380
const ROW_HEIGHT = 132
const LANE_OFFSET = 1500
const LABEL_LIMIT = 16

type Lane = "main" | "a" | "b"

function chapterLane(chapterId: string): Lane {
  if (chapterId.endsWith("a")) return "a"
  if (chapterId.endsWith("b")) return "b"
  return "main"
}

const LANE_STYLE: Record<Lane, { border: string; badge: string; minimap: string }> = {
  main: {
    border: "border-slate-300 dark:border-slate-500/60",
    badge: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
    minimap: "#94a3b8",
  },
  a: {
    border: "border-sky-300 dark:border-sky-400/50",
    badge: "bg-sky-100 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300",
    minimap: "#38bdf8",
  },
  b: {
    border: "border-rose-300 dark:border-rose-400/50",
    badge: "bg-rose-100 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300",
    minimap: "#fb7185",
  },
}

/** 默认布局：主线章节在中间泳道，A/B 路线章节分别上浮/下沉，章内幕次自上而下。 */
function buildDefaultPositions(chapters: StoryChapter[]): Record<string, StoryPosition> {
  const counters: Record<Lane, number> = { main: 0, a: 0, b: 0 }
  const positions: Record<string, StoryPosition> = {}
  for (const chapter of chapters) {
    const lane = chapterLane(chapter.id)
    const column = counters[lane]
    counters[lane] += 1
    const baseY = lane === "a" ? -LANE_OFFSET : lane === "b" ? LANE_OFFSET : 0
    chapter.scenes.forEach((scene, index) => {
      positions[scene.id] = { x: column * COLUMN_WIDTH, y: baseY + index * ROW_HEIGHT }
    })
  }
  return positions
}

function truncateLabel(label: string): string {
  return label.length > LABEL_LIMIT ? `${label.slice(0, LABEL_LIMIT)}…` : label
}

/* ------------------------------------------------------------------ */
/* ReactFlow 节点 / 边                                                  */
/* ------------------------------------------------------------------ */

export interface SceneNodeData extends Record<string, unknown> {
  chapterId: string
  chapterTitle: string
  sceneIndex: number
  title: string
  trigger: string | null
  lineCount: number
  choiceCount: number
  lane: Lane
  /** hover 编辑入口：点击节点右上角铅笔触发（sceneId 即节点 id）。 */
  onEdit?: (sceneId: string) => void
}

type SceneNodeType = Node<SceneNodeData, "scene">

function SceneNode({ data, id, selected }: NodeProps<SceneNodeType>) {
  const lane = LANE_STYLE[data.lane]
  return (
    <div
      className={cn(
        "group relative w-56 rounded-xl border-2 bg-white px-3 py-2 shadow-sm dark:bg-slate-900",
        lane.border,
        selected && "shadow-md ring-2 ring-indigo-400/60",
      )}
    >
      <Handle type="target" position={Position.Top} id="top" className="!h-2.5 !w-2.5 !bg-slate-400" />
      <Handle type="target" position={Position.Left} id="left" className="!h-2.5 !w-2.5 !bg-amber-400" />
      <div className="flex items-center justify-between gap-2">
        <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium", lane.badge)}>{data.chapterId}</span>
        <span className="text-[10px] text-slate-400 dark:text-slate-500">幕 {data.sceneIndex + 1}</span>
      </div>
      <div className="mt-1 line-clamp-2 text-xs font-medium leading-relaxed text-slate-800 dark:text-slate-200">
        {data.title}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px]">
        {data.trigger && (
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-500 dark:bg-white/10 dark:text-slate-400">
            {data.trigger}
          </span>
        )}
        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-500 dark:bg-white/10 dark:text-slate-400">
          {data.lineCount} 台词
        </span>
        {data.choiceCount > 0 && (
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
            {data.choiceCount} 选项
          </span>
        )}
      </div>
      {data.onEdit && (
        <button
          type="button"
          title="编辑幕信息"
          aria-label="编辑幕信息"
          className="nodrag absolute -right-2.5 -top-2.5 flex h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 opacity-0 shadow-sm transition-opacity hover:text-indigo-600 focus-visible:opacity-100 group-hover:opacity-100 dark:border-white/[0.08] dark:bg-slate-800 dark:text-slate-400 dark:hover:text-indigo-300"
          onClick={(event) => {
            event.stopPropagation()
            data.onEdit?.(id)
          }}
        >
          <Pencil className="h-3 w-3" />
        </button>
      )}
      <Handle type="source" position={Position.Bottom} id="bottom" className="!h-2.5 !w-2.5 !bg-slate-400" />
      <Handle type="source" position={Position.Right} id="right" className="!h-2.5 !w-2.5 !bg-emerald-500" />
    </div>
  )
}

const EDGE_COLOR: Record<string, string> = {
  sequence: "#94a3b8",
  choice: "#f59e0b",
  route: "#8b5cf6",
  manual: "#10b981",
}

function arrow(color: string) {
  return { type: MarkerType.ArrowClosed, color, width: 16, height: 16 }
}

/** 派生连线：数据说话（幕次顺序 / 选项 next_scene / 路线 next_chapter），只读不可删。 */
function toFlowEdge(edge: StoryDerivedEdge): Edge {
  const vertical = edge.kind === "sequence"
  const color = EDGE_COLOR[edge.kind] ?? "#94a3b8"
  return {
    id: edge.id,
    source: edge.from,
    target: edge.to,
    type: "smoothstep",
    sourceHandle: vertical ? "bottom" : "right",
    targetHandle: vertical ? "top" : "left",
    deletable: false,
    selectable: false,
    markerEnd: arrow(color),
    style: { stroke: color, strokeWidth: edge.kind === "sequence" ? 1.5 : 2, strokeDasharray: edge.kind === "route" ? "6 4" : undefined },
    label: edge.label ? truncateLabel(edge.label) : undefined,
    labelShowBg: true,
    // 边标签是 SVG 内联样式，暗色适配走 index.css 的 --story-edge-* 变量。
    labelBgStyle: { fill: "var(--story-edge-label-bg)", fillOpacity: 0.85 },
    labelStyle: { fontSize: 10, fill: "var(--story-edge-label-fg)" },
  }
}

/** 自定义连线：保存在文档里的手绘连线，可删可改标签。 */
function toManualFlowEdge(draft: StoryEdgeDraft): Edge {
  const color = EDGE_COLOR.manual
  return {
    id: draft.id,
    source: draft.from,
    target: draft.to,
    type: "smoothstep",
    sourceHandle: "right",
    targetHandle: "left",
    deletable: true,
    markerEnd: arrow(color),
    style: { stroke: color, strokeWidth: 2.5 },
    label: draft.label ? truncateLabel(draft.label) : undefined,
    labelShowBg: true,
    labelBgStyle: { fill: "var(--story-edge-label-bg)", fillOpacity: 0.9 },
    labelStyle: { fontSize: 10, fill: "var(--story-edge-manual-fg)", fontWeight: 600 },
    data: { kind: "manual" },
  }
}

function buildSceneNodes(
  chapters: StoryChapter[],
  positions: Record<string, StoryPosition>,
  onEdit?: (sceneId: string) => void,
): SceneNodeType[] {
  const defaults = buildDefaultPositions(chapters)
  return chapters.flatMap((chapter) =>
    chapter.scenes.map((scene, index) => {
      const position = positions[scene.id] ?? defaults[scene.id]
      const data: SceneNodeData = {
        chapterId: chapter.id,
        chapterTitle: chapter.title ?? chapter.id,
        sceneIndex: index,
        title: scene.title ?? scene.id,
        trigger: scene.trigger,
        lineCount: scene.lineCount,
        choiceCount: scene.choices.length,
        lane: chapterLane(chapter.id),
        onEdit,
      }
      return { id: scene.id, type: "scene" as const, position: position ?? { x: 0, y: 0 }, data }
    }),
  )
}

/* ------------------------------------------------------------------ */
/* 画布（ReactFlowProvider 内层，拿到 fitView 等 API）                   */
/* ------------------------------------------------------------------ */

interface CanvasApi {
  focusChapter: (chapterId: string) => void
  fit: () => void
}

function StoryCanvas({
  sceneNodes,
  flowEdges,
  onConnect,
  onEdgesDelete,
  onNodeDragStop,
  onEdgeClick,
  onNodeDoubleClick,
  onReady,
}: {
  sceneNodes: SceneNodeType[]
  flowEdges: Edge[]
  onConnect: OnConnect
  onEdgesDelete: OnEdgesDelete<Edge>
  onNodeDragStop: OnNodeDrag<SceneNodeType>
  onEdgeClick: EdgeMouseHandler<Edge>
  onNodeDoubleClick: NodeMouseHandler<SceneNodeType>
  onReady: (api: CanvasApi) => void
}) {
  const nodeTypes = useMemo(() => ({ scene: SceneNode }), [])
  const [nodes, setNodes, onNodesChange] = useNodesState<SceneNodeType>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
  const { fitView } = useReactFlow()
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes

  useEffect(() => { setNodes(sceneNodes) }, [sceneNodes, setNodes])
  useEffect(() => { setEdges(flowEdges) }, [flowEdges, setEdges])

  const focusChapter = useCallback(
    (chapterId: string) => {
      const ids = nodesRef.current
        .filter((node) => node.data.chapterId === chapterId)
        .map((node) => ({ id: node.id }))
      if (!ids.length) return
      void fitView({ nodes: ids, duration: 600, padding: 0.25, maxZoom: 0.9 })
    },
    [fitView],
  )

  useEffect(() => {
    onReady({
      focusChapter,
      fit: () => void fitView({ duration: 500, padding: 0.12 }),
    })
  }, [focusChapter, fitView, onReady])

  return (
    <ReactFlow
      nodes={nodes}
      nodeTypes={nodeTypes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      onEdgesDelete={onEdgesDelete}
      onNodeDragStop={onNodeDragStop}
      onEdgeClick={onEdgeClick}
      onNodeDoubleClick={onNodeDoubleClick}
      connectionLineType={ConnectionLineType.SmoothStep}
      deleteKeyCode={["Backspace", "Delete"]}
      minZoom={0.05}
      maxZoom={2}
      fitView
      fitViewOptions={{ padding: 0.12, maxZoom: 0.7 }}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={26} size={1} />
      <Controls showInteractive={false} />
      <MiniMap
        pannable
        zoomable
        nodeColor={(node) => LANE_STYLE[(node.data as SceneNodeData | undefined)?.lane ?? "main"].minimap}
      />
      <Panel
        position="top-left"
        className="rounded-lg border bg-white/90 px-3 py-2 text-[11px] shadow-sm backdrop-blur dark:bg-[#1b2038]/90"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-slate-500 dark:text-slate-400">
          {[
            { color: EDGE_COLOR.sequence, label: "幕次顺序" },
            { color: EDGE_COLOR.choice, label: "选项分支" },
            { color: EDGE_COLOR.route, label: "跨章路线" },
            { color: EDGE_COLOR.manual, label: "自定义连线" },
          ].map((item) => (
            <span key={item.label} className="flex items-center gap-1.5">
              <span className="h-2 w-4 rounded-full" style={{ background: item.color }} />
              {item.label}
            </span>
          ))}
        </div>
      </Panel>
    </ReactFlow>
  )
}

/* ------------------------------------------------------------------ */
/* 工作区主体                                                           */
/* ------------------------------------------------------------------ */

function emptyEnvelope(): StoryEnvelope {
  return {
    revision: 0,
    updatedAt: null,
    document: emptyStoryDocument(),
    source: { root: "", chapters: [], derivedEdges: [], fingerprint: "" },
  }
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
  const [envelope, setEnvelope] = useState<StoryEnvelope>(emptyEnvelope())
  const [positions, setPositions] = useState<Record<string, StoryPosition>>({})
  const [manualEdges, setManualEdges] = useState<StoryEdgeDraft[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveErrorPath, setSaveErrorPath] = useState<string | null>(null)
  const [conflictRevision, setConflictRevision] = useState<number | null>(null)
  const [confirm, setConfirm] = useState<ConfirmConfig | null>(null)
  const [edgeEditor, setEdgeEditor] = useState<{ id: string; label: string } | null>(null)
  const [edgeEditorError, setEdgeEditorError] = useState<string | null>(null)
  const [chapterEditor, setChapterEditor] = useState<{ id: string; title: string; stageName: string } | null>(null)
  const [sceneEditor, setSceneEditor] = useState<{ id: string; title: string; trigger: string } | null>(null)
  const [sourceEditorError, setSourceEditorError] = useState<string | null>(null)
  const [savingSource, setSavingSource] = useState(false)
  const [sourceStale, setSourceStale] = useState(false)
  const [detail, setDetail] = useState<{ chapterId: string; focusSceneId: string | null } | null>(null)
  const [detailData, setDetailData] = useState<StoryChapterSource | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [importingSource, setImportingSource] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [activeChapterId, setActiveChapterId] = useState<string | null>(null)
  const canvasApiRef = useRef<CanvasApi | null>(null)

  const document = envelope.document
  const savedSnapshot = useMemo(() => JSON.stringify(document), [document])
  const currentSnapshot = useMemo(() => JSON.stringify({ positions, edges: manualEdges }), [positions, manualEdges])
  const dirty = currentSnapshot !== savedSnapshot
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty

  const applyEnvelope = useCallback((next: StoryEnvelope) => {
    setEnvelope(next)
    setPositions({ ...(next.document.positions ?? {}) })
    setManualEdges([...(next.document.edges ?? [])])
    setSaveError(null)
    setSaveErrorPath(null)
    setConflictRevision(null)
    setSourceStale(false)
  }, [])

  const reload = useCallback(async () => {
    setLoading(true)
    try {
      const fresh = await getStory(project.id)
      applyEnvelope(fresh)
      setError(null)
    } catch (cause) {
      setError(cause instanceof StoryApiError ? cause.message : "读取故事数据失败，请稍后重试。")
    } finally {
      setLoading(false)
    }
  }, [applyEnvelope, project.id])

  useEffect(() => {
    void reload()
  }, [reload])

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
    const sceneCount = envelope.source.chapters.reduce((sum, chapter) => sum + chapter.scenes.length, 0)
    return {
      chapterCount: envelope.source.chapters.length,
      sceneCount,
      derivedCount: envelope.source.derivedEdges.length,
      manualCount: manualEdges.length,
    }
  }, [envelope.source, manualEdges])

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
  }, [])

  const handleEdgesDelete = useCallback((edges: Edge[]) => {
    const ids = new Set(edges.map((edge) => edge.id))
    setManualEdges((prev) => prev.filter((edge) => !ids.has(edge.id)))
  }, [])

  const handleNodeDragStop = useCallback<OnNodeDrag<SceneNodeType>>((_event, node) => {
    setPositions((prev) => ({ ...prev, [node.id]: { x: node.position.x, y: node.position.y } }))
  }, [])

  const handleEdgeClick = useCallback<EdgeMouseHandler<Edge>>(
    (_event, edge) => {
      const draft = manualEdges.find((item) => item.id === edge.id)
      if (draft) {
        setEdgeEditor({ id: draft.id, label: draft.label ?? "" })
        setEdgeEditorError(null)
      }
    },
    [manualEdges],
  )

  // 双击编辑源数据：编辑入口在 hover 铅笔图标（列表 = 章节 / 节点 = 幕），双击一律打开只读详情，写回 story/captions JSON（fingerprint 乐观锁）。
  const openChapterEditor = useCallback((chapter: StoryChapter) => {
    setChapterEditor({ id: chapter.id, title: chapter.title ?? "", stageName: chapter.stageName ?? "" })
    setSourceEditorError(null)
  }, [])

  const onEditNode = useCallback(
    (sceneId: string) => {
      const scene = envelope.source.chapters
        .flatMap((chapter) => chapter.scenes)
        .find((item) => item.id === sceneId)
      setSceneEditor({ id: sceneId, title: scene?.title ?? "", trigger: scene?.trigger ?? "" })
      setSourceEditorError(null)
    },
    [envelope.source.chapters],
  )

  // 双击 = 只读详情：列表双击章节、画布双击幕节点（focusSceneId 让对应幕滚动到视野并高亮）。
  const openDetail = useCallback((chapterId: string, focusSceneId: string | null = null) => {
    setDetail({ chapterId, focusSceneId })
  }, [])

  useEffect(() => {
    if (!detail) return
    let cancelled = false
    setDetailLoading(true)
    setDetailError(null)
    setDetailData(null)
    getStoryChapterSource(project.id, detail.chapterId)
      .then(({ chapter }) => {
        if (!cancelled) setDetailData(chapter)
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setDetailError(cause instanceof StoryApiError ? cause.message : "读取章节详情失败，请稍后重试。")
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [detail, project.id])

  useEffect(() => {
    if (!detailData || !detail?.focusSceneId) return
    window.document.getElementById(`story-detail-scene-${detail.focusSceneId}`)?.scrollIntoView({ block: "center" })
  }, [detailData, detail?.focusSceneId])

  const handleNodeDoubleClick = useCallback<NodeMouseHandler<SceneNodeType>>((_event, node) => {
    openDetail(node.data.chapterId, node.id)
  }, [openDetail])

  // 导入本地章节 JSON：浏览器选择文件 → 拷贝进项目源目录（同名覆盖），此后源/编辑/详情都作用于项目拷贝。
  const handleImportFiles = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return
      const files: { name: string; text: string }[] = []
      for (const file of Array.from(fileList)) {
        if (!file.name.toLowerCase().endsWith(".json")) continue
        files.push({ name: file.name, text: await file.text() })
      }
      if (files.length === 0) {
        setNotice("请选择 .json 章节文件。")
        return
      }
      setImportingSource(true)
      try {
        const next = await importStoryChapters(project.id, files)
        applyEnvelope({
          revision: next.revision,
          updatedAt: next.updatedAt,
          document: next.document,
          source: next.source,
        })
        setNotice(`已导入 ${next.imported} 个章节文件（同名文件已覆盖）。`)
      } catch (cause) {
        setSaveError(cause instanceof StoryApiError ? cause.message : "导入失败，请稍后重试。")
      } finally {
        setImportingSource(false)
      }
    },
    [applyEnvelope, project.id],
  )

  const sceneNodes = useMemo(
    () => buildSceneNodes(envelope.source.chapters, positions, onEditNode),
    [envelope.source.chapters, positions, onEditNode],
  )

  const applySourceUpdate = useCallback((source: StorySource) => {
    setEnvelope((prev) => ({ ...prev, source }))
  }, [])

  const saveChapterEdit = useCallback(async () => {
    if (!chapterEditor) return
    const title = chapterEditor.title.trim()
    if (!title) {
      setSourceEditorError("章节标题不能为空。")
      return
    }
    setSavingSource(true)
    try {
      const { source } = await updateStoryChapter(
        project.id,
        chapterEditor.id,
        { title, stageName: chapterEditor.stageName.trim() },
        envelope.source.fingerprint,
      )
      applySourceUpdate(source)
      setChapterEditor(null)
      setNotice("章节信息已写回源文件。")
    } catch (cause) {
      if (cause instanceof StoryApiError && cause.status === 409) {
        setChapterEditor(null)
        setSaveError(cause.message)
        setSourceStale(true)
      } else if (cause instanceof StoryApiError) {
        setSourceEditorError(cause.path ? `${cause.message}（${cause.path}）` : cause.message)
      } else {
        setSourceEditorError("保存失败，请稍后重试。")
      }
    } finally {
      setSavingSource(false)
    }
  }, [applySourceUpdate, chapterEditor, envelope.source.fingerprint, project.id])

  const saveSceneEdit = useCallback(async () => {
    if (!sceneEditor) return
    const title = sceneEditor.title.trim()
    if (!title) {
      setSourceEditorError("幕标题不能为空。")
      return
    }
    setSavingSource(true)
    try {
      const { source } = await updateStoryScene(
        project.id,
        sceneEditor.id,
        { title, trigger: sceneEditor.trigger.trim() },
        envelope.source.fingerprint,
      )
      applySourceUpdate(source)
      setSceneEditor(null)
      setNotice("幕信息已写回源文件。")
    } catch (cause) {
      if (cause instanceof StoryApiError && cause.status === 409) {
        setSceneEditor(null)
        setSaveError(cause.message)
        setSourceStale(true)
      } else if (cause instanceof StoryApiError) {
        setSourceEditorError(cause.path ? `${cause.message}（${cause.path}）` : cause.message)
      } else {
        setSourceEditorError("保存失败，请稍后重试。")
      }
    } finally {
      setSavingSource(false)
    }
  }, [applySourceUpdate, envelope.source.fingerprint, project.id, sceneEditor])

  // 顶部提示自动消退。
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 3200)
    return () => clearTimeout(timer)
  }, [notice])

  const save = useCallback(async () => {
    setSaving(true)
    try {
      const next = await saveStory(project.id, envelope.revision, { positions, edges: manualEdges })
      applyEnvelope(next)
    } catch (cause) {
      if (cause instanceof StoryApiError) {
        setSaveError(cause.message)
        setSaveErrorPath(cause.path ?? null)
        if (cause.status === 409 && typeof cause.revision === "number") {
          setConflictRevision(cause.revision)
          setSaveErrorPath(null)
        }
      } else {
        setSaveError("保存失败，请稍后重试。")
      }
    } finally {
      setSaving(false)
    }
  }, [applyEnvelope, envelope.revision, manualEdges, positions, project.id])

  const handleReady = useCallback((api: CanvasApi) => {
    canvasApiRef.current = api
  }, [])

  const chapters = envelope.source.chapters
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
            onClick={() => applyEnvelope(envelope)}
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
            void handleImportFiles(event.target.files)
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
              disabled={importingSource}
              onClick={() => importInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              {importingSource ? "导入中…" : "导入章节 JSON"}
            </Button>
          </div>
        ) : (
          <ReactFlowProvider>
            <div className="flex h-full w-full">
              {/* 左侧章节列表侧边栏：单击定位画布到对应章节，双击打开只读详情，hover 铅笔编辑 */}
              <aside className="flex h-full w-60 shrink-0 flex-col border-r border-slate-200 bg-slate-50/70 dark:border-white/[0.08] dark:bg-white/[0.03]">
                <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2 dark:border-white/[0.08]">
                  <span className="text-[11px] font-semibold tracking-wide text-slate-500 dark:text-slate-400">章节</span>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">{chapters.length} 章 · 双击查看</span>
                </div>
                <div className="scroll-area min-h-0 flex-1 p-2">
                  <ul className="space-y-1">
                    {chapters.map((chapter) => {
                      const lane = LANE_STYLE[chapterLane(chapter.id)]
                      const lineCount = chapter.scenes.reduce((sum, scene) => sum + scene.lineCount, 0)
                      const active = activeChapterId === chapter.id
                      return (
                        <li key={chapter.id} className="group/item relative">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveChapterId(chapter.id)
                              canvasApiRef.current?.focusChapter(chapter.id)
                            }}
                            onDoubleClick={() => openDetail(chapter.id)}
                            className={cn(
                              "w-full rounded-lg border px-2.5 py-2 pr-7 text-left transition-colors",
                              active
                                ? "border-indigo-300 bg-white shadow-sm ring-1 ring-indigo-300 dark:border-indigo-400/50 dark:bg-indigo-400/10 dark:ring-indigo-400/30"
                                : "border-transparent hover:border-slate-200 hover:bg-white dark:hover:border-white/[0.08] dark:hover:bg-white/[0.05]",
                            )}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium", lane.badge)}>
                                {chapter.id}
                              </span>
                              <span className="truncate text-[10px] text-slate-400 dark:text-slate-500">
                                {chapter.scenes.length} 幕 · {lineCount} 台词
                              </span>
                            </div>
                            <div className="mt-1 line-clamp-2 text-xs font-medium leading-relaxed text-slate-700 dark:text-slate-300">
                              {chapter.title ?? chapter.id}
                            </div>
                          </button>
                          <button
                            type="button"
                            title="编辑章节信息"
                            aria-label="编辑章节信息"
                            className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-md text-slate-400 opacity-0 transition-opacity hover:bg-indigo-50 hover:text-indigo-600 focus-visible:opacity-100 group-hover/item:opacity-100 dark:text-slate-500 dark:hover:bg-indigo-400/15 dark:hover:text-indigo-300"
                            onClick={(event) => {
                              event.stopPropagation()
                              openChapterEditor(chapter)
                            }}
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
                <div className="border-t border-slate-200 p-2 dark:border-white/[0.08]">
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full text-[11px]"
                    disabled={importingSource}
                    onClick={() => importInputRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {importingSource ? "导入中…" : "导入章节 JSON"}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-1 w-full text-[11px]"
                    onClick={() => {
                      setActiveChapterId(null)
                      canvasApiRef.current?.fit()
                    }}
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    适配全部章节
                  </Button>
                </div>
              </aside>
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
      <Dialog open={edgeEditor !== null} onOpenChange={(open) => { if (!open) setEdgeEditor(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>编辑自定义连线</DialogTitle>
            <DialogDescription>为这条手绘连线补充标签（例如「路线 A 延续」），留空则不显示。</DialogDescription>
          </DialogHeader>
          {edgeEditor && (
            <div className="grid gap-2">
              <Label htmlFor="story-edge-label">标签</Label>
              <Input
                id="story-edge-label"
                value={edgeEditor.label}
                maxLength={80}
                onChange={(event) => {
                  setEdgeEditor({ ...edgeEditor, label: event.target.value })
                  setEdgeEditorError(null)
                }}
              />
              {edgeEditorError && <p className="text-xs text-rose-500">{edgeEditorError}</p>}
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                {edgeEditor.id}（{edgeEditor.label.length}/80）
              </p>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="destructive"
              onClick={() => {
                if (!edgeEditor) return
                setManualEdges((prev) => prev.filter((edge) => edge.id !== edgeEditor.id))
                setEdgeEditor(null)
              }}
            >
              删除连线
            </Button>
            <Button
              onClick={() => {
                if (!edgeEditor) return
                const label = edgeEditor.label.trim()
                if (label.length > 80) {
                  setEdgeEditorError("标签不能超过 80 个字符。")
                  return
                }
                setManualEdges((prev) =>
                  prev.map((edge) => (edge.id === edgeEditor.id ? { ...edge, label: label || undefined } : edge)),
                )
                setEdgeEditor(null)
              }}
            >
              保存标签
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 源数据编辑：hover 章节列表铅笔图标，编辑章节标题 / 舞台名，写回 story JSON */}
      <Dialog open={chapterEditor !== null} onOpenChange={(open) => { if (!open) setChapterEditor(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>编辑章节</DialogTitle>
            <DialogDescription>
              修改章节标题与舞台名，保存后直接写回故事源文件（其余字段不受影响）。
            </DialogDescription>
          </DialogHeader>
          {chapterEditor && (
            <div className="grid gap-2">
              <Label htmlFor="story-chapter-title">章节标题</Label>
              <Input
                id="story-chapter-title"
                value={chapterEditor.title}
                maxLength={120}
                onChange={(event) => {
                  setChapterEditor({ ...chapterEditor, title: event.target.value })
                  setSourceEditorError(null)
                }}
              />
              <Label htmlFor="story-chapter-stage">舞台名（可选）</Label>
              <Input
                id="story-chapter-stage"
                value={chapterEditor.stageName}
                maxLength={120}
                onChange={(event) => {
                  setChapterEditor({ ...chapterEditor, stageName: event.target.value })
                  setSourceEditorError(null)
                }}
              />
              {sourceEditorError && <p className="text-xs text-rose-500">{sourceEditorError}</p>}
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                {chapterEditor.id}（标题 {chapterEditor.title.length}/120）
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={savingSource} onClick={() => setChapterEditor(null)}>
              取消
            </Button>
            <Button disabled={savingSource} onClick={() => void saveChapterEdit()}>
              {savingSource ? "保存中…" : "保存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 源数据编辑：hover 画布幕节点铅笔图标，编辑幕标题 / 触发器 */}
      <Dialog open={sceneEditor !== null} onOpenChange={(open) => { if (!open) setSceneEditor(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>编辑幕</DialogTitle>
            <DialogDescription>
              修改幕标题与触发器，保存后直接写回故事源文件（台词与选项不受影响）。
            </DialogDescription>
          </DialogHeader>
          {sceneEditor && (
            <div className="grid gap-2">
              <Label htmlFor="story-scene-title">幕标题</Label>
              <Input
                id="story-scene-title"
                value={sceneEditor.title}
                maxLength={120}
                onChange={(event) => {
                  setSceneEditor({ ...sceneEditor, title: event.target.value })
                  setSourceEditorError(null)
                }}
              />
              <Label htmlFor="story-scene-trigger">触发器（可选）</Label>
              <Input
                id="story-scene-trigger"
                value={sceneEditor.trigger}
                maxLength={120}
                onChange={(event) => {
                  setSceneEditor({ ...sceneEditor, trigger: event.target.value })
                  setSourceEditorError(null)
                }}
              />
              {sourceEditorError && <p className="text-xs text-rose-500">{sourceEditorError}</p>}
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                {sceneEditor.id}（标题 {sceneEditor.title.length}/120）
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={savingSource} onClick={() => setSceneEditor(null)}>
              取消
            </Button>
            <Button disabled={savingSource} onClick={() => void saveSceneEdit()}>
              {savingSource ? "保存中…" : "保存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 未保存退出确认（与 MapWorkspace 同协议） */}
      {confirm && <ConfirmDialog config={confirm} onClose={() => setConfirm(null)} />}

      {/* 章节详情（只读）：双击列表章节 / 画布幕节点展示 captions JSON 的完整对话信息 */}
      <ChapterDetailDialog
        chapterId={detail?.chapterId ?? ""}
        focusSceneId={detail?.focusSceneId ?? null}
        data={detailData}
        loading={detailLoading}
        error={detailError}
        onClose={() => setDetail(null)}
      />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 章节详情（只读）：双击打开，展示 story/captions/<chapter>.json        */
/* ------------------------------------------------------------------ */

function speakerOf(speakers: StoryChapterSource["speakers"], speakerId: string | undefined) {
  const id = speakerId?.trim() || "unknown"
  const meta = speakers?.[id]
  return {
    label: meta?.name?.trim() ? meta.name.trim() : id,
    color: meta?.color?.trim() || null,
    title: meta?.title?.trim() || null,
    side: meta?.side ?? null,
  }
}

function ChapterDetailDialog({
  chapterId,
  focusSceneId,
  data,
  loading,
  error,
  onClose,
}: {
  chapterId: string
  focusSceneId: string | null
  data: StoryChapterSource | null
  loading: boolean
  error: string | null
  onClose: () => void
}) {
  const scenes = data?.scenes ?? []
  const lineTotal = scenes.reduce(
    (sum, scene) => sum + (scene.lines?.length ?? 0),
    0,
  )
  const speakerEntries = Object.entries(data?.speakers ?? {})
  return (
    <Dialog open={chapterId !== ""} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <div className="border-b border-slate-200 px-5 py-4 dark:border-white/[0.08]">
          <DialogHeader className="space-y-1.5 text-left">
            <DialogTitle className="text-base">{data?.chapter_title?.trim() || chapterId}</DialogTitle>
            <DialogDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">{chapterId}</span>
              {data?.stage_name && (
                <span className="text-[11px] text-slate-400 dark:text-slate-500">舞台 · {data.stage_name}</span>
              )}
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                {scenes.length} 幕 · {lineTotal} 台词
              </span>
            </DialogDescription>
          </DialogHeader>
          {speakerEntries.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {speakerEntries.map(([speakerId, meta]) => (
                <span
                  key={speakerId}
                  title={meta?.title || speakerId}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] text-slate-600 dark:border-white/[0.08] dark:bg-white/[0.05] dark:text-slate-300"
                >
                  <span
                    className="h-2 w-2 rounded-full border border-slate-300 dark:border-slate-600"
                    style={{ backgroundColor: meta?.color?.trim() || "var(--story-speaker-dot)" }}
                  />
                  {meta?.name?.trim() || speakerId}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading && (
            <p className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">读取章节详情…</p>
          )}
          {!loading && error && (
            <div className="py-8 text-center">
              <p className="text-xs text-rose-500">{error}</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={onClose}>
                关闭
              </Button>
            </div>
          )}
          {!loading && !error && scenes.length === 0 && (
            <p className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">该章节暂无场景数据。</p>
          )}
          {!loading && !error && scenes.length > 0 && (
            <div className="space-y-4">
              {scenes.map((scene) => (
                <section
                  key={scene.id}
                  id={`story-detail-scene-${scene.id}`}
                  className={cn(
                    "rounded-xl border border-slate-200 bg-white px-3.5 py-3 dark:border-white/[0.08] dark:bg-slate-900",
                    scene.id === focusSceneId && "ring-2 ring-indigo-300 dark:ring-indigo-400/50",
                  )}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <h4 className="text-sm font-medium text-slate-800 dark:text-slate-200">{scene.title || scene.id}</h4>
                    <div className="flex flex-wrap items-center gap-x-2 text-[10px] text-slate-400 dark:text-slate-500">
                      <span className="font-mono">{scene.id}</span>
                      {scene.trigger && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-white/10">{scene.trigger}</span>
                      )}
                      {scene.location && <span>{scene.location}</span>}
                      {scene.bgm && <span>BGM · {scene.bgm}</span>}
                      <span>{scene.lines?.length ?? 0} 台词</span>
                    </div>
                  </div>
                  {scene.lines && scene.lines.length > 0 && (
                    <ul className="mt-2.5 space-y-1.5">
                      {scene.lines.map((line, index) => {
                        const isNarrator = line.speaker === "narrator"
                        const speaker = speakerOf(data?.speakers ?? {}, line.speaker)
                        return (
                          <li key={`${scene.id}-line-${index}`} className="flex items-start gap-2 text-xs leading-relaxed">
                            {isNarrator ? (
                              <span className="w-16 shrink-0" />
                            ) : (
                              <span
                                className="w-16 shrink-0 truncate text-right font-medium"
                                style={{ color: speaker.color ?? "var(--story-speaker-fg)" }}
                                title={speaker.title ?? line.speaker}
                              >
                                {speaker.label}
                              </span>
                            )}
                            <span
                              className={cn(
                                "min-w-0 flex-1",
                                isNarrator
                                  ? "italic text-slate-500 dark:text-slate-400"
                                  : "text-slate-700 dark:text-slate-300",
                              )}
                            >
                              {line.text}
                              {(line.emotion && line.emotion !== "neutral") || line.sfx ? (
                                <span className="ml-1.5 inline-flex translate-y-[-1px] gap-1 align-middle">
                                  {line.emotion && line.emotion !== "neutral" && (
                                    <span className="rounded bg-slate-100 px-1 py-px text-[9px] text-slate-400 dark:bg-white/10 dark:text-slate-500">
                                      {line.emotion}
                                    </span>
                                  )}
                                  {line.sfx && (
                                    <span className="rounded bg-emerald-50 px-1 py-px text-[9px] text-emerald-600 dark:bg-emerald-400/10 dark:text-emerald-300">
                                      {line.sfx}
                                    </span>
                                  )}
                                </span>
                              ) : null}
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                  {scene.choices && scene.choices.length > 0 && (
                    <div className="mt-2.5 border-t border-dashed border-slate-200 pt-2 dark:border-white/[0.08]">
                      <p className="mb-1.5 text-[10px] font-medium tracking-wide text-amber-600 dark:text-amber-400">选项</p>
                      <ul className="space-y-1">
                        {scene.choices.map((choice) => (
                          <li
                            key={choice.id}
                            className="flex items-baseline gap-1.5 text-xs text-slate-700 dark:text-slate-300"
                          >
                            <span className="text-amber-500">↳</span>
                            <span className="min-w-0 flex-1">{choice.label}</span>
                            {choice.next_scene && (
                              <span className="shrink-0 font-mono text-[10px] text-slate-400 dark:text-slate-500">
                                → {choice.next_scene}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
