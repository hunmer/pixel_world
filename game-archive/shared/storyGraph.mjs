import { createHash } from "node:crypto"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"

// storyGraph.mjs — 故事分支图纯逻辑：story/captions 章节读取、派生连线、档案文档校验。
// 数据源（Godot 故事目标态）：story/captions/*.json — 章（chapter_id/chapter_title/
// stage_name/scenes）→ 幕（id/title/trigger/choices）→ 台词（lines）。章内幕顺序即默认流程；
// 分支只存在于 choices（next_scene / effects.next_chapter），场景本身没有 next 字段。
// 传输接口（server/story.mjs 消费，勿改）：
//   GET /api/v1/projects/:projectId/story → { revision, updatedAt, document, source: { chapters, derivedEdges } }
//   PUT  同路径                          → 200 同上（去 source）/ 409 { error, revision } / 400 { error, path }
//   PATCH …/story/chapters/:chapterId  → 200 { source } / 400 { error, path } / 404 / 409 { error, fingerprint }
//   PATCH …/story/scenes/:sceneId      → 200 { source } / 400 { error, path } / 404 / 409 { error, fingerprint }
//   （PATCH 编辑源章节/幕标题，body 带 GET 时的 source.fingerprint 做乐观锁。）
// 故事档案 document schema（每档案一份，未知键拒绝）：
//   positions { sceneId: { x, y } }  — 幕节点画布坐标（有限数值，键必须是源内已知幕 id）
//   edges    [ { id, from, to, label? } ] — 手绘连线（from/to 必须是已知幕 id）
//   flows    [ { id, name, nodes, edges } ] — 独立流程；其连线引用同组的节点 ID。
//   nodes    [ { id, kind: "chapter" | "scene" | "map" | "video", refId, position: { x, y } } ]
//   transitions [ { id, to, label? } ] — 可选，指向同一档案的其他流程 ID。

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value)
const isText = (value, limit) => typeof value === "string" && value.trim().length > 0 && value.length <= limit

const MAX_POSITION_ENTRIES = 500
const MAX_EDGES = 200
const MAX_FLOWS = 64
const MAX_FLOW_NODES = 500
const MAX_FLOW_EDGES = 1000
const KNOWN_DOCUMENT_KEYS = ["positions", "edges", "flows"]
const KNOWN_EDGE_KEYS = ["id", "from", "to", "label"]
const KNOWN_POSITION_KEYS = ["x", "y"]
const KNOWN_FLOW_KEYS = ["id", "name", "nodes", "edges", "transitions"]
const KNOWN_TRANSITION_KEYS = ["id", "to", "label"]
const KNOWN_FLOW_NODE_KEYS = ["id", "kind", "refId", "position"]

function text(value, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback
}

/** 单章 JSON → 归一化章节（缺字段用兜底值；非法形状尽量吞掉而不是整章失败）。 */
function normalizeChapter(raw, file) {
  const chapterId = text(raw?.chapter_id, file.replace(/\.json$/, ""))
  const scenes = []
  if (Array.isArray(raw?.scenes)) {
    for (const scene of raw.scenes) {
      if (!isObject(scene) || !isText(scene.id, 128)) continue
      const choices = []
      if (Array.isArray(scene.choices)) {
        for (const choice of scene.choices) {
          if (!isObject(choice) || !isText(choice.id, 128)) continue
          const effects = isObject(choice.effects) ? choice.effects : {}
          choices.push({
            id: choice.id,
            label: text(choice.label, choice.id),
            nextScene: isText(choice.next_scene, 128) ? choice.next_scene : null,
            nextChapter: isText(effects.next_chapter, 128) ? effects.next_chapter : null,
          })
        }
      }
      scenes.push({
        id: scene.id,
        title: text(scene.title, scene.id),
        trigger: text(scene.trigger, ""),
        lineCount: Array.isArray(scene.lines) ? scene.lines.length : 0,
        choices,
      })
    }
  }
  return {
    id: chapterId,
    title: text(raw?.chapter_title, chapterId),
    stageName: text(raw?.stage_name, ""),
    file,
    scenes,
  }
}

/** 读取故事源目录：*.json 按文件名排序归一化为章节数组；目录缺失 → 空数组。
 * 单文件损坏（非法 JSON）原样抛出，交给通用 500 处理器（与关卡信封同口径）。 */
export function readStoryChapters(storyRoot) {
  let names
  try {
    names = readdirSync(storyRoot)
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return []
    throw error
  }
  const chapters = []
  for (const name of names) {
    if (!name.endsWith(".json")) continue
    const path = join(storyRoot, name)
    try {
      if (!statSync(path).isFile()) continue
    } catch {
      continue
    }
    const raw = JSON.parse(readFileSync(path, "utf8"))
    chapters.push(normalizeChapter(isObject(raw) ? raw : {}, name))
  }
  chapters.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
  return chapters
}

/** 幕索引：sceneId → { chapterId, chapterIndex, sceneIndex, scene }；重复幕 id 以先出现者为准。 */
export function storySceneIndex(chapters) {
  const index = new Map()
  for (const [chapterIndex, chapter] of chapters.entries()) {
    for (const [sceneIndex, scene] of chapter.scenes.entries()) {
      if (!index.has(scene.id)) {
        index.set(scene.id, { chapterId: chapter.id, chapterIndex, sceneIndex, scene })
      }
    }
  }
  return index
}

/** 从章节数据派生只读连线（手绘连线的对照底图）：
 *   sequence — 章内相邻幕的顺序流（数据未显式编码，按 scenes 数组顺序推导）
 *   choice   — 选项幕 → next_scene 指向的分支幕（数据显式给出）
 *   route    — 分支幕 → effects.next_chapter 目标章首幕（跨章路线，数据显式给出）
 * 章间主线（如 ch12a→ch13a）不在数据内，由用户用手绘连线补齐——这正是本工作区的用途。 */
export function deriveStoryEdges(chapters) {
  const index = storySceneIndex(chapters)
  const edges = []
  for (const chapter of Array.isArray(chapters) ? chapters : []) {
    const scenes = Array.isArray(chapter.scenes) ? chapter.scenes : []
    for (const [position, scene] of scenes.entries()) {
      const next = scenes[position + 1]
      if (next) {
        edges.push({ id: `sequence:${chapter.id}:${position}`, from: scene.id, to: next.id, kind: "sequence", label: null })
      }
      for (const choice of Array.isArray(scene.choices) ? scene.choices : []) {
        if (choice.nextScene && index.has(choice.nextScene)) {
          edges.push({ id: `choice:${scene.id}:${choice.id}`, from: scene.id, to: choice.nextScene, kind: "choice", label: choice.label })
        }
        if (choice.nextChapter) {
          const target = chapters.find((entry) => entry.id === choice.nextChapter)?.scenes[0]
          const source = choice.nextScene && index.has(choice.nextScene) ? choice.nextScene : scene.id
          if (target && index.has(source)) {
            const chapterEntry = chapters.find((entry) => entry.id === choice.nextChapter)
            edges.push({
              id: `route:${scene.id}:${choice.id}`,
              from: source,
              to: target.id,
              kind: "route",
              label: `→ ${choice.nextChapter}${chapterEntry && chapterEntry.title ? " " + chapterEntry.title : ""}`.trim(),
            })
          }
        }
      }
    }
  }
  return edges
}

const fail = (path, error) => ({ path, error })

function rejectUnknownKeys(value, keys, path) {
  const key = Object.keys(value).find(key => !keys.includes(key))
  return key === undefined ? null : fail(`${path}.${key}`, `未知字段 "${key}"。`)
}

function validatePosition(value, path) {
  if (!isObject(value)) return fail(path, "位置必须是 { x, y } 对象。")
  const unknown = rejectUnknownKeys(value, KNOWN_POSITION_KEYS, path)
  if (unknown) return unknown
  for (const axis of KNOWN_POSITION_KEYS) {
    if (typeof value[axis] !== "number" || !Number.isFinite(value[axis])) {
      return fail(`${path}.${axis}`, `${axis} 必须是有限数值。`)
    }
  }
  return null
}

function validateEdges(edges, path, nodes, nodeDescription, limit) {
  if (!Array.isArray(edges)) return fail(path, "edges 必须是数组。")
  if (edges.length > limit) return fail(path, `手绘连线最多 ${limit} 条。`)
  const seenIds = new Set()
  for (const [position, edge] of edges.entries()) {
    const at = `${path}[${position}]`
    if (!isObject(edge)) return fail(at, "连线必须是对象。")
    const unknown = rejectUnknownKeys(edge, KNOWN_EDGE_KEYS, at)
    if (unknown) return unknown
    if (!isText(edge.id, 64) || seenIds.has(edge.id)) return fail(`${at}.id`, "连线 ID 必须非空、唯一，最多 64 字符。")
    seenIds.add(edge.id)
    for (const key of ["from", "to"]) {
      if (!isText(edge[key], 128) || !nodes.has(edge[key])) {
        return fail(`${at}.${key}`, `"${String(edge[key])}" 不是${nodeDescription} id。`)
      }
    }
    if (edge.from === edge.to) return fail(`${at}.from`, "连线不能指向自身。")
    if (edge.label !== undefined && (typeof edge.label !== "string" || edge.label.length > 80)) {
      return fail(`${at}.label`, "连线标签最多 80 字符。")
    }
  }
  return null
}

function validateFlows(flows, path, chapters, scenes, { hasMap, hasVideo }) {
  if (!Array.isArray(flows)) return fail(path, "flows 必须是数组。")
  if (flows.length > MAX_FLOWS) return fail(path, `流程最多 ${MAX_FLOWS} 个。`)
  const references = {
    chapter: new Set(chapters.map(chapter => chapter.id)),
    scene: scenes,
    map: { has: hasMap },
    video: { has: hasVideo },
  }
  const flowIds = new Set()
  for (const [index, flow] of flows.entries()) {
    const at = `${path}[${index}]`
    if (!isObject(flow)) return fail(at, "流程必须是对象。")
    const unknown = rejectUnknownKeys(flow, KNOWN_FLOW_KEYS, at)
    if (unknown) return unknown
    if (!isText(flow.id, 64) || flowIds.has(flow.id)) return fail(`${at}.id`, "流程 ID 必须非空、唯一，最多 64 字符。")
    flowIds.add(flow.id)
    if (!isText(flow.name, 120)) return fail(`${at}.name`, "流程名称必须为 1–120 个字符。")
    if (!Array.isArray(flow.nodes)) return fail(`${at}.nodes`, "nodes 必须是数组。")
    if (flow.nodes.length > MAX_FLOW_NODES) return fail(`${at}.nodes`, `流程节点最多 ${MAX_FLOW_NODES} 个。`)

    const nodeIds = new Set()
    for (const [index, node] of flow.nodes.entries()) {
      const nodeAt = `${at}.nodes[${index}]`
      if (!isObject(node)) return fail(nodeAt, "流程节点必须是对象。")
      const unknownNode = rejectUnknownKeys(node, KNOWN_FLOW_NODE_KEYS, nodeAt)
      if (unknownNode) return unknownNode
      if (!isText(node.id, 64) || nodeIds.has(node.id)) return fail(`${nodeAt}.id`, "节点 ID 必须非空、在流程内唯一，最多 64 字符。")
      nodeIds.add(node.id)
      if (typeof node.kind !== "string" || !Object.hasOwn(references, node.kind)) {
        return fail(`${nodeAt}.kind`, "节点类型必须为 chapter、scene、map 或 video。")
      }
      const refLimit = node.kind === "video" ? 512 : 128
      if (!isText(node.refId, refLimit)) return fail(`${nodeAt}.refId`, `引用 ID 必须为 1–${refLimit} 个字符。`)
      if (!references[node.kind].has(node.refId)) {
        return fail(`${nodeAt}.refId`, `当前档案中不存在引用的 ${node.kind}："${node.refId}"。`)
      }
      const issue = validatePosition(node.position, `${nodeAt}.position`)
      if (issue) return issue
    }
    const issue = validateEdges(flow.edges, `${at}.edges`, nodeIds, "本流程的节点", MAX_FLOW_EDGES)
    if (issue) return issue
  }
  for (const [index, flow] of flows.entries()) {
    if (flow.transitions === undefined) continue
    const at = `${path}[${index}].transitions`
    if (!Array.isArray(flow.transitions) || flow.transitions.length > MAX_FLOWS) {
      return fail(at, `跨组连线必须是数组，最多 ${MAX_FLOWS} 条。`)
    }
    const transitionIds = new Set()
    for (const [position, transition] of flow.transitions.entries()) {
      const entry = `${at}[${position}]`
      if (!isObject(transition)) return fail(entry, "跨组连线必须是对象。")
      const unknown = rejectUnknownKeys(transition, KNOWN_TRANSITION_KEYS, entry)
      if (unknown) return unknown
      if (!isText(transition.id, 64) || transitionIds.has(transition.id)) return fail(`${entry}.id`, "跨组连线 ID 必须非空、唯一，最多 64 字符。")
      transitionIds.add(transition.id)
      if (transition.to === flow.id || !flowIds.has(transition.to)) return fail(`${entry}.to`, "跨组连线必须指向另一个流程。")
      if (transition.label !== undefined && (typeof transition.label !== "string" || transition.label.length > 80)) {
        return fail(`${entry}.label`, "连线标签最多 80 字符。")
      }
    }
  }
  return null
}

/** 保存期拒绝未知键、无效坐标与引用；由调用方检查项目内的地图和视频。
 * 返回 null（通过）或 { error, path }。 */
export function validateStoryDocument(document, chapters, root = "document", { hasMap = () => false, hasVideo = () => false } = {}) {
  if (!isObject(document)) return fail(root, "故事档案必须是 JSON 对象。")
  const unknown = rejectUnknownKeys(document, KNOWN_DOCUMENT_KEYS, root)
  if (unknown) return unknown

  const index = storySceneIndex(chapters)
  if (document.positions !== undefined) {
    if (!isObject(document.positions)) return fail(`${root}.positions`, "positions 必须是对象。")
    const entries = Object.entries(document.positions)
    if (entries.length > MAX_POSITION_ENTRIES) return fail(`${root}.positions`, `位置条目最多 ${MAX_POSITION_ENTRIES} 个。`)
    for (const [sceneId, value] of entries) {
      const at = `${root}.positions.${sceneId}`
      if (!index.has(sceneId)) return fail(at, `未知幕 "${sceneId}"（故事源中不存在）。`)
      const issue = validatePosition(value, at)
      if (issue) return issue
    }
  }

  if (document.edges !== undefined) {
    const issue = validateEdges(document.edges, `${root}.edges`, index, "故事源中的幕", MAX_EDGES)
    if (issue) return issue
  }
  if (document.flows !== undefined) {
    return validateFlows(document.flows, `${root}.flows`, chapters, index, { hasMap, hasVideo })
  }
  return null
}

/** 未保存前的默认档案（GET 在信封不存在时返回的虚拟文档）。 */
export function defaultStoryDocument() {
  return { positions: {}, edges: [], flows: [] }
}

/** 源章节指纹：归一化章节的 sha256 前 16 位。PATCH 编辑源字段时随 body 回传，
 * 服务端重读比对，不一致（源文件被外部改动）即 409 —— 与档案 revision 同一乐观锁思路。 */
export function storySourceFingerprint(chapters) {
  return createHash("sha256").update(JSON.stringify(Array.isArray(chapters) ? chapters : [])).digest("hex").slice(0, 16)
}
