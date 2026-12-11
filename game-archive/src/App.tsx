// App.tsx — 工作室根组件。
// 职责：档案加载 / 切换 / 新建编辑、工作区路由与工作区退出守卫（地图 / 故事分支）的总装配。
// 渲染分支拆分：总览仪表盘在 HomeDashboard；设置页在 SettingsWorkspace；
// 工作区视图（地图 / 素材 / 关卡 / 故事分支）在 WorkspaceView——共用外壳 StudioShell 与顶栏 WorkspaceHeader。
import { useEffect, useRef, useState, type ReactNode } from "react"
import { HomeDashboard } from "./features/home/HomeDashboard"
import type { NavKey } from "./features/home/StudioShell"
import { buildWorkspaceBreadcrumbs } from "./features/projects/breadcrumbs"
import { ProjectDialog } from "./features/projects/ProjectDialog"
import { SettingsWorkspace } from "./features/projects/SettingsWorkspace"
import type { Project, StudioPanel } from "./features/projects/types"
import { useProjects } from "./features/projects/useProjects"
import { WorkspaceHeader } from "./features/projects/WorkspaceHeader"
import { WorkspaceView } from "./features/projects/WorkspaceView"
import { PluginRegistryProvider } from "./plugins/registry"
import { MAPS_VIEW_PLUGIN_ID } from "./plugins/viewRegistry"
import { useStudioRouter, type RouteView, type StudioRoute } from "./router/studioRouter"
import { useProjectConnection } from "./projectChanges"

export function App() {
  const { route, navigate, registerGuard } = useStudioRouter()
  const [editor, setEditor] = useState<"create" | Project | null>(null)
  // MapWorkspace 上报的当前地图名（编辑态工作区面包屑末项「… / 战旗地图编辑器 / 当前地图」）；
  // 列表态 / 关闭地图 / 工作区卸载时上报 null。
  const [mapTitle, setMapTitle] = useState<string | null>(null)
  // 总览内的次级面板（设置 = 协作 + 版本历史合并页）：不是路由视图，只存在本地状态。
  const [panel, setPanel] = useState<StudioPanel>("home")
  // 工作区注册的退出守卫（MapWorkspace 脏地图 / StoryWorkspace 脏连线）：
  // 由它弹确认，确认后才真正切换视图。
  const workspaceExitGuard = useRef<((next: string) => void) | null>(null)
  // 守卫确认后要跳转的目标路由；取消时随对话框关闭被下次导航覆盖。
  const pendingRoute = useRef<StudioRoute | null>(null)

  // 已确认/重置通道：直达总览，不再过守卫（MapWorkspace「返回总览」自带确认；
  // 令牌失效重置也不应被守卫拦住）。
  function exitToOverview() {
    navigate({ view: "overview" }, { force: true })
  }

  const { projects, setProjects, loading, loadError, refresh } = useProjects({
    // 令牌变更的重置重载：关编辑弹窗、回总览面板（加载由 hook 负责）。
    onReset: () => {
      setEditor(null)
      setPanel("home")
      exitToOverview()
    },
  })

  const selected = projects.find(({ id }) => id === route.projectId) ?? projects[0]
  useProjectConnection(selected?.id)

  // 路由级导航守卫：离开地图视图（切视图或切档案）交给 MapWorkspace 的退出守卫，
  // 离开故事分支视图交给 StoryWorkspace 的退出守卫，脏连线先弹确认；
  // navigate/popstate 触发的跳转都会先经过这里。
  useEffect(() => {
    return registerGuard((next, current) => {
      if ((current.view !== "maps" && current.view !== "story") || !workspaceExitGuard.current) return true
      pendingRoute.current = next
      // 守卫协议：目标为视图名；切档案用 __project__ 哨兵。
      workspaceExitGuard.current(current.projectId === next.projectId ? next.view : "__project__")
      return false
    })
  }, [registerGuard])

  function applySelectProject(id: string) {
    // 切档案权限交给 navigate 内的守卫；确认后 map/path 参数随归一化清除，避免跨档案恢复旧地图/旧目录。
    navigate({ projectId: id, mapId: null, path: null })
  }

  function selectProject(id: string) {
    if (id === selected?.id) return
    // 地图视图下切换档案先过退出守卫（navigate 内触发），避免静默丢弃未保存修改。
    applySelectProject(id)
  }

  // 工作区导航：URL（view 参数）记录当前工作区，刷新/后退/前进可恢复；
  // 离开地图视图时先交给 MapWorkspace 的退出守卫（navigate 内触发），
  // 未保存修改需经确认才能离开；离开后 map 参数随归一化自动清除。
  function switchView(next: RouteView) {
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
    if (target !== "__project__") navigate({ view: target as RouteView }, { force: true })
  }

  // 左侧导航与工作区入口共用同一切换逻辑：打开工作区时把默认选中的档案固定进 URL。
  function openWorkspace(next: RouteView) {
    if (selected) navigate({ projectId: selected.id, view: next })
    else switchView(next)
  }

  // 插件工作区打开通道（注入插件注册表；StudioNav / 总览工作区入口共用）：
  // 与 openWorkspace 同规则——URL 记录 view=plugin 深链（?view=plugin&plugin=<id>），
  // 离开地图视图仍先走 MapWorkspace 的退出守卫（navigate 内触发）。
  function openPlugin(pluginId: string) {
    if (!selected) return
    setPanel("home")
    if (pluginId === MAPS_VIEW_PLUGIN_ID) {
      openWorkspace("maps")
      return
    }
    navigate({ projectId: selected.id, view: "plugin", pluginId })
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

  // 各工作区 / 设置页共用的顶栏与面包屑：同一份渲染结果分发给当前分支。
  const workspaceHeader = (
    <WorkspaceHeader
      projects={projects}
      selected={selected}
      loading={loading}
      onSelect={selectProject}
      onCreate={openCreate}
      onEdit={setEditor}
    />
  )

  const workspaceBreadcrumbs = buildWorkspaceBreadcrumbs(panel, route, {
    navigate: handleNavigate,
    switchView,
    exitMapEditor: () =>
      workspaceExitGuard.current
        ? workspaceExitGuard.current("maps")
        : navigate({ view: "maps" }, { force: true }),
    mapTitle,
  })

  const dialog = editor && (
    <ProjectDialog project={editor === "create" ? null : editor} onClose={() => setEditor(null)} onSave={saveProject} />
  )

  // 渲染分支：设置页（独立于总览仪表盘，不复用总览布局）/ 工作区视图 / 总览仪表盘。
  // 三条分支统一包在插件注册表 Provider 里——StudioNav、总览工作区入口与
  // WorkspaceView 都要从注册表读取外部插件导航项与描述符。
  let content: ReactNode
  if (panel === "settings") {
    content = (
      <SettingsWorkspace
        selected={selected}
        header={workspaceHeader}
        breadcrumbs={workspaceBreadcrumbs}
        onNavigate={handleNavigate}
        onRefresh={() => void refresh()}
        onOpenMapDraft={(projectId, mapId) => navigate({ projectId, view: "maps", mapId })}
        onCreate={openCreate}
      />
    )
  } else if (selected && route.view !== "overview") {
    content = (
      <WorkspaceView
        selected={selected}
        view={route.view}
        mapId={route.mapId}
        pluginId={route.pluginId}
        assetId={route.assetId}
        assetPath={route.path ?? ""}
        onAssetPathChange={(path) => navigate({ path })}
        header={workspaceHeader}
        breadcrumbs={workspaceBreadcrumbs}
        onNavigate={handleNavigate}
        onExit={exitToOverview}
        onExitTo={completeGuardedNavigation}
        registerExitGuard={(guard) => { workspaceExitGuard.current = guard }}
        onMapTitle={setMapTitle}
      />
    )
  } else {
    // 总览仪表盘：Hero / 游戏与素材 / 右侧栏只在总览展示；设置页已在上方独立分支。
    content = (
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
    )
  }

  return (
    <PluginRegistryProvider
      projectId={selected?.id ?? null}
      openPlugin={openPlugin}
      activePluginId={route.view === "plugin" ? route.pluginId : null}
    >
      {content}
      {dialog}
    </PluginRegistryProvider>
  )
}
