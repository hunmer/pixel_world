import { createHash, randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import express from "express"
import { zipSync } from "fflate"
import { BattlefieldError, inspectBattlefield } from "../shared/battlefield.mjs"
import { validateDialogue, splitAssetRef } from "../shared/dialogue.mjs"
import { mapPath } from "./maps.mjs"
import { compileLevel, levelPath, readLevelEnvelope, validateRewardsStructure } from "./levels.mjs"
import { blobPath as assetBlobPath, collectReferencedAssetIds, readLibrary } from "./assets.mjs"
import {
	loadBuiltinTables,
	normalizeSnapshot,
	validateCharacters,
	validateProjectContent,
} from "./project-content.mjs"

// releases.mjs — P2 发布 API：固定草稿修订 → 不可变 manifest + 内容寻址 blob + 公共目录。
// 传输接口（对齐 plans/tactics-studio-execution-plan.md §4）：
//   POST /api/v1/projects/:projectId/releases                     → 201/200 { version, release, manifest, validation }
//   GET  /api/v1/catalog                                          → { schemaVersion, serverId, projects }
//   GET  /api/v1/catalog/:projectId/releases/:version/manifest    → 不可变版本清单 v1
//   GET  /api/v1/blobs/:sha256                                    → 内容哈希对应的原始字节
// 发布写序：blob → manifest → catalog（先写完内容，再写清单，最后更新公共目录）。
// 存储布局（<releasesRoot>）：
//   server.json                                  服务器身份，生成后持久化，地址变动不变
//   blobs/<sha256>                               内容寻址 blob，按哈希跨项目去重
//   <projectId>/catalog.json                     版本登记与推荐指针（公共目录）
//   <projectId>/releases/<version>/manifest.json 不可变发布清单
// 处理器全程同步 I/O，单进程内「读-比对-写」在一次事件循环里完成，与 maps.mjs 同理。

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const SHA256_PATTERN = /^[0-9a-f]{64}$/
const VERSION_PATTERN = /^[1-9][0-9]{0,9}$/
const MANIFEST_SCHEMA_VERSION = 1
const REQUIRES = ["battlefield.b2.v1", "builtin.content.v1"]
export const RELEASE_REQUIRES = Object.freeze([...REQUIRES])
export const ENTRY_PATH = "maps/entry.json"
export const ENTRY_MEDIA_TYPE = "application/json"
const ASSET_LIBRARY_PATH = "assets/library.json"
const ASSETS_REQUIRES = "user_assets.v1"
// 战役发布携带项目内容快照（Lead 2026-12-07 指令）：独立 campaign/content.json，
// manifest 增加 require project_content.v1，campaign.json 增 content 指针指向该文件。
// 仅战役版本携带（地图发布不涉及内容快照）。
export const CAMPAIGN_CONTENT_PATH = "campaign/content.json"
const PROJECT_CONTENT_REQUIRES = "project_content.v1"
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable"
const PROJECT_NOT_FOUND = "找不到游戏档案。"
const MAP_NOT_FOUND = "找不到地图草稿。"
const RELEASE_NOT_FOUND = "找不到发布版本。"
const BLOB_NOT_FOUND = "找不到内容文件。"

// 默认发布存储：与 database 同级的 releases 目录（可被 createApp 的 releasesRoot 覆盖）。
export function defaultReleasesRoot(database) {
  return join(dirname(database), "releases")
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isUUID(value) {
  return typeof value === "string" && UUID_PATTERN.test(value)
}

// 不存在返回 null；文件损坏（非法 JSON）原样抛出，交给通用 500 处理器。
function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  }
}

// 原子写入：临时文件 + rename，与 maps.mjs / app.mjs 同一写法。
function writeJsonFile(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.tmp`
  writeFileSync(temporary, JSON.stringify(value, null, "\t") + "\n", { mode: 0o600 })
  renameSync(temporary, path)
}

function serverIdentityPath(releasesRoot) {
  return join(releasesRoot, "server.json")
}

// 服务器 ID：首次访问生成并持久化。身份只生成一次，之后地址或端口变动不影响。
function serverIdentity(releasesRoot) {
  const stored = readJsonFile(serverIdentityPath(releasesRoot))
  if (isPlainObject(stored) && isUUID(stored.id)) return stored.id
  const identity = { id: randomUUID(), createdAt: new Date().toISOString() }
  writeJsonFile(serverIdentityPath(releasesRoot), identity)
  return identity.id
}

export function projectCatalogPath(releasesRoot, projectId) {
  return join(releasesRoot, projectId, "catalog.json")
}

export function manifestPath(releasesRoot, projectId, version) {
  return join(releasesRoot, projectId, "releases", version, "manifest.json")
}

function blobPath(releasesRoot, sha256) {
  return join(releasesRoot, "blobs", sha256)
}

export function readCatalog(releasesRoot, projectId) {
  const catalog = readJsonFile(projectCatalogPath(releasesRoot, projectId))
  return isPlainObject(catalog) ? catalog : null
}

// 发布字节格式与导出一致（tab 缩进 + 尾换行）：blob 可直接交给 load_battlefield_inline。
export function documentBytes(document) {
  return Buffer.from(JSON.stringify(document, null, "\t") + "\n", "utf8")
}

// 键排序的规范化序列化：依赖指纹不受对象键插入顺序影响。
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}

// 发布依赖收集：解析全部文档引用 → 项目库当前描述符快照（documents 为文档数组，
// campaign 发布跨关卡聚合，P2 单战场直发传 [document]）。
// 返回 {assets: Map<id, descriptor>, fingerprint}；缺引用/缺字节返回 {error, path}（422 定位）。
export function collectReleaseDependencies(assetsRoot, projectId, documents) {
  const references = new Map()
  for (const document of documents) {
    for (const [assetId, path] of collectReferencedAssetIds(document)) {
      if (!references.has(assetId)) references.set(assetId, path)
    }
  }
  if (references.size === 0) return { assets: new Map(), fingerprint: "" }

  const library = readLibrary(assetsRoot, projectId)
  const byId = new Map(library.assets.map((asset) => [asset.id, asset]))
  const assets = new Map()
  for (const [assetId, path] of references) {
    const descriptor = byId.get(assetId)
    if (!isPlainObject(descriptor)) {
      return { error: `发布失败：项目素材库中不存在 asset_id "${assetId}"，请先在素材页补齐或移除该引用。`, path }
    }
    if (typeof descriptor.sha256 !== "string" || !SHA256_PATTERN.test(descriptor.sha256)) {
      return { error: `发布失败：素材 "${assetId}" 尚未上传图片字节（sha256 为空），请先完成上传。`, path: `${path}.sha256` }
    }
    assets.set(assetId, descriptor)
  }

  // 档案槽位字节校验：对话复合引用（#avatar / #expression: / #voice:）指向的
  // 档案条目必须已上传字节（sha256 非空），与主图同门槛；悬空槽位发布即拒。
  for (let index = 0; index < documents.length; index += 1) {
    const dialogues = documents[index].dialogues
    if (!Array.isArray(dialogues)) continue
    for (let nodeIndex = 0; nodeIndex < dialogues.length; nodeIndex += 1) {
      const node = dialogues[nodeIndex]
      if (!isPlainObject(node)) continue
      for (const field of ["left_portrait", "right_portrait", "voice"]) {
        const ref = splitAssetRef(node[field])
        if (!ref || !ref.slot) continue
        const descriptor = assets.get(ref.assetId)
        if (!descriptor) continue
        const entry =
          ref.slot === "avatar"
            ? descriptor.profile?.avatar
            : ref.slot === "expression"
              ? descriptor.profile?.expressions?.[ref.key]
              : descriptor.profile?.voices?.[ref.key]
        if (!isPlainObject(entry) || typeof entry.sha256 !== "string" || entry.sha256 === "") {
          return {
            error: `发布失败：角色 "${ref.assetId}" 未上传档案槽位 ${ref.slot}:${ref.key} 的字节，请先在角色档案页完成上传。`,
            path: `dialogues[${nodeIndex}].${field}`,
          }
        }
      }
    }
  }

  // 指纹 = 被引素材 id + 规范化描述符 + 原图哈希 的排序摘要：同修订但依赖变化 → 新版本。
  const parts = [...assets.entries()]
    .map(([assetId, descriptor]) => `${assetId}\t${descriptor.sha256}\t${canonicalJson(descriptor)}`)
    .sort()
  const fingerprint = createHash("sha256").update(parts.join("\n"), "utf8").digest("hex")
  return { assets, fingerprint }
}

// 发布 entry.json：user_assets 快照在发布时从项目库重新固化（草稿内快照可能过期）。
export function publishedDocument(document, assets) {
  if (assets.size === 0) return document
  const userAssets = {}
  for (const assetId of [...assets.keys()].sort()) userAssets[assetId] = assets.get(assetId)
  return { ...document, user_assets: userAssets }
}
// 发布素材固化计划：把被引素材的字节与 assets/library.json 登记为发布文件
// （内容寻址，命中即跳过）。baseFiles 为已登记的主产物文件（P2 单战场 entry；
// P4 战役 campaign.json + campaign/levels/*.json）。不设文件数/单文件/总量预算
// （内置档案带角色语音样本，预算挡内容）；正确性校验保留（字节缺失报错）。
// 返回 {files, blobs} 或 {error, path?}。
export function planAssetFiles({ assetsRoot, assets, baseFiles }) {
  const extraFiles = []
  const assetBlobs = []
  const includedAssets = new Set()
  if (assets.size > 0) {
    const sortedAssets = [...assets.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    const libraryBytes = Buffer.from(
      JSON.stringify({ version: 1, updated_ms: Date.now(), settings: {}, assets: sortedAssets }, null, "\t") + "\n",
      "utf8",
    )
    const librarySha = createHash("sha256").update(libraryBytes).digest("hex")
    assetBlobs.push({ sha256: librarySha, bytes: libraryBytes })
    extraFiles.push({ path: ASSET_LIBRARY_PATH, sha256: librarySha, size: libraryBytes.length, mediaType: "application/json" })

    for (const descriptor of sortedAssets) {
      if (includedAssets.has(descriptor.sha256)) continue
      includedAssets.add(descriptor.sha256)
      let source
      try {
        source = readFileSync(assetBlobPath(assetsRoot, descriptor.sha256))
      } catch (error) {
        if (error.code === "ENOENT") {
          return { error: `发布失败：素材 "${descriptor.id}" 的图片字节文件缺失，请重新上传后再发布。`, path: `assets[${descriptor.id}].sha256` }
        }
        throw error
      }
      if (source.subarray(0, 3).toString("ascii") === "GIF") {
        return { error: `素材 ${descriptor.id} 需使用 PNG、JPEG 或 WebP。`, path: `assets[${descriptor.id}]` }
      }
      if (createHash("sha256").update(source).digest("hex") !== descriptor.sha256) {
        return { error: `素材 ${descriptor.id} 的内容校验失败，请重新上传。`, path: `assets[${descriptor.id}].sha256` }
      }
      assetBlobs.push({ sha256: descriptor.sha256, bytes: source })
      extraFiles.push({
        path: `blobs/${descriptor.sha256.slice(0, 2)}/${descriptor.sha256}`,
        sha256: descriptor.sha256,
        size: source.length,
        mediaType: "application/octet-stream",
      })

      // 角色档案子资源（profile）：头像 / 表情 / 语音一并打包（同校验、无预算；
      // sha256 为空的待上传条目跳过）。图片子资源同主图拒 GIF；音频无此约束。
      if (isPlainObject(descriptor.profile)) {
        const profileEntries = []
        if (isPlainObject(descriptor.profile.avatar) && descriptor.profile.avatar.sha256) {
          profileEntries.push({ entry: descriptor.profile.avatar, label: "avatar" })
        }
        if (isPlainObject(descriptor.profile.turnaround) && descriptor.profile.turnaround.sha256) {
          profileEntries.push({ entry: descriptor.profile.turnaround, label: "turnaround" })
        }
        for (const [collection, prefix] of [
          ["expressions", "expression"],
          ["voices", "voice"],
        ]) {
          if (isPlainObject(descriptor.profile[collection])) {
            for (const key of Object.keys(descriptor.profile[collection]).sort()) {
              const entry = descriptor.profile[collection][key]
              if (isPlainObject(entry) && entry.sha256) profileEntries.push({ entry, label: `${prefix}/${key}` })
            }
          }
        }
        for (const { entry, label } of profileEntries) {
          if (includedAssets.has(entry.sha256)) continue
          includedAssets.add(entry.sha256)
          let entrySource
          try {
            entrySource = readFileSync(assetBlobPath(assetsRoot, entry.sha256))
          } catch (error) {
            if (error.code === "ENOENT") {
              return {
                error: `发布失败：素材 "${descriptor.id}" 的档案 ${label} 字节文件缺失，请重新上传后再发布。`,
                path: `assets[${descriptor.id}].profile`,
              }
            }
            throw error
          }
          if (!entry.mime && entrySource.subarray(0, 3).toString("ascii") === "GIF") {
            return { error: `素材 ${descriptor.id} 的档案 ${label} 需使用 PNG、JPEG 或 WebP。`, path: `assets[${descriptor.id}].profile` }
          }
          if (createHash("sha256").update(entrySource).digest("hex") !== entry.sha256) {
            return { error: `素材 ${descriptor.id} 的档案 ${label} 内容校验失败，请重新上传。`, path: `assets[${descriptor.id}].profile` }
          }
          assetBlobs.push({ sha256: entry.sha256, bytes: entrySource })
          extraFiles.push({
            path: `blobs/${entry.sha256.slice(0, 2)}/${entry.sha256}`,
            sha256: entry.sha256,
            size: entrySource.length,
            mediaType: "application/octet-stream",
          })
        }
      }
    }
  }
  return { files: extraFiles, blobs: assetBlobs }
}

// 清单 v1：字段与顺序对齐计划 §4 的结构示意；素材依赖以 files 追加（加法兼容，schema 仍 v1）。
// record 为目录记录自描述：发布在「清单已落盘、目录未登记」之间中断时，
// 重发请求可凭清单内的 record 恢复目录登记，避免 nextVersion 死锁（见 recoverCatalogRecord）。
export function buildManifest({ projectId, version, draftRevision, sha256, size, extraFiles = [], hasAssets, record }) {
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    projectId,
    version,
    draftRevision,
    record,
    requires: hasAssets ? [...REQUIRES, ASSETS_REQUIRES] : [...REQUIRES],
    entry: { kind: "battlefield", path: ENTRY_PATH },
    files: [{ path: ENTRY_PATH, sha256, size, mediaType: ENTRY_MEDIA_TYPE }, ...extraFiles],
  }
}

// 中断恢复：把清单自带的 record 补登记进目录。nextVersion 取 max（清单可能比目录新），
// recommendedVersion 只在目录还没有推荐指针时才设——中断恢复不得覆盖用户显式切换的指针。
function recoverCatalogRecord(catalog, version, record) {
  catalog.releases[version] = record
  catalog.nextVersion = Math.max(Number(catalog.nextVersion ?? 1), Number(version) + 1)
  if (typeof catalog.recommendedVersion !== "string") catalog.recommendedVersion = version
}

// 发布身份比较（不含 createdAt）：重发请求与磁盘清单是「同一发布」才允许恢复；
// 身份字段任一不同（地图修订、依赖指纹、战役关卡身份）说明是不同发布，维持原冲突报错。
function sameReleaseIdentity(candidate, pending) {
  if (!isPlainObject(candidate)) return false
  const identityOf = (record) => {
    const { createdAt: _createdAt, ...identity } = record
    return canonicalJson(identity)
  }
  return identityOf(candidate) === identityOf(pending)
}

// 内容寻址写入：同哈希即同内容，命中即跳过，天然跨项目去重。
export function saveBlob(releasesRoot, sha256, bytes) {
  const path = blobPath(releasesRoot, sha256)
  if (existsSync(path)) return
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.tmp`
  writeFileSync(temporary, bytes, { mode: 0o600 })
  renameSync(temporary, path)
}

function releaseBody({ version, record, manifest }) {
  return {
    version,
    release: {
      mapId: record.mapId,
      draftRevision: record.draftRevision,
      createdAt: record.createdAt,
      manifest: `/api/v1/catalog/${manifest.projectId}/releases/${version}/manifest`,
    },
    manifest,
    validation: { ok: true, requires: [...REQUIRES] },
  }
}

// 战役产物路径：campaign/campaign.json + campaign/levels/<i>.json（1 起序）。
// campaign.json 与 Godot 侧 CampaignConfig.parse_config 同构；levels[i].source 写包内
// 相对路径，安装器物化时重写为实际 user:// 路径（parse_config 要求 res:// 可装载）。
export function buildCampaignDocument(entries) {
  return {
    version: 1,
    levels: entries.map((entry, index) => {
      const level = {
        index,
        id: entry.campaignId ?? entry.levelId,
        name: entry.name,
        source: `campaign/levels/${index + 1}.json`,
      }
      if (entry.rewards !== undefined) level.rewards = entry.rewards
      return level
    }),
    // 内容快照指针：包内相对路径，与 levels[].source 同风格（安装器物化时重写为实际路径）。
    content: CAMPAIGN_CONTENT_PATH,
    rewards: {},
  }
}

// campaignBytes/levelFiles 由调用方先序列化好（bytes 与哈希一一对应，避免重复计算）。
// levelFiles 每项 { path, sha256, size, mediaType }，与 files[].path 一致。
// levels[] 的 levelRevision 为关卡信封修订（Lead 2026-12-07 指令：纳入发布元数据）。
export function buildCampaignManifest({ projectId, version, levelsKey, entries, campaignFile, levelFiles, contentFile, extraFiles = [], hasAssets, record }) {
  const requires = [...REQUIRES, "campaign.v1", PROJECT_CONTENT_REQUIRES]
  if (hasAssets) requires.push(ASSETS_REQUIRES)
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    kind: "campaign",
    projectId,
    version,
    levelsKey,
    record,
    requires,
    entry: { kind: "campaign", path: "campaign/campaign.json" },
    levels: entries.map((entry, index) => ({
      levelId: entry.levelId,
      campaignId: entry.campaignId,
      levelRevision: entry.levelRevision,
      mapId: entry.mapId,
      mapRevision: entry.mapRevision,
      path: `campaign/levels/${index + 1}.json`,
      id: entry.campaignId ?? entry.levelId,
      name: entry.name,
    })),
    files: [{ ...campaignFile, path: "campaign/campaign.json" }, ...levelFiles, contentFile, ...extraFiles],
  }
}

function campaignReleaseBody({ version, record, manifest }) {
  return {
    version,
    release: {
      kind: "campaign",
      levels: record.levels,
      createdAt: record.createdAt,
      manifest: `/api/v1/catalog/${manifest.projectId}/releases/${version}/manifest`,
    },
    manifest,
    validation: { ok: true, requires: manifest.requires },
  }
}

const PERMIT_ALL = { write: () => true, preview: () => true }

export function registerReleaseRoutes(app, { releasesRoot, mapsRoot, assetsRoot, projectExists, findProject, authorize = PERMIT_ALL, live }) {
  // 发布/推荐指针变化后即时重建实时本地视图（失败仅告警，不影响发布响应）。
  const rebuildLive = (projectId) => live?.rebuild(projectId)
  // UUID 校验必须先于任何文件路径拼接（挡路径穿越）；未知项目一律 404。
  function requireProject(request, response) {
    const { projectId } = request.params
    if (!isUUID(projectId) || !projectExists(projectId)) {
      response.status(404).json({ error: PROJECT_NOT_FOUND })
      return false
    }
    return true
  }

  app.post("/api/v1/projects/:projectId/releases", (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const { projectId } = request.params

    const body = isPlainObject(request.body) ? request.body : {}
    const { mapId, revision } = body
    if (!isUUID(typeof mapId === "string" ? mapId : "")) {
      return response.status(400).json({ error: "mapId 必须是地图草稿 UUID。", path: "mapId" })
    }
    if (!Number.isInteger(revision) || revision < 1) {
      return response.status(400).json({ error: "revision 必须是不小于 1 的整数。", path: "revision" })
    }

    // 只发布当前已保存修订：草稿存储不留历史，旧修订内容已被覆盖、无法取回。
    const envelope = readJsonFile(mapPath(mapsRoot, projectId, mapId))
    if (!isPlainObject(envelope)) {
      return response.status(404).json({ error: MAP_NOT_FOUND })
    }
    if (revision !== envelope.revision) {
      return response.status(409).json({ error: "草稿修订已更新，只能发布当前已保存的修订。", revision: envelope.revision })
    }
    const document = isPlainObject(envelope.document) ? envelope.document : {}
    // 发布前重跑共享校验并作为验证结果返回：正常与保存时一致，此处防御信封被外部改写。
    try {
      inspectBattlefield(document)
    } catch (error) {
      if (error instanceof BattlefieldError) return response.status(400).json({ error: error.message, path: error.path })
      throw error
    }

    // 发布依赖解析在写任何文件之前：缺引用/缺字节直接 422 定位，不留半成品。
    const dependencies = collectReleaseDependencies(assetsRoot, projectId, [document])
    if (dependencies.error) {
      return response.status(422).json({ error: dependencies.error, path: dependencies.path })
    }

    const catalog = readCatalog(releasesRoot, projectId) ?? {
      projectId,
      nextVersion: 1,
      recommendedVersion: null,
      releases: {},
    }
    // 幂等：同一 (mapId, draftRevision, depsFingerprint) 已发布 → 返回原版本与原清单，不落任何新文件。
    // 旧记录无 depsFingerprint 字段视为空串，与无素材发布兼容。
    const published = Object.entries(catalog.releases ?? {}).find(
      ([, record]) =>
        isPlainObject(record) &&
        record.mapId === mapId &&
        record.draftRevision === revision &&
        (record.depsFingerprint ?? "") === dependencies.fingerprint,
    )
    if (published) {
      const [version, record] = published
      const manifest = readJsonFile(manifestPath(releasesRoot, projectId, version))
      if (!isPlainObject(manifest)) throw new Error(`发布清单缺失：${projectId}@${version}`)
      rebuildLive(projectId)
      return response.status(200).json(releaseBody({ version, record, manifest }))
    }

    const version = String(catalog.nextVersion ?? 1)
    if (!VERSION_PATTERN.test(version)) throw new Error(`非法发布版本号：${version}`)

    // 发布快照：user_assets 从项目库重新固化，草稿内的过期快照不带入发布版。
    const snapshot = publishedDocument(document, dependencies.assets)
    const bytes = documentBytes(snapshot)
    const sha256 = createHash("sha256").update(bytes).digest("hex")

    // 素材文件先行入库（内容寻址，命中即跳过）：assets/library.json + 引用原图。
    // 原图沿用 assets 侧 blobs/<sha前2>/<sha> 布局，Godot 端把 adapter root 指到物化
    // version_dir 即可按描述符 sha256 解析；mediaType 为字节流（无扩展名、魔数解码）。
    const plan = planAssetFiles({
      assetsRoot,
      assets: dependencies.assets,
      baseFiles: [{ path: ENTRY_PATH, sha256, size: bytes.length, mediaType: ENTRY_MEDIA_TYPE }],
    })
    if (plan.error) {
      return response.status(422).json({ error: plan.error, ...(plan.path === undefined ? {} : { path: plan.path }) })
    }

    // 写序：先写内容，再写不可变清单，最后更新公共目录。
    for (const blob of plan.blobs) saveBlob(releasesRoot, blob.sha256, blob.bytes)
    saveBlob(releasesRoot, sha256, bytes)
    const record = {
      mapId,
      draftRevision: revision,
      createdAt: new Date().toISOString(),
      depsFingerprint: dependencies.fingerprint,
    }
    const manifest = buildManifest({
      projectId,
      version,
      draftRevision: revision,
      sha256,
      size: bytes.length,
      extraFiles: plan.files,
      hasAssets: dependencies.assets.size > 0,
      record,
    })
    const manifestFile = manifestPath(releasesRoot, projectId, version)
    if (existsSync(manifestFile)) {
      // 中断恢复：上一请求在清单落盘后、目录登记前中断。清单自带 record 自描述，
      // 且身份与本次发布一致 → 补登记（保留原 createdAt）并按发布成功返回。
      const existing = readJsonFile(manifestFile)
      if (!isPlainObject(existing) || existing.version !== version || !sameReleaseIdentity(existing.record, record)) {
        throw new Error(`发布清单已存在：${projectId}@${version}`)
      }
      recoverCatalogRecord(catalog, version, existing.record)
      writeJsonFile(projectCatalogPath(releasesRoot, projectId), catalog)
      rebuildLive(projectId)
      return response.status(201).json(releaseBody({ version, record: catalog.releases[version], manifest: existing }))
    }
    writeJsonFile(manifestFile, manifest)

    catalog.releases[version] = record
    catalog.nextVersion = Number(version) + 1
    catalog.recommendedVersion = version
    writeJsonFile(projectCatalogPath(releasesRoot, projectId), catalog)

    rebuildLive(projectId)
    response.status(201).json(releaseBody({ version, record, manifest }))
  })

  // 战役发布：按 levelIds 顺序，每关以其锁定的地图修订（缺省最新）合成战场产物，
  // 组装 campaign/campaign.json + campaign/levels/*.json；素材固化与 P2 单战场同一套计划。
  // 幂等键：kind + levelsKey + depsFingerprint。levelsKey 每关记
  // levelId@lvl<信封修订>@<mapId>@<mapRevision>——关卡信封修订（草稿乐观锁）与目标
  // 地图都纳入身份：改关卡草稿（目标/单位/奖励等）而底图修订不变时必须产生新版本，
  // 不能误命中旧发布（Lead 2026-12-07 指令）。旧记录 levelsKey 不含信封修订段，
  // 与新键永不相等，因此迁移期重发会落新版本（一次性，可接受）。
  app.post("/api/v1/projects/:projectId/campaign-releases", (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const { projectId } = request.params

    const body = isPlainObject(request.body) ? request.body : {}
    const levelIds = body.levelIds
    if (!Array.isArray(levelIds) || levelIds.length === 0) {
      return response.status(400).json({ error: "levelIds 必须是非空数组。", path: "levelIds" })
    }
    const seen = new Set()
    for (const [index, id] of levelIds.entries()) {
      if (!isUUID(typeof id === "string" ? id : "")) {
        return response.status(400).json({ error: "levelIds 每项必须是关卡 UUID。", path: `levelIds[${index}]` })
      }
      if (seen.has(id)) {
        return response.status(400).json({ error: `关卡重复：${id}`, path: `levelIds[${index}]` })
      }
      seen.add(id)
    }
    // 稳定关卡 ID（可选）：新档案的战役关卡保留 data/campaign.json 的源 ID（如
    // plains_skirmish），存档/进度引用不随发布版本漂移；null = 该关回退关卡 UUID。
    // 与 levelIds 一一对应（null 占位）；全局唯一、小写字母开头、a-z0-9_.- 且 ≤64 字符。
    const campaignLevelIds = body.campaignLevelIds
    if (campaignLevelIds !== undefined) {
      if (!Array.isArray(campaignLevelIds) || campaignLevelIds.length !== levelIds.length) {
        return response.status(400).json({ error: "campaignLevelIds 必须是与 levelIds 等长的数组。", path: "campaignLevelIds" })
      }
      const seenCampaignIds = new Set()
      for (const [index, id] of campaignLevelIds.entries()) {
        if (id !== null && (typeof id !== "string" || !/^[a-z][a-z0-9_.-]{0,63}$/.test(id))) {
          return response.status(400).json({
            error: "campaignLevelIds 每项必须是 null 或小写字母开头、仅含 a-z0-9_.- 且不超过 64 字符的 ID。",
            path: `campaignLevelIds[${index}]`,
          })
        }
        if (id !== null) {
          if (seenCampaignIds.has(id)) {
            return response.status(400).json({ error: `campaignLevelIds 重复：${id}`, path: `campaignLevelIds[${index}]` })
          }
          seenCampaignIds.add(id)
        }
      }
    }

    const entries = []
    const documents = []
    for (const [index, levelId] of levelIds.entries()) {
      const envelope = readLevelEnvelope(levelPath(mapsRoot, projectId, levelId))
      if (!isPlainObject(envelope)) {
        return response.status(404).json({ error: `找不到关卡：${levelId}`, path: `levelIds[${index}]` })
      }
      const levelDocument = isPlainObject(envelope.document) ? envelope.document : {}
      const mapEnvelope = readJsonFile(mapPath(mapsRoot, projectId, levelDocument.mapId))
      if (!isPlainObject(mapEnvelope)) {
        return response.status(404).json({ error: `关卡 ${levelId} 引用的地图草稿不存在。`, path: `levelIds[${index}]` })
      }
      if (levelDocument.mapRevision !== undefined && levelDocument.mapRevision !== mapEnvelope.revision) {
        return response.status(409).json({
          error: `关卡 ${levelId} 锁定的地图修订已过期，请更新关卡或改为跟随最新修订。`,
          revision: mapEnvelope.revision,
        })
      }
      // 发布前重跑合成与共享校验：关卡保存时已校验过，此处防御信封被外部改写。
      let compiled
      try {
        compiled = compileLevel(mapEnvelope.document, levelDocument)
        const dialogueIssue = validateDialogue(compiled.dialogues, `levels[${index}].dialogues`)
        if (dialogueIssue) return response.status(400).json(dialogueIssue)
        inspectBattlefield(compiled)
      } catch (error) {
        if (error instanceof BattlefieldError) return response.status(400).json({ error: error.message, path: error.path })
        throw error
      }
      let rewards
      if (levelDocument.rewards !== undefined) {
        const check = validateRewardsStructure(levelDocument.rewards, `levels[${index}].rewards`)
        if (check.error) return response.status(400).json(check)
        rewards = check.rewards
      }
      const mapDocument = isPlainObject(mapEnvelope.document) ? mapEnvelope.document : {}
      const fallbackName = typeof mapDocument.name === "string" && mapDocument.name.trim() ? mapDocument.name.trim() : `关卡 ${index + 1}`
      const name = typeof levelDocument.name === "string" && levelDocument.name.trim() ? levelDocument.name.trim() : fallbackName
      entries.push({
        levelId,
        campaignId: campaignLevelIds?.[index] ?? undefined,
        levelRevision: envelope.revision,
        name,
        mapId: levelDocument.mapId,
        mapRevision: levelDocument.mapRevision ?? mapEnvelope.revision,
        rewards,
      })
      documents.push(compiled)
    }

    // 依赖解析在写任何文件之前：缺引用/缺字节直接 422 定位，不留半成品。
    const dependencies = collectReleaseDependencies(assetsRoot, projectId, documents)
    if (dependencies.error) {
      return response.status(422).json({ error: dependencies.error, path: dependencies.path })
    }

    const catalog = readCatalog(releasesRoot, projectId) ?? {
      projectId,
      nextVersion: 1,
      recommendedVersion: null,
      releases: {},
    }
    // 项目内容快照（Lead 2026-12-07 指令）：body.content 缺省 = 全内置表；
    // 提供时逐表校验 + 归一化（缺表回填内置），随包固化为 campaign/content.json。
    // 幂等：快照字节指纹纳入发布身份，同关卡不同内容必落新版本。
    const contentSource = body.content
    if (contentSource !== undefined && !isPlainObject(contentSource)) {
      return response.status(400).json({ error: "content 必须是项目内容快照对象。", path: "content" })
    }
    const builtinLoad = loadBuiltinTables()
    if (builtinLoad.error) {
      throw new Error(`内置内容表不可用：${builtinLoad.error}`)
    }
    const contentCheck = validateProjectContent(contentSource ?? {}, { builtin: builtinLoad.tables })
    if (!contentCheck.ok) {
      const [first] = contentCheck.errors
      return response.status(400).json({ error: first.message, path: first.path })
    }
    const contentSnapshot = contentCheck.snapshot
    const contentJsonBytes = documentBytes(contentSnapshot)
    const contentFingerprint = createHash("sha256").update(contentJsonBytes).digest("hex")
    const levelsKey = entries
      .map(
        (entry) =>
          `${entry.levelId}@lvl${entry.levelRevision}@${entry.mapId}@${entry.mapRevision}@${entry.campaignId ?? ""}`,
      )
      .join("|")
    const published = Object.entries(catalog.releases ?? {}).find(
      ([, record]) =>
        isPlainObject(record) &&
        record.kind === "campaign" &&
        record.levelsKey === levelsKey &&
        (record.depsFingerprint ?? "") === dependencies.fingerprint &&
        (record.contentFingerprint ?? "") === contentFingerprint,
    )
    if (published) {
      const [version, record] = published
      const manifest = readJsonFile(manifestPath(releasesRoot, projectId, version))
      if (!isPlainObject(manifest)) throw new Error(`发布清单缺失：${projectId}@${version}`)
      rebuildLive(projectId)
      return response.status(200).json(campaignReleaseBody({ version, record, manifest }))
    }

    const version = String(catalog.nextVersion ?? 1)
    if (!VERSION_PATTERN.test(version)) throw new Error(`非法发布版本号：${version}`)

    // 产物字节：campaign.json + 每关固化快照 + 内容快照（user_assets 从项目库重新固化）。
    const campaignBytes = documentBytes(buildCampaignDocument(entries))
    const contentFiles = [
      {
        path: "campaign/campaign.json",
        sha256: createHash("sha256").update(campaignBytes).digest("hex"),
        size: campaignBytes.length,
        mediaType: "application/json",
      },
    ]
    const contentBlobs = [{ sha256: contentFiles[0].sha256, bytes: campaignBytes }]
    for (const [index, document] of documents.entries()) {
      const bytes = documentBytes(publishedDocument(document, dependencies.assets))
      const sha256 = createHash("sha256").update(bytes).digest("hex")
      const file = { path: `campaign/levels/${index + 1}.json`, sha256, size: bytes.length, mediaType: "application/json" }
      contentFiles.push(file)
      contentBlobs.push({ sha256, bytes })
    }
    contentFiles.push({
      path: CAMPAIGN_CONTENT_PATH,
      sha256: contentFingerprint,
      size: contentJsonBytes.length,
      mediaType: "application/json",
    })
    contentBlobs.push({ sha256: contentFingerprint, bytes: contentJsonBytes })

    const plan = planAssetFiles({
      assetsRoot,
      assets: dependencies.assets,
      baseFiles: contentFiles,
    })
    if (plan.error) {
      return response.status(422).json({ error: plan.error, ...(plan.path === undefined ? {} : { path: plan.path }) })
    }

    // 角色图集定位：快照 characters 的 file 若非 res:// 前缀，必须命中发布包内文件路径
    //（campaign/*.json + assets/library.json + blobs/...）。当前发布包不打包图集字节，
    // 因此实践中的合法写法是 res:// 引用游戏内置图集；相对路径待图集纳入打包后自动放行。
    if (contentSnapshot.characters !== undefined) {
      const manifestPaths = new Set([
        ...contentFiles.map((file) => file.path),
        ...plan.files.map((file) => file.path),
      ])
      const characterCheck = validateCharacters(contentSnapshot.characters, { manifestPaths })
      if (!characterCheck.ok) {
        const [first] = characterCheck.errors
        return response.status(400).json({ error: first.message, path: first.path })
      }
    }

    // 写序：先写内容，再写不可变清单，最后更新公共目录。
    for (const blob of plan.blobs) saveBlob(releasesRoot, blob.sha256, blob.bytes)
    for (const blob of contentBlobs) saveBlob(releasesRoot, blob.sha256, blob.bytes)
    const record = {
      kind: "campaign",
      levelsKey,
      levels: entries.map(({ levelId, campaignId, levelRevision, mapId, mapRevision }) => ({
        levelId,
        campaignId,
        levelRevision,
        mapId,
        mapRevision,
      })),
      createdAt: new Date().toISOString(),
      depsFingerprint: dependencies.fingerprint,
      contentFingerprint,
    }
    const manifest = buildCampaignManifest({
      projectId,
      version,
      levelsKey,
      entries,
      campaignFile: contentFiles[0],
      levelFiles: contentFiles.slice(1, 1 + documents.length),
      contentFile: contentFiles[contentFiles.length - 1],
      extraFiles: plan.files,
      hasAssets: dependencies.assets.size > 0,
      record,
    })
    const manifestFile = manifestPath(releasesRoot, projectId, version)
    if (existsSync(manifestFile)) {
      // 中断恢复：与单战场发布同一策略——清单自带 record，身份一致即补登记。
      const existing = readJsonFile(manifestFile)
      if (!isPlainObject(existing) || existing.version !== version || !sameReleaseIdentity(existing.record, record)) {
        throw new Error(`发布清单已存在：${projectId}@${version}`)
      }
      recoverCatalogRecord(catalog, version, existing.record)
      writeJsonFile(projectCatalogPath(releasesRoot, projectId), catalog)
      rebuildLive(projectId)
      return response
        .status(201)
        .json(campaignReleaseBody({ version, record: catalog.releases[version], manifest: existing }))
    }
    writeJsonFile(manifestFile, manifest)

    catalog.releases[version] = record
    catalog.nextVersion = Number(version) + 1
    catalog.recommendedVersion = version
    writeJsonFile(projectCatalogPath(releasesRoot, projectId), catalog)

    rebuildLive(projectId)
    response.status(201).json(campaignReleaseBody({ version, record, manifest }))
  })

  // 版本历史（公开只读）：固定版本与推荐指针一目了然；已安装客户端按自身版本继续下载，
  // 切换推荐指针不影响任何已发布版本的可用性（下载与存档固定版不动）。
  app.get("/api/v1/projects/:projectId/releases", (request, response) => {
    if (!requireProject(request, response)) return
    const { projectId } = request.params
    const catalog = readCatalog(releasesRoot, projectId)
    const releases = Object.entries(catalog?.releases ?? {})
      .filter(([version]) => VERSION_PATTERN.test(version) && isPlainObject(catalog.releases[version]))
      .sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([version, record]) => ({ version, ...record }))
    response.json({
      projectId,
      recommendedVersion: typeof catalog?.recommendedVersion === "string" ? catalog.recommendedVersion : null,
      releases,
    })
  })

  // 推荐版本指针切换（写权限）：只原子更新目录指针，不触碰任何版本内容；
  // 回滚 = 把指针切回旧版本，旧版本字节与清单从未被改动。
  app.put("/api/v1/projects/:projectId/recommended", (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const { projectId } = request.params

    const body = isPlainObject(request.body) ? request.body : {}
    const { version } = body
    if (typeof version !== "string" || !VERSION_PATTERN.test(version)) {
      return response.status(400).json({ error: "version 必须是不带前导零的发布版本号字符串。", path: "version" })
    }
    const catalog = readCatalog(releasesRoot, projectId)
    if (!catalog || !Object.hasOwn(catalog.releases ?? {}, version)) {
      return response.status(404).json({ error: RELEASE_NOT_FOUND })
    }
    const previous = typeof catalog.recommendedVersion === "string" ? catalog.recommendedVersion : null
    catalog.recommendedVersion = version
    writeJsonFile(projectCatalogPath(releasesRoot, projectId), catalog)
    rebuildLive(projectId)
    response.json({ projectId, recommendedVersion: version, previous })
  })

  app.get("/api/v1/catalog", (_request, response) => {
    const serverId = serverIdentity(releasesRoot)
    let names
    try {
      names = readdirSync(releasesRoot)
    } catch (error) {
      if (error.code === "ENOENT") names = []
      else throw error
    }
    const projects = []
    for (const name of names) {
      // 只认 UUID 目录（blobs 与 server.json 自动排除），且必须有发布登记才进目录。
      if (!isUUID(name)) continue
      const catalog = readCatalog(releasesRoot, name)
      if (!catalog) continue
      const project = findProject(name)
      projects.push({
        id: name,
        name: project?.name ?? "未知档案",
        recommendedVersion: typeof catalog.recommendedVersion === "string" ? catalog.recommendedVersion : null,
      })
    }
    projects.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    response.json({ schemaVersion: MANIFEST_SCHEMA_VERSION, serverId, projects })
  })

  const releasePath = "/api/v1/catalog/:projectId/releases/:version"
  app.get(releasePath + "/manifest", (request, response) => sendPublishedRelease(request, response, false))
  app.get(releasePath + "/package.zip", (request, response) => sendPublishedRelease(request, response, true))

  function sendPublishedRelease(request, response, asArchive) {
    const { projectId, version } = request.params
    // 参数校验先于任何路径拼接：UUID 与版本号格式拒绝穿越段与多余前缀（如 01、1.0）。
    if (!isUUID(projectId) || !projectExists(projectId)) {
      return response.status(404).json({ error: PROJECT_NOT_FOUND })
    }
    const catalog = readCatalog(releasesRoot, projectId)
    if (!VERSION_PATTERN.test(version) || !Object.hasOwn(catalog?.releases ?? {}, version)) {
      return response.status(404).json({ error: RELEASE_NOT_FOUND })
    }
    const manifest = readJsonFile(manifestPath(releasesRoot, projectId, version))
    if (!isPlainObject(manifest)) {
      return response.status(404).json({ error: RELEASE_NOT_FOUND })
    }
    if (asArchive) {
      const serverId = serverIdentity(releasesRoot)
      const entries = [["manifest.json", Buffer.from(JSON.stringify({ ...manifest, serverId }) + "\n")]]
      for (const { path, sha256, size } of manifest.files) {
        if (!SHA256_PATTERN.test(sha256)) throw new Error(`发布清单包含无效哈希：${path}`)
        const bytes = readFileSync(blobPath(releasesRoot, sha256))
        if (bytes.length !== size || createHash("sha256").update(bytes).digest("hex") !== sha256) {
          throw new Error(`发布文件校验失败：${path}`)
        }
        entries.push([path, bytes])
      }
      const archive = zipSync(Object.fromEntries(entries), { level: 0, mtime: new Date(2000, 0, 1) })
      response.attachment(`studio-${projectId}-${version}.zip`)
      response.setHeader("Cache-Control", IMMUTABLE_CACHE)
      return response.send(Buffer.from(archive))
    }
    response.setHeader("Content-Type", "application/json; charset=utf-8")
    response.setHeader("Cache-Control", IMMUTABLE_CACHE)
    response.send(JSON.stringify(manifest, null, "\t") + "\n")
  }

  app.get("/api/v1/blobs/:sha256", (request, response) => {
    const { sha256 } = request.params
    // 只接受 64 位小写十六进制：拒绝大写折叠、短哈希与穿越段，格式即校验。
    if (typeof sha256 !== "string" || !SHA256_PATTERN.test(sha256)) {
      return response.status(404).json({ error: BLOB_NOT_FOUND })
    }
    let bytes
    try {
      bytes = readFileSync(blobPath(releasesRoot, sha256))
    } catch (error) {
      if (error.code === "ENOENT") return response.status(404).json({ error: BLOB_NOT_FOUND })
      throw error
    }
    response.setHeader("Content-Type", "application/json; charset=utf-8")
    response.setHeader("Cache-Control", IMMUTABLE_CACHE)
    response.setHeader("ETag", `"${sha256}"`)
    response.send(bytes)
  })
}
