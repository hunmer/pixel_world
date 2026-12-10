// breadcrumbs.ts — 工作区顶栏面包屑构造（纯函数）。
// 规则：总览为根、末项为当前位置（不可点）；其余可点跳转。
// 「总览」与左侧导航同一条守卫链（脏地图先确认再离开）；
// 地图编辑态的「地图」直接调 MapWorkspace 注册的退出守卫回列表。
import type { NavKey, StudioBreadcrumb } from "@/features/home/StudioShell"
import { MAPS_VIEW_PLUGIN_LABEL } from "@/plugins/viewRegistry"
import type { RouteView, StudioRoute } from "@/router/studioRouter"
import type { StudioPanel } from "./types"

export interface BreadcrumbActions {
  /** 左侧导航统一入口（总览 / 设置 / 工作区共用守卫链）。 */
  navigate: (key: NavKey) => void
  /** 按视图名切换工作区（navigate 内触发守卫）。 */
  switchView: (view: RouteView) => void
  /** 地图编辑态回列表：有守卫走守卫确认，无守卫 force 直跳。 */
  exitMapEditor: () => void
}

export function buildWorkspaceBreadcrumbs(
  panel: StudioPanel,
  route: StudioRoute,
  actions: BreadcrumbActions,
): StudioBreadcrumb[] {
  const home = { label: "总览", onClick: () => actions.navigate("home") }
  if (panel === "settings") return [home, { label: "设置" }]
  switch (route.view) {
    case "maps":
      return route.mapId
        ? [
            home,
            { label: MAPS_VIEW_PLUGIN_LABEL, onClick: actions.exitMapEditor },
          ]
        : [home, { label: MAPS_VIEW_PLUGIN_LABEL }]
    case "asset-editor":
      return [home, { label: "素材", onClick: () => actions.switchView("assets") }, { label: "素材编辑" }]
    case "assets":
      return [home, { label: "素材" }]
    case "campaigns":
      return [home, { label: "关卡" }]
    case "story":
      return [home, { label: "故事分支" }]
    default:
      return [home]
  }
}

/** 插件视图（view=plugin）面包屑：名称来自注册表（label 为 null 时回退「插件」）。
 * 「总览」与左侧导航同一条守卫链；末项（当前插件）不可点。 */
export function buildPluginBreadcrumbs(
  pluginLabel: string | null,
  onHome: (key: NavKey) => void,
): StudioBreadcrumb[] {
  return [
    { label: "总览", onClick: () => onHome("home") },
    { label: pluginLabel ?? "插件" },
  ]
}
