// presetStore.mjs — 区域预设持久化：纯函数校验/序列化 + localStorage 薄封装。
// 预设独立于地图文档（不进 JSON、不进服务端），按地图 id 隔离存储；
// 应用预设 = 把 snapshot 装载进粘贴链路（applyRegionPaste，整笔撤销）。
const KEY_PREFIX = "game-archive.presets.v1"
const PRESET_LIMIT = 50
const SIDES = new Set(["playerUnits", "enemyUnits", "npcUnits"])

export function presetStorageKey(mapId) {
  return `${KEY_PREFIX}:${mapId}`
}

function isValidSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return false
  if (!Number.isInteger(snapshot.width) || snapshot.width <= 0) return false
  if (!Number.isInteger(snapshot.height) || snapshot.height <= 0) return false
  if (!Array.isArray(snapshot.terrain) || snapshot.terrain.length !== snapshot.height) return false
  for (const row of snapshot.terrain) {
    if (!Array.isArray(row) || row.length !== snapshot.width) return false
    for (const cell of row) {
      if (typeof cell !== "string" && typeof cell !== "number") return false
    }
  }
  if (snapshot.z !== undefined) {
    if (!Array.isArray(snapshot.z) || snapshot.z.length !== snapshot.height) return false
    for (const row of snapshot.z) {
      if (!Array.isArray(row) || row.length !== snapshot.width) return false
      for (const level of row) {
        if (!Number.isInteger(level) || level < 0 || level > 16) return false
      }
    }
  }
  if (snapshot.emptyCells !== undefined) {
    if (!Array.isArray(snapshot.emptyCells)) return false
    for (const key of snapshot.emptyCells) {
      if (typeof key !== "string" || !/^\d+,\d+$/.test(key)) return false
      const [dx, dy] = key.split(",").map(Number)
      if (dx >= snapshot.width || dy >= snapshot.height) return false
    }
  }
  if (snapshot.tileOverrides !== undefined) {
    if (!snapshot.tileOverrides || typeof snapshot.tileOverrides !== "object" || Array.isArray(snapshot.tileOverrides)) {
      return false
    }
    for (const [key, assetId] of Object.entries(snapshot.tileOverrides)) {
      if (!/^\d+,\d+$/.test(key)) return false
      const [dx, dy] = key.split(",").map(Number)
      if (dx >= snapshot.width || dy >= snapshot.height) return false
      if (typeof assetId !== "string" || assetId === "") return false
    }
  }
  if (snapshot.props !== undefined) {
    if (!Array.isArray(snapshot.props)) return false
    for (const prop of snapshot.props) {
      if (!prop || typeof prop !== "object") return false
      if (!Number.isInteger(prop.dx) || !Number.isInteger(prop.dy)) return false
      if (prop.dx < 0 || prop.dy < 0 || prop.dx >= snapshot.width || prop.dy >= snapshot.height) return false
      if (typeof prop.assetId !== "string" || prop.assetId === "") return false
    }
  }
  if (!Array.isArray(snapshot.units)) return false
  for (const unit of snapshot.units) {
    if (!unit || typeof unit !== "object") return false
    if (!SIDES.has(unit.side)) return false
    if (typeof unit.classId !== "string" || unit.classId === "") return false
    if (!Number.isInteger(unit.dx) || !Number.isInteger(unit.dy)) return false
    if (unit.level !== undefined && (!Number.isInteger(unit.level) || unit.level < 1 || unit.level > 9)) {
      return false
    }
    if (unit.name !== undefined && typeof unit.name !== "string") return false
    if (unit.characterId !== undefined && (typeof unit.characterId !== "string" || unit.characterId === "")) {
      return false
    }
    if (unit.isBoss !== undefined && typeof unit.isBoss !== "boolean") return false
  }
  return true
}

/** 校验单条预设；损坏返回 { ok:false, error }（中文，可直接展示）。 */
export function validatePreset(value) {
  if (!value || typeof value !== "object") return { ok: false, error: "预设必须是对象" }
  if (typeof value.id !== "string" || value.id === "") return { ok: false, error: "预设 id 不能为空" }
  if (typeof value.name !== "string" || value.name === "") return { ok: false, error: "预设名称不能为空" }
  if (typeof value.createdAt !== "string" || value.createdAt === "") {
    return { ok: false, error: "预设创建时间不能为空" }
  }
  if (!isValidSnapshot(value.snapshot)) return { ok: false, error: "预设快照数据损坏" }
  return { ok: true, preset: value }
}

export function serializePresetList(list) {
  return JSON.stringify({ version: 1, presets: list })
}

/** 反序列化并逐条校验；任何损坏整体拒绝（调用方降级为空列表，不部分加载）。 */
export function deserializePresetList(raw) {
  if (typeof raw !== "string" || raw === "") return { ok: false, error: "存储内容为空" }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, error: "存储内容不是合法 JSON" }
  }
  if (!parsed || typeof parsed !== "object" || parsed.version !== 1 || !Array.isArray(parsed.presets)) {
    return { ok: false, error: "存储格式版本不匹配" }
  }
  const validated = []
  for (const item of parsed.presets) {
    const result = validatePreset(item)
    if (!result.ok) return { ok: false, error: `预设损坏: ${result.error}` }
    validated.push(item)
  }
  return { ok: true, list: validated }
}

/** upsert：同 id 替换原位，新 id 前插；超过上限丢弃最旧（尾部）。 */
export function upsertPreset(list, preset) {
  const check = validatePreset(preset)
  if (!check.ok) throw new Error(check.error)
  const index = list.findIndex((item) => item.id === preset.id)
  if (index >= 0) {
    const next = list.slice()
    next[index] = preset
    return next
  }
  const next = [preset, ...list]
  return next.length > PRESET_LIMIT ? next.slice(0, PRESET_LIMIT) : next
}

export function removePreset(list, id) {
  return list.filter((item) => item.id !== id)
}

/** 读取（storageLike 可为 null：SSR/隐私模式降级为空列表）。 */
export function loadPresets(storageLike, mapId) {
  if (!storageLike || typeof storageLike.getItem !== "function") return []
  let raw = null
  try {
    raw = storageLike.getItem(presetStorageKey(mapId))
  } catch {
    return []
  }
  if (raw === null) return []
  const result = deserializePresetList(raw)
  return result.ok ? result.list : []
}

/** 写入（失败静默——预设是易失增强，不阻塞编辑流程）。 */
export function savePresets(storageLike, mapId, list) {
  if (!storageLike || typeof storageLike.setItem !== "function") return false
  try {
    storageLike.setItem(presetStorageKey(mapId), serializePresetList(list))
    return true
  } catch {
    return false
  }
}
