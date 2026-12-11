// types.ts — 编辑器插件注册表共享类型。
// 契约：内置插件以窄接口（BuiltinPluginViewProps）进程内装配；外部插件以沙箱
// iframe 嵌入（同站 /api/v1/editor-plugins/<id>/files/... 入口）。注册表不感知
// 具体工作区实现（MapWorkspace 等只在 viewRegistry 适配层出现）。
import type { ComponentType } from "react"
import type { Project } from "@/features/projects/types"

/** 内置插件视图统一入口参数：与 MapWorkspace 对外契约同形的窄接口。 */
export interface BuiltinPluginViewProps {
  /** 当前档案（App 解析的 selected）。 */
  project: Project
  /** 打开地图的初始 id（URL 恢复 / 版本历史草稿）。 */
  mapId: string | null
  /** 「返回总览」：已确认通道，直达总览不过守卫。 */
  onExit: () => void
  /** 退出守卫确认后的放行通道（回列表 / 切视图 / 切档案）。 */
  onExitTo?: (target: string) => void
  /** 注册 / 注销退出守卫（脏地图确认）。 */
  registerExitGuard?: (guard: ((next: string) => void) | null) => void
  /** 编辑态地图名上报（App 层面包屑末项）：进入地图→文档名；关闭/卸载→null。 */
  onMapTitle?: (title: string | null) => void
}

/** 内置插件视图组件（由 viewRegistry 适配层提供）。 */
export type BuiltinPluginView = ComponentType<BuiltinPluginViewProps>

/** 插件来源：内置（进程内组件）或外部（沙箱 iframe）。 */
export type PluginKind = "builtin" | "external"

/** 注册表条目：导航 / 面包屑用 label；内置带 Component，外部带 entryUrl。 */
export interface PluginDescriptor {
  /** 插件 id：^[a-z][a-z0-9-]*$（与路由 plugin 参数、服务端目录名共用契约）。 */
  id: string
  /** 展示名（导航 title / 面包屑 / iframe title 共用；内置 srpg-map = 战旗地图编辑器）。 */
  label: string
  kind: PluginKind
  /** 外部插件入口（同站 /api/v1/editor-plugins/<id>/files/...，注册表归一化时已校验）。 */
  entryUrl?: string
  /** 内置插件视图组件（kind=builtin 时存在）。 */
  Component?: BuiltinPluginView
}

/** 导航用插件条目（外部插件；内置工作区已有固定导航项，不重复出现）。 */
export interface PluginNavItem {
  id: string
  label: string
}
