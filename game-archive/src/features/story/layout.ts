// layout.ts — 故事画布布局常量与泳道工具（纯函数）：章节按 id 后缀分主线 / A / B 三泳道，
// 默认排布按泳道分列、章内幕次自上而下；truncateLabel 截断连线标签。泳道配色
// （边框 / 徽章 / 小地图）供节点卡片、侧栏与小地图共用。
import type { StoryChapter, StoryPosition } from "./api"

export const COLUMN_WIDTH = 380
export const ROW_HEIGHT = 132
export const LANE_OFFSET = 1500
export const LABEL_LIMIT = 16
export const FLOW_NODE_WIDTH = 224
export const FLOW_NODE_HEIGHT = 72
export const FLOW_PADDING = 32
export const FLOW_HEADER_HEIGHT = 104
export const FLOW_GROUP_GAP = 72

export type Lane = "main" | "a" | "b"

/** 章节泳道归属：id 以 a / b 结尾的是 A / B 路线章节，其余归主线。 */
export function chapterLane(chapterId: string): Lane {
  if (chapterId.endsWith("a")) return "a"
  if (chapterId.endsWith("b")) return "b"
  return "main"
}

export const LANE_STYLE: Record<Lane, { border: string; badge: string; minimap: string }> = {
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
export function buildDefaultPositions(chapters: StoryChapter[]): Record<string, StoryPosition> {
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

export function truncateLabel(label: string): string {
  return label.length > LABEL_LIMIT ? `${label.slice(0, LABEL_LIMIT)}…` : label
}
