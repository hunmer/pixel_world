// routes.mjs — 工作室路由纯函数：查询串 ⇄ 路由对象（无 DOM，node --test 可测）。
// URL 契约（向后兼容历史 ?project=&map= 深链）：
//   ?project=<档案ID>                          → 总览
//   ?project=<档案ID>&view=maps                → 地图工作区（列表）
//   ?project=<档案ID>&view=maps&map=<草稿ID>   → 地图工作区（打开草稿）
//   ?project=<档案ID>&view=assets|campaigns    → 素材/关卡工作区
// 规则：view 缺省或非法时按 map 是否存在推导（有 map → maps，否则总览）；
// map 仅在 maps 视图保留；overview 为默认视图，序列化时省略 view 参数。

export const ROUTE_VIEWS = ["overview", "maps", "assets", "campaigns"]
export const DEFAULT_VIEW = "overview"

function param(value) {
  const trimmed = typeof value === "string" ? value.trim() : ""
  return trimmed ? trimmed : null
}

/** 归一化路由：非法/缺省 view 按 map 推导；map 出了 maps 视图即丢弃。 */
export function canonicalRoute(partial) {
  const requested = typeof partial?.view === "string" ? partial.view : null
  const mapId = param(partial?.mapId)
  const view = ROUTE_VIEWS.includes(requested) ? requested : mapId ? "maps" : DEFAULT_VIEW
  return { view, projectId: param(partial?.projectId), mapId: view === "maps" ? mapId : null }
}

/** 解析查询串（含或不含前导 ? 均可）。 */
export function parseRoute(search) {
  const params = new URLSearchParams(search)
  return canonicalRoute({
    view: params.get("view"),
    projectId: params.get("project"),
    mapId: params.get("map"),
  })
}

/** 序列化为查询串（overview 省略 view；返回 "" 表示无参数）。 */
export function serializeRoute(partial) {
  const { view, projectId, mapId } = canonicalRoute(partial)
  const params = new URLSearchParams()
  if (projectId) params.set("project", projectId)
  if (view !== DEFAULT_VIEW) params.set("view", view)
  if (mapId) params.set("map", mapId)
  const query = params.toString()
  return query ? `?${query}` : ""
}

/** 按归一化结果比较两条路由是否等价。 */
export function routeEquals(a, b) {
  const left = canonicalRoute(a)
  const right = canonicalRoute(b)
  return left.view === right.view && left.projectId === right.projectId && left.mapId === right.mapId
}

/** 需要过导航守卫的跳转：切换视图或切换档案（会卸载/重挂工作区）。
 * 仅地图 id 变化不卸载工作区（打开/关闭草稿），不打断编辑。 */
export function switchesWorkspace(current, next) {
  const left = canonicalRoute(current)
  const right = canonicalRoute(next)
  return left.view !== right.view || left.projectId !== right.projectId
}
