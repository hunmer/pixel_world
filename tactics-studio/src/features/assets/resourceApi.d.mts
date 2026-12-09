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
  /** 图片像素宽高（入库时探测存进索引；非图片/探测失败为 null；视频宽高来自浏览器采集）。 */
  width: number | null
  height: number | null
  /** 音视频时长（秒，上传时浏览器解码器采集；非音视频为 null）。 */
  duration: number | null
  /** 可选描述：用户编辑的素材说明文字，未填写为 null。 */
  description: string | null
}

export type ResourceNode = ResourceDirNode | ResourceFileNode

/** GET tree 的完整响应。 */
export interface ResourceTreeResponse {
  version: number
  tree: ResourceDirNode
  classes: ResourceClassDef[]
}

export function fetchResourceTree(projectId: string): Promise<ResourceTreeResponse>

/** 单层目录列表里的目录条目（懒加载用）。 */
export interface ResourceDirEntry {
  name: string
  /** 完整虚拟路径（根为空串；官方资源 official/ 前缀）。 */
  path: string
  official: boolean
  /** 子目录里还有目录或文件（跳过索引文件）才为 true。 */
  hasChildren: boolean
}

/** GET tree?dir= 的单层目录列表响应。 */
export interface ResourceDirListing {
  version: number
  dir: string
  classes: ResourceClassDef[]
  dirs: ResourceDirEntry[]
  files: ResourceFileNode[]
}

/** 拉取单层目录列表；目录不存在（404）返回 null。 */
export function fetchResourceDirListing(projectId: string, dir: string): Promise<ResourceDirListing | null>

/** 搜索结果里的目录条目（只用于跳转定位，不带 children/hasChildren）。 */
export interface ResourceSearchDirEntry {
  name: string
  path: string
  type: "dir"
  official: boolean
}

/** 搜索结果条目：文件为完整 ResourceFileNode，目录为定位条目。 */
export type ResourceSearchEntry = ResourceFileNode | ResourceSearchDirEntry

/** GET search?q= 的全库搜索响应。 */
export interface ResourceSearchResponse {
  version: number
  query: string
  results: ResourceSearchEntry[]
}

/** 全库搜索（服务端递归项目根 + official 根，文件名子串，大小写不敏感）。 */
export function searchResources(projectId: string, query: string): Promise<ResourceSearchResponse>

/** POST scan-all 的整库重扫统计。 */
export interface ScanAllMediaResult {
  version: number
  /** ffprobe 是否可用（缺席时音视频被跳过）。 */
  ffprobeAvailable: boolean
  /** 实际完成探测的媒体文件数。 */
  scanned: number
  /** 宽高/时长发生变化的文件数。 */
  updated: number
  /** 探测失败（文件损坏等）保留旧值的文件数。 */
  failed: number
  /** ffprobe 缺席被跳过的音视频数。 */
  skipped: number
}

/** 整库重扫媒体元数据（项目根 + 官方共享根的全部图片/音视频）。 */
export function scanAllMedia(projectId: string): Promise<ScanAllMediaResult>
export function resourceFileUrl(projectId: string, path: string, sha256?: string): string
export function fetchResourceWaveform(projectId: string, path: string, sha256?: string, signal?: AbortSignal): Promise<import("./mediaApi.mjs").AudioWaveformData>
export function createFolder(projectId: string, path: string): Promise<{ entry: ResourceNode }>
export function uploadResourceFile(
  projectId: string,
  path: string,
  bytes: ArrayBuffer,
  mime: string,
  meta?: { width?: number; height?: number; duration?: number },
): Promise<{ entry: ResourceFileNode }>
export function saveTextResource(
  projectId: string,
  path: string,
  content: string,
): Promise<{ entry: ResourceFileNode }>
/** 强制重新探测媒体元数据（后端完成：图片字节探测，音视频 ffprobe 解析）。 */
export function scanResourceMedia(projectId: string, path: string): Promise<{ entry: ResourceFileNode }>
export function revealResource(projectId: string, path: string): Promise<void>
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
  patch: { class?: string; parentId?: string | null; inGame?: boolean | null; description?: string | null },
): Promise<{ entry: ResourceFileNode }>
