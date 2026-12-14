import { conditionLabels, elementLabels } from "./battle_skill.mjs"
import { scaledCells } from "./footprint.mjs"
// battlefield.mjs — 战场 JSON 的共享纯函数（Node 与浏览器同构）。
// 契约对齐 scripts/core/battlefield_loader.gd（Godot 端加载器）：Web 侧只判定
// 能可靠判断的部分；建筑占地、增援波次、职业/物品存在性等深校验留给 Godot
// 加载器在导出/加载时执行（P1 边界，见 plans/game-archive-execution-plan.md）。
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

/**
 * 地形默认站立层（对照 Godot battlefield_renderer.gd 的 TERRAIN_STYLES.height：
 * 单位头顶/站立高度，water 为水面层；未知地形按 plain=2）。
 * 显式 block_layout 缺格时也以此兜底（z_at 语义同 block_layout.gd）。
 */
export const TERRAIN_STAND_LEVELS = Object.freeze({
  plain: 2,
  forest: 2,
  mountain: 5,
  water: 1,
  fort: 3,
  village: 2,
  wall: 4,
  sand: 2,
  snow: 2,
  grass: 2,
  rocky: 3,
})

/** block_layout 高度契约（同 scripts/core/block_layout.gd）。 */
export const BLOCK_LAYOUT_MIN_Z = 0
export const BLOCK_LAYOUT_MAX_Z = 16

const blockLayoutCells = new WeakMap()

/** 编辑操作会替换 cells 数组，可以复用每个布局快照的坐标索引。 */
function blockLayoutCellAt(layout, x, y) {
  const cells = layout?.cells
  if (!Array.isArray(cells)) return undefined
  let indexed = blockLayoutCells.get(cells)
  if (indexed === undefined) {
    indexed = new Map()
    for (const entry of cells) {
      if (!Number.isInteger(entry?.x) || !Number.isInteger(entry?.y)) continue
      const key = `${entry.x},${entry.y}`
      if (!indexed.has(key)) indexed.set(key, entry)
    }
    blockLayoutCells.set(cells, indexed)
  }
  return indexed.get(`${x},${y}`)
}

export function blockLayoutLevelAt(layout, x, y) {
  const defaultZ = typeof layout.default_z === "number" ? layout.default_z : 0
  return blockLayoutCellAt(layout, x, y)?.z ?? defaultZ
}

export function isBlockCellEmpty(layout, x, y) {
  return blockLayoutCellAt(layout, x, y)?.empty === true
}

export function terrainStandLevel(terrainId) {
  const level = TERRAIN_STAND_LEVELS[terrainId]
  return typeof level === "number" ? level : TERRAIN_STAND_LEVELS.plain
}

const TERRAIN_SET = new Set(TERRAIN_IDS)
const NON_STANDABLE = new Set(["water", "wall"]) // 与 battlefield_loader.gd 的 _is_standable 同口径

/** 地形是否可站人（water/wall 不可；与 Godot _is_standable 同口径）。 */
export function isStandableTerrain(terrainId) {
  return !NON_STANDABLE.has(terrainId)
}

const SIDES = ["playerUnits", "enemyUnits", "npcUnits"]
const VICTORY_TYPES = "rout/defend_turns/seize/defeat_boss"
// victory 的已知（可编辑）字段；其余字段视为未知，setVictory 原样保留。
const VICTORY_KNOWN_FIELDS = new Set(["type", "turns", "cell"])
const GLYPH_FALLBACK = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

/** 返回建筑实例按比例取整后的未旋转占地。 */
export function scaledBuildingFootprint(footprint, scale = 1) {
  const source = footprint || { w: 1, h: 1 }
  const factor = typeof scale === "number" && Number.isFinite(scale) ? scale : 1
  return {
    w: Math.max(1, Math.ceil((typeof source.w === "number" ? source.w : 1) * factor)),
    h: Math.max(1, Math.ceil((typeof source.h === "number" ? source.h : 1) * factor)),
  }
}

export function applyMapType(compiled, level) {
  if (level.mapType !== "scene") {
    delete compiled.mapType
    return compiled
  }
  compiled.mapType = "scene"
  delete compiled.difficultyUnits
  delete compiled.deploymentLimit
  delete compiled.initialRoster
  if (Array.isArray(compiled.playerUnits)) compiled.playerUnits = compiled.playerUnits.slice(0, 1)
  // 旧营地把居民放在敌方列表。编译场景时只保留中立角色。
  if (compiled.npcUnits === undefined) {
    compiled.npcUnits = (compiled.enemyUnits ?? []).map(({ is_boss, drop_table, ...npc }) => npc)
  }
  compiled.enemyUnits = []
  delete compiled.reinforcements
  delete compiled.victory
  delete compiled.defeat
  return compiled
}

/**
 * 结构校验入口：与 Godot battlefield_loader.gd 同口径的 Web 侧判定。
 * 抛 BattlefieldError（server 映射 400 { error, path }）。成功返回：
 *   grid            string[][]  地形 ID 网格，grid[y][x] 与 rows/map 行列一致
 *   warnings        string[]    原样保留字段的提示（可展示，不阻塞编辑）
 *   terrainReadOnly boolean     含显式 block_layout 时为 true（setTerrain 默认拒绝）
 */
export function inspectBattlefield(document, { allowEmptySides = false } = {}) {
  assertDocument(document)
  const terrain = parseTerrain(document)
  const hasReserves = Array.isArray(document.initialRoster) && document.initialRoster.length > 0
  const units = parseUnits(document, terrain, { strict: !allowEmptySides, hasReserves })
  const variants = document.difficultyUnits ?? {}
  if (!isPlainObject(variants)) throw fail("难度配置必须是对象", "difficultyUnits")
  for (const [key, group] of [["veteran", document], ...Object.entries(variants)]) {
    const path = group === document ? "" : `difficultyUnits.${key}.`
    if (!isPlainObject(group) || (path && !["squire", "regular", "hero", "legend"].includes(key))) {
      throw fail("难度配置无效", path)
    }
    if (group.deploymentLimit !== undefined &&
        (!Number.isSafeInteger(group.deploymentLimit) || group.deploymentLimit < Math.max(1, group.playerUnits?.length ?? 0))) {
      throw fail("出场上限必须为正整数且不能少于固定角色数", path + "deploymentLimit")
    }
    if (path) {
      try {
        const army = parseUnits(group, terrain, { strict: !allowEmptySides, hasReserves })
        if (document.victory !== undefined) validateVictoryValue(document.victory, terrain, army)
      } catch (error) {
        if (error instanceof BattlefieldError) error.path = path + error.path
        throw error
      }
    }
  }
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
 * 地形网格只读解析：rows 与 map 两种形状统一为 grid（不做单位/胜负校验，
 * 可用于编辑中途状态）。编辑器笔刷内核（paintOps/regionOps）以此做
 * 连通域/替换匹配的只读基础。
 */
export function terrainGrid(document) {
  assertDocument(document)
  const terrain = parseTerrain(document)
  return { grid: terrain.grid, width: terrain.width, height: terrain.height, shape: terrain.shape }
}

/**
 * 设置格子地形。rows 形状经合并图例反查主字形（默认表顺序优先，无可用字形
 * 时铸新单字符并写入 legend 浅拷贝）；map 形状直接写地形名（字符串行保留
 * 原空格布局）。地形不变时返回原引用；含显式 block_layout 的地图地形只读，
 * 除非 options.allowWithBlockLayout === true（地图编辑器内核解锁：编辑器
 * 模型与加载器契约不同，Godot 编辑器始终可改地形，高度仍为显式覆盖）。
 */
export function setTerrain(document, x, y, terrainId, options = {}) {
  assertDocument(document)
  if (typeof terrainId !== "string" || !TERRAIN_SET.has(terrainId)) {
    throw fail(`未知地形 ${quoted(terrainId)}（可用: ${TERRAIN_IDS.join("/")}）`, "terrain")
  }
  assertCoordinate("x", x)
  assertCoordinate("y", y)
  const terrain = parseTerrain(document)
  if (requireBlockLayout(document) && options.allowWithBlockLayout !== true) {
    throw fail("含显式 block_layout：地形与高度只读（建筑布局与地形的联动将在后续阶段开放编辑）", "block_layout")
  }
  if (x < 0 || y < 0 || x >= terrain.width || y >= terrain.height) {
    const field = x < 0 || x >= terrain.width ? "x" : "y"
    throw fail(`坐标越界: (${x},${y})，地图 ${terrain.width}×${terrain.height}`, field)
  }
  if (isBlockCellEmpty(document.block_layout, x, y)) document = setBlockHeight(document, x, y, BLOCK_LAYOUT_MIN_Z)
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
 * 隐式高度地图升级为显式 block_layout：每格 z 取地形默认站立层
 * （TERRAIN_STAND_LEVELS，未知按 plain），升级后站立层逐格连续、语义不变。
 * 已含显式 block_layout 的文档返回原引用（幂等）。cells 为 row-major 全量
 * 数组（与 block_layout.gd normalize 的索引兼容）。
 */
export function ensureBlockLayout(document) {
  assertDocument(document)
  if (document.block_layout !== undefined) return document
  const terrain = parseTerrain(document)
  const cells = new Array(terrain.width * terrain.height)
  for (let y = 0; y < terrain.height; y += 1) {
    for (let x = 0; x < terrain.width; x += 1) {
      cells[y * terrain.width + x] = { x, y, z: terrainStandLevel(terrain.grid[y][x]) }
    }
  }
  return { ...document, block_layout: { version: 1, default_z: 0, cells } }
}

/**
 * 设置显式 block_layout 中某格的独立高度（block_layout.gd set_z 语义：
 * 同值返回原引用；未命中则 append）。隐式地图抛错——先经 ensureBlockLayout
 * 升级（整笔操作内组合，保证一笔原子性）。z 越界 0..16 或坐标越界抛错。
 */
export function setBlockHeight(document, x, y, z) {
  return writeBlockCell(document, x, y, z, false)
}

export function clearBlockCell(document, x, y) {
  const cleared = writeBlockCell(document, x, y, BLOCK_LAYOUT_MIN_Z, true)
  return cleared.tile_overrides?.[`${x},${y}`] === undefined ? cleared : setTileOverride(cleared, x, y, null)
}

function writeBlockCell(document, x, y, z, empty) {
  assertDocument(document)
  assertCoordinate("x", x)
  assertCoordinate("y", y)
  assertCoordinate("z", z)
  const blockLayout = document.block_layout
  if (blockLayout === undefined) {
    throw fail("隐式高度地图需先升级为显式 block_layout（ensureBlockLayout）", "block_layout")
  }
  if (z < BLOCK_LAYOUT_MIN_Z || z > BLOCK_LAYOUT_MAX_Z) {
    throw fail(`block_layout.z 必须在 ${BLOCK_LAYOUT_MIN_Z}..${BLOCK_LAYOUT_MAX_Z}`, "block_layout.z")
  }
  const terrain = parseTerrain(document)
  if (x < 0 || y < 0 || x >= terrain.width || y >= terrain.height) {
    const field = x < 0 || x >= terrain.width ? "x" : "y"
    throw fail(`坐标越界: (${x},${y})，地图 ${terrain.width}×${terrain.height}`, field)
  }
  const cells = blockLayout.cells
  for (let i = 0; i < cells.length; i += 1) {
    const entry = cells[i]
    if (entry && entry.x === x && entry.y === y) {
      if (entry.z === z && (entry.empty === true) === empty) return document
      const nextCells = cells.slice()
      const updated = { ...entry, z }
      if (empty) updated.empty = true
      else delete updated.empty
      nextCells[i] = updated
      return { ...document, block_layout: { ...blockLayout, cells: nextCells } }
    }
  }
  const nextCells = cells.slice()
  nextCells.push(empty ? { x, y, z, empty: true } : { x, y, z })
  return { ...document, block_layout: { ...blockLayout, cells: nextCells } }
}

/**
 * 设置地块贴图覆盖（tile_overrides，key "x,y"，值 {asset_id}；与
 * battlefield_loader.gd _parse_tile_overrides 同口径）。贴图与地形通行独立：
 * 本命令不动 rows/map。assetId 传 null 或空串删除该格覆盖；非空字符串写入。
 * 目标值未变化时返回原引用；其余条目原样保留。
 */
export function setTileOverride(document, x, y, assetId) {
  assertDocument(document)
  assertCoordinate("x", x)
  assertCoordinate("y", y)
  if (assetId !== null && (typeof assetId !== "string" || assetId === "")) {
    throw fail("assetId 必须是非空字符串或 null（删除覆盖）", "tile_overrides")
  }
  const terrain = parseTerrain(document)
  if (x < 0 || y < 0 || x >= terrain.width || y >= terrain.height) {
    const field = x < 0 || x >= terrain.width ? "x" : "y"
    throw fail(`坐标越界: (${x},${y})，地图 ${terrain.width}×${terrain.height}`, field)
  }
  const key = `${x},${y}`
  const existing = document.tile_overrides
  const currentEntry = existing && typeof existing === "object" ? existing[key] : undefined
  if (assetId === null) {
    if (currentEntry === undefined) return document
    const nextOverrides = { ...existing }
    delete nextOverrides[key]
    // 删空后移除字段，保持“无覆盖即无字段”的导出形状
    if (Object.keys(nextOverrides).length === 0) {
      const next = { ...document }
      delete next.tile_overrides
      return next
    }
    return { ...document, tile_overrides: nextOverrides }
  }
  if (isBlockCellEmpty(document.block_layout, x, y)) document = setBlockHeight(document, x, y, BLOCK_LAYOUT_MIN_Z)
  if (currentEntry && currentEntry.asset_id === assetId) return document
  const nextOverrides = { ...(existing ?? {}) }
  nextOverrides[key] = { asset_id: assetId }
  return { ...document, tile_overrides: nextOverrides }
}

/**
 * 在指定阵营追加一个初始单位。追加条目的字段顺序固定为 class, x, y；
 * 职业存在性由 Godot 校验。目标格必须是界内、可通行且未被占用。
 */
/**
 * 摆放植物素材引用：props 追加 {x, y, asset_id}（Godot 宽松解析，同格允许多株，
 * 渲染层缺图显示占位、引用永不丢失）。assetId 必须是非空字符串，坐标必须界内。
 */
export function placeProp(document, assetId, x, y) {
  assertDocument(document)
  if (!nonEmptyString(assetId)) {
    throw fail("assetId 必须是非空字符串（素材库 ID）", "props.asset_id")
  }
  const terrain = parseTerrain(document)
  if (!isJsonInt(x) || !isJsonInt(y)) {
    throw fail("植物坐标 x/y 必须是整数", "props.x")
  }
  if (x < 0 || x >= terrain.width || y < 0 || y >= terrain.height) {
    throw fail(`植物坐标越界: (${x},${y})，地图 ${terrain.width}×${terrain.height}`, "props.x")
  }
  const entry = { x, y, asset_id: assetId }
  const list = Array.isArray(document.props) ? document.props.concat([entry]) : [entry]
  return { ...document, props: list }
}

/**
 * 删除第 index 个植物条目（0 起，texture 旧条目同样按索引删除）；
 * 删空后移除整个 props 字段（无植物即无字段，保持导出形状干净）。
 */
export function removeProp(document, index) {
  assertDocument(document)
  if (!isJsonInt(index)) throw fail("\"index\" 必须是整数", "index")
  const list = document.props
  if (!Array.isArray(list) || index < 0 || index >= list.length) {
    const range = Array.isArray(list) ? `（0..${list.length - 1}）` : "（还没有植物）"
    throw fail(`index ${index} 超出 props 的范围${range}`, "index")
  }
  const next = list.filter((_, i) => i !== index)
  if (next.length === 0) {
    const { props: _removed, ...rest } = document
    return rest
  }
  return { ...document, props: next }
}

/**
 * 建筑占用格（网页侧镜像 Godot BuildingLayout.occupied_cells 的派生规则）：
 * footprint 缺省 1×1；实例 scale 会按比例向上取整；奇数 rotation 宽高互换。
 * 纯派生，不裁界不查重叠。
 */
export function buildingOccupiedCells(entry, footprints) {
  const footprint = (footprints && footprints[entry.asset_id]) || { w: 1, h: 1 }
  const size = scaledBuildingFootprint(footprint, entry.scale)
  return scaledCells(entry.asset_id, footprint, size, entry.rotation).map(([x, y]) => [entry.x + x, entry.y + y])
}

/** 擦除笔划经过的植物和建筑。旧版 texture 植物也按格处理。 */
export function eraseScenery(document, keys, footprints, lockedBuildingIds) {
  assertDocument(document)
  const cells = new Set(keys)
  const props = document.props
  const buildings = document.buildings
  const remainingProps = Array.isArray(props)
    ? props.filter((item) => !isPlainObject(item) || !cells.has(`${item.x},${item.y}`))
    : null
  const remainingBuildings = Array.isArray(buildings)
    ? buildings.filter((item) => !isPlainObject(item) || lockedBuildingIds?.has(item.instance_id) || !buildingOccupiedCells(item, footprints)
      .some(([x, y]) => cells.has(`${x},${y}`)))
    : null
  const removedProps = remainingProps && remainingProps.length !== props.length
  const removedBuildings = remainingBuildings && remainingBuildings.length !== buildings.length
  if (!removedProps && !removedBuildings) return document
  const next = { ...document }
  if (removedProps) {
    if (remainingProps.length > 0) next.props = remainingProps
    else delete next.props
  }
  if (removedBuildings) {
    if (remainingBuildings.length > 0) next.buildings = remainingBuildings
    else delete next.buildings
  }
  return next
}

/**
 * 摆放建筑：buildings 追加 {instance_id, asset_id, x, y, rotation}。
 * 占地校验是 Godot BuildingLayout.validate_entries 的网页前置版：
 * - options.footprints：{ [assetId]: {w, h} }（UI 从项目素材库构建，缺失按 1×1）
 * - 旋转后矩形全格必须界内；不得与既有建筑占用或任一单位落点重叠
 * - instance_id 省缺时自动生成（"b1"、"b2"…，跳过已占用 ID）
 * interior 地面高度等完整校验仍由 Godot 加载器执行（本命令只做形状与占用的
 * 整笔拒绝，保证「不部分落盘」）。
 */
export function placeBuilding(document, entry, options = {}) {
  assertDocument(document)
  if (!isPlainObject(entry)) throw fail("entry 必须是对象", "buildings")
  const assetId = entry.assetId
  if (!nonEmptyString(assetId)) {
    throw fail("assetId 必须是非空字符串（素材库 ID）", "buildings.asset_id")
  }
  const { x, y } = entry
  const rotation = entry.rotation === undefined ? 0 : entry.rotation
  if (!isJsonInt(x) || !isJsonInt(y)) {
    throw fail("建筑坐标 x/y 必须是整数", "buildings.x")
  }
  if (!isJsonInt(rotation) || rotation < 0 || rotation > 3) {
    throw fail("rotation 必须是 0..3 的整数（四方向）", "buildings.rotation")
  }
  const scale = entry.scale === undefined ? 1 : entry.scale
  if (typeof scale !== "number" || !Number.isFinite(scale) || scale < 0.5 || scale > 4) {
    throw fail("scale 必须是 0.5..4 的有限数值", "buildings.scale")
  }
  const footprints = isPlainObject(options.footprints) ? options.footprints : {}
  const buildings = Array.isArray(document.buildings) ? document.buildings : []
  let instanceId = entry.instanceId
  if (instanceId === undefined || instanceId === "") {
    let n = buildings.length + 1
    const used = new Set(buildings.map((item) => String(item.instance_id)))
    while (used.has(`b${n}`)) n++
    instanceId = `b${n}`
  } else if (!nonEmptyString(instanceId)) {
    throw fail("instanceId 必须是非空字符串或省缺（自动生成）", "buildings.instance_id")
  }
  if (buildings.some((item) => isPlainObject(item) && item.instance_id === instanceId)) {
    throw fail(`建筑 instance_id 重复: "${instanceId}"`, "buildings.instance_id")
  }
  const terrain = parseTerrain(document)
  const units = parseUnits(document, terrain, { strict: false })
  const normalized = { instance_id: instanceId, asset_id: assetId, x, y, rotation }
  if (x < 0 || y < 0 || x >= terrain.width || y >= terrain.height) {
    throw fail(`建筑 ${instanceId} 原点越界 (${x},${y})`, "buildings.x")
  }
  if (scale !== 1) normalized.scale = scale
  const cells = buildingOccupiedCells(normalized, footprints)
  const seenCells = new Set()
  for (const item of buildings) {
    if (!isPlainObject(item) || !nonEmptyString(item.asset_id)) continue
    const itemRotation = Number.isInteger(item.rotation) ? item.rotation : 0
    for (const [cx, cy] of buildingOccupiedCells(
      { asset_id: item.asset_id, x: item.x, y: item.y, rotation: itemRotation, scale: item.scale },
      footprints,
    )) {
      seenCells.add(`${cx},${cy}`)
    }
  }
  for (const [cx, cy] of cells) {
    if (cx < 0 || cy < 0 || cx >= terrain.width || cy >= terrain.height) {
      throw fail(
        `建筑 ${instanceId} 占用越界 (${cx},${cy})，地图 ${terrain.width}×${terrain.height}`,
        "buildings.x",
      )
    }
    const key = `${cx},${cy}`
    if (seenCells.has(key)) {
      throw fail(`建筑 ${instanceId} 与既有建筑占用重叠于 (${cx},${cy})`, "buildings.instance_id")
    }
    const holder = units.occupied.get(key)
    if (holder !== undefined) {
      throw fail(
        `建筑 ${instanceId} 占用与 ${holder.side}[${holder.index}] 重叠于 (${cx},${cy})`,
        "buildings.instance_id",
      )
    }
  }
  return { ...document, buildings: buildings.concat([normalized]) }
}

/**
 * 按 instance_id 删除建筑；删空后移除整个 buildings 字段。
 * 不存在该 instance_id 时抛错（整笔拒绝，防误删）。
 */
export function removeBuilding(document, instanceId) {
  assertDocument(document)
  if (!nonEmptyString(instanceId)) {
    throw fail("instanceId 必须是非空字符串", "buildings.instance_id")
  }
  const list = document.buildings
  if (!Array.isArray(list) || !list.some((item) => isPlainObject(item) && item.instance_id === instanceId)) {
    throw fail(`建筑不存在: "${instanceId}"`, "buildings.instance_id")
  }
  const next = list.filter((item) => !(isPlainObject(item) && item.instance_id === instanceId))
  if (next.length === 0) {
    const { buildings: _removed, ...rest } = document
    return rest
  }
  return { ...document, buildings: next }
}

/**
 * 给指定单位附加/清除角色素材引用（unit 条目 asset_id 字段）。
 * assetId 传 null 删除字段；非空字符串写入。条目其余字段（name/level 等）
 * 原样保留（字段级替换，其他条目按引用共享）。
 * 换角色会清理旧对话组引用：素材变化（含清除）时一并删除 dialogue_id，
 * 避免残留指向前一角色的失效对话组（同笔无法给出新组，回落自动匹配）。
 * 注意：当前 Godot battlefield_loader 忽略单位级 asset_id（不报错也不渲染），
 * 引用随 user_assets 快照进入发布版；渲染接缝见任务报告。
 */
export function attachUnitAsset(document, side, index, assetId) {
  assertDocument(document)
  assertSide(side)
  if (!isJsonInt(index)) throw fail("\"index\" 必须是整数", "index")
  if (assetId !== null && !nonEmptyString(assetId)) {
    throw fail("assetId 必须是非空字符串或 null（清除引用）", `${side}[${index}].asset_id`)
  }
  const list = document[side]
  if (!Array.isArray(list) || index < 0 || index >= list.length) {
    const range = Array.isArray(list) ? `（0..${list.length - 1}）` : "（该阵营还没有单位）"
    throw fail(`index ${index} 超出 ${side} 的范围${range}`, "index")
  }
  const target = list[index]
  if (!isPlainObject(target)) {
    throw fail(`"${side}" 第 ${index + 1} 项必须是对象`, `${side}[${index}]`)
  }
  if (assetId === null) {
    if (target.asset_id === undefined) return document
    const next = list.map((unit, i) => {
      if (i !== index) return unit
      const { asset_id: _removed, dialogue_id: _staleDialogue, ...rest } = unit
      return rest
    })
    return { ...document, [side]: next }
  }
  if (target.asset_id === assetId) return document
  const next = list.map((unit, i) => {
    if (i !== index) return unit
    const { dialogue_id: _staleDialogue, ...rest } = unit
    return { ...rest, asset_id: assetId }
  })
  return { ...document, [side]: next }
}

export function placeUnit(document, side, classId, x, y) {  assertDocument(document)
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
 * 删除指定阵营第 index 个初始单位（Godot 编辑器 remove_unit_at 的网页版）。
 * index 越界或条目非法时抛错；删到该阵营为空时保留空数组——合法的编辑
 * 中间态（保存前的 inspect 校验会提示补单位，与 Godot「编辑允许、保存
 * 校验」同口径）。无变化不发生（删除总是有变化）。
 */
export function removeUnit(document, side, index) {
  assertDocument(document)
  assertSide(side)
  if (!isJsonInt(index)) throw fail("\"index\" 必须是整数", "index")
  const list = document[side]
  if (!Array.isArray(list) || index < 0 || index >= list.length) {
    const range = Array.isArray(list) ? `（0..${list.length - 1}）` : "（该阵营还没有单位）"
    throw fail(`index ${index} 超出 ${side} 的范围${range}`, "index")
  }
  const target = list[index]
  if (!isPlainObject(target)) {
    throw fail(`"${side}" 第 ${index + 1} 项必须是对象`, `${side}[${index}]`)
  }
  const next = list.filter((_, i) => i !== index)
  return { ...document, [side]: next }
}

/**
 * 更新指定单位的元数据（字段级合并，Godot 编辑器单位面板的改名/等级）：
 *   name     非空字符串（trim 后写入；空串/空白抛错）
 *   level    1..9 整数（Godot place_unit 的 clampi 口径：越界值夹取而非拒绝）
 *   isBoss   布尔（写 is_boss 字段；传 undefined 不动，false 时移除该字段）
 *   characterId 字符串（角色包引用）
 *   dialogueId 字符串或 null（对话组引用：非空写入 dialogue_id，null 回落
 *             自动匹配即删除该字段；传 undefined 不动）
 * 传 undefined 的字段不修改；全部字段解析后与现值等价时返回原引用。
 * 换角色清旧引用：characterId 变化时 dialogue_id 一并清除（同笔显式给出
 * dialogueId 的除外——调用方明确为新角色选好了组）。
 */
export function setUnitMeta(document, side, index, meta = {}) {
  assertDocument(document)
  assertSide(side)
  if (!isPlainObject(meta)) throw fail("\"meta\" 必须是对象", "meta")
  if (!isJsonInt(index)) throw fail("\"index\" 必须是整数", "index")
  const list = document[side]
  if (!Array.isArray(list) || index < 0 || index >= list.length) {
    const range = Array.isArray(list) ? `（0..${list.length - 1}）` : "（该阵营还没有单位）"
    throw fail(`index ${index} 超出 ${side} 的范围${range}`, "index")
  }
  const target = list[index]
  if (!isPlainObject(target)) {
    throw fail(`"${side}" 第 ${index + 1} 项必须是对象`, `${side}[${index}]`)
  }
  const { resistances = target.resistances, immunities = target.immunities } = meta
  validateDefenses({ resistances, immunities }, `${side}[${index}]`)
  let name = target.name
  if (meta.name !== undefined) {
    if (typeof meta.name !== "string" || meta.name.trim() === "") {
      throw fail("\"meta.name\" 必须是非空字符串", `${side}[${index}].name`)
    }
    name = meta.name.trim()
  }
  let level = target.level
  if (meta.level !== undefined) {
    if (!isJsonInt(meta.level)) throw fail("\"meta.level\" 必须是整数", `${side}[${index}].level`)
    level = Math.min(9, Math.max(1, meta.level))
  }
  let characterId = target.characterId
  if (meta.characterId !== undefined) {
    if (typeof meta.characterId !== "string" || meta.characterId === "") {
      throw fail("\"meta.characterId\" 必须是非空字符串", `${side}[${index}].characterId`)
    }
    characterId = meta.characterId
  }
  let isBoss = target.is_boss === true
  if (meta.isBoss !== undefined) {
    if (typeof meta.isBoss !== "boolean") {
      throw fail("\"meta.isBoss\" 必须是布尔", `${side}[${index}].is_boss`)
    }
    isBoss = meta.isBoss
  }
  let dialogueId = target.dialogue_id
  if (meta.dialogueId !== undefined) {
    if (meta.dialogueId !== null && !nonEmptyString(meta.dialogueId)) {
      throw fail("\"meta.dialogueId\" 必须是非空字符串或 null（回落自动匹配）", `${side}[${index}].dialogue_id`)
    }
    dialogueId = meta.dialogueId ?? undefined
  }
  if (
    dialogueId !== undefined &&
    meta.dialogueId === undefined &&
    meta.characterId !== undefined &&
    meta.characterId !== target.characterId
  ) {
    dialogueId = undefined
  }
  if (
    name === target.name &&
    level === target.level &&
    characterId === target.characterId &&
    isBoss === (target.is_boss === true) &&
    resistances === target.resistances && immunities === target.immunities &&
    dialogueId === target.dialogue_id
  ) {
    return document
  }
  const next = { ...target }
  if (resistances && Object.keys(resistances).length) next.resistances = { ...resistances }
  else delete next.resistances
  if (immunities?.length) next.immunities = [...immunities]
  else delete next.immunities
  if (name !== undefined) next.name = name
  if (level !== undefined) next.level = level
  if (characterId !== undefined) next.characterId = characterId
  if (dialogueId !== undefined) next.dialogue_id = dialogueId
  else delete next.dialogue_id
  if (isBoss) next.is_boss = true
  else delete next.is_boss
  const units = list.map((unit, i) => (i === index ? next : unit))
  return { ...document, [side]: units }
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
  if (!SIDES.includes(side)) {
    throw fail("side 必须是 playerUnits、enemyUnits 或 npcUnits", "side")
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
function parseUnits(document, terrain, { strict = true, hasReserves = false } = {}) {
  const result = { playerUnits: [], enemyUnits: [], npcUnits: [], occupied: new Map() }
  const { width, height, grid } = terrain
  for (const side of SIDES) {
    const raw = document[side]
    const autoDeploy = side === "playerUnits" && hasReserves && document.deploymentLimit !== undefined
    const required = strict && side !== "npcUnits" && !autoDeploy && !(side === "enemyUnits" && document.mapType === "scene")
    let list
    if (raw === undefined) {
      if (required) throw fail(`"${side}" 为空（双方至少各 1 个单位）`, side)
      list = []
    } else if (!Array.isArray(raw)) {
      throw fail(`"${side}" 必须是数组`, side)
    } else {
      list = raw
    }
    if (required && list.length === 0) {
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
      if (entry.dialogue_id !== undefined && !nonEmptyString(entry.dialogue_id)) {
        throw fail(
          "\"dialogue_id\" 必须是非空字符串（对话组引用；省略即自动匹配）",
          `${side}[${i}].dialogue_id`,
        )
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
      validateDefenses(entry, `${side}[${i}]`)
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
  const terrainReadOnly = requireBlockLayout(document)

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
      if (entry.scale !== undefined && (typeof entry.scale !== "number" || !Number.isFinite(entry.scale) || entry.scale < 0.5 || entry.scale > 4)) {
        throw fail(`buildings 第 ${i + 1} 项的 scale 必须是 0.5..4 的有限数值`, `buildings[${i}].scale`)
      }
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

  if (document.bgm !== undefined && (typeof document.bgm !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(document.bgm))) {
    throw fail("BGM 必须是音轨 ID（字母、数字、下划线或短横线）", "bgm")
  }
  if (document.weather !== undefined && !["clear", "rain", "snow"].includes(document.weather)) {
    throw fail("天气必须是 clear、rain 或 snow", "weather")
  }
  if (document.time_of_day !== undefined && (!isJsonInt(document.time_of_day) || document.time_of_day < 0 || document.time_of_day > 23)) {
    throw fail("time_of_day 必须是 0..23 的整数小时", "time_of_day")
  }

  return { warnings, terrainReadOnly }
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
// （画布整批重建等编辑内核复用，见 canvasResize.mjs。）
export function glyphForTerrain(document, terrain, terrainId) {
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

function validateDefenses({ resistances, immunities }, path) {
  if (resistances !== undefined && (!isPlainObject(resistances) ||
      Object.entries(resistances).some(([key, n]) => !Object.hasOwn(elementLabels, key) || !isJsonInt(n) || n < 0 || n > 100))) {
    throw fail("技能抗性须为已知属性的 0～100 整数", path + ".resistances")
  }
  if (immunities !== undefined && (!Array.isArray(immunities) || new Set(immunities).size !== immunities.length ||
      immunities.some(id => typeof id !== "string" || id === "regen" || !Object.hasOwn(conditionLabels, id)))) {
    throw fail("免疫项须为不重复的负面状态", path + ".immunities")
  }
}
