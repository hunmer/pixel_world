/**
 * resourceApi.mjs 的类型声明（模式同 mediaApi.d.mts：tsc 经本声明认类型，
 * Node --test 直接执行 .mjs，组件经本模块消费）。
 */

/** 资源类定义（GET tree 响应的 classes 数组项）。 */
export interface ResourceClassDef {
  /** 类键（文件节点 class 字段的取值域）。 */
  key: string
  /** 中文标签。 */
  label: string
  /** 该类文件的默认游戏内容标志（文件 inGame=null 时生效）。 */
  defaultInGame: boolean
}

/** 目录节点（根节点 name=""、path=""）。 */
export interface ResourceDirNode {
  name: string
  /** 相对资源根的 POSIX 路径；根为空串。 */
  path: string
  type: "dir"
  /** 官方预置资源（全局共享，改动影响所有项目）。 */
  official: boolean
  children: ResourceNode[]
}

/** 文件节点。inGame 三态：true/false = 覆盖类默认；null = 跟随类默认。 */
export interface ResourceFileNode {
  name: string
  path: string
  type: "file"
  official: boolean
  id: string
  class: string
  label: string
  /** 指向其他文件节点 id 或 null（父子引用，如表情→角色）。 */
  parentId: string | null
  inGame: boolean | null
  /** 生效的游戏内容标志 = inGame 覆盖值 ?? 类默认值。 */
  effectiveInGame: boolean
  mime: string
  bytes: number
  sha256: string
  updatedAt: string
  /** 图片像素宽高（入库时探测存进索引；非图片/探测失败为 null）。 */
  width: number | null
  height: number | null
}

export type ResourceNode = ResourceDirNode | ResourceFileNode

/** GET tree 的完整响应。 */
export interface ResourceTreeResponse {
  version: number
  tree: ResourceDirNode
  classes: ResourceClassDef[]
}

export function fetchResourceTree(projectId: string): Promise<ResourceTreeResponse>
export function resourceFileUrl(projectId: string, path: string, sha256?: string): string
export function createFolder(projectId: string, path: string): Promise<{ entry: ResourceNode }>
export function uploadResourceFile(
  projectId: string,
  path: string,
  bytes: ArrayBuffer,
  mime: string,
): Promise<{ entry: ResourceFileNode }>
export function saveTextResource(
  projectId: string,
  path: string,
  content: string,
): Promise<{ entry: ResourceFileNode }>
export function moveResource(
  projectId: string,
  from: string,
  to: string,
): Promise<{ entry: ResourceNode }>
export function renameResource(
  projectId: string,
  path: string,
  name: string,
): Promise<{ entry: ResourceNode }>
export function deleteResource(
  projectId: string,
  path: string,
): Promise<{ deleted: boolean }>
export function patchResourceMeta(
  projectId: string,
  path: string,
  patch: { class?: string; parentId?: string | null; inGame?: boolean | null },
): Promise<{ entry: ResourceFileNode }>
