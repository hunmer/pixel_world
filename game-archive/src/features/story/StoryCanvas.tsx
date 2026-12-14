// StoryCanvas.tsx — ReactFlow 画布（ReactFlowProvider 内层，持有 fitView 等 API）：
// 渲染幕节点 / 派生与自定义连线 / 图例 / 小地图（泳道配色），对外经 onReady 暴露
// CanvasApi（focusChapter 聚焦章节、fit 适配全部）。节点与边数据由父层构建传入，
// 连接 / 删除 / 拖拽停止 / 双击等交互回调也由父层提供。
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react"
import {
  Background,
  ConnectionLineType,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  useNodesInitialized,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type EdgeMouseHandler,
  type NodeMouseHandler,
  type OnConnect,
  type OnEdgesDelete,
  type OnNodesDelete,
  type OnNodeDrag,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import { SceneNode } from "./SceneNode"
import { FlowGroupNode, FlowItemNode } from "./FlowNodes"
import { EDGE_COLOR, type StoryCanvasNode } from "./flowGraph"
import { FLOW_HEADER_HEIGHT, FLOW_NODE_HEIGHT, FLOW_NODE_WIDTH, FLOW_PADDING, LANE_STYLE } from "./layout"
import { FLOW_ITEM_TYPE, readFlowItem, type FlowDropItem } from "./flowDrag"
import type { StoryPosition } from "./api"

const NODE_TYPES = { scene: SceneNode, flowGroup: FlowGroupNode, flowItem: FlowItemNode }

export interface CanvasApi {
  focusChapter: (chapterId: string) => void
  focusMap: (mapId: string) => void
  fit: () => void
}

export function StoryCanvas({
  canvasNodes,
  flowEdges,
  overview,
  editable,
  focusFlowId,
  onDropItem,
  onNodesDelete,
  onConnect,
  onEdgesDelete,
  onNodeDragStop,
  onEdgeClick,
  onNodeDoubleClick,
  onReady,
}: {
  canvasNodes: StoryCanvasNode[]
  flowEdges: Edge[]
  overview: boolean
  editable: boolean
  focusFlowId: string | null
  onDropItem: (flowId: string, item: FlowDropItem, position: StoryPosition) => void
  onNodesDelete: OnNodesDelete<StoryCanvasNode>
  onConnect: OnConnect
  onEdgesDelete: OnEdgesDelete<Edge>
  onNodeDragStop: OnNodeDrag<StoryCanvasNode>
  onEdgeClick: EdgeMouseHandler<Edge>
  onNodeDoubleClick: NodeMouseHandler<StoryCanvasNode>
  onReady: (api: CanvasApi) => void
}) {
  const [nodes, setNodes, onNodesChange] = useNodesState<StoryCanvasNode>(canvasNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(flowEdges)
  const [dropGroupId, setDropGroupId] = useState<string | null>(null)
  const { fitView, screenToFlowPosition } = useReactFlow<StoryCanvasNode>()
  const nodesInitialized = useNodesInitialized()
  const focusedFlow = useRef<string | null>(null)
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes

  useEffect(() => { setNodes(canvasNodes) }, [canvasNodes, setNodes])
  useEffect(() => { setEdges(flowEdges) }, [flowEdges, setEdges])

  const focusNodes = useCallback(
    (matches: (node: StoryCanvasNode) => boolean) => {
      const ids = nodesRef.current
        .filter(matches)
        .map((node) => ({ id: node.id }))
      if (!ids.length) return
      void fitView({ nodes: ids, duration: 600, padding: 0.25, maxZoom: 0.9 })
    },
    [fitView],
  )

  useEffect(() => {
    if (!focusFlowId || !nodesInitialized || focusedFlow.current === focusFlowId) return
    if (!nodes.some((node) => node.type === "flowGroup" && node.data.flowId === focusFlowId)) return
    focusedFlow.current = focusFlowId
    focusNodes((node) => node.type === "flowGroup" && node.data.flowId === focusFlowId)
  }, [focusFlowId, focusNodes, nodes, nodesInitialized])

  useEffect(() => {
    onReady({
      focusChapter: (chapterId) => {
        const groupIds = new Set(nodesRef.current.flatMap((node) => (
          node.type === "flowItem" && node.data.kind === "chapter" && node.data.refId === chapterId && node.parentId
            ? [node.parentId]
            : []
        )))
        focusNodes((node) => groupIds.size > 0
          ? groupIds.has(node.id)
          : node.type !== "flowGroup" && node.data.chapterId === chapterId)
      },
      focusMap: (mapId) => focusNodes((node) => node.type === "flowItem" && node.data.kind === "map" && node.data.refId === mapId),
      fit: () => void fitView({ duration: 500, padding: 0.12 }),
    })
  }, [focusNodes, fitView, onReady])

  function getDropTarget(event: DragEvent) {
    if (!editable || !event.dataTransfer.types.includes(FLOW_ITEM_TYPE)) return null
    const pointer = screenToFlowPosition({ x: event.clientX, y: event.clientY })
    for (const node of nodes) {
      if (node.type !== "flowGroup") continue
      const x = pointer.x - node.position.x
      const y = pointer.y - node.position.y
      const width = Number(node.style?.width)
      const height = Number(node.style?.height)
      if (x >= 0 && y >= 0 && x <= width && y <= height) {
        return {
          flowId: node.data.flowId,
          position: {
            x: Math.min(width - FLOW_PADDING - FLOW_NODE_WIDTH, Math.max(FLOW_PADDING, x - FLOW_NODE_WIDTH / 2)),
            y: Math.min(height - FLOW_PADDING - FLOW_NODE_HEIGHT, Math.max(FLOW_HEADER_HEIGHT, y - FLOW_NODE_HEIGHT / 2)),
          },
        }
      }
    }
    return null
  }

  return (
    <ReactFlow
      nodes={dropGroupId ? nodes.map((node) => node.type === "flowGroup" && node.data.flowId === dropGroupId
        ? { ...node, className: "rounded-2xl ring-4 ring-indigo-400" }
        : node) : nodes}
      nodeTypes={NODE_TYPES}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      isValidConnection={({ source, target }) => {
        if (!editable || source === target) return false
        const from = nodes.find((node) => node.id === source)
        const to = nodes.find((node) => node.id === target)
        return !!from && !!to && from.type !== "flowGroup" && to.type !== "flowGroup" && from.parentId === to.parentId
      }}
      onNodesDelete={onNodesDelete}
      onEdgesDelete={onEdgesDelete}
      onNodeDragStop={onNodeDragStop}
      onEdgeClick={onEdgeClick}
      onNodeDoubleClick={onNodeDoubleClick}
      connectionLineType={ConnectionLineType.SmoothStep}
      deleteKeyCode={editable ? ["Backspace", "Delete"] : null}
      nodesDraggable={editable}
      nodesConnectable={editable}
      onDragOver={(event) => {
        const target = getDropTarget(event)
        setDropGroupId(target?.flowId ?? null)
        if (!target) return
        event.preventDefault()
        event.dataTransfer.dropEffect = "copy"
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropGroupId(null)
      }}
      onDrop={(event) => {
        setDropGroupId(null)
        const target = getDropTarget(event)
        if (!target) return
        event.preventDefault()
        const item = readFlowItem(event.dataTransfer)
        if (item) onDropItem(target.flowId, item, target.position)
      }}
      minZoom={0.05}
      maxZoom={2}
      fitView
      fitViewOptions={{ padding: 0.12, maxZoom: 0.7 }}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={26} size={1} />
      <Controls showInteractive={false} />
      <MiniMap<StoryCanvasNode>
        pannable
        zoomable
        nodeColor={(node) => node.type === "scene" ? LANE_STYLE[node.data.lane].minimap : node.type === "flowGroup" ? "#cbd5e1" : "#818cf8"}
      />
      {overview && <Panel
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
      </Panel>}
    </ReactFlow>
  )
}
