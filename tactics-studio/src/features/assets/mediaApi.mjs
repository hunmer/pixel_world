// mediaApi.mjs — 内置媒体目录 API 客户端纯逻辑（node --test 直接执行；
// tsc 走 mediaApi.d.mts 认类型）。形状对齐 server/media-library.mjs：
//   GET /api/v1/projects/:projectId/media[?category=&group=&q=] → {version, categories, files}
//   GET /api/v1/projects/:projectId/media/file/:mediaPath        → 字节流（ETag = sha256）
import { AssetApiError, requestJson } from "./api.mjs"

/** 拉取内置媒体目录（固定档案专属；普通档案 404 → 抛 AssetApiError）。 */
export async function listBuiltinMedia(projectId) {
  const result = await requestJson(`/api/v1/projects/${encodeURIComponent(projectId)}/media`)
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
