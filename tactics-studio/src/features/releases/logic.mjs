// releases/logic.mjs — P2 发布功能的纯逻辑核心（无 React、无 DOM 依赖，可在 Node 直接测试）。
// 传输接口对齐 plans/tactics-studio-execution-plan.md §4 与 server/releases.mjs 实现：
//   POST /api/v1/projects/:projectId/releases                  → 201 新发布 / 200 幂等命中
//     请求体 { mapId, revision }，响应 { version, release, manifest, validation }
//   GET  /api/v1/catalog                                       → { schemaVersion, serverId, projects }
//   GET  /api/v1/catalog/:projectId/releases/:version/manifest → 不可变版本清单 v1
// P5 扩展（对齐 server/releases.mjs + server/app.mjs + server/access.mjs）：
//   GET  /api/v1/projects/:projectId/releases      → { projectId, recommendedVersion, releases[] }
//   PUT  /api/v1/projects/:projectId/recommended   → { projectId, recommendedVersion, previous }
//   GET  /api/v1/session                           → { mode, user | null }
//   POST /api/v1/users                             → 201 { id, name, token }（仅账号模式）
//   PUT  /api/v1/projects/:id/collaborators        → { projectId, collaborators[] }（全量替换，仅作者）
//   POST /api/v1/projects/:id/claim                → { project }（迁移档案先到先得）
// baseUrl 为空串表示同源（相对路径请求，走 vite 代理或同域部署）；非空时去掉尾部斜杠后拼接。

export class ReleaseApiError extends Error {
  constructor(message, status, details = {}) {
    super(message)
    this.name = "ReleaseApiError"
    this.status = status
    this.revision = typeof details.revision === "number" ? details.revision : undefined
    this.path = typeof details.path === "string" ? details.path : undefined
  }
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// baseUrl 规范化：null/undefined/纯空白 → ""（同源）；其余 trim 并去掉全部尾部斜杠。
export function normalizeBaseUrl(baseUrl) {
  if (typeof baseUrl !== "string") return ""
  const trimmed = baseUrl.trim()
  if (!trimmed) return ""
  return trimmed.replace(/\/+$/, "")
}

export function releasesPath(baseUrl, projectId) {
  return `${normalizeBaseUrl(baseUrl)}/api/v1/projects/${encodeURIComponent(projectId)}/releases`
}

export function catalogPath(baseUrl) {
  return `${normalizeBaseUrl(baseUrl)}/api/v1/catalog`
}

export function manifestPath(baseUrl, projectId, version) {
  return `${normalizeBaseUrl(baseUrl)}/api/v1/catalog/${encodeURIComponent(projectId)}/releases/${encodeURIComponent(String(version))}/manifest`
}

// 版本历史端点：GET {base}/api/v1/projects/:projectId/releases（公开只读）。
export function historyPath(baseUrl, projectId) {
  return `${normalizeBaseUrl(baseUrl)}/api/v1/projects/${encodeURIComponent(projectId)}/releases`
}

// 推荐版本指针端点：PUT {base}/api/v1/projects/:projectId/recommended（写权限）。
export function recommendedPath(baseUrl, projectId) {
  return `${normalizeBaseUrl(baseUrl)}/api/v1/projects/${encodeURIComponent(projectId)}/recommended`
}

// 会话端点：GET {base}/api/v1/session（含 Bearer token 时返回当前用户）。
export function sessionPath(baseUrl) {
  return `${normalizeBaseUrl(baseUrl)}/api/v1/session`
}

// 账号注册端点：POST {base}/api/v1/users（仅账号模式开放）。
export function usersPath(baseUrl) {
  return `${normalizeBaseUrl(baseUrl)}/api/v1/users`
}

// 协作者端点：PUT {base}/api/v1/projects/:projectId/collaborators（全量替换，仅作者）。
export function collaboratorsPath(baseUrl, projectId) {
  return `${normalizeBaseUrl(baseUrl)}/api/v1/projects/${encodeURIComponent(projectId)}/collaborators`
}

// 档案认领端点：POST {base}/api/v1/projects/:projectId/claim（迁移档案先到先得）。
export function claimPath(baseUrl, projectId) {
  return `${normalizeBaseUrl(baseUrl)}/api/v1/projects/${encodeURIComponent(projectId)}/claim`
}

// 服务端 UUID 口径（与 server/app.mjs isUUID 一致：v4、大小写不敏感、不做 trim）。
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function isValidUuid(value) {
  return typeof value === "string" && UUID_PATTERN.test(value)
}

// 发布前置校验：返回 { ok, reason? }，reason 是面向用户的中文说明。
// 规则：必须有地图与有效修订号，且草稿必须已保存（dirty 时禁止发布——
// 服务端只接受当前已保存修订，dirty 内容无法被发布，必须先保存生成新修订）。
export function canPublish({ mapId, revision, dirty }) {
  if (!mapId) return { ok: false, reason: "尚未选择地图草稿。" }
  if (!Number.isInteger(revision) || revision < 1) {
    return { ok: false, reason: "当前草稿没有有效的修订号。" }
  }
  if (dirty) {
    return { ok: false, reason: `草稿有未保存的修改，请先保存再发布；发布固定的是已保存的修订 r${revision}。` }
  }
  return { ok: true }
}

// 服务端错误体 { error, revision?, path? } → ReleaseApiError。
export function errorFromPayload(status, payload) {
  const body = isPlainObject(payload) ? payload : {}
  const message =
    typeof body.error === "string" && body.error ? body.error : `请求失败（HTTP ${status}）`
  return new ReleaseApiError(message, status, { revision: body.revision, path: body.path })
}

// 错误 → 面板展示结构：message 主文案；detail 补充定位（字段 / 服务端修订 / 网络排查）。
// 供发布失败、目录失败、清单失败三处共用，UI 只负责渲染两行。
export function releaseErrorDetail(error) {
  if (error instanceof ReleaseApiError) {
    const notes = []
    if (error.path) notes.push(`出错字段：${error.path}`)
    if (typeof error.revision === "number") notes.push(`服务端当前修订 r${error.revision}`)
    if (error.status === 0) notes.push("无法连接服务：请检查地址、端口与服务是否在运行。")
    const detail = notes.join("；")
    const result = { message: error.message, status: error.status }
    if (detail) result.detail = detail
    return result
  }
  if (error instanceof Error) return { message: error.message }
  return { message: String(error) }
}

async function parseErrorPayload(response) {
  const text = await response.text().catch(() => "")
  if (!text) return {}
  try {
    const parsed = JSON.parse(text)
    if (isPlainObject(parsed)) return parsed
  } catch {
    // 忽略非 JSON 错误响应体
  }
  return {}
}

async function requestJson(fetchImpl, path, init) {
  const response = await fetchOrThrow(fetchImpl, path, init)
  if (!response.ok) {
    throw errorFromPayload(response.status, await parseErrorPayload(response))
  }
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    throw new ReleaseApiError("服务返回了无法解析的内容。", response.status)
  }
}

// fetch 统一入口：网络层异常（连接拒绝/DNS 失败等）归一化为 status 0 的 ReleaseApiError。
async function fetchOrThrow(fetchImpl, path, init) {
  try {
    return await fetchImpl(path, init)
  } catch {
    throw new ReleaseApiError("网络请求失败，请确认服务地址可访问。", 0)
  }
}

// 发布结果归一化：version 必须是非空字符串（协议核心字段），其余字段宽松提取。
export function parsePublishResult(payload, httpStatus) {
  if (!isPlainObject(payload)) {
    throw new ReleaseApiError("服务返回的发布结果不是有效对象。", httpStatus)
  }
  if (typeof payload.version !== "string" || !payload.version) {
    throw new ReleaseApiError("服务返回的发布结果缺少 version。", httpStatus)
  }
  const release = isPlainObject(payload.release) ? payload.release : {}
  const validation = isPlainObject(payload.validation) ? payload.validation : {}
  return {
    httpStatus,
    version: payload.version,
    idempotent: httpStatus === 200,
    release: {
      mapId: typeof release.mapId === "string" ? release.mapId : undefined,
      draftRevision: typeof release.draftRevision === "number" ? release.draftRevision : undefined,
      createdAt: typeof release.createdAt === "string" ? release.createdAt : undefined,
      manifest: typeof release.manifest === "string" ? release.manifest : undefined,
    },
    manifest: parseManifest(payload.manifest),
    validation: {
      ok: validation.ok === true,
      requires: Array.isArray(validation.requires)
        ? validation.requires.filter((item) => typeof item === "string")
        : [],
    },
  }
}

// 公共目录归一化：projects 数组逐项宽松映射，坏元素降级为占位而不是整体失败。
export function parseCatalog(payload) {
  if (!isPlainObject(payload)) {
    throw new ReleaseApiError("服务返回的目录不是有效对象。", 200)
  }
  const projects = Array.isArray(payload.projects) ? payload.projects : []
  return {
    schemaVersion: typeof payload.schemaVersion === "number" ? payload.schemaVersion : undefined,
    serverId: typeof payload.serverId === "string" ? payload.serverId : undefined,
    projects: projects
      .filter((project) => isPlainObject(project))
      .map((project) => ({
        id: typeof project.id === "string" ? project.id : "",
        name: typeof project.name === "string" ? project.name : "",
        recommendedVersion:
          typeof project.recommendedVersion === "string" ? project.recommendedVersion : null,
      })),
  }
}

// 版本清单归一化：对未知形状宽松保留已知字段，files 元素逐项映射。
export function parseManifest(payload) {
  if (!isPlainObject(payload)) return null
  const entry = isPlainObject(payload.entry) ? payload.entry : {}
  const files = Array.isArray(payload.files) ? payload.files : []
  return {
    schemaVersion: typeof payload.schemaVersion === "number" ? payload.schemaVersion : undefined,
    projectId: typeof payload.projectId === "string" ? payload.projectId : undefined,
    version: typeof payload.version === "string" ? payload.version : undefined,
    draftRevision: typeof payload.draftRevision === "number" ? payload.draftRevision : undefined,
    requires: Array.isArray(payload.requires)
      ? payload.requires.filter((item) => typeof item === "string")
      : [],
    entry: {
      kind: typeof entry.kind === "string" ? entry.kind : undefined,
      path: typeof entry.path === "string" ? entry.path : undefined,
    },
    files: files
      .filter((file) => isPlainObject(file))
      .map((file) => ({
        path: typeof file.path === "string" ? file.path : "",
        sha256: typeof file.sha256 === "string" ? file.sha256 : "",
        size: typeof file.size === "number" ? file.size : undefined,
        mediaType: typeof file.mediaType === "string" ? file.mediaType : undefined,
      })),
  }
}

// 客户端工厂：fetchImpl 可注入（测试用 mock，浏览器走全局 fetch）。
// token 用于写权限端点（发布、推荐切换）：local 模式留空即可，accounts 模式带 Bearer。
export function createReleasesClient({ baseUrl = "", token = "", fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("createReleasesClient 需要 fetchImpl（默认 globalThis.fetch）。")
  }
  const headersWithAuth = () => authJsonHeaders(token)

  return {
    // 发布指定草稿修订：POST { mapId, revision }。
    async publishRelease(projectId, { mapId, revision }) {
      const response = await fetchOrThrow(fetchImpl, releasesPath(baseUrl, projectId), {
        method: "POST",
        headers: headersWithAuth(),
        body: JSON.stringify({ mapId, revision }),
      })
      if (!response.ok) {
        throw errorFromPayload(response.status, await parseErrorPayload(response))
      }
      const text = await response.text()
      if (!text) {
        throw new ReleaseApiError("服务返回的发布结果为空。", response.status)
      }
      let payload
      try {
        payload = JSON.parse(text)
      } catch {
        throw new ReleaseApiError("服务返回的发布结果不是有效 JSON。", response.status)
      }
      return parsePublishResult(payload, response.status)
    },

    async fetchCatalog() {
      return parseCatalog(await requestJson(fetchImpl, catalogPath(baseUrl)))
    },

    async fetchManifest(projectId, version) {
      const manifest = await requestJson(
        fetchImpl,
        manifestPath(baseUrl, projectId, version),
      )
      if (manifest === null) {
        throw new ReleaseApiError("服务返回的清单为空。", 200)
      }
      const parsed = parseManifest(manifest)
      if (!parsed) {
        throw new ReleaseApiError("服务返回的清单不是有效对象。", 200)
      }
      return parsed
    },

    // P5：版本历史（公开只读）。releases 逐项宽松映射，坏元素降级占位而不是整体失败。
    async listReleases(projectId) {
      return parseReleaseHistory(await requestJson(fetchImpl, historyPath(baseUrl, projectId)))
    },

    // P5：推荐版本指针切换（写权限：作者或协作者）。
    async setRecommended(projectId, version) {
      const payload = await requestJson(fetchImpl, recommendedPath(baseUrl, projectId), {
        method: "PUT",
        headers: headersWithAuth(),
        body: JSON.stringify({ version }),
      })
      if (!isPlainObject(payload) || typeof payload.recommendedVersion !== "string") {
        throw new ReleaseApiError("服务返回的推荐指针结果无效。", 200)
      }
      return {
        projectId: typeof payload.projectId === "string" ? payload.projectId : projectId,
        recommendedVersion: payload.recommendedVersion,
        previous: typeof payload.previous === "string" ? payload.previous : null,
      }
    },
  }
}

// ---------------------------------------------------------------------------
// P5 版本历史与协作：响应归一化（纯函数，Node 直接测试）。

// 版本记录归一化：record.kind === "campaign" → 战役版本；其余 → 地图版本。
// 服务端目录 record：地图 { mapId, draftRevision, createdAt, depsFingerprint }；
// 战役 { kind: "campaign", levelsKey, levels: [{ levelId, levelRevision, mapId, mapRevision }], createdAt, depsFingerprint }。
function normalizeHistoryEntry(entry) {
  const record = isPlainObject(entry) ? entry : {}
  const version = typeof record.version === "string" ? record.version : ""
  const kind = record.kind === "campaign" ? "campaign" : "map"
  const release = {
    version,
    kind,
    createdAt: typeof record.createdAt === "string" ? record.createdAt : undefined,
  }
  if (kind === "campaign") {
    const levels = Array.isArray(record.levels)
      ? record.levels.filter((level) => isPlainObject(level))
      : []
    release.levels = levels.map((level) => ({
      levelId: typeof level.levelId === "string" ? level.levelId : "",
      levelRevision: typeof level.levelRevision === "number" ? level.levelRevision : undefined,
      mapId: typeof level.mapId === "string" ? level.mapId : "",
      mapRevision: typeof level.mapRevision === "number" ? level.mapRevision : undefined,
    }))
    release.levelCount = levels.length
  } else {
    release.mapId = typeof record.mapId === "string" ? record.mapId : undefined
    release.draftRevision =
      typeof record.draftRevision === "number" ? record.draftRevision : undefined
  }
  return release
}

// GET /projects/:id/releases 响应归一化：releases 按 version 数字升序（服务端已排序，这里防御性重排）。
export function parseReleaseHistory(payload) {
  if (!isPlainObject(payload)) {
    throw new ReleaseApiError("服务返回的版本历史不是有效对象。", 200)
  }
  const releases = (Array.isArray(payload.releases) ? payload.releases : [])
    .map(normalizeHistoryEntry)
    .filter((release) => release.version !== "")
    .sort((a, b) => Number(a.version) - Number(b.version))
  return {
    projectId: typeof payload.projectId === "string" ? payload.projectId : "",
    recommendedVersion:
      typeof payload.recommendedVersion === "string" ? payload.recommendedVersion : null,
    releases,
  }
}

// 展示排序：最新版本在前（版本号数字倒序；解析失败当 0 排尾）。
export function sortReleasesNewestFirst(releases) {
  return [...(Array.isArray(releases) ? releases : [])].sort(
    (a, b) => Number(b.version) - Number(a.version),
  )
}

// 版本行摘要：地图 / 战役类型标签 + 一句话明细（区分两类版本是 P5 验收点）。
export function describeReleaseSummary(release) {
  if (!isPlainObject(release)) return { typeLabel: "未知", detail: "" }
  if (release.kind === "campaign") {
    const count = typeof release.levelCount === "number" ? release.levelCount : 0
    return { typeLabel: "战役", detail: `${count} 个关卡` }
  }
  const revision = typeof release.draftRevision === "number" ? `修订 r${release.draftRevision}` : ""
  return { typeLabel: "地图", detail: revision }
}

// GET /api/v1/session 响应归一化。
export function parseSession(payload) {
  if (!isPlainObject(payload)) {
    throw new ReleaseApiError("服务返回的会话信息不是有效对象。", 200)
  }
  const user = isPlainObject(payload.user)
    ? {
        id: typeof payload.user.id === "string" ? payload.user.id : "",
        name: typeof payload.user.name === "string" ? payload.user.name : "",
      }
    : null
  return {
    mode: payload.mode === "accounts" ? "accounts" : "local",
    user: user && user.id ? user : null,
  }
}

// POST /api/v1/users 响应归一化：token 仅此一次返回，字段缺失视为协议错误。
export function parseRegisteredUser(payload) {
  if (!isPlainObject(payload) || typeof payload.token !== "string" || !payload.token) {
    throw new ReleaseApiError("服务返回的注册结果缺少 token。", 200)
  }
  return {
    id: typeof payload.id === "string" ? payload.id : "",
    name: typeof payload.name === "string" ? payload.name : "",
    token: payload.token,
  }
}

// PUT /projects/:id/collaborators 响应归一化：坏元素降级（非 UUID 剔除）。
export function parseCollaboratorsResult(payload) {
  if (!isPlainObject(payload) || !Array.isArray(payload.collaborators)) {
    throw new ReleaseApiError("服务返回的协作者结果无效。", 200)
  }
  return {
    projectId: typeof payload.projectId === "string" ? payload.projectId : "",
    collaborators: payload.collaborators.filter((id) => isValidUuid(id)),
  }
}

// 携带 Bearer token 的请求头（token 为空时只含 JSON 头）。
function authJsonHeaders(token) {
  const headers = { "Content-Type": "application/json" }
  if (typeof token === "string" && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`
  }
  return headers
}

function authHeaders(token) {
  return typeof token === "string" && token.trim()
    ? { Authorization: `Bearer ${token.trim()}` }
    : undefined
}

// P5 协作客户端：会话 / 注册 / 认领 / 协作者管理。
// token 由调用方持久化（建议 localStorage），组件按 token 重建客户端。
export function createAccessClient({ baseUrl = "", token = "", fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("createAccessClient 需要 fetchImpl（默认 globalThis.fetch）。")
  }

  return {
    async fetchSession() {
      return parseSession(await requestJson(fetchImpl, sessionPath(baseUrl), { headers: authHeaders(token) }))
    },

    // 账号注册：仅账号模式开放；token 一次性返回，由调用方保存。
    async registerUser(name) {
      return parseRegisteredUser(
        await requestJson(fetchImpl, usersPath(baseUrl), {
          method: "POST",
          headers: authJsonHeaders(token),
          body: JSON.stringify({ name }),
        }),
      )
    },

    // 迁移档案认领：先到先得；已被认领时服务端 409。
    async claimProject(projectId) {
      const payload = await requestJson(fetchImpl, claimPath(baseUrl, projectId), {
        method: "POST",
        headers: authJsonHeaders(token),
      })
      if (!isPlainObject(payload) || !isPlainObject(payload.project)) {
        throw new ReleaseApiError("服务返回的认领结果无效。", 200)
      }
      return payload.project
    },

    // 协作者全量替换：仅作者；userIds 每项须是已存在账号的 UUID。
    async putCollaborators(projectId, userIds) {
      return parseCollaboratorsResult(
        await requestJson(fetchImpl, collaboratorsPath(baseUrl, projectId), {
          method: "PUT",
          headers: authJsonHeaders(token),
          body: JSON.stringify({ userIds }),
        }),
      )
    },
  }
}
