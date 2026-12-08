// SettingsWorkspace.tsx — 设置页（= 原「协作设置」+「版本历史」合并页）。
// 独立于总览仪表盘渲染，不复用总览布局；无档案时展示引导新建的空态。
// 展示模式偏好（APP 圆角卡片 / 网站全屏）在本页切换，StudioShell 消费生效。
import { Monitor, Plus, Settings, Smartphone, type LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { StudioNav, StudioShell, type NavKey, type StudioBreadcrumb } from "@/features/home/StudioShell"
import { Collaborators } from "@/features/releases/Collaborators"
import { ReleaseHistory } from "@/features/releases/ReleaseHistory"
import { useDisplayMode, type DisplayMode } from "@/lib/displayMode"
import { cn } from "@/lib/utils"
import type { Project } from "./types"

const DISPLAY_MODE_OPTIONS: { value: DisplayMode; label: string; description: string; icon: LucideIcon }[] = [
  { value: "app", label: "APP 模式", description: "圆角边框卡片居中展示，带投影描边", icon: Smartphone },
  { value: "web", label: "网站模式", description: "界面填满整个视口，无卡片边框", icon: Monitor },
]

interface SettingsWorkspaceProps {
  selected: Project | undefined
  /** 各工作区 / 设置页共用的顶栏（档案切换 + 新建）。 */
  header: ReactNode
  /** 顶栏面包屑（总览 → 设置）。 */
  breadcrumbs: StudioBreadcrumb[]
  /** 左侧导航统一入口。 */
  onNavigate: (key: NavKey) => void
  /** 协作成员变更后重载档案（刷新 ownerId / collaborators）。 */
  onRefresh: () => void
  /** 版本历史里打开地图草稿：目标档案 + 地图。 */
  onOpenMapDraft: (projectId: string, mapId: string) => void
  /** 无档案空态里的「新建档案」。 */
  onCreate: () => void
}

export function SettingsWorkspace({ selected, header, breadcrumbs, onNavigate, onRefresh, onOpenMapDraft, onCreate }: SettingsWorkspaceProps) {
  const { displayMode, setDisplayMode } = useDisplayMode()
  return (
    <StudioShell
      variant="workspace"
      nav={<StudioNav active="settings" onSelect={onNavigate} />}
      header={header}
      breadcrumbs={breadcrumbs}
    >
      {selected ? (
        <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
          <header className="shrink-0 px-5 pb-4 pt-6 sm:px-8 lg:pt-7">
            <h1 className="text-xl font-bold tracking-tight text-ink">设置</h1>
            <p className="text-[12.5px] text-slate-400">管理「{selected.name}」的协作成员与版本历史。</p>
          </header>
          <div className="scroll-area min-h-0 flex-1 px-5 pb-10 sm:px-8">
            <div className="flex flex-col gap-7">
          <section
            aria-labelledby="display-mode-heading"
            className="rounded-[26px] border border-slate-100/80 bg-card p-5 shadow-card sm:p-6"
          >
            <h2 id="display-mode-heading" className="text-[15px] font-bold text-ink">展示模式</h2>
            <p className="mt-1 text-[12.5px] text-slate-400">选择工作室界面的整体呈现方式，切换立即生效并自动保存。</p>
            <div className="mt-4 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="展示模式">
              {DISPLAY_MODE_OPTIONS.map(({ value, label, description, icon: Icon }) => {
                const current = displayMode === value
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={current}
                    onClick={() => setDisplayMode(value)}
                    className={cn(
                      "pressable flex items-start gap-3 rounded-2xl border p-4 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      current
                        ? "border-navy/60 bg-navy/[0.04]"
                        : "border-slate-200 hover:border-slate-300 dark:border-white/[0.08] dark:hover:border-white/[0.16]",
                    )}
                  >
                    <span
                      className={cn(
                        "grid size-9 shrink-0 place-items-center rounded-xl transition-colors",
                        current ? "bg-navy text-white" : "bg-slate-100 text-slate-400 dark:bg-white/[0.06] dark:text-slate-500",
                      )}
                    >
                      <Icon aria-hidden className="size-[18px]" />
                    </span>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-[13.5px] font-bold text-ink">{label}</span>
                      <span className="text-[12px] leading-relaxed text-slate-400">{description}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </section>
          <Collaborators
            projectId={selected.id}
            ownerId={selected.ownerId}
            collaborators={selected.collaborators}
            onCollaboratorsChanged={onRefresh}
            className="rounded-[26px] border-slate-100/80 shadow-card"
          />
          <ReleaseHistory
            key={selected.id}
            projectId={selected.id}
            onOpenMapDraft={(mapId) => onOpenMapDraft(selected.id, mapId)}
            className="rounded-[26px] border-slate-100/80 shadow-card"
          />
            </div>
          </div>
        </div>
      ) : (
        <div className="mx-auto w-full max-w-3xl px-5 py-6 sm:px-8">
          <section className="flex flex-col items-center gap-3 rounded-[26px] border border-dashed border-slate-200 bg-white/70 px-4 py-12 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-slate-50 text-slate-300">
              <Settings aria-hidden className="size-6" />
            </span>
            <h2 className="text-[15px] font-bold text-ink">设置</h2>
            <p className="max-w-sm text-[12.5px] leading-relaxed text-slate-400">
              创建档案后即可在此管理协作成员与版本历史。
            </p>
            <Button type="button" onClick={onCreate} className="rounded-xl">
              <Plus aria-hidden />
              新建档案
            </Button>
          </section>
        </div>
      )}
    </StudioShell>
  )
}
