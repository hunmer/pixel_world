import { Handle, Position, type NodeProps } from "@xyflow/react"
import { BookOpen, GitBranch, Map, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { FlowGroupNodeType, FlowItemNodeType } from "./flowGraph"
import { FLOW_NODE_HEIGHT, FLOW_NODE_WIDTH } from "./layout"

export function FlowGroupNode({ data }: NodeProps<FlowGroupNodeType>) {
  return (
    <section className="h-full w-full rounded-2xl border-2 border-slate-300 bg-slate-100/80 dark:border-slate-600 dark:bg-slate-800/60">
      <header className="flex items-center gap-3 border-b border-slate-200 px-4 py-2 dark:border-slate-600">
        <GitBranch className="h-4 w-4 shrink-0 text-violet-500" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold" title={data.name}>{data.name}</h2>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="nodrag nopan h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
          aria-label={`删除流程 ${data.name}`}
          title="删除流程"
          onClick={() => data.onDelete(data.flowId)}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </header>
      {data.branches.length > 0 && (
        <label className="nodrag nopan flex items-center gap-2 px-4 py-2 text-xs text-muted-foreground">
          分支
          <select
            className="min-w-0 max-w-full rounded-md border border-input bg-background px-2 py-1 text-foreground"
            value={data.selectedBranch}
            onChange={(event) => data.onSelectBranch(data.flowId, event.target.value)}
          >
            <option value="">全部分支</option>
            {data.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.label}</option>)}
          </select>
        </label>
      )}
      {data.empty && (
        <div className="pointer-events-none absolute inset-x-8 bottom-8 top-24 flex items-center justify-center rounded-xl border-2 border-dashed border-slate-300 text-xs text-muted-foreground dark:border-slate-600">
          将侧栏里的章节或地图拖到这里
        </div>
      )}
    </section>
  )
}

const KIND_LABEL = { chapter: "章节", scene: "幕", map: "地图" }

export function FlowItemNode({ data, selected }: NodeProps<FlowItemNodeType>) {
  const Icon = data.kind === "map" ? Map : BookOpen
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-xl border-2 border-slate-300 bg-white p-3 shadow-sm dark:border-slate-500/60 dark:bg-slate-900",
        selected && "ring-2 ring-indigo-400/60",
        data.dimmed && !selected && "opacity-40",
      )}
      style={{ width: FLOW_NODE_WIDTH, height: FLOW_NODE_HEIGHT }}
    >
      <Handle type="target" id="left" position={Position.Left} className="!h-2.5 !w-2.5 !bg-amber-400" />
      {data.thumbnail ? (
        <img src={data.thumbnail} alt="" draggable={false} className="h-10 w-10 shrink-0 rounded object-contain" />
      ) : <Icon className="h-4 w-4 shrink-0 text-violet-500" />}
      <div className="min-w-0">
        <p className="text-[10px] text-muted-foreground">{KIND_LABEL[data.kind]}{data.missing ? " · 来源不可用" : ""}</p>
        <p className="truncate text-xs font-medium" title={data.title}>{data.title}</p>
      </div>
      <Handle type="source" id="right" position={Position.Right} className="!h-2.5 !w-2.5 !bg-emerald-500" />
    </div>
  )
}
