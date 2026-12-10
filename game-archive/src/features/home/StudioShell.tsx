// StudioShell.tsx — 工作室外壳与总览公共件。
// 布局与视觉对齐 M-Play 仪表盘模板：渐变画布上的白色圆角外壳（左导航 / 主栏 / 右侧栏）。
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import {
  Check,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Home,
  Images,
  Map as MapIcon,
  Moon,
  Paintbrush,
  Plus,
  Puzzle,
 Search,
  Settings,
  Sun,
  Swords,
  X,
  type LucideIcon,
} from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { useAssetImage } from "@/features/assets/useAssetImage"
import type { Project } from "@/features/projects/types"
import { useDisplayMode } from "@/lib/displayMode"
import { useTheme } from "@/lib/theme"
import { cn } from "@/lib/utils"
import { MAPS_VIEW_PLUGIN_LABEL } from "@/plugins/viewRegistry"
import { PluginManagerDialog } from "@/plugins/PluginManagerDialog"
import { usePluginRegistry } from "@/plugins/registry"
import type { PluginNavItem } from "@/plugins/types"

export type NavKey = "home" | "maps" | "assets" | "asset-editor" | "campaigns" | "story" | "settings"

/** 导航激活键：NavKey + 插件视图。插件项的激活态走注册表 activePluginId（openPlugin 通道），
 * 不经 onSelect，所以 onSelect 仍只收 NavKey。 */
export type NavActiveKey = NavKey | "plugin"

/* ------------------------------------------------------------------ */
/* 外壳                                                                */
/* ------------------------------------------------------------------ */

type ShellVariant = "dashboard" | "workspace"

/** 工作区顶栏面包屑项：onClick 缺省（或为列表末项）时渲染为当前位置，其余可点跳转。 */
export interface StudioBreadcrumb {
  label: string
  onClick?: () => void
}

interface StudioShellProps {
  /** dashboard = 总览（带右侧栏）；workspace = 工作区。两种变体共用同一个外框：高度锁定为视口、宽度上限一致，切换时不跳变。 */
  variant?: ShellVariant
  /** 工作区顶栏面包屑（总览 → … → 当前位置），workspace 变体渲染在 header 左侧；dashboard 忽略。 */
  breadcrumbs?: StudioBreadcrumb[]
  nav: ReactNode
  headerLeading?: ReactNode
  header: ReactNode
  aside?: ReactNode
  children: ReactNode
}

/** 外框宽度上限：总览与各工作区共用，保证切换入口时外框不跳变。 */
const SHELL_MAX_WIDTH = "max-w-[1680px]"

export function StudioShell({ variant = "dashboard", breadcrumbs, nav, headerLeading, header, aside, children }: StudioShellProps) {
  const dashboard = variant === "dashboard"
  // 展示模式：web = 网站模式（填满视口，无卡片边框）；默认 app = 圆角卡片居中（当前样式）。
  const web = useDisplayMode().displayMode === "web"
  const headerActions = (
    <div className="ml-auto flex min-w-0 items-center justify-end gap-2">
      {header}
      <PluginManagerDialog />
    </div>
  )
  return (
    // 外框宽高固定：高度锁定为视口；APP 模式留边距且宽度统一上限，
    // 页面自身不滚动，滚动条只出现在内部滚动区。网站模式铺满整个视口。
    <div className={cn("flex h-dvh items-center justify-center overflow-hidden", web ? "" : "p-2 sm:p-4")}>
      <div className={cn("relative mx-auto h-full w-full", web ? "" : SHELL_MAX_WIDTH)}>
        <div
          className={cn(
            "flex h-full min-h-0 flex-col overflow-hidden bg-card lg:flex-row",
            web ? "" : "rounded-[28px] shadow-shell ring-1 ring-slate-900/[0.03] sm:rounded-[34px] dark:ring-white/[0.07]",
          )}
        >
          {nav}
          {dashboard ? (
            // 窄屏：主体与右侧栏同处一个滚动区；lg 起两栏各自滚动，顶栏吸附在主体滚动区顶部，
            // 此时本层不再滚动，关掉它的滚动条预留位，宽度全部让给两栏。
            <div className="flex min-h-0 flex-1 flex-col scroll-area lg:flex-row lg:overflow-hidden lg:scrollbar-gutter-auto">
              <main className="flex min-w-0 shrink-0 flex-col p-5 sm:p-7 lg:min-h-0 lg:flex-1 lg:p-0 lg:pt-8">
                <div className="flex flex-1 flex-col gap-7 lg:min-h-0 lg:scroll-area">
                  <header className="flex flex-col gap-3 sm:flex-row sm:items-center lg:sticky lg:top-0 lg:z-20 lg:bg-card lg:pr-4 lg:pl-8">
                    <div className="min-w-0 flex-1">{headerLeading}</div>
                    {headerActions}
                  </header>
                  <div className="flex flex-col gap-7 lg:pb-8 lg:pr-4 lg:pl-8">{children}</div>
                </div>
              </main>
              {aside ? (
                <aside className="flex w-full shrink-0 flex-col gap-6 p-5 sm:p-7 lg:w-[325px] lg:min-h-0 lg:scroll-area lg:pt-8 lg:pb-6 lg:pr-7 lg:pl-6 xl:w-[345px]">
                  {aside}
                </aside>
              ) : null}
            </div>
          ) : (
            <main className="flex min-h-0 min-w-0 flex-1 flex-col">
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100/90 px-4 py-3 dark:border-white/[0.07]">
                {breadcrumbs && breadcrumbs.length > 0 ? (
                  <nav aria-label="面包屑" className="flex min-w-0 items-center">
                    {breadcrumbs.map((crumb, index) => {
                      const isCurrent = index === breadcrumbs.length - 1
                      return (
                        <div key={`${crumb.label}-${index}`} className="flex min-w-0 items-center">
                          {index > 0 && (
                            <ChevronRight aria-hidden className="size-3.5 shrink-0 text-slate-300 dark:text-slate-600" />
                          )}
                          {isCurrent || !crumb.onClick ? (
                            <span
                              aria-current="page"
                              className="truncate px-2 text-[13px] font-bold text-ink"
                            >
                              {crumb.label}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={crumb.onClick}
                              className="pressable inline-flex min-w-0 items-center truncate rounded-xl px-2 py-1.5 text-[13px] font-semibold text-slate-500 outline-none transition-colors hover:bg-slate-50 hover:text-navy focus-visible:ring-[3px] focus-visible:ring-ring/50"
                            >
                              {crumb.label}
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </nav>
                ) : null}
                {headerActions}
              </header>
              <div className="scroll-area flex min-h-0 flex-1 flex-col">{children}</div>
            </main>
          )}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 左侧导航                                                            */
/* ------------------------------------------------------------------ */

interface NavItem {
  key: NavKey
  label: string
  icon: LucideIcon
}

const PRIMARY_NAV: NavItem[] = [
  { key: "home", label: "总览", icon: Home },
  { key: "maps", label: MAPS_VIEW_PLUGIN_LABEL, icon: MapIcon },
  { key: "assets", label: "素材", icon: Images },
  { key: "asset-editor", label: "素材编辑", icon: Paintbrush },
  { key: "campaigns", label: "关卡", icon: Swords },
  { key: "story", label: "故事分支", icon: GitBranch },
]

const SECONDARY_NAV: NavItem[] = [
  { key: "settings", label: "设置", icon: Settings },
]

interface StudioNavProps {
  active: NavActiveKey
  onSelect: (key: NavKey) => void
}

// 激活滑块接力：总览 / 工作区 / 设置三条分支各自渲染自己的 StudioNav，跨分支切换时
// 整个导航会卸载重挂载。模块级记住上一次滑块位置，新实例首帧先停在旧位置、
// 绘制后再滑向新位置——三条分支的导航几何完全一致，视觉上仍是同一次滑动。
let lastIndicatorPos: { x: number; y: number } | null = null

export function StudioNav({ active, onSelect }: StudioNavProps) {
  const { theme, toggleTheme } = useTheme()
  const { navPlugins, openPlugin, activePluginId } = usePluginRegistry()
  const listRef = useRef<HTMLDivElement>(null)
  const [indicator, setIndicator] = useState<{ x: number; y: number } | null>(lastIndicatorPos)

  // 量取激活按钮在列表容器内的偏移（容器即 offsetParent，横向滚动的坐标系下同样成立）。
  const measure = useCallback(() => {
    const el = listRef.current?.querySelector<HTMLElement>("[data-nav-active='true']")
    if (el) setIndicator({ x: el.offsetLeft, y: el.offsetTop })
  }, [])

  // 挂载与激活项变化后重测：挂载首帧先停在接力位置，绘制后再滑动；
  // 同实例切换在下一帧重测滑动，两条路径的动画一致。
  useEffect(() => {
    measure()
  }, [active, activePluginId, measure])

  // 布局翻转（移动端横排 ↔ 桌面竖排断点）时重测，避免滑块停留在旧布局坐标。
  useEffect(() => {
    const list = listRef.current
    if (!list || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => measure())
    observer.observe(list)
    return () => observer.disconnect()
  }, [measure])

  // 记录最新滑块位置，供下一次跨分支挂载接力。
  useEffect(() => {
    if (indicator) lastIndicatorPos = indicator
  }, [indicator])

  // 共用导航按钮：内置项与插件项几何完全一致，滑块量取（data-nav-active）与
  // 跨分支接力动画对两者同样成立。
  const renderNavButton = ({
    id,
    label,
    icon: Icon,
    current,
    onClick,
  }: {
    id: string
    label: string
    icon: LucideIcon
    current: boolean
    onClick: () => void
  }) => (
    <div key={id} className="flex shrink-0 flex-col items-center">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        title={label}
        aria-current={current ? "page" : undefined}
        data-nav-active={current ? "true" : undefined}
        className={cn(
          "pressable group relative grid size-11 place-items-center rounded-2xl outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
          current ? "text-primary" : "text-slate-500 hover:text-navy dark:text-slate-400",
        )}
      >
        <Icon aria-hidden className="size-[18px] transition-transform group-hover:scale-110" strokeWidth={1.8} />
      </button>
      <span
        aria-hidden
        className={cn(
          "mt-1.5 hidden size-1.5 rounded-full bg-primary transition-[transform,opacity] duration-200 lg:block",
          current ? "scale-100 opacity-100" : "scale-0 opacity-0",
        )}
      />
    </div>
  )

  const renderItem = ({ key, label, icon }: NavItem) =>
    renderNavButton({ id: key, label, icon, current: active === key, onClick: () => onSelect(key) })

  // 外部编辑器插件（注册表导航项）：图标统一 Puzzle，激活态走 activePluginId。
  const renderPluginItem = (plugin: PluginNavItem) =>
    renderNavButton({
      id: `plugin-${plugin.id}`,
      label: plugin.label,
      icon: Puzzle,
      current: activePluginId === plugin.id,
      onClick: () => openPlugin(plugin.id),
    })

  return (
    <nav
      aria-label="游戏档案管理导航"
      className="flex w-full shrink-0 items-center justify-between gap-2 border-b border-slate-100/90 px-3 py-3 lg:w-[88px] lg:flex-col lg:border-r lg:border-b-0 lg:py-8 dark:border-white/[0.07]"
    >
      <button
        type="button"
        onClick={() => onSelect("home")}
        aria-label="返回总览"
        title="返回总览"
        className="pressable grid size-11 shrink-0 place-items-center rounded-2xl hero-gradient text-white shadow-md shadow-navy/25 outline-none focus-visible:ring-[3px] focus-visible:ring-white/60"
      >
        <Swords aria-hidden className="size-5" />
      </button>
      <div
        ref={listRef}
        className="no-scrollbar relative flex min-w-0 flex-1 items-center justify-center gap-1 overflow-x-auto lg:flex-none lg:flex-col lg:gap-6 lg:overflow-visible"
      >
        {/* 激活滑块：从上一个激活项滑动到当前激活项（跨分支卸载重挂载时接力）。 */}
        {indicator ? (
          <span
            aria-hidden
            className="pointer-events-none absolute top-0 left-0 size-11 rounded-2xl bg-primary/10 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform motion-reduce:transition-none"
            style={{ transform: `translate(${indicator.x}px, ${indicator.y}px)` }}
          />
        ) : null}
        {PRIMARY_NAV.map(renderItem)}
        {navPlugins.length > 0 ? (
          <span
            aria-hidden
            className="mx-2 h-6 w-px shrink-0 bg-slate-100 lg:mx-0 lg:my-1 lg:h-[1.5px] lg:w-7 dark:bg-white/10"
          />
        ) : null}
        {navPlugins.map(renderPluginItem)}
        <span
          aria-hidden
          className="mx-2 h-6 w-px shrink-0 bg-slate-100 lg:mx-0 lg:my-1 lg:h-[1.5px] lg:w-7 dark:bg-white/10"
        />
        {SECONDARY_NAV.map(renderItem)}
      </div>
      {/* 主题切换：亮色显示月亮（切到暗色），暗色显示太阳（切回亮色）。 */}
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={theme === "dark" ? "切换为亮色主题" : "切换为暗色主题"}
        title={theme === "dark" ? "切换为亮色主题" : "切换为暗色主题"}
        aria-pressed={theme === "dark"}
        className="pressable group grid size-11 shrink-0 place-items-center rounded-2xl text-slate-500 outline-none transition-colors hover:text-navy focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:text-slate-400 dark:hover:text-navy"
      >
        {theme === "dark" ? (
          <Sun aria-hidden className="size-[18px] transition-transform group-hover:scale-110" strokeWidth={1.8} />
        ) : (
          <Moon aria-hidden className="size-[18px] transition-transform group-hover:scale-110" strokeWidth={1.8} />
        )}
      </button>
    </nav>
  )
}

/* ------------------------------------------------------------------ */
/* 档案头像与档案选择器（替换模板的「用户资料」区）                        */
/* ------------------------------------------------------------------ */

const AVATAR_TONES = [
  "hero-gradient",
  "bg-linear-to-br from-indigo-500 to-violet-500",
  "bg-linear-to-br from-pink-500 to-rose-500",
  "bg-linear-to-br from-amber-500 to-orange-500",
  "bg-linear-to-br from-teal-500 to-cyan-500",
] as const

function hashText(text: string): number {
  let hash = 0
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) >>> 0
  }
  return hash
}

export function projectInitial(name: string): string {
  const trimmed = name.trim()
  return Array.from(trimmed)[0]?.toUpperCase() ?? "?"
}

export function ProjectAvatar({ name, id, className }: { name: string; id?: string; className?: string }) {
  const tone = AVATAR_TONES[hashText(id ?? name) % AVATAR_TONES.length]
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold text-white ring-2 ring-white shadow-sm",
        tone,
        className,
      )}
    >
      {projectInitial(name)}
    </span>
  )
}

interface ProjectSwitcherProps {
  projects: Project[]
  selected: Project | undefined
  loading: boolean
  onSelect: (projectId: string) => void
  onCreate: () => void
  onEdit: (project: Project) => void
}

const SWITCHER_ITEM_CLASS =
  "cursor-pointer gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-navy focus:bg-slate-50 focus:text-navy dark:text-slate-300 dark:hover:bg-white/5 dark:hover:text-navy dark:focus:bg-white/5 dark:focus:text-navy"

/** 档案选择器：头部右侧的「当前档案」触发器 + 下拉（切换 / 新建 / 编辑）。 */
export function ProjectSwitcher({
  projects,
  selected,
  loading,
  onSelect,
  onCreate,
  onEdit,
}: ProjectSwitcherProps) {
  const label = selected?.name ?? (loading ? "正在加载…" : "尚未选择档案")
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          id="project-switcher"
          type="button"
          disabled={loading}
          aria-label="切换或管理游戏档案"
          className="pressable group flex items-center gap-3 rounded-2xl p-1.5 outline-none transition-colors hover:bg-slate-50 focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=open]:bg-slate-50 disabled:opacity-60 dark:hover:bg-white/5 dark:data-[state=open]:bg-white/5"
        >
          <span className="text-right">
            <span className="mt-0.5 block max-w-[180px] truncate text-[13px] font-bold text-ink">{label}</span>
          </span>
          <span className="relative shrink-0">
            <ProjectAvatar name={selected?.name ?? label} id={selected?.id} />
            {loading ? (
              <span
                aria-hidden
                className="absolute -top-0.5 -right-0 size-2.5 animate-pulse rounded-full bg-amber-400 ring-2 ring-white"
              />
            ) : null}
          </span>
          <ChevronDown
            aria-hidden
            className="size-3.5 text-ink transition-transform duration-200 group-data-[state=open]:rotate-180"
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-60 rounded-2xl border-slate-100 p-2 shadow-float-panel dark:border-white/[0.08]">
        <DropdownMenuLabel className="mb-1 border-b border-slate-100 px-3 py-2 dark:border-white/[0.08]">
          <span className="block text-xs font-bold text-ink">我的档案</span>
          <span className="block text-[11px] font-normal text-slate-400 dark:text-slate-500">{projects.length} 个档案</span>
        </DropdownMenuLabel>
        {projects.length === 0 ? (
          <p className="px-3 py-2 text-xs text-slate-400 dark:text-slate-500">暂无档案</p>
        ) : (
          projects.map((project) => {
            const current = project.id === selected?.id
            return (
              <DropdownMenuItem
                key={project.id}
                onSelect={() => onSelect(project.id)}
                className={SWITCHER_ITEM_CLASS}
              >
                <span
                  className={cn(
                    "grid size-7 shrink-0 place-items-center rounded-lg text-[11px] font-bold",
                    current
                      ? "bg-navy text-white dark:bg-navy dark:text-[#10142a]"
                      : "bg-navy/10 text-navy",
                  )}
                >
                  {projectInitial(project.name)}
                </span>
                <span className="min-w-0 flex-1 truncate">{project.name}</span>
                {current ? <Check aria-hidden className="size-3.5 text-navy" /> : null}
              </DropdownMenuItem>
            )
          })
        )}
        <DropdownMenuSeparator className="my-1 bg-slate-100" />
        <DropdownMenuItem onSelect={onCreate} className={SWITCHER_ITEM_CLASS}>
          <Plus aria-hidden className="size-3.5 text-navy" />
          新建档案
        </DropdownMenuItem>
        {selected ? (
          <DropdownMenuItem onSelect={() => onEdit(selected)} className={SWITCHER_ITEM_CLASS}>
            <span aria-hidden className="w-3.5 text-center text-[11px] font-bold text-navy">
              ✎
            </span>
            编辑当前档案
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/* ------------------------------------------------------------------ */
/* 搜索框与 Hero 横幅                                                   */
/* ------------------------------------------------------------------ */

interface SearchBoxProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
}

export function SearchBox({ value, onChange, placeholder = "搜索素材或分类" }: SearchBoxProps) {
  return (
    <div className="group relative w-full max-w-[430px]">
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-slate-400 transition-colors group-focus-within:text-navy"
      />
      <Input
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-auto rounded-2xl border-transparent bg-[#f8f9fc] py-3.5 pr-10 pl-11 text-sm shadow-none transition-[background-color,border-color,box-shadow] placeholder:text-slate-400 hover:bg-[#f3f5fb] focus-visible:border-slate-200 focus:bg-white focus:shadow-card focus-visible:ring-0 dark:bg-white/[0.06] dark:placeholder:text-slate-500 dark:hover:bg-white/[0.09] dark:focus-visible:border-white/20 dark:focus:bg-white/[0.08]"
      />
      {value !== "" ? (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="清除搜索"
          className="pressable absolute top-1/2 right-3.5 grid size-6 -translate-y-1/2 place-items-center rounded-full text-slate-400 outline-none transition-colors hover:text-ink focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      ) : null}
    </div>
  )
}

interface HeroBannerProps {
  eyebrow: string
  title: string
  description?: string
  actionLabel: string
  onAction: () => void
  /** 破框立绘：最多两张，取自档案的角色素材。 */
  images: Array<{ url: string; alt: string }>
  badge?: string
}

export function HeroBanner({
  eyebrow,
  title,
  description,
  actionLabel,
  onAction,
  images,
  badge,
}: HeroBannerProps) {
  const [lead, support] = images
  return (
    <section
      aria-label="当前档案"
      className="relative flex min-h-[215px] items-center overflow-hidden rounded-[26px] hero-gradient p-6 shadow-lg shadow-slate-900/10 sm:p-8"
    >
      <span aria-hidden className="hero-ring -top-44 left-1/3 size-[380px]" />
      <span aria-hidden className="hero-ring -bottom-32 right-24 size-[260px]" />
      <span aria-hidden className="absolute -top-12 -right-12 size-56 rounded-full bg-cyan-300/15 blur-2xl" />
      <div className="relative z-10 max-w-[58%] xl:max-w-[54%]">
        <span className="mb-2 block text-[11px] font-semibold tracking-[0.14em] text-white/75 uppercase">
          {eyebrow}
        </span>
        <h1 className="mb-5 text-2xl leading-[1.24] font-bold tracking-tight break-words text-white sm:mb-6 sm:text-[28px]">
          {title}
        </h1>
        {description ? (
          <p className="mb-5 line-clamp-2 max-w-[420px] text-[13px] leading-relaxed text-white/80 sm:mb-6">
            {description}
          </p>
        ) : null}
        <button
          type="button"
          onClick={onAction}
          className="pressable group inline-flex items-center gap-3 rounded-2xl bg-white py-2.5 pr-3.5 pl-5 text-sm font-semibold text-ink shadow-md outline-none transition-colors hover:bg-slate-50 focus-visible:ring-[3px] focus-visible:ring-white/70"
        >
          {actionLabel}
          <span className="grid size-7 place-items-center rounded-full bg-navy text-white transition-transform group-hover:scale-110">
            <svg aria-hidden className="ml-0.5 size-3 fill-current" viewBox="0 0 12 12">
              <path d="M2.5 1.2 10.6 6 2.5 10.8z" />
            </svg>
          </span>
        </button>
      </div>
      {lead ? (
        <div aria-hidden className="absolute inset-y-0 right-5 -top-7 z-20 hidden items-end gap-2 sm:flex">
          <div className="relative mb-5">
            <ProtectedImage
              src={lead.url}
              alt=""
              className="animate-float size-[120px] rounded-[28px] border-4 border-white/25 object-cover object-top shadow-2xl xl:size-[144px] xl:rounded-[32px]"
            />
            {badge ? (
              <span className="absolute -top-3 -right-2 rotate-12 rounded-full bg-amber-400 px-2.5 py-1 text-[10px] font-extrabold text-amber-950 shadow-md">
                {badge}
              </span>
            ) : null}
          </div>
          {support ? (
            <ProtectedImage
              src={support.url}
              alt=""
              className="animate-float-alt -ml-4 mb-1 hidden size-[116px] rounded-[28px] border-4 border-white/15 object-cover object-top shadow-xl xl:block"
            />
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 受保护图片                                                          */
/* ------------------------------------------------------------------ */

interface ProtectedImageProps {
  src: string
  alt: string
  className?: string
}

/**
 * 受保护图片：账号模式下经 token 拉取字节转 objectURL，本地模式直接用地址。
 * 字节就绪前渲染同尺寸占位，避免布局抖动。
 */
export function ProtectedImage({ src, alt, className }: ProtectedImageProps) {
  const resolved = useAssetImage(src)
  if (!resolved) {
    return <span aria-hidden className={cn("block bg-slate-100 dark:bg-white/10", className)} />
  }
  return <img src={resolved} alt={alt} loading="lazy" decoding="async" className={className} />
}
