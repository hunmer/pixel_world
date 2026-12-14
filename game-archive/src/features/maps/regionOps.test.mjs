import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { join } from "node:path"
import { GAME_ROOT } from "../../../game-paths.mjs"
import { BattlefieldError, blockLayoutLevelAt, ensureBlockLayout, inspectBattlefield, isBlockCellEmpty, terrainGrid } from "../../../shared/battlefield.mjs"
import {
  applyBuildingBatchAdjustment,
  applyBuildingMove,
  applyBuildingsMove,
  planBuildingSwap,
  applyHeightStroke,
  applyMoveHeight,
  applyRegionMove,
  applyRegionPaste,
  applyRegionRotation,
  applyTerrainStroke,
  cellKey,
  dedupeCellKeys,
  isRegionPasteValid,
  normalizeRect,
  parseCellKey,
  rectCellKeys,
  rectCells,
  rectContains,
  rectWithinGrid,
  removeSelectedScenery,
  snapshotRegion,
} from "./regionOps.mjs"

// regionOps.test.mjs — 区域/笔刷整批编辑的契约测试。
// 验收对应 map_editor.gd 端口（区域五层 + 移动 + 整块替换粘贴）：
//   * 几何（矩形归一/格子枚举/键往返）与五层快照（地形/z/覆盖/植物/单位）；
//   * 笔刷/填充/粘贴/移动都是单个原子操作：一次调用 = 一条撤销记录，
//     逐格复用 shared 命令校验——任一格越界/非法即整笔抛错；
//   * 粘贴 = 目标矩形旧实体先删再写入（region_clipboard.gd write 同构），
//     不可站地形上的单位丢弃计数（droppedUnits），不再整笔拒绝；
//   * 不可变累积：抛错时输入 document 完好；输入 deepFreeze 不被 mutate。

const readFixture = (name) => JSON.parse(readFileSync(join(GAME_ROOT, "tests", "fixtures", "battlefields", `${name}.json`), "utf8"))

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

// 矩阵草稿（map 数组形状；带水格，用于单位丢弃语义）。
const mapDraft = {
  id: "map_draft",
  name: "矩阵草稿",
  map: [
    ["plain", "forest", "plain"],
    ["water", "plain", "plain"],
    ["plain", "plain", "plain"],
  ],
  playerUnits: [{ class: "swordsman", x: 1, y: 0 }],
  enemyUnits: [{ class: "berserker", x: 0, y: 1 }], // 站水上：文档级非法，move 只按地形判丢弃
}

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

test("applyTerrainStroke：只清除命中格的贴图覆盖，包括底层地形相同的格子", () => {
  const tile = { asset_id: "custom_ground" }
  const draft = deepFreeze({
    ...ensureBlockLayout(rowsDraft),
    tile_overrides: { "0,0": tile, "1,1": tile, "1,0": tile },
  })
  const next = applyTerrainStroke(draft, ["0,0", "1,1"], "plain")
  assert.deepEqual(next.tile_overrides, { "1,0": tile })
  assert.equal(terrainGrid(next).grid[1][1], "plain")
  assert.strictEqual(next.block_layout, draft.block_layout)
  assert.equal(applyTerrainStroke(next, ["1,0"], "plain").tile_overrides, undefined)
})

test("applyTerrainStroke：全部格子地形相同 → 返回原引用（applyEdit 视为 no-op）", () => {
  const draft = JSON.parse(JSON.stringify(rowsDraft))
  const next = applyTerrainStroke(draft, ["0,0", "1,0"], "plain")
  assert.strictEqual(next, draft)
})

test("applyTerrainStroke：平地刷成山地，只改命中格的地形并保留整张地图原有高度", () => {
  const original = deepFreeze(ensureBlockLayout(rowsDraft))
  const painted = applyTerrainStroke(rowsDraft, ["0,0"], "mountain")
  assert.deepEqual(terrainGrid(painted).grid, [
    ["mountain", "plain", "plain"],
    ["plain", "forest", "plain"],
    ["plain", "plain", "plain"],
  ])
  assert.deepEqual(painted.block_layout, original.block_layout)

  const raised = applyHeightStroke(original, ["0,0"], 1)
  const repainted = applyTerrainStroke(raised, ["0,0"], "mountain")
  assert.equal(terrainGrid(repainted).grid[0][0], "mountain")
  assert.strictEqual(repainted.block_layout, raised.block_layout)
  assert.deepEqual(inspectBattlefield(repainted).warnings, [])
})

test("applyHeightStroke：山地从 5 层升至 6 层，其他格的高度保持原样", () => {
  const draft = deepFreeze({ ...rowsDraft, rows: ["m..", ".f.", "..."] })
  const original = ensureBlockLayout(draft)
  assert.equal(original.block_layout.cells[0].z, 5)
  const raised = applyHeightStroke(draft, ["0,0", "0,0"], 1)
  assert.deepEqual(raised.block_layout.cells, [
    { x: 0, y: 0, z: 6 },
    ...original.block_layout.cells.slice(1),
  ])
  const raisedAgain = applyHeightStroke(raised, ["0,0"], 1)
  assert.equal(raisedAgain.block_layout.cells[0].z, 7)
  assert.deepEqual(applyHeightStroke(raised, ["0,0"], -1), original)
})

test("applyHeightStroke：稀疏布局按 default_z 升降，达到边界时不修改", () => {
  const draft = deepFreeze({
    ...rowsDraft,
    block_layout: { version: 1, default_z: 4, cells: [{ x: 0, y: 0, z: 16 }, { x: 1, y: 0, z: 0 }] },
  })
  assert.strictEqual(applyHeightStroke(draft, ["0,0"], 1), draft)
  assert.strictEqual(applyHeightStroke(draft, ["1,0"], -1), draft)
  const lowered = applyHeightStroke(draft, ["2,0"], -1)
  assert.deepEqual(lowered.block_layout.cells, [...draft.block_layout.cells, { x: 2, y: 0, z: 3 }])
})

test("applyHeightStroke：拖过旋转缩放建筑和多格植物时，整个重叠占地只升降一层", () => {
  const draft = deepFreeze({
    ...rowsDraft,
    buildings: [{ x: 0, y: 0, asset_id: "hall", rotation: 1, scale: 1.5 }],
    props: [{ x: 1, y: 2, asset_id: "hedge" }, { x: 2, y: 0, texture: "legacy.png" }],
    block_layout: { version: 1, default_z: 4, cells: [{ x: 0, y: 0, z: 6 }] },
  })
  const footprints = { buildingFootprints: { hall: { w: 2, h: 1 } }, plantFootprints: { hedge: { w: 2, h: 1 } } }
  const keys = ["2,2", "1,1", "2,0", "2,2"]
  const raised = applyHeightStroke(draft, keys, 1, footprints)
  const grid = terrainGrid(draft).grid
  const levels = (document) => grid.map((row, y) => row.map((_, x) => blockLayoutLevelAt(document.block_layout, x, y)))
  assert.deepEqual(levels(raised), [[7, 5, 5], [5, 5, 4], [5, 5, 5]])
  assert.deepEqual(levels(applyHeightStroke(raised, keys, -1, footprints)), levels(draft))
  assert.strictEqual(raised.buildings, draft.buildings)
  assert.strictEqual(raised.props, draft.props)
})

test("applyHeightStroke：占地一格到界时整片保持原高，其他笔刷格继续升降", () => {
  const draft = deepFreeze({
    ...rowsDraft,
    props: [{ x: 0, y: 0, asset_id: "hedge" }],
    block_layout: { version: 1, default_z: 4, cells: [{ x: 0, y: 0, z: 16 }, { x: 1, y: 0, z: 0 }] },
  })
  const footprints = { plantFootprints: { hedge: { w: 3, h: 1 } } }
  for (const delta of [1, -1]) {
    const edited = applyHeightStroke(draft, ["2,0", "2,2"], delta, footprints)
    assert.deepEqual(edited.block_layout.cells, [...draft.block_layout.cells, { x: 2, y: 2, z: 4 + delta }])
  }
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

test("applyTerrainStroke：显式 block_layout 地图解锁地形编辑（map_editor.gd 端口；高度不动）", () => {
  const building = readFixture("building_demo")
  const frozen = deepFreeze(building)
  const zBefore = building.block_layout.cells.find((c) => c.x === 0 && c.y === 0).z
  const next = applyTerrainStroke(frozen, ["0,0"], "forest")
  assert.equal(inspectBattlefield(next).grid[0][0], "forest", "显式布局地形可画（allowWithBlockLayout）")
  assert.equal(
    next.block_layout.cells.find((c) => c.x === 0 && c.y === 0).z,
    zBefore,
    "地形编辑不动高度——两口径不混用",
  )
})

test("applyRegionPaste：地形与单位一并落到目标位置（快照左上角对齐）", () => {
  const snapshot = snapshotRegion({
    grid: inspectBattlefield(rowsDraft).grid,
    units: unitViews,
    rect: { x: 0, y: 0, width: 2, height: 2 },
  })
  // 粘贴到 (1,1)：地形覆盖 (1,1)-(2,2)，单位落到 (1,2)。
  // 注意：目标矩形内唯一敌方被整块替换删除，结果文档敌方为空——
  // inspectBattlefield 是严格校验（双方各至少 1 人），网格断言用 terrainGrid。
  const { document: next, droppedUnits } = applyRegionPaste(rowsDraft, snapshot, 1, 1)
  assert.equal(droppedUnits, 0)
  const grid = terrainGrid(next).grid
  assert.equal(grid[1][1], "plain")
  assert.equal(grid[2][2], "forest")
  assert.equal(next.playerUnits.length, 2, "玩家侧新增 1 个单位（原单位 (0,1) 不在目标矩形内，保留）")
  assert.equal(next.playerUnits[1].class, "swordsman")
  assert.equal(next.playerUnits[1].x, 1)
  assert.equal(next.playerUnits[1].y, 2)
  // 整块替换语义：原敌方 (2,1) 落在目标矩形内，被快照外实体删除
  assert.equal(next.enemyUnits.length, 0, "目标矩形内旧实体先删（region_clipboard write 同构）")
})

test("applyRegionPaste：目标越界 → 整笔抛错（path=region），输入完好", () => {
  const snapshot = snapshotRegion({
    grid: inspectBattlefield(rowsDraft).grid,
    units: [],
    rect: { x: 0, y: 0, width: 2, height: 2 },
  })
  const draft = JSON.parse(JSON.stringify(rowsDraft))
  const before = JSON.parse(JSON.stringify(draft))
  assertBattlefieldError(() => applyRegionPaste(draft, snapshot, 2, 2), "region", "粘贴目标越界")
  assert.deepEqual(draft, before)
})

test("applyRegionPaste：目标矩形旧实体整块替换（不再碰撞抛错）", () => {
  // 快照只含敌方单位 (2,1)；粘贴到 (0,0) 时与原敌方自身同位——
  // 整块替换语义下目标先清空再写入，等价于原地刷新，不抛错。
  const snapshot = snapshotRegion({
    grid: inspectBattlefield(rowsDraft).grid,
    units: [unitViews[1]],
    rect: { x: 0, y: 0, width: 3, height: 2 },
  })
  assert.equal(snapshot.units.length, 1, "只提供敌方单位")
  const draft = JSON.parse(JSON.stringify(rowsDraft))
  const { document: next, droppedUnits } = applyRegionPaste(draft, snapshot, 0, 0)
  assert.equal(droppedUnits, 0)
  assert.equal(next.enemyUnits.length, 1, "敌方同位重写")
  assert.equal(next.enemyUnits[0].class, "berserker")
  assert.equal(next.enemyUnits[0].x, 2)
  assert.equal(next.enemyUnits[0].y, 1)
  // 玩家单位 (0,1) 在目标矩形 (0,0)-(2,1) 内 → 被整块替换删除
  assert.equal(next.playerUnits.length, 0, "目标矩形内旧实体（含玩家）先删")
})

test("applyRegionPaste：includeTerrain/includeUnits 开关", () => {
  const snapshot = snapshotRegion({
    grid: inspectBattlefield(rowsDraft).grid,
    units: unitViews,
    rect: { x: 0, y: 0, width: 2, height: 2 },
  })
  const onlyUnits = applyRegionPaste(rowsDraft, snapshot, 1, 1, { includeTerrain: false })
  assert.deepEqual(onlyUnits.document.rows, rowsDraft.rows, "不贴地形时 rows 保持原样")
  assert.equal(onlyUnits.document.playerUnits.length, 2)
  const onlyTerrain = applyRegionPaste(rowsDraft, snapshot, 1, 1, { includeUnits: false })
  assert.equal(onlyTerrain.document.playerUnits.length, 1, "关单位时不动单位（含目标清理）")
  assert.equal(inspectBattlefield(onlyTerrain.document).grid[2][2], "forest")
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
  const { document: pasted } = applyRegionPaste(draft, source, 1, 1)
  assert.notEqual(pasted.block_layout, undefined)
  const find = (doc, x, y) => doc.block_layout.cells.find((c) => c.x === x && c.y === y)
  assert.equal(find(pasted, 1, 1).z, 4)
  assert.equal(find(pasted, 2, 1).z, 4)
  // 快照外的格 = 升级时的地形默认站立层（rowsDraft 全 plain/forest=2）
  assert.equal(find(pasted, 0, 0).z, 2)
  assert.equal(find(pasted, 0, 2).z, 2)
  // 地形仍按快照落（此处用 terrainGrid：目标替换后敌方可能为空，inspect 严格）
  assert.equal(terrainGrid(pasted).grid[1][1], "plain")
})

test("applyRegionPaste includeHeights:false：不升级、不动 block_layout", () => {
  const draft = rowsDraft
  const source = snapshotRegion({
    grid: inspectBattlefield(draft).grid,
    units: [],
    rect: { x: 0, y: 0, width: 1, height: 1 },
    standLevels: () => 4,
  })
  const { document: pasted } = applyRegionPaste(draft, source, 2, 2, { includeHeights: false })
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

test("applyRegionPaste 到显式布局文档：地形解锁可贴；关地形则仅高度+单位", () => {
  const draft = rowsDraft
  const explicit = ensureBlockLayout(draft)
  const source = snapshotRegion({
    grid: inspectBattlefield(explicit).grid,
    units: [],
    rect: { x: 0, y: 0, width: 1, height: 1 },
    standLevels: () => 7,
  })
  // 默认 includeTerrain：显式布局地形解锁（allowWithBlockLayout），整笔成功
  const both = applyRegionPaste(explicit, source, 0, 0)
  assert.equal(both.droppedUnits, 0)
  assert.equal(both.document.block_layout.cells.find((c) => c.x === 0 && c.y === 0).z, 7)
  // UI 语义：目标已显式时可关地形，仅高度+单位
  const pasted = applyRegionPaste(explicit, source, 0, 0, { includeTerrain: false })
  assert.equal(pasted.document.block_layout.cells.find((c) => c.x === 0 && c.y === 0).z, 7)
  // 未动格保持升级后的站立层（plain=2）
  assert.equal(pasted.document.block_layout.cells.find((c) => c.x === 0 && c.y === 2).z, 2)
})

test("snapshotRegion 带 document：五层快照（地块覆盖 + 植物随行）", () => {
  const draft = {
    ...rowsDraft,
    tile_overrides: { "1,1": { asset_id: "assetA" }, "0,0": { asset_id: "assetB" }, "2,2": { asset_id: "assetC" } },
    props: [
      { x: 0, y: 0, asset_id: "prop1" },
      { x: 1, y: 1, asset_id: "prop2" },
      { x: 2, y: 2, asset_id: "prop3" },
      { x: 1, y: 2, texture: "legacy.png" }, // texture 旧条目：无 TS 摆放 API，跳过
    ],
  }
  const snapshot = snapshotRegion({
    grid: inspectBattlefield(draft).grid,
    units: unitViews,
    rect: { x: 0, y: 0, width: 2, height: 2 },
    document: draft,
  })
  assert.deepEqual(snapshot.tileOverrides, { "1,1": "assetA", "0,0": "assetB" }, "区域内覆盖以 dx,dy 键入快照")
  assert.deepEqual(snapshot.props, [{ dx: 0, dy: 0, assetId: "prop1" }, { dx: 1, dy: 1, assetId: "prop2" }])
  // 不传 document → 无覆盖/植物层（向后兼容旧调用）
  const bare = snapshotRegion({
    grid: inspectBattlefield(draft).grid,
    units: unitViews,
    rect: { x: 0, y: 0, width: 2, height: 2 },
  })
  assert.equal(bare.tileOverrides, undefined)
  assert.equal(bare.props, undefined)
})

test("applyRegionPaste 五层：覆盖与植物落到目标位置；开关独立", () => {
  const snapshot = {
    width: 2,
    height: 2,
    terrain: [["plain", "forest"], ["plain", "plain"]],
    units: [],
    tileOverrides: { "0,0": "assetA", "1,1": "assetB" },
    props: [
      { dx: 0, dy: 0, assetId: "prop1" },
      { dx: 1, dy: 1, assetId: "prop2" },
    ],
  }
  const frozen = deepFreeze(JSON.parse(JSON.stringify(rowsDraft)))
  const { document: next, droppedUnits } = applyRegionPaste(frozen, snapshot, 1, 1)
  assert.equal(droppedUnits, 0)
  assert.equal(next.tile_overrides["1,1"].asset_id, "assetA")
  assert.equal(next.tile_overrides["2,2"].asset_id, "assetB")
  assert.deepEqual(
    next.props.map((p) => [p.x, p.y, p.asset_id]),
    [
      [1, 1, "prop1"],
      [2, 2, "prop2"],
    ],
  )
  // 开关独立：关覆盖/关植物
  const noOverrides = applyRegionPaste(frozen, snapshot, 1, 1, { includeOverrides: false })
  assert.equal(noOverrides.document.tile_overrides, undefined, "不贴覆盖层")
  assert.deepEqual(noOverrides.document.props.map((p) => p.asset_id), ["prop1", "prop2"], "植物层独立粘贴")
  const noProps = applyRegionPaste(frozen, snapshot, 1, 1, { includeProps: false })
  assert.equal(noProps.document.props, undefined)
  assert.equal(noProps.document.tile_overrides["1,1"].asset_id, "assetA")
})

test("applyRegionPaste 单位元数据随行（level/name/characterId/is_boss）", () => {
  const metaUnits = [
    {
      side: "enemyUnits",
      index: 0,
      x: 1,
      y: 1,
      classId: "berserker",
      level: 4,
      name: "血斧",
      characterId: "char_axe",
      isBoss: true,
    },
  ]
  const snapshot = snapshotRegion({
    grid: inspectBattlefield(rowsDraft).grid,
    units: metaUnits,
    rect: { x: 0, y: 0, width: 3, height: 3 },
  })
  assert.deepEqual(snapshot.units, [
    {
      side: "enemyUnits",
      classId: "berserker",
      dx: 1,
      dy: 1,
      level: 4,
      name: "血斧",
      characterId: "char_axe",
      isBoss: true,
    },
  ])
  const { document: next } = applyRegionPaste(rowsDraft, snapshot, 0, 0, { includeTerrain: false })
  // 原敌方 (2,1) 不在目标矩形 (0,0)-(2,2)？在！被先删；快照单位写入 (1,1)
  const appended = next.enemyUnits.find((u) => u.x === 1 && u.y === 1)
  assert.equal(appended.class, "berserker")
  assert.equal(appended.level, 4)
  assert.equal(appended.name, "血斧")
  assert.equal(appended.characterId, "char_axe")
  assert.equal(appended.is_boss, true)
})

test("applyRegionPaste：快照单位落在不可站地形（水）→ 丢弃计数，不整笔拒绝", () => {
  // 2×2 快照：单位站在 (0,1)（水）；不带地形粘贴回原位 → 目标 (0,1) 仍是水 → 丢弃
  const snapshot = snapshotRegion({
    grid: mapDraft.map,
    units: [{ side: "enemyUnits", index: 0, x: 0, y: 1, classId: "berserker" }],
    rect: { x: 0, y: 0, width: 2, height: 2 },
  })
  const frozen = deepFreeze(JSON.parse(JSON.stringify(mapDraft)))
  const { document: next, droppedUnits } = applyRegionPaste(frozen, snapshot, 0, 0, { includeTerrain: false })
  assert.equal(droppedUnits, 1, "水格上的单位被丢弃并计数")
  assert.equal(next.enemyUnits.length, 0, "丢弃后不落盘该单位")
  // 若快照把地形一起贴过来（含水），同样丢弃：可站性按粘贴后地形判定
  const withTerrain = applyRegionPaste(frozen, snapshot, 0, 0)
  assert.equal(withTerrain.droppedUnits, 1, "目标 (0,1)=快照地形 (0,1)=水 → 丢弃")
  assert.equal(terrainGrid(withTerrain.document).grid[1][0], "water", "快照水地形已贴到目标")
})

test("isRegionPasteValid：目标矩形完整界内即合法（粘贴预览数据源）", () => {
  const snapshot = { width: 2, height: 2, terrain: [["plain", "plain"], ["plain", "plain"]], units: [] }
  assert.equal(isRegionPasteValid(rowsDraft, snapshot, 0, 0), true)
  assert.equal(isRegionPasteValid(rowsDraft, snapshot, 1, 1), true, "(1,1) 起 2×2 恰好贴齐 3×3 右下角")
  assert.equal(isRegionPasteValid(rowsDraft, snapshot, 2, 2), false)
  assert.equal(isRegionPasteValid(rowsDraft, snapshot, -1, 0), false)
})

test("applyRegionMove：区域整体平移（五层随行，源区域清空）", () => {
  const draft = {
    id: "move_draft",
    map: mapDraft.map,
    playerUnits: [{ class: "swordsman", x: 1, y: 0 }],
    tile_overrides: { "1,0": { asset_id: "assetF" } },
    props: [{ x: 1, y: 0, asset_id: "prop1" }],
  }
  const frozen = deepFreeze(JSON.parse(JSON.stringify(draft)))
  // 源 (0,0)-(1,1)：forest+覆盖+植物+玩家 (1,0)；移 (+1,+1) → 目标 (1,1)-(2,2)
  const { document: next, droppedUnits, moved } = applyRegionMove(frozen, { x: 0, y: 0, width: 2, height: 2 }, 1, 1)
  assert.equal(moved, true)
  assert.equal(droppedUnits, 0, "玩家 (1,0)→(2,1) 落在快照地形 plain 上，保留")
  const grid = terrainGrid(next).grid
  assert.equal(grid[0][0], "plain", "源区域地形回平原")
  assert.equal(grid[0][1], "plain")
  // grid 为 [y][x]；target (tx+dx,ty+dy) ← snapshot[dy][dx]：
  // 源 (0,0) plain→(1,1)；森林 (1,0)→(2,1)=grid[1][2]；水 (0,1)→(1,2)=grid[2][1]
  assert.equal(grid[1][1], "plain")
  assert.equal(grid[1][2], "forest", "森林随行")
  assert.equal(grid[2][1], "water", "水随行")
  assert.equal(grid[2][2], "plain")
  assert.equal(next.playerUnits.length, 1)
  assert.equal(next.playerUnits[0].x, 2)
  assert.equal(next.playerUnits[0].y, 1)
  assert.equal(next.tile_overrides["2,1"].asset_id, "assetF", "覆盖随行（源键 1,0 → 目标 2,1）")
  assert.equal(next.tile_overrides["1,0"], undefined, "源覆盖随移动带走")
  assert.deepEqual(next.props.map((p) => [p.x, p.y, p.asset_id]), [[2, 1, "prop1"]], "植物随行")
})

test("applyRegionMove：清空方块移除源格柱体和贴图，保留重叠目标和普通 0 层格", () => {
  const draft = deepFreeze({
    ...rowsDraft,
    rows: ["mf.", "...", "..."],
    block_layout: { version: 1, default_z: 4, cells: [{ x: 0, y: 0, z: 7 }, { x: 1, y: 0, z: 0 }] },
    tile_overrides: { "0,0": { asset_id: "original" } },
  })
  const source = { x: 0, y: 0, width: 2, height: 1 }
  const { document } = applyRegionMove(draft, source, 1, 0, undefined, { mode: "empty" })
  assert.equal(isBlockCellEmpty(document.block_layout, 0, 0), true)
  assert.equal(blockLayoutLevelAt(document.block_layout, 0, 0), 0)
  assert.equal(isBlockCellEmpty(document.block_layout, 1, 0), false)
  assert.equal(blockLayoutLevelAt(document.block_layout, 1, 0), 7)
  assert.equal(isBlockCellEmpty(document.block_layout, 2, 0), false)
  assert.equal(blockLayoutLevelAt(document.block_layout, 2, 0), 0)
  assert.deepEqual(document.tile_overrides, { "1,0": { asset_id: "original" } })

  const movedAgain = applyRegionMove(document, source, 0, 1, undefined, { mode: "empty" }).document
  assert.equal(isBlockCellEmpty(movedAgain.block_layout, 0, 1), true)
  assert.equal(isBlockCellEmpty(movedAgain.block_layout, 1, 1), false)
  assert.equal(blockLayoutLevelAt(movedAgain.block_layout, 1, 1), 7)
  const painted = applyTerrainStroke(movedAgain, ["0,1"], "plain")
  assert.equal(isBlockCellEmpty(painted.block_layout, 0, 1), false)
  const raised = applyHeightStroke(movedAgain, ["0,1"], 1)
  assert.equal(isBlockCellEmpty(raised.block_layout, 0, 1), false)
  assert.equal(blockLayoutLevelAt(raised.block_layout, 0, 1), 1)
})

test("applyRegionMove：方块填充只写腾出的格子，支持内置地形和素材覆盖", () => {
  const draft = deepFreeze({
    ...rowsDraft,
    rows: ["mf.", "...", "..."],
    tile_overrides: { "0,0": { asset_id: "original" } },
  })
  const source = { x: 0, y: 0, width: 2, height: 1 }
  const move = (block) => applyRegionMove(draft, source, 1, 0, undefined, { mode: "block", block }).document
  const terrain = move({ kind: "terrain", id: "water" })
  assert.deepEqual(terrainGrid(terrain).grid[0], ["water", "mountain", "forest"])
  assert.equal(blockLayoutLevelAt(terrain.block_layout, 0, 0), 1)
  assert.equal(blockLayoutLevelAt(terrain.block_layout, 1, 0), 5)
  assert.deepEqual(terrain.tile_overrides, { "1,0": { asset_id: "original" } })

  const asset = move({ kind: "asset", id: "fill" })
  assert.deepEqual(terrainGrid(asset).grid[0], ["plain", "mountain", "forest"])
  assert.equal(blockLayoutLevelAt(asset.block_layout, 0, 0), 2)
  assert.deepEqual(asset.tile_overrides, { "0,0": { asset_id: "fill" }, "1,0": { asset_id: "original" } })
})

test("applyRegionMove：边缘填充从未被覆盖的外围格向内延伸地形、高度和覆盖", () => {
  const draft = deepFreeze({
    ...rowsDraft,
    rows: ["m..w", "...w", "...w", "f..."],
    block_layout: { version: 1, default_z: 3, cells: [{ x: 0, y: 3, z: 7 }] },
    tile_overrides: { "0,3": { asset_id: "edge" }, "0,0": { asset_id: "moving" } },
    props: [{ x: 0, y: 3, asset_id: "tree" }],
  })
  const source = { x: 0, y: 0, width: 3, height: 3 }
  const { document } = applyRegionMove(draft, source, 1, 0, undefined, { mode: "edge" })
  assert.equal(terrainGrid(document).grid[0][1], "mountain")
  assert.equal(document.tile_overrides["1,0"].asset_id, "moving")
  for (let y = 0; y < 3; y++) {
    assert.equal(terrainGrid(document).grid[y][0], "forest")
    assert.equal(blockLayoutLevelAt(document.block_layout, 0, y), 7)
    assert.equal(document.tile_overrides[`0,${y}`].asset_id, "edge")
  }
  assert.deepEqual(document.props, draft.props)

  const noEdge = { ...rowsDraft, rows: draft.rows.slice(0, 3) }
  const move = (mode) => applyRegionMove(noEdge, source, 1, 0, undefined, { mode }).document
  assert.deepEqual(move("edge"), move("empty"))
})

test("批量旋转按最终占地校验，保留建筑顺序和实例字段", () => {
  const draft = deepFreeze({
    rows: Array(5).fill("....."),
    buildings: [
      { instance_id: "a", asset_id: "hall", x: 1, y: 1, rotation: 0, name: "A" },
      { instance_id: "b", asset_id: "hall", x: 0, y: 2, rotation: 0 },
      { instance_id: "c", asset_id: "hut", x: 4, y: 4, rotation: 0 },
    ],
  })
  const footprints = { hall: { w: 2, h: 1 } }
  const rotated = applyBuildingBatchAdjustment(draft, ["a", "b"], "clockwise", footprints)
  assert.deepEqual(rotated.buildings.map(({ instance_id, rotation }) => [instance_id, rotation]), [["a", 1], ["b", 1], ["c", 0]])
  assert.equal(rotated.buildings[0].name, "A")
  assert.strictEqual(rotated.buildings[2], draft.buildings[2])
  assert.deepEqual(applyBuildingBatchAdjustment(rotated, ["a", "b"], "counterclockwise", footprints), draft)
  assertBattlefieldError(() => applyBuildingBatchAdjustment(draft, ["a", "c"], "clockwise", footprints), "buildings.instance_id", "重叠")
})

test("批量缩放让各建筑宽度变化一格，达到最小时跳过该建筑", () => {
  const draft = deepFreeze({
    rows: Array(5).fill("........"),
    buildings: [
      { instance_id: "a", asset_id: "hall", x: 0, y: 0, rotation: 0 },
      { instance_id: "b", asset_id: "hut", x: 4, y: 0, rotation: 0 },
    ],
  })
  const footprints = { hall: { w: 2, h: 1 } }
  const enlarged = applyBuildingBatchAdjustment(draft, ["a", "b"], "grow", footprints)
  assert.deepEqual(enlarged.buildings.map(({ scale }) => scale), [1.5, 2])
  const shrank = applyBuildingBatchAdjustment(draft, ["a", "b"], "shrink", footprints)
  assert.equal(shrank.buildings[0].scale, 0.5)
  assert.strictEqual(shrank.buildings[1], draft.buildings[1])
  assert.strictEqual(applyBuildingBatchAdjustment(shrank, ["a", "b"], "shrink", footprints), shrank)
})

test("批量删除只移除选中的建筑和植物，同格植物按原索引区分", () => {
  const draft = deepFreeze({
    ...rowsDraft,
    buildings: [{ instance_id: "a" }, { instance_id: "b" }],
    props: [{ x: 0, y: 0, asset_id: "pine" }, { x: 0, y: 0, asset_id: "oak" }, { x: 2, y: 1, asset_id: "grass" }],
  })
  const deleted = removeSelectedScenery(draft, ["b"], [0, 2])
  assert.deepEqual(deleted.buildings, [draft.buildings[0]])
  assert.deepEqual(deleted.props, [draft.props[1]])
})

test("批量移动建筑保留相对位置和实例字段，允许进入其他已选建筑原来的占地", () => {
  const draft = deepFreeze({
    rows: Array(5).fill("......"),
    buildings: [
      { instance_id: "a", asset_id: "hall", x: 0, y: 0, rotation: 1, scale: 1.5 },
      { instance_id: "b", asset_id: "hut", x: 2, y: 1, rotation: 0 },
      { instance_id: "c", asset_id: "hut", x: 5, y: 4, rotation: 0 },
    ],
    props: [{ x: 0, y: 2, asset_id: "tree" }],
  })
  const footprints = { hall: { w: 2, h: 1 } }
  const moved = applyBuildingsMove(draft, ["a", "b"], 2, 1, footprints)
  assert.deepEqual(moved.buildings, [
    { ...draft.buildings[0], x: 2, y: 1 },
    { ...draft.buildings[1], x: 4, y: 2 },
    draft.buildings[2],
  ])
  assert.strictEqual(moved.buildings[2], draft.buildings[2])
  assert.strictEqual(moved.props, draft.props)
  assert.strictEqual(applyBuildingsMove(draft, ["a", "b"], 0, 0, footprints), draft)
})

test("批量移动建筑在任一目标越界或与建筑、单位碰撞时整笔拒绝", () => {
  const draft = deepFreeze({
    rows: Array(4).fill("....."),
    buildings: [
      { instance_id: "a", asset_id: "hut", x: 0, y: 0, rotation: 0 },
      { instance_id: "b", asset_id: "hut", x: 2, y: 0, rotation: 0 },
      { instance_id: "c", asset_id: "hut", x: 3, y: 1, rotation: 0 },
    ],
    playerUnits: [{ class: "swordsman", x: 3, y: 2 }],
  })
  const move = (dx, dy) => applyBuildingsMove(draft, ["a", "b"], dx, dy)
  assertBattlefieldError(() => move(3, 0), "buildings.x", "越界")
  assertBattlefieldError(() => move(1, 1), "buildings.instance_id", "既有建筑")
  assertBattlefieldError(() => move(1, 2), "buildings.instance_id", "playerUnits")
  assert.deepEqual(draft.buildings.map(({ x, y }) => [x, y]), [[0, 0], [2, 0], [3, 1]])
})

test("applyBuildingMove：仅平移指定的旋转缩放建筑，越界和占用冲突整笔拒绝", () => {
  const draft = deepFreeze({
    rows: ["......", "......", "......", "......", "......"],
    buildings: [
      { instance_id: "hall", asset_id: "hall", x: 0, y: 0, rotation: 1, scale: 1.5 },
      { instance_id: "hut", asset_id: "hut", x: 3, y: 4, rotation: 0 },
    ],
    playerUnits: [{ class: "swordsman", x: 4, y: 2 }],
    props: [{ asset_id: "fern", x: 0, y: 0 }],
  })
  const footprints = { hall: { w: 2, h: 1 } }
  const moved = applyBuildingMove(draft, "hall", 2, 0, footprints)
  assert.deepEqual(moved.buildings, [{ ...draft.buildings[0], x: 2 }, draft.buildings[1]])
  assert.strictEqual(moved.buildings[1], draft.buildings[1])
  assert.strictEqual(moved.rows, draft.rows)
  assert.strictEqual(moved.playerUnits, draft.playerUnits)
  assert.strictEqual(moved.props, draft.props)
  assert.strictEqual(applyBuildingMove(draft, "hall", 0, 0, footprints), draft)
  assertBattlefieldError(() => applyBuildingMove(draft, "hall", 5, 0, footprints), "buildings.x", "越界")
  assertBattlefieldError(() => applyBuildingMove(draft, "hall", 2, 2, footprints), "buildings.instance_id", "既有建筑")
  assertBattlefieldError(() => applyBuildingMove(draft, "hall", 3, 0, footprints), "buildings.instance_id", "playerUnits")
})

test("applyRegionMove：完整建筑和两种植物一起平移，保留实例和原始字段", () => {
  const draft = deepFreeze({
    id: "move_scenery",
    rows: ["......", "......", "......", "......"],
    buildings: [
      { instance_id: "tower", asset_id: "tower", x: 0, y: 0, rotation: 1 },
      { instance_id: "partial", asset_id: "tower", x: 2, y: 0, rotation: 0 },
      { instance_id: "hut", asset_id: "hut", x: 1, y: 1, rotation: 3 },
    ],
    props: [
      { x: 0, y: 1, texture: "res://tree.png" },
      { x: 2, y: 1, asset_id: "fern" },
      { x: 3, y: 2, asset_id: "old_target_prop" },
      { x: 5, y: 3, asset_id: "outside" },
    ],
  })
  const next = applyRegionMove(draft, { x: 0, y: 0, width: 3, height: 2 }, 1, 1, {
    tower: { w: 2, h: 1 },
  }).document

  assert.deepEqual(next.buildings, [
    { ...draft.buildings[0], x: 1, y: 1 },
    draft.buildings[1],
    { ...draft.buildings[2], x: 2, y: 2 },
  ])
  assert.strictEqual(next.buildings[1], draft.buildings[1], "只选中部分占地的建筑不移动")
  assert.deepEqual(next.props, [
    { x: 1, y: 2, texture: "res://tree.png" },
    { x: 3, y: 2, asset_id: "fern" },
    draft.props[3],
  ])
})

test("applyRegionMove：旋转后的建筑与目标建筑重叠时整笔拒绝", () => {
  const draft = deepFreeze({
    id: "blocked_scenery",
    rows: ["....", "....", "...."],
    buildings: [
      { instance_id: "tower", asset_id: "tower", x: 0, y: 0, rotation: 1 },
      { instance_id: "blocker", asset_id: "hut", x: 1, y: 2, rotation: 0 },
    ],
    props: [{ x: 1, y: 0, texture: "res://tree.png" }],
  })
  assertBattlefieldError(
    () => applyRegionMove(draft, { x: 0, y: 0, width: 2, height: 2 }, 1, 1, { tower: { w: 2, h: 1 } }),
    "buildings.instance_id",
    "占用重叠",
  )
  assert.deepEqual(draft.props, [{ x: 1, y: 0, texture: "res://tree.png" }])
  assert.equal(draft.buildings[0].x, 0)
})

test("applyRegionMove：单位移到不可站地形 → 丢弃计数", () => {
  const frozen = deepFreeze(JSON.parse(JSON.stringify(mapDraft)))
  // 敌方 (0,1) 在源 (0,0)-(1,1) 内；移 (+1,+1) → 落 (1,2) = 快照地形 (0,1) = 水
  const { document: next, droppedUnits } = applyRegionMove(frozen, { x: 0, y: 0, width: 2, height: 2 }, 1, 1)
  assert.equal(droppedUnits, 1)
  assert.equal(next.enemyUnits.length, 0)
  assert.equal(next.playerUnits.length, 1, "玩家 (1,0)→(2,1) 保留")
})

test("applyRegionMove：零偏移 no-op；源/目标越界整笔抛错", () => {
  const draft = JSON.parse(JSON.stringify(mapDraft))
  const noop = applyRegionMove(draft, { x: 0, y: 0, width: 2, height: 2 }, 0, 0)
  assert.equal(noop.moved, false)
  assert.strictEqual(noop.document, draft, "no-op 返回原引用")
  assertBattlefieldError(
    () => applyRegionMove(draft, { x: 0, y: 0, width: 3, height: 3 }, 1, 0),
    "region",
    "移动目标越界",
  )
  assertBattlefieldError(
    () => applyRegionMove(draft, { x: 2, y: 2, width: 2, height: 2 }, 1, 0),
    "region",
    "区域越界",
  )
  assert.deepEqual(draft, JSON.parse(JSON.stringify(mapDraft)), "抛错时输入完好")
})

test("applyRegionRotation：矩形顺时针旋转，地形、层高、覆盖、单位和景物一起旋转", () => {
  const draft = deepFreeze({
    rows: [".pfm..", ".wgv..", "......", "......"],
    block_layout: { version: 1, default_z: 2, cells: [{ x: 3, y: 0, z: 5 }] },
    tile_overrides: { "3,0": { asset_id: "road" }, "1,2": { asset_id: "old" } },
    props: [{ x: 1, y: 1, texture: "res://tree.png" }, { x: 2, y: 1, asset_id: "fern" }],
    buildings: [{ instance_id: "hall", asset_id: "hall", x: 1, y: 0, rotation: 0, scale: 0.75 }],
    playerUnits: [{ x: 3, y: 1, class: "swordsman", asset_id: "hero" }],
    enemyUnits: [{ x: 5, y: 3, class: "berserker" }],
  })
  const source = { x: 1, y: 0, width: 3, height: 2 }
  const footprints = { hall: { w: 2, h: 1 } }
  const { document, rect } = applyRegionRotation(draft, source, 1, footprints)
  assert.deepEqual(rect, { x: 1, y: 0, width: 2, height: 3 })
  assert.deepEqual(terrainGrid(document).grid.slice(0, 3).map((row) => row.slice(1, 4)), [
    ["water", "plain", "plain"],
    ["grass", "forest", "plain"],
    ["village", "mountain", "plain"],
  ])
  assert.equal(blockLayoutLevelAt(document.block_layout, 2, 2), 5)
  assert.equal(blockLayoutLevelAt(document.block_layout, 3, 0), 2)
  assert.deepEqual(document.tile_overrides, { "2,2": { asset_id: "road" } })
  assert.deepEqual(document.props, [
    { x: 1, y: 0, texture: "res://tree.png" }, { x: 1, y: 1, asset_id: "fern" },
  ])
  assert.deepEqual(document.buildings, [{ ...draft.buildings[0], x: 2, y: 0, rotation: 1 }])
  assert.deepEqual(document.playerUnits, [{ ...draft.playerUnits[0], x: 1, y: 2 }])
  assert.strictEqual(document.enemyUnits[0], draft.enemyUnits[0])

  const counterClockwise = applyRegionRotation(draft, source, -1, footprints)
  assert.deepEqual(counterClockwise.rect, rect)
  assert.deepEqual(counterClockwise.document.buildings, [{ ...draft.buildings[0], x: 1, y: 1, rotation: 3 }])
  assert.deepEqual(counterClockwise.document.playerUnits, [{ ...draft.playerUnits[0], x: 2, y: 0 }])
  assert.strictEqual(applyRegionRotation(draft, source, 4, footprints).document, draft)
})

test("applyRegionRotation：越界、跨选区建筑和目标外部单位均整笔拒绝", () => {
  const draft = deepFreeze({ rows: [".....", ".....", ".....", "....."] })
  assertBattlefieldError(
    () => applyRegionRotation(draft, { x: 4, y: 0, width: 1, height: 2 }, 1),
    "region", "超出地图边界",
  )
  const rect = { x: 1, y: 0, width: 3, height: 2 }
  const withBuilding = deepFreeze({
    ...draft,
    buildings: [{ instance_id: "crossing", asset_id: "hall", x: 0, y: 0, rotation: 0 }],
  })
  assertBattlefieldError(
    () => applyRegionRotation(withBuilding, rect, 1, { hall: { w: 2, h: 1 } }),
    "buildings.instance_id", "跨越选区",
  )
  const withUnit = deepFreeze({ ...draft, playerUnits: [{ class: "swordsman", x: 2, y: 2 }] })
  assertBattlefieldError(() => applyRegionRotation(withUnit, rect, 1), "playerUnits", "选区外的单位")
})

test("applyRegionRotation：保留自定义图例、双字段优先级和字符串矩阵空格", () => {
  const source = { x: 0, y: 0, width: 2, height: 1 }
  const rows = deepFreeze({ rows: ["fm", "ww"], map: [["plain"]], legend: { ".": "water", p: "water" } })
  const rotatedRows = applyRegionRotation(rows, source, 1).document
  assert.deepEqual(terrainGrid(rotatedRows).grid, [["forest", "plain"], ["mountain", "water"]])
  assert.equal(rotatedRows.rows[0][0], "f")
  assert.equal(rotatedRows.legend[rotatedRows.rows[0][1]], "plain")
  assert.strictEqual(rotatedRows.map, rows.map)

  const matrix = deepFreeze({ map: [" forest  mountain ", ["water", "water"]] })
  assert.deepEqual(applyRegionRotation(matrix, source, 1).document.map, [
    " forest  plain ", ["mountain", "water"],
  ])
})

test("3D 移动升降：多选建筑占地同步限高，选区可整体降低", () => {
  const draft = deepFreeze({
    ...rowsDraft,
    buildings: [
      { instance_id: "a", x: 0, y: 0, asset_id: "hall" },
      { instance_id: "b", x: 2, y: 2, asset_id: "hut" },
    ],
    block_layout: { version: 1, default_z: 4, cells: [{ x: 1, y: 0, z: 15 }] },
  })
  const footprints = { buildingFootprints: { hall: { w: 2, h: 1 } } }
  const raised = applyMoveHeight(draft, undefined, ["a", "b"], 3, footprints)
  const level = (x, y) => blockLayoutLevelAt(raised.block_layout, x, y)
  assert.deepEqual([level(0, 0), level(1, 0), level(2, 2), level(0, 1)], [5, 16, 5, 4])
  assert.strictEqual(raised.buildings, draft.buildings)
  const lowered = applyMoveHeight(raised, { x: 0, y: 1, width: 3, height: 2 }, undefined, -3, footprints)
  assert.equal(blockLayoutLevelAt(lowered.block_layout, 2, 2), 2)
  assert.equal(blockLayoutLevelAt(lowered.block_layout, 0, 1), 1)
})

test("互换建筑：命中非锚点也交换原位置，保留朝向和自定义字段", () => {
  const a = { instance_id: "a", asset_id: "tower", x: 0, y: 0, note: "keep" }
  const b = { instance_id: "b", asset_id: "hall", x: 3, y: 1, rotation: 1 }
  const draft = deepFreeze({ rows: Array(4).fill("......"), buildings: [a, b] })
  const plan = planBuildingSwap(draft, ["a"], 3, 2, { hall: { w: 2, h: 1 } })
  assert.equal(plan.otherId, "b")
  assert.deepEqual(plan.document.buildings, [{ ...a, x: 3, y: 1 }, { ...b, x: 0, y: 0 }])
})

test("互换建筑：目标同时覆盖建筑与任一阵营角色时拒绝，回程也校验占地", () => {
  const draft = deepFreeze({
    rows: Array(3).fill("......"),
    buildings: [
      { instance_id: "a", asset_id: "hall", x: 0, y: 0 },
      { instance_id: "b", asset_id: "hut", x: 3, y: 0 },
    ],
  })
  for (const side of ["playerUnits", "enemyUnits", "npcUnits"]) {
    const doc = { ...draft, [side]: [{ characterId: "hero", x: 4, y: 0 }] }
    assert.throws(() => planBuildingSwap(doc, ["a"], 3, 0, { hall: { w: 2, h: 1 } }), /角色/)
  }
  const occupied = { ...draft, playerUnits: [{ class: "swordsman", x: 1, y: 0 }] }
  assert.throws(() => planBuildingSwap(occupied, ["a"], 3, 0, { hut: { w: 2, h: 1 } }), /playerUnits/)
  assert.throws(() => planBuildingSwap(draft, ["a", "b"], 1, 0), /单独/)
  assert.throws(() => planBuildingSwap(draft, ["a"], 1, 0), /没有可互换/)
})
