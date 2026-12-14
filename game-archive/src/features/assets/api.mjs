import { studioFetch } from "../../studioFetch.mjs"
// api.mjs — 素材档案 API 客户端纯逻辑（node --test 直接执行；tsc 走 api.d.mts 认类型，
// features 内部经 api.ts 类型化门面消费，模式同 features/releases）。
// 形状对齐 server/assets.mjs registerAssetRoutes：
//   GET  /api/v1/projects/:projectId/assets[?kind=][&limit=&offset=] → {library, total, offset, limit, hasMore}
//   GET  /api/v1/projects/:projectId/assets/:assetId      → {asset}
//   PUT  /api/v1/projects/:projectId/assets/:assetId      → 201/200 {asset, library}
//   POST /api/v1/projects/:projectId/assets/:assetId/blob → {asset, format}（原始字节 + 图片 MIME）
//   GET  /api/v1/projects/:projectId/assets/:assetId/blob → 字节流（ETag = sha256）
//   POST /api/v1/projects/:projectId/assets/validate-references → {ok, errors, checked}
//   POST /api/v1/projects/:projectId/assets/:assetId/godot-preview → 204（无响应体；
//   body = {document: 当前完整描述符}，服务端用临时快照启动 Godot 演出，不落盘档案）

const BASE = "/api/v1/projects"

export class AssetApiError extends Error {
  constructor(message, status, path) {
    super(message)
    this.name = "AssetApiError"
    this.status = status
    this.path = path
  }
}

async function parseErrorPayload(response) {
  const text = await response.text().catch(() => "")
  if (!text) return {}
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed
  } catch {
    // 忽略非 JSON 响应体
  }
  return {}
}

async function raiseApiError(response) {
  const payload = await parseErrorPayload(response)
  const message = typeof payload.error === "string" ? payload.error : `请求失败（HTTP ${response.status}）`
  throw new AssetApiError(message, response.status, typeof payload.path === "string" ? payload.path : undefined)
}

export async function requestJson(path, init) {
  let response
  try {
    response = await studioFetch(path, init)
  } catch {
    throw new AssetApiError("网络请求失败，请确认开发服务正在运行。", 0)
  }
  if (!response.ok) await raiseApiError(response)
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    throw new AssetApiError("服务返回了无法解析的内容。", response.status)
  }
}

export function assetsPath(projectId, assetId) {
  const base = `${BASE}/${encodeURIComponent(projectId)}/assets`
  return assetId === undefined ? base : `${base}/${encodeURIComponent(assetId)}`
}

export async function listAssets(projectId, kind) {
  const query = kind ? `?kind=${encodeURIComponent(kind)}` : ""
  const result = await requestJson(`${assetsPath(projectId)}${query}`)
  return (result && result.library) || { assets: [] }
}

/**
 * 渐进式分页列表：服务端 ?limit=&offset= 切片，响应带 {total, offset, limit, hasMore}。
 * kind 可选过滤；limit 缺省 60。返回 {assets, total, offset, limit, hasMore}。
 */
export async function listAssetsPage(projectId, options = {}) {
  const params = new URLSearchParams()
  if (options.kind) params.set("kind", options.kind)
  params.set("limit", String(options.limit ?? 60))
  params.set("offset", String(options.offset ?? 0))
  const result = await requestJson(`${assetsPath(projectId)}?${params}`)
  const library = (result && result.library) || { assets: [] }
  return {
    assets: library.assets ?? [],
    total: (result && result.total) ?? library.assets.length ?? 0,
    offset: (result && result.offset) ?? 0,
    limit: (result && result.limit) ?? null,
    hasMore: (result && result.hasMore) ?? false,
  }
}

export async function getAsset(projectId, assetId) {
  const result = await requestJson(assetsPath(projectId, assetId))
  return result.asset
}

/** 创建或整体替换描述符（按稳定 ID upsert）：不存在返回 201，存在返回 200。 */
export async function putAsset(projectId, assetId, descriptor, options = {}) {
  const headers = { "Content-Type": "application/json" }
  if (options.createOnly) headers["If-None-Match"] = "*"
  return requestJson(assetsPath(projectId, assetId), {
    method: "PUT",
    headers,
    body: JSON.stringify(descriptor),
  })
}

/** 删除素材档案（仅 library 条目；blob 与引用的资源文件不动）。 */
export async function deleteAsset(projectId, assetId) {
  return requestJson(assetsPath(projectId, assetId), { method: "DELETE" })
}

/** 在 Godot 中测试场景或特效（临时快照，不写入档案）：POST {document}。
 *  204 = 已启动（无响应体）；400/404/415/503 返回 {error}。 */
export const previewEffectInGodot = previewAssetInGodot
export async function previewAssetInGodot(projectId, assetId, document) {
  return requestJson(`${assetsPath(projectId, assetId)}/godot-preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ document }),
  })
}

/** 上传/替换素材字节（图像或文本）：Content-Type 必须是白名单 MIME（图片四种或
 *  text/plain / text/markdown，且须匹配素材 kind）；X-Asset-SHA256 做端到端校验。 */
export async function uploadAssetBlob(projectId, assetId, bytes, options) {
  const headers = { "Content-Type": options.contentType }
  if (options.sha256) headers["X-Asset-SHA256"] = options.sha256
  if (options.previousSha256 !== undefined) headers["X-Asset-Previous-SHA256"] = options.previousSha256
  return requestJson(`${assetsPath(projectId, assetId)}/blob`, {
    method: "POST",
    headers,
    body: bytes,
  })
}

/** 素材字节地址（img src 用；sha256 变化时查询参数自动失效缓存）。 */
export function assetBlobUrl(projectId, assetId, sha256) {
  const base = `${assetsPath(projectId, assetId)}/blob`
  return sha256 ? `${base}?v=${encodeURIComponent(sha256.slice(0, 12))}` : base
}

/** 上传无损 PNG 角色法线图；X-Asset-SHA256 与旧 sha 用于字节校验和并发保护。 */
export async function uploadNormalMapBlob(projectId, assetId, bytes, options) {
  const headers = { "Content-Type": options.contentType }
  if (options.sha256) headers["X-Asset-SHA256"] = options.sha256
  if (options.previousSha256 !== undefined) headers["X-Asset-Previous-SHA256"] = options.previousSha256
  return requestJson(`${assetsPath(projectId, assetId)}/normal-map/blob`, {
    method: "POST",
    headers,
    body: bytes,
  })
}

/** 角色法线图字节地址（sha256 变化时查询参数自动失效缓存）。 */
export function normalMapBlobUrl(projectId, assetId, sha256) {
  const base = `${assetsPath(projectId, assetId)}/normal-map/blob`
  return sha256 ? `${base}?v=${encodeURIComponent(sha256.slice(0, 12))}` : base
}

// 缩略图端点：页面网格/列表统一从这里拿小图（512 PNG 或原图回退）。
// ?v= 与 blob 端点同语义：字节替换后 sha256 变化强制刷新缓存。
export function assetThumbnailUrl(projectId, assetId, sha256) {
  const base = `${assetsPath(projectId, assetId)}/thumbnail`
  return sha256 ? `${base}?v=${encodeURIComponent(sha256.slice(0, 12))}` : base
}

// ---- 角色档案子资源：头像 / 三视图 / 表情 / 语音 --------------------------------
// slot 形如 "avatar" | "turnaround" | "expression/<key>" | "voice/<key>"（见
// descriptor.mjs 的 profileSlotId/parseProfileSlotId），与服务端 /profile/.../blob 路由对应。

export async function uploadProfileBlob(projectId, assetId, slot, bytes, options) {
  const headers = { "Content-Type": options.contentType }
  if (options.sha256) headers["X-Asset-SHA256"] = options.sha256
  return requestJson(`${profileBlobPath(projectId, assetId, slot)}`, {
    method: "POST",
    headers,
    body: bytes,
  })
}

/** 档案子资源字节地址（img/audio src 用；sha256 变化时查询参数自动失效缓存）。 */
export function profileBlobUrl(projectId, assetId, slot, sha256) {
  const base = profileBlobPath(projectId, assetId, slot)
  return sha256 ? `${base}?v=${encodeURIComponent(sha256.slice(0, 12))}` : base
}

function profileBlobPath(projectId, assetId, slot) {
  if (slot === "avatar") {
    return `${assetsPath(projectId, assetId)}/profile/avatar/blob`
  }
  if (slot === "turnaround") {
    return `${assetsPath(projectId, assetId)}/profile/turnaround/blob`
  }
  const slash = slot.indexOf("/")
  const kind = slash > 0 ? slot.slice(0, slash) : ""
  const key = slash > 0 ? slot.slice(slash + 1) : ""
  if ((kind === "expression" || kind === "voice") && key !== "") {
    return `${assetsPath(projectId, assetId)}/profile/${kind === "expression" ? "expressions" : "voices"}/${encodeURIComponent(key)}/blob`
  }
  throw new AssetApiError(`非法档案槽位 ${slot}`, 0, "slot")
}

/** 校验战场/地图文档引用的素材是否存在于当前项目素材库。 */
export async function validateReferences(projectId, document) {
  return requestJson(`${assetsPath(projectId)}/validate-references`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ document }),
  })
}
