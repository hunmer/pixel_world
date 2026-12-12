// routes.mjs — 工作室路由纯函数：查询串 ⇄ 路由对象（无 DOM，node --test 可测）。
// URL 契约（向后兼容历史 ?project=&map= 深链）：
//   ?project=<档案ID>                                        → 总览
//   ?project=<档案ID>&view=maps                              → 地图工作区（列表）
//   ?project=<档案ID>&view=maps&map=<草稿ID>                 → 地图工作区（打开草稿）
//   ?project=<档案ID>&view=assets                            → 素材工作区
//   ?project=<档案ID>&view=story                             → 故事分支工作区（ReactFlow 连线）
//   ?project=<档案ID>&view=assets&path=folder1/folder2       → 素材工作区（资源目录深链）
//   ?project=<档案ID>&view=asset-editor                      → 素材编辑工作区（未选择）
//   ?project=<档案ID>&view=asset-editor&asset=<素材ID>       → 素材编辑工作区（打开素材）
//   ?project=<档案ID>&view=plugin&plugin=<插件ID>            → 外部编辑器插件工作区（iframe）
// 规则：view 缺省或非法时按 map/asset/plugin 是否存在推导（有 map → maps，
// 有 asset → asset-editor，有 plugin → plugin，否则总览）；历史 view=campaigns
// 归一到 maps（关卡并入地图工作区，一个地图就是一个关卡）；map 仅在 maps 视图保留、
// asset 仅在 asset-editor 视图保留、path 仅在 assets 视图保留、plugin 仅在 plugin
// 视图保留；overview 为默认视图，序列化时省略 view 参数。

export const ROUTE_VIEWS = ["overview", "maps", "assets", "story", "asset-editor", "plugin"]
export const DEFAULT_VIEW = "overview"

// 历史视图别名：老深链/收藏夹里的 view 值 → 现行视图（关卡工作台已并入地图工作区）。
const LEGACY_VIEW_ALIASES = { campaigns: "maps" }

function param(value) {
  const trimmed = typeof value === "string" ? value.trim() : ""
  return trimmed ? trimmed : null
}

/** 归一化路由：非法/缺省 view 按 map/asset/plugin 推导；map 出了 maps 视图、asset 出了
 * asset-editor 视图、path 出了 assets 视图、plugin 出了 plugin 视图即丢弃。 */
export function canonicalRoute(partial) {
  const requested = typeof partial?.view === "string" ? partial.view : null
  const aliased = (requested !== null && LEGACY_VIEW_ALIASES[requested]) || requested
  const mapId = param(partial?.mapId)
  const assetId = param(partial?.assetId)
  const path = param(partial?.path)
  const pluginId = param(partial?.pluginId)
  const view = ROUTE_VIEWS.includes(aliased)
    ? aliased
    : mapId
      ? "maps"
      : assetId
        ? "asset-editor"
        : pluginId
          ? "plugin"
          : DEFAULT_VIEW
  return {
    view,
    projectId: param(partial?.projectId),
    mapId: view === "maps" ? mapId : null,
    assetId: view === "asset-editor" ? assetId : null,
    path: view === "assets" ? path : null,
    pluginId: view === "plugin" ? pluginId : null,
  }
}

/** 解析查询串（含或不含前导 ? 均可）。 */
export function parseRoute(search) {
  const params = new URLSearchParams(search)
  return canonicalRoute({
    view: params.get("view"),
    projectId: params.get("project"),
    mapId: params.get("map"),
    assetId: params.get("asset"),
    path: params.get("path"),
    pluginId: params.get("plugin"),
  })
}

/** 序列化为查询串（overview 省略 view；返回 "" 表示无参数）。 */
export function serializeRoute(partial) {
  const { view, projectId, mapId, assetId, path, pluginId } = canonicalRoute(partial)
  const params = new URLSearchParams()
  if (projectId) params.set("project", projectId)
  if (view !== DEFAULT_VIEW) params.set("view", view)
  if (mapId) params.set("map", mapId)
  if (assetId) params.set("asset", assetId)
  if (path) params.set("path", path)
  if (pluginId) params.set("plugin", pluginId)
  const query = params.toString()
  return query ? `?${query}` : ""
}

/** 按归一化结果比较两条路由是否等价。 */
export function routeEquals(a, b) {
  const left = canonicalRoute(a)
  const right = canonicalRoute(b)
  return (
    left.view === right.view &&
    left.projectId === right.projectId &&
    left.mapId === right.mapId &&
    left.assetId === right.assetId &&
    left.path === right.path &&
    left.pluginId === right.pluginId
  )
}

/** 需要过导航守卫的跳转：切换视图或切换档案（会卸载/重挂工作区）。
 * 仅地图/素材/插件 id 变化不卸载工作区（打开/关闭草稿、切换编辑素材、切换插件），不打断编辑。 */
export function switchesWorkspace(current, next) {
  const left = canonicalRoute(current)
  const right = canonicalRoute(next)
  return left.view !== right.view || left.projectId !== right.projectId
}
