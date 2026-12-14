import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import express from "express"
import {
  GAME_ID_PATTERN,
  IMMUTABLE_CACHE,
  SHA256_PATTERN,
  blobPath,
  contentManifestPath,
  isPlainObject,
  isUUID,
  publishContentRelease,
  readContentCatalog,
  readJsonFile,
  recommendedContentVersion,
  saveBlob,
  setContentRecommendation,
  serverIdentity,
  VERSION_PATTERN,
  CONTENT_MAX_FILE_BYTES,
} from "./content_publish_core.mjs"
import { contentSigningIdentity } from "./content_keys.mjs"

// content_routes.mjs — 通用内容发布路由（P5）：第二游戏的本地发布通道，复用现有
// 项目身份、releasesRoot 与共享 blob 池，不重写工作室 UI。路由与传输接口见
// content_publish_core.mjs 头注；签名密钥见 content_keys.mjs。
// 路由必须在 /api/v1 全局 16KB JSON 解析器之前注册（发布声明走独立 JSON 上限，
// blob 上传走 raw 大上限），与素材/关卡路由同款约束。读端点公开（目录/清单/字节，
// 均不可变）；写端点（publish / blob PUT / recommended）走 authorize.write 与战役发布同权限。
// 旧战役协议（/api/v1/catalog、/api/v1/blobs/:sha）完全不受影响：内容项目只存在
// <projectId>/content/<gameId>/ 下，旧目录扫描只读 campaign 登记，互相不可见。
const CONTENT_GAME_NOT_FOUND = "找不到该游戏的内容目录。"
const PROJECT_NOT_FOUND = "找不到游戏档案。"
const RELEASE_NOT_FOUND = "找不到发布版本。"
const BLOB_NOT_FOUND = "找不到内容文件。"
const PERMIT_ALL = { write: () => true, preview: () => true }
// blob 上传上限与核心 CONTENT_MAX_FILE_BYTES 对齐；发布声明（≤512 文件元数据）8MB 足够。
const BLOB_UPLOAD_LIMIT = "256mb"
const PUBLISH_BODY_LIMIT = "8mb"

export function registerContentRoutes(app, { releasesRoot, projectExists, findProject, authorize = PERMIT_ALL }) {
  // UUID 校验先于任何文件路径拼接（挡路径穿越）；未知项目一律 404。
  function requireProject(request, response) {
    const { projectId } = request.params
    if (!isUUID(projectId) || !projectExists(projectId)) {
      response.status(404).json({ error: PROJECT_NOT_FOUND })
      return false
    }
    return true
  }

  function requireGameId(request, response) {
    const { gameId } = request.params
    if (typeof gameId !== "string" || !GAME_ID_PATTERN.test(gameId)) {
      response.status(404).json({ error: CONTENT_GAME_NOT_FOUND })
      return false
    }
    return true
  }

  // 公共目录（只读）：本游戏的内容项目与推荐版本 + 内容签名公钥。
  // 只扫 UUID 目录下的 content/<gameId>/catalog.json；blobs、keys、server.json
  // 与旧战役登记自动排除。
  app.get("/api/v1/content/:gameId/catalog", (request, response) => {
    const { gameId } = request.params
    if (!GAME_ID_PATTERN.test(gameId)) {
      return response.status(404).json({ error: CONTENT_GAME_NOT_FOUND })
    }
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
      if (!isUUID(name)) continue
      const catalog = readContentCatalog(releasesRoot, name, gameId)
      if (!catalog) continue
      const recommendedVersion = recommendedContentVersion(catalog)
      if (recommendedVersion === null) continue
      const project = findProject(name)
      projects.push({
        id: name,
        name: project?.name ?? "未知档案",
        recommendedVersion,
      })
    }
    projects.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    const { publicKeyPem } = contentSigningIdentity(releasesRoot)
    response.json({ schemaVersion: 2, serverId, gameId, publicKeyPem, projects })
  })

  // 发布声明 → 提交（写权限）：声明文件表（路径/哈希/大小/媒体类型/启动组）+
  // 入口/能力/最低 SDK；服务端按哈希比对共享池，缺字节 409 引导上传，全部就位
  // 才落不可变清单与目录。同内容重发幂等（200 回既有版本）。
  app.post(
    "/api/v1/content/:gameId/:projectId/publish",
    express.json({ limit: PUBLISH_BODY_LIMIT }),
    (request, response) => {
      if (!requireProject(request, response)) return
      if (!requireGameId(request, response)) return
      if (!authorize.write(request, response, request.params.projectId)) return
      const { gameId, projectId } = request.params
      const body = isPlainObject(request.body) ? request.body : {}
      const published = publishContentRelease({
        releasesRoot,
        projectId,
        gameId,
        entry: body.entry,
        capabilities: body.capabilities,
        minSdkVersion: body.minSdkVersion,
        files: body.files,
        note: body.note,
      })
      if (published.error) {
        const { code, message, path, missing } = published.error
        if (code === "missing_blobs") {
          return response.status(409).json({ ok: false, error: { code, message, missing } })
        }
        return response.status(400).json({ ok: false, error: { code, message, ...(path === undefined ? {} : { path }) } })
      }
      response.status(published.status).json({
        ok: true,
        created: published.created,
        recovered: published.recovered,
        projectId,
        gameId,
        version: published.version,
        manifest: published.manifest,
      })
    },
  )

  // 推荐指针切换（写权限）：P7 回退入口——把内容目录的推荐版本切回同项目
  // 任意已发布（目录登记 + 清单在盘）的历史版本；不可变清单不动，只改指针。
  // catalog 随即反映回退；重发同一内容仍幂等，不顶掉手动指针。
  app.put(
    "/api/v1/content/:gameId/:projectId/recommended",
    express.json({ limit: "16kb" }),
    (request, response) => {
      if (!requireProject(request, response)) return
      if (!requireGameId(request, response)) return
      if (!authorize.write(request, response, request.params.projectId)) return
      const { gameId, projectId } = request.params
      const body = isPlainObject(request.body) ? request.body : {}
      if (typeof body.version !== "string" || !VERSION_PATTERN.test(body.version)) {
        return response.status(400).json({ error: "version 必须是正整数字符串。", path: "version" })
      }
      const switched = setContentRecommendation(releasesRoot, projectId, gameId, body.version)
      if (!switched) return response.status(404).json({ error: RELEASE_NOT_FOUND })
      response.json({ ok: true, projectId, gameId, recommendedVersion: switched.recommendedVersion })
    },
  )

  // 字节上传（写权限）：原始字节（application/octet-stream），与路径声明的
  // sha256 一致才落共享池（命中即幂等跳过）。写的是全局共享池，但授权按项目。
  app.put(
    "/api/v1/content/:gameId/:projectId/blobs/:sha256",
    express.raw({ type: "application/octet-stream", limit: BLOB_UPLOAD_LIMIT }),
    (request, response) => {
      if (!requireProject(request, response)) return
      if (!requireGameId(request, response)) return
      if (!authorize.write(request, response, request.params.projectId)) return
      const { sha256 } = request.params
      if (typeof sha256 !== "string" || !SHA256_PATTERN.test(sha256)) {
        return response.status(400).json({ error: "sha256 必须是 64 位小写十六进制。", path: "sha256" })
      }
      const bytes = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0)
      if (bytes.length > CONTENT_MAX_FILE_BYTES) {
        return response.status(413).json({ error: `单个内容文件最大 ${CONTENT_MAX_FILE_BYTES} 字节。`, path: "body" })
      }
      const actual = createHash("sha256").update(bytes).digest("hex")
      if (actual !== sha256) {
        return response.status(400).json({ error: "上传字节与路径声明的 sha256 不一致。", path: "sha256" })
      }
      saveBlob(releasesRoot, sha256, bytes)
      response.json({ ok: true, sha256, size: bytes.length })
    },
  )

  // 版本清单（只读，不可变）：{ payload, signature } 均 base64——payload 解码即
  // 存盘清单字节（UTF8 JSON），签名为发布端私钥对这些字节的 RSA-SHA256 签名，
  // 客户端用内置/目录公钥验签后解析。
  app.get("/api/v1/content/:gameId/:projectId/:version/manifest", (request, response) => {
    if (!requireProject(request, response)) return
    if (!requireGameId(request, response)) return
    const { gameId, projectId, version } = request.params
    const catalog = readContentCatalog(releasesRoot, projectId, gameId)
    if (!VERSION_PATTERN.test(version) || catalog?.releases?.[version]?.kind !== "content") {
      return response.status(404).json({ error: RELEASE_NOT_FOUND })
    }
    let bytes
    try {
      bytes = readFileSync(contentManifestPath(releasesRoot, projectId, gameId, version))
    } catch (error) {
      if (error.code === "ENOENT") return response.status(404).json({ error: RELEASE_NOT_FOUND })
      throw error
    }
    const { sign } = contentSigningIdentity(releasesRoot)
    response.setHeader("Content-Type", "application/json; charset=utf-8")
    response.setHeader("Cache-Control", IMMUTABLE_CACHE)
    response.json({ payload: bytes.toString("base64"), signature: sign(bytes).toString("base64") })
  })

  // 版本字节（只读，不可变）：仅本版本清单登记的哈希可读（跨项目/跨版本引用
  // 一律 404），媒体类型取清单登记值；ETag 即内容哈希。
  app.get("/api/v1/content/:gameId/:projectId/:version/blobs/:sha256", (request, response) => {
    if (!requireProject(request, response)) return
    if (!requireGameId(request, response)) return
    const { gameId, projectId, version, sha256 } = request.params
    if (typeof sha256 !== "string" || !SHA256_PATTERN.test(sha256)) {
      return response.status(404).json({ error: BLOB_NOT_FOUND })
    }
    const catalog = readContentCatalog(releasesRoot, projectId, gameId)
    if (!VERSION_PATTERN.test(version) || catalog?.releases?.[version]?.kind !== "content") {
      return response.status(404).json({ error: RELEASE_NOT_FOUND })
    }
    const manifest = readJsonFile(contentManifestPath(releasesRoot, projectId, gameId, version))
    if (!isPlainObject(manifest)) return response.status(404).json({ error: RELEASE_NOT_FOUND })
    const file = Array.isArray(manifest.files)
      ? manifest.files.find((entry) => isPlainObject(entry) && entry.sha256 === sha256)
      : null
    if (!file) return response.status(404).json({ error: BLOB_NOT_FOUND })
    let bytes
    try {
      bytes = readFileSync(blobPath(releasesRoot, sha256))
    } catch (error) {
      if (error.code === "ENOENT") return response.status(404).json({ error: BLOB_NOT_FOUND })
      throw error
    }
    response.setHeader("Content-Type", typeof file.mediaType === "string" ? file.mediaType : "application/octet-stream")
    response.setHeader("Cache-Control", IMMUTABLE_CACHE)
    response.setHeader("ETag", `"${sha256}"`)
    response.send(bytes)
  })
}
