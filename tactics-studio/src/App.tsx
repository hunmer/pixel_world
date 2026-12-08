import { studioFetch, TOKEN_CHANGED_EVENT, TOKEN_STORAGE_KEY } from "./studioFetch.mjs"
import { Collaborators } from "./features/releases/Collaborators"
import { ReleaseHistory } from "./features/releases/ReleaseHistory"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { Castle, Check, ChevronsUpDown, Grid2X2, Layers3, Leaf, Map, Pencil, Plus, Swords, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CampaignWorkspace } from "./features/campaigns/CampaignWorkspace"
import { AssetWorkspace } from "./features/assets/AssetWorkspace"
import { MapWorkspace } from "./features/maps/MapWorkspace"
import { useStudioRouter, type RouteView, type StudioRoute } from "./router/studioRouter"

type WorkspaceView = RouteView

const workspaceTabs: Array<{ value: WorkspaceView; label: string }> = [
  { value: "overview", label: "总览" },
  { value: "maps", label: "地图" },
  { value: "assets", label: "素材" },
  { value: "campaigns", label: "关卡" },
]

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
const workspaces = [
  { label: "角色", detail: "职业、立绘与战斗单位", icon: Users },
  { label: "地图", detail: "地形、高度与单位落点", icon: Map },
  { label: "地皮", detail: "地表、通行与地块素材", icon: Grid2X2 },
  { label: "建筑", detail: "朝向、占地与碰撞", icon: Castle },
  { label: "植物", detail: "分类、植被与装饰", icon: Leaf },
  { label: "关卡", detail: "胜负条件、增援与章节", icon: Swords },
]
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" })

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

  // 工作区标签导航：URL（view 参数）记录当前工作区，刷新/后退/前进可恢复；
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

  // 卡片入口与标签导航共用同一切换逻辑：打开工作区时把默认选中的档案固定进 URL。
  function openWorkspace(next: WorkspaceView) {
    if (selected) navigate({ projectId: selected.id, view: next })
    else switchView(next)
  }

  function saveProject(project: Project) {
    setProjects((current) => [project, ...current.filter(({ id }) => id !== project.id)])
    selectProject(project.id)
    setEditor(null)
  }

  return (
    <div className="min-h-svh">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-17 max-w-[1280px] items-center gap-2 px-5 sm:gap-5 sm:px-9">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                id="project-switcher"
                aria-label="切换或管理游戏档案"
                disabled={loading}
                className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
                  <Layers3 className="size-4" aria-hidden />
                </span>
                <span className="hidden max-w-36 truncate text-[15px] font-semibold tracking-tight sm:inline">
                  {selected?.name ?? "战棋工作室"}
                </span>
                <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuLabel>我的档案 · {projects.length}</DropdownMenuLabel>
              {projects.map((project) => (
                <DropdownMenuItem key={project.id} onSelect={() => selectProject(project.id)}>
                  <span className="truncate">{project.name}</span>
                  {selected?.id === project.id && <Check className="ml-auto shrink-0 text-primary" aria-hidden />}
                </DropdownMenuItem>
              ))}
              {!loading && projects.length === 0 && <DropdownMenuItem disabled>暂无档案</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setEditor("create")}><Plus aria-hidden />新建档案</DropdownMenuItem>
              {selected && (
                <DropdownMenuItem onSelect={() => setEditor(selected)}><Pencil aria-hidden />编辑当前档案</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          {selected && !loading && (
            <Tabs value={route.view} activationMode="manual" onValueChange={(value) => switchView(value as WorkspaceView)}>
              <TabsList aria-label="工作区切换">
                {workspaceTabs.map(({ value, label }) => (
                  <TabsTrigger key={value} value={value}>{label}</TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}

          <Button id="new-project" className="ml-auto hidden sm:inline-flex" disabled={loading} onClick={() => setEditor("create")}><Plus />新建档案</Button>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] px-5 pb-16 pt-9 sm:px-9 sm:pt-12">
        {route.view === "maps" && selected ? (
          <MapWorkspace
            key={selected.id}
            project={selected}
            initialMapId={route.mapId}
            onExit={exitToOverview}
            onExitTo={completeGuardedNavigation}
            registerExitGuard={(guard) => { mapExitGuard.current = guard }}
          />
        ) : route.view === "campaigns" && selected ? (
          <CampaignWorkspace key={selected.id} project={selected} onExit={exitToOverview} />
        ) : route.view === "assets" && selected ? (
          <AssetWorkspace key={selected.id} projectId={selected.id} />
        ) : (
          <>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-[36px]">游戏档案</h1>
            <p className="mt-2 text-sm text-muted-foreground">每个档案对应一个独立的战棋剧本。</p>

            {loadError && (
              <div className="mt-6 rounded-lg border border-destructive/40 bg-card px-4 py-3 text-sm" role="alert">
                <p className="text-destructive">{loadError}</p>
                <Button className="mt-2" variant="outline" size="sm" onClick={() => void refresh()}>重试</Button>
              </div>
            )}
            {loading && <p className="mt-6 text-sm text-muted-foreground" role="status">正在加载…</p>}

            {selected ? (
              <section aria-labelledby="current-project" className="mt-8 rounded-xl border bg-card px-5 py-6 sm:p-8">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 id="current-project" className="break-words text-2xl font-semibold tracking-tight">{selected.name}</h2>
                    {selected.description && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{selected.description}</p>}
                    <p className="mt-3 text-xs text-muted-foreground">更新于 {dateFormat.format(new Date(selected.updatedAt))}</p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setEditor(selected)}><Pencil />编辑信息</Button>
                </div>
                <div className="mt-8 border-t pt-6">
                  <h3 className="mb-3 text-sm font-semibold">工作区</h3>
                  <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {workspaces.map(({ label, detail, icon: Icon }) => (
                      <li key={label}>
                        <button
                          type="button"
                          onClick={() => openWorkspace(label === "关卡" ? "campaigns" : label === "地图" ? "maps" : "assets")}
                          className="w-full rounded-lg border bg-background p-4 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <Icon className="mb-3 size-4 text-muted-foreground" aria-hidden />
                          <div className="text-sm font-medium">{label}</div>
                          <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
                          <p className="mt-2 text-xs font-medium text-primary">
                            {label === "地图" ? "打开地图工作区 →" : label === "关卡" ? "打开关卡工作区 →" : "打开素材库 →"}
                          </p>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            ) : (
              !loading && !loadError && (
                <section className="mt-8 grid min-h-78 place-items-center rounded-xl border border-dashed bg-card px-6 py-10 text-center">
                  <div>
                    <div className="mx-auto mb-4 grid size-11 place-items-center rounded-lg bg-accent text-accent-foreground">
                      <Layers3 className="size-5" aria-hidden />
                    </div>
                    <h2 className="text-xl font-semibold">创建第一个游戏档案</h2>
                    <Button className="mt-5" variant="outline" onClick={() => setEditor("create")}>
                      <Plus />新建档案
                    </Button>
                  </div>
                </section>
              )
            )}
            <div className="mt-5 grid gap-5">
              <Collaborators
                projectId={selected?.id}
                ownerId={selected?.ownerId}
                collaborators={selected?.collaborators}
                onCollaboratorsChanged={() => void refresh()}
              />
              {selected && <ReleaseHistory key={selected.id} projectId={selected.id} onOpenMapDraft={(mapId) => {
                navigate({ projectId: selected.id, view: "maps", mapId })
              }} />}
            </div>
          </>
        )}
      </main>

      {editor && <ProjectDialog project={editor === "create" ? null : editor} onClose={() => setEditor(null)} onSave={saveProject} />}
    </div>
  )
}

function ProjectDialog({ project, onClose, onSave }: {
  project: Project | null
  onClose: () => void
  onSave: (project: Project) => void
}) {
  const [opener] = useState(() => document.activeElement)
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
      <DialogContent showCloseButton={!busy} onCloseAutoFocus={(event) => {
        event.preventDefault()
        if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
        else document.getElementById("new-project")?.focus()
      }}>
        <DialogHeader>
          <DialogTitle>{project ? "编辑档案信息" : "新建游戏档案"}</DialogTitle>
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
