import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { BattlefieldError, ensureBlockLayout, inspectBattlefield } from "../../../shared/battlefield.mjs"
import {
  applyRegionPaste,
  applyTerrainStroke,
  cellKey,
  dedupeCellKeys,
  normalizeRect,
  parseCellKey,
  rectCellKeys,
  rectCells,
  rectContains,
  rectWithinGrid,
  snapshotRegion,
} from "./regionOps.mjs"

// regionOps.test.mjs — 区域/笔刷整批编辑的契约测试。
// 验收对应 P3 地图高级编辑第一批：
//   * 几何（矩形归一/格子枚举/键往返）与快照（地形矩阵 + 单位相对坐标）；
//   * 笔刷/填充/粘贴都是单个 EditOperation：一次调用 = 一条撤销记录，
//     且逐格复用 shared 命令校验——任一格越界/只读/碰撞即整笔抛错；
//   * 不可变累积：抛错时输入 document 完好（调用方保留旧引用即回滚，
//     满足「不部分落盘」）；输入 deepFreeze 不被 mutate。

const fixtureUrl = (name) => new URL(`../../../../data/battlefields/${name}.json`, import.meta.url)
const readFixture = (name) => JSON.parse(readFileSync(fixtureUrl(name), "utf8"))

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function deepFreeze(value) {
  if (Array.isArray(value)) value.forEach(deepFreeze)
  else if (isPlainObject(value)) Object.values(value).forEach(deepFreeze)
  return Object.freeze(value)
}

// 抛错断言：类型 + path + 消息片段（同 battlefield.test.mjs）。
function assertBattlefieldError(action, path, ...fragments) {
  let caught
  try {
    action()
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof BattlefieldError, `应抛 BattlefieldError，实际: ${caught && caught.constructor.name}`)
  assert.equal(caught.path, path)
  for (const fragment of fragments) {
    assert.ok(caught.message.includes(fragment), `消息应包含「${fragment}」，实际: ${caught.message}`)
  }
  return caught
}

// server/shared 同款最小草稿（3×3 字符画）。
const rowsDraft = {
  id: "rows_draft",
  name: "字符画草稿",
  rows: ["...", ".f.", "..."],
  playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
  enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
}

// documentView.documentUnits 同形状的 UnitView 输入。
const unitViews = [
  { side: "playerUnits", index: 0, x: 0, y: 1, classId: "swordsman", isBoss: false },
  { side: "enemyUnits", index: 0, x: 2, y: 1, classId: "berserker", isBoss: false },
  { side: "playerUnits", index: 1, x: 1, y: 0, isBoss: false }, // 无 classId：应被快照跳过
]

test("normalizeRect：任意两角归一化为左上角矩形，同格为 1×1", () => {
  const expected = { x: 1, y: 0, width: 2, height: 3 }
  assert.deepEqual(normalizeRect({ x: 1, y: 0 }, { x: 2, y: 2 }), expected)
  assert.deepEqual(normalizeRect({ x: 2, y: 2 }, { x: 1, y: 0 }), expected)
  assert.deepEqual(normalizeRect({ x: 1, y: 2 }, { x: 2, y: 0 }), expected)
  assert.deepEqual(normalizeRect({ x: 2, y: 0 }, { x: 1, y: 2 }), expected)
  assert.deepEqual(normalizeRect({ x: 1, y: 1 }, { x: 1, y: 1 }), { x: 1, y: 1, width: 1, height: 1 })
})

test("rectCells/rectCellKeys：行主序枚举矩形内全部格子", () => {
  const cells = rectCells({ x: 1, y: 1, width: 2, height: 2 })
  assert.deepEqual(cells, [
    { x: 1, y: 1 },
    { x: 2, y: 1 },
    { x: 1, y: 2 },
    { x: 2, y: 2 },
  ])
  assert.deepEqual(rectCellKeys({ x: 0, y: 0, width: 2, height: 1 }), ["0,0", "1,0"])
})

test("cellKey/parseCellKey 往返；dedupeCellKeys 保持首现顺序去重", () => {
  for (const [x, y] of [[0, 0], [12, 3], [7, 40]]) {
    assert.deepEqual(parseCellKey(cellKey(x, y)), { x, y })
  }
  assert.deepEqual(parseCellKey("abc"), { x: Number.NaN, y: Number.NaN })
  assert.deepEqual(dedupeCellKeys(["1,1", "0,0", "1,1", "2,2", "0,0"]), ["1,1", "0,0", "2,2"])
})

test("rectWithinGrid/rectContains：边界判断", () => {
  assert.equal(rectWithinGrid({ x: 0, y: 0, width: 3, height: 3 }, 3, 3), true)
  assert.equal(rectWithinGrid({ x: 1, y: 1, width: 2, height: 2 }, 3, 3), true)
  assert.equal(rectWithinGrid({ x: -1, y: 0, width: 2, height: 1 }, 3, 3), false)
  assert.equal(rectWithinGrid({ x: 2, y: 0, width: 2, height: 1 }, 3, 3), false, "右溢")
  assert.equal(rectWithinGrid({ x: 0, y: 2, width: 1, height: 2 }, 3, 3), false, "下溢")
  const rect = { x: 1, y: 1, width: 2, height: 1 }
  assert.equal(rectContains(rect, 1, 1), true)
  assert.equal(rectContains(rect, 2, 1), true)
  assert.equal(rectContains(rect, 3, 1), false, "右开区间")
  assert.equal(rectContains(rect, 1, 2), false, "下开区间")
})

test("snapshotRegion：地形矩阵 + 区域内单位相对坐标；跳过无 classId 与区域外单位", () => {
  const snapshot = snapshotRegion({
    grid: inspectBattlefield(rowsDraft).grid,
    units: unitViews,
    rect: { x: 0, y: 0, width: 3, height: 3 },
  })
  assert.deepEqual(snapshot.terrain, [
    ["plain", "plain", "plain"],
    ["plain", "forest", "plain"],
    ["plain", "plain", "plain"],
  ])
  assert.deepEqual(snapshot.units, [
    { side: "playerUnits", classId: "swordsman", dx: 0, dy: 1 },
    { side: "enemyUnits", classId: "berserker", dx: 2, dy: 1 },
  ])
  assert.equal(unitViews.length, 3, "无 classId 的第三项应被跳过而非报错")

  const corner = snapshotRegion({
    grid: inspectBattlefield(rowsDraft).grid,
    units: unitViews,
    rect: { x: 0, y: 0, width: 1, height: 1 },
  })
  assert.deepEqual(corner.units, [], "区域外单位不入快照")
  assert.equal(corner.width, 1)
  assert.equal(corner.height, 1)
})

test("applyTerrainStroke：一笔多格成功，输入不被 mutate（deepFreeze）", () => {
  const frozen = deepFreeze(JSON.parse(JSON.stringify(rowsDraft)))
  const next = applyTerrainStroke(frozen, ["0,0", "2,2", "0,2"], "water")
  const grid = inspectBattlefield(next).grid
  assert.equal(grid[0][0], "water")
  assert.equal(grid[2][2], "water")
  assert.equal(grid[2][0], "water", "key「0,2」= x0,y2（列,行）")
  assert.equal(grid[1][1], "forest", "未画到的格子保持原样")
  assert.notStrictEqual(next, frozen, "有变化时应返回新对象")
})

test("applyTerrainStroke：全部格子地形相同 → 返回原引用（applyEdit 视为 no-op）", () => {
  const draft = JSON.parse(JSON.stringify(rowsDraft))
  const next = applyTerrainStroke(draft, ["0,0", "1,0"], "plain")
  assert.strictEqual(next, draft)
})

test("applyTerrainStroke：任一格越界 → 整笔抛错，输入完好（不部分落盘）", () => {
  const draft = JSON.parse(JSON.stringify(rowsDraft))
  const before = JSON.parse(JSON.stringify(draft))
  assertBattlefieldError(() => applyTerrainStroke(draft, ["0,0", "5,5"], "water"), "x", "坐标越界")
  assert.deepEqual(draft, before, "抛错时输入 document 保持不变——调用方保留旧引用即整体回滚")
})

test("applyTerrainStroke：未知地形 id → 透传共享命令校验", () => {
  const draft = JSON.parse(JSON.stringify(rowsDraft))
  assertBattlefieldError(() => applyTerrainStroke(draft, ["0,0"], "lava"), "terrain", "未知地形")
})

test("applyRegionPaste：地形与单位一并落到目标位置（快照左上角对齐）", () => {
  const snapshot = snapshotRegion({
    grid: inspectBattlefield(rowsDraft).grid,
    units: unitViews,
    rect: { x: 0, y: 0, width: 2, height: 2 },
  })
  // 粘贴到 (1,1)：地形覆盖 (1,1)-(2,2)，单位落到 (1,2)。
  const next = applyRegionPaste(rowsDraft, snapshot, 1, 1)
  const grid = inspectBattlefield(next).grid
  assert.equal(grid[1][1], "plain")
  assert.equal(grid[2][2], "forest")
  assert.equal(next.playerUnits.length, 2, "玩家侧新增 1 个单位")
  assert.equal(next.playerUnits[1].class, "swordsman")
  assert.equal(next.playerUnits[1].x, 1)
  assert.equal(next.playerUnits[1].y, 2)
  assert.equal(next.enemyUnits.length, 1, "敌方未被改动")
})

test("applyRegionPaste：目标越界 → 整笔抛错，输入完好", () => {
  const snapshot = snapshotRegion({
    grid: inspectBattlefield(rowsDraft).grid,
    units: [],
    rect: { x: 0, y: 0, width: 2, height: 2 },
  })
  const draft = JSON.parse(JSON.stringify(rowsDraft))
  const before = JSON.parse(JSON.stringify(draft))
  assertBattlefieldError(() => applyRegionPaste(draft, snapshot, 2, 2), "x", "坐标越界")
  assert.deepEqual(draft, before)
})

test("applyRegionPaste：单位落点被占用（碰撞）→ 整笔抛错，输入完好", () => {
  // 快照只含敌方单位 (2,1)；粘贴到 (0,0) 时落点与原敌方自身重叠。
  const snapshot = snapshotRegion({
    grid: inspectBattlefield(rowsDraft).grid,
    units: [unitViews[1]],
    rect: { x: 0, y: 0, width: 3, height: 2 },
  })
  assert.equal(snapshot.units.length, 1, "只提供敌方单位")
  const draft = JSON.parse(JSON.stringify(rowsDraft))
  const before = JSON.parse(JSON.stringify(draft))
  assertBattlefieldError(() => applyRegionPaste(draft, snapshot, 0, 0), "enemyUnits[0]", "重叠")
  assert.deepEqual(draft, before, "碰撞时地形也不落盘——整笔回滚")
})

test("applyRegionPaste：includeTerrain/includeUnits 开关", () => {
  const snapshot = snapshotRegion({
    grid: inspectBattlefield(rowsDraft).grid,
    units: unitViews,
    rect: { x: 0, y: 0, width: 2, height: 2 },
  })
  const onlyUnits = applyRegionPaste(rowsDraft, snapshot, 1, 1, { includeTerrain: false })
  assert.deepEqual(onlyUnits.rows, rowsDraft.rows, "不贴地形时 rows 保持原样")
  assert.equal(onlyUnits.playerUnits.length, 2)
  const onlyTerrain = applyRegionPaste(rowsDraft, snapshot, 1, 1, { includeUnits: false })
  assert.equal(onlyTerrain.playerUnits.length, 1)
  assert.equal(inspectBattlefield(onlyTerrain).grid[2][2], "forest")
})

test("applyTerrainStroke：block_layout 只读地图 → 整笔抛错（共享语义透传）", () => {
  const building = readFixture("building_demo")
  const frozen = deepFreeze(building)
  assertBattlefieldError(() => applyTerrainStroke(frozen, ["0,0"], "forest"), "block_layout", "只读")
})

test("snapshotRegion 带 standLevels：快照携带 z 层矩阵；不传则无 z 字段", () => {
  const draft = rowsDraft
  const rect = { x: 0, y: 0, width: 2, height: 2 }
  const withZ = snapshotRegion({ grid: inspectBattlefield(draft).grid, units: unitViews, rect, standLevels: (x, y) => x + y * 2 })
  assert.deepEqual(withZ.z, [
    [0, 1],
    [2, 3],
  ])
  const noZ = snapshotRegion({ grid: inspectBattlefield(draft).grid, units: unitViews, rect })
  assert.equal(noZ.z, undefined)
})

test("applyRegionPaste 高度：隐式文档先升级为显式 block_layout 再逐格写 z（整笔原子）", () => {
  const draft = rowsDraft
  const source = snapshotRegion({
    grid: inspectBattlefield(draft).grid,
    units: [],
    rect: { x: 0, y: 0, width: 2, height: 1 },
    standLevels: () => 4,
  })
  const pasted = applyRegionPaste(draft, source, 1, 1)
  assert.notEqual(pasted.block_layout, undefined)
  const find = (doc, x, y) => doc.block_layout.cells.find((c) => c.x === x && c.y === y)
  assert.equal(find(pasted, 1, 1).z, 4)
  assert.equal(find(pasted, 2, 1).z, 4)
  // 快照外的格 = 升级时的地形默认站立层（rowsDraft 全 plain/forest=2）
  assert.equal(find(pasted, 0, 0).z, 2)
  assert.equal(find(pasted, 0, 2).z, 2)
  // 地形与单位仍按快照/原样
  assert.equal(inspectBattlefield(pasted).grid[1][1], "plain")
})

test("applyRegionPaste includeHeights:false：不升级、不动 block_layout", () => {
  const draft = rowsDraft
  const source = snapshotRegion({
    grid: inspectBattlefield(draft).grid,
    units: [],
    rect: { x: 0, y: 0, width: 1, height: 1 },
    standLevels: () => 4,
  })
  const pasted = applyRegionPaste(draft, source, 2, 2, { includeHeights: false })
  assert.equal(pasted.block_layout, undefined)
})

test("applyRegionPaste 高度越界整笔回滚：原文档不变", () => {
  const draft = rowsDraft
  const source = snapshotRegion({
    grid: inspectBattlefield(draft).grid,
    units: [],
    rect: { x: 0, y: 0, width: 1, height: 1 },
    standLevels: () => 99, // 非法层
  })
  const frozen = deepFreeze(rowsDraft)
  assertBattlefieldError(() => applyRegionPaste(frozen, source, 1, 1), "block_layout.z", "0..16")
})

test("applyRegionPaste 到显式布局文档：关地形后直接写 z；默认含地形则整笔拒绝（共享只读语义透传）", () => {
  const draft = rowsDraft
  const explicit = ensureBlockLayout(draft)
  const source = snapshotRegion({
    grid: inspectBattlefield(explicit).grid,
    units: [],
    rect: { x: 0, y: 0, width: 1, height: 1 },
    standLevels: () => 7,
  })
  // 默认 includeTerrain：显式布局地形只读 → 整笔抛错（原文档完好）
  assertBattlefieldError(() => applyRegionPaste(explicit, source, 0, 0), "block_layout", "只读")
  // UI 语义：目标已显式时关地形，仅高度+单位
  const pasted = applyRegionPaste(explicit, source, 0, 0, { includeTerrain: false })
  assert.equal(pasted.block_layout.cells.find((c) => c.x === 0 && c.y === 0).z, 7)
  // 未动格保持升级后的站立层（plain=2）
  assert.equal(pasted.block_layout.cells.find((c) => c.x === 0 && c.y === 2).z, 2)
})
