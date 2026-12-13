// SceneNode.tsx — 画布幕节点组件：泳道配色卡片（章节徽章 / 标题 / 触发器与台词选项
// 统计），四向连线锚点（上入下出 = 幕次顺序，左入右出 = 派生与自定义连线），hover
// 右上角铅笔触发 onEdit 编辑幕信息（nodrag 防拖拽）。节点数据见 flowGraph.ts。
import { Handle, Position, type NodeProps } from "@xyflow/react"
import { Pencil } from "lucide-react"
import { cn } from "@/lib/utils"
import type { SceneNodeType } from "./flowGraph"
import { LANE_STYLE } from "./layout"

export function SceneNode({ data, id, selected }: NodeProps<SceneNodeType>) {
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
