// types.ts — 档案（Project）域共享类型。
// Project 是档案 API 实体，列表 / 新建 / 编辑与各工作区共用；
// StudioPanel 是 App 内总览面板的本地面板状态。

/** 游戏档案：档案列表、新建 / 编辑对话框与各工作区的共享实体。 */
export type Project = {
  id: string
  name: string
  description: string
  createdAt: string
  updatedAt: string
  ownerId?: string | null
  collaborators?: string[]
}

/** 总览内的本地面板状态：home = 总览仪表盘；settings = 独立设置页（协作 + 版本历史）。 */
export type StudioPanel = "home" | "settings"
