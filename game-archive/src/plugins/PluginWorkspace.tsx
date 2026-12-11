// PluginWorkspace.tsx — 插件视图容器：内置插件进程内装配（srpg-map = 战旗地图编辑器），
// 外部插件 sandbox iframe。view=maps 与 view=plugin 共用本容器：URL 深链 / 历史 /
// 退出守卫流程全部沿用既有行为。外部 iframe 只追加 projectId / pluginId 查询参数，
// 绝不携带访问 token（token 只出现在同站 /api/v1 请求头里，不进 iframe URL）；
// sandbox 与服务端 CSP 一致（allow-scripts allow-downloads，无 allow-same-origin）。
import { Puzzle } from "lucide-react"
import type { Project } from "@/features/projects/types"
import { usePluginRegistry } from "./registry"

interface PluginWorkspaceProps {
  /** 当前档案（App 解析的 selected）。 */
  project: Project
  /** 目标插件 id（view=maps 时为内置 srpg-map；view=plugin 时来自 URL plugin 参数）。 */
  pluginId: string | null
  /** 打开地图的初始 id（URL 深链 / 版本历史草稿；仅内置地图插件消费）。 */
  mapId: string | null
  /** 「返回总览」：已确认通道，直达总览不过守卫。 */
  onExit: () => void
  /** 退出守卫确认后的放行通道（回列表 / 切视图 / 切档案）。 */
  onExitTo?: (target: string) => void
  /** 注册 / 注销退出守卫（脏地图确认）。 */
  registerExitGuard?: (guard: ((next: string) => void) | null) => void
  /** 编辑态地图名上报（App 层面包屑末项；仅内置插件消费，外部 iframe 无此通道）。 */
  onMapTitle?: (title: string | null) => void
}

export function PluginWorkspace({ project, pluginId, mapId, onExit, onExitTo, registerExitGuard, onMapTitle }: PluginWorkspaceProps) {
  const { status, error, reload, resolve, iframeSrc } = usePluginRegistry()
  const descriptor = pluginId !== null ? resolve(pluginId) : null

  // 内置插件：进程内装配（srpg-map → MapWorkspace 窄接口适配，行为与直接渲染一致）。
  if (descriptor !== null && descriptor.kind === "builtin" && descriptor.Component) {
    const PluginView = descriptor.Component
    return (
      <PluginView project={project} mapId={mapId} onExit={onExit} onExitTo={onExitTo} registerExitGuard={registerExitGuard} onMapTitle={onMapTitle} />
    )
  }

  // 外部插件：同站契约 iframe；入口校验失败 → 不可用态（不渲染 iframe）。
  if (descriptor !== null && descriptor.kind === "external") {
    const src = iframeSrc(descriptor.id, project.id)
    if (src !== null) {
      return (
        <div className="flex min-h-0 flex-1 flex-col">
          <iframe
            key={descriptor.id}
            src={src}
            title={descriptor.label}
            sandbox="allow-scripts allow-downloads"
            referrerPolicy="no-referrer"
            className="min-h-0 w-full flex-1 border-0 bg-white dark:bg-slate-950"
          />
        </div>
      )
    }
    return (
      <PluginNoticeCard
        title="插件入口不可用"
        description={`插件「${descriptor.label}」的入口不符合同站插件契约，已阻止加载。`}
        onExit={onExit}
      />
    )
  }

  // 未知插件 id：清单仍在拉取时给加载态；完成后给不可用态（拉取失败附带重试）。
  if (status === "loading") {
    return <PluginNoticeCard title="正在加载插件…" description="外部编辑器插件清单拉取中。" onExit={onExit} />
  }
  return (
    <PluginNoticeCard
      title="插件不可用"
      description={
        pluginId === null
          ? "未指定要打开的插件。"
          : status === "error"
            ? `${error ?? "插件清单加载失败。"}插件「${pluginId}」可能已下线。`
            : `插件「${pluginId}」不在注册表中，可能已下线。`
      }
      onExit={onExit}
      onRetry={status === "error" ? reload : undefined}
    />
  )
}

/** 插件加载 / 不可用态提示卡（与总览卡片同风格）。 */
function PluginNoticeCard({
  title,
  description,
  onExit,
  onRetry,
}: {
  title: string
  description: string
  /** 返回总览（已确认通道）。 */
  onExit: () => void
  /** 清单拉取失败时的重试（仅 error 态提供）。 */
  onRetry?: () => void
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="animate-fade-in flex w-full max-w-sm flex-col items-center gap-4 rounded-[26px] border border-slate-100/70 bg-white p-8 text-center shadow-card dark:border-white/10 dark:bg-slate-900">
        <span className="grid size-12 place-items-center rounded-2xl bg-slate-50 text-slate-400 dark:bg-slate-800">
          <Puzzle aria-hidden className="size-5" strokeWidth={1.8} />
        </span>
        <div className="space-y-1.5">
          <h2 className="text-[15px] font-bold text-ink">{title}</h2>
          <p className="text-xs leading-relaxed text-slate-400">{description}</p>
        </div>
        <div className="flex items-center gap-2">
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="pressable shrink-0 rounded-xl border border-slate-300 px-3.5 py-1.5 text-[11.5px] font-semibold text-navy outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 hover:bg-navy hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              重试
            </button>
          ) : null}
          <button
            type="button"
            onClick={onExit}
            className="pressable shrink-0 rounded-xl border border-slate-300 bg-navy px-3.5 py-1.5 text-[11.5px] font-semibold text-white outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 hover:opacity-90"
          >
            返回总览
          </button>
        </div>
      </div>
    </div>
  )
}
