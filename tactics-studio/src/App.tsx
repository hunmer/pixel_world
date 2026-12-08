// App.tsx — 工作室根组件。
// 职责：档案加载 / 切换 / 新建编辑、工作区路由与地图退出守卫。
// 总览仪表盘在 HomeDashboard；工作区视图（地图 / 素材 / 关卡）套同一外壳 StudioShell。
import { studioFetch, TOKEN_CHANGED_EVENT, TOKEN_STORAGE_KEY } from "./studioFetch.mjs"
import { Collaborators } from "./features/releases/Collaborators"
import { ReleaseHistory } from "./features/releases/ReleaseHistory"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { Plus, Settings } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { CampaignWorkspace } from "./features/campaigns/CampaignWorkspace"
import { AssetEditorWorkspace } from "./features/assets/AssetEditorWorkspace"
import { AssetWorkspace } from "./features/assets/AssetWorkspace"
import { MapWorkspace } from "./features/maps/MapWorkspace"
import { HomeDashboard } from "./features/home/HomeDashboard"
import { ProjectSwitcher, StudioNav, StudioShell, type NavKey } from "./features/home/StudioShell"
import { useStudioRouter, type RouteView, type StudioRoute } from "./router/studioRouter"

type WorkspaceView = RouteView

/** 总览内的本地面板状态：home = 总览仪表盘；settings = 独立设置页（协作 + 版本历史）。 */
type StudioPanel = "home" | "settings"

export type Project = {
  id: string
  name: string
  description: string
  createdAt: string
  updatedAt: string
  ownerId?: string | null
  collaborators?: string[]
}

const endpoint = "/api/v1/projects"

async function api<T>(path = "", options?: RequestInit): Promise<T> {
  const response = await studioFetch(endpoint + path, options)
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? "请求失败。")
  return result as T
}

export function App() {
  const { route, navigate, registerGuard } = useStudioRouter()
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [editor, setEditor] = useState<"create" | Project | null>(null)
  // 总览内的次级面板（设置 = 协作 + 版本历史合并页）：不是路由视图，只存在本地状态。
  const [panel, setPanel] = useState<StudioPanel>("home")
  // MapWorkspace 注册的退出守卫：脏地图时由它弹确认，确认后才真正切换视图。
  const mapExitGuard = useRef<((next: string) => void) | null>(null)
  // 守卫确认后要跳转的目标路由；取消时随对话框关闭被下次导航覆盖。
  const pendingRoute = useRef<StudioRoute | null>(null)
  const selected = projects.find(({ id }) => id === route.projectId) ?? projects[0]

  const refreshEpoch = useRef(0)

  async function refresh(clear = false) {
    const epoch = ++refreshEpoch.current
    if (clear) {
      setProjects([])
      setEditor(null)
      setPanel("home")
      exitToOverview()
    }
    setLoading(true)
    setLoadError("")
    try {
      const result = await api<{ projects: Project[] }>()
      if (epoch === refreshEpoch.current) setProjects(result.projects)
    } catch (error) {
      if (epoch === refreshEpoch.current) setLoadError(error instanceof Error ? error.message : "无法加载档案。")
    } finally {
      if (epoch === refreshEpoch.current) setLoading(false)
    }
  }

  useEffect(() => {
    const onTokenChanged = () => { void refresh(true) }
    const onStorage = (event: StorageEvent) => {
      if (event.key === TOKEN_STORAGE_KEY || event.key === null) onTokenChanged()
    }
    void refresh()
    window.addEventListener(TOKEN_CHANGED_EVENT, onTokenChanged)
    window.addEventListener("storage", onStorage)
    return () => {
      refreshEpoch.current++
      window.removeEventListener(TOKEN_CHANGED_EVENT, onTokenChanged)
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  // 路由级导航守卫：离开地图视图（切视图或切档案）交给 MapWorkspace 的退出守卫，
  // 脏地图先弹确认；navigate/popstate 触发的跳转都会先经过这里。
  useEffect(() => {
    return registerGuard((next, current) => {
      if (current.view !== "maps" || !mapExitGuard.current) return true
      pendingRoute.current = next
      // MapWorkspace 守卫协议：目标为视图名；切档案用 __project__ 哨兵。
      mapExitGuard.current(current.projectId === next.projectId ? next.view : "__project__")
      return false
    })
  }, [registerGuard])

  function applySelectProject(id: string) {
    // 切档案权限交给 navigate 内的守卫；确认后 map 参数随归一化清除，避免跨档案恢复旧地图。
    navigate({ projectId: id, mapId: null })
  }

  function selectProject(id: string) {
    if (id === selected?.id) return
    // 地图视图下切换档案先过退出守卫（navigate 内触发），避免静默丢弃未保存修改。
    applySelectProject(id)
  }

  // 工作区导航：URL（view 参数）记录当前工作区，刷新/后退/前进可恢复；
  // 离开地图视图时先交给 MapWorkspace 的退出守卫（navigate 内触发），
  // 未保存修改需经确认才能离开；离开后 map 参数随归一化自动清除。
  function switchView(next: WorkspaceView) {
    if (next === route.view) return
    navigate({ view: next })
  }

  // MapWorkspace 退出守卫确认后回到这里：执行守卫前登记的目标路由（force 放行）。
  function completeGuardedNavigation(target: string) {
    const pending = pendingRoute.current
    pendingRoute.current = null
    if (pending) {
      navigate(pending, { force: true })
      return
    }
    // 无登记目标时的兜底：按视图名切换。
    if (target !== "__project__") navigate({ view: target as WorkspaceView }, { force: true })
  }

  // 已确认/重置通道：直达总览，不再过守卫（MapWorkspace「返回总览」自带确认；
  // 令牌失效重置也不应被守卫拦住）。
  function exitToOverview() {
    navigate({ view: "overview" }, { force: true })
  }

  // 左侧导航与工作区入口共用同一切换逻辑：打开工作区时把默认选中的档案固定进 URL。
  function openWorkspace(next: WorkspaceView) {
    if (selected) navigate({ projectId: selected.id, view: next })
    else switchView(next)
  }

  // 左侧导航统一入口：总览 / 设置只切本地面板，工作区走路由（离开地图先过退出守卫）。
  function handleNavigate(key: NavKey) {
    if (key === "home" || key === "settings") {
      setPanel(key)
      switchView("overview")
      return
    }
    if (!selected) return
    setPanel("home")
    openWorkspace(key)
  }

  function openCreate() {
    setEditor("create")
  }

  function saveProject(project: Project) {
    setProjects((current) => [project, ...current.filter(({ id }) => id !== project.id)])
    selectProject(project.id)
    setEditor(null)
  }

  const projectSwitcher = (
    <ProjectSwitcher
      projects={projects}
      selected={selected}
      loading={loading}
      onSelect={selectProject}
      onCreate={openCreate}
      onEdit={setEditor}
    />
  )

  const dialog = editor && (
    <ProjectDialog project={editor === "create" ? null : editor} onClose={() => setEditor(null)} onSave={saveProject} />
  )

  // 各工作区 / 设置页共用的顶栏：档案切换 + 新建（页面标题由各页自带）；
  // 返回总览入口移至顶栏面包屑（见 workspaceBreadcrumbs）。
  const workspaceHeader = (
    <>
      <div className="flex items-center gap-2">
        {projectSwitcher}
        <Button
          id="new-project"
          className="hidden rounded-xl sm:inline-flex"
          disabled={loading}
          onClick={openCreate}
        >
          <Plus aria-hidden />
          新建档案
        </Button>
      </div>
    </>
  )

  // 工作区顶栏面包屑：总览为根、末项为当前位置（不可点）；其余可点跳转。
  // 「总览」与左侧导航同一条守卫链（脏地图先确认再离开）；
  // 地图编辑态的「地图」直接调 MapWorkspace 注册的退出守卫回列表。
  const workspaceBreadcrumbs = (() => {
    const home = { label: "总览", onClick: () => handleNavigate("home") }
    if (panel === "settings") return [home, { label: "设置" }]
    switch (route.view) {
      case "maps":
        return route.mapId
          ? [
              home,
              {
                label: "地图",
                onClick: () =>
                  mapExitGuard.current
                    ? mapExitGuard.current("maps")
                    : navigate({ view: "maps" }, { force: true }),
              },
            ]
          : [home, { label: "地图" }]
      case "asset-editor":
        return [home, { label: "素材", onClick: () => switchView("assets") }, { label: "素材编辑" }]
      case "assets":
        return [home, { label: "素材" }]
      case "campaigns":
        return [home, { label: "关卡" }]
      default:
        return [home]
    }
  })()

  // 设置页（= 原「协作设置」+「版本历史」合并）：独立于总览仪表盘渲染，不复用总览布局。
  if (panel === "settings") {
    return (
      <>
        <StudioShell
          variant="workspace"
          nav={<StudioNav active="settings" onSelect={handleNavigate} />}
          header={workspaceHeader}
          breadcrumbs={workspaceBreadcrumbs}
        >
          {selected ? (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-7 px-5 py-6 sm:px-8">
              <header className="flex flex-col gap-1.5">
                <h1 className="text-xl font-bold tracking-tight text-ink">设置</h1>
                <p className="text-[12.5px] text-slate-400">管理「{selected.name}」的协作成员与版本历史。</p>
              </header>
              <Collaborators
                projectId={selected.id}
                ownerId={selected.ownerId}
                collaborators={selected.collaborators}
                onCollaboratorsChanged={() => void refresh()}
                className="rounded-[26px] border-slate-100/80 shadow-card"
              />
              <ReleaseHistory
                key={selected.id}
                projectId={selected.id}
                onOpenMapDraft={(mapId) => {
                  navigate({ projectId: selected.id, view: "maps", mapId })
                }}
                className="rounded-[26px] border-slate-100/80 shadow-card"
              />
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
                <Button type="button" onClick={openCreate} className="rounded-xl">
                  <Plus aria-hidden />
                  新建档案
                </Button>
              </section>
            </div>
          )}
        </StudioShell>
        {dialog}
      </>
    )
  }

  if (selected && route.view !== "overview") {
    const view = route.view
    return (
      <>
        <StudioShell
          variant="workspace"
          nav={<StudioNav active={view} onSelect={handleNavigate} />}
          header={workspaceHeader}
          breadcrumbs={workspaceBreadcrumbs}
        >
          {view === "maps" ? (
            <MapWorkspace
              key={selected.id}
              project={selected}
              initialMapId={route.mapId}
              onExit={exitToOverview}
              onExitTo={completeGuardedNavigation}
              registerExitGuard={(guard) => { mapExitGuard.current = guard }}
            />
          ) : view === "campaigns" ? (
            <CampaignWorkspace key={selected.id} project={selected} onExit={exitToOverview} />
          ) : view === "asset-editor" ? (
            <AssetEditorWorkspace key={selected.id} projectId={selected.id} assetId={route.assetId} />
          ) : (
            <AssetWorkspace key={selected.id} projectId={selected.id} />
          )}
        </StudioShell>
        {dialog}
      </>
    )
  }

  // 总览仪表盘：Hero / 游戏与素材 / 右侧栏只在总览展示；设置页已在上方独立返回。
  return (
    <>
      <HomeDashboard
        projects={projects}
        project={selected}
        loading={loading}
        loadError={loadError}
        onRetry={() => void refresh()}
        onCreateProject={openCreate}
        onEditProject={setEditor}
        onSelectProject={selectProject}
        onNavigate={handleNavigate}
      />
      {dialog}
    </>
  )
}

function ProjectDialog({ project, onClose, onSave }: {
  project: Project | null
  onClose: () => void
  onSave: (project: Project) => void
}) {
  // 记录打开弹窗前的焦点元素，关闭后还回去；body（程序化触发）视为没有来源。
  const [opener] = useState(() => {
    const element = document.activeElement
    return element instanceof HTMLElement && element !== document.body ? element : null
  })
  const [name, setName] = useState(project?.name ?? "")
  const [description, setDescription] = useState(project?.description ?? "")
  const [busy, setBusy] = useState(false)
  const [errorMessage, setErrorMessage] = useState("")

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setErrorMessage("")
    try {
      const result = await api<{ project: Project }>(project ? "/" + project.id : "", {
        method: project ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description }),
      })
      onSave(result.project)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "保存失败。")
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent showCloseButton={!busy} className="rounded-[28px] bg-card shadow-2xl" onCloseAutoFocus={(event) => {
        event.preventDefault()
        if (opener?.isConnected) opener.focus()
        else document.getElementById("new-project")?.focus()
      }}>
        <DialogHeader>
          <DialogTitle className="text-ink">{project ? "编辑档案信息" : "新建游戏档案"}</DialogTitle>
          <DialogDescription>设置剧本名称和简介。</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="project-name">档案名称</Label>
            <Input id="project-name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={80} disabled={busy} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="project-description">简介（选填）</Label>
            <Textarea id="project-description" value={description} onChange={(event) => setDescription(event.target.value)}
              maxLength={280} rows={3} disabled={busy}
            />
          </div>
          {errorMessage && <p className="text-sm text-destructive" role="alert">{errorMessage}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
            <Button type="submit" disabled={busy || !name.trim()}>{busy ? "保存中…" : project ? "保存" : "创建档案"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
