// paintOps.mjs — 地图编辑器笔刷/替换/清空/调尺寸内核。
// 编辑操作均为纯函数，地形匹配按地形 ID 处理自定义图例。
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
export const MAP_DEFAULT_WIDTH = 12
export const MAP_DEFAULT_HEIGHT = 9

const SIDES = ["playerUnits", "enemyUnits"]

// ---------------------------------------------------------------------------
// 内部小工具
// ---------------------------------------------------------------------------

function normalizeSize(value, fallback) {
  const n = Math.trunc(Number(value))
  return Number.isFinite(n) ? Math.max(1, n) : fallback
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
 * 扩出格 default_z）。宽高至少为 MAP_MIN_SIZE。
 * options.footprints：{ [assetId]: {w, h} }（UI 从项目素材库构建，缺失 1×1）。
 */
export function resizeDocument(document, width, height, options = {}) {
  const w = Math.max(MAP_MIN_SIZE, normalizeSize(width, MAP_DEFAULT_WIDTH))
  const h = Math.max(MAP_MIN_SIZE, normalizeSize(height, MAP_DEFAULT_HEIGHT))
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
    const oldCells = new Map()
    if (Array.isArray(oldLayout.cells)) {
      for (const entry of oldLayout.cells) {
        if (isLayoutObject(entry) && Number.isInteger(entry.x) && Number.isInteger(entry.y)) {
          oldCells.set(`${entry.x},${entry.y}`, entry)
        }
      }
    }
    const cells = []
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const entry = x < shape.width && y < shape.height ? oldCells.get(`${x},${y}`) : undefined
        const z = Number.isInteger(entry?.z) ? entry.z : oldDefault
        cells.push(entry?.empty === true ? { x, y, z, empty: true } : { x, y, z })
      }
    }
    next.block_layout = { version: 1, default_z: oldDefault, cells }
  }

  return next
}
