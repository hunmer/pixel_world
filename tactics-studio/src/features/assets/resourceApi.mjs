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

/** 资源文件字节地址（img/audio/video src 用；sha256 变化时查询参数自动失效缓存）。 */
export function resourceFileUrl(projectId, path, sha256) {
  const base = `${resourcesPath(projectId)}/file?path=${encodeURIComponent(path)}`
  return sha256 ? `${base}&v=${encodeURIComponent(sha256.slice(0, 12))}` : base
}

/** 新建文件夹（路径含名称）；已存在 → 409 AssetApiError。 */
export function createFolder(projectId, path) {
  return requestJson(`${resourcesPath(projectId)}/folder`, jsonInit("POST", { path }))
}

/** 上传/覆盖资源文件：body 是原始字节（非 JSON），Content-Type = mime。 */
export function uploadResourceFile(projectId, path, bytes, mime) {
  return requestJson(`${resourcesPath(projectId)}/file?path=${encodeURIComponent(path)}`, {
    method: "POST",
    headers: { "Content-Type": mime },
    body: bytes,
  })
}

/** 保存文本资源（整体替换内容），不存在则新建。 */
export function saveTextResource(projectId, path, content) {
  return requestJson(`${resourcesPath(projectId)}/text`, jsonInit("PUT", { path, content }))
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
