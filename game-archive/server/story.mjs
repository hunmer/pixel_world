import { isDeepStrictEqual } from "node:util"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, readdirSync, statSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { blobPath, readLibrary } from "./assets.mjs"
import express from "express"
import {
  defaultStoryDocument,
  deriveStoryEdges,
  readStoryChapters,
  storySceneIndex,
  storySourceFingerprint,
  validateStoryDocument,
} from "../shared/storyGraph.mjs"
import { mapPath } from "./map-storage.mjs"
import { resolveProjectVideo } from "./resource-tree.mjs"

// story.mjs — 故事分支工作区 API：每个档案一份「故事连线档案」。
// 源（读改写）＝ 项目内导入目录 <mapsRoot>/<projectId>/story/captions/ 的章节 JSON
// （用户在网页选择本地 JSON 导入建立，同名覆盖；绝不读取仓库 story/captions 或其它本机目录）。
// 目录尚未建立（未导入过）时返回空章节列表，客户端按空态渲染而不是报错。
// 档案（可写）＝ 幕图坐标与手绘连线 + 独立流程图（派生逻辑见 shared/storyGraph.mjs）。
// 传输接口（与网页端 / CLI 约定，勿改）：
//   GET  /api/v1/projects/:projectId/story → 200 { revision, updatedAt, document, source: { root, chapters, derivedEdges, fingerprint } }
//   PUT  /api/v1/projects/:projectId/story → 200 与 GET 同结构 / 400 { error, path } / 409 { error, revision }
//   POST /api/v1/projects/:projectId/story/play { revision, flowId, nodeId? } → 204，启动已保存流程的 Godot 试玩
//   GET  /api/v1/projects/:projectId/story/chapters/:chapterId → 200 { chapter } / 404 { error }（原始章节 JSON：speakers/lines/全字段）
//   POST /api/v1/projects/:projectId/story/import → 200 { imported, revision, updatedAt, document, source } / 400 { error, path }
//        （导入本地章节 JSON 到项目源目录，files: [{ name, text }]，同名覆盖；源目录只能由此建立）
//   PATCH /api/v1/projects/:projectId/story/chapters/:chapterId → 200 { source } / 400 { error, path } / 404 { error } / 409 { error, fingerprint }
//   PATCH /api/v1/projects/:projectId/story/scenes/:sceneId     → 200 { source } / 400 { error, path } / 404 { error } / 409 { error, fingerprint }
// 修订语义：信封不存在时 GET 返回虚拟信封（revision 0、默认文档），首次保存须携带
// revision 0（创建为 1）；此后 PUT 携带当前 revision，成功 +1，过期 409。
// 源编辑（PATCH）不用信封 revision，改用源指纹乐观锁：GET 带 source.fingerprint，
// PATCH 回传，服务端重读比对，不一致即 409（项目源目录被外部改动）。

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const STORY_BODY_LIMIT = "2mb"
const PROJECT_NOT_FOUND = "找不到游戏档案。"
const PERMIT_ALL = { write: () => true, preview: () => true }

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isUUID(value) {
  return typeof value === "string" && UUID_PATTERN.test(value)
}

// 旧信封无需迁移写入；读时补全缺失字段，尤其是新增的 flows。
function documentWithDefaults(document) {
  return { ...defaultStoryDocument(), ...(isPlainObject(document) ? document : {}) }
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

function resolveStorySteps(mapsRoot, resourcesRoot, projectId, steps, assetsRoot) {
  const videos = new Map()
  for (const refId of new Set(steps.filter((node) => node.kind === "video").map((node) => node.refId))) {
    const file = resolveProjectVideo(resourcesRoot, projectId, refId)
    if (!file) return { status: 400, error: `视频资源已不存在：${refId}` }
    videos.set(refId, file)
  }
  const sceneIds = new Set(steps.filter((node) => node.kind === "scene").map((node) => node.refId))
  const chapters = []
  if (sceneIds.size > 0) {
    const sourceRoot = join(mapsRoot, projectId, "story", "captions")
    const source = readStoryChapters(sourceRoot)
    const index = storySceneIndex(source)
    const selected = new Map()
    for (const id of sceneIds) {
      const entry = index.get(id)
      if (!entry) return { status: 400, error: `对话已不存在：${id}` }
      const ids = selected.get(entry.chapterIndex) ?? new Set()
      ids.add(id)
      selected.set(entry.chapterIndex, ids)
    }
    for (const [chapterIndex, ids] of selected) {
      const { id, file } = source[chapterIndex]
      const raw = JSON.parse(readFileSync(join(sourceRoot, file), "utf8"))
      const scenes = []
      for (const scene of Array.isArray(raw?.scenes) ? raw.scenes : []) {
        if (ids.delete(scene?.id)) scenes.push(scene)
      }
      if (ids.size > 0) return { status: 409, error: "对话源已更新，请刷新后重试。" }
      chapters.push({ ...raw, chapter_id: id, scenes })
    }
  }
  const ids = new Set()
  for (const chapter of chapters) {
    for (const scene of chapter.scenes) {
      if (!Array.isArray(scene.lines)) continue
      for (const line of scene.lines) {
        if (typeof line?.background === "string" && line.background.trim()) ids.add(line.background.trim())
      }
    }
  }
  const backgrounds = new Map()
  if (ids.size) {
    for (const asset of readLibrary(assetsRoot, projectId).assets) {
      if (asset.kind !== "dialogue_background" || !ids.has(asset.id) || !/^[a-f0-9]{64}$/.test(asset.sha256)) continue
      const path = blobPath(assetsRoot, asset.sha256)
      if (existsSync(path)) backgrounds.set(asset.id, path)
    }
  }
  return { chapters, videos, backgrounds }
}

// 从开场沿跨章连线收集剧情，遇到地图交还战役。分支共享后续分组，环路只收集一次。
export function campaignOpening(mapsRoot, resourcesRoot, projectId, assetsRoot = join(mapsRoot, "..", "assets")) {
  const flows = readStoryEnvelope(storyPath(mapsRoot, projectId))?.document?.flows ?? []
  const playable = node => node.kind === "scene" || node.kind === "video"
  const flow = flows.find(group => group.nodes.some(playable))
  const files = []
  const blobs = []
  if (!flow) return { files, blobs, fingerprint: "" }
  const groups = new Map(flows.map(group => [group.id, group]))
  const reachable = new Map([[flow.id, flow]])
  for (const group of reachable.values()) {
    if (group.nodes.some(node => node.kind === "map")) continue
    for (const { to } of group.transitions ?? []) {
      if (!groups.has(to)) return { error: `找不到后续章节：${to}` }
      reachable.set(to, groups.get(to))
    }
  }
  const [first, ...nextFlows] = reachable.values()
  const steps = [first, ...nextFlows].flatMap(group => group.nodes.filter(playable))
  const result = resolveStorySteps(mapsRoot, resourcesRoot, projectId, steps, assetsRoot)
  if (result.error) return result
  const videos = new Map()
  for (const [refId, source] of result.videos) {
    const bytes = readFileSync(source)
    const sha256 = createHash("sha256").update(bytes).digest("hex")
    const path = `campaign/videos/${sha256}.ogv`
    videos.set(refId, path)
    if (files.some(file => file.path === path)) continue
    files.push({ path, sha256, size: bytes.length, mediaType: "video/ogg" })
    blobs.push({ sha256, bytes })
  }
  const opening = { flow, nextFlows, chapters: result.chapters, videos: Object.fromEntries(videos) }
  if (result.backgrounds.size) {
    opening.backgrounds = {}
    for (const [id, source] of result.backgrounds) {
      const bytes = readFileSync(source)
      const sha256 = createHash("sha256").update(bytes).digest("hex")
      const path = `campaign/backgrounds/${sha256}.img`
      opening.backgrounds[id] = path
      if (files.some(file => file.path === path)) continue
      files.push({ path, sha256, size: bytes.length, mediaType: "application/octet-stream" })
      blobs.push({ sha256, bytes })
    }
  }
  const fingerprint = createHash("sha256").update(JSON.stringify(opening)).digest("hex")
  return { opening, files, blobs, fingerprint }
}

export function registerStoryRoutes(app, { mapsRoot, resourcesRoot, assetsRoot, live, launchStoryPreview, projectExists, authorize = PERMIT_ALL }) {
  const parseStoryBody = express.json({ limit: STORY_BODY_LIMIT })

  // 源目录只认项目内导入目录（POST import 建立）：不读仓库、不支持外部目录注入。
  // 尚未导入时目录不存在 → 空章节空态。
  function projectStoryRoot(projectId) {
    return join(mapsRoot, projectId, "story", "captions")
  }

  function resolveSourceRoot(projectId) {
    return projectStoryRoot(projectId)
  }

  // UUID 校验必须先于任何文件路径拼接（挡路径穿越）；未知项目一律 404。
  function requireProject(request, response) {
    const { projectId } = request.params
    if (!isUUID(projectId) || !projectExists(projectId)) {
      response.status(404).json({ error: PROJECT_NOT_FOUND })
      return false
    }
    return true
  }

  // 源章节每请求重读（本地工具，章节体量小；编辑源目录后刷新即得，无需重启）。
  function loadSource(sourceRoot) {
    const chapters = readStoryChapters(sourceRoot)
    return { chapters, derivedEdges: deriveStoryEdges(chapters), fingerprint: storySourceFingerprint(chapters) }
  }

  const sourcePayload = (sourceRoot) => {
    const { chapters, derivedEdges, fingerprint } = loadSource(sourceRoot)
    return { root: sourceRoot, chapters, derivedEdges, fingerprint }
  }

  app.get("/api/v1/projects/:projectId/story", (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.preview(request, response, request.params.projectId)) return
    const sourceRoot = resolveSourceRoot(request.params.projectId)
    const { chapters, derivedEdges, fingerprint } = loadSource(sourceRoot)
    const envelope = readStoryEnvelope(storyPath(mapsRoot, request.params.projectId))
    response.json({
      revision: isPlainObject(envelope) ? envelope.revision : 0,
      updatedAt: isPlainObject(envelope) ? envelope.updatedAt : null,
      document: documentWithDefaults(envelope?.document),
      source: { root: sourceRoot, chapters, derivedEdges, fingerprint },
    })
  })

  app.put("/api/v1/projects/:projectId/story", parseStoryBody, (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const body = isPlainObject(request.body) ? request.body : {}
    if (!Number.isInteger(body.revision) || body.revision < 0) {
      return response.status(400).json({ error: "revision 必须是不小于 0 的整数。", path: "revision" })
    }

    const { projectId } = request.params
    const source = sourcePayload(resolveSourceRoot(projectId))
    const mapChecks = new Map()
    const videoChecks = new Map()
    const issue = validateStoryDocument(body.document, source.chapters, "document", {
      hasMap(mapId) {
        // 路径只接受当前项目的地图 UUID。仅检查草稿文件是否存在，无需读取大块地图数据。
        if (!isUUID(mapId)) return false
        if (!mapChecks.has(mapId)) {
          mapChecks.set(mapId, statSync(mapPath(mapsRoot, projectId, mapId), { throwIfNoEntry: false })?.isFile() === true)
        }
        return mapChecks.get(mapId)
      },
      hasVideo(refId) {
        if (!videoChecks.has(refId)) videoChecks.set(refId, resolveProjectVideo(resourcesRoot, projectId, refId))
        return Boolean(videoChecks.get(refId))
      },
    })
    if (issue) return response.status(400).json(issue)

    const path = storyPath(mapsRoot, projectId)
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
      // 旧客户端不发送 flows 时不覆盖新数据；显式 [] 则清空流程。
      document: documentWithDefaults({ flows: envelope?.document?.flows ?? [], ...body.document }),
    }
    saveStoryEnvelope(path, next)
    live?.rebuild(projectId)
    response.json({
      revision: next.revision,
      updatedAt,
      document: next.document,
      source,
    })
  })

  app.post("/api/v1/projects/:projectId/story/play", parseStoryBody, async (request, response) => {
    const { projectId } = request.params
    if (!requireProject(request, response) || !authorize.preview(request, response, projectId)) return
    const { revision, flowId, nodeId } = request.body ?? {}
    if (!Number.isSafeInteger(revision) || revision < 0) {
      return response.status(400).json({ error: "revision 必须是不小于 0 的整数。", path: "revision" })
    }
    if (typeof flowId !== "string" || !flowId || flowId.length > 64) {
      return response.status(400).json({ error: "需要提供有效的流程 ID。", path: "flowId" })
    }
    if (nodeId !== undefined && (typeof nodeId !== "string" || !nodeId || nodeId.length > 64)) {
      return response.status(400).json({ error: "需要提供有效的节点 ID。", path: "nodeId" })
    }

    const envelope = readStoryEnvelope(storyPath(mapsRoot, projectId))
    const savedRevision = envelope?.revision ?? 0
    if (revision !== savedRevision) {
      return response.status(409).json({ error: "故事流程已更新，请刷新后重试。", revision: savedRevision })
    }
    const flow = envelope?.document?.flows?.find((entry) => entry.id === flowId)
    if (!flow) return response.status(404).json({ error: "找不到已保存的流程。", path: "flowId" })
    const steps = flow.nodes.filter((node) => (node.kind === "video" || node.kind === "scene") && (nodeId === undefined || node.id === nodeId))
    if (steps.length === 0) {
      return response.status(400).json({ error: "没有可试玩的视频或对话节点。", path: nodeId === undefined ? "flowId" : "nodeId" })
    }

    const result = resolveStorySteps(mapsRoot, resourcesRoot, projectId, steps, assetsRoot)
    if (result.error) return response.status(result.status).json({ error: result.error })
    const { chapters, videos } = result
    const payload = { flow, chapters, videos: Object.fromEntries(videos) }
    if (result.backgrounds.size) payload.backgrounds = Object.fromEntries(result.backgrounds)
    if (nodeId !== undefined) payload.nodeId = nodeId
    try {
      await launchStoryPreview(payload)
      response.status(204).end()
    } catch (error) {
      response.status(503).json({ error: error.message })
    }
  })

  /* ---------------- 源数据访问：章节详情 / 源编辑（PATCH） ---------------- */

  const TITLE_LIMIT = 120

  // 与 normalizeChapter 同规则的章节 id（chapter_id 优先，缺失兜底文件名去扩展名）。
  function chapterIdOf(raw, file) {
    return typeof raw?.chapter_id === "string" && raw.chapter_id.trim()
      ? raw.chapter_id.trim()
      : file.replace(/\.json$/, "")
  }

  /** 遍历源目录 JSON：visit(raw, file, path, original) 返回非 undefined 时短路返回该值。
   * 损坏 / 非 JSON 跳过，不阻塞其它文件。 */
  function visitSourceFiles(root, visit) {
    for (const name of readdirSync(root)) {
      if (!name.endsWith(".json")) continue
      const path = join(root, name)
      let original
      try {
        if (!statSync(path).isFile()) continue
        original = readFileSync(path, "utf8")
      } catch (error) {
        if (error.code === "ENOENT") continue
        throw error
      }
      let raw
      try {
        raw = JSON.parse(original)
      } catch {
        continue
      }
      if (!isPlainObject(raw)) continue
      const result = visit(raw, name, path, original)
      if (result !== undefined) return result
    }
    return undefined
  }

  /** 按章节 id 查找原始章节 JSON（未规范化：含 speakers / lines / location / bgm 等全字段）。 */
  function findRawChapter(root, chapterId) {
    return visitSourceFiles(root, (raw, name) => (chapterIdOf(raw, name) === chapterId ? raw : undefined)) ?? null
  }

  // 章节详情：双击章节 / 幕节点时前端按需拉取完整对话（GET source 只带聚合统计，不含台词）。
  app.get("/api/v1/projects/:projectId/story/chapters/:chapterId", (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.preview(request, response, request.params.projectId)) return
    const chapter = findRawChapter(resolveSourceRoot(request.params.projectId), request.params.chapterId)
    if (!chapter) {
      return response.status(404).json({ error: `故事源中不存在章节 "${request.params.chapterId}"。` })
    }
    response.json({ chapter })
  })

  /* ---------------- 章节 JSON 导入：用户在网页选择本地文件，拷贝进项目源目录 ---------------- */

  const IMPORT_FILE_LIMIT = 64

  // 导入后源目录固定为项目内 <projectId>/story/captions（编辑/详情都作用于项目拷贝，
  // 不再回写仓库默认目录）；同名文件覆盖。返回导入后的完整信封，前端直接整体刷新。
  app.post("/api/v1/projects/:projectId/story/import", parseStoryBody, (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const body = isPlainObject(request.body) ? request.body : {}
    const files = Array.isArray(body.files) ? body.files : null
    if (!files || files.length === 0) {
      return response.status(400).json({ error: "files 必须是非空数组（每项 { name, text }）。", path: "files" })
    }
    if (files.length > IMPORT_FILE_LIMIT) {
      return response.status(400).json({ error: `一次最多导入 ${IMPORT_FILE_LIMIT} 个文件。`, path: "files" })
    }
    for (const [index, file] of files.entries()) {
      if (!isPlainObject(file) || typeof file.name !== "string" || typeof file.text !== "string") {
        return response.status(400).json({ error: `files[${index}] 必须包含 name 与 text 字符串。`, path: `files[${index}]` })
      }
      const safeName = basename(file.name)
      if (!safeName.endsWith(".json") || safeName === ".json") {
        return response.status(400).json({ error: `仅支持导入 .json 文件：${file.name}`, path: `files[${index}].name` })
      }
      let parsed
      try {
        parsed = JSON.parse(file.text)
      } catch {
        return response.status(400).json({ error: `文件不是合法 JSON：${safeName}`, path: `files[${index}].text` })
      }
      if (!isPlainObject(parsed)) {
        return response.status(400).json({ error: `章节 JSON 必须是对象：${safeName}`, path: `files[${index}].text` })
      }
    }
    const targetDir = projectStoryRoot(request.params.projectId)
    mkdirSync(targetDir, { recursive: true })
    for (const file of files) {
      const path = join(targetDir, basename(file.name))
      const temporary = `${path}.tmp`
      writeFileSync(temporary, file.text, { mode: 0o600 })
      renameSync(temporary, path)
    }
    const envelope = readStoryEnvelope(storyPath(mapsRoot, request.params.projectId))
    live?.rebuild(request.params.projectId)
    response.json({
      imported: files.length,
      revision: isPlainObject(envelope) ? envelope.revision : 0,
      updatedAt: isPlainObject(envelope) ? envelope.updatedAt : null,
      document: documentWithDefaults(envelope?.document),
      source: sourcePayload(targetDir),
    })
  })

  /** 在源目录中找到 matcher 命中的章节文件，mutate 原始 JSON 后原子写回。
   * 保留原有未知字段；2 空格缩进；换行跟随原文件（CRLF/LF），避免全文 diff。
   * 返回 true（已写）/ false（没有文件命中）。 */
  function patchSourceFile(root, matcher, mutate) {
    return visitSourceFiles(root, (raw, name, path, original) => {
      if (!matcher(raw, name)) return undefined
      mutate(raw)
      const newline = original.includes("\r\n") ? "\r\n" : "\n"
      const body = JSON.stringify(raw, null, 2).replace(/\n/g, newline) + newline
      const temporary = `${path}.tmp`
      writeFileSync(temporary, body, { mode: 0o600 })
      renameSync(temporary, path)
      return true
    }) === true
  }

  function requireFingerprint(request, response, source) {
    const body = isPlainObject(request.body) ? request.body : {}
    if (typeof body.fingerprint !== "string" || !body.fingerprint) {
      response.status(400).json({ error: "缺少源指纹（fingerprint），请先读取故事数据。", path: "fingerprint" })
      return null
    }
    if (body.fingerprint !== source.fingerprint) {
      response.status(409).json({ error: "故事源已被外部修改，请刷新后重试。", fingerprint: source.fingerprint })
      return null
    }
    return body
  }

  function optionalText(body, key) {
    const value = body[key]
    if (value === undefined || value === null) return { ok: true, value: undefined }
    if (typeof value !== "string" || value.length > TITLE_LIMIT) {
      return { ok: false, value: `${key} 必须是不超过 ${TITLE_LIMIT} 字符的字符串。` }
    }
    return { ok: true, value }
  }

  // 章节摘要的 fingerprint 不含台词内容，按原行比对后一起写入背景和转场。
  app.patch("/api/v1/projects/:projectId/story/chapters/:chapterId/background", parseStoryBody, (request, response) => {
    if (!requireProject(request, response)) return
    const { projectId, chapterId } = request.params
    if (!authorize.write(request, response, projectId)) return
    const { sceneId, index, expectedLine, background, transition } = request.body ?? {}
    if (typeof sceneId !== "string" || !Number.isSafeInteger(index) || index < 0 || !isPlainObject(expectedLine)) {
      return response.status(400).json({ error: "请指定幕、台词序号和原台词。" })
    }
    if (transition != null && (background === null || !isPlainObject(transition) ||
        !["crossfade", "fade_black", "fade_white", "slide_left", "slide_right"].includes(transition.type) ||
        !Number.isInteger(transition.duration_ms) || transition.duration_ms < 100 || transition.duration_ms > 5000)) {
      return response.status(400).json({ error: "请选择有效的转场，时长范围为 100 至 5000 毫秒。" })
    }
    if (background !== null) {
      const asset = readLibrary(assetsRoot, projectId).assets.find(a => a.id === background)
      if (asset?.kind !== "dialogue_background" || !/^[a-f0-9]{64}$/.test(asset.sha256) ||
          !existsSync(blobPath(assetsRoot, asset.sha256))) {
        return response.status(400).json({ error: "请选择当前项目中已上传的会话背景图。" })
      }
    }
    if (!existsSync(projectStoryRoot(projectId))) return response.status(404).json({ error: "找不到章节源。" })
    const findLine = raw => {
      if (!Array.isArray(raw.scenes)) return
      const lines = raw.scenes.find(scene => scene?.id === sceneId)?.lines
      return Array.isArray(lines) ? lines[index] : undefined
    }
    const written = patchSourceFile(
      projectStoryRoot(projectId),
      (raw, name) => chapterIdOf(raw, name) === chapterId && isDeepStrictEqual(findLine(raw), expectedLine),
      raw => {
        const line = findLine(raw)
        if (background === null) delete line.background
        else line.background = background
        if (background === null || transition === null) delete line.transition
        else if (transition) line.transition = { type: transition.type, duration_ms: transition.duration_ms }
      },
    )
    if (!written) return response.status(409).json({ error: "台词已变化，请重新打开章节后再编辑。" })
    live?.rebuild(projectId)
    response.status(204).end()
  })

  app.patch("/api/v1/projects/:projectId/story/chapters/:chapterId", parseStoryBody, (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const source = loadSource(resolveSourceRoot(request.params.projectId))
    const body = requireFingerprint(request, response, source)
    if (!body) return

    const title = typeof body.title === "string" ? body.title.trim() : ""
    if (!title || title.length > TITLE_LIMIT) {
      return response.status(400).json({ error: `章节标题必须为 1–${TITLE_LIMIT} 个字符。`, path: "title" })
    }
    const stage = optionalText(body, "stageName")
    if (!stage.ok) return response.status(400).json({ error: stage.value, path: "stageName" })

    const chapterId = request.params.chapterId
    const sourceRoot = resolveSourceRoot(request.params.projectId)
    const written = patchSourceFile(
      sourceRoot,
      (raw, file) => chapterIdOf(raw, file) === chapterId,
      (raw) => {
        raw.chapter_title = title
        if (stage.value !== undefined) raw.stage_name = stage.value.trim()
      },
    )
    if (!written) return response.status(404).json({ error: `故事源中不存在章节 "${chapterId}"。` })
    live?.rebuild(request.params.projectId)
    response.json({ source: sourcePayload(sourceRoot) })
  })

  app.patch("/api/v1/projects/:projectId/story/scenes/:sceneId", parseStoryBody, (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const source = loadSource(resolveSourceRoot(request.params.projectId))
    const body = requireFingerprint(request, response, source)
    if (!body) return

    const title = typeof body.title === "string" ? body.title.trim() : ""
    if (!title || title.length > TITLE_LIMIT) {
      return response.status(400).json({ error: `幕标题必须为 1–${TITLE_LIMIT} 个字符。`, path: "title" })
    }
    const trigger = optionalText(body, "trigger")
    if (!trigger.ok) return response.status(400).json({ error: trigger.value, path: "trigger" })

    const sceneId = request.params.sceneId
    const sourceRoot = resolveSourceRoot(request.params.projectId)
    const written = patchSourceFile(
      sourceRoot,
      (raw) => Array.isArray(raw.scenes) && raw.scenes.some((scene) => isPlainObject(scene) && scene.id === sceneId),
      (raw) => {
        const scene = raw.scenes.find((entry) => isPlainObject(entry) && entry.id === sceneId)
        scene.title = title
        if (trigger.value !== undefined) scene.trigger = trigger.value.trim()
      },
    )
    if (!written) return response.status(404).json({ error: `故事源中不存在幕 "${sceneId}"。` })
    live?.rebuild(request.params.projectId)
    response.json({ source: sourcePayload(sourceRoot) })
  })
}
