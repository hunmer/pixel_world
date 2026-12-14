import { randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import express from "express"
import { applyMapType, BattlefieldError, inspectBattlefield } from "../shared/battlefield.mjs"
import { validateDialogue } from "../shared/dialogue.mjs"
import { readLibrary } from "./assets.mjs"
import { mapPath, readMapEnvelope } from "./map-storage.mjs"
import { stripRetiredMapMetadata } from "./legacy-map-document.mjs"

// levels.mjs — P4 关卡记录 API：关卡引用地图，覆盖单位 / 目标 / 增援 / 对话 / 奖励。
// 传输接口（与 Lead 约定，勿改）：
//   GET  /api/v1/projects/:projectId/levels                → { levels: [{ id, name, mapId, mapRevision, revision, updatedAt }] }
//   POST /api/v1/projects/:projectId/levels                → 201 { id, revision, updatedAt, document }
//   GET  /api/v1/projects/:projectId/levels/:levelId       → 同上 / 404
//   PUT  /api/v1/projects/:projectId/levels/:levelId       → 200 同上 / 409 { error, revision } / 400 { error, path }
// 战役发布（campaign-releases）在 releases.mjs：按 levelIds 顺序以固定地图修订合成 campaign 产物。
//
// 关卡 document schema（未知键拒绝，防拼写错误）：
//   mapId         必填 UUID，指向项目内存活草稿
//   mapRevision   可选整数 ≥1；给定时锁定该地图修订（保存与发布时校验），缺省跟随最新
//   name          可选非空 ≤80
//   published     可选布尔；studio 侧「发布关卡」标记（一个地图就是一个关卡）：
//                 勾选后该关卡纳入战役发布选择，不进合成战场文档（compileLevel 不搬运）
//   units         可选 { playerUnits?, enemyUnits? }，出现的 side 整体替换地图侧
//   victory/defeat 可选对象，出现即整体替换（结构由 shared/battlefield 校验）
//   reinforcements 可选数组，整体替换
//   dialogues/unlock 可选数组，声明式保留
//   rewards       可选 { first_clear?, repeat? }，进战役 campaign.json，不进战场文档

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const LEVEL_BODY_LIMIT = "2mb"
const FALLBACK_NAME = "未命名关卡"
const PROJECT_NOT_FOUND = "找不到游戏档案。"
const LEVEL_NOT_FOUND = "找不到关卡。"
const MAP_NOT_FOUND = "关卡引用的地图草稿不存在。"

const KNOWN_LEVEL_KEYS = ["mapId", "mapRevision", "name", "published", "testMap", "mapType", "isDefault", "units", "victory", "defeat", "reinforcements", "dialogues", "unlock", "rewards", "backdrop", "bgm", "weather", "time_of_day"]
const KNOWN_UNITS_KEYS = ["playerUnits", "enemyUnits"]
const KNOWN_REWARD_BRANCH_KEYS = ["first_clear", "repeat"]
const KNOWN_REWARD_ENTRY_KEYS = ["gold", "items", "loot_table", "loot_rolls"]
const KNOWN_ITEM_KEYS = ["id", "count"]
const KNOWN_LOOT_KEYS = ["id", "count", "weight"]

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isUUID(value) {
  return typeof value === "string" && UUID_PATTERN.test(value)
}

function levelsDirectory(mapsRoot, projectId) {
  return join(mapsRoot, projectId, "levels")
}

// 关卡信封与地图草稿同布局同模式：<mapsRoot>/<projectId>/levels/<levelId>.json。
// releases.mjs（战役发布）复用此函数读取关卡信封，保持路径布局单一定义。
export function levelPath(mapsRoot, projectId, levelId) {
  return join(levelsDirectory(mapsRoot, projectId), `${levelId}.json`)
}

// 不存在返回 null；文件损坏（非法 JSON）原样抛出，交给通用 500 处理器。
export function readLevelEnvelope(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  }
}

// 与关卡设置一致，同一地图优先使用最近更新的关卡。
export function listLevelEnvelopes(mapsRoot, projectId) {
  let names
  try {
    names = readdirSync(levelsDirectory(mapsRoot, projectId))
  } catch (error) {
    if (error.code === "ENOENT") names = []
    else throw error
  }
  const levels = []
  for (const name of names) {
    if (!name.endsWith(".json")) continue
    const id = name.slice(0, -5)
    if (!isUUID(id)) continue
    const envelope = readLevelEnvelope(join(levelsDirectory(mapsRoot, projectId), name))
    if (!isPlainObject(envelope)) continue
    levels.push(envelope)
  }
  levels.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || (a.id < b.id ? -1 : 1))
  return levels
}

// 原子写入：临时文件 + rename，与 maps/projects 同一写法。
export function saveLevelEnvelope(path, envelope) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.tmp`
  writeFileSync(temporary, JSON.stringify(envelope, null, "\t") + "\n", { mode: 0o600 })
  renameSync(temporary, path)
}

function rejectUnknownKeys(value, knownKeys, where) {
  for (const key of Object.keys(value)) {
    if (!knownKeys.includes(key)) {
      return { error: `未知字段 "${key}"。`, path: `${where}.${key}` }
    }
  }
  return null
}

// 关卡结构校验（浅层）：单位条目 / 胜负条件 / 增援的深校验交给 compileLevel → inspectBattlefield。
export function validateLevelDocument(document, hasStage = () => false) {
  if (!isPlainObject(document)) return { error: "关卡必须是 JSON 对象。", path: "level" }
  const unknown = rejectUnknownKeys(document, KNOWN_LEVEL_KEYS, "level")
  if (unknown) return unknown

  if (!isUUID(typeof document.mapId === "string" ? document.mapId : "")) {
    return { error: "mapId 必须是地图草稿 UUID。", path: "level.mapId" }
  }
  if (document.mapRevision !== undefined) {
    if (!Number.isInteger(document.mapRevision) || document.mapRevision < 1) {
      return { error: "mapRevision 必须是不小于 1 的整数。", path: "level.mapRevision" }
    }
  }
  if (document.name !== undefined) {
    const name = typeof document.name === "string" ? document.name.trim() : ""
    if (!name || name.length > 80) return { error: "关卡名需要 1 至 80 个字符。", path: "level.name" }
  }
  if (document.mapType !== undefined && !["battle", "scene"].includes(document.mapType)) {
    return { error: "地图类型必须是 battle 或 scene。", path: "level.mapType" }
  }
  if (document.isDefault !== undefined && (typeof document.isDefault !== "boolean" || (document.isDefault && document.mapType !== "scene"))) {
    return { error: "只能将场景地图设为默认地图。", path: "level.isDefault" }
  }
  if (document.testMap !== undefined && typeof document.testMap !== "boolean") {
    return { error: "testMap 必须是布尔值。", path: "level.testMap" }
  }
  if (document.published !== undefined && typeof document.published !== "boolean") {
    return { error: "published 必须是布尔值。", path: "level.published" }
  }
  if (document.units !== undefined) {
    if (!isPlainObject(document.units)) return { error: "units 必须是对象。", path: "level.units" }
    const unitsUnknown = rejectUnknownKeys(document.units, KNOWN_UNITS_KEYS, "level.units")
    if (unitsUnknown) return unitsUnknown
    for (const side of KNOWN_UNITS_KEYS) {
      if (document.units[side] !== undefined && !Array.isArray(document.units[side])) {
        return { error: `${side} 必须是数组。`, path: `level.units.${side}` }
      }
    }
  }
  for (const key of ["victory", "defeat"]) {
    if (document[key] !== undefined && !isPlainObject(document[key])) {
      return { error: `${key} 必须是对象。`, path: `level.${key}` }
    }
  }
  const dialogueIssue = validateDialogue(document.dialogues, "level.dialogues")
  if (dialogueIssue) return dialogueIssue
  if (document.backdrop !== undefined && !hasStage(document.backdrop)) return { error: "场景不存在，请重新选择。", path: "level.backdrop" }
  if (document.bgm !== undefined && (typeof document.bgm !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(document.bgm))) {
    return { error: "BGM 必须是音轨 ID（字母、数字、下划线或短横线）。", path: "level.bgm" }
  }
  if (document.weather !== undefined && !["clear", "rain", "snow"].includes(document.weather)) {
    return { error: "天气必须是 clear、rain 或 snow。", path: "level.weather" }
  }
  if (document.time_of_day !== undefined && (!Number.isInteger(document.time_of_day) || document.time_of_day < 0 || document.time_of_day > 23)) {
    return { error: "时间必须是 0 到 23 的整数小时。", path: "level.time_of_day" }
  }
  for (const key of ["reinforcements", "unlock"]) {
    if (document[key] !== undefined && !Array.isArray(document[key])) {
      return { error: `${key} 必须是数组。`, path: `level.${key}` }
    }
  }
  if (document.rewards !== undefined) {
    const rewards = validateRewardsStructure(document.rewards, "level.rewards")
    if (rewards.error) return rewards
  }
  return null
}

// 奖励结构校验并规范化为 Godot 侧 _validate_rewards 的完整形状（补默认值）。
// 物品 / 掉落 id 的存在性由 Godot 端对项目内容快照闭环校验，服务端只做结构。
export function validateRewardsStructure(rewards, where) {
  if (!isPlainObject(rewards)) return { error: "奖励必须是对象。", path: where }
  const unknown = rejectUnknownKeys(rewards, KNOWN_REWARD_BRANCH_KEYS, where)
  if (unknown) return unknown
  const normalized = {}
  for (const branch of KNOWN_REWARD_BRANCH_KEYS) {
    if (rewards[branch] === undefined) continue
    const raw = rewards[branch]
    if (!isPlainObject(raw)) return { error: `${branch} 必须是对象。`, path: `${where}.${branch}` }
    const branchUnknown = rejectUnknownKeys(raw, KNOWN_REWARD_ENTRY_KEYS, `${where}.${branch}`)
    if (branchUnknown) return branchUnknown

    let gold = 0
    if (raw.gold !== undefined) {
      if (!Number.isInteger(raw.gold) || raw.gold < 0) {
        return { error: "gold 必须是不小于 0 的整数。", path: `${where}.${branch}.gold` }
      }
      gold = raw.gold
    }

    let items = []
    if (raw.items !== undefined) {
      if (!Array.isArray(raw.items)) return { error: "items 必须是数组。", path: `${where}.${branch}.items` }
      items = []
      for (const [index, item] of raw.items.entries()) {
        const at = `${where}.${branch}.items[${index}]`
        if (!isPlainObject(item)) return { error: "条目必须是对象。", path: at }
        const itemUnknown = rejectUnknownKeys(item, KNOWN_ITEM_KEYS, at)
        if (itemUnknown) return itemUnknown
        if (typeof item.id !== "string" || !item.id.trim()) {
          return { error: "物品 id 不能为空。", path: `${at}.id` }
        }
        if (!Number.isInteger(item.count) || item.count < 1) {
          return { error: "count 必须是不小于 1 的整数。", path: `${at}.count` }
        }
        items.push({ id: item.id, count: item.count })
      }
    }

    let lootTable = []
    if (raw.loot_table !== undefined) {
      if (!Array.isArray(raw.loot_table)) return { error: "loot_table 必须是数组。", path: `${where}.${branch}.loot_table` }
      const seen = new Set()
      for (const [index, entry] of raw.loot_table.entries()) {
        const at = `${where}.${branch}.loot_table[${index}]`
        if (!isPlainObject(entry)) return { error: "条目必须是对象。", path: at }
        const entryUnknown = rejectUnknownKeys(entry, KNOWN_LOOT_KEYS, at)
        if (entryUnknown) return entryUnknown
        if (typeof entry.id !== "string" || !entry.id.trim()) {
          return { error: "掉落 id 不能为空。", path: `${at}.id` }
        }
        if (seen.has(entry.id)) return { error: `掉落 id "${entry.id}" 重复。`, path: `${at}.id` }
        seen.add(entry.id)
        if (!Number.isInteger(entry.count) || entry.count < 1) {
          return { error: "count 必须是不小于 1 的整数。", path: `${at}.count` }
        }
        if (typeof entry.weight !== "number" || !Number.isFinite(entry.weight) || entry.weight <= 0) {
          return { error: "weight 必须是正数。", path: `${at}.weight` }
        }
        lootTable.push({ id: entry.id, count: entry.count, weight: entry.weight })
      }
    }

    let lootRolls = lootTable.length > 0 ? 1 : 0
    if (raw.loot_rolls !== undefined) {
      if (!Number.isInteger(raw.loot_rolls) || raw.loot_rolls < 0) {
        return { error: "loot_rolls 必须是不小于 0 的整数。", path: `${where}.${branch}.loot_rolls` }
      }
      lootRolls = raw.loot_rolls
    }

    normalized[branch] = { gold, items, loot_table: lootTable, loot_rolls: lootRolls }
  }
  return { rewards: normalized }
}

// 合成战场文档：地图提供地形 / 布局 / 静态摆放，关卡覆盖战斗侧内容。
// 覆盖语义：units 的 side、victory、defeat、reinforcements「出现即整体替换」；
// dialogues / unlock 声明式保留；环境字段（bgm / weather / time_of_day）覆盖地图配置；
// 关卡元数据（mapId / mapRevision / rewards）不进战场文档。
export function compileLevel(mapDocument, levelDocument) {
  const compiled = { ...stripRetiredMapMetadata(mapDocument) }
  if (levelDocument.name !== undefined) compiled.name = levelDocument.name
  if (levelDocument.units !== undefined) {
    for (const side of KNOWN_UNITS_KEYS) {
      if (levelDocument.units[side] !== undefined) compiled[side] = levelDocument.units[side]
    }
  }
  for (const key of ["victory", "defeat", "reinforcements", "dialogues", "unlock", "backdrop", "bgm", "weather", "time_of_day"]) {
    if (levelDocument[key] !== undefined) compiled[key] = levelDocument[key]
  }
  return applyMapType(compiled, levelDocument)
}

// 保存期校验：结构 + 引用地图存活 + 修订锁定 + 合成结果通过 shared 战场校验。
// 返回 null（通过）或 { status, body }（直接作为响应）。
export function validateLevelForSave({ mapsRoot, assetsRoot, projectId, document }) {
  const structure = validateLevelDocument(document, id => assetsRoot &&
    readLibrary(assetsRoot, projectId).assets.some(asset => asset.kind === "stage" && asset.id === id))
  if (structure) return { status: 400, body: structure }

  const envelope = readMapEnvelope(mapPath(mapsRoot, projectId, document.mapId))
  if (!isPlainObject(envelope)) {
    return { status: 404, body: { error: MAP_NOT_FOUND, path: "level.mapId" } }
  }
  if (document.mapRevision !== undefined && document.mapRevision !== envelope.revision) {
    return {
      status: 409,
      body: { error: "关卡锁定的地图修订已过期，请更新 mapRevision 或改为跟随最新修订。", revision: envelope.revision },
    }
  }
  try {
    inspectBattlefield(compileLevel(envelope.document, document))
  } catch (error) {
    if (error instanceof BattlefieldError) return { status: 400, body: { error: error.message, path: error.path } }
    throw error
  }
  return null
}

function levelName(document, fallback = FALLBACK_NAME) {
  const name = isPlainObject(document) && typeof document.name === "string" ? document.name.trim() : ""
  return name || fallback
}

const PERMIT_ALL = { write: () => true, preview: () => true }

export function registerLevelRoutes(app, { mapsRoot, assetsRoot, projectExists, authorize = PERMIT_ALL, live }) {
  // 草稿保存后即时重建实时本地视图（失败仅告警，不影响保存响应）。
  const rebuildLive = (projectId) => live?.rebuild(projectId)
  const parseLevelBody = express.json({ limit: LEVEL_BODY_LIMIT })

  // UUID 校验必须先于任何文件路径拼接（挡路径穿越）；未知项目一律 404。
  function requireProject(request, response) {
    const { projectId } = request.params
    if (!isUUID(projectId) || !projectExists(projectId)) {
      response.status(404).json({ error: PROJECT_NOT_FOUND })
      return false
    }
    return true
  }

  function requireLevel(request, response) {
    const { projectId, levelId } = request.params
    if (!isUUID(levelId)) {
      response.status(404).json({ error: LEVEL_NOT_FOUND })
      return null
    }
    const path = levelPath(mapsRoot, projectId, levelId)
    const envelope = readLevelEnvelope(path)
    if (!isPlainObject(envelope)) {
      response.status(404).json({ error: LEVEL_NOT_FOUND })
      return null
    }
    return { path, envelope }
  }

  // 单进程同步写入，旧默认关卡也递增修订号，避免已打开的表单覆盖切换。
  function saveWithDefault(projectId, next) {
    const dir = levelsDirectory(mapsRoot, projectId)
    const changed = []
    try {
      if (next.document.isDefault) {
        mkdirSync(dir, { recursive: true })
        for (const name of readdirSync(dir)) {
          if (!name.endsWith(".json") || !isUUID(name.slice(0, -5)) || name === next.id + ".json") continue
          const path = join(dir, name)
          const prev = readLevelEnvelope(path)
          if (!prev?.document?.isDefault) continue
          const document = { ...prev.document }
          delete document.isDefault
          saveLevelEnvelope(path, { ...prev, document, revision: prev.revision + 1, updatedAt: next.updatedAt })
          changed.push({ path, prev })
        }
      }
      saveLevelEnvelope(levelPath(mapsRoot, projectId, next.id), next)
    } catch (error) {
      for (const { path, prev } of changed) saveLevelEnvelope(path, prev)
      throw error
    }
  }

  app.get("/api/v1/projects/:projectId/levels", (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.preview(request, response, request.params.projectId)) return
    const levels = listLevelEnvelopes(mapsRoot, request.params.projectId).map((envelope) => {
      const document = isPlainObject(envelope.document) ? envelope.document : {}
      return {
        id: envelope.id,
        name: levelName(document),
        mapId: document.mapId,
        mapRevision: document.mapRevision ?? null,
        published: document.published === true,
        revision: envelope.revision,
        updatedAt: envelope.updatedAt,
      }
    })
    response.json({ levels })
  })

  app.post("/api/v1/projects/:projectId/levels", parseLevelBody, (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const document = isPlainObject(request.body) ? request.body.document : undefined
    const failure = validateLevelForSave({ mapsRoot, assetsRoot, projectId: request.params.projectId, document })
    if (failure) return response.status(failure.status).json(failure.body)

    const projectId = request.params.projectId
    const levelId = randomUUID()
    const now = new Date().toISOString()
    saveWithDefault(projectId, {
      id: levelId,
      name: levelName(document),
      revision: 1,
      updatedAt: now,
      document,
    })
    rebuildLive(projectId)
    response.status(201).json({ id: levelId, revision: 1, updatedAt: now, document })
  })

  app.get("/api/v1/projects/:projectId/levels/:levelId", (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.preview(request, response, request.params.projectId)) return
    const found = requireLevel(request, response)
    if (!found) return
    const { envelope } = found
    response.json({ id: envelope.id, revision: envelope.revision, updatedAt: envelope.updatedAt, document: envelope.document })
  })

  app.put("/api/v1/projects/:projectId/levels/:levelId", parseLevelBody, (request, response) => {
    if (!requireProject(request, response)) return
    if (!authorize.write(request, response, request.params.projectId)) return
    const found = requireLevel(request, response)
    if (!found) return
    const { path, envelope } = found

    const body = isPlainObject(request.body) ? request.body : {}
    if (!Number.isInteger(body.revision) || body.revision < 1) {
      return response.status(400).json({ error: "revision 必须是不小于 1 的整数。", path: "revision" })
    }
    const failure = validateLevelForSave({ mapsRoot, assetsRoot, projectId: request.params.projectId, document: body.document })
    if (failure) return response.status(failure.status).json(failure.body)
    if (body.revision !== envelope.revision) {
      return response.status(409).json({ error: "关卡已被更新，请刷新后重试。", revision: envelope.revision })
    }

    const updatedAt = new Date().toISOString()
    const next = { ...envelope, name: levelName(body.document), revision: envelope.revision + 1, updatedAt, document: body.document }
    saveWithDefault(request.params.projectId, next)
    rebuildLive(request.params.projectId)
    response.json({ id: next.id, revision: next.revision, updatedAt, document: body.document })
  })
}
