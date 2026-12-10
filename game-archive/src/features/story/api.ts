// api.ts — 故事分支工作区 API 客户端：读取章节数据 + 保存连线文档（乐观锁 revision）。
import { studioFetch } from "../../studioFetch.mjs"

const BASE = "/api/v1/projects"

export interface StoryPosition {
  x: number
  y: number
}

export interface StoryEdgeDraft {
  id: string
  from: string
  to: string
  label?: string
}

export interface StoryDocument {
  positions: Record<string, StoryPosition>
  edges: StoryEdgeDraft[]
}

export interface StoryChoice {
  id: string
  label: string | null
  nextScene: string | null
  nextChapter: string | null
}

export interface StoryScene {
  id: string
  title: string | null
  trigger: string | null
  lineCount: number
  choices: StoryChoice[]
}

export interface StoryChapter {
  id: string
  title: string | null
  stageName: string | null
  file: string
  scenes: StoryScene[]
}

export type StoryDerivedEdgeKind = "sequence" | "choice" | "route"

export interface StoryDerivedEdge {
  id: string
  from: string
  to: string
  kind: StoryDerivedEdgeKind
  label: string | null
}

export interface StorySource {
  root: string
  chapters: StoryChapter[]
  derivedEdges: StoryDerivedEdge[]
}

export interface StoryEnvelope {
  revision: number
  updatedAt: string | null
  document: StoryDocument
  source: StorySource
}

export class StoryApiError extends Error {
  readonly status: number
  readonly revision?: number
  readonly path?: string

  constructor(message: string, status: number, details?: { revision?: number; path?: string }) {
    super(message)
    this.name = "StoryApiError"
    this.status = status
    this.revision = details?.revision
    this.path = details?.path
  }
}

async function parseErrorPayload(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text().catch(() => "")
  if (!text) return {}
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // 忽略非 JSON 响应体
  }
  return {}
}

async function raiseApiError(response: Response): Promise<never> {
  const payload = await parseErrorPayload(response)
  const message = typeof payload.error === "string" ? payload.error : `请求失败（HTTP ${response.status}）`
  throw new StoryApiError(message, response.status, {
    revision: typeof payload.revision === "number" ? payload.revision : undefined,
    path: typeof payload.path === "string" ? payload.path : undefined,
  })
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await studioFetch(path, init)
  } catch {
    throw new StoryApiError("网络请求失败，请确认开发服务正在运行。", 0)
  }
  if (!response.ok) await raiseApiError(response)
  const text = await response.text()
  if (!text) return null as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new StoryApiError("服务返回了无法解析的内容。", response.status)
  }
}

/** 读取故事分支数据：章节数据（服务端实时读盘）+ 派生连线 + 已保存的连线文档。 */
export function getStory(projectId: string): Promise<StoryEnvelope> {
  return requestJson<StoryEnvelope>(`${BASE}/${projectId}/story`)
}

/** 保存连线文档（revision 乐观锁；首次保存用 GET 返回的 revision=0）。 */
export function saveStory(projectId: string, revision: number, document: StoryDocument): Promise<StoryEnvelope> {
  return requestJson<StoryEnvelope>(`${BASE}/${projectId}/story`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision, document }),
  })
}

export function emptyStoryDocument(): StoryDocument {
  return { positions: {}, edges: [] }
}
