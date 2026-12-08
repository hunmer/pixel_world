/**
 * releases/logic.mjs 的类型声明（tsc 经 .d.mts 认类型，Node 直接执行 .mjs）。
 * 传输形状对齐 server/releases.mjs：
 *   GET /api/v1/projects/:projectId/releases、
 *   GET /api/v1/catalog/:projectId/releases/:version/manifest。
 */

/** 发布 API 错误：status 0 表示网络失败；revision/path 来自服务端错误体。 */
export class ReleaseApiError extends Error {
  /** HTTP 状态码；0 = 请求未到达服务。 */
  status: number
  /** 409 冲突时服务端当前的草稿修订号。 */
  revision?: number
  /** 400 校验失败时的字段定位。 */
  path?: string
  constructor(message: string, status: number, details?: { revision?: number; path?: string })
}

/** baseUrl 规范化：空白 → ""（同源相对路径）；其余 trim 并去尾部斜杠。 */
export function normalizeBaseUrl(baseUrl: string | null | undefined): string

/** 版本清单端点：GET {base}/api/v1/catalog/:projectId/releases/:version/manifest。 */
export function manifestPath(baseUrl: string, projectId: string, version: string | number): string

/** 服务端错误体 { error, revision?, path? } → ReleaseApiError。 */
export function errorFromPayload(status: number, payload: unknown): ReleaseApiError

/** 错误的面板展示结构：message 主文案；detail 为补充定位（可 undefined）。 */
export interface ReleaseErrorDetail {
  message: string
  detail?: string
  /** HTTP 状态码（ReleaseApiError 时携带；网络失败为 0，普通 Error 无此字段）。 */
  status?: number
}

/** 错误 → 展示结构：字段 path / 服务端修订 / 网络失败排查提示归一进 detail。 */
export function releaseErrorDetail(error: unknown): ReleaseErrorDetail

/** 版本清单 v1：entry 指向战役文档，files 携带内容寻址信息。 */
export interface ReleaseManifest {
  schemaVersion?: number
  projectId?: string
  version?: string
  draftRevision?: number
  requires: string[]
  entry: { kind?: string; path?: string }
  files: Array<{ path: string; sha256: string; size?: number; mediaType?: string }>
}

/** manifest 响应归一化：非对象输入返回 null（区别于协议失败）。 */
export function parseManifest(payload: unknown): ReleaseManifest | null

/** 可注入 fetch 的发布客户端；fetchImpl 缺省用 globalThis.fetch。 */
export function createReleasesClient(options?: {
  baseUrl?: string
  /** 切换推荐版本的 Bearer token；local 模式留空。 */
  token?: string
  fetchImpl?: typeof fetch
}): {
  fetchManifest(projectId: string, version: string | number): Promise<ReleaseManifest>
  /** P5：版本历史（公开只读）。 */
  listReleases(projectId: string): Promise<ReleaseHistory>
  /** P5：推荐版本指针切换（写权限）。 */
  setRecommended(projectId: string, version: string): Promise<RecommendedResult>
}

// ---------------------------------------------------------------------------
// P5 版本历史与协作的类型声明。

/** 版本历史端点：GET {base}/api/v1/projects/:projectId/releases。 */
export function historyPath(baseUrl: string, projectId: string): string

/** 推荐指针端点：PUT {base}/api/v1/projects/:projectId/recommended。 */
export function recommendedPath(baseUrl: string, projectId: string): string

/** 会话端点：GET {base}/api/v1/session。 */
export function sessionPath(baseUrl: string): string

/** 账号注册端点：POST {base}/api/v1/users。 */
export function usersPath(baseUrl: string): string

/** 协作者端点：PUT {base}/api/v1/projects/:projectId/collaborators。 */
export function collaboratorsPath(baseUrl: string, projectId: string): string

/** 档案认领端点：POST {base}/api/v1/projects/:projectId/claim。 */
export function claimPath(baseUrl: string, projectId: string): string

/** UUID 口径校验（对齐 server/app.mjs isUUID：v4、大小写不敏感）。 */
export function isValidUuid(value: unknown): value is string

/** 战役版本历史条目。 */
export interface ReleaseHistoryEntry {
  version: string
  createdAt?: string
  /** 固化的关卡序列。 */
  levels: Array<{
    levelId: string
    levelRevision?: number
    mapId: string
    mapRevision?: number
  }>
  levelCount: number
}

/** GET /projects/:id/releases 响应归一化。 */
export interface ReleaseHistory {
  projectId: string
  recommendedVersion: string | null
  releases: ReleaseHistoryEntry[]
}

export function parseReleaseHistory(payload: unknown): ReleaseHistory

/** 展示排序：版本号数字倒序（最新在前）。 */
export function sortReleasesNewestFirst(releases: ReleaseHistoryEntry[]): ReleaseHistoryEntry[]

/** GET /api/v1/session 响应归一化。 */
export interface SessionSummary {
  mode: "local" | "accounts"
  user: { id: string; name: string } | null
}

export function parseSession(payload: unknown): SessionSummary

/** POST /api/v1/users 响应归一化：token 仅此一次返回。 */
export interface RegisteredUser {
  id: string
  name: string
  token: string
}

export function parseRegisteredUser(payload: unknown): RegisteredUser

/** PUT /projects/:id/collaborators 响应归一化。 */
export interface CollaboratorsResult {
  projectId: string
  collaborators: string[]
}

export function parseCollaboratorsResult(payload: unknown): CollaboratorsResult

/** PUT /projects/:id/recommended 响应归一化：previous 为切换前的指针。 */
export interface RecommendedResult {
  projectId: string
  recommendedVersion: string
  previous: string | null
}

/** P5 协作客户端：token 由调用方持久化（建议 localStorage），按 token 重建客户端。 */
export function createAccessClient(options?: {
  baseUrl?: string
  token?: string
  fetchImpl?: typeof fetch
}): {
  fetchSession(): Promise<SessionSummary>
  registerUser(name: string): Promise<RegisteredUser>
  claimProject(projectId: string): Promise<object>
  putCollaborators(projectId: string, userIds: string[]): Promise<CollaboratorsResult>
}
