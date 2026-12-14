// levelLogic.mjs — P4 关卡编排：表单/文档纯转换、客户端校验镜像与传输客户端。
// 服务端契约（server/levels.mjs + server/releases.mjs campaign-releases，与 Lead 约定勿改）：
//   GET  /api/v1/projects/:projectId/levels            → { levels: [{ id, name, mapId, mapRevision, revision, updatedAt }] }
//   POST /api/v1/projects/:projectId/levels            → 201 { id, revision, updatedAt, document }
//   GET  /api/v1/projects/:projectId/levels/:levelId   → 同上 / 404
//   PUT  /api/v1/projects/:projectId/levels/:levelId   → 200 同上 / 409 { error, revision } / 400 { error, path }
//   POST /api/v1/projects/:projectId/campaign-releases → { version, release, manifest, validation }
// 覆盖语义（服务端 compileLevel 同构镜像）：units 的 side、victory、defeat、
// reinforcements、dialogues、unlock「出现即整体替换」；rewards/mapId/mapRevision/name
// 是关卡元数据，不进合成战场文档。
// 本文件纯逻辑 + fetch 注入（Node 测试直接覆盖，不依赖浏览器）。

import { applyMapType, inspectBattlefield } from "../../../shared/battlefield.mjs"
import { validateDialogue } from "../../../shared/dialogue.mjs"

const LEVEL_NAME_MAX = 80
const SIDES = ["playerUnits", "enemyUnits"]
const JSON_FIELDS = [
  { key: "defeat", kind: "object", label: "失败条件" },
  { key: "reinforcements", kind: "array", label: "增援" },
  { key: "dialogues", kind: "array", label: "对话" },
  { key: "unlock", kind: "array", label: "解锁" },
]

export class CampaignApiError extends Error {
  constructor(message, status, details = {}) {
    super(message)
    this.name = "CampaignApiError"
    this.status = status
    this.revision = typeof details.revision === "number" ? details.revision : undefined
    this.path = typeof details.path === "string" ? details.path : undefined
  }
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// 服务端错误体 { error, revision?, path? } → CampaignApiError。
function errorFromPayload(status, body) {
  if (isPlainObject(body) && typeof body.error === "string") {
    return new CampaignApiError(body.error, status, { revision: body.revision, path: body.path })
  }
  return new CampaignApiError("请求失败。", status)
}

async function parseErrorPayload(response) {
  try {
    return await response.json()
  } catch {
    return null
  }
}

// fetch 统一入口：网络层异常归一化为 status 0 的 CampaignApiError。
async function fetchOrThrow(fetchImpl, path, init) {
  try {
    return await fetchImpl(path, init)
  } catch {
    throw new CampaignApiError("网络请求失败，请确认服务地址可访问。", 0)
  }
}

async function requestJson(fetchImpl, path, init) {
  const response = await fetchOrThrow(fetchImpl, path, init)
  if (!response.ok) {
    throw errorFromPayload(response.status, await parseErrorPayload(response))
  }
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    throw new CampaignApiError("服务返回了无法解析的内容。", response.status)
  }
}

// ---------------------------------------------------------------------------
// 表单形状与转换
// ---------------------------------------------------------------------------
// LevelForm = {
//   mapId: string,                    // 必填，指向项目内存活地图草稿
//   lockMapRevision: boolean,         // false = 跟随最新修订（mapRevision 省略）
//   mapRevision: number,
//   name: string,                     // 空串 = 省略（服务端回退「未命名关卡」/地图名）
//   sides: { playerUnits: SideForm, enemyUnits: SideForm },
//   victoryMode: "inherit" | "override",
//   victory: { type: "rout" | "seize" | "defend_turns", cell: { x, y }, turns: number },
//   json: { defeat: string, reinforcements: string, dialogues: string, unlock: string },
//   rewards: { first_clear: RewardBranchForm, repeat: RewardBranchForm },
// }
// SideForm = { mode: "inherit" | "override", units: [{ class, x, y }] }
// RewardBranchForm = { gold: string, items: [{ id, count }], loot: [{ id, count, weight }], lootRolls: string }
//
// 转换失败返回 { error, path }（与服务端校验错误同形，可直达表单定位）。

export function emptyLevelForm(mapId) {
  return {
    mapId: typeof mapId === "string" ? mapId : "",
    lockMapRevision: false,
    mapRevision: 1,
    name: "",
    testMap: false,
    published: false,
    mapType: "battle",
    isDefault: false,
    sides: {
      playerUnits: { mode: "inherit", units: [] },
      enemyUnits: { mode: "inherit", units: [] },
    },
    victoryMode: "inherit",
    victory: { type: "rout", cell: { x: 0, y: 0 }, turns: 5 },
    json: { defeat: "", reinforcements: "", dialogues: "", unlock: "" },
    rewards: {
      first_clear: emptyRewardBranch(),
      repeat: emptyRewardBranch(),
    },
    backdrop: "",
    bgm: "",
    weather: "",
    timeOfDay: "",
  }
}

function emptyRewardBranch() {
  return { gold: "", items: [], loot: [], lootRolls: "" }
}

function unitEntryFromRaw(raw) {
  return {
    class: typeof raw?.class === "string" ? raw.class : "",
    x: Number.isInteger(raw?.x) ? raw.x : 0,
    y: Number.isInteger(raw?.y) ? raw.y : 0,
  }
}

// 服务端关卡 document → 表单（编辑既有关卡）。未知/残缺字段保守回退。
export function levelDocumentToForm(document) {
  const form = emptyLevelForm(isPlainObject(document) && typeof document.mapId === "string" ? document.mapId : "")
  if (!isPlainObject(document)) return form
  if (Number.isInteger(document.mapRevision)) {
    form.lockMapRevision = true
    form.mapRevision = document.mapRevision
  }
  if (typeof document.name === "string") form.name = document.name
  if (document.mapType === "scene") {
    form.mapType = "scene"
    form.isDefault = document.isDefault === true
  }
  form.testMap = document.testMap === true && document.mapType !== "scene"
  if (document.published === true) form.published = true
  if (isPlainObject(document.units)) {
    for (const side of SIDES) {
      if (Array.isArray(document.units[side])) {
        form.sides[side] = { mode: "override", units: document.units[side].map(unitEntryFromRaw) }
      }
    }
  }
  if (isPlainObject(document.victory)) {
    form.victoryMode = "override"
    const type = document.victory.type
    if (type === "seize" && Array.isArray(document.victory.cell)) {
      form.victory.type = "seize"
      form.victory.cell = { x: Number(document.victory.cell[0]) || 0, y: Number(document.victory.cell[1]) || 0 }
    } else if (type === "defend_turns") {
      form.victory.type = "defend_turns"
      form.victory.turns = Number.isInteger(document.victory.turns) ? document.victory.turns : 5
    } else {
      form.victory.type = "rout"
    }
  }
  for (const field of JSON_FIELDS) {
    if (document[field.key] !== undefined) form.json[field.key] = JSON.stringify(document[field.key], null, 2)
  }
  if (isPlainObject(document.rewards)) {
    for (const branch of ["first_clear", "repeat"]) {
      if (isPlainObject(document.rewards[branch])) {
        form.rewards[branch] = rewardBranchFromRaw(document.rewards[branch])
      }
    }
  }
  if (typeof document.backdrop === "string" && document.backdrop) {
    form.backdrop = document.backdrop
  }
  if (typeof document.bgm === "string") form.bgm = document.bgm
  if (typeof document.weather === "string") form.weather = document.weather
  if (Number.isInteger(document.time_of_day)) form.timeOfDay = String(document.time_of_day)
  return form
}

function rewardBranchFromRaw(raw) {
  const branch = emptyRewardBranch()
  if (Number.isInteger(raw.gold)) branch.gold = String(raw.gold)
  if (Array.isArray(raw.items)) {
    branch.items = raw.items.map((item) => ({
      id: typeof item?.id === "string" ? item.id : "",
      count: Number.isInteger(item?.count) ? item.count : 1,
    }))
  }
  if (Array.isArray(raw.loot_table)) {
    branch.loot = raw.loot_table.map((entry) => ({
      id: typeof entry?.id === "string" ? entry.id : "",
      count: Number.isInteger(entry?.count) ? entry.count : 1,
      weight: typeof entry?.weight === "number" && Number.isFinite(entry.weight) ? entry.weight : 1,
    }))
  }
  if (Number.isInteger(raw.loot_rolls)) branch.lootRolls = String(raw.loot_rolls)
  return branch
}

// 解析 JSON 文本域：空串 = 未覆盖（undefined）；非法或类型不符 → { error, path }。
function parseJsonField(text, field) {
  const trimmed = typeof text === "string" ? text.trim() : ""
  if (!trimmed) return { value: undefined }
  let parsed
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return { error: `${field.label}不是有效的 JSON。`, path: `level.${field.key}` }
  }
  const kindOk = field.kind === "array" ? Array.isArray(parsed) : isPlainObject(parsed)
  if (!kindOk) {
    return { error: `${field.label}必须是${field.kind === "array" ? "数组" : "对象"}。`, path: `level.${field.key}` }
  }
  return { value: parsed }
}

// 奖励分支表单 → 服务端归一化形状 { gold, items, loot_table, loot_rolls }；
// 全空 = undefined（该分支省略）；校验失败 → { error, path }（镜像服务端规则）。
function rewardBranchToRaw(branch, where) {
  const goldText = branch.gold.trim()
  const items = branch.items.filter((item) => item.id.trim() !== "" || String(item.count) !== "1")
  const loot = branch.loot.filter((entry) => entry.id.trim() !== "")
  const rollsText = branch.lootRolls.trim()

  if (goldText === "" && items.length === 0 && loot.length === 0 && rollsText === "") return { value: undefined }

  let gold = 0
  if (goldText !== "") {
    const goldValue = Number(goldText)
    if (!Number.isInteger(goldValue) || goldValue < 0) {
      return { error: "gold 必须是不小于 0 的整数。", path: `${where}.gold` }
    }
    gold = goldValue
  }

  const normalizedItems = []
  for (const [index, item] of items.entries()) {
    const id = item.id.trim()
    if (!id) return { error: "物品 id 不能为空。", path: `${where}.items[${index}].id` }
    if (!Number.isInteger(item.count) || item.count < 1) {
      return { error: "count 必须是不小于 1 的整数。", path: `${where}.items[${index}].count` }
    }
    normalizedItems.push({ id, count: item.count })
  }

  const lootTable = []
  const seen = new Set()
  for (const [index, entry] of loot.entries()) {
    const id = entry.id.trim()
    if (!id) return { error: "掉落 id 不能为空。", path: `${where}.loot_table[${index}].id` }
    if (seen.has(id)) return { error: `掉落 id "${id}" 重复。`, path: `${where}.loot_table[${index}].id` }
    seen.add(id)
    if (!Number.isInteger(entry.count) || entry.count < 1) {
      return { error: "count 必须是不小于 1 的整数。", path: `${where}.loot_table[${index}].count` }
    }
    if (typeof entry.weight !== "number" || !Number.isFinite(entry.weight) || entry.weight <= 0) {
      return { error: "weight 必须是正数。", path: `${where}.loot_table[${index}].weight` }
    }
    lootTable.push({ id, count: entry.count, weight: entry.weight })
  }

  let lootRolls = lootTable.length > 0 ? 1 : 0
  if (rollsText !== "") {
    const rolls = Number(rollsText)
    if (!Number.isInteger(rolls) || rolls < 0) {
      return { error: "loot_rolls 必须是不小于 0 的整数。", path: `${where}.loot_rolls` }
    }
    lootRolls = rolls
  }

  return { value: { gold, items: normalizedItems, loot_table: lootTable, loot_rolls: lootRolls } }
}

// 表单 → 服务端关卡 document。返回 { ok: true, document } 或 { ok: false, error, path? }。
// 覆盖语义：inherit 的 side / 继承的 victory / 空 JSON 域 / 空奖励分支一律省略键。
function toDocumentInternal(form) {
  if (!isPlainObject(form)) return { error: "表单数据无效。", path: "level" }
  const mapId = typeof form.mapId === "string" ? form.mapId.trim() : ""
  if (!mapId) return { error: "请选择关卡使用的地图。", path: "level.mapId" }

  const document = { mapId }
  if (form.lockMapRevision) {
    if (!Number.isInteger(form.mapRevision) || form.mapRevision < 1) {
      return { error: "mapRevision 必须是不小于 1 的整数。", path: "level.mapRevision" }
    }
    document.mapRevision = form.mapRevision
  }
  const name = typeof form.name === "string" ? form.name.trim() : ""
  if (name) {
    if (name.length > LEVEL_NAME_MAX) {
      return { error: `关卡名不能超过 ${LEVEL_NAME_MAX} 个字符。`, path: "level.name" }
    }
    document.name = name
  }

  if (form.sides.playerUnits.mode === "override" || form.sides.enemyUnits.mode === "override") {
    const units = {}
    for (const side of SIDES) {
      if (form.sides[side].mode !== "override") continue
      const entries = []
      for (const [index, unit] of form.sides[side].units.entries()) {
        const unitClass = typeof unit.class === "string" ? unit.class.trim() : ""
        if (!unitClass) return { error: "职业不能为空。", path: `level.units.${side}[${index}].class` }
        if (!Number.isInteger(unit.x) || !Number.isInteger(unit.y)) {
          return { error: "坐标必须是整数。", path: `level.units.${side}[${index}]` }
        }
        entries.push({ class: unitClass, x: unit.x, y: unit.y })
      }
      units[side] = entries
    }
    document.units = units
  }

  if (form.victoryMode === "override") {
    if (form.victory.type === "seize") {
      const { x, y } = form.victory.cell
      if (!Number.isInteger(x) || !Number.isInteger(y)) {
        return { error: "目标格坐标必须是整数。", path: "level.victory.cell" }
      }
      document.victory = { type: "seize", cell: [x, y] }
    } else if (form.victory.type === "defend_turns") {
      if (!Number.isInteger(form.victory.turns) || form.victory.turns < 1) {
        return { error: "坚守回合数必须是不小于 1 的整数。", path: "level.victory.turns" }
      }
      document.victory = { type: "defend_turns", turns: form.victory.turns }
    } else {
      document.victory = { type: "rout" }
    }
  }

  for (const field of JSON_FIELDS) {
    const parsed = parseJsonField(form.json[field.key], field)
    if (parsed.error) return parsed
    if (field.key === "dialogues") {
      const issue = validateDialogue(parsed.value, "level.dialogues")
      if (issue) return issue
    }
    if (parsed.value !== undefined) document[field.key] = parsed.value
  }

  const rewards = {}
  for (const branch of ["first_clear", "repeat"]) {
    const raw = rewardBranchToRaw(form.rewards[branch], `level.rewards.${branch}`)
    if (raw.error) return raw
    if (raw.value !== undefined) rewards[branch] = raw.value
  }
  if (Object.keys(rewards).length > 0) document.rewards = rewards

  // 演出背景：由项目场景选择器写入，服务端核对引用；非空才写入，空串 = 不配置走默认。
  const backdrop = typeof form.backdrop === "string" ? form.backdrop.trim() : ""
  if (backdrop) {
    if (!/^[a-z][a-z0-9_.-]{0,63}$/.test(backdrop)) {
      return { error: "场景 ID 无效。", path: "level.backdrop" }
    }
    document.backdrop = backdrop
  }

  // 战场环境覆盖：空值表示继承地图配置；BGM 保存为音轨 ID，小时为 0..23。
  const bgm = typeof form.bgm === "string" ? form.bgm.trim() : ""
  if (bgm) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(bgm)) {
      return { error: "BGM 必须是音轨 ID（字母、数字、下划线或短横线）。", path: "level.bgm" }
    }
    document.bgm = bgm
  }
  const weather = typeof form.weather === "string" ? form.weather : ""
  if (weather) {
    if (!["clear", "rain", "snow"].includes(weather)) {
      return { error: "天气必须是 clear、rain 或 snow。", path: "level.weather" }
    }
    document.weather = weather
  }
  const timeText = typeof form.timeOfDay === "string" ? form.timeOfDay.trim() : ""
  if (timeText) {
    const hour = Number(timeText)
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      return { error: "时间必须是 0 到 23 的整数小时。", path: "level.time_of_day" }
    }
    document.time_of_day = hour
  }

  // 发布标记：studio 侧「一个地图就是一个关卡」的发布开关；true 才写入，false 省略。
  if (form.mapType === "scene") {
    document.mapType = "scene"
    if (form.isDefault) document.isDefault = true
  }
  if (form.mapType === "battle" && form.testMap === true) document.testMap = true
  if (form.published === true) document.published = true

  return { document }
}

export function levelFormToDocument(form) {
  const result = toDocumentInternal(form)
  if (result.error) {
    return { ok: false, error: result.error, ...(result.path ? { path: result.path } : {}) }
  }
  return { ok: true, document: result.document }
}

// ---------------------------------------------------------------------------
// 合成预览（服务端 compileLevel 的同构镜像）与深校验
// ---------------------------------------------------------------------------

// 关卡覆盖地图：出现即整体替换。纯函数，用于本地预览与保存前深校验。
export function compileLevelPreview(mapDocument, levelDocument) {
  const compiled = { ...mapDocument }
  if (levelDocument.name !== undefined) compiled.name = levelDocument.name
  if (levelDocument.units !== undefined) {
    for (const side of SIDES) {
      if (levelDocument.units[side] !== undefined) compiled[side] = levelDocument.units[side]
    }
  }
  for (const key of ["victory", "defeat", "reinforcements", "dialogues", "unlock", "backdrop", "bgm", "weather", "time_of_day"]) {
    if (levelDocument[key] !== undefined) compiled[key] = levelDocument[key]
  }
  return applyMapType(compiled, levelDocument)
}

// 保存前本地预演：合成结果交给共享战场校验（与服务端 validateLevelForSave
// 的 inspectBattlefield 同一实现）。返回 null（通过）或 { error, path }。
export function previewLevelError(mapDocument, levelDocument) {
  try {
    inspectBattlefield(compileLevelPreview(mapDocument, levelDocument))
  } catch (error) {
    if (error && typeof error.message === "string") {
      return { error: error.message, path: typeof error.path === "string" ? error.path : undefined }
    }
    return { error: "合成战场未通过校验。", path: undefined }
  }
  return null
}

// 合成后的单位计数（预览区显示「地图 N + 覆盖 M」效果）。
export function unitCountPreview(mapDocument, levelDocument) {
  const compiled = compileLevelPreview(mapDocument ?? {}, levelDocument)
  const counts = {}
  for (const side of SIDES) {
    counts[side] = Array.isArray(compiled[side]) ? compiled[side].length : 0
  }
  return counts
}

// ---------------------------------------------------------------------------
// 传输客户端（fetch 注入，Node 可测）
// ---------------------------------------------------------------------------

function levelsPath(baseUrl, projectId) {
  return `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/levels`
}

function levelPathUrl(baseUrl, projectId, levelId) {
  return `${levelsPath(baseUrl, projectId)}/${encodeURIComponent(levelId)}`
}

function mapsPath(baseUrl, projectId) {
  return `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/maps`
}

function campaignReleasesPath(baseUrl, projectId) {
  return `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/campaign-releases`
}

function requireEnvelope(payload, status) {
  if (!isPlainObject(payload) || typeof payload.id !== "string") {
    throw new CampaignApiError("服务返回的关卡数据无效。", status)
  }
  return payload
}

export function createCampaignsClient({ baseUrl = "", fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("createCampaignsClient 需要 fetchImpl（默认 globalThis.fetch）。")
  }

  return {
    async listLevels(projectId) {
      const payload = await requestJson(fetchImpl, levelsPath(baseUrl, projectId))
      if (!isPlainObject(payload) || !Array.isArray(payload.levels)) {
        throw new CampaignApiError("服务返回的关卡列表无效。", 200)
      }
      return payload
    },

    async createLevel(projectId, document) {
      return requireEnvelope(
        await requestJson(fetchImpl, levelsPath(baseUrl, projectId), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ document }),
        }),
        201,
      )
    },

    async getLevel(projectId, levelId) {
      return requireEnvelope(await requestJson(fetchImpl, levelPathUrl(baseUrl, projectId, levelId)), 200)
    },

    async saveLevel(projectId, levelId, revision, document) {
      return requireEnvelope(
        await requestJson(fetchImpl, levelPathUrl(baseUrl, projectId, levelId), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision, document }),
        }),
        200,
      )
    },

    async listMaps(projectId) {
      const payload = await requestJson(fetchImpl, mapsPath(baseUrl, projectId))
      if (!isPlainObject(payload) || !Array.isArray(payload.maps)) {
        throw new CampaignApiError("服务返回的地图列表无效。", 200)
      }
      return payload
    },

    async getMapDocument(projectId, mapId) {
      return requireEnvelope(
        await requestJson(fetchImpl, `${mapsPath(baseUrl, projectId)}/${encodeURIComponent(mapId)}`),
        200,
      )
    },

    async publishCampaign(projectId, levelIds, content) {
      if (!Array.isArray(levelIds) || levelIds.length === 0) {
        throw new CampaignApiError("发布至少需要一个关卡。", 0)
      }
      const payload = await requestJson(fetchImpl, campaignReleasesPath(baseUrl, projectId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ levelIds, content }),
      })
      if (!isPlainObject(payload) || typeof payload.version !== "string") {
        throw new CampaignApiError("服务返回的发布结果无效。", 200)
      }
      return payload
    },
  }
}
