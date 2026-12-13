// flowGraph.ts — story 源数据 → ReactFlow 节点 / 边的纯转换：幕节点数据（含 hover 铅笔
// 编辑入口）、派生连线（幕次顺序 / 选项 / 路线，只读不可删）与自定义连线（可删可改
// 标签）的样式构建。泳道归属与默认布局见 layout.ts，节点卡片渲染见 SceneNode.tsx。
import { MarkerType, type Edge, type Node } from "@xyflow/react"
import type { StoryChapter, StoryDerivedEdge, StoryEdgeDraft, StoryPosition } from "./api"
import { buildDefaultPositions, chapterLane, truncateLabel, type Lane } from "./layout"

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
