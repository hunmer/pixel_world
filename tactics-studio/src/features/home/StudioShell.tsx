// StudioShell.tsx — 工作室外壳与总览公共件。
// 布局与视觉对齐 M-Play 仪表盘模板：渐变画布上的白色圆角外壳（左导航 / 主栏 / 右侧栏）。
import type { ReactNode } from "react"
import {
  Check,
  ChevronDown,
  History,
  Home,
  Images,
  Map as MapIcon,
  Plus,
  Search,
  Swords,
  Users,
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
import type { Project } from "@/App"
import { cn } from "@/lib/utils"

export type NavKey = "home" | "maps" | "assets" | "campaigns" | "collab" | "release"

/* ------------------------------------------------------------------ */
/* 外壳                                                                */
/* ------------------------------------------------------------------ */

type ShellVariant = "dashboard" | "workspace"

interface StudioShellProps {
  /** dashboard = 总览（画布留白 + 右侧栏）；workspace = 工作区（贴近全宽，内容自撑高度）。 */
  variant?: ShellVariant
  nav: ReactNode
  header: ReactNode
  aside?: ReactNode
  children: ReactNode
}

export function StudioShell({ variant = "dashboard", nav, header, aside, children }: StudioShellProps) {
  const dashboard = variant === "dashboard"
  return (
    <div
      className={
        dashboard
          ? "flex min-h-svh items-center justify-center p-3 sm:p-6 lg:p-10 xl:px-14 xl:py-14"
          : "min-h-svh p-2 sm:p-4"
      }
    >
      <div className={cn("relative mx-auto w-full", dashboard ? "max-w-[1220px]" : "max-w-[1680px]")}>
        <div className="flex flex-col rounded-[28px] bg-white shadow-shell ring-1 ring-slate-900/[0.03] sm:rounded-[34px] lg:flex-row">
          {nav}
          <main
            className={
              dashboard
                ? "flex min-w-0 flex-1 flex-col gap-7 p-5 sm:p-7 lg:p-8"
                : "flex min-w-0 flex-1 flex-col"
            }
          >
            {dashboard ? (
              <header className="flex flex-col items-center justify-between gap-4 sm:flex-row">{header}</header>
            ) : (
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100/90 px-4 py-3">
                {header}
              </header>
            )}
            {children}
          </main>
          {aside ? (
            <aside className="relative flex w-full flex-col gap-6 p-5 sm:p-7 lg:w-[325px] lg:shrink-0 lg:py-8 lg:pr-7 lg:pl-2 xl:w-[345px]">
              {aside}
            </aside>
          ) : null}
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
  { key: "maps", label: "地图", icon: MapIcon },
  { key: "assets", label: "素材", icon: Images },
  { key: "campaigns", label: "关卡", icon: Swords },
]

const SECONDARY_NAV: NavItem[] = [
  { key: "collab", label: "协作", icon: Users },
  { key: "release", label: "发布", icon: History },
]

interface StudioNavProps {
  active: NavKey
  /** 档案加载中：禁用「新建档案」。 */
  disabled?: boolean
  onSelect: (key: NavKey) => void
  onCreateProject: () => void
}

export function StudioNav({ active, disabled, onSelect, onCreateProject }: StudioNavProps) {
  const renderItem = ({ key, label, icon: Icon }: NavItem) => {
    const current = active === key
    return (
      <div key={key} className="flex shrink-0 flex-col items-center">
        <button
          type="button"
          onClick={() => onSelect(key)}
          aria-label={label}
          title={label}
          aria-current={current ? "page" : undefined}
          className={cn(
            "pressable group grid size-11 place-items-center rounded-2xl outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
            current ? "text-navy" : "text-slate-300 hover:text-navy",
          )}
        >
          <Icon aria-hidden className="size-[18px] transition-transform group-hover:scale-110" strokeWidth={1.8} />
        </button>
        <span
          aria-hidden
          className={cn(
            "mt-1.5 hidden size-1.5 rounded-full bg-navy transition-[transform,opacity] duration-200 lg:block",
            current ? "scale-100 opacity-100" : "scale-0 opacity-0",
          )}
        />
      </div>
    )
  }

  return (
    <nav
      aria-label="工作室导航"
      className="flex w-full shrink-0 items-center justify-between gap-2 border-b border-slate-100/90 px-3 py-3 lg:w-[88px] lg:flex-col lg:border-r lg:border-b-0 lg:py-8"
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
      <div className="no-scrollbar flex min-w-0 flex-1 items-center justify-center gap-1 overflow-x-auto lg:flex-none lg:flex-col lg:gap-6 lg:overflow-visible">
        {PRIMARY_NAV.map(renderItem)}
        <span
          aria-hidden
          className="mx-2 h-6 w-px shrink-0 bg-slate-100 lg:mx-0 lg:my-1 lg:h-[1.5px] lg:w-7"
        />
        {SECONDARY_NAV.map(renderItem)}
      </div>
      <button
        type="button"
        onClick={onCreateProject}
        disabled={disabled}
        aria-label="新建档案"
        title="新建档案"
        className="pressable group flex shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl px-2 py-2 text-[11px] font-medium text-slate-300 outline-none transition-colors hover:text-navy focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 lg:py-0"
      >
        <Plus aria-hidden className="size-[18px] transition-transform group-hover:scale-110" strokeWidth={1.8} />
        <span className="hidden lg:block">新建</span>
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
  "cursor-pointer gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-navy focus:bg-slate-50 focus:text-navy"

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
          className="pressable group flex items-center gap-3 rounded-2xl p-1.5 outline-none transition-colors hover:bg-slate-50 focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=open]:bg-slate-50 disabled:opacity-60"
        >
          <span className="text-right">
            <span className="block text-[11px] font-medium leading-tight text-slate-400">当前档案,</span>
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
      <DropdownMenuContent align="end" sideOffset={8} className="w-60 rounded-2xl border-slate-100 p-2 shadow-float-panel">
        <DropdownMenuLabel className="mb-1 border-b border-slate-100 px-3 py-2">
          <span className="block text-xs font-bold text-ink">我的档案</span>
          <span className="block text-[11px] font-normal text-slate-400">{projects.length} 个档案</span>
        </DropdownMenuLabel>
        {projects.length === 0 ? (
          <p className="px-3 py-2 text-xs text-slate-400">暂无档案</p>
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
                    current ? "bg-navy text-white" : "bg-navy/10 text-navy",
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
        className="h-auto rounded-2xl border-transparent bg-[#f8f9fc] py-3.5 pr-10 pl-11 text-sm shadow-none transition-[background-color,border-color,box-shadow] placeholder:text-slate-400 hover:bg-[#f3f5fb] focus-visible:border-slate-200 focus:bg-white focus:shadow-card focus-visible:ring-0 dark:bg-[#f8f9fc]"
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
    return <span aria-hidden className={cn("block bg-slate-100", className)} />
  }
  return <img src={resolved} alt={alt} loading="lazy" decoding="async" className={className} />
}
