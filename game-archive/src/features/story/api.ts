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

export interface StoryFlowNode {
  id: string
  kind: "chapter" | "scene" | "map" | "video"
  refId: string
  position: StoryPosition
}

export interface StoryFlow {
  id: string
  name: string
  nodes: StoryFlowNode[]
  edges: StoryEdgeDraft[]
  transitions?: Omit<StoryEdgeDraft, "from">[]
}

export interface StoryDocument {
  positions: Record<string, StoryPosition>
  edges: StoryEdgeDraft[]
  flows: StoryFlow[]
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
  /** 源章节指纹（sha256 前 16 位）：编辑章节/幕时回传做乐观锁，源被外部改动即 409。 */
  fingerprint: string
}

export interface StoryEnvelope {
  revision: number
  updatedAt: string | null
  document: StoryDocument
  source: StorySource
}

/** 原始章节 JSON（story/captions，未规范化）：含 speakers / lines / location / bgm 等全字段。 */
export interface StorySpeakerMeta {
  name?: string
  title?: string
  side?: string
  portrait?: string
  expression_sheet?: string
  color?: string
}

export const transitionLabels = {
  crossfade: "交叉淡化", fade_black: "淡出至黑", fade_white: "淡出至白",
  slide_left: "从左滑入", slide_right: "从右滑入",
}
export type BackgroundTransition = { type: keyof typeof transitionLabels; duration_ms: number }

export interface StoryLine {
  transition?: BackgroundTransition
  background?: string
  voice_slot?: string
  speaker?: string
  emotion?: string
  sfx?: string
  text?: string
}

export interface StorySceneSource {
  id: string
  title?: string
  trigger?: string
  location?: string
  bgm?: string
  lines?: StoryLine[]
  choices?: { id: string; label?: string; next_scene?: string; effects?: { next_chapter?: string } }[]
}

export interface StoryChapterSource {
  chapter_id?: string
  chapter_title?: string
  stage_name?: string
  speakers?: Record<string, StorySpeakerMeta>
  scenes: StorySceneSource[]
}

export class StoryApiError extends Error {
  readonly status: number
  readonly revision?: number
  readonly fingerprint?: string
  readonly path?: string

  constructor(message: string, status: number, details?: { revision?: number; fingerprint?: string; path?: string }) {
    super(message)
    this.name = "StoryApiError"
    this.status = status
    this.revision = details?.revision
    this.fingerprint = details?.fingerprint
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
    fingerprint: typeof payload.fingerprint === "string" ? payload.fingerprint : undefined,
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

/** 由本机服务启动 Godot，按已保存的版本试玩指定流程。 */
export async function playStoryFlow(projectId: string, revision: number, flowId: string, nodeId?: string): Promise<void> {
  await requestJson<unknown>(`${BASE}/${projectId}/story/play`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision, flowId, nodeId }),
  })
}

export function emptyStoryDocument(): StoryDocument {
  return { positions: {}, edges: [], flows: [] }
}

/** 编辑源章节标题/舞台名（fingerprint 乐观锁），成功返回新的源数据。 */
export function updateStoryChapter(
  projectId: string,
  chapterId: string,
  patch: { title: string; stageName?: string },
  fingerprint: string,
): Promise<{ source: StorySource }> {
  return requestJson<{ source: StorySource }>(`${BASE}/${projectId}/story/chapters/${encodeURIComponent(chapterId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fingerprint, ...patch }),
  })
}

/** 编辑源幕标题/触发器（fingerprint 乐观锁），成功返回新的源数据。 */
export function updateStoryScene(
  projectId: string,
  sceneId: string,
  patch: { title: string; trigger?: string },
  fingerprint: string,
): Promise<{ source: StorySource }> {
  return requestJson<{ source: StorySource }>(`${BASE}/${projectId}/story/scenes/${encodeURIComponent(sceneId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fingerprint, ...patch }),
  })
}

/** 按需读取章节详情（原始 JSON：台词 / 说话人 / 选项全字段）。 */
export function getStoryChapterSource(projectId: string, chapterId: string): Promise<{ chapter: StoryChapterSource }> {
  return requestJson<{ chapter: StoryChapterSource }>(
    `${BASE}/${projectId}/story/chapters/${encodeURIComponent(chapterId)}`,
  )
}

/** 导入本地章节 JSON 到项目源目录（同名覆盖；导入后源切换为项目目录），返回导入后的完整信封。 */
export function importStoryChapters(
  projectId: string,
  files: { name: string; text: string }[],
): Promise<StoryEnvelope & { imported: number }> {
  return requestJson<StoryEnvelope & { imported: number }>(`${BASE}/${projectId}/story/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ files }),
  })
}

export function setLineBackground(
  projectId: string, chapterId: string, sceneId: string, index: number, expectedLine: StoryLine, background: string | null,
  transition: BackgroundTransition | null,
) {
  return requestJson<void>(`${BASE}/${projectId}/story/chapters/${encodeURIComponent(chapterId)}/background`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sceneId, index, expectedLine, background, transition }),
  })
}
