// StoryCanvas.tsx — ReactFlow 画布（ReactFlowProvider 内层，持有 fitView 等 API）：
// 渲染幕节点 / 派生与自定义连线 / 图例 / 小地图（泳道配色），对外经 onReady 暴露
// CanvasApi（focusChapter 聚焦章节、fit 适配全部）。节点与边数据由父层构建传入，
// 连接 / 删除 / 拖拽停止 / 双击等交互回调也由父层提供。
import { useCallback, useEffect, useMemo, useRef } from "react"
import {
  Background,
  ConnectionLineType,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type EdgeMouseHandler,
  type NodeMouseHandler,
  type OnConnect,
  type OnEdgesDelete,
  type OnNodeDrag,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import { SceneNode } from "./SceneNode"
import { EDGE_COLOR, type SceneNodeData, type SceneNodeType } from "./flowGraph"
import { LANE_STYLE } from "./layout"

export interface CanvasApi {
  focusChapter: (chapterId: string) => void
  fit: () => void
}

export function StoryCanvas({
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
