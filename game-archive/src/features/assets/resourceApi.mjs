// resourceApi.mjs — 统一资源管理器 API 客户端纯逻辑（node --test 直接执行；
// tsc 走 resourceApi.d.mts 认类型）。形状对齐 server 资源路由
// （前缀 /api/v1/projects/:projectId/resources，字段名与服务端契约一字不差）：
//   GET    .../resources/tree        → {version, tree, classes: [{key, label, defaultInGame}]}
//   GET    .../resources/file?path=  → 字节流（img/audio/video src 直接用；&v=sha256 前 12 位防缓存）
//   POST   .../resources/folder      body {path}                      → 201 {entry}（已存在 409）
//   POST   .../resources/file?path=  body=原始字节，Content-Type=mime → 201/200 {entry}
//   PUT    .../resources/text        body {path, content}             → 201/200 {entry}
//   POST   .../resources/move        body {from, to}（to=目标目录）   → 200 {entry}（重名 409 / 移进自身子目录 400）
//   POST   .../resources/rename      body {path, name}                → 200 {entry}
//   DELETE .../resources/entry?path=                                  → 200 {deleted: true}
//   PATCH  .../resources/meta        body {path, class?, parentId?, inGame?} → 200 {entry}
// 错误形状 {error, field?}：非 2xx 经 requestJson 抛 AssetApiError（message 用返回的 error）。
import { AssetApiError, requestJson } from "./api.mjs"

const BASE = "/api/v1/projects"

function resourcesPath(projectId) {
  return `${BASE}/${encodeURIComponent(projectId)}/resources`
}

/** JSON 端点统一初始化（与 api.mjs requestJson 调用方一致：带 Content-Type）。 */
function jsonInit(method, payload) {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }
}

/** 拉取资源目录树（根目录节点 + 资源类定义列表）；响应形状非法时抛 AssetApiError。 */
export async function fetchResourceTree(projectId) {
  const result = await requestJson(`${resourcesPath(projectId)}/tree`)
  if (
    !result ||
    typeof result !== "object" ||
    !result.tree ||
    typeof result.tree !== "object" ||
    !Array.isArray(result.classes)
  ) {
    throw new AssetApiError("资源目录响应格式无效。", 0)
  }
  return result
}

/** 拉取单层目录列表（懒加载）；目录不存在（404）返回 null，其余错误抛 AssetApiError。 */
export async function fetchResourceDirListing(projectId, dir) {
  let result
  try {
    result = await requestJson(`${resourcesPath(projectId)}/tree?dir=${encodeURIComponent(dir)}`)
  } catch (error) {
    if (error instanceof AssetApiError && error.status === 404) return null
    throw error
  }
  if (
    !result ||
    typeof result !== "object" ||
    typeof result.dir !== "string" ||
    !Array.isArray(result.dirs) ||
    !Array.isArray(result.files) ||
    !Array.isArray(result.classes)
  ) {
    throw new AssetApiError("目录列表响应格式无效。", 0)
  }
  return result
}

/** 全库搜索（服务端递归项目根 + official 根，文件名子串，大小写不敏感）。 */
export async function searchResources(projectId, query) {
  const result = await requestJson(`${resourcesPath(projectId)}/search?q=${encodeURIComponent(query)}`)
  if (
    !result ||
    typeof result !== "object" ||
    typeof result.query !== "string" ||
    !Array.isArray(result.results) ||
    result.results.some((entry) => !entry || typeof entry !== "object" || typeof entry.path !== "string")
  ) {
    throw new AssetApiError("搜索响应格式无效。", 0)
  }
  return result
}

/** 资源文件字节地址（img/audio/video src 用；sha256 变化时查询参数自动失效缓存）。 */
export function resourceFileUrl(projectId, path, sha256) {
  const base = `${resourcesPath(projectId)}/file?path=${encodeURIComponent(path)}`
  return sha256 ? `${base}&v=${encodeURIComponent(sha256.slice(0, 12))}` : base
}

export async function fetchResourceWaveform(projectId, path, sha256, signal) {
  const params = new URLSearchParams({ path })
  if (sha256) params.set("v", sha256.slice(0, 12))
  const result = await requestJson(`${resourcesPath(projectId)}/waveform?${params}`, { signal })
  if (!Array.isArray(result?.peaks) || !result.peaks.length || !Number.isFinite(result.durationMs)) {
    throw new AssetApiError("音频波形数据响应格式无效。", 0)
  }
  return result
}

/** 新建文件夹（路径含名称）；已存在 → 409 AssetApiError。 */
export function createFolder(projectId, path) {
  return requestJson(`${resourcesPath(projectId)}/folder`, jsonInit("POST", { path }))
}

/** 上传/覆盖资源文件：body 是原始字节（非 JSON），Content-Type = mime。
 *  meta = 浏览器采集的媒体元数据（音视频宽高/时长），以 query 传给服务端落盘。 */
export function uploadResourceFile(projectId, path, bytes, mime, meta) {
  const extra = new URLSearchParams()
  if (meta?.width && meta?.height) {
    extra.set("width", String(meta.width))
    extra.set("height", String(meta.height))
  }
  if (meta?.duration) extra.set("duration", String(meta.duration))
  const suffix = extra.size > 0 ? `&${extra.toString()}` : ""
  return requestJson(`${resourcesPath(projectId)}/file?path=${encodeURIComponent(path)}${suffix}`, {
    method: "POST",
    headers: { "Content-Type": mime },
    body: bytes,
  })
}

/** 保存文本资源（整体替换内容），不存在则新建。 */
export function saveTextResource(projectId, path, content) {
  return requestJson(`${resourcesPath(projectId)}/text`, jsonInit("PUT", { path, content }))
}

/** 强制重新探测媒体元数据（后端完成：图片字节探测，音视频 ffprobe 解析）。 */
export function scanResourceMedia(projectId, path) {
  return requestJson(`${resourcesPath(projectId)}/scan-meta?path=${encodeURIComponent(path)}`, {
    method: "POST",
  })
}

/** 在系统资源管理器中定位文件/目录（Windows 选中文件；macOS open -R；Linux 打开所在目录）。 */
export function revealResource(projectId, path) {
  return requestJson(`${resourcesPath(projectId)}/reveal?path=${encodeURIComponent(path)}`, {
    method: "POST",
  })
}

/** 整库重扫媒体元数据（项目根 + 官方共享根的全部图片/音视频）。 */
export async function scanAllMedia(projectId) {
  const result = await requestJson(`${resourcesPath(projectId)}/scan-all`, { method: "POST" })
  if (
    !result ||
    typeof result !== "object" ||
    typeof result.ffprobeAvailable !== "boolean" ||
    ["scanned", "updated", "failed", "skipped"].some((key) => !Number.isInteger(result[key]) || result[key] < 0)
  ) {
    throw new AssetApiError("整库重扫响应格式无效。", 0)
  }
  return result
}

/** 移动文件或目录到目标目录（to = 目录路径，不含条目名）。 */
export function moveResource(projectId, from, to) {
  return requestJson(`${resourcesPath(projectId)}/move`, jsonInit("POST", { from, to }))
}

/** 重命名文件或目录（同目录内改名）。 */
export function renameResource(projectId, path, name) {
  return requestJson(`${resourcesPath(projectId)}/rename`, jsonInit("POST", { path, name }))
}

/** 删除文件或目录。 */
export function deleteResource(projectId, path) {
  return requestJson(`${resourcesPath(projectId)}/entry?path=${encodeURIComponent(path)}`, {
    method: "DELETE",
  })
}

/** 更新资源元数据（class / parentId / inGame 三态，均可选）。 */
export function patchResourceMeta(projectId, path, patch) {
  return requestJson(`${resourcesPath(projectId)}/meta`, jsonInit("PATCH", { path, ...patch }))
}
