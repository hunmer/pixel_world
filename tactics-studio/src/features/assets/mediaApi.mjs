// mediaApi.mjs — 内置媒体目录 API 客户端纯逻辑（node --test 直接执行；
// tsc 走 mediaApi.d.mts 认类型）。形状对齐 server/media-library.mjs：
//   GET /api/v1/projects/:projectId/media[?kind=&category=&group=&q=&limit=&offset=]
//     → {version, categories, files, total, offset, limit, hasMore, kindCounts, categoryCounts}
//   GET /api/v1/projects/:projectId/media/file/:mediaPath        → 字节流（ETag = sha256）
import { AssetApiError, requestJson } from "./api.mjs"

/**
 * 拉取内置媒体目录（固定档案专属；普通档案 404 → 抛 AssetApiError）。
 * options：{kind, category, group, q, limit, offset} 全部可选 —— 出现即透传给
 * 服务端过滤/分页；limit/offset 都不传 = 全量目录（旧调用方兼容，如首页展示）。
 * 分页时返回带 total/hasMore/kindCounts/categoryCounts。
 */
export async function listBuiltinMedia(projectId, options = {}) {
  const params = new URLSearchParams()
  if (options.kind) params.set("kind", options.kind)
  if (options.category) params.set("category", options.category)
  if (options.group) params.set("group", options.group)
  if (options.q) params.set("q", options.q)
  if (options.limit !== undefined) params.set("limit", String(options.limit))
  if (options.offset !== undefined) params.set("offset", String(options.offset))
  const query = params.toString()
  const result = await requestJson(
    `/api/v1/projects/${encodeURIComponent(projectId)}/media${query ? `?${query}` : ""}`,
  )
  if (!result || !Array.isArray(result.files)) {
    throw new AssetApiError("内置媒体目录响应格式无效。", 0)
  }
  return result
}

/** 内置媒体字节地址（img/audio src 用；sha256 变化时查询参数自动失效缓存）。 */
export function builtinMediaFileUrl(projectId, path, sha256) {
  const base = `/api/v1/projects/${encodeURIComponent(projectId)}/media/file/${encodeURIComponent(path)}`
  return sha256 ? `${base}?v=${encodeURIComponent(sha256.slice(0, 12))}` : base
}

// 内置媒体缩略图端点：网格/列表统一走这里拿小图（512 PNG 或原字节回退）。
export function builtinMediaThumbnailUrl(projectId, path, sha256) {
  const base = `/api/v1/projects/${encodeURIComponent(projectId)}/media/thumbnail/${encodeURIComponent(path)}`
  return sha256 ? `${base}?v=${encodeURIComponent(sha256.slice(0, 12))}` : base
}

/**
 * 拉取音频波形峰值数据（{version, peaks:number[], durationMs}）；
 * 无 ffmpeg/解码失败/非音频 → 404 抛 AssetApiError，调用方回退图标。
 */
export async function fetchAudioWaveform(projectId, path, sha256) {
  const url = `/api/v1/projects/${encodeURIComponent(projectId)}/media/waveform/${encodeURIComponent(path)}${sha256 ? `?v=${encodeURIComponent(sha256.slice(0, 12))}` : ""}`
  const result = await requestJson(url)
  if (!result || !Array.isArray(result.peaks) || !result.peaks.length || !Number.isFinite(result.durationMs)) {
    throw new AssetApiError("音频波形数据响应格式无效。", 0)
  }
  return result
}
