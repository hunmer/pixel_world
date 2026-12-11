// WorkspaceView.tsx — 工作区路由视图：按 view 装配地图 / 素材 / 素材编辑 / 关卡 / 故事分支 / 插件工作区。
// 外壳（StudioShell + StudioNav + 顶栏 + 面包屑）由本组件渲染；导航与守卫通道由 App 注入。
// 地图与插件视图都经插件注册表装配（view=maps → 内置 srpg-map「战旗地图编辑器」；
// view=plugin → 外部沙箱插件）：本文件不再直接 import MapWorkspace。
import type { ReactNode } from "react"
import { AssetEditorWorkspace } from "@/features/assets/AssetEditorWorkspace"
import { AssetWorkspace } from "@/features/assets/AssetWorkspace"
import { CampaignWorkspace } from "@/features/campaigns/CampaignWorkspace"
import { StoryWorkspace } from "@/features/story/StoryWorkspace"
import { StudioNav, StudioShell, type NavKey, type StudioBreadcrumb } from "@/features/home/StudioShell"
import { buildPluginBreadcrumbs } from "./breadcrumbs"
import { PluginWorkspace } from "@/plugins/PluginWorkspace"
import { usePluginRegistry } from "@/plugins/registry"
import { MAPS_VIEW_PLUGIN_ID } from "@/plugins/viewRegistry"
import type { RouteView } from "@/router/studioRouter"
import type { Project } from "./types"

/** 工作区视图键：路由视图去掉 overview（overview 由 App 直接渲染总览仪表盘）。 */
export type WorkspaceKey = Exclude<RouteView, "overview">

interface WorkspaceViewProps {
  selected: Project
  view: WorkspaceKey
  /** 打开地图的初始 id（URL 恢复 / 版本历史草稿）。 */
  mapId: string | null
  /** 插件视图（view=plugin）目标插件 id（URL plugin 参数恢复）。 */
  pluginId: string | null
  /** 素材编辑视图的目标素材 id。 */
  assetId: string | null
  /** 素材工作区当前资源目录（URL path 参数恢复；斜杠分隔）。 */
  assetPath: string
  /** 素材目录切换 → 同步回 URL 深链。 */
  onAssetPathChange: (path: string) => void
  /** 各工作区 / 设置页共用的顶栏（档案切换 + 新建）。 */
  header: ReactNode
  /** 顶栏面包屑（总览 → … → 当前位置）。 */
  breadcrumbs: StudioBreadcrumb[]
  /** 左侧导航统一入口。 */
  onNavigate: (key: NavKey) => void
  /** MapWorkspace「返回总览」：已确认通道，直达总览不过守卫。 */
  onExit: () => void
  /** 工作区（MapWorkspace / StoryWorkspace）退出守卫确认后的放行通道（回列表 / 切视图 / 切档案）。 */
  onExitTo: (target: string) => void
  /** 注册 / 注销工作区的退出守卫（脏地图 / 脏故事连线确认）。 */
  registerExitGuard: (guard: ((next: string) => void) | null) => void
  /** MapWorkspace 编辑态地图名上报（App 层面包屑末项「… / 战旗地图编辑器 / 当前地图」）：进入地图→文档名；关闭/卸载→null。 */
  onMapTitle?: (title: string | null) => void
}

export function WorkspaceView({ selected, view, mapId, pluginId, assetId, assetPath, onAssetPathChange, header, breadcrumbs, onNavigate, onExit, onExitTo, registerExitGuard, onMapTitle }: WorkspaceViewProps) {
  const { resolve } = usePluginRegistry()
  // 插件视图面包屑：末项名称来自注册表（外部插件 label），其余视图沿用 App 传入的面包屑。
  const effectiveBreadcrumbs =
    view === "plugin"
      ? buildPluginBreadcrumbs(pluginId !== null ? resolve(pluginId)?.label ?? null : null, onNavigate)
      : breadcrumbs

  return (
    <StudioShell
      variant="workspace"
      nav={<StudioNav active={view} onSelect={onNavigate} />}
      header={header}
      breadcrumbs={effectiveBreadcrumbs}
    >
      {view === "maps" || view === "plugin" ? (
        <PluginWorkspace
          key={selected.id}
          project={selected}
          pluginId={view === "maps" ? MAPS_VIEW_PLUGIN_ID : pluginId}
          mapId={mapId}
          onExit={onExit}
          onExitTo={onExitTo}
          registerExitGuard={registerExitGuard}
          onMapTitle={onMapTitle}
        />
      ) : view === "campaigns" ? (
        <CampaignWorkspace key={selected.id} project={selected} onExit={onExit} />
      ) : view === "story" ? (
        <StoryWorkspace
          key={selected.id}
          project={selected}
          onExitTo={onExitTo}
          registerExitGuard={registerExitGuard}
        />
      ) : view === "asset-editor" ? (
        <AssetEditorWorkspace key={selected.id} projectId={selected.id} assetId={assetId} />
      ) : (
        <AssetWorkspace key={selected.id} projectId={selected.id} path={assetPath} onPathChange={onAssetPathChange} />
      )}
    </StudioShell>
  )
}
