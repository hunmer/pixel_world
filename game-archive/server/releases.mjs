import { archiveSkillTable } from "../shared/battle_skill.mjs"
import { campaignOpening } from "./story.mjs"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import express from "express"
import { zipSync } from "fflate"
import { BattlefieldError, inspectBattlefield } from "../shared/battlefield.mjs"
import { validateDialogue, splitAssetRef } from "../shared/dialogue.mjs"
import { mapPath, readMapEnvelope } from "./map-storage.mjs"
import { validateStage } from "../shared/stages.mjs"
import { compileLevel, levelPath, readLevelEnvelope, validateRewardsStructure } from "./levels.mjs"
import {
	blobPath as assetBlobPath,
	collectReferencedAssetIds,
	probeImage,
	PURE_DESCRIPTOR_KINDS,
	readLibrary,
} from "./assets.mjs"
import {
	validateCharacters,
	validateProjectContent,
} from "./project-content.mjs"
import {
	allocateVersionSlot,
	blobPath,
	canonicalJson,
	commitImmutableRelease,
	IMMUTABLE_CACHE,
	isPlainObject,
	isUUID,
	readJsonFile,
	SHA256_PATTERN,
	saveBlob,
	serverIdentity,
	VERSION_PATTERN,
	writeJsonFile,
} from "./content_publish_core.mjs"

// 发布核心（P5）已抽取至 content_publish_core.mjs：存储原语（原子写、内容寻址
// blob、服务器身份、规范化序列化）与「版本槽分配 + 不可变提交」引擎由战役发布
// 与通用内容发布（content_routes.mjs / 本地发布 CLI）共用；本文件保留战役编译
// 调用方与 v1 战役契约。saveBlob 原为本文件导出，迁移后继续从这里导出。
export { saveBlob }

// releases.mjs — 战役发布 API：固定草稿修订 → 不可变 manifest + 内容寻址 blob + 公共目录。
// 传输接口（对齐 plans/game-archive-execution-plan.md §4）：
//   POST /api/v1/projects/:projectId/campaign-releases                     → 201/200 { version, release, manifest, validation }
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

const MANIFEST_SCHEMA_VERSION = 1
const REQUIRES = ["battlefield.b2.v1", "builtin.content.v1"]
export const RELEASE_REQUIRES = Object.freeze([...REQUIRES])
export const ENTRY_MEDIA_TYPE = "application/json"
const ASSET_LIBRARY_PATH = "assets/library.json"
const ASSETS_REQUIRES = "user_assets.v1"
// 战役发布携带项目内容快照（Lead 2026-12-07 指令）：独立 campaign/content.json，
// manifest 增加 require project_content.v1，campaign.json 增 content 指针指向该文件。
export const CAMPAIGN_CONTENT_PATH = "campaign/content.json"
const PROJECT_CONTENT_REQUIRES = "project_content.v1"
const PROJECT_NOT_FOUND = "找不到游戏档案。"
const MAP_NOT_FOUND = "找不到地图草稿。"
const RELEASE_NOT_FOUND = "找不到发布版本。"
const BLOB_NOT_FOUND = "找不到内容文件。"

// 默认发布存储：与 database 同级的 releases 目录（可被 createApp 的 releasesRoot 覆盖）。
export function defaultReleasesRoot(database) {
  return join(dirname(database), "releases")
}

export function projectCatalogPath(releasesRoot, projectId) {
  return join(releasesRoot, projectId, "catalog.json")
}

export function manifestPath(releasesRoot, projectId, version) {
  return join(releasesRoot, projectId, "releases", version, "manifest.json")
}

export function readCatalog(releasesRoot, projectId) {
  const catalog = readJsonFile(projectCatalogPath(releasesRoot, projectId))
  return isPlainObject(catalog) ? catalog : null
}

function campaignVersions(catalog) {
  return Object.keys(catalog?.releases ?? {})
    .filter((version) => VERSION_PATTERN.test(version) && catalog.releases[version]?.kind === "campaign")
    .sort((a, b) => Number(a) - Number(b))
}

export function recommendedCampaignVersion(catalog) {
  const versions = campaignVersions(catalog)
  return versions.includes(catalog?.recommendedVersion) ? catalog.recommendedVersion : (versions.at(-1) ?? null)
}

// 发布字节格式与导出一致（tab 缩进 + 尾换行）：blob 可直接交给 load_battlefield_inline。
export function documentBytes(document) {
  return Buffer.from(JSON.stringify(document, null, "\t") + "\n", "utf8")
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
  const library = readLibrary(assetsRoot, projectId)
  for (const { backdrop } of documents) {
    if (!backdrop) continue
    if (library.assets.some(asset => asset.kind === "stage" && asset.id === backdrop)) {
      references.set(backdrop, "backdrop")
    } else {
      return { error: `发布失败：场景 "${backdrop}" 不存在。`, path: "backdrop" }
    }
  }
  // Class equipment is implicit, including reinforcements and party members.
  for (const asset of library.assets) {
    if (asset.kind === "weapon" && asset.weapon && asset.sha256) {
      references.set(asset.id, `assets[${asset.id}].weapon`)
    }
  }
  if (references.size === 0) return { assets: new Map(), fingerprint: "" }
  const byId = new Map(library.assets.map((asset) => [asset.id, asset]))
  // 技能依赖闭包：被引用的技能同时携带其关联特效（纯描述符，同档案解析），
  // 发布库里的 effectId 不悬空。
  for (const [assetId, path] of [...references]) {
    const descriptor = byId.get(assetId)
    if (
      descriptor?.kind === "skill" &&
      typeof descriptor.effectId === "string" &&
      descriptor.effectId !== "" &&
      !references.has(descriptor.effectId)
    ) {
      references.set(descriptor.effectId, `${path}.effectId`)
    }
  }
  const assets = new Map()
  for (const [assetId, path] of references) {
    const descriptor = byId.get(assetId)
    if (!isPlainObject(descriptor)) {
      return { error: `发布失败：项目素材库中不存在 asset_id "${assetId}"，请先在素材页补齐或移除该引用。`, path }
    }
    if (descriptor.kind === "bgm") {
      return { error: `发布失败：BGM "${assetId}" 请通过 bgm 字段引用音轨 ID。`, path }
    }
    // 特效/技能是纯描述符：无独立字节，随 assets/library.json 整体发布，免 sha256。
    if (PURE_DESCRIPTOR_KINDS.includes(descriptor.kind)) {
      assets.set(assetId, descriptor)
      continue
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
    .map(([assetId, descriptor]) => `${assetId}\t${descriptor.sha256 ?? ""}\t${canonicalJson(descriptor)}`)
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

    const images = []
    for (const asset of sortedAssets) {
      if (asset.kind !== "stage") {
        images.push(asset)
        continue
      }
      const error = validateStage(asset.stage)
      if (error) return { error, path: `assets[${asset.id}].stage` }
      for (const [slot, sha256] of Object.entries(asset.stage.textures ?? {})) {
        images.push({ id: `${asset.id}.${slot}`, sha256 })
      }
    }
    for (const descriptor of images) {
      // 纯描述符素材：字节内嵌在描述符里，已随 library.json 登记，无独立 blob 可打包。
      if (PURE_DESCRIPTOR_KINDS.includes(descriptor.kind)) continue
      if (!includedAssets.has(descriptor.sha256)) {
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
      }

      // 角色法线 PNG 是独立内容寻址 blob，主图去重时仍须检查并收集它。
      if (isPlainObject(descriptor.normal_map)) {
        const normal = descriptor.normal_map
        let normalBytes
        try {
          normalBytes = readFileSync(assetBlobPath(assetsRoot, normal.sha256))
        } catch (error) {
          if (error.code === "ENOENT") {
            return { error: `发布失败：素材 "${descriptor.id}" 的法线贴图字节文件缺失，请重新上传。`, path: `assets[${descriptor.id}].normal_map` }
          }
          throw error
        }
        const normalImage = probeImage(normalBytes)
        if (normalBytes.length !== normal.bytes || normalImage.error || normalImage.format !== "png" ||
          normalImage.width !== normal.width || normalImage.height !== normal.height ||
          normal.width !== descriptor.width || normal.height !== descriptor.height) {
          return { error: `素材 ${descriptor.id} 的法线 PNG 尺寸或字节数与描述符不一致。`, path: `assets[${descriptor.id}].normal_map` }
        }
        if (createHash("sha256").update(normalBytes).digest("hex") !== normal.sha256) {
          return { error: `素材 ${descriptor.id} 的法线贴图内容校验失败，请重新上传。`, path: `assets[${descriptor.id}].normal_map.sha256` }
        }
        if (!includedAssets.has(normal.sha256)) {
          includedAssets.add(normal.sha256)
          assetBlobs.push({ sha256: normal.sha256, bytes: normalBytes })
          extraFiles.push({
            path: `blobs/${normal.sha256.slice(0, 2)}/${normal.sha256}`,
            sha256: normal.sha256,
            size: normalBytes.length,
            mediaType: "application/octet-stream",
          })
        }
      }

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
    // A manifest round trip drops undefined nested properties (JSON.stringify
    // semantics); compare the same persisted shape so retries can recover.
    return canonicalJson(JSON.parse(JSON.stringify(identity)))
  }
  return identityOf(candidate) === identityOf(pending)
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
      if (entry.mapType === "scene") {
        level.mapType = "scene"
        if (entry.isDefault) level.isDefault = true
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

export function registerReleaseRoutes(app, { releasesRoot, mapsRoot, resourcesRoot, assetsRoot, projectExists, findProject, authorize = PERMIT_ALL, live }) {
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
      const mapEnvelope = readMapEnvelope(mapPath(mapsRoot, projectId, levelDocument.mapId))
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
        mapType: levelDocument.mapType,
        isDefault: levelDocument.isDefault,
        mapId: levelDocument.mapId,
        mapRevision: levelDocument.mapRevision ?? mapEnvelope.revision,
        rewards,
      })
      documents.push(compiled)
    }

    if (entries.every((entry) => entry.mapType === "scene")) {
      return response.status(400).json({ error: "战役至少需要一张战斗地图，用于创建队伍和出城。", path: "levelIds" })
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
    // 显式快照优先，否则固化本项目正式档案；从未建档的旧项目沿用内置表。
    if (body.content !== undefined && !isPlainObject(body.content)) {
      return response.status(400).json({ error: "content 必须是项目内容快照对象。", path: "content" })
    }
    const contentSource = { ...body.content }
    if (contentSource.skills === undefined) {
      const table = archiveSkillTable(readLibrary(assetsRoot, projectId))
      if (table) contentSource.skills = table
    }
    const contentCheck = validateProjectContent(contentSource)
    if (!contentCheck.ok) {
      const [first] = contentCheck.errors
      return response.status(400).json({ error: first.message, path: first.path })
    }
    const contentSnapshot = contentCheck.snapshot
    const contentJsonBytes = documentBytes(contentSnapshot)
    const contentFingerprint = createHash("sha256").update(contentJsonBytes).digest("hex")
    const story = campaignOpening(mapsRoot, resourcesRoot, projectId, assetsRoot)
    if (story.error) return response.status(422).json({ error: story.error })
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
        (record.storyFingerprint ?? "") === story.fingerprint &&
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

    // 旧单战场清单可能占用 nextVersion 而无目录记录：保留其文件、跳过该槽位，
    // 在下一个空位发布。战役孤儿故意留在原版本，交给下方中断恢复路径。
    const version = allocateVersionSlot({
      catalog,
      manifestFileFor: (candidate) => manifestPath(releasesRoot, projectId, candidate),
      kind: "campaign",
    })

    // 产物字节：campaign.json + 每关固化快照 + 内容快照（user_assets 从项目库重新固化）。
    const campaignBytes = documentBytes({ ...buildCampaignDocument(entries), opening: story.opening })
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
    for (const blob of [...plan.blobs, ...story.blobs]) saveBlob(releasesRoot, blob.sha256, blob.bytes)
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
      ...(story.fingerprint && { storyFingerprint: story.fingerprint }),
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
      extraFiles: [...plan.files, ...story.files],
      hasAssets: dependencies.assets.size > 0,
      record,
    })
    // 不可变提交（发布核心）：清单已存在时按发布身份走中断恢复，否则写清单 →
    // 更新目录与推荐指针。恢复与新发布统一回 201（战役发布既有语义）。
    const committed = commitImmutableRelease({
      catalog,
      catalogPath: projectCatalogPath(releasesRoot, projectId),
      manifestFile: manifestPath(releasesRoot, projectId, version),
      manifest,
      record,
      recover: (existing) => isPlainObject(existing.record) && sameReleaseIdentity(existing.record, record),
      onRecover: (existing) => recoverCatalogRecord(catalog, version, existing.record),
    })
    rebuildLive(projectId)
    response.status(201).json(campaignReleaseBody({ version, record: committed.record, manifest: committed.manifest }))
  })

  // 版本历史（公开只读）：固定版本与推荐指针一目了然；已安装客户端按自身版本继续下载，
  // 切换推荐指针不影响任何已发布版本的可用性（下载与存档固定版不动）。
  app.get("/api/v1/projects/:projectId/releases", (request, response) => {
    if (!requireProject(request, response)) return
    const { projectId } = request.params
    const catalog = readCatalog(releasesRoot, projectId)
    const releases = campaignVersions(catalog).map((version) => ({ version, ...catalog.releases[version] }))
    response.json({
      projectId,
      recommendedVersion: recommendedCampaignVersion(catalog),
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
    if (catalog?.releases?.[version]?.kind !== "campaign") {
      return response.status(404).json({ error: RELEASE_NOT_FOUND })
    }
    const previous = recommendedCampaignVersion(catalog)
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
      const recommendedVersion = recommendedCampaignVersion(catalog)
      if (recommendedVersion === null) continue
      const project = findProject(name)
      projects.push({
        id: name,
        name: project?.name ?? "未知档案",
        recommendedVersion,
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
    if (!VERSION_PATTERN.test(version) || catalog?.releases?.[version]?.kind !== "campaign") {
      return response.status(404).json({ error: RELEASE_NOT_FOUND })
    }
    const manifest = readJsonFile(manifestPath(releasesRoot, projectId, version))
    if (!isPlainObject(manifest) || manifest.entry?.kind !== "campaign") {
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
