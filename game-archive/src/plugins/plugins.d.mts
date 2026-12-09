// plugins.d.mts — 编辑器插件注册表纯函数类型声明（对照 plugins.mjs）。

/** 插件 id 契约：小写字母开头，其后为小写字母 / 数字 / 连字符。 */
export const PLUGIN_ID_PATTERN: RegExp

/** 外部插件条目（清单归一化后）：entryUrl 已通过同站契约校验。 */
export interface ExternalPluginEntry {
  id: string
  label: string
  entryUrl: string
}

export interface PluginEntryStatus {
  ok: boolean
  reason?: string
  path?: string
}

/** 插件 id 契约校验（与路由 plugin 参数共用）。 */
export function isValidPluginId(id: unknown): boolean

/** 校验外部插件 entryUrl：同站且路径符合 /api/v1/editor-plugins/<id>/files/ 契约。 */
export function pluginEntryStatus(entryUrl: unknown, pluginId: unknown, origin: string, projectId?: string | null): PluginEntryStatus

/** 装配外部插件 iframe src（追加 projectId / pluginId 查询参数；不附加 token）；
 * entryUrl 不符契约 → null。 */
export function pluginIframeSrc(
  entryUrl: string,
  pluginId: string,
  options: { origin: string; projectId?: string | null },
): string | null

export interface RejectedPlugin {
  id: string | null
  label: string | null
  reason: string
}

export interface NormalizedExternalPlugins {
  plugins: ExternalPluginEntry[]
  rejected: RejectedPlugin[]
  error: string | null
}

/** 归一化外部插件清单负载：逐条校验，内置 id 冲突与外部重复 id 丢弃（取首个），
 * payload 形状不符 → error。 */
export function normalizeExternalPlugins(
  payload: unknown,
  options: { origin: string; builtinIds?: readonly string[]; projectId?: string | null },
): NormalizedExternalPlugins
