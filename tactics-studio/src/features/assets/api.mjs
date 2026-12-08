import { studioFetch } from "../../studioFetch.mjs"
// api.mjs — 素材档案 API 客户端纯逻辑（node --test 直接执行；tsc 走 api.d.mts 认类型，
// features 内部经 api.ts 类型化门面消费，模式同 features/releases）。
// 形状对齐 server/assets.mjs registerAssetRoutes：
//   GET  /api/v1/projects/:projectId/assets[?kind=]      → {library}
//   GET  /api/v1/projects/:projectId/assets/:assetId      → {asset}
//   PUT  /api/v1/projects/:projectId/assets/:assetId      → 201/200 {asset, library}
//   POST /api/v1/projects/:projectId/assets/:assetId/blob → {asset, format}（原始字节 + 图片 MIME）
//   GET  /api/v1/projects/:projectId/assets/:assetId/blob → 字节流（ETag = sha256）
//   POST /api/v1/projects/:projectId/assets/validate-references → {ok, errors, checked}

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

export async function getAsset(projectId, assetId) {
  const result = await requestJson(assetsPath(projectId, assetId))
  return result.asset
}

/** 创建或整体替换描述符（按稳定 ID upsert）：不存在返回 201，存在返回 200。 */
export async function putAsset(projectId, assetId, descriptor) {
  return requestJson(assetsPath(projectId, assetId), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(descriptor),
  })
}

/** 上传/替换图像字节：Content-Type 必须是图片 MIME；X-Asset-SHA256 做端到端校验。 */
export async function uploadAssetBlob(projectId, assetId, bytes, options) {
  const headers = { "Content-Type": options.contentType }
  if (options.sha256) headers["X-Asset-SHA256"] = options.sha256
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

// 缩略图端点：页面网格/列表统一从这里拿小图（512 PNG 或原图回退）。
// ?v= 与 blob 端点同语义：字节替换后 sha256 变化强制刷新缓存。
export function assetThumbnailUrl(projectId, assetId, sha256) {
  const base = `${assetsPath(projectId, assetId)}/thumbnail`
  return sha256 ? `${base}?v=${encodeURIComponent(sha256.slice(0, 12))}` : base
}

/** 校验战场/地图文档引用的素材是否存在于当前项目素材库。 */
export async function validateReferences(projectId, document) {
  return requestJson(`${assetsPath(projectId)}/validate-references`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ document }),
  })
}
