// HomeDashboard.tsx — 总览仪表盘（仅总览视图，设置页独立于本组件）。
// Hero 横幅、Games Assets（素材分类 + 卡片轨道 + 点击预览）、当前档案卡、
// 右侧工作区入口与破框素材预览。
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowRight,
  Castle,
  ChevronLeft,
  ChevronRight,
  Grid2X2,
  GitBranch,
  Image as ImageIcon,
  Images,
  Layers3,
  Leaf,
  Map as MapIcon,
  Maximize2,
  Mountain,
  Music,
  Paintbrush,
  Pencil,
  Play,
  Plus,
  Puzzle,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useAssetImage } from "@/features/assets/useAssetImage"
import type { Project } from "@/features/projects/types"
import { cn } from "@/lib/utils"
import { usePluginRegistry } from "@/plugins/registry"
import { MAPS_VIEW_PLUGIN_LABEL } from "@/plugins/viewRegistry"
import {
  beautifyName,
  formatBytes,
  useShowcase,
  type ShowcaseCategory,
  type ShowcaseItem,
  type ShowcaseResult,
  type ShowcaseSource,
} from "./showcase"
import {
  HeroBanner,
  ProjectSwitcher,
  ProtectedImage,
  SearchBox,
  StudioNav,
  StudioShell,
  type NavKey,
} from "./StudioShell"

const LINK_CLASS =
  "text-xs font-medium text-slate-400 outline-none transition-colors hover:text-navy focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 dark:text-slate-500"

// 紧凑日期：当年省略年份 → “12月8日 09:24”，避免挤占横幅眉题与档案卡片标签。
function formatUpdateDate(value: string | undefined): string {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  const pad = (part: number) => String(part).padStart(2, "0")
  const year = date.getFullYear() === new Date().getFullYear() ? "" : `${date.getFullYear()}年`
  return `${year}${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/* ------------------------------------------------------------------ */
/* 分类配色与图标（沿用模板五种分类色，档案素材库的 kind 另配三色）          */
/* ------------------------------------------------------------------ */

interface ToneClasses {
  text: string
  border: string
  bg: string
  bgHover: string
  tint: string
  badge: string
  shadow: string
}

const NEUTRAL_TONE: ToneClasses = {
  text: "text-slate-500 dark:text-slate-400",
  border: "border-slate-300 dark:border-white/[0.14]",
  bg: "bg-slate-50 dark:bg-white/[0.06]",
  bgHover: "hover:bg-slate-100 dark:hover:bg-white/[0.09]",
  tint: "bg-slate-100 dark:bg-white/[0.06]",
  badge: "bg-slate-100 text-slate-600 dark:bg-white/[0.08] dark:text-slate-400",
  shadow: "",
}

const TONES: Record<string, ToneClasses> = {
  characters: {
    text: "text-indigo-500 dark:text-indigo-300",
    border: "border-indigo-300 dark:border-indigo-400/50",
    bg: "bg-indigo-50/40 dark:bg-indigo-500/[0.12]",
    bgHover: "hover:bg-indigo-50/70 dark:hover:bg-indigo-500/[0.18]",
    tint: "bg-indigo-50/70 dark:bg-indigo-500/[0.12]",
    badge: "bg-indigo-50 text-indigo-500 dark:bg-indigo-500/[0.16] dark:text-indigo-300",
    shadow: "",
  },
  buildings: {
    text: "text-pink-500 dark:text-pink-300",
    border: "border-pink-300 dark:border-pink-400/50",
    bg: "bg-white dark:bg-slate-900",
    bgHover: "hover:bg-pink-50/40 dark:hover:bg-pink-500/[0.14]",
    tint: "bg-pink-50/70 dark:bg-pink-500/[0.12]",
    badge: "bg-pink-50 text-pink-500 dark:bg-pink-500/[0.16] dark:text-pink-300",
    shadow: "shadow-pink-glow",
  },
  bg: {
    text: "text-amber-500 dark:text-amber-300",
    border: "border-amber-300 dark:border-amber-400/50",
    bg: "bg-amber-50/40 dark:bg-amber-500/[0.12]",
    bgHover: "hover:bg-amber-50/70 dark:hover:bg-amber-500/[0.18]",
    tint: "bg-amber-50/70 dark:bg-amber-500/[0.12]",
    badge: "bg-amber-50 text-amber-600 dark:bg-amber-500/[0.16] dark:text-amber-300",
    shadow: "",
  },
  ui: {
    text: "text-purple-500 dark:text-purple-300",
    border: "border-purple-300 dark:border-purple-400/50",
    bg: "bg-purple-50/40 dark:bg-purple-500/[0.12]",
    bgHover: "hover:bg-purple-50/70 dark:hover:bg-purple-500/[0.18]",
    tint: "bg-purple-50/70 dark:bg-purple-500/[0.12]",
    badge: "bg-purple-50 text-purple-600 dark:bg-purple-500/[0.16] dark:text-purple-300",
    shadow: "",
  },
  audio: {
    text: "text-teal-600 dark:text-teal-300",
    border: "border-teal-300 dark:border-teal-400/50",
    bg: "bg-teal-50/40 dark:bg-teal-500/[0.12]",
    bgHover: "hover:bg-teal-50/70 dark:hover:bg-teal-500/[0.18]",
    tint: "bg-teal-50/70 dark:bg-teal-500/[0.12]",
    badge: "bg-teal-50 text-teal-600 dark:bg-teal-500/[0.16] dark:text-teal-300",
    shadow: "",
  },
  terrain: {
    text: "text-sky-600 dark:text-sky-300",
    border: "border-sky-300 dark:border-sky-400/50",
    bg: "bg-sky-50/40 dark:bg-sky-500/[0.12]",
    bgHover: "hover:bg-sky-50/70 dark:hover:bg-sky-500/[0.18]",
    tint: "bg-sky-50/70 dark:bg-sky-500/[0.12]",
    badge: "bg-sky-50 text-sky-600 dark:bg-sky-500/[0.16] dark:text-sky-300",
    shadow: "",
  },
  plant: {
    text: "text-emerald-600 dark:text-emerald-300",
    border: "border-emerald-300 dark:border-emerald-400/50",
    bg: "bg-emerald-50/40 dark:bg-emerald-500/[0.12]",
    bgHover: "hover:bg-emerald-50/70 dark:hover:bg-emerald-500/[0.18]",
    tint: "bg-emerald-50/70 dark:bg-emerald-500/[0.12]",
    badge: "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/[0.16] dark:text-emerald-300",
    shadow: "",
  },
  misc: NEUTRAL_TONE,
}

function categoryTone(categoryId: string): ToneClasses {
  return TONES[categoryId] ?? NEUTRAL_TONE
}

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  characters: Users,
  buildings: Castle,
  bg: Mountain,
  ui: ImageIcon,
  audio: Music,
  terrain: Grid2X2,
  plant: Leaf,
  misc: Layers3,
}

function categoryIcon(categoryId: string): LucideIcon {
  return CATEGORY_ICONS[categoryId] ?? Layers3
}

const CATEGORY_NOTES: Record<string, string> = {
  characters: "职业立绘、表情与剧情角色素材，用于关卡出场单位与对话头像。",
  buildings: "四方向建筑精灵图与外观变体，决定朝向、占地与碰撞。",
  bg: "战斗与营地的背景画面。",
  ui: "物品、装备、技能与状态的像素图标。",
  audio: "背景音乐、环境音与技能音效。",
  terrain: "地皮素材，控制地表通行规则与地块外观。",
  plant: "植物与装饰素材，用于植被群落点缀。",
}

function categoryNote(categoryId: string): string {
  return CATEGORY_NOTES[categoryId] ?? "其他素材。"
}

function mimeLabel(mime: string): string {
  if (mime === "image/*") return "图片"
  const subtype = mime.split("/")[1]
  return subtype ? subtype.toUpperCase() : "—"
}

function isAudio(item: ShowcaseItem): boolean {
  return item.mime.startsWith("audio/")
}

/* ------------------------------------------------------------------ */
/* 总览仪表盘                                                          */
/* ------------------------------------------------------------------ */

interface HomeDashboardProps {
  projects: Project[]
  project: Project | undefined
  loading: boolean
  loadError: string
  onRetry: () => void
  onCreateProject: () => void
  onEditProject: (project: Project) => void
  onSelectProject: (projectId: string) => void
  onNavigate: (key: NavKey) => void
}

export function HomeDashboard({
  projects,
  project,
  loading,
  loadError,
  onRetry,
  onCreateProject,
  onEditProject,
  onSelectProject,
  onNavigate,
}: HomeDashboardProps) {
  const showcase = useShowcase(project?.id)
  const [query, setQuery] = useState("")
  const [activeCategory, setActiveCategory] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [preview, setPreview] = useState<ShowcaseItem | null>(null)

  // 切换档案后搜索词与选中项不再有意义。
  useEffect(() => {
    setQuery("")
    setActiveCategory(null)
    setSelectedId(null)
    setPreview(null)
  }, [project?.id])

  const categoryId =
    activeCategory && showcase.categories.some((entry) => entry.id === activeCategory)
      ? activeCategory
      : showcase.categories[0]?.id
  const needle = query.trim().toLowerCase()

  // 搜索时跨分类匹配（名称 / 分类 id / 分类标签）；否则只看当前分类。
  const items = useMemo(() => {
    if (needle === "") return categoryId ? (showcase.groups[categoryId] ?? []) : []
    const labels = new Map(showcase.categories.map((entry) => [entry.id, entry.label]))
    return showcase.categories
      .flatMap((entry) => showcase.groups[entry.id] ?? [])
      .filter(
        (item) =>
          item.name.toLowerCase().includes(needle) ||
          item.categoryId.toLowerCase().includes(needle) ||
          (labels.get(item.categoryId) ?? "").toLowerCase().includes(needle),
      )
  }, [showcase.categories, showcase.groups, categoryId, needle])

  const selected = items.find((item) => item.id === selectedId) ?? items[0]
  const selectedCategory = showcase.categories.find((entry) => entry.id === selected?.categoryId)
  const searching = needle !== ""

  // Hero 破框立绘取角色分类前两张；加载中不展示旧档案的内容。
  const heroImages = showcase.loading
    ? []
    : (showcase.groups.characters ?? []).slice(0, 2).map((item) => ({ url: item.url, alt: item.name }))

  const handleItemClick = (item: ShowcaseItem) => {
    // 首次点击 = 选中并预览；再次点击同一张 = 放大查看。
    if (selected?.id === item.id) setPreview(item)
    else setSelectedId(item.id)
  }

  const heroAction = project
    ? { label: `打开${MAPS_VIEW_PLUGIN_LABEL}`, run: () => onNavigate("maps") }
    : loading
      ? { label: "正在加载档案…", run: () => undefined }
      : { label: "新建档案", run: onCreateProject }

  return (
    <StudioShell
      nav={<StudioNav active="home" onSelect={onNavigate} />}
      headerLeading={<SearchBox value={query} onChange={setQuery} />}
      header={
        <ProjectSwitcher
          projects={projects}
          selected={project}
          loading={loading}
          onSelect={onSelectProject}
          onCreate={onCreateProject}
          onEdit={onEditProject}
        />
      }
      aside={
        <>
          <WorkspacesCard hasProject={project !== undefined} onNavigate={onNavigate} />
          <PreviewPanel
            item={selected}
            categoryLabel={selectedCategory?.label}
            loading={showcase.loading}
            empty={showcase.empty}
            failed={showcase.error !== null}
            source={showcase.source}
            canOpen={project !== undefined}
            onZoom={() => {
              if (selected) setPreview(selected)
            }}
            onOpenLibrary={() => onNavigate("assets")}
          />
        </>
      }
    >
      {loadError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          <span>{loadError}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRetry}
            className="rounded-xl border-destructive/40 bg-white text-destructive hover:bg-destructive/10 hover:text-destructive dark:bg-slate-900 dark:hover:bg-destructive/20"
          >
            重试
          </Button>
        </div>
      ) : null}

      <HeroBanner
        eyebrow={project ? `当前档案 · 更新于 ${formatUpdateDate(project.updatedAt)}` : "游戏档案管理"}
        title={project?.name ?? (loading ? "正在加载档案…" : "创建你的战棋剧本")}
        description={
          project?.description ||
          "为每个游戏建立独立档案，管理素材与发布版本，并使用相应的编辑器插件。"
        }
        actionLabel={heroAction.label}
        onAction={heroAction.run}
        images={heroImages}
        badge="Pixel World"
      />

      <GamesAssets
        showcase={showcase}
        busy={loading || showcase.loading}
        categoryId={categoryId}
        items={items}
        query={query}
        selectedId={selected?.id}
        onCategoryChange={setActiveCategory}
        onItemClick={handleItemClick}
        onClearSearch={() => setQuery("")}
        onOpenLibrary={() => onNavigate("assets")}
        canOpenLibrary={project !== undefined}
      />
      <ProjectCard
        project={project}
        loading={loading}
        onCreate={onCreateProject}
        onEdit={onEditProject}
        onOpenMaps={() => onNavigate("maps")}
      />

      <PreviewDialog
        item={preview}
        categoryLabel={selectedCategory?.label}
        onClose={() => setPreview(null)}
        onOpenLibrary={() => {
          setPreview(null)
          onNavigate("assets")
        }}
      />
    </StudioShell>
  )
}

/* ------------------------------------------------------------------ */
/* Games Assets：分类胶囊 + 卡片轨道                                     */
/* ------------------------------------------------------------------ */

interface GamesAssetsProps {
  showcase: ShowcaseResult
  busy: boolean
  categoryId: string | undefined
  items: ShowcaseItem[]
  query: string
  selectedId: string | undefined
  onCategoryChange: (categoryId: string) => void
  onItemClick: (item: ShowcaseItem) => void
  onClearSearch: () => void
  onOpenLibrary: () => void
  canOpenLibrary: boolean
}

const PILL_WIDTHS = [72, 88, 64, 96, 80]

function GamesAssets({
  showcase,
  busy,
  categoryId,
  items,
  query,
  selectedId,
  onCategoryChange,
  onItemClick,
  onClearSearch,
  onOpenLibrary,
  canOpenLibrary,
}: GamesAssetsProps) {
  const track = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })

  const updateEdges = useCallback(() => {
    const element = track.current
    if (!element) return
    const remaining = element.scrollWidth - element.clientWidth - element.scrollLeft
    setEdges({ left: element.scrollLeft > 4, right: remaining > 4 })
  }, [])

  useEffect(() => {
    const element = track.current
    if (!element) return
    updateEdges()
    element.addEventListener("scroll", updateEdges, { passive: true })
    const observer = new ResizeObserver(updateEdges)
    observer.observe(element)
    return () => {
      element.removeEventListener("scroll", updateEdges)
      observer.disconnect()
    }
  }, [updateEdges, items, categoryId])

  const scrollBy = (direction: 1 | -1) => track.current?.scrollBy({ left: direction * 336, behavior: "smooth" })
  const searching = query.trim() !== ""

  return (
    <section aria-labelledby="games-assets-heading" className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h2 id="games-assets-heading" className="text-[17px] font-bold tracking-tight text-ink">
          Games Assets
        </h2>
        <button type="button" onClick={onOpenLibrary} disabled={!canOpenLibrary} className={LINK_CLASS}>
          查看全部素材
        </button>
      </div>

      {busy ? (
        <div role="status" aria-busy="true" className="flex flex-col gap-4">
          <span className="sr-only">正在加载素材…</span>
          <div className="flex gap-2.5 overflow-hidden py-1">
            {PILL_WIDTHS.map((width, index) => (
              <span
                key={index}
                aria-hidden
                className="h-10 shrink-0 animate-pulse rounded-2xl bg-slate-100 dark:bg-white/10"
                style={{ width }}
              />
            ))}
          </div>
          <div className="flex gap-4 overflow-hidden py-2">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <div
                key={index}
                aria-hidden
                className="w-[166px] shrink-0 animate-pulse rounded-[22px] border border-slate-100/80 p-3.5 sm:w-[172px] dark:border-white/[0.08]"
              >
                <div className="mb-3.5 h-[112px] rounded-2xl bg-slate-100 dark:bg-white/10" />
                <div className="mb-2 h-3 w-3/4 rounded bg-slate-100 dark:bg-white/10" />
                <div className="h-2.5 w-1/2 rounded bg-slate-100 dark:bg-white/10" />
              </div>
            ))}
          </div>
        </div>
      ) : showcase.error !== null ? (
        <div
          role="alert"
          className="flex flex-col items-center gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-8 text-center"
        >
          <p className="text-sm text-destructive">{showcase.error}</p>
          <Button type="button" variant="outline" size="sm" onClick={showcase.reload} className="rounded-xl">
            重试
          </Button>
        </div>
      ) : showcase.empty ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-10 text-center dark:border-white/10 dark:bg-white/[0.03]">
          <span className="grid size-12 place-items-center rounded-2xl bg-white text-slate-300 shadow-card dark:bg-white/[0.06] dark:text-slate-600 dark:shadow-none">
            <Images aria-hidden className="size-6" />
          </span>
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
            {canOpenLibrary ? "这个档案还没有可展示的素材" : "创建档案后即可浏览内置素材"}
          </p>
          <p className="text-xs text-slate-400 dark:text-slate-500">素材库支持地皮、植物、建筑与角色。</p>
        </div>
      ) : (
        <>
          <div role="tablist" aria-label="素材分类" className="no-scrollbar flex gap-2.5 overflow-x-auto py-1">
            {showcase.categories.map((entry) => (
              <CategoryPill
                key={entry.id}
                entry={entry}
                active={!searching && entry.id === categoryId}
                onSelect={() => {
                  onClearSearch()
                  onCategoryChange(entry.id)
                  track.current?.scrollTo({ left: 0 })
                }}
              />
            ))}
          </div>

          {items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-10 text-center dark:border-white/10 dark:bg-white/[0.03]">
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">没有匹配「{query.trim()}」的素材</p>
              <button
                type="button"
                onClick={onClearSearch}
                className={cn(LINK_CLASS, "rounded-xl px-3 py-1.5 text-navy")}
              >
                清除搜索
              </button>
            </div>
          ) : (
            <div className="relative">
              {edges.left ? <ArrowButton direction="left" onClick={() => scrollBy(-1)} /> : null}
              <div ref={track} className="no-scrollbar flex gap-4 overflow-x-auto px-1 py-2 [scroll-behavior:smooth]">
                {items.map((item, index) => (
                  <AssetCard
                    key={item.id}
                    item={item}
                    label={showcase.categories.find((entry) => entry.id === item.categoryId)?.label ?? ""}
                    tone={categoryTone(item.categoryId)}
                    selected={item.id === selectedId}
                    index={index}
                    onSelect={onItemClick}
                  />
                ))}
              </div>
              {edges.right ? (
                <>
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-y-0 right-0 z-10 w-16 bg-linear-to-l from-white via-white/75 to-transparent dark:from-slate-900 dark:via-slate-900/75"
                  />
                  <ArrowButton direction="right" onClick={() => scrollBy(1)} />
                </>
              ) : null}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function ArrowButton({ direction, onClick }: { direction: "left" | "right"; onClick: () => void }) {
  const Icon = direction === "left" ? ChevronLeft : ChevronRight
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={direction === "left" ? "向左滚动" : "向右滚动"}
      className={cn(
        "pressable absolute top-1/2 z-20 grid size-9 -translate-y-1/2 place-items-center rounded-full border border-slate-100 bg-white text-navy shadow-card-hover outline-none transition-colors hover:bg-navy hover:text-white focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:border-white/[0.08] dark:bg-slate-900 dark:hover:bg-navy dark:hover:text-[#10142a]",
        direction === "left" ? "-left-3" : "right-1",
      )}
    >
      <Icon aria-hidden className="size-4" />
    </button>
  )
}

function CategoryPill({
  entry,
  active,
  onSelect,
}: {
  entry: ShowcaseCategory
  active: boolean
  onSelect: () => void
}) {
  const tone = categoryTone(entry.id)
  const Icon = categoryIcon(entry.id)
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onSelect}
      className={cn(
        buttonVariants({ variant: "outline", size: "sm" }),
        "h-auto gap-2.5 rounded-2xl px-4 py-2.5 text-[13px] shadow-none transition-all has-[>svg]:px-4",
        active
          ? cn("font-bold text-ink hover:text-ink", tone.border, tone.bg, tone.bgHover)
          : "border-slate-100 bg-white font-medium text-slate-500 hover:border-slate-200 hover:bg-slate-50/70 hover:text-slate-600 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-400 dark:hover:border-white/[0.16] dark:hover:bg-white/[0.08] dark:hover:text-slate-300",
        tone.shadow,
      )}
    >
      <span className={cn("grid size-6 shrink-0 place-items-center rounded-lg bg-white/80 dark:bg-white/10", tone.text)}>
        <Icon aria-hidden className="size-[13px]" />
      </span>
      {entry.label}
      <span
        className={cn(
          "text-[11px] font-semibold",
          active ? "text-slate-400 dark:text-slate-500" : "text-slate-300 dark:text-slate-600",
        )}
      >
        {entry.count}
      </span>
    </button>
  )
}

function AssetCard({
  item,
  label,
  tone,
  selected,
  index,
  onSelect,
}: {
  item: ShowcaseItem
  label: string
  tone: ToneClasses
  selected: boolean
  index: number
  onSelect: (item: ShowcaseItem) => void
}) {
  const audio = isAudio(item)
  const Icon = categoryIcon(item.categoryId)
  return (
    <article
      className={cn(
        "animate-card-pop shrink-0 w-[166px] rounded-[22px] border bg-white p-3.5 transition-all duration-300 hover:-translate-y-1.5 hover:shadow-card-hover sm:w-[172px] dark:bg-slate-900",
        selected
          ? "border-pink-200 shadow-card-hover ring-2 ring-pink-100 dark:border-pink-400/50 dark:ring-pink-400/20"
          : "border-slate-100/80 shadow-card dark:border-white/[0.08] dark:shadow-none",
      )}
      style={{ animationDelay: `${Math.min(index, 12) * 45}ms` }}
    >
      <button
        type="button"
        onClick={() => onSelect(item)}
        aria-pressed={selected}
        className="group block w-full rounded-2xl text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className={cn("mb-3.5 flex h-[112px] items-center justify-center overflow-hidden rounded-2xl", tone.tint)}>
          {audio ? (
            <span className="hero-gradient grid size-full place-items-center text-white/85">
              <Music aria-hidden className="size-10" />
            </span>
          ) : (
            <ProtectedImage
              src={item.url}
              alt=""
              className={cn(
                "size-full transition-transform duration-300 group-hover:scale-110",
                item.categoryId === "bg" ? "object-cover" : "object-contain p-2",
              )}
            />
          )}
        </span>
        <span className="mb-2 block truncate text-[13px] font-bold text-ink">{item.name}</span>
        <span className="flex items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500">
          <span className={cn("flex min-w-0 items-center gap-1", tone.text)}>
            <Icon aria-hidden className="size-3 shrink-0" />
            <span className="truncate">{label}</span>
          </span>
          <span className="shrink-0 tabular-nums">{formatBytes(item.bytes)}</span>
        </span>
      </button>
    </article>
  )
}

/* ------------------------------------------------------------------ */
/* 当前档案卡（模板 Last Download 位置）                                 */
/* ------------------------------------------------------------------ */

function ProjectCard({
  project,
  loading,
  onCreate,
  onEdit,
  onOpenMaps,
}: {
  project: Project | undefined
  loading: boolean
  onCreate: () => void
  onEdit: (project: Project) => void
  onOpenMaps: () => void
}) {
  return (
    <section aria-labelledby="current-project-heading" className="mt-auto flex flex-col gap-3.5">
      <div className="flex items-center justify-between">
        <h2 id="current-project-heading" className="text-[17px] font-bold tracking-tight text-ink">
          当前档案
        </h2>
        <button type="button" id="new-project" onClick={onCreate} disabled={loading} className={LINK_CLASS}>
          新建档案
        </button>
      </div>

      {project ? (
        <div className="flex flex-col gap-4 rounded-[22px] border border-slate-100/80 bg-white p-4 shadow-card transition-shadow hover:shadow-card-hover sm:flex-row sm:items-center dark:border-white/[0.08] dark:bg-slate-900 dark:shadow-none dark:hover:shadow-none">
          <div className="flex shrink-0 items-center gap-3.5">
            <div className="min-w-0">
              <h3 id="current-project" className="truncate text-[13.5px] font-bold text-ink">
                {project.name}
              </h3>
              <span className="mt-1.5 inline-block whitespace-nowrap rounded-lg bg-slate-100/90 px-3 py-0.5 text-[11px] font-semibold text-slate-500 dark:bg-white/[0.06] dark:text-slate-400">
                更新于 {formatUpdateDate(project.updatedAt)}
              </span>
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <p className="mb-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">简介</p>
            <p className="line-clamp-2 text-[13px] leading-relaxed text-slate-600 dark:text-slate-300">
              {project.description || "暂无简介，点击编辑补充剧本设定。"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:pl-2">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="编辑档案信息"
              title="编辑档案信息"
              onClick={() => onEdit(project)}
              className="rounded-full border-slate-200 text-navy hover:bg-navy hover:text-white dark:border-white/[0.16] dark:hover:bg-navy dark:hover:text-[#10142a]"
            >
              <Pencil aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon"
              aria-label={`打开${MAPS_VIEW_PLUGIN_LABEL}`}
              title={`打开${MAPS_VIEW_PLUGIN_LABEL}`}
              onClick={onOpenMaps}
              className="rounded-full bg-navy text-white shadow-md shadow-navy/25 hover:bg-navy/90 dark:text-[#10142a]"
            >
              <ArrowRight aria-hidden />
            </Button>
          </div>
        </div>
      ) : loading ? (
        <div
          role="status"
          aria-busy="true"
          className="flex items-center gap-4 rounded-[22px] border border-slate-100/80 p-4 dark:border-white/[0.08]"
        >
          <span className="sr-only">正在加载档案…</span>
          <span aria-hidden className="size-14 animate-pulse rounded-2xl bg-slate-100 dark:bg-white/10" />
          <div className="flex-1">
            <div className="mb-2.5 h-3.5 w-1/3 animate-pulse rounded bg-slate-100 dark:bg-white/10" />
            <div className="h-2.5 w-1/5 animate-pulse rounded bg-slate-100 dark:bg-white/10" />
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-[22px] border border-dashed border-slate-200 bg-slate-50/50 p-6 text-center sm:flex-row sm:justify-between sm:text-left dark:border-white/10 dark:bg-white/[0.03]">
          <div>
            <h3 className="text-[13.5px] font-bold text-ink">创建第一个游戏档案</h3>
            <p className="mt-1 text-[12px] text-slate-400 dark:text-slate-500">每个档案对应一个独立的战棋剧本。</p>
          </div>
          <Button type="button" onClick={onCreate}>
            <Plus aria-hidden />
            新建档案
          </Button>
        </div>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 右侧栏：工作区入口（What's New 位置）                                 */
/* ------------------------------------------------------------------ */

const WORKSPACES: Array<{
  key: NavKey
  label: string
  description: string
  icon: LucideIcon
  iconClass: string
}> = [
  { key: "maps", label: MAPS_VIEW_PLUGIN_LABEL, description: "地形、高度与单位落点；一个地图就是一个关卡（发布战役在地图列表页）", icon: MapIcon, iconClass: "bg-indigo-50 text-indigo-500 dark:bg-indigo-500/15 dark:text-indigo-300" },
  { key: "story", label: "故事分支", description: "章节幕次与分支连线", icon: GitBranch, iconClass: "bg-violet-50 text-violet-500 dark:bg-violet-500/15 dark:text-violet-300" },
  { key: "assets", label: "素材", description: "本地内置媒体只读浏览", icon: Layers3, iconClass: "bg-amber-50 text-amber-500 dark:bg-amber-500/15 dark:text-amber-300" },
  { key: "asset-editor", label: "素材编辑", description: "素材建档、生成与描述符编辑", icon: Paintbrush, iconClass: "bg-orange-50 text-orange-500 dark:bg-orange-500/15 dark:text-orange-300" },
  { key: "settings", label: "设置", description: "协作者、账号与版本历史", icon: Settings, iconClass: "bg-teal-50 text-teal-600 dark:bg-teal-500/15 dark:text-teal-300" },
]

function WorkspacesCard({
  hasProject,
  onNavigate,
}: {
  hasProject: boolean
  onNavigate: (key: NavKey) => void
}) {
  // 外部编辑器插件（注册表导航项）：与内置工作区同列表展示，点击经注册表打开。
  const { navPlugins, openPlugin } = usePluginRegistry()
  const totalWorkspaces = WORKSPACES.length + navPlugins.length
  return (
    <section
      aria-labelledby="workspaces-heading"
      className="animate-fade-in flex flex-col gap-4 rounded-[26px] border border-slate-100/70 bg-white p-5 shadow-card dark:border-white/[0.08] dark:bg-slate-900 dark:shadow-none"
    >
      <div className="flex items-center justify-between">
        <h2 id="workspaces-heading" className="text-[16px] font-bold tracking-tight text-ink">
          工作区
        </h2>
        <span className="text-xs font-medium text-slate-400 dark:text-slate-500">{totalWorkspaces} 个入口</span>
      </div>
      <ul className="flex flex-col gap-3">
        {WORKSPACES.map(({ key, label, description, icon: Icon, iconClass }) => {
          return (
            <li key={key} className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className={cn("grid size-11 shrink-0 place-items-center rounded-2xl", iconClass)}>
                  <Icon aria-hidden className="size-[18px]" strokeWidth={1.8} />
                </span>
                <div className="min-w-0">
                  <h3 className="truncate text-[13px] font-bold text-ink">{label}</h3>
                  <p className="truncate text-[11px] text-slate-400 dark:text-slate-500">{description}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate(key)}
                disabled={!hasProject}
                className={cn(
                  "shrink-0 rounded-xl border px-3.5 py-1.5 text-[11.5px] font-semibold outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
                  "border-slate-300 text-navy hover:bg-navy hover:text-white dark:border-white/[0.14] dark:hover:bg-navy dark:hover:text-[#10142a]",
                )}
              >
                打开
              </button>
            </li>
          )
        })}
        {navPlugins.map((plugin) => {
          return (
            <li key={`plugin-${plugin.id}`} className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-violet-50 text-violet-500 dark:bg-violet-500/15 dark:text-violet-300">
                  <Puzzle aria-hidden className="size-[18px]" strokeWidth={1.8} />
                </span>
                <div className="min-w-0">
                  <h3 className="truncate text-[13px] font-bold text-ink">{plugin.label}</h3>
                  <p className="truncate text-[11px] text-slate-400 dark:text-slate-500">外部编辑器插件</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openPlugin(plugin.id)}
                disabled={!hasProject}
                className={cn(
                  "shrink-0 rounded-xl border px-3.5 py-1.5 text-[11.5px] font-semibold outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
                  "border-slate-300 text-navy hover:bg-navy hover:text-white dark:border-white/[0.14] dark:hover:bg-navy dark:hover:text-[#10142a]",
                )}
              >
                打开
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 右侧栏：素材预览（模板破框详情卡位置）                                 */
/* ------------------------------------------------------------------ */

interface PreviewPanelProps {
  item: ShowcaseItem | undefined
  categoryLabel: string | undefined
  loading: boolean
  empty: boolean
  failed: boolean
  source: ShowcaseSource | null
  canOpen: boolean
  onZoom: () => void
  onOpenLibrary: () => void
}

function PreviewPanel({
  item,
  categoryLabel,
  loading,
  empty,
  failed,
  source,
  canOpen,
  onZoom,
  onOpenLibrary,
}: PreviewPanelProps) {
  const audio = item ? isAudio(item) : false
  const audioSrc = useAssetImage(audio && item ? item.url : null)
  const tone = item ? categoryTone(item.categoryId) : NEUTRAL_TONE
  // 背景图按封面裁切；立绘 / 图标等按完整内容居中显示，避免半身像被裁成只剩躯干。
  const cover = item ? item.categoryId === "bg" : true
  const stats = item
    ? [
        [formatBytes(item.bytes), "大小"],
        [item.group ? beautifyName(item.group) : "—", "分组"],
        [mimeLabel(item.mime), "格式"],
      ]
    : []

  return (
    <section
      aria-labelledby="asset-preview-heading"
      className="animate-fade-in flex flex-col gap-4 rounded-[28px] border border-slate-100/90 bg-white p-5 shadow-float-panel lg:mt-1 dark:border-white/[0.08] dark:bg-slate-900 dark:shadow-none"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 id="asset-preview-heading" className="text-[16px] font-bold tracking-tight text-ink">
          素材预览
        </h2>
        <span className="text-[11px] text-slate-400 dark:text-slate-500">
          {source === "builtin" ? "内置素材库" : source === "library" ? "档案素材库" : ""}
        </span>
      </div>

      {item ? (
        <div key={item.id} className="animate-card-pop flex flex-col gap-3">
          <div
            className={cn(
              "group relative aspect-[16/10] overflow-hidden rounded-[20px]",
              audio || cover ? "bg-slate-100 dark:bg-white/10" : tone.tint,
            )}
          >
            {audio ? (
              <div className="hero-gradient grid h-full w-full place-items-center text-white/85">
                <Music aria-hidden className="size-10" />
              </div>
            ) : (
              <ProtectedImage
                src={item.url}
                alt={item.name}
                className={cn(
                  "h-full w-full transition-transform duration-500 group-hover:scale-105",
                  cover ? "object-cover" : "object-contain p-3",
                )}
              />
            )}
            {!audio && cover ? (
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0 bg-linear-to-t from-slate-900/30 to-transparent"
              />
            ) : null}
            <button
              type="button"
              onClick={onZoom}
              aria-label={audio ? "播放音频" : "放大预览"}
              className="pressable absolute inset-0 m-auto grid size-12 place-items-center rounded-full bg-white/95 text-navy shadow-lg outline-none transition-colors hover:bg-white focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-slate-800/95 dark:hover:bg-slate-700"
            >
              {audio ? (
                <Play aria-hidden className="ml-0.5 size-4 fill-current" />
              ) : (
                <Maximize2 aria-hidden className="size-4" />
              )}
            </button>
          </div>
          {audio ? (
            <audio controls preload="none" src={audioSrc ?? undefined} className="h-10 w-full">
              您的浏览器不支持音频播放。
            </audio>
          ) : null}
          <div>
            <h3 className="text-[18px] leading-snug font-bold break-words text-ink">{item.name}</h3>
            <span
              className={cn("mt-2 inline-block rounded-lg px-3.5 py-1 text-[11px] font-semibold", tone.badge)}
            >
              {categoryLabel ?? item.categoryId}
            </span>
          </div>
          <p className="text-[12.5px] leading-[1.68] text-slate-400 dark:text-slate-500">{categoryNote(item.categoryId)}</p>
          <dl className="grid grid-cols-3 gap-2 border-t border-slate-100/80 py-2 text-center dark:border-white/[0.08]">
            {stats.map(([value, unit], index) => (
              <div
                key={unit}
                className={cn(
                  "flex min-w-0 flex-col-reverse px-1",
                  index === 1 && "border-x border-slate-100/80 dark:border-white/[0.08]",
                )}
              >
                <dt className="text-[11px] text-slate-400 dark:text-slate-500">{unit}</dt>
                <dd className="truncate text-[15px] font-extrabold text-ink">{value}</dd>
              </div>
            ))}
          </dl>
          <Button
            type="button"
            onClick={onOpenLibrary}
            disabled={!canOpen}
            className="hero-gradient w-full rounded-2xl py-3.5 text-[13.5px] font-semibold text-white shadow-lg shadow-navy/25 hover:brightness-110"
          >
            在素材库中打开
          </Button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <span className="grid size-12 place-items-center rounded-2xl bg-slate-50 text-slate-300 dark:bg-white/[0.06] dark:text-slate-600">
            <ImageIcon aria-hidden className="size-6" />
          </span>
          <p className="text-[12.5px] leading-relaxed text-slate-400 dark:text-slate-500">
            {loading
              ? "正在加载素材…"
              : failed
                ? "素材暂时无法加载，请在左侧重试。"
                : empty
                  ? "这个档案还没有可预览的素材。"
                  : "在左侧选择一张素材即可预览。"}
          </p>
        </div>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 放大预览弹窗                                                        */
/* ------------------------------------------------------------------ */

interface PreviewDialogProps {
  item: ShowcaseItem | null
  categoryLabel: string | undefined
  onClose: () => void
  onOpenLibrary: () => void
}

function PreviewDialog({ item, categoryLabel, onClose, onOpenLibrary }: PreviewDialogProps) {
  const audio = item ? isAudio(item) : false
  const audioSrc = useAssetImage(audio && item ? item.url : null)
  if (!item) return null
  const cover = item.categoryId === "bg"

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="gap-4 rounded-[28px] bg-card p-6 shadow-2xl sm:max-w-md">
        <DialogHeader className="flex-row items-center gap-3 text-left">
          <span className="hero-gradient grid size-8 shrink-0 place-items-center rounded-xl text-white">
            {audio ? (
              <Music aria-hidden className="size-4" />
            ) : (
              <ImageIcon aria-hidden className="size-4" />
            )}
          </span>
          <div className="min-w-0">
            <DialogTitle className="truncate text-base text-ink">{item.name}</DialogTitle>
            <DialogDescription className="truncate">
              {[categoryLabel ?? item.categoryId, item.group ? beautifyName(item.group) : null]
                .filter(Boolean)
                .join(" · ")}
            </DialogDescription>
          </div>
        </DialogHeader>
        <div className={cn("overflow-hidden rounded-2xl", cover ? "bg-slate-100 dark:bg-white/10" : "bg-slate-900 dark:bg-slate-950/60")}>
          {audio ? (
            <audio controls preload="metadata" src={audioSrc ?? undefined} className="w-full">
              您的浏览器不支持音频播放。
            </audio>
          ) : (
            <ProtectedImage
              src={item.url}
              alt={item.name}
              className={cn("aspect-video w-full", cover ? "object-cover" : "object-contain")}
            />
          )}
        </div>
        <p className="text-[12.5px] leading-[1.68] text-slate-400 dark:text-slate-500">{categoryNote(item.categoryId)}</p>
        <DialogFooter className="items-center sm:justify-between">
          <span className="text-xs text-slate-400 dark:text-slate-500">
            {formatBytes(item.bytes)} · {mimeLabel(item.mime)}
          </span>
          <Button type="button" onClick={onOpenLibrary} className="rounded-xl">
            在素材库中打开
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
