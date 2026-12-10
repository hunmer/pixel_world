import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs"
import { dirname, join } from "node:path"
import express from "express"
import { REPO_ROOT } from "../game-paths.mjs"
import { defaultStoryDocument, deriveStoryEdges, readStoryChapters, validateStoryDocument } from "../shared/storyGraph.mjs"

// story.mjs — 故事分支工作区 API：每个档案一份「故事连线档案」。
// 源（只读）＝ Godot 仓库 story/captions/*.json（章/幕/选项）；档案（可写）＝ 节点坐标 +
// 手绘连线，覆盖在派生连线之上（派生逻辑见 shared/storyGraph.mjs）。
// 传输接口（与网页端 / CLI 约定，勿改）：
//   GET  /api/v1/projects/:projectId/story → 200 { revision, updatedAt, document, source: { root, chapters, derivedEdges } }
//   PUT  /api/v1/projects/:projectId/story → 200 { revision, updatedAt, document } / 400 { error, path } / 409 { error, revision }
// 修订语义：信封不存在时 GET 返回虚拟信封（revision 0、默认文档），首次保存须携带
// revision 0（创建为 1）；此后 PUT 携带当前 revision，成功 +1，过期 409。
// 源目录不存在（新检出/未同步故事）时返回空章节列表，客户端按空态渲染而不是报错。

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const STORY_BODY_LIMIT = "2mb"
const PROJECT_NOT_FOUND = "找不到游戏档案。"
const DEFAULT_STORY_ROOT = join(REPO_ROOT, "story", "captions")
const PERMIT_ALL = { write: () => true, preview: () => true }

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isUUID(value) {
  return typeof value === "string" && UUID_PATTERN.test(value)
}

// 故事信封与关卡信封同布局同模式：<mapsRoot>/<projectId>/story.json。
export function storyPath(mapsRoot, projectId) {
  return join(mapsRoot, projectId, "story.json")
}

// 不存在返回 null；文件损坏（非法 JSON）原样抛出，交给通用 500 处理器。
export function readStoryEnvelope(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  }
}

// 原子写入：临时文件 + rename，与 maps/levels 同一写法。
export function saveStoryEnvelope(path, envelope) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.tmp`
  writeFileSync(temporary, JSON.stringify(envelope, null, "\t") + "\n", { mode: 0o600 })
  renameSync(temporary, path)
}

export function registerStoryRoutes(app, { mapsRoot, projectExists, authorize = PERMIT_ALL, storyRoot }) {
  const sourceRoot = storyRoot ?? DEFAULT_STORY_ROOT
  const parseStoryBody = express.json({ limit: STORY_BODY_LIMIT })

  // UUID 校验必须先于任何文件路径拼接（挡路径穿越）；未知项目一律 404。
  function requireProject(request, response) {
    const { projectId } = request.params
    if (!isUUID(projectId) || !projectExists(projectId)) {
      response.status(404).json({ error: PROJECT_NOT_FOUND })
      return false
    }
    return true
  }

  // 源章节每请求重读（本地工具，章节体量小；编辑 story/captions 后刷新即得，无需重启）。
  function loadSource() {
    const chapters = readStoryChapters(sourceRoot)
    return { chapters, derivedEdges: deriveStoryEdges(chapters) }
  }

  app.get("/api/v1/projects/:projectId/story", (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.preview(request, response, request.params.projectId)) return
    const { chapters, derivedEdges } = loadSource()
    const envelope = readStoryEnvelope(storyPath(mapsRoot, request.params.projectId))
    const document = isPlainObject(envelope) && isPlainObject(envelope.document) ? envelope.document : defaultStoryDocument()
    response.json({
      revision: isPlainObject(envelope) ? envelope.revision : 0,
      updatedAt: isPlainObject(envelope) ? envelope.updatedAt : null,
      document,
      source: { root: sourceRoot, chapters, derivedEdges },
    })
  })

  app.put("/api/v1/projects/:projectId/story", parseStoryBody, (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const body = isPlainObject(request.body) ? request.body : {}
    if (!Number.isInteger(body.revision) || body.revision < 0) {
      return response.status(400).json({ error: "revision 必须是不小于 0 的整数。", path: "revision" })
    }

    const { chapters, derivedEdges } = loadSource()
    const issue = validateStoryDocument(body.document, chapters)
    if (issue) return response.status(400).json(issue)

    const path = storyPath(mapsRoot, request.params.projectId)
    const envelope = readStoryEnvelope(path)
    if (isPlainObject(envelope)) {
      if (body.revision !== envelope.revision) {
        return response.status(409).json({ error: "故事连线档案已被更新，请刷新后重试。", revision: envelope.revision })
      }
    } else if (body.revision !== 0) {
      // 首次保存：虚拟信封的 revision 是 0；非 0 视为过期（并发首写的另一方已创建）。
      return response.status(409).json({ error: "故事连线档案已被更新，请刷新后重试。", revision: 0 })
    }

    const baseRevision = isPlainObject(envelope) ? envelope.revision : 0
    const updatedAt = new Date().toISOString()
    const next = {
      revision: baseRevision + 1,
      updatedAt,
      document: body.document,
    }
    saveStoryEnvelope(path, next)
    response.json({
      revision: next.revision,
      updatedAt,
      document: next.document,
      source: { root: sourceRoot, chapters, derivedEdges },
    })
  })
}
