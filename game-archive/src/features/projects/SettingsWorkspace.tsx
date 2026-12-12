// SettingsWorkspace.tsx — 设置页（= 原「协作设置」+「版本历史」合并页）。
// 独立于总览仪表盘渲染，不复用总览布局；无档案时展示引导新建的空态。
// 展示模式偏好（APP 圆角卡片 / 网站全屏）在本页切换，StudioShell 消费生效。
import { Loader2, Monitor, Plus, ScanSearch, Settings, Smartphone, Trash2, type LucideIcon } from "lucide-react"
import { useCallback, useEffect, useId, useState, type ReactNode } from "react"
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { StudioNav, StudioShell, type NavKey, type StudioBreadcrumb } from "@/features/home/StudioShell"
import { scanAllMedia, type ScanAllMediaResult } from "@/features/assets/resourceApi.mjs"
import { Collaborators } from "@/features/releases/Collaborators"
import { ReleaseHistory } from "@/features/releases/ReleaseHistory"
import { useDisplayMode, type DisplayMode } from "@/lib/displayMode"
import { cn } from "@/lib/utils"
import { api } from "./api"
import type { Project } from "./types"

const DISPLAY_MODE_OPTIONS: { value: DisplayMode; label: string; description: string; icon: LucideIcon }[] = [
  { value: "app", label: "APP 模式", description: "圆角边框卡片居中展示，带投影描边", icon: Smartphone },
  { value: "web", label: "网站模式", description: "界面填满整个视口，无卡片边框", icon: Monitor },
]

const STORAGE_LOCATIONS = [
  ["dataRoot", "数据根目录"],
  ["database", "档案索引"],
  ["maps", "地图草稿"],
  ["levels", "关卡草稿"],
  ["assets", "素材库"],
  ["resources", "档案资源"],
  ["releases", "版本发布"],
  ["godot", "Godot 工程目录"],
] as const

type StorageLocations = Record<(typeof STORAGE_LOCATIONS)[number][0], string>

function StorageLocationsSection({ projectId }: { projectId: string }) {
  const headingId = useId()
  const [locations, setLocations] = useState<StorageLocations | null>(null)
  const [error, setError] = useState("")

  useEffect(() => {
    const controller = new AbortController()
    api<StorageLocations>(`/${encodeURIComponent(projectId)}/storage`, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setLocations(result)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setError(error instanceof Error ? error.message : "无法读取数据位置。")
        }
      })
    return () => controller.abort()
  }, [projectId])

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-[26px] border border-slate-100/80 bg-card p-5 shadow-card sm:p-6"
    >
      <h2 id={headingId} className="text-[15px] font-bold text-ink">数据存储位置</h2>
      <p className="mt-1 text-[12.5px] text-slate-400">当前档案在服务端使用的文件和目录。</p>
      {locations ? (
        <dl className="mt-3 divide-y divide-slate-200/70 dark:divide-white/10">
          {STORAGE_LOCATIONS.map(([key, label]) => (
            <div key={key} className="grid gap-1 py-2.5 text-[12.5px] sm:grid-cols-[6rem_minmax(0,1fr)] sm:items-baseline sm:gap-3">
              <dt className="font-medium text-ink">{label}</dt>
              <dd><code className="select-all [overflow-wrap:anywhere]">{locations[key]}</code></dd>
            </div>
          ))}
        </dl>
      ) : error ? (
        <p role="alert" className="mt-3 text-[12.5px] text-destructive">{error}</p>
      ) : (
        <p role="status" className="mt-3 text-[12.5px] text-slate-400">正在读取数据位置…</p>
      )}
    </section>
  )
}

// 危险区：删除档案（移入系统回收站）。数据目录由服务端移入操作系统回收站，
// 可从回收站找回；档案记录、协作成员与版本历史随之移除。
function DeleteProjectSection({ project, onDeleted }: { project: Project; onDeleted: () => void }) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState("")

  const handleDelete = useCallback(async () => {
    if (deleteBusy) return
    setDeleteBusy(true)
    setDeleteError("")
    try {
      await api(`/${encodeURIComponent(project.id)}`, { method: "DELETE" })
      setConfirmOpen(false)
      onDeleted()
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "删除档案失败，请重试。")
    } finally {
      setDeleteBusy(false)
    }
  }, [deleteBusy, project.id, onDeleted])

  return (
    <section
      aria-labelledby="delete-project-heading"
      className="rounded-[26px] border border-destructive/30 bg-card p-5 shadow-card sm:p-6"
    >
      <h2 id="delete-project-heading" className="text-[15px] font-bold text-destructive">删除档案</h2>
      <p className="mt-1 text-[12.5px] leading-relaxed text-slate-400">
        删除「{project.name}」将把该档案的地图与关卡草稿、素材库、档案资源、发布版本移入系统回收站（可从系统回收站找回）；
        协作成员与版本历史记录将一并移除。共享的素材文件（blobs / 缩略图）保留。
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="destructive"
          className="rounded-xl"
          onClick={() => {
            setDeleteError("")
            setConfirmOpen(true)
          }}
        >
          <Trash2 aria-hidden />
          删除档案…
        </Button>
        {deleteError && (
          <p className="text-[12.5px] text-destructive" role="alert">{deleteError}</p>
        )}
      </div>
      <AlertDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!open && !deleteBusy) setConfirmOpen(false)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除档案</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <span>
                确定删除档案「{project.name}」？其全部数据目录将移入系统回收站，可从系统回收站找回；
                协作成员与版本历史记录将一并移除。
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteBusy}>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              disabled={deleteBusy}
              onClick={(event) => {
                event.preventDefault()
                void handleDelete()
              }}
            >
              {deleteBusy ? "删除中…" : "移入回收站并删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

interface SettingsWorkspaceProps {
  selected: Project | undefined  /** 各工作区 / 设置页共用的顶栏（档案切换 + 新建）。 */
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
  // 整库媒体重扫（项目根 + 官方共享根）：设置页维护动作，结果只在本页展示。
  const [scanBusy, setScanBusy] = useState(false)
  const [scanError, setScanError] = useState("")
  const [scanResult, setScanResult] = useState<ScanAllMediaResult | null>(null)
  const projectId = selected?.id
  // 切换档案时清掉上一档案的扫描结果与错误。
  useEffect(() => {
    setScanResult(null)
    setScanError("")
  }, [projectId])
  const handleScanAll = useCallback(async () => {
    if (scanBusy || !projectId) return
    setScanBusy(true)
    setScanError("")
    setScanResult(null)
    try {
      setScanResult(await scanAllMedia(projectId))
    } catch (error) {
      setScanError(error instanceof Error ? error.message : "整库重扫失败，请重试。")
    } finally {
      setScanBusy(false)
    }
  }, [scanBusy, projectId])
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
          <StorageLocationsSection key={selected.id} projectId={selected.id} />
          <section
            aria-labelledby="display-mode-heading"
            className="rounded-[26px] border border-slate-100/80 bg-card p-5 shadow-card sm:p-6"
          >
            <h2 id="display-mode-heading" className="text-[15px] font-bold text-ink">展示模式</h2>
            <p className="mt-1 text-[12.5px] text-slate-400">选择界面的展示方式，切换立即生效并自动保存。</p>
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
          <section
            aria-labelledby="media-scan-heading"
            className="rounded-[26px] border border-slate-100/80 bg-card p-5 shadow-card sm:p-6"
          >
            <h2 id="media-scan-heading" className="text-[15px] font-bold text-ink">资源维护</h2>
            <p className="mt-1 text-[12.5px] leading-relaxed text-slate-400">
              对档案资源根与官方共享库的全部图片/音视频重新探测宽高与时长并覆盖入库（历史遗留或外部放置的文件可借此补全元数据）。音视频解析在服务器端由 ffprobe 完成；文件较多时可能耗时，请稍候。
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                onClick={() => void handleScanAll()}
                disabled={scanBusy}
                className="rounded-xl"
              >
                {scanBusy ? (
                  <Loader2 aria-hidden className="animate-spin" />
                ) : (
                  <ScanSearch aria-hidden />
                )}
                {scanBusy ? "探测中…" : "重新探测全部媒体数据"}
              </Button>
              {scanResult && !scanBusy && (
                <p className="text-[12.5px] text-slate-400">
                  扫描 {scanResult.scanned} 个媒体文件 · 更新 {scanResult.updated} 个 · 失败 {scanResult.failed} 个
                  {!scanResult.ffprobeAvailable && ` · 服务器未安装 ffprobe，已跳过 ${scanResult.skipped} 个音视频`}
                  {scanResult.ffprobeAvailable && scanResult.skipped > 0 && ` · 跳过 ${scanResult.skipped} 个`}
                </p>
              )}
              {scanError && (
                <p className="text-[12.5px] text-destructive" role="alert">
                  {scanError}
                </p>
              )}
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
          <DeleteProjectSection
            key={selected.id}
            project={selected}
            onDeleted={() => void onRefresh()}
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
