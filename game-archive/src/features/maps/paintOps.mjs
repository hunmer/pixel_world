// paintOps.mjs — 地图编辑器笔刷/生成/替换/清空/调尺寸内核。
// 移植自 scripts/editor/map_editor_paint_ops.gd（洪水填充、区域体积填充、
// 条件替换）、scripts/editor/battlefield_doc.gd（generate/resize）与
// scripts/editor/region_clipboard.gd（clear_rect）。全部纯函数
// （document → 结果对象）：不可变累积、整笔原子，任何一步抛错时输入
// document 保持原引用（调用方 useMapEditor.applyEdit 捕获后不落盘）。
// 与 Godot 的两处有意偏差（均在 docs/plans/map_editor_ts_port.md 记录）：
//   1) 生成 RNG 用 FNV-1a + mulberry32（JS 端确定性）；跨引擎不要求同图，
//      契约是「同 seed + 同尺寸 → 同地图」（工具内自洽）。
//   2) 地形匹配按地形 ID 而非图例字符（自定义图例多字形下语义更稳）。
// 编辑器内核统一解锁显式 block_layout 的地形编辑（setTerrain 的
// allowWithBlockLayout）；高度仍为显式覆盖，两口径不混用。

import {
  BattlefieldError,
  BLOCK_LAYOUT_MAX_Z,
  BLOCK_LAYOUT_MIN_Z,
  TERRAIN_STAND_LEVELS,
  ensureBlockLayout,
  setBlockHeight,
  setTerrain,
  setTileOverride,
  terrainGrid,
} from "../../../shared/battlefield.mjs"

export const MAP_MIN_SIZE = 4
export const MAP_MAX_SIZE = 40
export const MAP_DEFAULT_WIDTH = 12
export const MAP_DEFAULT_HEIGHT = 9

// 地形 → 主图例字符（battlefield_doc.gd TERRAIN_GLYPH 同表）。生成器输出
// 始终用默认图例（不读文档 legend），与 Godot generate 的 rows 口径一致。
const TERRAIN_GLYPH = {
  plain: ".",
  forest: "f",
  mountain: "m",
  water: "w",
  fort: "F",
  village: "v",
  wall: "#",
  sand: "s",
  snow: "S",
  grass: "g",
  rocky: "r",
}

const SIDES = ["playerUnits", "enemyUnits"]

// ---------------------------------------------------------------------------
// 内部小工具
// ---------------------------------------------------------------------------

function hashSeed(seed) {
  let h = 0x811c9dc5
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

function mulberry32(a) {
  return function next() {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randiRange(next, lo, hi) {
  return lo + Math.floor(next() * (hi - lo + 1))
}

function normalizeSize(value, fallback) {
  const n = Math.trunc(Number(value))
  return Number.isFinite(n) ? Math.max(1, n) : fallback
}

function clampSize(value, fallback) {
  return Math.min(MAP_MAX_SIZE, Math.max(MAP_MIN_SIZE, normalizeSize(value, fallback)))
}

function clampZ(value) {
  return Math.min(BLOCK_LAYOUT_MAX_Z, Math.max(BLOCK_LAYOUT_MIN_Z, value))
}

function rectContains(rect, x, y) {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height
}

function isLayoutObject(value) {
  return value !== undefined && value !== null && typeof value === "object" && !Array.isArray(value)
}

function overrideAt(document, x, y) {
  const overrides = document.tile_overrides
  if (!isLayoutObject(overrides)) return ""
  const entry = overrides[`${x},${y}`]
  if (!isLayoutObject(entry)) return ""
  const value = entry.asset_id
  return typeof value === "string" ? value : ""
}

function hasAnyOverride(document) {
  return isLayoutObject(document.tile_overrides) && Object.keys(document.tile_overrides).length > 0
}

// 显式布局格 z（缺格回 default_z）；隐式地图回地形站立层。
function zAt(document, x, y, grid) {
  const layout = document.block_layout
  if (isLayoutObject(layout)) {
    const defaultZ = Number.isInteger(layout.default_z) ? layout.default_z : 0
    const cells = Array.isArray(layout.cells) ? layout.cells : []
    for (const entry of cells) {
      if (isLayoutObject(entry) && entry.x === x && entry.y === y) {
        return Number.isInteger(entry.z) ? entry.z : defaultZ
      }
    }
    return defaultZ
  }
  return TERRAIN_STAND_LEVELS[grid[y][x]] ?? TERRAIN_STAND_LEVELS.plain
}

function stripField(document, field) {
  const next = { ...document }
  delete next[field]
  return next
}

// 建筑占用格（battlefield.mjs buildingOccupiedCells 同口径）：footprint 缺省
// 1×1；奇数 rotation 宽高互换。纯派生，不裁界不查重叠。
function buildingCells(entry, footprints) {
  const footprint = (footprints && footprints[entry.asset_id]) || { w: 1, h: 1 }
  const rotation = Number.isInteger(entry.rotation) ? entry.rotation : 0
  const w = rotation % 2 === 1 ? footprint.h : footprint.w
  const h = rotation % 2 === 1 ? footprint.w : footprint.h
  const cells = []
  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) cells.push([entry.x + dx, entry.y + dy])
  }
  return cells
}

// ---------------------------------------------------------------------------
// 种子生成（battlefield_doc.gd generate 同构）
// ---------------------------------------------------------------------------

/**
 * 种子地形生成：同 seed + 同尺寸 → 完全相同的地图（确定性）。
 * 布局策略与 Godot 一致：平原基底 + 2~3 片水域 blob（随机游走扩张）+
 * 2~3 条山脊（随机方向线段）+ 3~5 个森林簇（只长在平原上）+ 1~2 个村庄、
 * 0~2 个要塞（只落在平原上）。输出 { width, height, rows }（默认图例），
 * 不带单位（Godot generate 同款：单位清空，由调用方提示补员）。
 */
export function generateBattlefieldDocument({ seed = "", width = MAP_DEFAULT_WIDTH, height = MAP_DEFAULT_HEIGHT } = {}) {
  const w = normalizeSize(width, MAP_DEFAULT_WIDTH)
  const h = normalizeSize(height, MAP_DEFAULT_HEIGHT)
  const next = mulberry32(hashSeed(String(seed)))
  const grid = []
  for (let y = 0; y < h; y += 1) grid.push(new Array(w).fill("plain"))
  const inb = (x, y) => x >= 0 && y >= 0 && x < w && y < h

  const waterBlobs = randiRange(next, 2, 3)
  for (let i = 0; i < waterBlobs; i += 1) {
    let cx = w > 2 ? randiRange(next, 1, w - 2) : randiRange(next, 0, w - 1)
    let cy = h > 2 ? randiRange(next, 1, h - 2) : randiRange(next, 0, h - 1)
    const steps = randiRange(next, 4, 8)
    for (let j = 0; j < steps; j += 1) {
      if (inb(cx, cy)) grid[cy][cx] = "water"
      cx = Math.min(w - 1, Math.max(0, cx + randiRange(next, -1, 1)))
      cy = Math.min(h - 1, Math.max(0, cy + randiRange(next, -1, 1)))
    }
    if (inb(cx, cy)) grid[cy][cx] = "water"
  }

  const ridges = randiRange(next, 2, 3)
  for (let i = 0; i < ridges; i += 1) {
    let x = randiRange(next, 0, w - 1)
    let y = randiRange(next, 0, h - 1)
    const len = randiRange(next, 3, 6)
    const dx = randiRange(next, -1, 1)
    const dy = dx !== 0 ? 0 : next() > 0.5 ? 1 : -1
    for (let j = 0; j < len; j += 1) {
      if (inb(x, y)) grid[y][x] = "mountain"
      x += dx
      y += dy
      if (dx === 0 && dy === 0) break
    }
  }

  const forests = randiRange(next, 3, 5)
  for (let i = 0; i < forests; i += 1) {
    let fx = randiRange(next, 0, w - 1)
    let fy = randiRange(next, 0, h - 1)
    const steps = randiRange(next, 2, 5)
    for (let j = 0; j < steps; j += 1) {
      if (inb(fx, fy) && grid[fy][fx] === "plain") grid[fy][fx] = "forest"
      fx = Math.min(w - 1, Math.max(0, fx + randiRange(next, -1, 1)))
      fy = Math.min(h - 1, Math.max(0, fy + randiRange(next, -1, 1)))
    }
  }

  const villages = randiRange(next, 1, 2)
  for (let i = 0; i < villages; i += 1) {
    const vx = randiRange(next, 0, w - 1)
    const vy = randiRange(next, 0, h - 1)
    if (grid[vy][vx] === "plain") grid[vy][vx] = "village"
  }
  const forts = randiRange(next, 0, 2)
  for (let i = 0; i < forts; i += 1) {
    const fx = randiRange(next, 0, w - 1)
    const fy = randiRange(next, 0, h - 1)
    if (grid[fy][fx] === "plain") grid[fy][fx] = "fort"
  }

  const rows = grid.map((row) => row.map((terrainId) => TERRAIN_GLYPH[terrainId] ?? ".").join(""))
  return { width: w, height: h, rows }
}

// ---------------------------------------------------------------------------
// 洪水填充（map_editor_paint_ops.gd flood_fill_* 同构）
// ---------------------------------------------------------------------------

/**
 * 地形洪水填充：从 (x,y) 出发按「同地形」四连通扩散，整体改为 terrainId；
 * 填充经过的格一并清地块覆盖（覆盖优先于内置地形渲染，不清则看不见填充）。
 * 越界 / 起点地形即目标且文档无任何覆盖 → no-op（count 0、原引用）。
 * 返回 { document, count }。
 */
export function floodFillTerrain(document, x, y, terrainId) {
  const shape = terrainGrid(document)
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= shape.width || y >= shape.height) {
    return { document, count: 0 }
  }
  const from = shape.grid[y][x]
  const clearOverrides = hasAnyOverride(document)
  if (from === terrainId && !clearOverrides) return { document, count: 0 }
  const seen = new Set([`${x},${y}`])
  const stack = [{ x, y }]
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]
  while (stack.length > 0) {
    const cell = stack.pop()
    for (const [dx, dy] of dirs) {
      const nx = cell.x + dx
      const ny = cell.y + dy
      if (nx < 0 || ny < 0 || nx >= shape.width || ny >= shape.height) continue
      const key = `${nx},${ny}`
      if (seen.has(key) || shape.grid[ny][nx] !== from) continue
      seen.add(key)
      stack.push({ x: nx, y: ny })
    }
  }
  let next = document
  for (const key of seen) {
    const comma = key.indexOf(",")
    const cx = Number(key.slice(0, comma))
    const cy = Number(key.slice(comma + 1))
    next = setTerrain(next, cx, cy, terrainId, { allowWithBlockLayout: true })
    if (clearOverrides) next = setTileOverride(next, cx, cy, null)
  }
  return { document: next, count: seen.size }
}

/**
 * 素材洪水填充：按「同地形 + 同现有覆盖」四连通扩散，整体替换为素材方块，
 * 只写 tile_overrides、不动 rows。空 id / 越界 / 起点已是目标 → no-op。
 * 返回 { document, count }。
 */
export function floodFillAsset(document, x, y, assetId) {
  if (typeof assetId !== "string" || assetId === "") return { document, count: 0 }
  const shape = terrainGrid(document)
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= shape.width || y >= shape.height) {
    return { document, count: 0 }
  }
  if (overrideAt(document, x, y) === assetId) return { document, count: 0 }
  const fromTerrain = shape.grid[y][x]
  const fromOverride = overrideAt(document, x, y)
  const seen = new Set([`${x},${y}`])
  const stack = [{ x, y }]
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]
  while (stack.length > 0) {
    const cell = stack.pop()
    for (const [dx, dy] of dirs) {
      const nx = cell.x + dx
      const ny = cell.y + dy
      if (nx < 0 || ny < 0 || nx >= shape.width || ny >= shape.height) continue
      const key = `${nx},${ny}`
      if (seen.has(key)) continue
      if (shape.grid[ny][nx] !== fromTerrain || overrideAt(document, nx, ny) !== fromOverride) continue
      seen.add(key)
      stack.push({ x: nx, y: ny })
    }
  }
  let next = document
  for (const key of seen) {
    const comma = key.indexOf(",")
    const cx = Number(key.slice(0, comma))
    const cy = Number(key.slice(comma + 1))
    next = setTileOverride(next, cx, cy, assetId)
  }
  return { document: next, count: seen.size }
}

// ---------------------------------------------------------------------------
// 区域（体积）填充（fill_region 同构）
// ---------------------------------------------------------------------------

/**
 * 区域填充：矩形内每格应用选择器内容——内置地形写地形并清地块覆盖；素材
 * 方块（kind "asset"）写 tile_overrides 不动地形。立体选择（zLow !== zHigh）
 * = 体积填充语义：全 footprint 填充且每列顶面统一找平至 zHi（单块列模型，
 * 「填充整个选择范围」而不是只刷表层）；同高（平面）选择不动高度。
 * 返回 { document, count, leveled, volume, zHi }；count 为界内填充格数。
 */
export function fillRegion(document, rect, options = {}) {
  let kind = options.kind === "asset" ? "asset" : "terrain"
  let id = typeof options.id === "string" ? options.id : ""
  if (id === "") {
    kind = "terrain"
    id = "plain"
  }
  const zLow = Number.isInteger(options.zLow) ? options.zLow : 0
  const zHigh = Number.isInteger(options.zHigh) ? options.zHigh : 0
  const volume = zLow !== zHigh
  const zHi = Math.max(zLow, zHigh)
  const shape = terrainGrid(document)
  let next = volume ? ensureBlockLayout(document) : document
  let leveled = 0
  let count = 0
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      if (x < 0 || y < 0 || x >= shape.width || y >= shape.height) continue
      if (volume && zAt(next, x, y, shape.grid) !== zHi) {
        next = setBlockHeight(next, x, y, zHi)
        leveled += 1
      }
      if (kind === "asset") {
        next = setTileOverride(next, x, y, id)
      } else {
        next = setTerrain(next, x, y, id, { allowWithBlockLayout: true })
        next = setTileOverride(next, x, y, null)
      }
      count += 1
    }
  }
  return { document: next, count, leveled, volume, zHi }
}

// ---------------------------------------------------------------------------
// 条件替换（match_cells / write_cells 同构）
// ---------------------------------------------------------------------------

/**
 * 条件替换·匹配（只读）：terrain 源只匹配「无地块覆盖且地形相同」的格；
 * asset 源只匹配覆盖 id 相同的格。cells 为候选格数组（区域格或全图格），
 * 越界格跳过。返回命中格数组。
 */
export function matchCells(document, cells, sourceKind, sourceValue) {
  const shape = terrainGrid(document)
  const kind = sourceKind === "asset" ? "asset" : "terrain"
  const matched = []
  for (const cell of cells) {
    if (!cell || !Number.isInteger(cell.x) || !Number.isInteger(cell.y)) continue
    if (cell.x < 0 || cell.y < 0 || cell.x >= shape.width || cell.y >= shape.height) continue
    const override = overrideAt(document, cell.x, cell.y)
    if (kind === "asset") {
      if (override === sourceValue) matched.push({ x: cell.x, y: cell.y })
    } else if (override === "" && shape.grid[cell.y][cell.x] === sourceValue) {
      matched.push({ x: cell.x, y: cell.y })
    }
  }
  return matched
}

/**
 * 条件替换·写入：对命中格写目标（高度一律不动）。terrain 目标写地形并清
 * 地块覆盖；asset 目标写覆盖不动地形。返回 { document, count }。
 */
export function writeCells(document, matched, destKind, destValue) {
  const kind = destKind === "asset" ? "asset" : "terrain"
  let next = document
  for (const cell of matched) {
    if (kind === "asset") {
      next = setTileOverride(next, cell.x, cell.y, destValue)
    } else {
      next = setTerrain(next, cell.x, cell.y, destValue, { allowWithBlockLayout: true })
      next = setTileOverride(next, cell.x, cell.y, null)
    }
  }
  return { document: next, count: matched.length }
}

// ---------------------------------------------------------------------------
// 区域清空（region_clipboard.gd clear_rect 同构）
// ---------------------------------------------------------------------------

/**
 * 清空区域：地形回平原、显式布局高度回 default_z、清地块覆盖并删除区域内
 * 的植物与单位（建筑不动——Godot 同口径，占用建筑需先手动移除）。区域越界
 * 整笔拒绝（BattlefieldError）。返回 { document, count }。
 * options.includeUnits / options.includeProps 默认 true。
 */
export function clearRegion(document, rect, options = {}) {
  const includeUnits = options.includeUnits !== false
  const includeProps = options.includeProps !== false
  const shape = terrainGrid(document)
  if (
    !Number.isInteger(rect.x) ||
    !Number.isInteger(rect.y) ||
    rect.x < 0 ||
    rect.y < 0 ||
    rect.x + rect.width > shape.width ||
    rect.y + rect.height > shape.height
  ) {
    throw new BattlefieldError(
      `区域越界：(${rect.x},${rect.y}) 起 ${rect.width}×${rect.height}，地图 ${shape.width}×${shape.height}`,
      "region",
    )
  }
  const hasLayout = isLayoutObject(document.block_layout)
  const defaultZ = hasLayout && Number.isInteger(document.block_layout.default_z)
    ? clampZ(document.block_layout.default_z)
    : 0
  let next = document
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      next = setTerrain(next, x, y, "plain", { allowWithBlockLayout: true })
      if (hasLayout) next = setBlockHeight(next, x, y, defaultZ)
      next = setTileOverride(next, x, y, null)
    }
  }
  if (includeProps && Array.isArray(next.props)) {
    const kept = next.props.filter(
      (prop) => !(isLayoutObject(prop) && rectContains(rect, prop.x, prop.y)),
    )
    if (kept.length === 0) next = stripField(next, "props")
    else if (kept.length !== next.props.length) next = { ...next, props: kept }
  }
  if (includeUnits) {
    for (const side of SIDES) {
      if (!Array.isArray(next[side])) continue
      const kept = next[side].filter(
        (unit) => !(isLayoutObject(unit) && rectContains(rect, unit.x, unit.y)),
      )
      if (kept.length !== next[side].length) next = { ...next, [side]: kept }
    }
  }
  return { document: next, count: rect.width * rect.height }
}

// ---------------------------------------------------------------------------
// 调尺寸（battlefield_doc.gd resize 同构）
// ---------------------------------------------------------------------------

/**
 * 调整地图尺寸：保留左上交集，扩出区域补平原；越界单位/植物/地块覆盖剔除
 * （缺坐标的异常条目原样保留，交给加载器校验）；建筑整栋保留或剔除（占用格
 * 全部落在新界内才保留，不静默切碎）；显式 block_layout 重建（交集 z 原样、
 * 扩出格 default_z）。尺寸夹取 4..40（Godot MIN_SIZE/MAX_SIZE 同口径）。
 * options.footprints：{ [assetId]: {w, h} }（UI 从项目素材库构建，缺失 1×1）。
 */
export function resizeDocument(document, width, height, options = {}) {
  const w = clampSize(width, MAP_DEFAULT_WIDTH)
  const h = clampSize(height, MAP_DEFAULT_HEIGHT)
  const shape = terrainGrid(document)
  const oldLayout = document.block_layout
  const layoutIsObject = isLayoutObject(oldLayout)
  if (oldLayout !== undefined && !layoutIsObject) {
    throw new BattlefieldError("\"block_layout\" 必须是对象（布局细则由 Godot 加载器校验）", "block_layout")
  }

  let next = { ...document }
  delete next.block_layout
  const padded = []

  if (shape.shape === "rows") {
    const rows = []
    for (let y = 0; y < h; y += 1) {
      const src = y < shape.height ? document.rows[y] : ""
      let row
      if (src.length >= w) {
        row = src.slice(0, w)
      } else {
        row = src + ".".repeat(w - src.length)
        for (let x = src.length; x < w; x += 1) padded.push({ x, y })
      }
      rows.push(row)
    }
    next.rows = rows
  } else if (shape.shape === "map-array") {
    const map = []
    for (let y = 0; y < h; y += 1) {
      const src = y < shape.height ? document.map[y] : null
      if (src === null) map.push(new Array(w).fill("plain"))
      else if (src.length >= w) map.push(src.slice(0, w))
      else map.push(src.concat(new Array(w - src.length).fill("plain")))
    }
    next.map = map
  } else {
    // map-string：按空格分词截断/补 "plain"，重新以单空格连接（保留逻辑
    // 地形；原行内多余空白会被规范化，属可接受的显示层差异）。
    const map = []
    for (let y = 0; y < h; y += 1) {
      const src = y < shape.height ? document.map[y] : null
      if (src === null) {
        map.push(new Array(w).fill("plain").join(" "))
        continue
      }
      const tokens = String(src).split(/\s+/).filter((token) => token !== "")
      const rowTokens = tokens.length >= w ? tokens.slice(0, w) : tokens.concat(new Array(w - tokens.length).fill("plain"))
      map.push(rowTokens.join(" "))
    }
    next.map = map
  }
  if (next.width !== undefined) next.width = w
  if (next.height !== undefined) next.height = h

  // rows 形状的补出格子按文档图例修正为平原（自定义图例下 "." 未必是平原）
  for (const cell of padded) next = setTerrain(next, cell.x, cell.y, "plain")

  for (const side of SIDES) {
    if (!Array.isArray(next[side])) continue
    const kept = next[side].filter((unit) => {
      if (!isLayoutObject(unit)) return true
      if (Number.isInteger(unit.x) && unit.x >= w) return false
      if (Number.isInteger(unit.y) && unit.y >= h) return false
      return true
    })
    if (kept.length !== next[side].length) next = { ...next, [side]: kept }
  }
  if (Array.isArray(next.props)) {
    const kept = next.props.filter((prop) => {
      if (!isLayoutObject(prop)) return true
      if (Number.isInteger(prop.x) && prop.x >= w) return false
      if (Number.isInteger(prop.y) && prop.y >= h) return false
      return true
    })
    if (kept.length === 0) next = stripField(next, "props")
    else if (kept.length !== next.props.length) next = { ...next, props: kept }
  }

  if (isLayoutObject(next.tile_overrides)) {
    const kept = {}
    for (const [key, value] of Object.entries(next.tile_overrides)) {
      const comma = key.indexOf(",")
      const kx = Number(key.slice(0, comma))
      const ky = Number(key.slice(comma + 1))
      if (comma <= 0 || !Number.isInteger(kx) || !Number.isInteger(ky)) continue
      if (kx >= 0 && ky >= 0 && kx < w && ky < h) kept[key] = value
    }
    if (Object.keys(kept).length === 0) next = stripField(next, "tile_overrides")
    else next.tile_overrides = kept
  }

  if (Array.isArray(next.buildings)) {
    const footprints = isLayoutObject(options.footprints) ? options.footprints : {}
    const kept = next.buildings.filter((entry) => {
      if (!isLayoutObject(entry)) return true
      return buildingCells(entry, footprints).every(([cx, cy]) => cx >= 0 && cy >= 0 && cx < w && cy < h)
    })
    if (kept.length === 0) next = stripField(next, "buildings")
    else if (kept.length !== next.buildings.length) next = { ...next, buildings: kept }
  }

  if (layoutIsObject) {
    const oldDefault = clampZ(Number.isInteger(oldLayout.default_z) ? oldLayout.default_z : 0)
    const oldZ = new Map()
    if (Array.isArray(oldLayout.cells)) {
      for (const entry of oldLayout.cells) {
        if (isLayoutObject(entry) && Number.isInteger(entry.x) && Number.isInteger(entry.y)) {
          oldZ.set(`${entry.x},${entry.y}`, Number.isInteger(entry.z) ? entry.z : oldDefault)
        }
      }
    }
    const cells = []
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const z = x < shape.width && y < shape.height ? oldZ.get(`${x},${y}`) ?? oldDefault : oldDefault
        cells.push({ x, y, z })
      }
    }
    next.block_layout = { version: 1, default_z: oldDefault, cells }
  }

  return next
}
