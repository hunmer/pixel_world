import { campaignOpening } from "./story.mjs"
// live-sync.mjs — 实时本地视图（live view）：保存草稿后即时重建本地同步入口。
// 职责：把「推荐发布」的内容骨架（关卡顺序、内容快照、素材依赖）与「当前草稿」的
// 实际字节合成 releases/<projectId>/live/manifest.json，供 Godot StudioLocalSync 在
// 本地同步模式优先读取——网页编辑保存 → 重启 Godot 即读到最新内容，无需重新发布。
//
// 设计边界（与 P2 不可变发布互补，不替代）：
//   - live 只落盘在服务器磁盘，不进公共目录、不经 HTTP 下载（发布路由只认数字版本）；
//     远程客户端（StudioClient / StudioPackage）完全看不到 live。
//   - 草稿字节隔离：live 目录自包含（manifest + blobs/ + history/），rebuild 只写
//     releases/<projectId>/live/blobs/<sha>，绝不写共享库 releases/blobs——公开
//     blob 路由（GET /api/v1/blobs/:sha）只读共享库，因此草稿独占哈希天然 404，
//     与正式发布协议零交集（发布字节仍走共享库，路由与协议不变）。
//   - rebuild 是尽力而为：失败只 console.warn 并保留上一份 live（或回退到发布版），
//     绝不影响保存/发布请求本身的响应；发布目录永不被 live 写路径触碰。
//   - 写入顺序先 blob 后 manifest（原子）：读者要么读旧 manifest+旧 blob，要么读
//     新 manifest + 已就位的新 blob；内容未变（除 createdAt）不重写。
//   - 长会话保护（无自动回收）：live/blobs 的字节一经写入永不自动删除——运行中
//     会话在启动时捕获的清单（含其引用的全部历史代字节）无论经历多少次普通
//     保存/发布都可按需懒加载，不依赖固定代数或时间窗口；代价是盘占用随「内容
//     真正变化」的保存次数增长（内容寻址，同内容不重复）。回收仅在明确无游戏
//     运行的人工维护中整目录删除（服务器重启自愈会从草稿+发布重建 live）。
//   - 清单轮转：旧 manifest 存进 live/history/ 作为审计线索（保留最近
//     RETAINED_GENERATIONS 份）；轮转只影响磁盘上的审计文件，不影响任何会话——
//     会话懒加载读的是各自内存中捕获的清单 + 永不删除的 live/blobs 字节。
//   - 失效（removeLive）：无推荐版本/推荐无登记/无可合成关卡时只撤 manifest 与
//     history（新进程回退发布版），live/blobs 原样保留，旧进程懒加载不断供。
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { collectReferencedAssetIds } from "./assets.mjs"
import { BattlefieldError, inspectBattlefield } from "../shared/battlefield.mjs"
import { validateDialogue } from "../shared/dialogue.mjs"
import { mapPath, readMapEnvelope } from "./map-storage.mjs"
import { compileLevel, levelPath, readLevelEnvelope, validateRewardsStructure } from "./levels.mjs"
import {
  buildCampaignDocument,
  buildCampaignManifest,
  CAMPAIGN_CONTENT_PATH,
  collectReleaseDependencies,
  documentBytes,
  ENTRY_MEDIA_TYPE,
  manifestPath,
  planAssetFiles,
  publishedDocument,
  readCatalog,
  recommendedCampaignVersion,
} from "./releases.mjs"

const LIVE_VERSION = "live"
// 保留的历史清单份数（纯审计线索；blob 永不自动删除，会话保护不依赖此窗口）。
const RETAINED_GENERATIONS = 2
const JSON_MEDIA_TYPE = "application/json"
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  }
}

function sha256Of(bytes) {
  return createHash("sha256").update(bytes).digest("hex")
}

function liveDirectory(releasesRoot, projectId) {
  return join(releasesRoot, projectId, LIVE_VERSION)
}

function liveManifestPath(releasesRoot, projectId) {
  return join(liveDirectory(releasesRoot, projectId), "manifest.json")
}

// live 私有内容寻址库：releases/<projectId>/live/blobs/<sha>（自包含，与共享库隔离）。
function liveBlobPath(releasesRoot, projectId, sha256) {
  return join(liveDirectory(releasesRoot, projectId), "blobs", sha256)
}

function liveHistoryDirectory(releasesRoot, projectId) {
  return join(liveDirectory(releasesRoot, projectId), "history")
}

// 关卡引用索引目录：live/index/<清单字节哈希>.json，与清单内容寻址一一对应。
// 索引先于清单落位（见 writeLiveManifest）；旧客户端不读 index/，不受影响。
function liveIndexDirectory(releasesRoot, projectId) {
  return join(liveDirectory(releasesRoot, projectId), "index")
}

/**
 * 创建实时视图同步器。路由在每次成功写入草稿/素材/发布后调用 rebuild(projectId)；
 * rebuild 永不抛出（内部兜底），返回 { ok, live, reason? / error? } 供测试断言。
 * 幂等：内容未变化（除 createdAt 外逐字段相同）不重写清单，不产生新 blob。
 */
export function createLiveSync({ releasesRoot, mapsRoot, resourcesRoot, assetsRoot, log = console }) {
  function warn(message) {
    log.warn?.(`[live] ${message}`)
  }

  // live 私有库写入：同哈希即同内容，命中即跳过（自包含目录内跨代复用）。
  function saveLiveBlob(projectId, sha256, bytes) {
    const path = liveBlobPath(releasesRoot, projectId, sha256)
    if (existsSync(path)) return
    mkdirSync(dirname(path), { recursive: true })
    const temporary = `${path}.tmp`
    writeFileSync(temporary, bytes, { mode: 0o600 })
    renameSync(temporary, path)
  }

  function removeLive(projectId, reason) {
    // 只撤「视图」（manifest + index + history 审计），新进程立即回退发布版；
    // live/blobs 原样保留——旧进程懒加载读的是内存清单 + 私有字节，不受影响。
    const manifestFile = liveManifestPath(releasesRoot, projectId)
    let removed = false
    if (existsSync(manifestFile)) {
      rmSync(manifestFile)
      removed = true
    }
    const historyDir = liveHistoryDirectory(releasesRoot, projectId)
    if (existsSync(historyDir)) {
      rmSync(historyDir, { recursive: true, force: true })
      removed = true
    }
    const indexDir = liveIndexDirectory(releasesRoot, projectId)
    if (existsSync(indexDir)) {
      rmSync(indexDir, { recursive: true, force: true })
      removed = true
    }
    if (removed) {
      log.log?.(`[live] 实时视图已撤除（${projectId}）：${reason}（live/blobs 保留，旧会话不受影响）`)
    }
    return { ok: true, live: false, reason }
  }

  function rebuild(projectId) {
    if (typeof projectId !== "string" || !UUID_PATTERN.test(projectId)) {
      return { ok: false, error: "projectId 必须是 UUID。" }
    }
    try {
      return rebuildUnsafe(projectId)
    } catch (error) {
      // 失败保留上一份 live（回退发布版由 Godot 端兜底），保存响应不受影响。
      warn(`实时视图重建失败（${projectId}）：${error.message}`)
      return { ok: false, error: error.message }
    }
  }

  function rebuildUnsafe(projectId) {
    const catalog = readCatalog(releasesRoot, projectId)
    const recommended = recommendedCampaignVersion(catalog)
    if (recommended === null) return removeLive(projectId, "无已发布战役")
    const built = buildCampaignLive(projectId, recommended, catalog.releases[recommended])
    if (built === null) {
      return removeLive(projectId, "无可合成的关卡")
    }
    const changed = writeLiveManifest(projectId, built.manifest, built.index)
    return changed ? { ok: true, live: true, version: LIVE_VERSION } : { ok: true, live: true, version: LIVE_VERSION, unchanged: true }
  }

  // ---------------------------------------------------------------------------
  // campaign 合成：record.levels 给顺序与稳定 ID；字节取当前草稿（关卡信封 + 最新地图）。
  // 与发布路由的差异：不锁 mapRevision（409 语义属于发布）、失败关卡跳过不整包拒绝。
  // ---------------------------------------------------------------------------
  function buildCampaignLive(projectId, recommended, record) {
    const releaseManifest = readJsonFile(manifestPath(releasesRoot, projectId, recommended))
    if (!isPlainObject(releaseManifest)) {
      throw new Error(`推荐发布清单不可读：${projectId}@${recommended}`)
    }
    const contentFile = (Array.isArray(releaseManifest.files) ? releaseManifest.files : []).find(
      (file) => isPlainObject(file) && file.path === CAMPAIGN_CONTENT_PATH,
    )
    if (!isPlainObject(contentFile)) {
      throw new Error(`推荐发布缺少内容快照（${projectId}@${recommended}）`)
    }

    const entries = []
    const documents = []
    const levels = Array.isArray(record.levels) ? record.levels : []
    for (const [index, levelEntry] of levels.entries()) {
      if (!isPlainObject(levelEntry) || typeof levelEntry.levelId !== "string") continue
      const label = levelEntry.campaignId ?? levelEntry.levelId
      const skip = (reason) => warn(`关卡 ${label} 暂时移出实时视图：${reason}`)
      const envelope = readLevelEnvelope(levelPath(mapsRoot, projectId, levelEntry.levelId))
      if (!isPlainObject(envelope)) {
        skip("关卡草稿不存在")
        continue
      }
      const levelDocument = isPlainObject(envelope.document) ? envelope.document : {}
      const mapEnvelope = readMapEnvelope(mapPath(mapsRoot, projectId, levelDocument.mapId))
      if (!isPlainObject(mapEnvelope)) {
        skip("引用的地图草稿不存在")
        continue
      }
      let compiled
      try {
        compiled = compileLevel(mapEnvelope.document, levelDocument)
        const dialogueIssue = validateDialogue(compiled.dialogues, `levels[${index}].dialogues`)
        if (dialogueIssue) {
          skip(`对话校验失败：${dialogueIssue.error}`)
          continue
        }
        inspectBattlefield(compiled)
      } catch (error) {
        if (error instanceof BattlefieldError) {
          skip(error.message)
          continue
        }
        throw error
      }
      let rewards
      if (levelDocument.rewards !== undefined) {
        const check = validateRewardsStructure(levelDocument.rewards, `levels[${index}].rewards`)
        if (check.error) {
          skip(`奖励校验失败：${check.error}`)
          continue
        }
        rewards = check.rewards
      }
      const mapDocument = isPlainObject(mapEnvelope.document) ? mapEnvelope.document : {}
      const fallbackName =
        typeof mapDocument.name === "string" && mapDocument.name.trim() ? mapDocument.name.trim() : `关卡 ${index + 1}`
      const name =
        typeof levelDocument.name === "string" && levelDocument.name.trim() ? levelDocument.name.trim() : fallbackName
      entries.push({
        levelId: levelEntry.levelId,
        levelRevision: envelope.revision,
        campaignId: levelEntry.campaignId ?? undefined,
        name,
        mapType: levelDocument.mapType,
        isDefault: levelDocument.isDefault,
        mapId: levelDocument.mapId,
        mapRevision: mapEnvelope.revision,
        rewards,
      })
      documents.push(compiled)
    }
    if (entries.length === 0) return null

    const dependencies = collectReleaseDependencies(assetsRoot, projectId, documents)
    if (dependencies.error) {
      throw new Error(`依赖解析失败：${dependencies.error}（${dependencies.path ?? ""}）`)
    }

    // ---------------------------------------------------------------------------
    // 关卡引用索引（P1 客户端 diff 用）：每关注 { id, refs, blobs }。refs 口径与本关
    // 正文（剥掉整库 user_assets 后）的实际引用 + 全武器规则一致——与客户端「无索引
    // 时从本关引用推导」的回退口径按构造相同，不引入第二语义。
    // ---------------------------------------------------------------------------
    const weaponIds = []
    for (const [id, descriptor] of dependencies.assets) {
      if (descriptor.kind === "weapon" && descriptor.weapon && descriptor.sha256) weaponIds.push(id)
    }
    const levelIndexEntries = []

    const files = []
    const blobs = []
    const story = campaignOpening(mapsRoot, resourcesRoot, projectId, assetsRoot)
    if (story.error) throw new Error(story.error)
    const campaignBytes = documentBytes({ ...buildCampaignDocument(entries), opening: story.opening })
    files.push({
      path: "campaign/campaign.json",
      sha256: sha256Of(campaignBytes),
      size: campaignBytes.length,
      mediaType: JSON_MEDIA_TYPE,
    })
    blobs.push({ sha256: files[0].sha256, bytes: campaignBytes })
    for (const [index, document] of documents.entries()) {
      const bytes = documentBytes(publishedDocument(document, dependencies.assets))
      const file = { path: `campaign/levels/${index + 1}.json`, sha256: sha256Of(bytes), size: bytes.length, mediaType: JSON_MEDIA_TYPE }
      files.push(file)
      blobs.push({ sha256: file.sha256, bytes })
      // 索引侧引用：正文引用 + 全武器；blobs 列出该关实际用到的内容寻址哈希
      // （主图 / 法线 / 档案槽位），供客户端按需核对。
      const refs = new Set(weaponIds)
      if (dependencies.assets.get(document.backdrop)?.kind === "stage") refs.add(document.backdrop)
      for (const id of collectReferencedAssetIds({ ...document, user_assets: undefined }).keys()) {
        refs.add(id)
      }
      const levelBlobs = new Set()
      for (const id of refs) {
        const descriptor = dependencies.assets.get(id)
        if (!isPlainObject(descriptor)) continue
        if (typeof descriptor.sha256 === "string" && descriptor.sha256) levelBlobs.add(descriptor.sha256)
        if (descriptor.kind === "stage") {
          for (const sha of Object.values(descriptor.stage.textures ?? {})) levelBlobs.add(sha)
        }
        const normal = isPlainObject(descriptor.normal_map) ? descriptor.normal_map : null
        if (normal && typeof normal.sha256 === "string" && normal.sha256) levelBlobs.add(normal.sha256)
        if (isPlainObject(descriptor.profile)) {
          for (const [slot, value] of Object.entries(descriptor.profile)) {
            if (slot === "expressions" || slot === "voices") {
              if (!isPlainObject(value)) continue
              for (const entry of Object.values(value)) {
                if (isPlainObject(entry) && typeof entry.sha256 === "string" && entry.sha256) levelBlobs.add(entry.sha256)
              }
            } else if (isPlainObject(value) && typeof value.sha256 === "string" && value.sha256) {
              levelBlobs.add(value.sha256)
            }
          }
        }
      }
      levelIndexEntries.push({
        id: entries[index].campaignId ?? entries[index].levelId,
        levelId: entries[index].levelId,
        campaignId: entries[index].campaignId ?? null,
        path: file.path,
        fileSha256: file.sha256,
        refs: [...refs].sort(),
        blobs: [...levelBlobs].sort(),
      })
    }
    // 内容快照是发布时固化的不可变字节：直接复用推荐发布的清单条目与共享 blob。
    files.push({ ...contentFile })
    // 同时把该字节从共享库复制进 live 私有库（saveLiveBlob 命中即跳过），保持
    // live 自包含、读端单根解析；共享库不被改动，公开路由行为不变。
    blobs.push({ sha256: contentFile.sha256, bytes: readFileSync(join(releasesRoot, "blobs", contentFile.sha256)) })

    const plan = planAssetFiles({ assetsRoot, assets: dependencies.assets, baseFiles: files })
    if (plan.error) throw new Error(plan.error)

    // 自包含：live 引用的全部字节（含与发布同哈希的共享内容）都进 live/blobs，
    // 读端单根解析；共享库不被写，草稿独占哈希因此不可能出现在公开 blob 路由。
    for (const blob of [...plan.blobs, ...story.blobs]) saveLiveBlob(projectId, blob.sha256, blob.bytes)
    for (const blob of blobs) saveLiveBlob(projectId, blob.sha256, blob.bytes)

    return {
      manifest: buildCampaignManifest({
        projectId,
        version: LIVE_VERSION,
        levelsKey: LIVE_VERSION,
        entries,
        campaignFile: files[0],
        levelFiles: files.slice(1, 1 + documents.length),
        contentFile: files[files.length - 1],
        extraFiles: [...plan.files, ...story.files],
        hasAssets: dependencies.assets.size > 0,
        record: { kind: "live", sourceVersion: recommended },
      }),
      index: { schemaVersion: 1, kind: "live_level_index", projectId, levels: levelIndexEntries },
    }
  }

  // ---------------------------------------------------------------------------
  // 写入与历史轮转：内容不变不重写；旧 manifest 轮转进 history 作审计线索。
  // live/blobs 永不自动删除（长会话保护），回收只在人工维护中整目录进行。
  // ---------------------------------------------------------------------------
  function writeLiveManifest(projectId, manifest, index) {
    const manifestFile = liveManifestPath(releasesRoot, projectId)
    const previous = readJsonFile(manifestFile)
    const stripCreatedAt = (value) =>
      isPlainObject(value) ? JSON.stringify({ ...value, createdAt: undefined }) : null
    const manifestBytes = Buffer.from(JSON.stringify(manifest, null, "\t") + "\n", "utf8")
    if (stripCreatedAt(previous) === stripCreatedAt(manifest)) {
      // 内容未变不重写清单；但旧代清单可能没有索引（live-sync 升级迁移），
      // 按盘上清单字节哈希补写一次，保证任何 rebuild 后索引可用。
      if (isPlainObject(previous) && index) {
        try {
          writeLiveIndex(projectId, sha256Of(readFileSync(manifestFile)), index)
        } catch (error) {
          warn(`实时索引补写失败（${projectId}）：${error.message}`)
        }
      }
      return false
    }

    rotateHistory(projectId, previous)
    mkdirSync(dirname(manifestFile), { recursive: true })
    // 索引先于清单落位：读者拿到新清单（按其字节哈希找索引）时索引已就位；
    // 索引写失败只降级（客户端回退推导），不阻塞清单轮转。
    if (index) {
      try {
        writeLiveIndex(projectId, sha256Of(manifestBytes), index)
      } catch (error) {
        warn(`实时索引写入失败（${projectId}）：${error.message}`)
      }
    }
    const temporary = `${manifestFile}.tmp`
    writeFileSync(temporary, manifestBytes, { mode: 0o600 })
    renameSync(temporary, manifestFile)
    return true
  }

  // 写关卡引用索引（幂等：同清单哈希已存在即跳过）。
  function writeLiveIndex(projectId, manifestSha256, index) {
    const directory = liveIndexDirectory(releasesRoot, projectId)
    const file = join(directory, `${manifestSha256}.json`)
    if (existsSync(file)) return
    mkdirSync(directory, { recursive: true })
    const payload = { ...index, manifestSha256 }
    const temporary = `${file}.tmp`
    writeFileSync(temporary, JSON.stringify(payload, null, "\t") + "\n", { mode: 0o600 })
    renameSync(temporary, file)
  }

  // 轮转：把被替换的旧 manifest 存进 live/history/<seq>.json（seq 单调递增），
  // 并把 history 裁剪到最近 RETAINED_GENERATIONS 份。history 纯审计；会话按需
  // 读靠「内存清单 + 永不删除的 live/blobs」，与轮转/裁剪无关。
  function rotateHistory(projectId, previous) {
    const historyDir = liveHistoryDirectory(releasesRoot, projectId)
    let seq = 0
    try {
      for (const name of readdirSync(historyDir)) {
        const parsed = Number(name.replace(/\.json$/, ""))
        if (Number.isInteger(parsed) && parsed > seq) seq = parsed
      }
    } catch {
      // history 不存在（首次或目录被清）：seq 从 0 重新开始。
    }
    if (isPlainObject(previous)) {
      mkdirSync(historyDir, { recursive: true })
      const temporary = join(historyDir, `${seq + 1}.json.tmp`)
      writeFileSync(temporary, JSON.stringify(previous, null, "\t") + "\n", { mode: 0o600 })
      renameSync(temporary, join(historyDir, `${seq + 1}.json`))
      seq += 1
    }
    // 裁剪最旧的 history（文件名即 seq，字典序 = 数值序，均无前导零的同位数）。
    try {
      const names = readdirSync(historyDir)
        .filter((name) => /^\d+\.json$/.test(name))
        .sort((a, b) => Number(a.replace(/\.json$/, "")) - Number(b.replace(/\.json$/, "")))
      for (const name of names.slice(0, Math.max(0, names.length - RETAINED_GENERATIONS))) {
        rmSync(join(historyDir, name))
      }
    } catch {
      // history 缺失时无需裁剪。
    }
  }

  function rebuildAll() {
    let projectIds
    try {
      projectIds = readdirSync(releasesRoot)
    } catch (error) {
      if (error.code === "ENOENT") return []
      throw error
    }
    const results = []
    for (const name of projectIds) {
      if (!UUID_PATTERN.test(name)) continue
      results.push({ projectId: name, ...rebuild(name) })
    }
    return results
  }

  return { rebuild, rebuildAll }
}
