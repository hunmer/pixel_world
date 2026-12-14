// flowGraph.ts — story 源数据 → ReactFlow 节点 / 边的纯转换：幕节点数据（含 hover 铅笔
// 编辑入口）、派生连线（幕次顺序 / 选项 / 路线，只读不可删）与自定义连线（可删可改
// 标签）的样式构建。泳道归属与默认布局见 layout.ts，节点卡片渲染见 SceneNode.tsx。
import { MarkerType, type Edge, type Node } from "@xyflow/react"
import type { ResourceFileNode } from "../assets/resourceApi.mjs"
import type { MapMeta } from "../maps/types"
import type { StoryChapter, StoryDerivedEdge, StoryEdgeDraft, StoryFlow, StoryFlowNode, StoryPosition } from "./api"
import {
  buildDefaultPositions,
  chapterLane,
  FLOW_GROUP_GAP,
  FLOW_HEADER_HEIGHT,
  FLOW_NODE_HEIGHT,
  FLOW_NODE_WIDTH,
  FLOW_PADDING,
  truncateLabel,
  type Lane,
} from "./layout"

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

export type SceneNodeType = Node<SceneNodeData, "scene">

interface FlowBranchOption {
  id: string
  label: string
}

export interface FlowGroupData extends Record<string, unknown> {
  flowId: string
  name: string
  empty: boolean
  hasIncoming: boolean
  hasOutgoing: boolean
  branches: FlowBranchOption[]
  selectedBranch: string
  playDisabledReason: string | null
  launching: boolean
  onPlay: (flowId: string, nodeId?: string) => void
  onSelectBranch: (flowId: string, edgeId: string) => void
  onDelete: (flowId: string) => void
}

export interface FlowItemData extends Record<string, unknown> {
  flowId: string
  nodeId: string
  kind: StoryFlowNode["kind"]
  refId: string
  chapterId?: string
  title: string
  thumbnail?: string | null
  missing: boolean
  dimmed: boolean
  play?: { disabledReason: string | null; launching: boolean; onPlay: FlowGroupData["onPlay"] }
}

export type FlowGroupNodeType = Node<FlowGroupData, "flowGroup"> & { type: "flowGroup" }
export type FlowItemNodeType = Node<FlowItemData, "flowItem"> & { type: "flowItem" }
export type StoryCanvasNode = (SceneNodeType & { type: "scene" }) | FlowGroupNodeType | FlowItemNodeType

export const EDGE_COLOR: Record<string, string> = {
  sequence: "#94a3b8",
  choice: "#f59e0b",
  route: "#8b5cf6",
  manual: "#10b981",
}

function arrow(color: string) {
  return { type: MarkerType.ArrowClosed, color, width: 16, height: 16 }
}

/** 派生连线：数据说话（幕次顺序 / 选项 next_scene / 路线 next_chapter），只读不可删。 */
export function toFlowEdge(edge: StoryDerivedEdge): Edge {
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
export function toManualFlowEdge(draft: StoryEdgeDraft): Edge {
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

/** 幕节点构建：已保存位置优先，缺省用泳道默认布局；onEdit 挂进节点数据供铅笔入口调用。 */
export function buildSceneNodes(
  chapters: StoryChapter[],
  positions: Record<string, StoryPosition>,
  onEdit?: (sceneId: string) => void,
): (SceneNodeType & { type: "scene" })[] {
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

/** 组和节点 ID 分开编码；不同流程可以合法使用相同的节点或连线 ID。 */
function canvasId(kind: "group" | "item" | "edge", flowId: string, itemId?: string) {
  return encodeURIComponent(JSON.stringify([kind, flowId, itemId]))
}

function getBranchRoute(flow: StoryFlow, branch?: StoryEdgeDraft) {
  if (!branch) return null
  const routeNodes = new Set([branch.from])
  const routeEdges = new Set([branch.id])
  const pending = [branch.to]
  while (pending.length > 0) {
    const nodeId = pending.pop()!
    if (routeNodes.has(nodeId)) continue
    routeNodes.add(nodeId)
    for (const edge of flow.edges) {
      if (edge.from === nodeId) {
        routeEdges.add(edge.id)
        pending.push(edge.to)
      }
    }
  }
  return { routeNodes, routeEdges }
}

export function buildFlowGroups(
  flows: StoryFlow[],
  chapters: StoryChapter[],
  maps: MapMeta[],
  videos: ResourceFileNode[] | null,
  selectedBranches: Record<string, string>,
  onSelectBranch: FlowGroupData["onSelectBranch"],
  onDelete: FlowGroupData["onDelete"],
  play: {
    disabledReason: string | null
    launching: { flowId: string; nodeId?: string } | null
    onPlay: FlowGroupData["onPlay"]
  },
): { nodes: StoryCanvasNode[]; edges: Edge[] } {
  const chaptersById = new Map(chapters.map((chapter) => [chapter.id, chapter]))
  // 重复的幕 ID 采用与服务端相同的首个来源。
  const scenesById = new Map(chapters.slice().reverse().flatMap((chapter) => (
    chapter.scenes.slice().reverse().map((scene) => [scene.id, { chapter, scene }] as const)
  )))
  const mapsById = new Map(maps.map((map) => [map.id, map]))
  const videosByPath = new Map(videos?.map((video) => [video.path, video]))
  const flowsById = new Map(flows.map((flow) => [flow.id, flow]))
  const incoming = new Set(flows.flatMap((flow) => (flow.transitions ?? []).map((edge) => edge.to)))
  const result: { nodes: StoryCanvasNode[]; edges: Edge[] } = { nodes: [], edges: [] }
  let x = 0
  let y = 0
  let rowHeight = 0

  for (const [index, flow] of flows.entries()) {
    const groupId = canvasId("group", flow.id)
    const outgoingCount = new Map<string, number>()
    for (const edge of flow.edges) outgoingCount.set(edge.from, (outgoingCount.get(edge.from) ?? 0) + 1)
    const branchEdges = flow.edges.filter((edge) => (outgoingCount.get(edge.from) ?? 0) > 1)
    const branch = branchEdges.find((edge) => edge.id === selectedBranches[flow.id])
    const transitions = flow.transitions ?? []
    const transitionBranch = transitions.length > 1
      ? transitions.find((edge) => canvasId("edge", flow.id, edge.id) === selectedBranches[flow.id])
      : undefined
    const route = getBranchRoute(flow, branch)
    let width = 480
    let height = 280
    const items = flow.nodes.map((node): FlowItemNodeType => {
      const position = {
        x: Math.max(FLOW_PADDING, node.position.x),
        y: Math.max(FLOW_HEADER_HEIGHT, node.position.y),
      }
      width = Math.max(width, position.x + FLOW_NODE_WIDTH + FLOW_PADDING)
      height = Math.max(height, position.y + FLOW_NODE_HEIGHT + FLOW_PADDING)
      const chapter = node.kind === "chapter" ? chaptersById.get(node.refId) : undefined
      const scene = node.kind === "scene" ? scenesById.get(node.refId) : undefined
      const map = node.kind === "map" ? mapsById.get(node.refId) : undefined
      const video = node.kind === "video" ? videosByPath.get(node.refId) : undefined
      const missing = node.kind === "video" ? videos !== null && !video : !chapter && !scene && !map
      const unverifiedVideo = node.kind === "video" && videos === null
      return {
        id: canvasId("item", flow.id, node.id),
        type: "flowItem",
        parentId: groupId,
        extent: "parent",
        position,
        data: {
          flowId: flow.id,
          nodeId: node.id,
          kind: node.kind,
          refId: node.refId,
          chapterId: chapter?.id ?? scene?.chapter.id,
          title: chapter?.title ?? scene?.scene.title ?? map?.name
            ?? (node.kind === "video" ? video?.description?.trim() || video?.name || node.refId.split("/").at(-1) || node.refId : node.refId),
          thumbnail: map?.thumbnail,
          missing,
          dimmed: !!route && !route.routeNodes.has(node.id),
          play: node.kind === "video" || node.kind === "scene" ? {
            disabledReason: play.disabledReason ?? (missing ? "此节点的来源不可用。"
              : unverifiedVideo ? "请先读取视频资源。" : null),
            launching: play.launching?.flowId === flow.id && play.launching.nodeId === node.id,
            onPlay: play.onPlay,
          } : undefined,
        },
      }
    })
    const itemById = new Map(items.map((item) => [item.data.nodeId, item]))
    result.nodes.push({
      id: groupId,
      type: "flowGroup",
      position: { x, y },
      style: { width, height, pointerEvents: "auto" },
      draggable: false,
      selectable: false,
      focusable: false,
      deletable: false,
      connectable: false,
      data: {
        flowId: flow.id,
        name: flow.name,
        empty: items.length === 0,
        hasIncoming: incoming.has(flow.id),
        hasOutgoing: transitions.length > 0,
        branches: [
          ...branchEdges.map((edge) => ({
            id: edge.id,
            label: `${itemById.get(edge.from)?.data.title ?? edge.from} → ${edge.label || itemById.get(edge.to)?.data.title || edge.to}`,
          })),
          ...(transitions.length > 1 ? transitions.map((edge) => ({
            id: canvasId("edge", flow.id, edge.id),
            label: edge.label || flowsById.get(edge.to)?.name || edge.to,
          })) : []),
        ],
        selectedBranch: branch?.id ?? (transitionBranch ? canvasId("edge", flow.id, transitionBranch.id) : ""),
        playDisabledReason: play.disabledReason ?? (items.some(({ data }) => data.play?.disabledReason === null)
          ? null : videos === null && items.some(({ data }) => data.kind === "video")
            ? "请先读取视频资源。" : "此流程没有可试玩的视频或对话。"),
        launching: play.launching?.flowId === flow.id && play.launching.nodeId === undefined,
        onPlay: play.onPlay,
        onSelectBranch,
        onDelete,
      },
    }, ...items)
    for (const edge of transitions) {
      if (!flowsById.has(edge.to)) continue
      const color = EDGE_COLOR.route
      result.edges.push({
        ...toManualFlowEdge({ ...edge, id: `transition:${canvasId("edge", flow.id, edge.id)}`, from: groupId, to: canvasId("group", edge.to) }),
        deletable: false,
        selectable: false,
        animated: edge === transitionBranch,
        markerEnd: arrow(color),
        style: { stroke: color, strokeWidth: 2.5, opacity: transitionBranch && edge !== transitionBranch ? 0.25 : 1 },
      })
    }
    for (const edge of flow.edges) {
      const dimmed = !!route && !route.routeEdges.has(edge.id)
      const viewEdge = toManualFlowEdge({
        ...edge,
        id: canvasId("edge", flow.id, edge.id),
        from: canvasId("item", flow.id, edge.from),
        to: canvasId("item", flow.id, edge.to),
      })
      result.edges.push({
        ...viewEdge,
        zIndex: 2,
        animated: edge.id === branch?.id,
        style: { ...viewEdge.style, opacity: dimmed ? 0.25 : 1 },
        data: { ...viewEdge.data, flowId: flow.id, edgeId: edge.id },
      })
    }

    rowHeight = Math.max(rowHeight, height)
    if (index % 2 === 0) {
      x = width + FLOW_GROUP_GAP
    } else {
      x = 0
      y += rowHeight + FLOW_GROUP_GAP
      rowHeight = 0
    }
  }
  return result
}
