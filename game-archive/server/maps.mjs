import { randomUUID } from "node:crypto"
import { readdirSync } from "node:fs"
import { deleteMapEnvelope, mapPath, readMapEnvelope, saveMapEnvelope } from "./map-storage.mjs"
import { dirname, join } from "node:path"
import express from "express"
import { BattlefieldError, inspectBattlefield } from "../shared/battlefield.mjs"
import { collectReferencedAssetIds, readLibrary } from "./assets.mjs"
import { stripRetiredMapMetadata } from "./legacy-map-document.mjs"
import { compileLevel, listLevelEnvelopes } from "./levels.mjs"
import { renderMapThumbnail } from "./mapThumbnail.mjs"
import { revealInFileExplorer } from "./reveal.mjs"

// maps.mjs — P1.2 地图草稿 API：按档案分目录的草稿存储与路由。
// 传输接口（与 Lead 约定，勿改）：
//   GET  /api/v1/projects/:projectId/maps               → { maps: [{ id, name, revision, updatedAt, thumbnail }] }
//   POST /api/v1/projects/:projectId/maps               → 201 { id, revision, updatedAt, document }
//   GET  /api/v1/projects/:projectId/maps/:mapId        → { id, revision, updatedAt, document }
//   PUT  /api/v1/projects/:projectId/maps/:mapId        → 200 同上 / 409 { error, revision } / 400 { error, path }
//   DELETE /api/v1/projects/:projectId/maps/:mapId      → 204 / 404
//   GET  /api/v1/projects/:projectId/maps/:mapId/export → attachment，最近保存修订的原文档 JSON
//   POST /api/v1/projects/:projectId/maps/:mapId/reveal → 204 / 404：在系统资源管理器中定位草稿 JSON
// thumbnail 为等距缩略图 data URI（列表专用，保存时生成；旧信封列表时懒补全回写）。

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAP_BODY_LIMIT = "2mb"
const FALLBACK_NAME = "未命名"
const PROJECT_NOT_FOUND = "找不到游戏档案。"
const MAP_NOT_FOUND = "找不到地图草稿。"

// 默认地图存储：与 database 同级的 projects 子目录（<mapsRoot>/<projectId>/maps/<mapId>/）。
export function defaultMapsRoot(database) {
  return join(dirname(database), "projects")
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isUUID(value) {
  return typeof value === "string" && UUID_PATTERN.test(value)
}

function mapDirectory(mapsRoot, projectId) {
  return join(mapsRoot, projectId, "maps")
}

function readEnvelopes(mapsRoot, projectId) {
  let names
  try {
    names = readdirSync(mapDirectory(mapsRoot, projectId))
  } catch (error) {
    if (error.code === "ENOENT") return []
    throw error
  }
  const envelopes = []
  const ids = new Set(names.map((name) => name.replace(/\.(json|bak)$/, "")))
  for (const id of ids) {
    if (!isUUID(id)) continue
    const envelope = readMapEnvelope(mapPath(mapsRoot, projectId, id), true)
    if (isPlainObject(envelope) && envelope.id === id) envelopes.push(envelope)
  }
  return envelopes
}

// 列表显示名：直接读 document.name（shared 契约不含元数据），缺失回退「未命名」。
function draftName(document) {
  const name = isPlainObject(document) && typeof document.name === "string" ? document.name.trim() : ""
  return name || FALLBACK_NAME
}

// 缩略图：信封已带则直接用；缺失（旧草稿/生成失败重试）时现算并回写（best-effort，
// 回写失败不影响列表响应）。document 无法渲染时为 null，前端显示占位。
function ensureThumbnail(mapsRoot, projectId, envelope) {
  if (typeof envelope.thumbnail === "string" && envelope.thumbnail) return envelope.thumbnail
  const thumbnail = renderMapThumbnail(envelope.document)
  if (!thumbnail) return null
  try {
    saveMapEnvelope(mapPath(mapsRoot, projectId, envelope.id), { ...envelope, thumbnail })
  } catch {
    // 回写失败仅意味着下次列表重算一次，无需告警。
  }
  return thumbnail
}

// 结构校验委托 shared/battlefield.mjs：BattlefieldError 映射为 400 { error, path }。
function inspectDocument(document, options) {
  try {
    inspectBattlefield(document, options)
    return null
  } catch (error) {
    if (error instanceof BattlefieldError) return { error: error.message, path: error.path }
    throw error
  }
}

// 下载文件名：优先 document.id（创作者可读），清理后回退草稿 UUID。
function exportFileName(document, mapId) {
  const raw = isPlainObject(document) && typeof document.id === "string" ? document.id : ""
  const cleaned = raw
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[.-]+/, "")
  // 按码点截断：UTF-16 slice 可能把代理对截半，孤立高代理项会让 encodeURIComponent 抛 URIError（→ 500）。
  const capped = Array.from(cleaned).slice(0, 64).join("")
  return `${capped || mapId}.json`
}

function contentDisposition(fileName) {
  const ascii = fileName.replace(/[^\x21-\x7E]/g, "-").replace(/["\\]/g, "-")
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

const PERMIT_ALL = { write: () => true, preview: () => true }

export function registerMapRoutes(app, { mapsRoot, assetsRoot, launchMapPreview, projectExists, authorize = PERMIT_ALL, live, projectChanges }) {
  const parseMapBody = express.json({ limit: MAP_BODY_LIMIT })
  // 草稿保存后即时重建实时本地视图（失败仅告警，不影响保存响应）。
  const rebuildLive = (projectId) => live?.rebuild(projectId)
  const publishChange = (projectId, id, action, revision) =>
    projectChanges?.publish(projectId, { resource: "maps", id, action, revision })

  // UUID 校验必须先于任何文件路径拼接（挡路径穿越）；未知项目一律 404。
  function requireProject(request, response) {
    const { projectId } = request.params
    if (!isUUID(projectId) || !projectExists(projectId)) {
      response.status(404).json({ error: PROJECT_NOT_FOUND })
      return false
    }
    return true
  }

  function requireMap(request, response) {
    const { projectId, mapId } = request.params
    if (!isUUID(mapId)) {
      response.status(404).json({ error: MAP_NOT_FOUND })
      return null
    }
    const path = mapPath(mapsRoot, projectId, mapId)
    const envelope = readMapEnvelope(path)
    if (!isPlainObject(envelope)) {
      response.status(404).json({ error: MAP_NOT_FOUND })
      return null
    }
    return { path, envelope }
  }

  app.get("/api/v1/projects/:projectId/maps", (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.preview(request, response, request.params.projectId)) return
    const projectId = request.params.projectId
    const maps = readEnvelopes(mapsRoot, projectId)
      .map((envelope) => ({
        id: envelope.id,
        name: envelope.name,
        revision: envelope.revision,
        updatedAt: envelope.updatedAt,
        thumbnail: ensureThumbnail(mapsRoot, projectId, envelope),
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || (a.id < b.id ? -1 : 1))
    response.json({ maps })
  })

  app.post("/api/v1/projects/:projectId/maps", parseMapBody, (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const document = isPlainObject(request.body) ? stripRetiredMapMetadata(request.body.document) : undefined
    const failure = inspectDocument(document)
    if (failure) return response.status(400).json(failure)

    const projectId = request.params.projectId
    const mapId = randomUUID()
    const now = new Date().toISOString()
    saveMapEnvelope(mapPath(mapsRoot, projectId, mapId), {
      id: mapId,
      name: draftName(document),
      revision: 1,
      updatedAt: now,
      thumbnail: renderMapThumbnail(document),
      document,
    })
    rebuildLive(projectId)
    publishChange(projectId, mapId, "created", 1)
    response.status(201).json({ id: mapId, revision: 1, updatedAt: now, document })
  })

  app.get("/api/v1/projects/:projectId/maps/:mapId", (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.preview(request, response, request.params.projectId)) return
    const found = requireMap(request, response)
    if (!found) return
    const { envelope } = found
    response.json({ id: envelope.id, revision: envelope.revision, updatedAt: envelope.updatedAt, document: stripRetiredMapMetadata(envelope.document) })
  })

  app.put("/api/v1/projects/:projectId/maps/:mapId", parseMapBody, (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const found = requireMap(request, response)
    if (!found) return
    const { path, envelope } = found

    const body = isPlainObject(request.body) ? request.body : {}
    if (!Number.isInteger(body.revision) || body.revision < 1) {
      return response.status(400).json({ error: "revision 必须是不小于 1 的整数。", path: "revision" })
    }
    const document = stripRetiredMapMetadata(body.document)
    const failure = inspectDocument(document)
    if (failure) return response.status(400).json(failure)
    if (body.revision !== envelope.revision) {
      return response.status(409).json({ error: "草稿已被更新，请刷新后重试。", revision: envelope.revision })
    }

    const updatedAt = new Date().toISOString()
    const next = {
      ...envelope,
      name: draftName(document),
      revision: envelope.revision + 1,
      updatedAt,
      thumbnail: renderMapThumbnail(document),
      document,
    }
    saveMapEnvelope(path, next)
    rebuildLive(request.params.projectId)
    publishChange(request.params.projectId, next.id, "updated", next.revision)
    response.json({ id: next.id, revision: next.revision, updatedAt, document })
  })

  // 删除草稿：删除前已由 requireMap 校验 UUID + 信封存在（无路径穿越面）。
  // 已发布版本走 blob 快照（releases.mjs），不依赖草稿文件，删除不影响。
  app.delete("/api/v1/projects/:projectId/maps/:mapId", (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const found = requireMap(request, response)
    if (!found) return
    deleteMapEnvelope(found.path)
    rebuildLive(request.params.projectId)
    publishChange(request.params.projectId, found.envelope.id, "deleted", found.envelope.revision)
    response.status(204).end()
  })

  app.get("/api/v1/projects/:projectId/maps/:mapId/export", (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.preview(request, response, request.params.projectId)) return
    const found = requireMap(request, response)
    if (!found) return
    const { envelope } = found
    response.setHeader("Content-Type", "application/json; charset=utf-8")
    response.setHeader("Content-Disposition", contentDisposition(exportFileName(envelope.document, envelope.id)))
    response.send(JSON.stringify(stripRetiredMapMetadata(envelope.document), null, "\t") + "\n")
  })

  // —— POST /maps/:mapId/reveal：在系统资源管理器中定位草稿 JSON ——————————————————
  // 本机开发工具行为（与写操作同级授权）：Windows explorer /select 选中文件，
  // macOS open -R，Linux xdg-open 打开所在目录。长驻进程不等待退出。
  app.post("/api/v1/projects/:projectId/maps/:mapId/reveal", (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const found = requireMap(request, response)
    if (!found) return
    if (!revealInFileExplorer(found.path)) {
      return response.status(500).json({ error: "无法启动系统资源管理器。" })
    }
    response.status(204).end()
  })

  app.post("/api/v1/projects/:projectId/maps/:mapId/godot-preview", parseMapBody, async (request, response) => {
    const { projectId } = request.params
    if (!requireProject(request, response) || !authorize.preview(request, response, projectId)) return
    if (!requireMap(request, response)) return
    if (!request.is("application/json")) {
      return response.status(415).json({ error: "Godot 预览需要 JSON 地图文档。" })
    }

    const draft = stripRetiredMapMetadata(request.body?.document)
    if (!isPlainObject(draft)) {
      return response.status(400).json(inspectDocument(draft))
    }
    // 当前难度阵容已由编辑器展开。未布阵完成时仍可浏览地形。
    const level = listLevelEnvelopes(mapsRoot, projectId)
      .find(({ document }) => document?.mapId === request.params.mapId)
    const { difficultyUnits, ...document } = compileLevel(draft, level?.document ?? { mapType: draft.mapType })
    if (document.mapType === "scene" && !document.playerUnits?.length) {
      return response.status(400).json({ error: "场景测试需要在地图上放置一个我方角色作为出生点。", path: "playerUnits" })
    }
    const hasPlayers = document.playerUnits?.length || (document.deploymentLimit && document.initialRoster?.length)
    if (!hasPlayers || !document.enemyUnits?.length) {
      for (const key of ["victory", "defeat", "reinforcements", "dialogues"]) delete document[key]
    }
    const references = collectReferencedAssetIds(document)
    if (references.size > 0 || document.backdrop) {
      const { assets } = readLibrary(assetsRoot, projectId)
      const stage = assets.find(asset => asset.kind === "stage" && asset.id === document.backdrop)
      if (document.backdrop && !stage) return response.status(400).json({ error: "关卡场景不存在，请重新选择。", path: "backdrop" })
      if (stage) references.set(stage.id, "backdrop")
      const music = assets.find(({ id, kind }) => kind === "bgm" && references.has(id))
      if (music) return response.status(400).json({ error: "BGM 请通过 bgm 字段引用音轨 ID。", path: references.get(music.id) })
      document.user_assets = {
        ...document.user_assets,
        ...Object.fromEntries(assets.filter(({ id }) => references.has(id)).map((asset) => [asset.id, asset])),
      }
    }
    const failure = inspectDocument(document, { allowEmptySides: true })
    if (failure) return response.status(400).json(failure)

    try {
      // 仅将已保存的关卡开关注入本次预览，不进入发布产物。
      delete document.testMap
      if (level?.document.testMap === true && document.mapType !== "scene") document.testMap = true
      await launchMapPreview(document)
      response.status(204).end()
    } catch (error) {
      response.status(503).json({ error: error.message })
    }
  })
}
