// routes.d.mts — 工作室路由纯函数类型声明（对照 routes.mjs）。

export type RouteView = "overview" | "maps" | "assets" | "campaigns" | "story" | "asset-editor" | "plugin"

export interface StudioRoute {
  view: RouteView
  projectId: string | null
  mapId: string | null
  assetId: string | null
  /** 素材工作区资源目录深链（仅 assets 视图保留；斜杠分隔，如 folder1/folder2）。 */
  path: string | null
  /** 外部编辑器插件 id（仅 plugin 视图保留；经 /api/v1/editor-plugins 注册表解析）。 */
  pluginId: string | null
}

export const ROUTE_VIEWS: readonly RouteView[]
export const DEFAULT_VIEW: RouteView

/** 归一化路由：非法/缺省 view 按 map/asset/plugin 推导；map 出了 maps 视图、asset 出了 asset-editor 视图、path 出了 assets 视图、plugin 出了 plugin 视图即丢弃。 */
export function canonicalRoute(route: Partial<StudioRoute>): StudioRoute
/** 解析查询串（含或不含前导 ? 均可）。 */
export function parseRoute(search: string): StudioRoute
/** 序列化为查询串（overview 省略 view；返回 "" 表示无参数）。 */
export function serializeRoute(route: Partial<StudioRoute>): string
/** 按归一化结果比较两条路由是否等价。 */
export function routeEquals(a: Partial<StudioRoute>, b: Partial<StudioRoute>): boolean
/** 需要过导航守卫的跳转：切换视图或切换档案（会卸载/重挂工作区）。 */
export function switchesWorkspace(current: Partial<StudioRoute>, next: Partial<StudioRoute>): boolean
