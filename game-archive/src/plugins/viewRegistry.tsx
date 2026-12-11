// viewRegistry.tsx — 插件注册表的视图组装：内置描述符（含视图组件）在这里统一声明。
// 本模块是注册表侧唯一 import 具体工作区组件的地方——WorkspaceView 只经注册表
// 装配（不再直接 import MapWorkspace）；地图实现仍在原目录，仅装配方式收敛。
import { MapWorkspace } from "@/features/maps/MapWorkspace"
import type { BuiltinPluginView, PluginDescriptor } from "./types"

/** view=maps 路由对应的内置插件 id（沿用旧 URL / 地图深链 / 历史与退出守卫行为）。 */
export const MAPS_VIEW_PLUGIN_ID = "srpg-map"
export const MAPS_VIEW_PLUGIN_LABEL = "战旗地图编辑器"

/** srpg-map 插件视图：窄接口装配 MapWorkspace，行为与原先直接渲染完全一致。 */
const srpgMapView: BuiltinPluginView = function SrpgMapView({ project, mapId, onExit, onExitTo, registerExitGuard, onMapTitle }) {
  return (
    <MapWorkspace
      project={project}
      initialMapId={mapId}
      onExit={onExit}
      onExitTo={onExitTo}
      registerExitGuard={registerExitGuard}
      onMapTitle={onMapTitle}
    />
  )
}

/** 内置插件注册表（固定顺序；外部清单里同名 id 会被「内置优先」规则丢弃）。 */
export const BUILTIN_PLUGINS: PluginDescriptor[] = [
  { id: MAPS_VIEW_PLUGIN_ID, label: MAPS_VIEW_PLUGIN_LABEL, kind: "builtin", Component: srpgMapView },
]

/** 内置插件 id 列表（外部清单合并时的冲突哨兵）。 */
export const BUILTIN_PLUGIN_IDS: string[] = BUILTIN_PLUGINS.map((plugin) => plugin.id)
