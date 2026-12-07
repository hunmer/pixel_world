// regionOps.mjs — 地图编辑的区域/笔刷纯函数：几何、快照与整批编辑操作。
// 所有 apply* 均为 EditOperation 形状（document → document）：逐格/逐单位
// 复用 shared/battlefield.mjs 的 setTerrain/placeUnit；任一命令抛错即整笔
// 失败（调用方 useMapEditor.applyEdit 捕获后不落盘、不入撤销栈），因此
// 「一次拖动一条撤销、越界与碰撞不部分落盘」由共享命令的原子语义保证。

import { ensureBlockLayout, placeUnit, setBlockHeight, setTerrain } from "../../../shared/battlefield.mjs"

/** 格子键："x,y"。 */
export function cellKey(x, y) {
  return `${x},${y}`
}

/** 解析格子键；非法输入返回 NaN 坐标（由 setTerrain 的坐标校验兜底拒绝）。 */
export function parseCellKey(key) {
  const text = String(key)
  const comma = text.indexOf(",")
  if (comma <= 0) return { x: Number.NaN, y: Number.NaN }
  return { x: Number(text.slice(0, comma)), y: Number(text.slice(comma + 1)) }
}

/** 保持首次出现顺序的去重。 */
export function dedupeCellKeys(keys) {
  const seen = new Set()
  const out = []
  for (const key of keys) {
    if (seen.has(key)) continue
    seen.add(key)
    out.push(key)
  }
  return out
}

/** 任意两角 → 归一化矩形（x/y 为左上角，width/height ≥ 1）。 */
export function normalizeRect(a, b) {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, width: Math.abs(a.x - b.x) + 1, height: Math.abs(a.y - b.y) + 1 }
}

/** 矩形内全部格子，行主序（y 外 x 内）。 */
export function rectCells(rect) {
  const cells = []
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      cells.push({ x, y })
    }
  }
  return cells
}

/** 矩形内全部格子键（行主序）。 */
export function rectCellKeys(rect) {
  return rectCells(rect).map((cell) => cellKey(cell.x, cell.y))
}

/** 矩形是否完整落在 width×height 网格内（越界则调用方应整笔拒绝）。 */
export function rectWithinGrid(rect, width, height) {
  return (
    Number.isInteger(rect.x) &&
    Number.isInteger(rect.y) &&
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.width <= width &&
    rect.y + rect.height <= height
  )
}

/** 矩形是否包含格子 (x, y)。 */
export function rectContains(rect, x, y) {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height
}

/**
 * 抓取矩形区域快照：地形矩阵 + 区域内单位的相对坐标。
 * 无 classId 的单位（文档缺少 class 字段的异常条目）被跳过——placeUnit
 * 要求非空 classId，跳过保证粘贴整笔不被异常条目破坏。
 */
export function snapshotRegion({ grid, units, rect, standLevels }) {
  const terrain = []
  const levels = typeof standLevels === "function" ? [] : null
  for (let dy = 0; dy < rect.height; dy++) {
    const row = []
    const levelRow = []
    for (let dx = 0; dx < rect.width; dx++) {
      row.push(grid[rect.y + dy][rect.x + dx])
      if (levels) levelRow.push(standLevels(rect.x + dx, rect.y + dy))
    }
    terrain.push(row)
    if (levels) levels.push(levelRow)
  }
  const snapped = []
  for (const unit of units) {
    if (typeof unit.classId !== "string" || unit.classId === "") continue
    if (!rectContains(rect, unit.x, unit.y)) continue
    snapped.push({ side: unit.side, classId: unit.classId, dx: unit.x - rect.x, dy: unit.y - rect.y })
  }
  const result = { width: rect.width, height: rect.height, terrain, units: snapped }
  if (levels) result.z = levels
  return result
}

/**
 * 笔刷/填充共用：按 keys 顺序逐格 setTerrain。
 * 不可变累积：任何一格越界/只读/未知地形抛错时，原 document 保持不变。
 * 全部格子地形未变化时返回原引用（applyEdit 视为 no-op）。
 */
export function applyTerrainStroke(document, keys, terrainId) {
  let next = document
  for (const key of keys) {
    const { x, y } = parseCellKey(key)
    next = setTerrain(next, x, y, terrainId)
  }
  return next
}

/**
 * 把区域快照粘贴到 (targetX, targetY)（快照左上角对齐）：
 * 先地形逐格 setTerrain，再按快照顺序逐单位 placeUnit。
 * 目标越界或任一单位落点被占用（碰撞）时抛错，原 document 保持不变。
 * options.includeTerrain / options.includeUnits 默认 true。
 */
export function applyRegionPaste(document, snapshot, targetX, targetY, options) {
  const includeTerrain = !options || options.includeTerrain !== false
  const includeUnits = !options || options.includeUnits !== false
  const includeHeights = !options || options.includeHeights !== false
  let next = document
  if (includeTerrain) {
    for (let dy = 0; dy < snapshot.height; dy++) {
      for (let dx = 0; dx < snapshot.width; dx++) {
        const terrainId = snapshot.terrain[dy][dx]
        if (typeof terrainId === "string" && terrainId !== "") {
          next = setTerrain(next, targetX + dx, targetY + dy, terrainId)
        }
      }
    }
  }
  if (includeHeights && snapshot.z) {
    // 高度粘贴：隐式地图先升级为显式布局，再逐格写 z（整笔原子）。
    next = ensureBlockLayout(next)
    for (let dy = 0; dy < snapshot.height; dy++) {
      for (let dx = 0; dx < snapshot.width; dx++) {
        next = setBlockHeight(next, targetX + dx, targetY + dy, snapshot.z[dy][dx])
      }
    }
  }
  if (includeUnits) {
    for (const unit of snapshot.units) {
      next = placeUnit(next, unit.side, unit.classId, targetX + unit.dx, targetY + unit.dy)
    }
  }
  return next
}
