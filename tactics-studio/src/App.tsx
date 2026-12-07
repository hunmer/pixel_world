import { studioFetch, TOKEN_CHANGED_EVENT, TOKEN_STORAGE_KEY } from "./studioFetch.mjs"
import { Collaborators } from "./features/releases/Collaborators"
import { ReleaseHistory } from "./features/releases/ReleaseHistory"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { ArrowUpRight, Castle, Grid2X2, Layers3, Leaf, Map, Pencil, Plus, Swords, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { CampaignWorkspace } from "./features/campaigns/CampaignWorkspace"
import { AssetWorkspace } from "./features/assets/AssetWorkspace"
import { MapWorkspace } from "./features/maps/MapWorkspace"
import { readUrlState, writeUrlState } from "./features/maps/url"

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
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedId, setSelectedId] = useState(() => new URLSearchParams(location.search).get("project"))
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [editor, setEditor] = useState<"create" | Project | null>(null)
  const [view, setView] = useState<"overview" | "maps" | "assets" | "campaigns">(() => (readUrlState().map ? "maps" : "overview"))
  const [initialMapId, setInitialMapId] = useState<string | null>(() => readUrlState().map)
  const selected = projects.find(({ id }) => id === selectedId) ?? projects[0]

  const refreshEpoch = useRef(0)

  async function refresh(clear = false) {
    const epoch = ++refreshEpoch.current
    if (clear) {
      setProjects([])
      setEditor(null)
      exitMapsView()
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

  function selectProject(id: string) {
    setSelectedId(id)
    // 切换档案时清除 URL 中的地图参数，避免跨档案恢复旧地图。
    writeUrlState({ project: id, map: null })
    setInitialMapId(null)
  }

  function exitMapsView() {
    setView("overview")
    setInitialMapId(null)
    writeUrlState({ map: null })
  }

  function saveProject(project: Project) {
    setProjects((current) => [project, ...current.filter(({ id }) => id !== project.id)])
    selectProject(project.id)
    setEditor(null)
  }

  return (
    <div className="min-h-svh">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-17 max-w-[1280px] items-center justify-between gap-4 px-5 sm:px-9">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground">
              <Layers3 className="size-4" aria-hidden />
            </span>
            <span className="text-[15px] font-semibold tracking-tight">战棋工作室</span>
          </div>
          <Button id="new-project" disabled={loading} onClick={() => setEditor("create")}><Plus />新建档案</Button>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] px-5 pb-16 pt-9 sm:px-9 sm:pt-12">
        {view === "maps" && selected ? (
          <MapWorkspace
            key={selected.id}
            project={selected}
            initialMapId={initialMapId}
            onExit={exitMapsView}
          />
        ) : view === "campaigns" && selected ? (
          <CampaignWorkspace key={selected.id} project={selected} onExit={exitMapsView} />
        ) : view === "assets" && selected ? (
          <>
            <Button variant="outline" size="sm" onClick={exitMapsView}>返回档案</Button>
            <AssetWorkspace key={selected.id} projectId={selected.id} />
          </>
        ) : (
          <>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-[36px]">游戏档案</h1>
            <p className="mt-2 text-sm text-muted-foreground">每个档案对应一个独立的战棋剧本。</p>

            <div className="mt-8 grid gap-5 md:grid-cols-[260px_minmax(0,1fr)]">
              <aside className="h-fit rounded-xl border bg-card p-3">
                <h2 className="px-2 pb-2 pt-1 text-xs font-medium text-muted-foreground">我的档案 · {projects.length}</h2>
                {loadError && (
                  <div className="px-2 py-2 text-sm" role="alert">
                    <p className="text-destructive">{loadError}</p>
                    <Button className="mt-2" variant="outline" size="sm" onClick={() => void refresh()}>重试</Button>
                  </div>
                )}
                {loading && <p className="px-2 py-2 text-sm text-muted-foreground" role="status">正在加载…</p>}
                {!loading && !loadError && projects.length === 0 && (
                  <p className="px-2 py-2 text-sm text-muted-foreground">暂无档案</p>
                )}
                <ul className="space-y-1">
                  {projects.map((project) => (
                    <li key={project.id}>
                      <button
                        type="button"
                        aria-current={selected?.id === project.id ? "true" : undefined}
                        onClick={() => selectProject(project.id)}
                        className={cn("flex w-full items-center justify-between gap-2 rounded-md border border-transparent px-2.5 py-2.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                          selected?.id === project.id && "border-border bg-accent font-medium text-accent-foreground")}
                      >
                        <span className="truncate">{project.name}</span>
                        {selected?.id === project.id && <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />}
                      </button>
                    </li>
                  ))}
                </ul>
              </aside>

              {selected ? (
                <section aria-labelledby="current-project" className="rounded-xl border bg-card px-5 py-6 sm:p-8">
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
                          {label === "关卡" ? (
                            <button
                              type="button"
                              onClick={() => {
                                selectProject(selected.id)
                                setView("campaigns")
                              }}
                              className="w-full rounded-lg border bg-background p-4 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                            >
                              <Icon className="mb-3 size-4 text-muted-foreground" aria-hidden />
                              <div className="text-sm font-medium">{label}</div>
                              <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
                              <p className="mt-2 text-xs font-medium text-primary">打开关卡工作区 →</p>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                selectProject(selected.id)
                                setView(label === "地图" ? "maps" : "assets")
                              }}
                              className="w-full rounded-lg border bg-background p-4 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                            >
                              <Icon className="mb-3 size-4 text-muted-foreground" aria-hidden />
                              <div className="text-sm font-medium">{label}</div>
                              <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
                              <p className="mt-2 text-xs font-medium text-primary">{label === "地图" ? "打开地图工作区 →" : "打开素材库 →"}</p>
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
              ) : (
                <section className="grid min-h-78 place-items-center rounded-xl border border-dashed bg-card px-6 py-10 text-center">
                  {!loading && !loadError && (
                    <div>
                      <div className="mx-auto mb-4 grid size-11 place-items-center rounded-lg bg-accent text-accent-foreground">
                        <Layers3 className="size-5" aria-hidden />
                      </div>
                      <h2 className="text-xl font-semibold">创建第一个游戏档案</h2>
                      <Button className="mt-5" variant="outline" onClick={() => setEditor("create")}>
                        <Plus />新建档案
                      </Button>
                    </div>
                  )}
                </section>
              )}
            </div>
            <div className="mt-5 grid gap-5">
              <Collaborators
                projectId={selected?.id}
                ownerId={selected?.ownerId}
                collaborators={selected?.collaborators}
                onCollaboratorsChanged={() => void refresh()}
              />
              {selected && <ReleaseHistory key={selected.id} projectId={selected.id} onOpenMapDraft={(mapId) => {
                setSelectedId(selected.id)
                writeUrlState({ project: selected.id, map: mapId })
                setInitialMapId(mapId)
                setView("maps")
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
            <label className="text-sm font-medium" htmlFor="project-name">档案名称</label>
            <Input id="project-name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={80} disabled={busy} />
          </div>
          <div className="grid gap-2">
            <label className="text-sm font-medium" htmlFor="project-description">简介（选填）</label>
            <textarea id="project-description" value={description} onChange={(event) => setDescription(event.target.value)}
              maxLength={280} rows={3} disabled={busy}
              className="rounded-md border border-input bg-background p-2.5 text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50" />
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
