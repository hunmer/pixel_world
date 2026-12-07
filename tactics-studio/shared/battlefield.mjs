// battlefield.mjs — 战场 JSON 的共享纯函数（Node 与浏览器同构）。
// 契约对齐 scripts/core/battlefield_loader.gd（Godot 端加载器）：Web 侧只判定
// 能可靠判断的部分；建筑占地、增援波次、职业/物品存在性等深校验留给 Godot
// 加载器在导出/加载时执行（P1 边界，见 plans/tactics-studio-execution-plan.md）。
// 传输契约：校验失败一律抛 BattlefieldError（.message 中文说明 + .path JSON
// 定位，如 rows[2] / playerUnits[0].x / victory.cell），server 据此映射
// 400 { error, path }。编辑函数全部返回新 document，输入永不修改；未触及的
// 嵌套值与输入按引用共享，调用侧不得原地改写返回值的内部结构。

export class BattlefieldError extends Error {
  constructor(message, path = "") {
    super(message)
    this.name = "BattlefieldError"
    this.path = path
  }
}

/** 地形 ID（11 种，与 battlefield_loader.gd 的 TERRAIN_IDS 同表）。 */
export const TERRAIN_IDS = Object.freeze([
  "plain",
  "forest",
  "mountain",
  "water",
  "fort",
  "village",
  "wall",
  "sand",
  "snow",
  "grass",
  "rocky",
])

/** 字符画默认图例（与 battlefield_loader.gd 同表：单字符 → 地形名）。 */
export const DEFAULT_LEGEND = Object.freeze({
  ".": "plain",
  "p": "plain",
  "f": "forest",
  "m": "mountain",
  "w": "water",
  "~": "water",
  "F": "fort",
  "v": "village",
  "#": "wall",
  "s": "sand",
  "S": "snow",
  "g": "grass",
  "r": "rocky",
})

/** 地形中文名（UI 显示用）。 */
export const TERRAIN_CN = Object.freeze({
  plain: "平原",
  forest: "森林",
  mountain: "山地",
  water: "水域",
  fort: "要塞",
  village: "村庄",
  wall: "城墙",
  sand: "沙地",
  snow: "雪地",
  grass: "草地",
  rocky: "岩坡",
})

const TERRAIN_SET = new Set(TERRAIN_IDS)
const NON_STANDABLE = new Set(["water", "wall"]) // 与 battlefield_loader.gd 的 _is_standable 同口径
const SIDES = ["playerUnits", "enemyUnits"]
const VICTORY_TYPES = "rout/defend_turns/seize/defeat_boss"
// victory 的已知（可编辑）字段；其余字段视为未知，setVictory 原样保留。
const VICTORY_KNOWN_FIELDS = new Set(["type", "turns", "cell"])
const GLYPH_FALLBACK = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

/**
 * 结构校验入口：与 Godot battlefield_loader.gd 同口径的 Web 侧判定。
 * 抛 BattlefieldError（server 映射 400 { error, path }）。成功返回：
 *   grid            string[][]  地形 ID 网格，grid[y][x] 与 rows/map 行列一致
 *   warnings        string[]    原样保留字段的提示（可展示，不阻塞编辑）
 *   terrainReadOnly boolean     含显式 block_layout 时为 true（地形与高度只读）
 */
export function inspectBattlefield(document) {
  assertDocument(document)
  const terrain = parseTerrain(document)
  const units = parseUnits(document, terrain) // strict：双方至少各 1 个单位
  if (document.victory !== undefined) {
    if (!isPlainObject(document.victory)) throw fail("\"victory\" 必须是对象", "victory")
    validateVictoryValue(document.victory, terrain, units)
  }
  inspectDefeat(document)
  const { warnings, terrainReadOnly } = inspectPreserved(document)
  if (document.rows !== undefined && document.map !== undefined) {
    warnings.push("同时存在 \"rows\" 与 \"map\"：按 Godot 优先级使用 rows 编辑，\"map\" 原样保留")
  }
  return { grid: terrain.grid, warnings, terrainReadOnly }
}

/**
 * 设置格子地形。rows 形状经合并图例反查主字形（默认表顺序优先，无可用字形
 * 时铸新单字符并写入 legend 浅拷贝）；map 形状直接写地形名（字符串行保留
 * 原空格布局）。地形不变时返回原引用；含显式 block_layout 的地图地形只读。
 */
export function setTerrain(document, x, y, terrainId) {
  assertDocument(document)
  if (typeof terrainId !== "string" || !TERRAIN_SET.has(terrainId)) {
    throw fail(`未知地形 ${quoted(terrainId)}（可用: ${TERRAIN_IDS.join("/")}）`, "terrain")
  }
  assertCoordinate("x", x)
  assertCoordinate("y", y)
  const terrain = parseTerrain(document)
  if (requireBlockLayout(document)) {
    throw fail("含显式 block_layout：地形与高度只读（建筑布局与地形的联动将在后续阶段开放编辑）", "block_layout")
  }
  if (x < 0 || y < 0 || x >= terrain.width || y >= terrain.height) {
    const field = x < 0 || x >= terrain.width ? "x" : "y"
    throw fail(`坐标越界: (${x},${y})，地图 ${terrain.width}×${terrain.height}`, field)
  }
  if (terrain.grid[y][x] === terrainId) return document

  if (terrain.shape === "rows") {
    const glyph = glyphForTerrain(document, terrain, terrainId)
    const rows = document.rows.slice()
    rows[y] = rows[y].slice(0, x) + glyph.glyph + rows[y].slice(x + 1)
    const next = { ...document, rows }
    if (glyph.legend !== undefined) next.legend = glyph.legend
    return next
  }
  const map = document.map.slice()
  if (terrain.shape === "map-array") {
    map[y] = map[y].slice()
    map[y][x] = terrainId
  } else {
    map[y] = replaceTokenAt(map[y], x, terrainId)
  }
  return { ...document, map }
}

/**
 * 在指定阵营追加一个初始单位。追加条目的字段顺序固定为 class, x, y；
 * 职业存在性由 Godot 校验。目标格必须是界内、可通行且未被占用。
 */
export function placeUnit(document, side, classId, x, y) {
  assertDocument(document)
  assertSide(side)
  if (!nonEmptyString(classId)) {
    throw fail("\"classId\" 必须是非空字符串（职业存在性由 Godot 校验）", "classId")
  }
  assertCoordinate("x", x)
  assertCoordinate("y", y)
  const terrain = parseTerrain(document)
  const units = parseUnits(document, terrain, { strict: false })
  assertTargetFree(terrain, units, x, y)
  const entry = { class: classId, x, y }
  const list = Array.isArray(document[side]) ? document[side].concat([entry]) : [entry]
  return { ...document, [side]: list }
}

/**
 * 移动指定阵营第 index 个初始单位到 (x, y)。只改该条目的 x/y（字段原位
 * 替换，其余字段与同阵营其他条目按引用共享）；坐标不变时返回原引用。
 */
export function moveUnit(document, side, index, x, y) {
  assertDocument(document)
  assertSide(side)
  if (!isJsonInt(index)) throw fail("\"index\" 必须是整数", "index")
  assertCoordinate("x", x)
  assertCoordinate("y", y)
  const list = document[side]
  if (!Array.isArray(list) || index < 0 || index >= list.length) {
    const range = Array.isArray(list) ? `（0..${list.length - 1}）` : "（该阵营还没有单位）"
    throw fail(`index ${index} 超出 ${side} 的范围${range}`, "index")
  }
  const target = list[index]
  if (!isPlainObject(target)) {
    throw fail(`"${side}" 第 ${index + 1} 项必须是对象`, `${side}[${index}]`)
  }
  if (target.x === x && target.y === y) return document
  const terrain = parseTerrain(document)
  const units = parseUnits(document, terrain, { strict: false })
  assertTargetFree(terrain, units, x, y, { side, index })
  const next = list.map((unit, i) => (i === index ? { ...unit, x, y } : unit))
  return { ...document, [side]: next }
}

/**
 * 设置/清除胜利条件（字段级合并，不整对象替换）：
 *   { type: "rout" } | { type: "defend_turns", turns } |
 *   { type: "seize", cell: [x, y] } | { type: "defeat_boss" } | null（删除整个条件）
 * 仅更新已知字段（type/turns/cell）并按新类型移除不再适用的已知字段；
 * 原 victory 的未知字段（如自定义备注）原样保留、值共享引用，输入里的
 * 未知字段不写入（编辑面只认已知字段）。与现有值等价（键序无关）时返回原引用。
 */
export function setVictory(document, victory) {
  assertDocument(document)
  if (victory === null || victory === undefined) {
    if (document.victory === undefined) return document
    const { victory: _removed, ...rest } = document
    return rest
  }
  if (!isPlainObject(victory)) throw fail("victory 必须是对象或 null", "victory")
  const terrain = parseTerrain(document)
  const units = parseUnits(document, terrain, { strict: false })
  validateVictoryValue(victory, terrain, units)
  const merged = mergeVictory(document.victory, victory)
  if (deepEqual(document.victory, merged)) return document
  return { ...document, victory: merged }
}

// ---------------------------------------------------------------------------
// 内部实现
// ---------------------------------------------------------------------------

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isJsonInt(value) {
  return typeof value === "number" && Number.isInteger(value)
}

function nonEmptyString(value) {
  return typeof value === "string" && value.length > 0
}

function fail(message, path) {
  return new BattlefieldError(message, path)
}

function quoted(value) {
  return typeof value === "string" ? `"${value}"` : String(value)
}

function assertDocument(document) {
  if (!isPlainObject(document)) throw fail("战场文档必须是 JSON 对象", "")
}

function assertSide(side) {
  if (side !== "playerUnits" && side !== "enemyUnits") {
    throw fail("side 必须是 \"playerUnits\" 或 \"enemyUnits\"", "side")
  }
}

function assertCoordinate(name, value) {
  if (!isJsonInt(value)) throw fail(`"${name}" 必须是整数`, name)
}

// block_layout 存在性检查：必须是对象（细则由 Godot 校验）。返回是否存在。
function requireBlockLayout(document) {
  const value = document.block_layout
  if (value === undefined) return false
  if (!isPlainObject(value)) {
    throw fail("\"block_layout\" 必须是对象（布局细则由 Godot 加载器校验）", "block_layout")
  }
  return true
}

// 合并图例：默认表打底，文档 legend 覆盖（覆盖默认键时沿用默认表的键顺序，
// 新键追加在后）。只在 rows 形状使用；map 形状不需要图例。
function mergedLegend(document) {
  const raw = document.legend
  if (raw === undefined) return { ...DEFAULT_LEGEND }
  if (!isPlainObject(raw)) throw fail("\"legend\" 必须是对象（单字符 → 地形名）", "legend")
  for (const key of Object.keys(raw)) {
    if (key.length !== 1) {
      throw fail(`legend 键必须是单字符（得到 "${key}"）`, "legend")
    }
  }
  return { ...DEFAULT_LEGEND, ...raw }
}

// 空格分隔 token（与 GDScript String.split(" ", false) 同口径：丢弃空 token）。
function tokenizeStringRow(row) {
  const tokens = []
  let i = 0
  while (i < row.length) {
    while (i < row.length && row[i] === " ") i++
    if (i >= row.length) break
    const start = i
    while (i < row.length && row[i] !== " ") i++
    tokens.push(row.slice(start, i))
  }
  return tokens
}

// 原位替换第 x 个 token 的文字，保留该行的空格布局（多空格、首尾空格不动）。
function replaceTokenAt(row, x, terrainId) {
  let i = 0
  let index = 0
  while (i < row.length) {
    while (i < row.length && row[i] === " ") i++
    if (i >= row.length) break
    const start = i
    while (i < row.length && row[i] !== " ") i++
    if (index === x) return row.slice(0, start) + terrainId + row.slice(i)
    index++
  }
  throw fail(`map 行内没有第 ${x} 个格子（不可达：inspect 已保证矩形）`, "map")
}

// 解析并校验地形，返回 { shape, grid, width, height, legend }。
// shape: "rows"（字符画）| "map-array"（全名矩阵）| "map-string"（空格分隔全名行）。
// rows 与 map 并存时按 Godot 优先级取 rows（inspect 会补 warning；map 不解析）。
function parseTerrain(document) {
  if (document.rows !== undefined) return parseRowsTerrain(document)
  if (document.map !== undefined) return parseMapTerrain(document)
  throw fail("缺少地形声明：需要 \"rows\"（字符画）或 \"map\"（全名矩阵）", "rows")
}

function parseRowsTerrain(document) {
  const rows = document.rows
  if (!Array.isArray(rows) || rows.length === 0) {
    throw fail("\"rows\" 必须是非空字符串数组", "rows")
  }
  for (let y = 0; y < rows.length; y++) {
    if (typeof rows[y] !== "string") {
      throw fail(`rows 第 ${y + 1} 项必须是字符串`, `rows[${y}]`)
    }
  }
  const legend = mergedLegend(document)
  const width = rows[0].length
  const height = rows.length
  if (width === 0) throw fail("地形为空（rows 首行没有格子）", "rows[0]")
  const grid = []
  for (let y = 0; y < height; y++) {
    const row = rows[y]
    if (row.length !== width) {
      throw fail(`地形第 ${y + 1} 行宽度 ${row.length} 与首行 ${width} 不一致`, `rows[${y}]`)
    }
    const cells = new Array(width)
    for (let x = 0; x < width; x++) {
      const glyph = row[x]
      const mapped = legend[glyph]
      if (mapped === undefined) {
        throw fail(`rows 第 ${y + 1} 行第 ${x + 1} 列未知地形字符 "${glyph}"（在 legend 里补映射，或改用 "map" 形状）`, `rows[${y}]`)
      }
      const terrainId = String(mapped)
      if (!TERRAIN_SET.has(terrainId)) {
        throw fail(`未知地形 ${quoted(terrainId)}（rows 第 ${y + 1} 行第 ${x + 1} 列），可用: ${TERRAIN_IDS.join("/")}`, `rows[${y}]`)
      }
      cells[x] = terrainId
    }
    grid.push(cells)
  }
  return { shape: "rows", grid, width, height, legend }
}

function parseMapTerrain(document) {
  const map = document.map
  if (!Array.isArray(map) || map.length === 0) {
    throw fail("\"map\" 必须是非空二维数组（行可以是数组或空格分隔字符串）", "map")
  }
  const shape = typeof map[0] === "string" ? "map-string" : "map-array"
  const rowTokens = []
  for (let y = 0; y < map.length; y++) {
    const row = map[y]
    if (Array.isArray(row)) {
      if (row.length === 0) throw fail(`map 第 ${y + 1} 行没有格子`, `map[${y}]`)
      rowTokens.push(row.map((token) => String(token)))
    } else if (typeof row === "string") {
      const tokens = tokenizeStringRow(row)
      if (tokens.length === 0) throw fail(`map 第 ${y + 1} 行没有格子`, `map[${y}]`)
      rowTokens.push(tokens)
    } else {
      throw fail(`map 第 ${y + 1} 行必须是数组或空格分隔字符串`, `map[${y}]`)
    }
  }
  const width = rowTokens[0].length
  const height = rowTokens.length
  const grid = []
  for (let y = 0; y < height; y++) {
    const tokens = rowTokens[y]
    if (tokens.length !== width) {
      throw fail(`地形第 ${y + 1} 行宽度 ${tokens.length} 与首行 ${width} 不一致`, `map[${y}]`)
    }
    const cells = new Array(width)
    for (let x = 0; x < width; x++) {
      const terrainId = tokens[x]
      if (!TERRAIN_SET.has(terrainId)) {
        const path = shape === "map-array" ? `map[${y}][${x}]` : `map[${y}]`
        throw fail(`未知地形 ${quoted(terrainId)}（map 第 ${y + 1} 行第 ${x + 1} 列），可用: ${TERRAIN_IDS.join("/")}`, path)
      }
      cells[x] = terrainId
    }
    grid.push(cells)
  }
  return { shape, grid, width, height, legend: { ...DEFAULT_LEGEND } }
}

// 解析并校验双方初始单位落点。strict（inspect）要求双方至少各 1 个；
// 编辑函数用 relaxed（允许缺失/空阵营，便于在编辑中途状态上追加）。
// 返回 { playerUnits, enemyUnits, occupied }：occupied 键 "x,y" → { side, index }。
function parseUnits(document, terrain, { strict = true } = {}) {
  const result = { playerUnits: [], enemyUnits: [], occupied: new Map() }
  const { width, height, grid } = terrain
  for (const side of SIDES) {
    const raw = document[side]
    let list
    if (raw === undefined) {
      if (strict) throw fail(`"${side}" 为空（双方至少各 1 个单位）`, side)
      list = []
    } else if (!Array.isArray(raw)) {
      throw fail(`"${side}" 必须是数组`, side)
    } else {
      list = raw
    }
    if (strict && list.length === 0) {
      throw fail(`"${side}" 为空（双方至少各 1 个单位）`, side)
    }
    for (let i = 0; i < list.length; i++) {
      const entry = list[i]
      if (!isPlainObject(entry)) {
        throw fail(`"${side}" 第 ${i + 1} 项必须是对象`, `${side}[${i}]`)
      }
      let classId
      if (entry.class !== undefined) classId = entry.class
      else if (entry.classId !== undefined) classId = entry.classId
      if (classId !== undefined && !nonEmptyString(classId)) {
        throw fail("\"class\"/\"classId\" 必须是非空字符串（空值请直接省略该字段）", `${side}[${i}].class`)
      }
      if (entry.characterId !== undefined && typeof entry.characterId !== "string") {
        throw fail("\"characterId\" 必须是字符串", `${side}[${i}].characterId`)
      }
      const characterId = entry.characterId === "" ? undefined : entry.characterId
      if (classId === undefined && characterId === undefined) {
        throw fail("职业缺失：class、classId、characterId 至少其一（characterId 由 Godot 角色表解析）", `${side}[${i}].class`)
      }
      const { x, y } = entry
      if (!isJsonInt(x)) throw fail(`"${side}" 第 ${i + 1} 项的 x 必须是整数`, `${side}[${i}].x`)
      if (!isJsonInt(y)) throw fail(`"${side}" 第 ${i + 1} 项的 y 必须是整数`, `${side}[${i}].y`)
      if (x < 0 || x >= width || y < 0 || y >= height) {
        const field = x < 0 || x >= width ? "x" : "y"
        throw fail(`坐标越界: (${x},${y})，地图 ${width}×${height}`, `${side}[${i}].${field}`)
      }
      const terrainId = grid[y][x]
      if (NON_STANDABLE.has(terrainId)) {
        throw fail(`第 ${i + 1} 个单位（${unitLabel(entry)}）站在不可通行地形 "${terrainId}" 上: (${x},${y})`, `${side}[${i}]`)
      }
      const key = `${x},${y}`
      const holder = result.occupied.get(key)
      if (holder !== undefined) {
        throw fail(`第 ${i + 1} 个单位与 ${holder.side}[${holder.index}] 重叠在 (${x},${y})`, `${side}[${i}]`)
      }
      result.occupied.set(key, { side, index: i })
      if (entry.is_boss !== undefined && (side !== "enemyUnits" || typeof entry.is_boss !== "boolean")) {
        throw fail("is_boss 仅支持敌方单位的布尔值", `${side}[${i}].is_boss`)
      }
      if (entry.drop_table !== undefined) {
        if (side !== "enemyUnits" || !Array.isArray(entry.drop_table) || entry.drop_table.length === 0) {
          throw fail("drop_table 仅支持敌方单位的非空数组（条目校验由 Godot 加载器执行）", `${side}[${i}].drop_table`)
        }
      }
      result[side].push({ entry, x, y, isBoss: entry.is_boss === true })
    }
  }
  return result
}

function unitLabel(entry) {
  const label = entry.class ?? entry.classId ?? entry.characterId
  return nonEmptyString(label) ? label : "未知"
}

// 校验一个 victory 值（inspect 校验 document.victory；setVictory 校验参数）。
function validateVictoryValue(victory, terrain, units) {
  const type = victory.type === undefined ? "rout" : victory.type
  if (typeof type !== "string") {
    throw fail("\"type\" 必须是字符串", "victory.type")
  }
  if (type === "rout") return
  if (type === "defend_turns") {
    if (!isJsonInt(victory.turns) || victory.turns < 1) {
      throw fail("victory.defend_turns 的 \"turns\" 必须是 ≥1 的整数", "victory.turns")
    }
    return
  }
  if (type === "seize") {
    const cell = victory.cell
    if (!Array.isArray(cell) || cell.length !== 2 || !isJsonInt(cell[0]) || !isJsonInt(cell[1])) {
      throw fail("victory.seize 的 \"cell\" 必须是 [x, y] 整数对", "victory.cell")
    }
    if (cell[0] < 0 || cell[0] >= terrain.width || cell[1] < 0 || cell[1] >= terrain.height) {
      throw fail(`victory.seize 的 cell (${cell[0]},${cell[1]}) 越界（地图 ${terrain.width}×${terrain.height}）`, "victory.cell")
    }
    return
  }
  if (type === "defeat_boss") {
    const bosses = units.enemyUnits.filter((unit) => unit.isBoss).length
    if (bosses !== 1) {
      throw fail(`victory.defeat_boss 需要初始敌军中恰好一名 is_boss 单位（当前 ${bosses} 名）`, "victory")
    }
    return
  }
  throw fail(`未知 victory 类型 ${quoted(type)}（可用: ${VICTORY_TYPES}）`, "victory.type")
}

// 字段级合并：已知字段（type/turns/cell）按新值写入、不再适用的按类型移除；
// 原 victory 的未知字段原样保留（值共享引用，不深拷贝）；输入的未知字段不写入。
function mergeVictory(current, victory) {
  const type = victory.type === undefined ? "rout" : victory.type
  const merged = { type }
  if (type === "defend_turns") merged.turns = victory.turns
  if (type === "seize") merged.cell = [victory.cell[0], victory.cell[1]]
  if (isPlainObject(current)) {
    for (const key of Object.keys(current)) {
      if (!VICTORY_KNOWN_FIELDS.has(key)) merged[key] = current[key]
    }
  }
  return merged
}

// 值等价比较（键序无关；只用于 victory 这类小对象）。
function deepEqual(a, b) {
  if (a === b) return true
  if (!isPlainObject(a) || !isPlainObject(b)) return false
  const keysA = Object.keys(a)
  if (keysA.length !== Object.keys(b).length) return false
  for (const key of keysA) {
    if (!Object.hasOwn(b, key) || !deepEqual(a[key], b[key])) return false
  }
  return true
}

// defeat 字段的轻校验（P1 不编辑 defeat，原样保留）。
function inspectDefeat(document) {
  const defeat = document.defeat
  if (defeat === undefined) return
  if (!isPlainObject(defeat)) throw fail("\"defeat\" 必须是对象", "defeat")
  const type = defeat.type === undefined ? "all_players_dead" : defeat.type
  if (typeof type !== "string") throw fail("\"type\" 必须是字符串", "defeat.type")
  if (type !== "all_players_dead") {
    throw fail(`未知 defeat 类型 ${quoted(type)}（可用: all_players_dead）`, "defeat.type")
  }
  if (defeat.turn_limit !== undefined && (!isJsonInt(defeat.turn_limit) || defeat.turn_limit < 1)) {
    throw fail("defeat 的 \"turn_limit\" 必须是 ≥1 的整数", "defeat.turn_limit")
  }
}

// 原样保留字段的轻校验：类型与 loader 同口径，深校验交给 Godot 加载器。
// 返回 { warnings, terrainReadOnly }。
function inspectPreserved(document) {
  const warnings = []
  if (requireBlockLayout(document)) {
    warnings.push("含显式 block_layout：地形与高度只读（建筑布局与地形的联动将在后续阶段开放编辑）")
  }

  if (document.buildings !== undefined) {
    const buildings = document.buildings
    if (!Array.isArray(buildings)) {
      throw fail("\"buildings\" 必须是数组", "buildings")
    }
    const seen = new Set()
    for (let i = 0; i < buildings.length; i++) {
      const entry = buildings[i]
      if (!isPlainObject(entry)) {
        throw fail(`buildings 第 ${i + 1} 项必须是对象`, `buildings[${i}]`)
      }
      if (!nonEmptyString(entry.instance_id)) {
        throw fail(`buildings 第 ${i + 1} 项的 instance_id 必须是非空字符串`, `buildings[${i}].instance_id`)
      }
      if (!nonEmptyString(entry.asset_id)) {
        throw fail(`buildings 第 ${i + 1} 项的 asset_id 必须是非空字符串`, `buildings[${i}].asset_id`)
      }
      if (seen.has(entry.instance_id)) {
        throw fail(`buildings 的 instance_id 重复: "${entry.instance_id}"`, `buildings[${i}].instance_id`)
      }
      seen.add(entry.instance_id)
      if (!isJsonInt(entry.x) || !isJsonInt(entry.y) || !isJsonInt(entry.rotation)) {
        throw fail(`buildings 第 ${i + 1} 项的 x/y/rotation 必须是整数（占地与朝向校验由 Godot 执行）`, `buildings[${i}]`)
      }
    }
    if (buildings.length > 0) {
      warnings.push("buildings 原样保留：占地、朝向与地形联动的完整校验由 Godot 加载器执行")
    }
  }

  if (document.reinforcements !== undefined) {
    if (!Array.isArray(document.reinforcements)) {
      throw fail("\"reinforcements\" 必须是数组", "reinforcements")
    }
    if (document.reinforcements.length > 0) {
      warnings.push("reinforcements 原样保留：波次、落点与单位的完整校验由 Godot 加载器执行")
    }
  }

  if (document.props !== undefined && !Array.isArray(document.props)) {
    warnings.push("props 不是数组，Godot 加载器会忽略它（原样保留在草稿里）")
  }
  if (document.tile_overrides !== undefined && !isPlainObject(document.tile_overrides)) {
    warnings.push("tile_overrides 不是对象，Godot 加载器会忽略它（原样保留在草稿里）")
  }
  if (document.user_assets !== undefined) {
    if (!isPlainObject(document.user_assets)) {
      throw fail("\"user_assets\" 必须是对象", "user_assets")
    }
    if (Object.keys(document.user_assets).length > 0) {
      warnings.push("user_assets 原样保留：素材快照由 Godot 端解释")
    }
  }

  return { warnings, terrainReadOnly: document.block_layout !== undefined }
}

// 编辑目标格校验：界内、可通行、无单位占用（skip 指明移动时豁免的自己）。
function assertTargetFree(terrain, units, x, y, skip) {
  if (x < 0 || x >= terrain.width) {
    throw fail(`坐标越界: (${x},${y})，地图 ${terrain.width}×${terrain.height}`, "x")
  }
  if (y < 0 || y >= terrain.height) {
    throw fail(`坐标越界: (${x},${y})，地图 ${terrain.width}×${terrain.height}`, "y")
  }
  const terrainId = terrain.grid[y][x]
  if (NON_STANDABLE.has(terrainId)) {
    throw fail(`目标 (${x},${y}) 是不可通行地形 "${terrainId}"`, terrainCellPath(terrain, x, y))
  }
  const holder = units.occupied.get(`${x},${y}`)
  if (
    holder !== undefined &&
    !(skip !== undefined && holder.side === skip.side && holder.index === skip.index)
  ) {
    throw fail(`目标 (${x},${y}) 与 ${holder.side}[${holder.index}] 重叠`, `${holder.side}[${holder.index}]`)
  }
}

// 地形格子的错误定位：rows 与字符串行用行级路径（消息自带列号），矩阵行用单元格路径。
function terrainCellPath(terrain, x, y) {
  if (terrain.shape === "rows") return `rows[${y}]`
  if (terrain.shape === "map-array") return `map[${y}][${x}]`
  return `map[${y}]`
}

// 反查地形的主字形：合并图例中第一个映射到该地形的键（默认表顺序优先）。
// 没有可用字形时铸一个新单字符，并返回写入了新键的 legend 浅拷贝。
function glyphForTerrain(document, terrain, terrainId) {
  for (const key of Object.keys(terrain.legend)) {
    if (String(terrain.legend[key]) === terrainId) return { glyph: key }
  }
  const taken = new Set(Object.keys(terrain.legend))
  for (const glyph of GLYPH_FALLBACK) {
    if (!taken.has(glyph)) {
      const legend = isPlainObject(document.legend)
        ? { ...document.legend, [glyph]: terrainId }
        : { [glyph]: terrainId }
      return { glyph, legend }
    }
  }
  throw fail("图例无可用字形（默认与自定义字形已用尽备选字符）", "legend")
}
