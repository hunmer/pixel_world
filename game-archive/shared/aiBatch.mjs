import {
  BattlefieldError,
  DEFAULT_LEGEND,
  BLOCK_LAYOUT_MIN_Z,
  BLOCK_LAYOUT_MAX_Z,
  TERRAIN_CN,
  attachUnitAsset,
  ensureBlockLayout,
  inspectBattlefield,
  moveUnit,
  placeBuilding,
  placeProp,
  placeUnit,
  removeBuilding,
  removeProp,
  setBlockHeight,
  setTerrain,
  setTileOverride,
  setVictory,
} from "./battlefield.mjs"

// aiBatch.mjs — P5 结构化批次编辑引擎（网页 UI 与 CLI 共享同一入口）。
// 设计要点（对照计划 §7）：
//   · 批次 = 人工作业命令的有序列表（复用 battlefield.mjs 的命令语义，零新文档操作）。
//   · 约束：选区（命令目标格必须落在 selection 矩形内）与素材（assetId 必须在可用集合内）。
//   · 错误位置：失败命令的 index + 命令内部 path（commands[i].path 形式，可直接定位）。
//   · 差异：applyAiBatch 返回逐命令 summary；describeDocumentChanges 输出前后文档的语义差异。
//   · 试算后应用：validateAiBatch = 深拷贝上 dry-run + inspectBattlefield 深校验；
//     applyAiBatch 才产出新文档（不可变归约，天然原子，失败时原文档不动）。
//   · 过期修订拒绝：baseRevision ≠ 当前 revision 时整批拒绝（stale），提示在新修订上重算。
//   · 模型输出适配器：AiBatchSource 接口可注入，单测走本地确定性模板实现。

const BATCH_MAX_COMMANDS = 5000
const DIFF_MAX_ENTRIES = 50

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function inRect(x, y, rect) {
  if (!isPlainObject(rect)) return false
  return x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function batchError(index, path, message) {
  return { ok: false, index, path, message }
}

/** 命令表：op → { run(document, args, options), targets(args), assetIds(args), summary(...) }。 */
const COMMANDS = {
  setTerrain: {
    run: (document, a, options) => setTerrain(document, a.x, a.y, a.terrainId, options),
    targets: (a) => [{ x: a.x, y: a.y }],
    assetIds: () => [],
    summary: (a, before) => `地形 (${a.x},${a.y}) ${describeTerrainAt(before, a.x, a.y)} → ${terrainLabel(a.terrainId)}`,
  },
  setBlockHeight: {
    run: (document, a) => setBlockHeight(document, a.x, a.y, a.z),
    targets: (a) => [{ x: a.x, y: a.y }],
    assetIds: () => [],
    summary: (a) => `高度 (${a.x},${a.y}) → ${a.z}`,
  },
  ensureBlockLayout: {
    run: (document) => ensureBlockLayout(document),
    targets: () => [],
    assetIds: () => [],
    summary: () => "高度升级为显式 block_layout",
  },
  setTileOverride: {
    run: (document, a) => setTileOverride(document, a.x, a.y, a.assetId),
    targets: (a) => [{ x: a.x, y: a.y }],
    assetIds: (a) => (typeof a.assetId === "string" && a.assetId ? [a.assetId] : []),
    summary: (a) => `地皮覆盖 (${a.x},${a.y}) → ${a.assetId || "清除"}`,
  },
  placeProp: {
    run: (document, a) => placeProp(document, a.assetId, a.x, a.y),
    targets: (a) => [{ x: a.x, y: a.y }],
    assetIds: (a) => [a.assetId],
    summary: (a) => `植物 ${a.assetId} @ (${a.x},${a.y})`,
  },
  removeProp: {
    run: (document, a) => removeProp(document, a.index),
    targets: () => [],
    assetIds: () => [],
    summary: (a) => `移除植物 #${a.index}`,
  },
  placeBuilding: {
    run: (document, a, options) =>
      placeBuilding(document, a, { footprints: options.footprints }),
    targets: (a) => [{ x: a.x, y: a.y }],
    assetIds: (a) => [a.assetId],
    summary: (a) => `建筑 ${a.instanceId ? `${a.instanceId}（${a.assetId}）` : a.assetId} @ (${a.x},${a.y}) 朝向 ${a.rotation ?? 0}`,
  },
  removeBuilding: {
    run: (document, a) => removeBuilding(document, a.instanceId),
    targets: () => [],
    assetIds: () => [],
    summary: (a) => `移除建筑 ${a.instanceId}`,
  },
  attachUnitAsset: {
    run: (document, a) => attachUnitAsset(document, a.side, a.index, a.assetId ?? null),
    targets: () => [],
    assetIds: (a) => (typeof a.assetId === "string" && a.assetId ? [a.assetId] : []),
    summary: (a) => `单位贴图 ${a.side}[${a.index}] → ${a.assetId || "清除"}`,
  },
  placeUnit: {
    run: (document, a) => placeUnit(document, a.side, a.classId, a.x, a.y),
    targets: (a) => [{ x: a.x, y: a.y }],
    assetIds: () => [],
    summary: (a) => `单位 ${a.classId} → ${sideLabel(a.side)} @ (${a.x},${a.y})`,
  },
  moveUnit: {
    run: (document, a) => moveUnit(document, a.side, a.index, a.x, a.y),
    targets: (a) => [{ x: a.x, y: a.y }],
    assetIds: () => [],
    summary: (a, before) => {
      const unit = Array.isArray(before[a.side]) ? before[a.side][a.index] : null
      const from = unit ? `(${unit.x},${unit.y})` : "?"
      return `移动 ${sideLabel(a.side)}[${a.index}] ${from} → (${a.x},${a.y})`
    },
  },
  setVictory: {
    run: (document, a) => setVictory(document, a.victory),
    targets: () => [],
    assetIds: () => [],
    summary: (a) => `胜利条件 → ${a.victory?.type ?? "?"}`,
  },
}

export const BATCH_OPS = Object.freeze(Object.keys(COMMANDS))

function sideLabel(side) {
  return side === "playerUnits" ? "我方" : side === "enemyUnits" ? "敌方" : String(side)
}

function terrainLabel(terrainId) {
  const cn = TERRAIN_CN[terrainId]
  return cn ? `${terrainId}（${cn}）` : String(terrainId)
}

function describeTerrainAt(document, x, y) {
  try {
    const { grid } = inspectBattlefield(document)
    const id = grid[y]?.[x]
    return id ? terrainLabel(id) : "?"
  } catch {
    return "?"
  }
}

function checkStale(options) {
  const { baseRevision, revision } = options
  if (baseRevision === undefined || revision === undefined) return null
  if (baseRevision !== revision) {
    return {
      stale: true,
      baseRevision,
      revision,
      message: `批次基于修订 ${baseRevision}，但草稿已是修订 ${revision}：请在最新草稿上重算批次。`,
    }
  }
  return null
}

/**
 * 归约执行一批命令。不可变归约：任一命令失败即整批失败（原文档不受影响）。
 * options: { selection?, assetIds?, footprints?, baseRevision?, revision? }
 * 返回 {ok:true, document, changes, counts} | {ok:false, index, path, message}
 *        | {ok:false, stale:true, baseRevision, revision, message}
 */
export function applyAiBatch(document, commands, options = {}) {
  if (!isPlainObject(document)) return batchError(-1, "document", "document 必须是对象")
  if (!Array.isArray(commands)) return batchError(-1, "commands", "commands 必须是数组")
  if (commands.length > BATCH_MAX_COMMANDS) {
    return batchError(-1, "commands", `单批命令数 ${commands.length} 超过上限 ${BATCH_MAX_COMMANDS}`)
  }
  const stale = checkStale(options)
  if (stale) return { ok: false, ...stale }

  const selection = isPlainObject(options.selection) ? options.selection : null
  const assetSet = new Set(Array.isArray(options.assetIds) ? options.assetIds : [])
  const assetLimited = assetSet.size > 0

  let next = document
  const changes = []
  for (let i = 0; i < commands.length; i++) {
    const command = commands[i]
    if (!isPlainObject(command)) return batchError(i, `commands[${i}]`, "命令必须是对象")
    const spec = COMMANDS[command.op]
    if (!spec) return batchError(i, `commands[${i}].op`, `未知命令 "${String(command.op)}"（可用：${BATCH_OPS.join("、")}）`)

    for (const cell of spec.targets(command)) {
      if (
        typeof cell?.x !== "number" || typeof cell?.y !== "number" ||
        !Number.isInteger(cell.x) || !Number.isInteger(cell.y)
      ) {
        return batchError(i, `commands[${i}]`, "命令目标坐标必须是整数")
      }
      if (selection && !inRect(cell.x, cell.y, selection)) {
        return batchError(
          i,
          `commands[${i}]`,
          `命令目标 (${cell.x},${cell.y}) 超出选区 (${selection.x},${selection.y}) ${selection.width}×${selection.height}`,
        )
      }
    }
    for (const assetId of spec.assetIds(command)) {
      if (assetLimited && !assetSet.has(assetId)) {
        return batchError(i, `commands[${i}]`, `素材 "${assetId}" 不在可用素材集合内`)
      }
    }

    try {
      const applied = spec.run(next, command, options)
      changes.push({ op: command.op, index: i, summary: spec.summary(command, next) })
      next = applied
    } catch (error) {
      if (error instanceof BattlefieldError) {
        return batchError(i, `commands[${i}].${error.path}`, error.message)
      }
      throw error
    }
  }
  const counts = {}
  for (const change of changes) counts[change.op] = (counts[change.op] ?? 0) + 1
  return { ok: true, document: next, changes, counts }
}

/**
 * 试算（dry-run）：在副本上执行整批 + inspectBattlefield 深校验。
 * 返回 {ok:true, document, changes, counts, warnings}
 *      | {ok:false, index, path, message}（命令失败）
 *      | {ok:false, stale:true, ...}
 *      | {ok:false, validation:{path, message}, changes, counts}（命令全过但深校验失败）
 */
export function validateAiBatch(document, commands, options = {}) {
  const applied = applyAiBatch(document, commands, options)
  if (!applied.ok) return applied
  try {
    const { warnings } = inspectBattlefield(applied.document)
    return { ...applied, warnings: warnings ?? [] }
  } catch (error) {
    if (error instanceof BattlefieldError) {
      return {
        ok: false,
        validation: { path: error.path, message: error.message },
        changes: applied.changes,
        counts: applied.counts,
      }
    }
    throw error
  }
}

// ---------------------------------------------------------------------------
// 文档差异（语义级，供 UI 与 CLI 展示）

function pushCapped(list, entry) {
  if (list.length < DIFF_MAX_ENTRIES) list.push(entry)
}

function glyphLabel(glyph, legendReverse) {
  const name = legendReverse[glyph]
  if (name === undefined) return glyph
  const cn = TERRAIN_CN[name]
  return cn ? `${name}（${cn}）` : name
}

function legendReverseOf(document) {
  const reverse = {}
  const legend = isPlainObject(document.legend) ? document.legend : DEFAULT_LEGEND
  for (const [glyph, name] of Object.entries(legend)) reverse[glyph] = name
  return reverse
}

function terrainMatrixOf(document) {
  // rows（字符画）| map-array（全名矩阵）| map-string（空格分隔）：统一成名字矩阵。
  if (Array.isArray(document.rows)) {
    const reverse = legendReverseOf(document)
    return document.rows.map((row) => Array.from(row, (glyph) => reverse[glyph] ?? glyph))
  }
  if (Array.isArray(document.map)) {
    return document.map.map((row) => (Array.isArray(row) ? row.slice() : []))
  }
  if (Array.isArray(document.map_string)) {
    return document.map_string.map((row) => (typeof row === "string" ? row.split(" ") : []))
  }
  return null
}

function unitLabelOf(entry) {
  if (!isPlainObject(entry)) return "?"
  return `${entry.class ?? "?"}@(${entry.x ?? "?"},${entry.y ?? "?"})`
}

/** 前后文档语义差异：地形格 / 单位 / 建筑 / 植物 / 地皮覆盖 / 高度。 */
export function describeDocumentChanges(before, after) {
  const result = { terrain: [], units: [], buildings: [], props: [], tileOverrides: [], heights: [], truncated: false }
  const beforeTerrain = terrainMatrixOf(before)
  const afterTerrain = terrainMatrixOf(after)
  if (beforeTerrain && afterTerrain) {
    const height = Math.max(beforeTerrain.length, afterTerrain.length)
    for (let y = 0; y < height; y++) {
      const rowBefore = beforeTerrain[y] ?? []
      const rowAfter = afterTerrain[y] ?? []
      const width = Math.max(rowBefore.length, rowAfter.length)
      for (let x = 0; x < width; x++) {
        if (rowBefore[x] !== rowAfter[x]) {
          pushCapped(result.terrain, { x, y, from: rowBefore[x] ?? null, to: rowAfter[x] ?? null })
        }
      }
    }
  }
  for (const side of ["playerUnits", "enemyUnits"]) {
    const listBefore = Array.isArray(before[side]) ? before[side] : []
    const listAfter = Array.isArray(after[side]) ? after[side] : []
    const count = Math.max(listBefore.length, listAfter.length)
    for (let i = 0; i < count; i++) {
      const a = listBefore[i]
      const b = listAfter[i]
      if (a === b) continue
      if (a === undefined) pushCapped(result.units, { side, index: i, kind: "added", unit: unitLabelOf(b) })
      else if (b === undefined) pushCapped(result.units, { side, index: i, kind: "removed", unit: unitLabelOf(a) })
      else pushCapped(result.units, { side, index: i, kind: "changed", from: unitLabelOf(a), to: unitLabelOf(b) })
    }
  }
  const buildingKey = (entry) => (isPlainObject(entry) ? String(entry.instance_id ?? "") : "")
  const buildingsBefore = new Map((Array.isArray(before.buildings) ? before.buildings : []).map((b, i) => [buildingKey(b) || `#${i}`, b]))
  const buildingsAfter = new Map((Array.isArray(after.buildings) ? after.buildings : []).map((b, i) => [buildingKey(b) || `#${i}`, b]))
  for (const [key, entry] of buildingsBefore) {
    if (!buildingsAfter.has(key)) pushCapped(result.buildings, { key, kind: "removed", detail: `${entry.asset_id} @ (${entry.x},${entry.y})` })
  }
  for (const [key, entry] of buildingsAfter) {
    if (!buildingsBefore.has(key)) pushCapped(result.buildings, { key, kind: "added", detail: `${entry.asset_id} @ (${entry.x},${entry.y})` })
  }
  const propsBefore = Array.isArray(before.props) ? before.props : []
  const propsAfter = Array.isArray(after.props) ? after.props : []
  const propCount = Math.max(propsBefore.length, propsAfter.length)
  for (let i = 0; i < propCount; i++) {
    if (propsBefore[i] === propsAfter[i]) continue
    if (propsBefore[i] === undefined) pushCapped(result.props, { index: i, kind: "added", detail: `${propsAfter[i]?.asset_id} @ (${propsAfter[i]?.x},${propsAfter[i]?.y})` })
    else if (propsAfter[i] === undefined) pushCapped(result.props, { index: i, kind: "removed", detail: `${propsBefore[i]?.asset_id} @ (${propsBefore[i]?.x},${propsBefore[i]?.y})` })
    else pushCapped(result.props, { index: i, kind: "changed", from: `${propsBefore[i]?.asset_id} @ (${propsBefore[i]?.x},${propsBefore[i]?.y})`, to: `${propsAfter[i]?.asset_id} @ (${propsAfter[i]?.x},${propsAfter[i]?.y})` })
  }
  const overridesBefore = isPlainObject(before.tile_overrides) ? before.tile_overrides : {}
  const overridesAfter = isPlainObject(after.tile_overrides) ? after.tile_overrides : {}
  for (const key of new Set([...Object.keys(overridesBefore), ...Object.keys(overridesAfter)])) {
    if (overridesBefore[key] === overridesAfter[key]) continue
    pushCapped(result.tileOverrides, {
      cell: key,
      from: overridesBefore[key]?.asset_id ?? null,
      to: overridesAfter[key]?.asset_id ?? null,
    })
  }
  // block_layout 形状：{ version, default_z, cells: [{x,y,z}] }（同 Godot block_layout.gd）。
  const zMapOf = (document) => {
    const layout = document.block_layout
    if (!isPlainObject(layout) || !Array.isArray(layout.cells)) return null
    const map = {}
    for (const cell of layout.cells) {
      if (isPlainObject(cell)) map[`${cell.x},${cell.y}`] = cell.z
    }
    return map
  }
  const zBefore = zMapOf(before)
  const zAfter = zMapOf(after)
  if (zBefore !== zAfter) {
    if (zBefore === null) pushCapped(result.heights, { kind: "explicit" })
    else if (zAfter === null) pushCapped(result.heights, { kind: "implicit" })
    else {
      for (const [key, value] of Object.entries(zAfter)) {
        if (zBefore[key] !== value) pushCapped(result.heights, { cell: key, from: zBefore[key] ?? null, to: value })
      }
    }
  }
  const total =
    result.terrain.length + result.units.length + result.buildings.length +
    result.props.length + result.tileOverrides.length + result.heights.length
  result.truncated = total >= DIFF_MAX_ENTRIES
  return result
}

// ---------------------------------------------------------------------------
// 可注入适配器：模型输出 → 结构化批次。单测走本地确定性模板，不触网。

function templateSelection(selection) {
  if (!isPlainObject(selection)) return null
  const { x, y, width, height } = selection
  if (![x, y, width, height].every((n) => Number.isInteger(n) && n >= 0) || width < 1 || height < 1) return null
  return { x, y, width, height }
}

/**
 * 本地确定性模板源（AiBatchSource 的参考实现）：
 *   terrain-fill   选区内全部改为 params.terrainId（已是目标地形的格子跳过）
 *   scatter-props  选区内 (x+y) 为偶数的格子摆放 params.assetId 植物
 *   step-heights   选区内逐行阶梯高度：z = clamp(base + step * (y - selection.y), 0, 16)
 * buildBatch({ document, revision, selection, assetIds, template, params })
 *   → {ok:true, commands, baseRevision} | {ok:false, error}
 */
export function createLocalTemplateSource() {
  const templates = {
    "terrain-fill": (context, selection) => {
      const terrainId = context.params?.terrainId
      if (typeof terrainId !== "string" || !terrainId) {
        return { ok: false, error: "terrain-fill 需要 params.terrainId（目标地形 id）。" }
      }
      let grid
      try {
        ;({ grid } = inspectBattlefield(context.document))
      } catch {
        return { ok: false, error: "terrain-fill 需要可解析的地图文档。" }
      }
      const commands = []
      for (let y = selection.y; y < selection.y + selection.height; y++) {
        for (let x = selection.x; x < selection.x + selection.width; x++) {
          if (grid[y]?.[x] === terrainId) continue
          commands.push({ op: "setTerrain", x, y, terrainId })
        }
      }
      return { ok: true, commands }
    },
    "scatter-props": (context, selection) => {
      const assetId = context.params?.assetId
      if (typeof assetId !== "string" || !assetId) {
        return { ok: false, error: "scatter-props 需要 params.assetId（植物素材 id）。" }
      }
      const commands = []
      for (let y = selection.y; y < selection.y + selection.height; y++) {
        for (let x = selection.x; x < selection.x + selection.width; x++) {
          if ((x + y) % 2 === 0) commands.push({ op: "placeProp", assetId, x, y })
        }
      }
      return { ok: true, commands }
    },
    "step-heights": (context, selection) => {
      const base = Number.isInteger(context.params?.base) ? context.params.base : 2
      const step = Number.isInteger(context.params?.step) ? context.params.step : 1
      const commands = [{ op: "ensureBlockLayout" }]
      for (let dy = 0; dy < selection.height; dy++) {
        const z = clamp(base + step * dy, BLOCK_LAYOUT_MIN_Z, BLOCK_LAYOUT_MAX_Z)
        const y = selection.y + dy
        for (let x = selection.x; x < selection.x + selection.width; x++) {
          commands.push({ op: "setBlockHeight", x, y, z })
        }
      }
      return { ok: true, commands }
    },
  }

  return {
    /** 可用模板清单（UI 下拉用）。 */
    listTemplates() {
      return [
        { id: "terrain-fill", label: "选区地形填充" },
        { id: "scatter-props", label: "交错摆放植物" },
        { id: "step-heights", label: "阶梯高度" },
      ]
    },
    buildBatch(context) {
      if (!isPlainObject(context)) return { ok: false, error: "buildBatch 需要上下文对象。" }
      const selection = templateSelection(context.selection)
      if (!selection) return { ok: false, error: "本地模板需要有效的选区（x/y/width/height 正整数）。" }
      const builder = templates[context.template]
      if (!builder) {
        return { ok: false, error: `未知模板 "${String(context.template)}"（可用：${Object.keys(templates).join("、")}）。` }
      }
      const built = builder(context, selection)
      if (!built.ok) return built
      if (built.commands.length > BATCH_MAX_COMMANDS) {
        return { ok: false, error: `模板生成 ${built.commands.length} 条命令，超过单批上限 ${BATCH_MAX_COMMANDS}。` }
      }
      return { ok: true, commands: built.commands, baseRevision: context.revision }
    },
  }
}
