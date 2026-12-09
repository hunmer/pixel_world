// WorkspaceView.tsx — 工作区路由视图：按 view 装配地图 / 素材 / 素材编辑 / 关卡工作区。
// 外壳（StudioShell + StudioNav + 顶栏 + 面包屑）由本组件渲染；导航与守卫通道由 App 注入。
import type { ReactNode } from "react"
import { AssetEditorWorkspace } from "@/features/assets/AssetEditorWorkspace"
import { AssetWorkspace } from "@/features/assets/AssetWorkspace"
import { CampaignWorkspace } from "@/features/campaigns/CampaignWorkspace"
import { StudioNav, StudioShell, type NavKey, type StudioBreadcrumb } from "@/features/home/StudioShell"
import { MapWorkspace } from "@/features/maps/MapWorkspace"
import type { RouteView } from "@/router/studioRouter"
import type { Project } from "./types"

/** 工作区视图键：路由视图去掉 overview（overview 由 App 直接渲染总览仪表盘）。 */
export type WorkspaceKey = Exclude<RouteView, "overview">

interface WorkspaceViewProps {
  selected: Project
  view: WorkspaceKey
  /** 打开地图的初始 id（URL 恢复 / 版本历史草稿）。 */
  mapId: string | null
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
  /** MapWorkspace 退出守卫确认后的放行通道（回列表 / 切视图 / 切档案）。 */
  onExitTo: (target: string) => void
  /** 注册 / 注销 MapWorkspace 的退出守卫（脏地图确认）。 */
  registerExitGuard: (guard: ((next: string) => void) | null) => void
}

export function WorkspaceView({ selected, view, mapId, assetId, assetPath, onAssetPathChange, header, breadcrumbs, onNavigate, onExit, onExitTo, registerExitGuard }: WorkspaceViewProps) {
  return (
    <StudioShell
      variant="workspace"
      nav={<StudioNav active={view} onSelect={onNavigate} />}
      header={header}
      breadcrumbs={breadcrumbs}
    >
      {view === "maps" ? (
        <MapWorkspace
          key={selected.id}
          project={selected}
          initialMapId={mapId}
          onExit={onExit}
          onExitTo={onExitTo}
          registerExitGuard={registerExitGuard}
        />
      ) : view === "campaigns" ? (
        <CampaignWorkspace key={selected.id} project={selected} onExit={onExit} />
      ) : view === "asset-editor" ? (
        <AssetEditorWorkspace key={selected.id} projectId={selected.id} assetId={assetId} />
      ) : (
        <AssetWorkspace key={selected.id} projectId={selected.id} path={assetPath} onPathChange={onAssetPathChange} />
      )}
    </StudioShell>
  )
}
