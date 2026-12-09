import { studioFetch } from "../../studioFetch.mjs"
import { AssetApiError } from "./api.mjs"
// generationsClient.mjs — 素材生成任务 API 客户端纯逻辑（node --test 直接执行；
// tsc 走 generationsClient.d.mts 认类型）。形状对齐 server/generations.mjs
// registerGenerationRoutes：
//   POST /api/v1/projects/:projectId/assets/generations            → 201 {task}（kind/prompt/count 校验 400 带 path）
//   GET  /api/v1/projects/:projectId/assets/generations            → {tasks}（created_ms 倒序）
//   GET  /api/v1/projects/:projectId/assets/generations/:taskId    → {task} / 404
//   POST /api/v1/projects/:projectId/assets/generations/:taskId/retry → 202 {task} / 409 非 failed / 404
// 鉴权统一走 studioFetch（Bearer token，见 src/studioFetch.mjs）；测试注入 fetchImpl。

const BASE = "/api/v1/projects"
export const GENERATION_KINDS = ["terrain", "plant", "building", "character"]
export const GENERATION_MAX_PROMPT = 500
export const GENERATION_MAX_COUNT = 8

function generationsPath(projectId, taskId) {
  const base = `${BASE}/${encodeURIComponent(projectId)}/assets/generations`
  return taskId === undefined ? base : `${base}/${encodeURIComponent(taskId)}`
}

async function parseErrorPayload(response) {
  const text = await response.text().catch(() => "")
  if (!text) return {}
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed
  } catch {
    // 非 JSON 响应体按空处理
  }
  return {}
}

async function requestJson(path, init, fetchImpl) {
  let response
  try {
    response = await fetchImpl(path, init)
  } catch {
    throw new AssetApiError("网络请求失败，请确认开发服务正在运行。", 0)
  }
  if (!response.ok) {
    const payload = await parseErrorPayload(response)
    const message = typeof payload.error === "string" ? payload.error : `请求失败（HTTP ${response.status}）`
    throw new AssetApiError(message, response.status, typeof payload.path === "string" ? payload.path : undefined)
  }
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    throw new AssetApiError("服务返回了无法解析的内容。", response.status)
  }
}

/** 客户端提交前校验（与服务端一致，错误带 path 便于 UI 定位）。 */
export function validateGenerationRequest({ kind, prompt, count = 1 }) {
  if (!GENERATION_KINDS.includes(kind)) {
    return { error: `kind 必须是 ${GENERATION_KINDS.join(" / ")}`, path: "kind" }
  }
  const trimmed = typeof prompt === "string" ? prompt.trim() : ""
  if (!trimmed || trimmed.length > GENERATION_MAX_PROMPT) {
    return { error: `prompt 需要 1 至 ${GENERATION_MAX_PROMPT} 个字符`, path: "prompt" }
  }
  if (!Number.isInteger(count) || count < 1 || count > GENERATION_MAX_COUNT) {
    return { error: `count 必须是 1 到 ${GENERATION_MAX_COUNT} 的整数`, path: "count" }
  }
  return null
}

export function createGenerationsClient({ fetchImpl } = {}) {
  const doFetch = typeof fetchImpl === "function" ? fetchImpl : studioFetch
  return {
    /** 提交生成任务，返回队列中的 task（status=queued）。 */
    async submitGeneration(projectId, request) {
      const local = validateGenerationRequest(request ?? {})
      if (local) throw new AssetApiError(local.error, 400, local.path)
      const result = await requestJson(generationsPath(projectId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: request.kind,
          prompt: typeof request.prompt === "string" ? request.prompt.trim() : request.prompt,
          count: request.count ?? 1,
        }),
      }, doFetch)
      if (!result || typeof result.task !== "object" || result.task === null) {
        throw new AssetApiError("服务返回了无法解析的内容。", 0)
      }
      return result.task
    },
    /** 任务列表（新→旧）。 */
    async listGenerations(projectId) {
      const result = await requestJson(generationsPath(projectId), undefined, doFetch)
      return result && Array.isArray(result.tasks) ? result.tasks : []
    },
    /** 单个任务详情。 */
    async getGeneration(projectId, taskId) {
      const result = await requestJson(generationsPath(projectId, taskId), undefined, doFetch)
      return result?.task ?? null
    },
    /** 重试失败任务（服务端保留 seed，确定性适配器重试幂等）。 */
    async retryGeneration(projectId, taskId) {
      const result = await requestJson(`${generationsPath(projectId, taskId)}/retry`, {
        method: "POST",
      }, doFetch)
      if (!result || typeof result.task !== "object" || result.task === null) {
        throw new AssetApiError("服务返回了无法解析的内容。", 0)
      }
      return result.task
    },
  }
}

/** 任务是否处于终态（completed/failed 不再轮询）。 */
export function isTerminalStatus(status) {
  return status === "completed" || status === "failed"
}

/** 面板展示文案。 */
export function describeGenerationStatus(status) {
  if (status === "queued") return "排队中"
  if (status === "running") return "生成中"
  if (status === "completed") return "已完成"
  if (status === "failed") return "失败"
  return String(status ?? "未知")
}
