// regionOps.mjs — 地图编辑的区域/笔刷纯函数：几何、快照与整批编辑操作。
// 所有 apply* 均为不可变累积（document → 结果对象）：任一命令抛错即整笔
// 失败（调用方 useMapEditor.applyEdit 捕获后不落盘、不入撤销栈），因此
// 「一次拖动一条撤销、越界不部分落盘」由共享命令的原子语义保证。
// 粘贴/移动的实体语义移植自 scripts/editor/region_clipboard.gd（write 的
// 目标旧实体先删、单位落不可站地形丢弃计数）；区域移动另处理原始植物条目和完整建筑。

import {
  BattlefieldError,
  BLOCK_LAYOUT_MAX_Z,
  BLOCK_LAYOUT_MIN_Z,
  TERRAIN_STAND_LEVELS,
  buildingOccupiedCells,
  clearBlockCell,
  ensureBlockLayout,
  isBlockCellEmpty,
  isStandableTerrain,
  placeBuilding,
  placeProp,
  removeBuilding,
  removeProp,
  scaledBuildingFootprint,
  setBlockHeight,
  setTerrain,
  setTileOverride,
  terrainGrid,
  terrainStandLevel,
} from "../../../shared/battlefield.mjs"
import { standLevelAt } from "./isoProjection.mjs"
import { clearRegion, writeCells } from "./paintOps.mjs"

const SIDES = ["playerUnits", "enemyUnits", "npcUnits"]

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

/** 方形笔刷范围，偶数尺寸多出的一格落在右下侧。 */
export function brushRect(x, y, size) {
  const offset = Math.floor((size - 1) / 2)
  return { x: x - offset, y: y - offset, width: size, height: size }
}

export function brushCellKeys(grid, x, y, size) {
  return rectCells(brushRect(x, y, size))
    .filter((cell) => grid[cell.y]?.[cell.x] !== undefined)
    .map((cell) => cellKey(cell.x, cell.y))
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

function isPlainObject(value) {
  return value !== undefined && value !== null && typeof value === "object" && !Array.isArray(value)
}

function stripField(document, field) {
  const next = { ...document }
  delete next[field]
  return next
}

function sceneryFootprintsByCell(document, grid, { buildingFootprints, plantFootprints }) {
  const byCell = new Map()
  function add(cells) {
    const footprint = cells.filter(([x, y]) => grid[y]?.[x] !== undefined).map(([x, y]) => cellKey(x, y))
    if (footprint.length < 2) return
    for (const key of footprint) {
      if (!byCell.has(key)) byCell.set(key, [])
      byCell.get(key).push(footprint)
    }
  }
  for (const building of Array.isArray(document.buildings) ? document.buildings : []) {
    if (isPlainObject(building) && Number.isInteger(building.x) && Number.isInteger(building.y)) {
      add(buildingOccupiedCells(building, buildingFootprints))
    }
  }
  for (const plant of Array.isArray(document.props) ? document.props : []) {
    if (isPlainObject(plant) && Number.isInteger(plant.x) && Number.isInteger(plant.y)) {
      const { w, h } = plantFootprints?.[plant.asset_id] ?? { w: 1, h: 1 }
      add(rectCells({ x: plant.x, y: plant.y, width: w, height: h }).map(({ x, y }) => [x, y]))
    }
  }
  return byCell
}

/** 占地重叠的景物同步升降，任一格到界则整片停止。 */
export function applyHeightStroke(document, keys, delta, footprints = {}) {
  return editHeights(document, keys, delta, footprints, false)
}

// 平移后在目标占地升降，整组选用同一个可行偏移，保留各格高差。
export function applyMoveHeight(document, rect, ids, delta, footprints) {
  if (!delta) return document
  const selected = new Set(ids)
  const keys = ids
    ? document.buildings.filter((item) => selected.has(item.instance_id)).map(({ x, y }) => cellKey(x, y))
    : rectCellKeys(rect)
  return editHeights(document, keys, delta, footprints, true)
}

function editHeights(document, keys, delta, footprints, together) {
  if (keys.length === 0) return document
  const { grid } = terrainGrid(document)
  const footprintsByCell = sceneryFootprintsByCell(document, grid, footprints)
  const visited = new Set()
  const visitedFootprints = new Set()
  let next = document
  for (const key of keys) {
    if (visited.has(key)) continue
    const group = new Set(together ? keys : [key])
    // 遍历时加入重叠占地，直到整片需要同步升降的格子都被收集。
    for (const member of group) {
      for (const footprint of footprintsByCell.get(member) ?? []) {
        if (visitedFootprints.has(footprint)) continue
        visitedFootprints.add(footprint)
        for (const cell of footprint) group.add(cell)
      }
    }
    const targets = Array.from(group, (member) => {
      visited.add(member)
      const { x, y } = parseCellKey(member)
      if (grid[y]?.[x] === undefined) {
        throw new BattlefieldError(`坐标越界: (${x},${y})`, "block_layout")
      }
      return { x, y, z: standLevelAt(grid, document.block_layout, x, y) }
    })
    let offset = delta
    for (const { z } of targets) offset = Math.max(BLOCK_LAYOUT_MIN_Z - z, Math.min(BLOCK_LAYOUT_MAX_Z - z, offset))
    if (!offset) continue
    for (const { x, y, z } of targets) next = setBlockHeight(ensureBlockLayout(next), x, y, z + offset)
  }
  return next
}

/** 文档单位扁平视图（供快照抓取；跳过缺 class/坐标的异常条目）。 */
function documentUnitsOf(document) {
  const units = []
  for (const side of SIDES) {
    const list = Array.isArray(document[side]) ? document[side] : []
    for (const entry of list) {
      if (!isPlainObject(entry)) continue
      if (!Number.isInteger(entry.x) || !Number.isInteger(entry.y)) continue
      const classId =
        typeof entry.class === "string" && entry.class !== ""
          ? entry.class
          : typeof entry.classId === "string" && entry.classId !== ""
            ? entry.classId
            : ""
      if (classId === "") continue
      units.push({
        side,
        x: entry.x,
        y: entry.y,
        classId,
        level: Number.isInteger(entry.level) ? entry.level : undefined,
        name: typeof entry.name === "string" ? entry.name : undefined,
        assetId: entry.asset_id,
        characterId: typeof entry.characterId === "string" ? entry.characterId : undefined,
        ...(entry.resistances && { resistances: entry.resistances }),
        ...(entry.immunities && { immunities: entry.immunities }),
        isBoss: entry.is_boss === true,
      })
    }
  }
  return units
}

/**
 * 抓取矩形区域快照（region_clipboard.gd extract 同构，五层）：
 * - terrain[][]：地形矩阵；
 * - z[][]（传 standLevels 函数时）：高度矩阵；
 * - tileOverrides{"dx,dy": assetId}（传 document 时）：地块覆盖层；
 * - props[{dx, dy, assetId}]（传 document 时）：植物（texture 旧条目没有
 *   TS 摆放 API，跳过）；
 * - units[{side, classId, dx, dy, level?, name?, characterId?, isBoss?}]。
 * 无 classId 的单位（文档缺 class 字段的异常条目）被跳过——placeUnit 要求
 * 非空 classId，跳过保证粘贴整笔不被异常条目破坏。
 */
export function snapshotRegion({ grid, units, rect, standLevels, document }) {
  const terrain = []
  const levels = typeof standLevels === "function" ? [] : null
  const emptyCells = []
  for (let dy = 0; dy < rect.height; dy++) {
    const row = []
    const levelRow = []
    for (let dx = 0; dx < rect.width; dx++) {
      const x = rect.x + dx
      const y = rect.y + dy
      row.push(grid[y][x])
      if (levels) levelRow.push(standLevels(x, y))
      if (isBlockCellEmpty(document?.block_layout, x, y)) emptyCells.push(cellKey(dx, dy))
    }
    terrain.push(row)
    if (levels) levels.push(levelRow)
  }
  const snapped = []
  for (const unit of units) {
    if (typeof unit.classId !== "string" || unit.classId === "") continue
    if (!rectContains(rect, unit.x, unit.y)) continue
    const entry = { side: unit.side, classId: unit.classId, dx: unit.x - rect.x, dy: unit.y - rect.y }
    if (Number.isInteger(unit.level)) entry.level = unit.level
    if (typeof unit.name === "string" && unit.name !== "") entry.name = unit.name
    if (typeof unit.characterId === "string" && unit.characterId !== "") entry.characterId = unit.characterId
    if (unit.assetId) entry.assetId = unit.assetId
    if (unit.resistances) entry.resistances = { ...unit.resistances }
    if (unit.immunities) entry.immunities = [...unit.immunities]
    if (unit.isBoss === true) entry.isBoss = true
    snapped.push(entry)
  }
  const result = { width: rect.width, height: rect.height, terrain, units: snapped }
  if (levels) result.z = levels
  if (emptyCells.length) result.emptyCells = emptyCells
  if (isPlainObject(document)) {
    if (isPlainObject(document.tile_overrides)) {
      const tileOverrides = {}
      for (const [key, value] of Object.entries(document.tile_overrides)) {
        const comma = key.indexOf(",")
        const x = Number(key.slice(0, comma))
        const y = Number(key.slice(comma + 1))
        if (comma <= 0 || !Number.isInteger(x) || !Number.isInteger(y)) continue
        if (!rectContains(rect, x, y)) continue
        const assetId = isPlainObject(value) ? value.asset_id : undefined
        if (typeof assetId !== "string" || assetId === "") continue
        tileOverrides[`${x - rect.x},${y - rect.y}`] = assetId
      }
      if (Object.keys(tileOverrides).length > 0) result.tileOverrides = tileOverrides
    }
    const props = Array.isArray(document.props) ? document.props : []
    const snappedProps = []
    for (const prop of props) {
      if (!isPlainObject(prop)) continue
      if (!rectContains(rect, prop.x, prop.y)) continue
      if (typeof prop.asset_id !== "string" || prop.asset_id === "") continue
      snappedProps.push({ dx: prop.x - rect.x, dy: prop.y - rect.y, assetId: prop.asset_id })
    }
    if (snappedProps.length > 0) result.props = snappedProps
  }
  return result
}

/**
 * 笔刷/填充共用：按 keys 顺序逐格 setTerrain（编辑器内核解锁显式
 * block_layout 的地形编辑），保留原先的站立层。不可变累积：任何一格越界/未知地形抛错时，
 * 原 document 保持不变。清除命中格的贴图覆盖，地形和覆盖均未变化时返回原引用。
 */
export function applyTerrainStroke(document, keys, terrainId) {
  const implicitGrid = document.block_layout === undefined && keys.length > 0
    ? terrainGrid(document).grid
    : null
  let next = document
  let overrides
  for (const key of keys) {
    const { x, y } = parseCellKey(key)
    const painted = setTerrain(next, x, y, terrainId, { allowWithBlockLayout: true })
    // 整图铺贴时覆盖表较大，每笔最多复制一次。
    const tileKey = cellKey(x, y)
    if (document.tile_overrides?.[tileKey] !== undefined) {
      overrides ??= { ...document.tile_overrides }
      delete overrides[tileKey]
    }
    if (painted !== next && next.block_layout === undefined && implicitGrid &&
        terrainStandLevel(implicitGrid[y][x]) !== terrainStandLevel(terrainId)) {
      next = { ...painted, block_layout: ensureBlockLayout(document).block_layout }
    } else {
      next = painted
    }
  }
  if (overrides) {
    return Object.keys(overrides).length ? { ...next, tile_overrides: overrides } : stripField(next, "tile_overrides")
  }
  return next
}

/**
 * 把区域快照粘贴到 (targetX, targetY)（快照左上角对齐）——region_clipboard.gd
 * write 同构：目标矩形内旧单位/植物先被删除（整块替换语义），再逐层写入
 * 地形（allowWithBlockLayout）、高度（隐式地图先升级显式布局）、地块覆盖
 * 与植物；单位逐个 append。不可站人地形（water/wall）上的快照单位丢弃并
 * 计入 droppedUnits（对齐 Godot write 的丢弃口径），不整笔拒绝。
 * 目标越界抛 BattlefieldError，原 document 保持不变。
 * options.includeTerrain / includeUnits / includeHeights / includeOverrides /
 * includeProps 默认 true。返回 { document, droppedUnits }。
 */
export function applyRegionPaste(document, snapshot, targetX, targetY, options) {
  const includeTerrain = !options || options.includeTerrain !== false
  const includeUnits = !options || options.includeUnits !== false
  const includeHeights = !options || options.includeHeights !== false
  const includeOverrides = !options || options.includeOverrides !== false
  const includeProps = !options || options.includeProps !== false
  const shape = terrainGrid(document)
  const targetRect = { x: targetX, y: targetY, width: snapshot.width, height: snapshot.height }
  if (!rectWithinGrid(targetRect, shape.width, shape.height)) {
    throw new BattlefieldError(
      `粘贴目标越界：(${targetX},${targetY}) 起 ${snapshot.width}×${snapshot.height}，地图 ${shape.width}×${shape.height}`,
      "region",
    )
  }
  let next = document
  // write 的 _remove_entities 同构：目标矩形内旧实体先清（整块替换）
  if (includeUnits) {
    for (const side of SIDES) {
      if (!Array.isArray(next[side])) continue
      const kept = next[side].filter(
        (unit) => !(isPlainObject(unit) && rectContains(targetRect, unit.x, unit.y)),
      )
      if (kept.length !== next[side].length) next = { ...next, [side]: kept }
    }
  }
  if (includeProps && Array.isArray(next.props)) {
    const kept = next.props.filter((prop) => !(isPlainObject(prop) && rectContains(targetRect, prop.x, prop.y)))
    if (kept.length === 0) next = stripField(next, "props")
    else if (kept.length !== next.props.length) next = { ...next, props: kept }
  }
  if (includeTerrain) {
    for (let dy = 0; dy < snapshot.height; dy++) {
      for (let dx = 0; dx < snapshot.width; dx++) {
        const terrainId = snapshot.terrain[dy][dx]
        if (typeof terrainId === "string" && terrainId !== "") {
          next = setTerrain(next, targetX + dx, targetY + dy, terrainId, { allowWithBlockLayout: true })
        }
      }
    }
  }
  if (includeHeights && (snapshot.z || snapshot.emptyCells?.length)) {
    // 高度粘贴：隐式地图先升级为显式布局，再逐格写 z（整笔原子）。
    next = ensureBlockLayout(next)
    const emptyCells = new Set(snapshot.emptyCells)
    for (let dy = 0; dy < snapshot.height; dy++) {
      for (let dx = 0; dx < snapshot.width; dx++) {
        if (emptyCells.has(cellKey(dx, dy))) next = clearBlockCell(next, targetX + dx, targetY + dy)
        else if (snapshot.z) next = setBlockHeight(next, targetX + dx, targetY + dy, snapshot.z[dy][dx])
      }
    }
  }
  if (includeOverrides && snapshot.tileOverrides) {
    for (const [key, assetId] of Object.entries(snapshot.tileOverrides)) {
      const comma = key.indexOf(",")
      const dx = Number(key.slice(0, comma))
      const dy = Number(key.slice(comma + 1))
      if (comma <= 0 || !Number.isInteger(dx) || !Number.isInteger(dy)) continue
      next = setTileOverride(next, targetX + dx, targetY + dy, assetId)
    }
  }
  if (includeProps && snapshot.props) {
    for (const prop of snapshot.props) {
      if (!isPlainObject(prop)) continue
      if (!Number.isInteger(prop.dx) || !Number.isInteger(prop.dy)) continue
      if (typeof prop.assetId !== "string" || prop.assetId === "") continue
      next = placeProp(next, prop.assetId, targetX + prop.dx, targetY + prop.dy)
    }
  }
  let droppedUnits = 0
  if (includeUnits) {
    // 可站性按粘贴后的地形判定（Godot write 在写完 rows 后再摆单位）
    const terrainAtCell = (dx, dy) => {
      if (includeTerrain) {
        const terrainId = snapshot.terrain[dy]?.[dx]
        if (typeof terrainId === "string" && terrainId !== "") return terrainId
      }
      return shape.grid[targetY + dy]?.[targetX + dx]
    }
    for (const unit of snapshot.units) {
      const terrainId = terrainAtCell(unit.dx, unit.dy)
      if (typeof terrainId !== "string" || terrainId === "" || !isStandableTerrain(terrainId)) {
        droppedUnits += 1
        continue
      }
      // 目标格刚被清空、快照自身无重叠、可站性已判：placeUnit 的三重校验
      // （界内/可站/无占用）均已由上面的预检与目标清理保证，直接 append
      // 完整条目（含 level/name/characterId/is_boss 元数据）。
      const entry = { class: unit.classId, x: targetX + unit.dx, y: targetY + unit.dy }
      if (Number.isInteger(unit.level) && unit.level >= 1) entry.level = Math.min(9, unit.level)
      if (typeof unit.name === "string" && unit.name !== "") entry.name = unit.name
      if (typeof unit.characterId === "string" && unit.characterId !== "") entry.characterId = unit.characterId
      if (unit.assetId) entry.asset_id = unit.assetId
      if (unit.resistances) entry.resistances = { ...unit.resistances }
      if (unit.immunities) entry.immunities = [...unit.immunities]
      if (unit.isBoss === true) entry.is_boss = true
      const list = Array.isArray(next[unit.side]) ? next[unit.side] : []
      next = { ...next, [unit.side]: list.concat([entry]) }
    }
  }
  return { document: next, droppedUnits }
}

/** 粘贴预检（粘贴预览绿/红框的数据源）：目标矩形完整界内即合法。 */
export function isRegionPasteValid(document, snapshot, targetX, targetY) {
  const shape = terrainGrid(document)
  return rectWithinGrid(
    { x: targetX, y: targetY, width: snapshot.width, height: snapshot.height },
    shape.width,
    shape.height,
  )
}

function moveRegionProps(document, source, target, dx, dy) {
  if (!Array.isArray(document.props)) return document
  let changed = false
  const props = []
  for (const prop of document.props) {
    if (!isPlainObject(prop) || !Number.isInteger(prop.x) || !Number.isInteger(prop.y)) {
      props.push(prop)
    } else if (rectContains(source, prop.x, prop.y)) {
      // 直接平移原始记录，素材引用和旧版 texture 植物都保留。
      props.push({ ...prop, x: prop.x + dx, y: prop.y + dy })
      changed = true
    } else if (rectContains(target, prop.x, prop.y)) {
      changed = true
    } else {
      props.push(prop)
    }
  }
  if (!changed) return document
  return props.length ? { ...document, props } : stripField(document, "props")
}

function transformRegionBuildings(document, source, footprints, transform, rotationTarget) {
  if (!Array.isArray(document.buildings)) return document
  const moved = new Map()
  const stationary = []
  for (const building of document.buildings) {
    if (!isPlainObject(building) || !Number.isInteger(building.x) || !Number.isInteger(building.y)) {
      stationary.push(building)
      continue
    }
    const occupied = buildingOccupiedCells(building, footprints)
    if (occupied.length > 0 && occupied.every(([x, y]) => rectContains(source, x, y))) {
      moved.set(building, transform(building, occupied))
    } else {
      if (rotationTarget && occupied.some(([x, y]) =>
        rectContains(source, x, y) || rectContains(rotationTarget, x, y))) {
        throw new BattlefieldError(`建筑 ${building.instance_id} 的占地跨越选区或与旋转目标重叠`, "buildings.instance_id")
      }
      stationary.push(building)
    }
  }
  if (moved.size === 0) return document
  return applyBuildingTransforms(document, moved, stationary, footprints)
}

function applyBuildingTransforms(document, moved, stationary, footprints) {
  // 所有待移动建筑先离开占位，再验证新位置，允许源区和目标区重叠。
  let checked = { ...document, buildings: stationary }
  for (const building of moved.values()) {
    checked = placeBuilding(checked, {
      instanceId: building.instance_id,
      assetId: building.asset_id,
      x: building.x,
      y: building.y,
      rotation: building.rotation,
      scale: building.scale,
    }, { footprints })
  }
  return { ...document, buildings: document.buildings.map((building) => moved.get(building) ?? building) }
}

/** 仅平移指定建筑，保留实例的其他字段，并用摆放规则校验目标占地。 */
export function applyBuildingMove(document, instanceId, x, y, footprints) {
  const buildings = Array.isArray(document.buildings) ? document.buildings : []
  const building = buildings.find((item) => isPlainObject(item) && item.instance_id === instanceId)
  if (!building) throw new BattlefieldError(`建筑不存在: "${instanceId}"`, "buildings.instance_id")
  if (building.x === x && building.y === y) return document
  return applyBuildingTransforms(document, new Map([[building, { ...building, x, y }]]),
    buildings.filter((item) => item !== building), footprints)
}

/** 等距平移选中的建筑，统一验证目标占地。 */
export function applyBuildingsMove(document, instanceIds, dx, dy, footprints) {
  if (!Number.isInteger(dx) || !Number.isInteger(dy)) {
    throw new BattlefieldError("移动偏移 dx/dy 必须是整数", "buildings.x")
  }
  const missing = new Set(instanceIds)
  const moved = new Map()
  const stationary = []
  for (const building of Array.isArray(document.buildings) ? document.buildings : []) {
    if (isPlainObject(building) && missing.delete(building.instance_id)) {
      moved.set(building, { ...building, x: building.x + dx, y: building.y + dy })
    } else {
      stationary.push(building)
    }
  }
  if (missing.size) throw new BattlefieldError(`建筑不存在: "${missing.values().next().value}"`, "buildings.instance_id")
  if (!moved.size || (dx === 0 && dy === 0)) return document
  return applyBuildingTransforms(document, moved, stationary, footprints)
}

/** 用失败落点的完整占地找阻挡者，再按两座建筑的原始锚点互换。 */
export function planBuildingSwap(document, ids, dx, dy, footprints) {
  if (ids.length !== 1) throw new Error("请单独移动一座建筑后再互换。")
  const buildings = document.buildings ?? []
  const source = buildings.find((item) => item.instance_id === ids[0])
  if (!source) throw new Error("原建筑已不存在，请重新选择。")
  const target = { ...source, x: source.x + dx, y: source.y + dy }
  const cells = new Set(buildingOccupiedCells(target, footprints).map(([x, y]) => cellKey(x, y)))
  for (const side of SIDES) {
    if (document[side]?.some(({ x, y }) => cells.has(cellKey(x, y)))) {
      throw new Error("目标位置有角色，无法互换。请先移开角色或选择其他位置。")
    }
  }
  const blockers = buildings.filter((item) => item !== source &&
    buildingOccupiedCells(item, footprints).some(([x, y]) => cells.has(cellKey(x, y))))
  if (!blockers.length) throw new Error("目标位置没有可互换的建筑，请选择地图内的其他位置。")
  if (blockers.length > 1) throw new Error("目标位置有多座建筑，请选择只与一座建筑重叠的位置。")
  const other = blockers[0]
  const moved = new Map([
    [source, { ...source, x: other.x, y: other.y }],
    [other, { ...other, x: source.x, y: source.y }],
  ])
  return {
    document: applyBuildingTransforms(document, moved, buildings.filter((item) => !moved.has(item)), footprints),
    otherId: other.instance_id,
  }
}

/** 批量旋转或等比调整一格宽度，按所有建筑的最终占地统一校验。 */
export function applyBuildingBatchAdjustment(document, instanceIds, action, footprints) {
  if (!Array.isArray(document.buildings)) return document
  const selected = new Set(instanceIds)
  const adjusted = new Map()
  for (const building of document.buildings) {
    if (!isPlainObject(building) || !selected.has(building.instance_id)) continue
    if (action === "clockwise" || action === "counterclockwise") {
      const rotation = ((building.rotation ?? 0) + (action === "clockwise" ? 1 : 3)) % 4
      adjusted.set(building, { ...building, rotation })
    } else {
      const baseWidth = buildingGridWidth(building.rotation, footprints?.[building.asset_id])
      const scale = stepBuildingScale(baseWidth, building.scale ?? 1, action === "grow" ? 1 : -1)
      if (scale !== undefined) adjusted.set(building, { ...building, scale })
    }
  }
  if (adjusted.size === 0) return document
  return applyBuildingTransforms(document, adjusted, document.buildings.filter((building) => !adjusted.has(building)), footprints)
}

export function buildingGridWidth(rotation, footprint) {
  return (rotation % 2 === 1 ? footprint?.h : footprint?.w) ?? 1
}

/** 以当前朝向的实际占地宽度为基准调整一格，触及上下限时返回 undefined。 */
export function stepBuildingScale(baseWidth, scale, step) {
  const width = scaledBuildingFootprint({ w: baseWidth, h: 1 }, scale).w
  const target = width + step
  if (target < Math.ceil(baseWidth * 0.5) || target > baseWidth * 4) return undefined
  return target / baseWidth
}

export function removeSelectedScenery(document, buildingIds, plantIndices) {
  let next = document
  for (const id of new Set(buildingIds)) next = removeBuilding(next, id)
  for (const index of [...new Set(plantIndices)].sort((a, b) => b - a)) next = removeProp(next, index)
  return next
}

function fillVacatedRegion(next, original, grid, source, target, sourceFill, zAt) {
  if (!sourceFill) return next
  const cells = rectCells(source).filter(({ x, y }) => !rectContains(target, x, y))
  if (sourceFill.mode === "empty") {
    for (const { x, y } of cells) next = clearBlockCell(next, x, y)
    return next
  }
  if (sourceFill.mode === "block") {
    const { kind, id } = sourceFill.block
    next = writeCells(next, cells, kind, id).document
    const level = terrainStandLevel(kind === "terrain" ? id : "plain")
    for (const { x, y } of cells) next = setBlockHeight(next, x, y, level)
    return next
  }

  // 从保留下来的外围格同时向内扩散，最近的相邻地块优先。
  const directions = [[0, -1], [-1, 0], [1, 0], [0, 1]]
  const remaining = new Set(cells.map(({ x, y }) => cellKey(x, y)))
  const queue = []
  for (const { x, y } of cells) {
    for (const [dx, dy] of directions) {
      const edgeX = x + dx
      const edgeY = y + dy
      const terrain = grid[edgeY]?.[edgeX]
      if (terrain === undefined || rectContains(source, edgeX, edgeY) || rectContains(target, edgeX, edgeY) ||
          isBlockCellEmpty(original.block_layout, edgeX, edgeY)) continue
      const assetId = original.tile_overrides?.[cellKey(edgeX, edgeY)]?.asset_id
      queue.push({ x, y, fill: { terrain, assetId, z: zAt(edgeX, edgeY) } })
      remaining.delete(cellKey(x, y))
      break
    }
  }
  for (let index = 0; index < queue.length; index++) {
    const { x, y, fill } = queue[index]
    next = setTerrain(next, x, y, fill.terrain, { allowWithBlockLayout: true })
    next = setBlockHeight(next, x, y, fill.z)
    if (typeof fill.assetId === "string" && fill.assetId !== "") next = setTileOverride(next, x, y, fill.assetId)
    for (const [dx, dy] of directions) {
      if (remaining.delete(cellKey(x + dx, y + dy))) queue.push({ x: x + dx, y: y + dy, fill })
    }
  }
  for (const { x, y } of cells) {
    if (remaining.has(cellKey(x, y))) next = clearBlockCell(next, x, y)
  }
  return next
}

/**
 * 区域移动：平移地形、高度、覆盖、植物、单位和完整落在源区的建筑。
 * 源/目标必须界内，建筑目标占用必须合法；不可站地形上的单位丢弃并计数。
 * dx=dy=0 为 no-op（moved: false）。
 * 返回 { document, droppedUnits, moved }。
 */
export function applyRegionMove(document, rect, dx, dy, footprints, sourceFill) {
  const shape = terrainGrid(document)
  if (dx === 0 && dy === 0) return { document, droppedUnits: 0, moved: false }
  if (!Number.isInteger(dx) || !Number.isInteger(dy)) {
    throw new BattlefieldError("移动偏移 dx/dy 必须是整数", "region")
  }
  if (!rectWithinGrid(rect, shape.width, shape.height)) {
    throw new BattlefieldError(
      `区域越界：(${rect.x},${rect.y}) 起 ${rect.width}×${rect.height}，地图 ${shape.width}×${shape.height}`,
      "region",
    )
  }
  const target = { x: rect.x + dx, y: rect.y + dy, width: rect.width, height: rect.height }
  if (!rectWithinGrid(target, shape.width, shape.height)) {
    throw new BattlefieldError(
      `移动目标越界：(${target.x},${target.y}) 起 ${target.width}×${target.height}，地图 ${shape.width}×${shape.height}`,
      "region",
    )
  }
  const layout = document.block_layout
  const zAt = (x, y) => {
    if (isPlainObject(layout)) {
      const defaultZ = Number.isInteger(layout.default_z) ? layout.default_z : 0
      const cells = Array.isArray(layout.cells) ? layout.cells : []
      for (const entry of cells) {
        if (isPlainObject(entry) && entry.x === x && entry.y === y) {
          return Number.isInteger(entry.z) ? entry.z : defaultZ
        }
      }
      return defaultZ
    }
    return TERRAIN_STAND_LEVELS[shape.grid[y][x]] ?? TERRAIN_STAND_LEVELS.plain
  }
  const snapshot = snapshotRegion({
    grid: shape.grid,
    units: documentUnitsOf(document),
    rect,
    standLevels: zAt,
    document,
  })
  const cleared = clearRegion(document, rect, { includeProps: false })
  const pasted = applyRegionPaste(cleared.document, snapshot, target.x, target.y, { includeProps: false })
  const withBuildings = transformRegionBuildings(pasted.document, rect, footprints, (building) => ({
    ...building, x: building.x + dx, y: building.y + dy,
  }))
  const moved = moveRegionProps(withBuildings, rect, target, dx, dy)
  return {
    document: fillVacatedRegion(moved, document, shape.grid, rect, target, sourceFill, zAt),
    droppedUnits: pasted.droppedUnits,
    moved: true,
  }
}

/** 奇数个四分之一圈会交换宽高，左上角仍是目标锚点。 */
export function rotatedRegionRect(rect, turns) {
  return turns % 2 === 0 ? rect : { ...rect, width: rect.height, height: rect.width }
}

function rotateRegionCell(rect, turns, x, y) {
  const dx = x - rect.x
  const dy = y - rect.y
  switch (turns) {
    case 1: return { x: rect.x + rect.height - 1 - dy, y: rect.y + dx }
    case 2: return { x: rect.x + rect.width - 1 - dx, y: rect.y + rect.height - 1 - dy }
    default: return { x: rect.x + dy, y: rect.y + rect.width - 1 - dx }
  }
}

function rotateRegionTerrain(document, shape, source, target, rotate) {
  const sourceCells = rectCells(source)
  const vacated = sourceCells.filter(({ x, y }) => !rectContains(target, x, y))
  const isRows = shape.shape === "rows"
  const needsPlain = vacated.find(({ x, y }) => shape.grid[y][x] !== "plain")
  // 复用单格命令解析「平原」字形，包括用户把默认字形重新映射的情况。
  const prepared = isRows && needsPlain
    ? setTerrain(document, needsPlain.x, needsPlain.y, "plain", { allowWithBlockLayout: true })
    : document
  const plain = isRows && needsPlain ? prepared.rows[needsPlain.y][needsPlain.x] : "plain"
  const base = ensureBlockLayout(prepared)
  const layout = base.block_layout
  const clearZ = document.block_layout
    ? Math.min(BLOCK_LAYOUT_MAX_Z, Math.max(BLOCK_LAYOUT_MIN_Z, layout.default_z ?? 0))
    : terrainStandLevel("plain")
  const rows = new Map()
  const heights = new Map()
  const originalOverrides = document.tile_overrides
  const overrides = { ...originalOverrides }
  function write(x, y, terrain, z, empty = false) {
    if (!Number.isInteger(z) || z < BLOCK_LAYOUT_MIN_Z || z > BLOCK_LAYOUT_MAX_Z) {
      throw new BattlefieldError(`block_layout.z 必须在 ${BLOCK_LAYOUT_MIN_Z}..${BLOCK_LAYOUT_MAX_Z}`, "block_layout.z")
    }
    if (terrain !== undefined) {
      if (!rows.has(y)) rows.set(y, new Map())
      rows.get(y).set(x, terrain)
    }
    heights.set(cellKey(x, y), empty ? { x, y, z, empty: true } : { x, y, z })
  }
  for (const { x, y } of rectCells(target)) delete overrides[cellKey(x, y)]
  for (const { x, y } of vacated) {
    delete overrides[cellKey(x, y)]
    write(x, y, shape.grid[y][x] === "plain" ? undefined : plain, clearZ)
  }
  for (const { x, y } of sourceCells) {
    const next = rotate(x, y)
    const terrain = isRows ? document.rows[y][x] : shape.grid[y][x]
    write(next.x, next.y, terrain, standLevelAt(shape.grid, document.block_layout, x, y), isBlockCellEmpty(document.block_layout, x, y))
    const entry = originalOverrides?.[cellKey(x, y)]
    if (entry !== undefined) overrides[cellKey(next.x, next.y)] = entry
  }

  const field = isRows ? "rows" : "map"
  const nextRows = base[field].slice()
  for (const [y, changes] of rows) {
    const row = nextRows[y]
    if (isRows || Array.isArray(row)) {
      const tokens = isRows ? row.split("") : row.slice()
      for (const [x, terrain] of changes) tokens[x] = terrain
      nextRows[y] = isRows ? tokens.join("") : tokens
    } else {
      let x = 0
      nextRows[y] = row.replace(/[^ ]+/g, (token) => changes.get(x++) ?? token)
    }
  }
  const cells = layout.cells.map((entry) => {
    const key = cellKey(entry?.x, entry?.y)
    const moved = heights.get(key)
    if (!moved) return entry
    heights.delete(key)
    if (entry.z === moved.z && (entry.empty === true) === (moved.empty === true)) return entry
    const updated = { ...entry, z: moved.z }
    if (moved.empty) updated.empty = true
    else delete updated.empty
    return updated
  })
  const next = { ...base, [field]: nextRows, block_layout: { ...layout, cells: cells.concat([...heights.values()]) } }
  if (!isPlainObject(originalOverrides)) return next
  return Object.keys(overrides).length ? { ...next, tile_overrides: overrides } : stripField(next, "tile_overrides")
}

/** 以左上角为锚整体旋转选区，返回可用于预览或一次提交的完整文档。 */
export function applyRegionRotation(document, rect, quarterTurns, footprints) {
  if (!Number.isInteger(quarterTurns)) throw new BattlefieldError("旋转角度必须是 90° 的倍数", "region")
  const turns = ((quarterTurns % 4) + 4) % 4
  if (turns === 0) return { document, rect }
  const shape = terrainGrid(document)
  const target = rotatedRegionRect(rect, turns)
  if (!Number.isInteger(rect.width) || !Number.isInteger(rect.height) || rect.width < 1 || rect.height < 1 ||
      !rectWithinGrid(rect, shape.width, shape.height) || !rectWithinGrid(target, shape.width, shape.height)) {
    throw new BattlefieldError("旋转后的区域超出地图边界", "region")
  }
  const rotate = (x, y) => rotateRegionCell(rect, turns, x, y)
  let next = rotateRegionTerrain(document, shape, rect, target, rotate)
  for (const field of [...SIDES, "props"]) {
    if (!Array.isArray(document[field])) continue
    next = { ...next, [field]: document[field].map((entry) => {
      if (!isPlainObject(entry) || !Number.isInteger(entry.x) || !Number.isInteger(entry.y)) return entry
      if (rectContains(rect, entry.x, entry.y)) return { ...entry, ...rotate(entry.x, entry.y) }
      if (rectContains(target, entry.x, entry.y)) {
        const label = field === "props" ? "植物" : "单位"
        throw new BattlefieldError(`旋转目标有选区外的${label}（${entry.x + 1} 列，${entry.y + 1} 行）`, field)
      }
      return entry
    }) }
  }
  next = transformRegionBuildings(next, rect, footprints, (building, occupied) => {
    // 旋转基准是贴图矩形，外伸或挖空的格子不会移动贴图原点。
    const size = scaledBuildingFootprint(footprints?.[building.asset_id], building.scale)
    const [w, h] = building.rotation % 2 ? [size.h, size.w] : [size.w, size.h]
    const cells = [rotate(building.x, building.y), rotate(building.x + w - 1, building.y + h - 1)]
    return {
      ...building,
      x: Math.min(...cells.map((cell) => cell.x)),
      y: Math.min(...cells.map((cell) => cell.y)),
      rotation: ((building.rotation ?? 0) + turns) % 4,
    }
  }, target)
  return { document: next, rect: target }
}
