/**
 * releases/logic.mjs 的类型声明（tsc 经 .d.mts 认类型，Node 直接执行 .mjs）。
 * 传输形状对齐 server/releases.mjs：
 *   POST /api/v1/projects/:projectId/releases、GET /api/v1/catalog、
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

/** 发布端点：POST {base}/api/v1/projects/:projectId/releases。 */
export function releasesPath(baseUrl: string, projectId: string): string

/** 公共目录端点：GET {base}/api/v1/catalog。 */
export function catalogPath(baseUrl: string): string

/** 版本清单端点：GET {base}/api/v1/catalog/:projectId/releases/:version/manifest。 */
export function manifestPath(baseUrl: string, projectId: string, version: string | number): string

/** 发布前置校验结果：ok=false 时 reason 为面向用户的中文说明。 */
export interface PublishGate {
  ok: boolean
  reason?: string
}

/** 发布门禁：必须有地图与有效修订号，且 dirty（未保存修改）时禁止发布。 */
export function canPublish(options: { mapId?: string | null; revision?: number | null; dirty?: boolean }): PublishGate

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

/** 服务端返回的发布信封。 */
export interface PublishEnvelope {
  version: string
  release?: { mapId?: string; draftRevision?: number; createdAt?: string; manifest?: string }
  manifest?: ReleaseManifest
  validation?: { ok?: boolean; requires?: string[] }
}

/** 归一化后的发布结果：httpStatus 201 = 新发布，200 = 幂等命中已有版本。 */
export interface PublishResult {
  httpStatus: number
  version: string
  idempotent: boolean
  release: { mapId?: string; draftRevision?: number; createdAt?: string; manifest?: string }
  manifest: ReleaseManifest | null
  validation: { ok: boolean; requires: string[] }
}

/** POST /releases 响应归一化；version 缺失视为协议错误。 */
export function parsePublishResult(payload: unknown, httpStatus: number): PublishResult

/** 公共目录中的项目条目。 */
export interface CatalogProject {
  id: string
  name: string
  recommendedVersion: string | null
}

/** GET /api/v1/catalog 响应归一化。 */
export interface CatalogSummary {
  schemaVersion?: number
  serverId?: string
  projects: CatalogProject[]
}

/** GET /api/v1/catalog 响应归一化。 */
export function parseCatalog(payload: unknown): CatalogSummary

/** 版本清单 v1：entry 指向战场文档，files 携带内容寻址信息。 */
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
  /** 写权限端点（发布、推荐切换）的 Bearer token；local 模式留空。 */
  token?: string
  fetchImpl?: typeof fetch
}): {
  publishRelease(projectId: string, draft: { mapId: string; revision: number }): Promise<PublishResult>
  fetchCatalog(): Promise<CatalogSummary>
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

/** 版本历史条目：地图版本或战役版本（kind 区分，P5 验收点）。 */
export interface ReleaseHistoryEntry {
  version: string
  kind: "map" | "campaign"
  createdAt?: string
  /** 地图版本：来源草稿与修订。 */
  mapId?: string
  draftRevision?: number
  /** 战役版本：固化的关卡序列。 */
  levels?: Array<{
    levelId: string
    levelRevision?: number
    mapId: string
    mapRevision?: number
  }>
  levelCount?: number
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

/** 版本行摘要：类型标签（地图/战役）+ 一句话明细。 */
export function describeReleaseSummary(release: ReleaseHistoryEntry): {
  typeLabel: string
  detail: string
}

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
