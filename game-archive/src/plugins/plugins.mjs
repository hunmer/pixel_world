// plugins.mjs — 编辑器插件注册表纯函数：插件 id 契约、外部 entryUrl 同站校验、
// iframe src 装配与外部清单归一化（无 DOM，node --test 可测）。
// 外部清单契约（GET /api/v1/editor-plugins → {plugins:[{id,label,entryUrl}]}）：
//   - id：小写字母开头，其后为小写字母 / 数字 / 连字符（^[a-z][a-z0-9-]*$）；
//   - label：非空字符串（导航 / iframe 标题显示名）；
//   - entryUrl：同站 /api/v1/editor-plugins/<id>/files/... 路径（相对或绝对同源 URL），
//     路径中的 <id> 必须与插件 id 一致；跨站 / 异协议 / 路径不符一律拒绝。

export const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9-]*$/

/** entryUrl 路径契约：/api/v1/editor-plugins/<id>/files/...（<id> 须与插件 id 一致）。 */
const PLUGIN_FILES_PATTERN = /^\/api\/v1\/editor-plugins\/(?:projects\/([\da-fA-F-]{36})\/[\da-f]{64}\/)?([a-z][a-z0-9-]*)\/files\//

/** 插件 id 契约：小写字母开头 + 数字/连字符（与路由 plugin 参数共用）。 */
export function isValidPluginId(id) {
  return typeof id === "string" && PLUGIN_ID_PATTERN.test(id)
}

/** 校验外部插件 entryUrl：同站（与 origin 完全一致）且路径符合
 * /api/v1/editor-plugins/<id>/files/ 契约。entryUrl 可为相对路径（按 origin 解析）
 * 或绝对同源 URL；跨站、异协议、路径不符即拒绝（ok:false + reason）。 */
export function pluginEntryStatus(entryUrl, pluginId, origin, projectId = null) {
  if (typeof origin !== "string" || origin.trim() === "") return { ok: false, reason: "origin-missing" }
  if (!isValidPluginId(pluginId)) return { ok: false, reason: "plugin-id-invalid" }
  if (typeof entryUrl !== "string" || entryUrl.trim() === "") return { ok: false, reason: "entry-empty" }
  let url
  try {
    url = new URL(entryUrl, origin)
  } catch {
    return { ok: false, reason: "entry-parse" }
  }
  if (url.origin !== origin) return { ok: false, reason: "entry-cross-origin" }
  const match = PLUGIN_FILES_PATTERN.exec(url.pathname)
  if (!match) return { ok: false, reason: "entry-not-plugin-files" }
  if (match[2] !== pluginId) return { ok: false, reason: "entry-plugin-mismatch" }
  if (match[1] && match[1] !== projectId) return { ok: false, reason: "entry-project-mismatch" }
  return { ok: true, path: url.pathname }
}

/** 装配外部插件 iframe src：先按契约校验 entryUrl，通过后追加查询参数
 * projectId（当前档案，覆盖同名旧值）与 pluginId；其余已有查询参数原样保留。
 * 绝不附加访问 token。entryUrl 不符契约 → null（调用方渲染不可用态）。 */
export function pluginIframeSrc(entryUrl, pluginId, options) {
  const origin = typeof options?.origin === "string" ? options.origin : ""
  const status = pluginEntryStatus(entryUrl, pluginId, origin, options?.projectId)
  if (!status.ok) return null
  const url = new URL(entryUrl, origin)
  const projectId = typeof options?.projectId === "string" ? options.projectId.trim() : ""
  if (projectId) url.searchParams.set("projectId", projectId)
  url.searchParams.set("pluginId", pluginId)
  return `${url.pathname}${url.search}${url.hash}`
}

/** 归一化外部插件清单（服务端 GET /api/v1/editor-plugins 的 JSON 负载）：
 * 逐条校验 id / label / entryUrl；与内置插件 id 冲突的外部条目丢弃（内置优先，
 * 如 srpg-map）；外部清单内重复 id 取首个。payload 形状不符 → error
 * （调用方按清单加载失败处理），其余逐条拒绝仅记录 reason 不影响合法条目。 */
export function normalizeExternalPlugins(payload, options) {
  const origin = typeof options?.origin === "string" ? options.origin : ""
  const builtinIds = Array.isArray(options?.builtinIds) ? options.builtinIds : []
  if (origin.trim() === "") return { plugins: [], rejected: [], error: "插件清单缺少站点 origin。" }
  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload) ||
    !Array.isArray(payload.plugins)
  ) {
    return { plugins: [], rejected: [], error: "插件清单格式不符：应为 {plugins:[{id,label,entryUrl}]}。" }
  }
  const plugins = []
  const rejected = []
  const seen = new Set(builtinIds)
  for (const raw of payload.plugins) {
    const id = typeof raw?.id === "string" ? raw.id : null
    const label = typeof raw?.label === "string" ? raw.label.trim() : ""
    const entryUrl = typeof raw?.entryUrl === "string" ? raw.entryUrl : null
    const status = pluginEntryStatus(entryUrl, id, origin, options?.projectId)
    const reason = !isValidPluginId(id)
      ? "id-invalid"
      : seen.has(id)
        ? "duplicate"
        : label === ""
          ? "label-empty"
          : status.ok
            ? null
            : status.reason
    if (reason !== null) {
      rejected.push({ id: isValidPluginId(id) ? id : null, label: label === "" ? null : label, reason })
      continue
    }
    seen.add(id)
    plugins.push({ id, label, entryUrl })
  }
  return { plugins, rejected, error: null }
}
