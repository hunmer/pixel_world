import { createHash, randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

// content_publish_core.mjs — 通用签名发布核心（P5，plans/godot_content_sdk.md §七）。
// 从 releases.mjs 抽取的发布存储与提交引擎：接收「逻辑路径、字节、媒体类型、入口、
// 能力」级别的发布请求，战役编译（releases.mjs）与通用内容发布（content_routes.mjs，
// 本地 CLI 提交目录）都是本核心的调用方。通用内容传输接口（对齐 P5/P6 契约）：
//   GET  /api/v1/content/:gameId/catalog                            → { schemaVersion, serverId, gameId, publicKeyPem, projects }
//   POST /api/v1/content/:gameId/:projectId/publish                 → 201/200 { ok, version, manifest }；缺字节 409 { missing }
//   PUT  /api/v1/content/:gameId/:projectId/blobs/:sha256           → 原始字节，与声明哈希一致才落共享池
//   GET  /api/v1/content/:gameId/:projectId/:version/manifest       → { payload, signature }（base64，RSA-SHA256 PKCS#1 v1.5）
//   GET  /api/v1/content/:gameId/:projectId/:version/blobs/:sha256  → 不可变原始字节（限本版本清单内哈希）
// 通用清单（v2 = 签名载荷）：游戏身份（gameId）、版本、最低 SDK 版本、入口、能力、
// 文件（路径、大小、哈希、媒体类型、启动组）。与战役发布共用 releasesRoot、共享
// blob 池与目录存储；清单、目录与路由完全分离——旧客户端（v1 战役协议）读不到也
// 无法解析内容项目。签名私钥仅发布端持有（content_keys.mjs），客户端只拿公钥。
// 存储布局（<releasesRoot>，在 releases.mjs 布局之上新增）：
//   <projectId>/content/<gameId>/catalog.json                     内容版本登记与推荐指针
//   <projectId>/content/<gameId>/releases/<version>/manifest.json 不可变内容清单（v2，签名载荷原文）
//   keys/content_signing_key.pem / content_signing_public.pem     清单签名密钥（content_keys.mjs 管理）
// 处理器全程同步 I/O，单进程内「读-比对-写」一次事件循环完成，与 releases.mjs 同理。

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const SHA256_PATTERN = /^[0-9a-f]{64}$/
export const VERSION_PATTERN = /^[1-9][0-9]{0,9}$/
export const IMMUTABLE_CACHE = "public, max-age=31536000, immutable"

export const CONTENT_MANIFEST_SCHEMA_VERSION = 2
export const CONTENT_DEFAULT_MIN_SDK = "1.0.0"
export const CONTENT_DEFAULT_GROUP = "startup"
// 通用内容预算：挡失控请求与路径注入，不挡正常内容（与战役发布同哲学：预算只防
// 滥用，正确性校验全部保留）。CLI 提交目录场景远低于这些上限。
export const CONTENT_MAX_FILES = 512
export const CONTENT_MAX_FILE_BYTES = 256 * 1024 * 1024
export const CONTENT_MAX_PACKAGE_BYTES = 1024 * 1024 * 1024
export const GAME_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/
export const CAPABILITY_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/
export const GROUP_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/
const SEMVER_PATTERN = /^\d+\.\d+\.\d+$/
const MEDIA_TYPE_PATTERN = /^[\w.+-]+\/[\w.+-]+$/
const MAX_NOTE_LENGTH = 280

export function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function isUUID(value) {
  return typeof value === "string" && UUID_PATTERN.test(value)
}

// 不存在返回 null；文件损坏（非法 JSON）原样抛出，交给通用 500 处理器。
export function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  }
}

// 原子写入：临时文件 + rename，与 maps.mjs / app.mjs 同一写法。
export function writeJsonFile(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.tmp`
  writeFileSync(temporary, JSON.stringify(value, null, "\t") + "\n", { mode: 0o600 })
  renameSync(temporary, path)
}

// 键排序的规范化序列化：依赖指纹不受对象键插入顺序影响。
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}

export function serverIdentityPath(releasesRoot) {
  return join(releasesRoot, "server.json")
}

// 服务器 ID：首次访问生成并持久化。身份只生成一次，之后地址或端口变动不影响。
export function serverIdentity(releasesRoot) {
  const stored = readJsonFile(serverIdentityPath(releasesRoot))
  if (isPlainObject(stored) && isUUID(stored.id)) return stored.id
  const identity = { id: randomUUID(), createdAt: new Date().toISOString() }
  writeJsonFile(serverIdentityPath(releasesRoot), identity)
  return identity.id
}

export function blobPath(releasesRoot, sha256) {
  return join(releasesRoot, "blobs", sha256)
}

// 内容寻址写入：同哈希即同内容，命中即跳过，天然跨项目去重（战役与通用内容共享）。
export function saveBlob(releasesRoot, sha256, bytes) {
  const path = blobPath(releasesRoot, sha256)
  if (existsSync(path)) return
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.tmp`
  writeFileSync(temporary, bytes, { mode: 0o600 })
  renameSync(temporary, path)
}

// —— 版本槽位分配与不可变提交（战役与通用内容共用） ——

// 从 catalog.nextVersion 起找第一个空版本槽；同 kind 的既有清单占位即停——
// 该槽要么是本次发布的中断残留（提交引擎走恢复），要么是数据异常（提交引擎报
// 冲突）。其他 kind（历史遗留单战场清单等）保持原文件不动、跳到下一空槽。
export function allocateVersionSlot({ catalog, manifestFileFor, kind }) {
  let version = String(catalog.nextVersion ?? 1)
  if (!VERSION_PATTERN.test(version)) throw new Error(`非法发布版本号：${version}`)
  while (existsSync(manifestFileFor(version))) {
    const pendingManifest = readJsonFile(manifestFileFor(version))
    if (isPlainObject(pendingManifest) && pendingManifest.kind === kind) break
    version = String(Number(version) + 1)
    if (!VERSION_PATTERN.test(version)) throw new Error(`非法发布版本号：${version}`)
  }
  return version
}

// 发布写序（blob 已由调用方先写）：manifest → catalog。manifest 已存在时按
// recover 判定同一发布 → onRecover 补登记（中断恢复）；身份不同维持冲突报错。
// recommend：新发布把推荐指针切到本版本（恢复不覆盖用户显式切换的指针）。
// 返回 { created, recovered, version, record, manifest }。
export function commitImmutableRelease({
  catalog,
  catalogPath,
  manifestFile,
  manifest,
  record,
  recover,
  onRecover,
  recommend = true,
}) {
  const { version } = manifest
  if (existsSync(manifestFile)) {
    // 中断恢复：与单战场发布同一策略——清单自带登记，身份一致即补登记。
    const existing = readJsonFile(manifestFile)
    if (!isPlainObject(existing) || existing.version !== version || !recover(existing)) {
      throw new Error(`发布清单已存在：${manifest.projectId}@${version}`)
    }
    onRecover(existing)
    writeJsonFile(catalogPath, catalog)
    return { created: false, recovered: true, version, record: catalog.releases[version], manifest: existing }
  }
  writeJsonFile(manifestFile, manifest)

  catalog.releases[version] = record
  catalog.nextVersion = Number(version) + 1
  if (recommend) catalog.recommendedVersion = version
  writeJsonFile(catalogPath, catalog)
  return { created: true, recovered: false, version, record, manifest }
}

// —— 通用内容（v2）发布 ——

export function contentCatalogPath(releasesRoot, projectId, gameId) {
  return join(releasesRoot, projectId, "content", gameId, "catalog.json")
}

export function contentManifestPath(releasesRoot, projectId, gameId, version) {
  return join(releasesRoot, projectId, "content", gameId, "releases", version, "manifest.json")
}

export function readContentCatalog(releasesRoot, projectId, gameId) {
  const catalog = readJsonFile(contentCatalogPath(releasesRoot, projectId, gameId))
  return isPlainObject(catalog) ? catalog : null
}

export function recommendedContentVersion(catalog) {
  const versions = Object.keys(catalog?.releases ?? {})
    .filter((version) => VERSION_PATTERN.test(version) && catalog.releases[version]?.kind === "content")
    .sort((a, b) => Number(a) - Number(b))
  return versions.includes(catalog?.recommendedVersion) ? catalog.recommendedVersion : (versions.at(-1) ?? null)
}

// 推荐指针切换（写操作，发布侧调用）：只能指向同项目已登记且清单在盘的
// content 版本。目录缺失 / 版本未登记 / 清单不在盘或版本不符 → null（调用方
// 转 404）。不可变清单不动，只改目录指针（P7 回退的服务端入口）。
export function setContentRecommendation(releasesRoot, projectId, gameId, version) {
  const catalog = readContentCatalog(releasesRoot, projectId, gameId)
  if (!catalog) return null
  if (typeof version !== "string" || !VERSION_PATTERN.test(version) || catalog.releases?.[version]?.kind !== "content") {
    return null
  }
  const manifest = readJsonFile(contentManifestPath(releasesRoot, projectId, gameId, version))
  if (!isPlainObject(manifest) || manifest.version !== version) return null
  catalog.recommendedVersion = version
  writeJsonFile(contentCatalogPath(releasesRoot, projectId, gameId), catalog)
  return { version, recommendedVersion: recommendedContentVersion(catalog) }
}

// 中断恢复登记（与战役 recoverCatalogRecord 同语义）：nextVersion 取 max（清单可能
// 比目录新），recommendedVersion 只在目录还没有推荐指针时才设。
function recoverContentCatalogRecord(catalog, version, record) {
  catalog.releases[version] = record
  catalog.nextVersion = Math.max(Number(catalog.nextVersion ?? 1), Number(version) + 1)
  if (typeof catalog.recommendedVersion !== "string") catalog.recommendedVersion = version
}

// 逻辑路径校验：拒绝穿越段（.. / .）、绝对路径、反斜杠、空段、控制字符与超长路径。
export function validateLogicalPath(path) {
  if (typeof path !== "string" || path.length === 0 || path.length > 256) {
    return "路径需要是 1 至 256 个字符的字符串。"
  }
  if (path.includes("\\")) return "路径必须使用正斜杠分隔。"
  if (path.startsWith("/") || /^[a-zA-Z]:/.test(path)) return "路径必须是包内相对路径。"
  if (/[\0-\x1f\x7f]/.test(path)) return "路径包含控制字符。"
  const segments = path.split("/")
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return "路径包含空段、当前段或上级段。"
  }
  return null
}

// 发布文件表校验与规范化：路径、去重、哈希、大小、媒体类型、启动组。
// 输出按路径排序（清单字节确定，指纹稳定）。返回 {files, size} 或 {error, path}。
export function validateContentFiles(files) {
  if (!Array.isArray(files) || files.length === 0) {
    return { error: "files 必须是非空数组。", path: "files" }
  }
  if (files.length > CONTENT_MAX_FILES) {
    return { error: `files 最多 ${CONTENT_MAX_FILES} 项。`, path: "files" }
  }
  const seenPaths = new Set()
  const normalized = []
  for (const [index, entry] of files.entries()) {
    const at = `files[${index}]`
    if (!isPlainObject(entry)) return { error: `${at} 必须是对象。`, path: at }
    const pathIssue = validateLogicalPath(entry.path)
    if (pathIssue) return { error: `${at}.path ${pathIssue}`, path: `${at}.path` }
    if (seenPaths.has(entry.path)) {
      return { error: `文件路径重复：${entry.path}`, path: `${at}.path` }
    }
    seenPaths.add(entry.path)
    if (typeof entry.sha256 !== "string" || !SHA256_PATTERN.test(entry.sha256)) {
      return { error: `${at}.sha256 必须是 64 位小写十六进制。`, path: `${at}.sha256` }
    }
    if (!Number.isInteger(entry.size) || entry.size < 0 || entry.size > CONTENT_MAX_FILE_BYTES) {
      return { error: `${at}.size 必须是 0 至 ${CONTENT_MAX_FILE_BYTES} 的整数。`, path: `${at}.size` }
    }
    if (typeof entry.mediaType !== "string" || !MEDIA_TYPE_PATTERN.test(entry.mediaType) || entry.mediaType.length > 128) {
      return { error: `${at}.mediaType 必须是形如 type/subtype、不超过 128 字符的媒体类型。`, path: `${at}.mediaType` }
    }
    const group = entry.group === undefined ? CONTENT_DEFAULT_GROUP : entry.group
    if (typeof group !== "string" || !GROUP_PATTERN.test(group)) {
      return { error: `${at}.group 必须是小写字母开头、仅含 a-z0-9_.- 且不超过 64 字符的启动组。`, path: `${at}.group` }
    }
    normalized.push({ path: entry.path, sha256: entry.sha256, size: entry.size, mediaType: entry.mediaType, group })
  }
  normalized.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const size = normalized.reduce((total, file) => total + file.size, 0)
  if (size > CONTENT_MAX_PACKAGE_BYTES) {
    return { error: `发布包总大小超过 ${CONTENT_MAX_PACKAGE_BYTES} 字节。`, path: "files" }
  }
  return { files: normalized, size }
}

// 通用内容清单（v2 签名载荷）：与 GET manifest 返回的 payload 逐字节同源——
// 存盘字节即签名字节，客户端按 base64 解码后验签与解析。
export function buildContentManifest({ serverId, gameId, projectId, version, minSdkVersion, entry, capabilities, files }) {
  return {
    schemaVersion: CONTENT_MANIFEST_SCHEMA_VERSION,
    kind: "content",
    serverId,
    gameId,
    projectId,
    version,
    minSdkVersion,
    entry,
    capabilities: [...capabilities],
    files: files.map(({ path, sha256, size, mediaType, group }) => ({ path, sha256, size, mediaType, group })),
  }
}

// 发布身份指纹：入口 + 能力 + 最低 SDK + 规范化文件表（键排序、路径排序），
// 不含时间戳——同内容重发即同发布（幂等回既有版本）。
function contentFingerprint({ entry, capabilities, minSdkVersion, files }) {
  return createHash("sha256").update(canonicalJson({ entry, capabilities, minSdkVersion, files }), "utf8").digest("hex")
}

// 通用内容发布（字节已在共享池或由调用方写入）：校验 → 幂等 → 缺 blob 报缺 →
// 版本槽分配 → 不可变提交（清单 + 目录 + 推荐指针）。
// 返回 { status, created, recovered, version, record, manifest } 或
// { error: { code, message, path?, missing? } }（missing_blobs → 路由层 409）。
export function publishContentRelease({
  releasesRoot,
  projectId,
  gameId,
  entry,
  capabilities,
  minSdkVersion,
  files,
  note,
  now = () => new Date(),
}) {
  if (typeof gameId !== "string" || !GAME_ID_PATTERN.test(gameId)) {
    return { error: { code: "invalid_game", message: "gameId 必须是小写字母开头、仅含 a-z0-9_- 且不超过 64 字符的 ID。", path: "gameId" } }
  }
  if (typeof entry !== "string" || validateLogicalPath(entry)) {
    return { error: { code: "invalid_entry", message: "entry 必须是包内相对路径（正斜杠、无穿越段）。", path: "entry" } }
  }
  if (!Array.isArray(capabilities) || capabilities.length === 0 || capabilities.length > 16) {
    return { error: { code: "invalid_capabilities", message: "capabilities 必须是 1 至 16 项的数组。", path: "capabilities" } }
  }
  for (const [index, capability] of capabilities.entries()) {
    if (typeof capability !== "string" || !CAPABILITY_PATTERN.test(capability)) {
      return { error: { code: "invalid_capabilities", message: `capabilities[${index}] 必须是小写字母开头、仅含 a-z0-9_.- 且不超过 64 字符。`, path: `capabilities[${index}]` } }
    }
  }
  if (capabilities.some((capability, index) => capabilities.indexOf(capability) !== index)) {
    return { error: { code: "invalid_capabilities", message: "capabilities 不得重复。", path: "capabilities" } }
  }
  if (minSdkVersion === undefined) minSdkVersion = CONTENT_DEFAULT_MIN_SDK
  else if (typeof minSdkVersion !== "string" || !SEMVER_PATTERN.test(minSdkVersion)) {
    return { error: { code: "invalid_min_sdk", message: "minSdkVersion 必须是形如 1.0.0 的三段版本号。", path: "minSdkVersion" } }
  }
  if (note !== undefined && (typeof note !== "string" || note.length > MAX_NOTE_LENGTH)) {
    return { error: { code: "invalid_note", message: `note 必须是不超过 ${MAX_NOTE_LENGTH} 字符的字符串。`, path: "note" } }
  }
  const checked = validateContentFiles(files)
  if (checked.error) return { error: { code: "invalid_files", message: checked.error, ...(checked.path === undefined ? {} : { path: checked.path }) } }
  const entryFile = checked.files.find((file) => file.path === entry)
  if (!entryFile) {
    return { error: { code: "entry_not_in_files", message: `入口文件 ${entry} 必须在发布文件列表中。`, path: "entry" } }
  }
  if (entryFile.group !== CONTENT_DEFAULT_GROUP) {
    return { error: { code: "invalid_entry_group", message: `入口文件 ${entry} 必须属于启动组。`, path: "entry" } }
  }

  const fingerprint = contentFingerprint({ entry, capabilities, minSdkVersion, files: checked.files })
  const catalog = readContentCatalog(releasesRoot, projectId, gameId) ?? {
    projectId,
    gameId,
    nextVersion: 1,
    recommendedVersion: null,
    releases: {},
  }

  // 幂等：同指纹回既有版本与清单（不写任何文件）。
  const published = Object.entries(catalog.releases ?? {}).find(
    ([, record]) => isPlainObject(record) && record.kind === "content" && record.fingerprint === fingerprint,
  )
  if (published) {
    const [version, record] = published
    const manifest = readJsonFile(contentManifestPath(releasesRoot, projectId, gameId, version))
    if (!isPlainObject(manifest)) throw new Error(`发布清单缺失：${projectId}/${gameId}@${version}`)
    return { status: 200, created: false, recovered: false, version, record, manifest }
  }

  // 字节就位检查：缺 blob 先报缺（409 引导上传），不写任何发布文件。
  const missing = checked.files.filter((file) => !existsSync(blobPath(releasesRoot, file.sha256))).map((file) => file.sha256)
  if (missing.length > 0) {
    return { error: { code: "missing_blobs", message: "发布字节尚未全部上传，请先上传缺失 blob 后重试。", missing } }
  }

  const version = allocateVersionSlot({
    catalog,
    manifestFileFor: (candidate) => contentManifestPath(releasesRoot, projectId, gameId, candidate),
    kind: "content",
  })
  const manifest = buildContentManifest({
    serverId: serverIdentity(releasesRoot),
    gameId,
    projectId,
    version,
    minSdkVersion,
    entry,
    capabilities,
    files: checked.files,
  })
  const record = {
    kind: "content",
    gameId,
    entry,
    capabilities: [...capabilities],
    minSdkVersion,
    fingerprint,
    fileCount: checked.files.length,
    size: checked.size,
    createdAt: now().toISOString(),
    ...(note === undefined ? {} : { note }),
  }
  const committed = commitImmutableRelease({
    catalog,
    catalogPath: contentCatalogPath(releasesRoot, projectId, gameId),
    manifestFile: contentManifestPath(releasesRoot, projectId, gameId, version),
    manifest,
    record,
    // 恢复身份 = 槽位清单与本请求将写的清单同构（确定性字段全比较，不含时间戳）。
    recover: (existing) =>
      canonicalJson(existing) === canonicalJson(manifest),
    onRecover: () => recoverContentCatalogRecord(catalog, version, record),
  })
  return {
    status: committed.created || committed.recovered ? 201 : 200,
    ...committed,
  }
}
