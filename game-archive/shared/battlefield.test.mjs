import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { test } from "node:test"
import { join } from "node:path"
import { FIXED_PROJECT_ID, REPO_ROOT } from "../game-paths.mjs"
import {
  BattlefieldError,
  DEFAULT_LEGEND,
  TERRAIN_IDS,
  applyMapType,
  eraseScenery,
  inspectBattlefield,
  isStandableTerrain,
  moveUnit,
  placeBuilding,
  placeUnit,
  removeUnit,
  setTerrain,
  setUnitMeta,
  setVictory,
  terrainGrid,
  scaledBuildingFootprint,
} from "./battlefield.mjs"

// battlefield.test.mjs — shared/battlefield.mjs 的契约测试。
// 验收对应 plans/game-archive-execution-plan.md P1.4：
//   * 三种地形形状（rows 字符画 / map 矩阵 / map 空格字符串）与图例、rows 优先级；
//   * 共享纯函数保留嵌套值与数组顺序（含真实夹具的整文档 JSON 往返）；
//   * 显式 block_layout 地形只读，单位仍可编辑、建筑层无损保留；
//   * 落点/胜利条件校验与 Godot battlefield_loader.gd 同口径；
//   * 对任意 JSON 输入安全处理（只抛 BattlefieldError，绝不抛原生 TypeError）。

// 旧内置地图已迁至归档，避免依赖正在编辑的项目草稿。
const fixtureDir = join(REPO_ROOT, "game-archive", "server_data", "projects", FIXED_PROJECT_ID, "maps")
const fixtures = readdirSync(fixtureDir).filter((file) => file.endsWith(".json"))
  .map((file) => JSON.parse(readFileSync(join(fixtureDir, file), "utf8")).document)
const readFixture = (name) => structuredClone(fixtures.find((doc) => doc.id === name))

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function deepFreeze(value) {
  if (Array.isArray(value)) value.forEach(deepFreeze)
  else if (isPlainObject(value)) Object.values(value).forEach(deepFreeze)
  return Object.freeze(value)
}

test("擦除植物与旋转建筑的任意占地格，保留地形、单位和未命中的素材", () => {
  const document = deepFreeze({
    rows: ["....", "....", "...."],
    block_layout: { default_z: 2 },
    tile_overrides: { "1,1": { asset_id: "grass" } },
    playerUnits: [{ x: 1, y: 1, class: "fighter" }],
    props: [{ x: 1, y: 1, texture: "legacy" }, { x: 3, y: 2, asset_id: "tree" }],
    buildings: [{ instance_id: "b1", asset_id: "shed", x: 0, y: 1, rotation: 1 }],
  })
  const footprints = { shed: { w: 1, h: 2 } }
  assert.equal(eraseScenery(document, ["0,0"], footprints), document)
  const next = eraseScenery(document, ["1,1", "1,1"], footprints)
  assert.equal(next.buildings, undefined)
  assert.deepEqual(next.props, [document.props[1]])
  for (const key of ["rows", "block_layout", "tile_overrides", "playerUnits"]) {
    assert.equal(next[key], document[key])
  }
  assert.equal(eraseScenery(next, ["3,2"], footprints).props, undefined)
})

test("擦除笔划保留锁定建筑，同时擦除命中的其他景物", () => {
  const locked = { instance_id: "b1", asset_id: "shed", x: 0, y: 1, rotation: 1 }
  const document = deepFreeze({
    rows: ["....", "...."],
    props: [{ x: 3, y: 1, asset_id: "tree" }],
    buildings: [locked, { instance_id: "b2", asset_id: "shed", x: 2, y: 0, rotation: 0 }],
  })
  const footprints = { shed: { w: 1, h: 2 } }
  const lockedIds = new Set(["b1"])
  assert.equal(eraseScenery(document, ["1,1"], footprints, lockedIds), document)
  const next = eraseScenery(document, ["1,1", "2,1", "3,1"], footprints, lockedIds)
  assert.deepEqual(next.buildings, [locked])
  assert.equal(next.props, undefined)
})

test("建筑缩放按比例向上取整，并参与重叠、越界和擦除校验", () => {
  assert.deepEqual(scaledBuildingFootprint({ w: 2, h: 3 }, 1.5), { w: 3, h: 5 })
  const base = { rows: ["......", "......", "......", "......"], playerUnits: [], enemyUnits: [] }
  const footprints = { hall: { w: 2, h: 1 } }
  const placed = placeBuilding(base, {
    instanceId: "hall-1", assetId: "hall", x: 1, y: 1, rotation: 0, scale: 1.5,
  }, { footprints })
  assert.deepEqual(placed.buildings[0], {
    instance_id: "hall-1", asset_id: "hall", x: 1, y: 1, rotation: 0, scale: 1.5,
  })
  assert.throws(
    () => placeBuilding(placed, { instanceId: "hall-2", assetId: "hall", x: 3, y: 1, rotation: 0 }, { footprints }),
    /占用重叠/,
  )
  assert.throws(
    () => placeBuilding(base, { instanceId: "hall-2", assetId: "hall", x: 4, y: 1, rotation: 0, scale: 2 }, { footprints }),
    /占用越界/,
  )
  assert.equal(eraseScenery(placed, ["3,2"], footprints).buildings, undefined)
})

// 抛错断言：类型、path 精确相等、消息包含全部片段。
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

// server/maps.test.mjs 同款最小草稿（3×3 字符画与 3×2 矩阵，防横纵互换）。
const rowsDraft = {
  id: "rows_draft",
  name: "字符画草稿",
  rows: ["...", ".f.", "..."],
  playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
  enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
}
const matrixDraft = {
  id: "matrix_draft",
  name: "矩阵草稿",
  map: [
    ["plain", "forest", "plain"],
    ["water", "plain", "plain"],
  ],
  playerUnits: [{ class: "archer", name: "薇拉", level: 2, x: 0, y: 0 }],
  enemyUnits: [{ class: "lancer", name: "银枪", level: 3, x: 2, y: 1 }],
}

test("inspect 真实夹具：四张内置战场的网格与警告", () => {
  const arena = inspectBattlefield(readFixture("arena_1v1"))
  assert.equal(arena.grid.length, 5)
  assert.equal(arena.grid[0].length, 5)
  assert.ok(arena.grid.every((row) => row.every((cell) => cell === "plain")))
  assert.deepEqual(arena.warnings, [])
  assert.equal(arena.terrainReadOnly, false)

  const river = inspectBattlefield(readFixture("river_crossing"))
  assert.equal(river.grid.length, 11)
  assert.equal(river.grid[0].length, 13)
  assert.equal(river.grid[0][5], "water")
  assert.equal(river.grid[4][3], "village")
  assert.equal(river.grid[8][8], "fort")
  assert.equal(river.grid[10][10], "plain")
  assert.deepEqual(river.warnings, [])
  assert.equal(river.terrainReadOnly, false)

  const ambush = inspectBattlefield(readFixture("ambush_reinforce"))
  assert.equal(ambush.grid.length, 6)
  assert.equal(ambush.grid[0].length, 7)
  assert.equal(ambush.grid[1][0], "mountain")
  assert.equal(ambush.grid[3][2], "forest")
  assert.equal(ambush.warnings.length, 1)
  assert.ok(ambush.warnings[0].includes("reinforcements"))
  assert.equal(ambush.terrainReadOnly, false)

  const building = inspectBattlefield(readFixture("building_demo"))
  assert.equal(building.grid.length, 10)
  assert.equal(building.grid[0].length, 12)
  assert.ok(building.grid.every((row) => row.every((cell) => cell === "plain")))
  assert.equal(building.terrainReadOnly, true)
  assert.equal(building.warnings.length, 1)
  assert.ok(building.warnings[0].includes("user_assets"))
})

test("战场环境字段校验 ID、天气与 0..23 小时时间", () => {
  const document = {
    ...rowsDraft,
    bgm: "bgm_battle_boss",
    weather: "rain",
    time_of_day: 21,
  }
  assert.equal(inspectBattlefield(document).grid[0].length, 3)
  assertBattlefieldError(() => inspectBattlefield({ ...document, bgm: "../escape" }), "bgm", "BGM")
  assertBattlefieldError(() => inspectBattlefield({ ...document, weather: "fog" }), "weather", "天气")
  assertBattlefieldError(() => inspectBattlefield({ ...document, time_of_day: 24 }), "time_of_day", "time_of_day")
})

test("server 同款草稿与 6000 宽大图：inspect 不设尺寸上限", () => {
  assert.equal(inspectBattlefield(rowsDraft).grid[1][1], "forest")
  const matrix = inspectBattlefield(matrixDraft)
  assert.equal(matrix.grid[1][0], "water")
  assert.equal(matrix.grid[1][2], "plain")

  const big = {
    id: "big_draft",
    rows: Array.from({ length: 3 }, () => ".".repeat(6000)),
    playerUnits: [{ class: "swordsman", name: "罗兰", x: 0, y: 0 }],
    enemyUnits: [{ class: "berserker", name: "血斧", x: 1, y: 0 }],
  }
  const inspected = inspectBattlefield(big)
  assert.equal(inspected.grid[2].length, 6000)
  // 大图上编辑同样可用（线性复杂度，无共享解析耗尽）。
  const placed = placeUnit(big, "enemyUnits", "archer", 2, 2)
  assert.equal(placed.enemyUnits.length, 2)
})

test("setTerrain rows：只改目标行，其余行与输入共享引用", () => {
  const arena = readFixture("arena_1v1")
  const frozen = deepFreeze(arena)
  const edited = setTerrain(frozen, 2, 1, "forest")
  assert.notEqual(edited, frozen)
  assert.equal(edited.rows[1], "..f..")
  assert.equal(edited.rows[0], frozen.rows[0])
  assert.strictEqual(edited.rows[0], frozen.rows[0])
  assert.strictEqual(edited.rows[2], frozen.rows[2])
  assert.strictEqual(edited.playerUnits, frozen.playerUnits)
  // 整文档 JSON 往返：除目标行外逐字节一致。
  const expected = readFixture("arena_1v1")
  expected.rows[1] = "..f.."
  assert.equal(JSON.stringify(edited), JSON.stringify(expected))
  // 输入未被修改。
  assert.deepEqual(arena, readFixture("arena_1v1"))

  // 同地形 no-op：返回原引用。
  assert.strictEqual(setTerrain(arena, 0, 0, "plain"), arena)
  // 越界与非法参数。
  assertBattlefieldError(() => setTerrain(arena, 5, 0, "forest"), "x", "越界")
  assertBattlefieldError(() => setTerrain(arena, 0, 9, "forest"), "y", "越界")
  assertBattlefieldError(() => setTerrain(arena, 1.5, 0, "forest"), "x", "整数")
  assertBattlefieldError(() => setTerrain(arena, 0, 0, "lava"), "terrain", "未知地形")
})

test("setTerrain map 字符串行：token 原位替换并保留空格布局", () => {
  const river = readFixture("river_crossing")
  const frozen = deepFreeze(river)
  const edited = setTerrain(frozen, 12, 10, "forest")
  assert.equal(edited.map[10], "plain plain plain forest plain water water water forest plain plain plain forest")
  assert.strictEqual(edited.map[0], frozen.map[0])
  assert.strictEqual(edited.map[9], frozen.map[9])

  // 多空格与首尾空格的行：只动 token，空格布局不变。
  const spaced = {
    map: ["  plain   forest  plain"],
    playerUnits: [{ class: "swordsman", x: 0, y: 0 }],
    enemyUnits: [{ class: "berserker", x: 2, y: 0 }],
  }
  const inspected = inspectBattlefield(spaced)
  assert.deepEqual(inspected.grid, [["plain", "forest", "plain"]])
  const editedSpaced = setTerrain(spaced, 1, 0, "rocky")
  assert.equal(editedSpaced.map[0], "  plain   rocky  plain")

  // 空字符串/纯空格行报错（与 loader 同口径）。
  assertBattlefieldError(() => inspectBattlefield({ map: ["   "], playerUnits: [], enemyUnits: [] }), "map[0]", "没有格子")
})

test("setTerrain map 矩阵：非方阵防横纵互换，行保持数组", () => {
  const draft = structuredClone(matrixDraft)
  const edited = setTerrain(draft, 2, 1, "forest")
  assert.deepEqual(edited.map[0], ["plain", "forest", "plain"])
  assert.deepEqual(edited.map[1], ["water", "plain", "forest"])
  assert.ok(Array.isArray(edited.map[1]))
  assert.notStrictEqual(edited.map[0], matrixDraft.map[0]) // 拷贝的是行容器……
  assert.deepEqual(edited.map[0], matrixDraft.map[0]) // ……但内容与原值一致
  // grid 语义：grid[y][x] 与 map[y][x] 一一对应（3 宽 × 2 高）。
  const inspected = inspectBattlefield(edited)
  assert.equal(inspected.grid[1][2], "forest")
  assert.equal(inspected.grid[0][1], "forest")
  assert.equal(inspected.warnings.length, 0)
})

test("rows 与 map 并存：rows 优先，map 原样保留不参与编辑", () => {
  const both = {
    rows: ["..", ".f"],
    map: [
      ["water", "water"],
      ["water", "water"],
    ],
    playerUnits: [{ class: "swordsman", x: 0, y: 0 }],
    enemyUnits: [{ class: "berserker", x: 1, y: 1 }],
  }
  const inspected = inspectBattlefield(both)
  assert.equal(inspected.grid[0][0], "plain") // 按 rows 解释，不是 map 的 water
  assert.equal(inspected.grid[1][1], "forest")
  assert.equal(inspected.warnings.length, 1)
  assert.ok(inspected.warnings[0].includes("rows"))
  assert.ok(inspected.warnings[0].includes("map"))

  const frozen = deepFreeze(both)
  const edited = setTerrain(frozen, 0, 0, "forest")
  assert.equal(edited.rows[0], "f.")
  assert.strictEqual(edited.map, frozen.map) // map 原样共享
  assert.deepEqual(edited.map, both.map)
})

test("图例：自定义覆盖、默认字形仍可用、无字形时铸新字符", () => {
  // 自定义图例覆盖默认：仍能用默认表里未被覆盖的字形反查。
  const custom = {
    rows: ["ab"],
    legend: { a: "forest", b: "rocky" },
    playerUnits: [{ class: "swordsman", x: 0, y: 0 }],
    enemyUnits: [{ class: "berserker", x: 1, y: 0 }],
  }
  assert.equal(inspectBattlefield(custom).grid[0][1], "rocky")
  const edited = setTerrain(custom, 0, 0, "plain")
  assert.equal(edited.rows[0], ".b") // "." 未被覆盖，仍是 plain 的主字形
  assert.strictEqual(edited.legend, custom.legend) // 未铸新字形时 legend 与输入共享引用

  // 铸新字形：把 plain 的默认字形全部改写后，设置 plain 需要新字符。
  const minted = {
    rows: ["xy"],
    legend: { x: "forest", y: "forest", ".": "forest", p: "forest" },
    playerUnits: [{ class: "swordsman", x: 0, y: 0 }],
    enemyUnits: [{ class: "berserker", x: 1, y: 0 }],
  }
  const mintedEdited = setTerrain(minted, 0, 0, "plain")
  const glyph = mintedEdited.rows[0][0]
  assert.equal(glyph, "a") // 备选表第一个未用字符
  assert.equal(mintedEdited.legend.a, "plain")
  assert.deepEqual(Object.keys(mintedEdited.legend), ["x", "y", ".", "p", "a"])
  assert.deepEqual(inspectBattlefield(mintedEdited).grid[0], ["plain", "forest"])

  // 图例键必须是单字符。
  assertBattlefieldError(
    () => inspectBattlefield({ rows: ["ab"], legend: { ab: "forest" }, playerUnits: [], enemyUnits: [] }),
    "legend",
    "单字符",
  )
  assertBattlefieldError(
    () => inspectBattlefield({ rows: ["ab"], legend: 5, playerUnits: [], enemyUnits: [] }),
    "legend",
    "对象",
  )
})

test("block_layout：地形只读，单位可编辑，建筑层无损往返", () => {
  const building = readFixture("building_demo")
  const frozen = deepFreeze(building)

  assertBattlefieldError(() => setTerrain(frozen, 2, 2, "forest"), "block_layout", "只读")

  // 单位编辑不受 block_layout 影响。
  const moved = moveUnit(frozen, "playerUnits", 0, 10, 5)
  const placed = placeUnit(moved, "enemyUnits", "assassin", 2, 2)
  // 建筑层/布局/素材与输入共享引用（未触碰）。
  assert.strictEqual(placed.block_layout, building.block_layout)
  assert.strictEqual(placed.buildings, building.buildings)
  assert.strictEqual(placed.user_assets, building.user_assets)
  assert.strictEqual(placed.rows, building.rows)
  assert.strictEqual(placed.legend, building.legend)
  assert.strictEqual(placed.hosting, building.hosting)

  // 整文档 JSON 往返：只有被编辑的单位变化（键序与嵌套顺序保真）。
  const expected = readFixture("building_demo")
  expected.playerUnits[0].x = 10
  expected.playerUnits[0].y = 5
  expected.enemyUnits.push({ class: "assassin", x: 2, y: 2 })
  assert.equal(JSON.stringify(placed), JSON.stringify(expected))
})

test("placeUnit：追加条目、落点冲突与地形拦截", () => {
  const draft = structuredClone(matrixDraft)
  const edited = placeUnit(draft, "playerUnits", "archer", 1, 0)
  assert.equal(edited.playerUnits.length, 2)
  assert.deepEqual(edited.playerUnits[1], { class: "archer", x: 1, y: 0 })
  assert.strictEqual(edited.playerUnits[0], draft.playerUnits[0])
  assert.strictEqual(edited.enemyUnits, draft.enemyUnits)
  assert.ok(inspectBattlefield(edited).warnings.length === 0)

  const frozen = deepFreeze(matrixDraft)
  assertBattlefieldError(() => placeUnit(frozen, "playerUnits", "archer", 0, 0), "playerUnits[0]", "重叠")
  assertBattlefieldError(() => placeUnit(frozen, "playerUnits", "archer", 0, 1), "map[1][0]", "不可通行")
  assertBattlefieldError(() => placeUnit(frozen, "middle", "archer", 1, 0), "side", "playerUnits")
  assertBattlefieldError(() => placeUnit(frozen, "playerUnits", "", 1, 0), "classId", "非空字符串")
  assertBattlefieldError(() => placeUnit(frozen, "playerUnits", "archer", 1.5, 0), "x", "整数")

  // rows 形状的水域拦截路径在行上。
  const water = {
    rows: ["w.."],
    playerUnits: [{ class: "swordsman", x: 1, y: 0 }],
    enemyUnits: [{ class: "berserker", x: 2, y: 0 }],
  }
  assertBattlefieldError(() => placeUnit(water, "playerUnits", "archer", 0, 0), "rows[0]", "不可通行")
})

test("moveUnit：只改目标条目坐标，其余字段与条目原样共享", () => {
  const arena = structuredClone(rowsDraft)
  const edited = moveUnit(arena, "enemyUnits", 0, 2, 0)
  assert.deepEqual(edited.enemyUnits[0], { class: "berserker", name: "血斧", level: 3, x: 2, y: 0 })
  assert.strictEqual(edited.playerUnits, arena.playerUnits)
  assert.equal(edited.enemyUnits.length, 1)
  assert.deepEqual(Object.keys(edited.enemyUnits[0]), ["class", "name", "level", "x", "y"])

  // 同坐标 no-op：返回原引用。
  assert.strictEqual(moveUnit(arena, "enemyUnits", 0, 2, 1), arena)

  const frozen = deepFreeze(rowsDraft)
  assertBattlefieldError(() => moveUnit(frozen, "enemyUnits", 5, 1, 0), "index", "超出")
  assertBattlefieldError(() => moveUnit(frozen, "enemyUnits", -1, 1, 0), "index", "超出")
  assertBattlefieldError(() => moveUnit(frozen, "enemyUnits", 0, 1.5, 0), "x", "整数")
  // 移到玩家占位：报已有单位的路径。
  assertBattlefieldError(() => moveUnit(frozen, "enemyUnits", 0, 0, 1), "playerUnits[0]", "重叠")
  // 移动时豁免自己的原位（自旋绕开自身占位是合法的中间步骤语义）。
  const rotated = moveUnit(arena, "enemyUnits", 0, 2, 1)
  assert.strictEqual(rotated, arena)
})

test("setVictory：四种条件规范化输出与删除", () => {
  const arena = structuredClone(rowsDraft)
  const seized = setVictory(arena, { type: "seize", cell: [2, 2] })
  assert.deepEqual(seized.victory, { type: "seize", cell: [2, 2] })
  assert.deepEqual(Object.keys(seized.victory), ["type", "cell"])
  const defended = setVictory(seized, { type: "defend_turns", turns: 5 })
  assert.deepEqual(defended.victory, { type: "defend_turns", turns: 5 })
  const ranted = setVictory(defended, { type: "rout" })
  assert.deepEqual(ranted.victory, { type: "rout" })
  // 等价值 no-op：返回原引用（键序无关）。
  assert.strictEqual(setVictory(ranted, { type: "rout" }), ranted)
  // null 删除已有字段。
  const removed = setVictory(ranted, null)
  assert.equal(Object.hasOwn(removed, "victory"), false)
  assert.equal(JSON.stringify(removed), JSON.stringify(arena))

  // defeat_boss：river_crossing 恰好一名 is_boss 敌军 → 合法。
  const river = structuredClone(readFixture("river_crossing"))
  assert.deepEqual(setVictory(river, { type: "defeat_boss" }).victory, { type: "defeat_boss" })
  // arena 没有 boss → 明确报错。
  assertBattlefieldError(() => setVictory(arena, { type: "defeat_boss" }), "victory", "恰好一名", "0")
  // 双 boss → 报错（构造两个 is_boss 敌军）。
  const twoBosses = structuredClone(readFixture("river_crossing"))
  twoBosses.enemyUnits[1].is_boss = true
  assertBattlefieldError(() => setVictory(twoBosses, { type: "defeat_boss" }), "victory", "2")

  // 参数校验矩阵。
  assertBattlefieldError(() => setVictory(arena, { type: "defend_turns", turns: 0 }), "victory.turns", "≥1")
  assertBattlefieldError(() => setVictory(arena, { type: "defend_turns", turns: 2.5 }), "victory.turns", "≥1")
  assertBattlefieldError(() => setVictory(arena, { type: "seize", cell: [2] }), "victory.cell", "[x, y]")
  assertBattlefieldError(() => setVictory(arena, { type: "seize", cell: [9, 0] }), "victory.cell", "越界")
  assertBattlefieldError(() => setVictory(arena, { type: "rampage" }), "victory.type", "未知")
  assertBattlefieldError(() => setVictory(arena, 5), "victory", "对象")

  // river 的既有 victory 在 inspect 下通过（含 defeat 字段轻校验）。
  assert.doesNotThrow(() => inspectBattlefield(readFixture("river_crossing")))
})

test("setVictory 字段级合并：保留未知字段、按类型移除已知字段", () => {
  const doc = () => ({
    rows: ["..."],
    playerUnits: [{ class: "swordsman", x: 0, y: 0 }],
    enemyUnits: [{ class: "berserker", x: 2, y: 0 }],
    victory: { type: "seize", cell: [1, 0], note: "占领桥梁", custom: { tag: "story" } },
  })

  // 切换类型：已知字段 cell 移除，未知字段保留且值共享引用（不深拷贝）。
  const original = doc()
  const defended = setVictory(original, { type: "defend_turns", turns: 4 })
  assert.deepEqual(defended.victory, { type: "defend_turns", turns: 4, note: "占领桥梁", custom: { tag: "story" } })
  assert.deepEqual(Object.keys(defended.victory), ["type", "turns", "note", "custom"])
  assert.strictEqual(defended.victory.note, original.victory.note)
  assert.strictEqual(defended.victory.custom, original.victory.custom)
  // 输入里的未知字段不写入（编辑面只认已知字段）。
  const ignored = setVictory(defended, { type: "rout", extra: "不应写入" })
  assert.deepEqual(ignored.victory, { type: "rout", note: "占领桥梁", custom: { tag: "story" } })

  // 读改写往返 no-op：把合并结果原样传回，引用不变。
  assert.strictEqual(setVictory(ignored, ignored.victory), ignored)
  // 等价输入（键序不同、未知字段在输入里出现但与原值相同）也是 no-op。
  const reordered = setVictory(ignored, { note: "占领桥梁", type: "rout" })
  assert.strictEqual(reordered, ignored)

  // 同类型更新已知字段：cell 原位替换，未知字段不动。
  const reSeized = setVictory(ignored, { type: "seize", cell: [2, 0] })
  assert.deepEqual(reSeized.victory, { type: "seize", cell: [2, 0], note: "占领桥梁", custom: { tag: "story" } })

  // null 删除整个条件（含未知字段）。
  const removed = setVictory(reSeized, null)
  assert.equal(Object.hasOwn(removed, "victory"), false)
  // victory 不是对象时按缺失处理（inspect 会另行报错）。
  const fromBroken = setVictory({ ...doc(), victory: "坏的" }, { type: "rout" })
  assert.deepEqual(fromBroken.victory, { type: "rout" })
})

test("setTerrain 画水到单位脚下：编辑成功、inspect 立即报错、可恢复", () => {
  const doc = {
    rows: ["...", ".f.", "..."],
    playerUnits: [{ class: "swordsman", x: 1, y: 1 }],
    enemyUnits: [{ class: "berserker", x: 2, y: 1 }],
  }
  // 画不可通行地形到单位所在格：setTerrain 本身不拦截（中间态可编辑）。
  const flooded = setTerrain(doc, 1, 1, "water")
  assert.equal(flooded.rows[1], ".w.")
  // inspect 立即给出带定位的错误（UI 用 tryInspect 捕获后提示）。
  assertBattlefieldError(() => inspectBattlefield(flooded), "playerUnits[0]", "不可通行", "water")
  // 画回可通行地形后恢复有效（纯函数：前一步文档仍然完好，历史可回退）。
  const restored = setTerrain(flooded, 1, 1, "forest")
  assert.equal(restored.rows[1], ".f.")
  assert.doesNotThrow(() => inspectBattlefield(restored))
  // 敌方单位同理，错误路径指向敌方条目。
  const enemyFlooded = setTerrain(doc, 2, 1, "wall")
  assertBattlefieldError(() => inspectBattlefield(enemyFlooded), "enemyUnits[0]", "不可通行")
})

test("inspect 错误矩阵：路径与消息可区分（与 loader 同口径）", () => {
  const base = {
    rows: ["...", ".f.", "..."],
    playerUnits: [{ class: "swordsman", x: 0, y: 1 }],
    enemyUnits: [{ class: "berserker", x: 2, y: 1 }],
  }
  const variant = (patch) => structuredClone({ ...base, ...patch })
  // map 形状的变体：去掉 rows（两形状并存时 rows 优先，map 不参与解析）。
  const mapVariant = (patch) => structuredClone({ ...base, rows: undefined, ...patch })

  assertBattlefieldError(() => inspectBattlefield(null), "", "对象")
  assertBattlefieldError(() => inspectBattlefield("字符串"), "", "对象")
  assertBattlefieldError(() => inspectBattlefield([base]), "", "对象")
  assertBattlefieldError(() => inspectBattlefield({ id: "x", playerUnits: [], enemyUnits: [] }), "rows", "缺少地形")

  assertBattlefieldError(() => inspectBattlefield(variant({ rows: ["...", ".f", "..."] })), "rows[1]", "不一致")
  assertBattlefieldError(() => inspectBattlefield(variant({ rows: ["...", ".z.", "..."] })), "rows[1]", "未知地形字符")
  assertBattlefieldError(() => inspectBattlefield(variant({ rows: [5, ".f.", "..."] })), "rows[0]", "字符串")
  assertBattlefieldError(() => inspectBattlefield(variant({ rows: ["", ".f", "..."] })), "rows[0]", "地形为空")
  assertBattlefieldError(() => inspectBattlefield(variant({ rows: [] })), "rows", "非空字符串数组")
  assertBattlefieldError(() => inspectBattlefield(variant({ rows: "..." })), "rows", "非空字符串数组")

  assertBattlefieldError(
    () => inspectBattlefield(mapVariant({ map: [["plain", "lava"], ["plain", "plain"]] })),
    "map[0][1]",
    "未知地形",
  )
  assertBattlefieldError(
    () => inspectBattlefield(mapVariant({ map: ["plain lava", "plain plain"] })),
    "map[0]",
    "未知地形",
  )
  assertBattlefieldError(() => inspectBattlefield(mapVariant({ map: 5 })), "map", "二维数组")
  assertBattlefieldError(() => inspectBattlefield(mapVariant({ map: [null] })), "map[0]", "数组或空格分隔字符串")

  const outOfBounds = variant({ enemyUnits: [{ class: "berserker", x: 9, y: 1 }] })
  assertBattlefieldError(() => inspectBattlefield(outOfBounds), "enemyUnits[0].x", "越界")
  const fractional = variant({ playerUnits: [{ class: "swordsman", x: 1.5, y: 1 }] })
  assertBattlefieldError(() => inspectBattlefield(fractional), "playerUnits[0].x", "整数")
  const stringCoord = variant({ playerUnits: [{ class: "swordsman", x: "1", y: 1 }] })
  assertBattlefieldError(() => inspectBattlefield(stringCoord), "playerUnits[0].x", "整数")

  const overlapping = variant({
    enemyUnits: [
      { class: "berserker", x: 2, y: 1 },
      { class: "archer", x: 0, y: 1 },
    ],
  })
  assertBattlefieldError(() => inspectBattlefield(overlapping), "enemyUnits[1]", "playerUnits[0]", "重叠")

  const onWater = mapVariant({
    map: [["water", "plain"], ["plain", "plain"]],
    playerUnits: [{ class: "swordsman", x: 0, y: 0 }],
    enemyUnits: [{ class: "berserker", x: 1, y: 1 }],
  })
  assertBattlefieldError(() => inspectBattlefield(onWater), "playerUnits[0]", "不可通行", "water")

  assertBattlefieldError(() => inspectBattlefield(variant({ playerUnits: [] })), "playerUnits", "至少各 1")
  assertBattlefieldError(() => inspectBattlefield({ ...base, enemyUnits: undefined }), "enemyUnits", "至少各 1")
  assertBattlefieldError(() => inspectBattlefield(variant({ playerUnits: 5 })), "playerUnits", "数组")
  assertBattlefieldError(() => inspectBattlefield(variant({ playerUnits: null })), "playerUnits", "数组")
  assertBattlefieldError(() => inspectBattlefield(variant({ playerUnits: [{ class: "swordsman", x: 0, y: 1 }, 5] })), "playerUnits[1]", "对象")
  assertBattlefieldError(
    () => inspectBattlefield(variant({ playerUnits: [{ x: 0, y: 1 }] })),
    "playerUnits[0].class",
    "职业缺失",
  )
  assertBattlefieldError(
    () => inspectBattlefield(variant({ playerUnits: [{ class: 5, x: 0, y: 1 }] })),
    "playerUnits[0].class",
    "非空字符串",
  )
  assertBattlefieldError(
    () => inspectBattlefield(variant({ playerUnits: [{ class: "swordsman", characterId: 5, x: 0, y: 1 }] })),
    "playerUnits[0].characterId",
    "字符串",
  )
  // characterId-only 单位合法（river_crossing 的写法，职业由 Godot 角色表解析）。
  assert.doesNotThrow(() =>
    inspectBattlefield(variant({ playerUnits: [{ characterId: "young_crusader", x: 0, y: 1 }] })),
  )
  // characterId 空串视同省略，但仍需 class。
  assertBattlefieldError(
    () => inspectBattlefield(variant({ playerUnits: [{ characterId: "", x: 0, y: 1 }] })),
    "playerUnits[0].class",
    "职业缺失",
  )

  assertBattlefieldError(
    () => inspectBattlefield(variant({ playerUnits: [{ class: "swordsman", x: 0, y: 1, is_boss: true }] })),
    "playerUnits[0].is_boss",
    "仅支持敌方",
  )
  assertBattlefieldError(
    () => inspectBattlefield(variant({ enemyUnits: [{ class: "berserker", x: 2, y: 1, is_boss: 1 }] })),
    "enemyUnits[0].is_boss",
    "布尔",
  )
  assertBattlefieldError(
    () => inspectBattlefield(variant({ playerUnits: [{ class: "swordsman", x: 0, y: 1, drop_table: [] }] })),
    "playerUnits[0].drop_table",
    "仅支持敌方",
  )
  assertBattlefieldError(
    () => inspectBattlefield(variant({ enemyUnits: [{ class: "berserker", x: 2, y: 1, drop_table: [] }] })),
    "enemyUnits[0].drop_table",
    "非空数组",
  )

  assertBattlefieldError(() => inspectBattlefield(variant({ victory: "rout" })), "victory", "对象")
  assertBattlefieldError(() => inspectBattlefield(variant({ victory: null })), "victory", "对象")
  assertBattlefieldError(() => inspectBattlefield(variant({ victory: { type: "rampage" } })), "victory.type", "未知")
  assertBattlefieldError(
    () => inspectBattlefield(variant({ victory: { type: "defend_turns", turns: 0 } })),
    "victory.turns",
    "≥1",
  )
  assertBattlefieldError(
    () => inspectBattlefield(variant({ victory: { type: "seize", cell: [9, 0] } })),
    "victory.cell",
    "越界",
  )
  assertBattlefieldError(
    () => inspectBattlefield(variant({ victory: { type: "defeat_boss" } })),
    "victory",
    "恰好一名",
  )

  assertBattlefieldError(() => inspectBattlefield(variant({ defeat: 5 })), "defeat", "对象")
  assertBattlefieldError(
    () => inspectBattlefield(variant({ defeat: { type: "timeout" } })),
    "defeat.type",
    "未知",
  )
  assertBattlefieldError(
    () => inspectBattlefield(variant({ defeat: { turn_limit: 0 } })),
    "defeat.turn_limit",
    "≥1",
  )

  assertBattlefieldError(() => inspectBattlefield(variant({ block_layout: 5 })), "block_layout", "对象")
  assertBattlefieldError(() => inspectBattlefield(variant({ reinforcements: 5 })), "reinforcements", "数组")
  assertBattlefieldError(() => inspectBattlefield(variant({ buildings: 5 })), "buildings", "数组")
  assertBattlefieldError(
    () => inspectBattlefield(variant({ buildings: [{ asset_id: "a", x: 0, y: 0, rotation: 0 }] })),
    "buildings[0].instance_id",
    "非空字符串",
  )
  assertBattlefieldError(
    () => inspectBattlefield(
      variant({ buildings: [{ instance_id: "a", asset_id: "b", x: 0, y: 0, rotation: "0" }] }),
    ),
    "buildings[0]",
    "整数",
  )
  assertBattlefieldError(
    () => inspectBattlefield(
      variant({
        buildings: [
          { instance_id: "a", asset_id: "b", x: 0, y: 0, rotation: 0 },
          { instance_id: "a", asset_id: "b", x: 1, y: 1, rotation: 90 },
        ],
      }),
    ),
    "buildings[1].instance_id",
    "重复",
  )
  assertBattlefieldError(() => inspectBattlefield(variant({ user_assets: 5 })), "user_assets", "对象")
  // props / tile_overrides 类型不符只警告（loader 同口径：忽略而不拒绝）。
  const lenient = inspectBattlefield(variant({ props: 5, tile_overrides: 5 }))
  assert.ok(lenient.warnings.some((warning) => warning.includes("props")))
  assert.ok(lenient.warnings.some((warning) => warning.includes("tile_overrides")))
})

test("编辑宽容性：缺失阵营可追加（中间态可编辑），inspect 仍严格", () => {
  const half = {
    rows: ["..."],
    playerUnits: [{ class: "swordsman", x: 0, y: 0 }],
  }
  // inspect 严格：缺 enemyUnits 报错。
  assertBattlefieldError(() => inspectBattlefield(half), "enemyUnits", "至少各 1")
  // 编辑宽容：可直接补第一个敌方单位。
  const completed = placeUnit(half, "enemyUnits", "berserker", 2, 0)
  assert.deepEqual(completed.enemyUnits, [{ class: "berserker", x: 2, y: 0 }])
  assert.doesNotThrow(() => inspectBattlefield(completed))
  // 空阵营上 moveUnit 报 index。
  assertBattlefieldError(() => moveUnit(half, "enemyUnits", 0, 1, 0), "index", "该阵营还没有单位")
})

test("纯度：冻结输入跑全部编辑函数，任何原地写都会被冻结拦截", () => {
  const names = ["arena_1v1", "river_crossing", "ambush_reinforce", "building_demo"]
  for (const name of names) {
    const fresh = readFixture(name)
    const frozen = deepFreeze(fresh)
    // 每个夹具做一轮「改地形（若可写）+ 移动 + 追加 + 换胜利条件」。
    if (inspectBattlefield(frozen).terrainReadOnly === false) {
      assert.doesNotThrow(() => setTerrain(frozen, 0, 0, "forest"))
    } else {
      assertBattlefieldError(() => setTerrain(frozen, 0, 0, "forest"), "block_layout", "只读")
    }
    assert.doesNotThrow(() => moveUnit(frozen, "playerUnits", 0, 0, 0 === frozen.playerUnits[0].y ? 0 : 0))
    assert.doesNotThrow(() => placeUnit(frozen, "enemyUnits", "archer", 1, 0))
    assert.doesNotThrow(() => setVictory(frozen, { type: "defend_turns", turns: 3 }))
    // 输入未被修改。
    assert.deepEqual(fresh, readFixture(name))
  }
})

test("垃圾输入安全：所有入口只抛 BattlefieldError，不出原生类型错误", () => {
  const doc = { rows: ["..."], playerUnits: [{ class: "swordsman", x: 0, y: 0 }], enemyUnits: [{ class: "berserker", x: 2, y: 0 }] }
  assertBattlefieldError(() => inspectBattlefield(0), "", "对象")
  assertBattlefieldError(() => setTerrain(null, 0, 0, "forest"), "", "对象")
  assertBattlefieldError(() => setTerrain(doc, NaN, 0, "forest"), "x", "整数")
  assertBattlefieldError(() => setTerrain(doc, Infinity, 0, "forest"), "x", "整数")
  assertBattlefieldError(() => setTerrain(doc, 0, 0, 5), "terrain", "未知地形")
  assertBattlefieldError(() => setTerrain(doc, 0, 0, null), "terrain", "未知地形")
  assertBattlefieldError(() => placeUnit(null, "playerUnits", "archer", 0, 0), "", "对象")
  assertBattlefieldError(() => placeUnit(doc, 5, "archer", 0, 0), "side", "playerUnits")
  assertBattlefieldError(() => placeUnit(doc, "playerUnits", 5, 0, 0), "classId", "非空字符串")
  assertBattlefieldError(() => moveUnit(null, "playerUnits", 0, 0, 0), "", "对象")
  assertBattlefieldError(() => moveUnit(doc, "playerUnits", 0.5, 0, 0), "index", "整数")
  assertBattlefieldError(() => setVictory(null, { type: "rout" }), "", "对象")
  assertBattlefieldError(() => setVictory(doc, "rout"), "victory", "对象")
})

test("常量导出：地形表与图例只读且与 loader 同表", () => {
  assert.equal(TERRAIN_IDS.length, 11)
  assert.deepEqual([...TERRAIN_IDS], [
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
  assert.equal(Object.keys(DEFAULT_LEGEND).length, 13)
  assert.equal(DEFAULT_LEGEND["~"], "water")
  assert.equal(DEFAULT_LEGEND["#"], "wall")
  assert.throws(() => {
    "use strict"
    DEFAULT_LEGEND["!"] = "plain"
  }, TypeError)
})

// ---------------------------------------------------------------------------
// map_editor.gd 端口补充：removeUnit / setUnitMeta / 编辑器地形解锁 / terrainGrid
// ---------------------------------------------------------------------------

test("removeUnit：按下标删除并保持其余条目顺序；范围与形状逐项校验", () => {
  const draft = JSON.parse(JSON.stringify(rowsDraft))
  const placed = placeUnit(draft, "playerUnits", "archer", 1, 0)
  const removed = removeUnit(placed, "playerUnits", 0)
  assert.deepEqual(removed.playerUnits.map((unit) => unit.class), ["archer"], "删除下标 0，余下条目顺序保持")
  assert.equal(removed.enemyUnits.length, 1, "另一阵营不动")
  // 删到空阵营合法（编辑器允许过渡态，保存时才要求双方各 1 人）
  const emptied = removeUnit(removed, "playerUnits", 0)
  assert.deepEqual(emptied.playerUnits, [])
  assertBattlefieldError(() => removeUnit(draft, "middle", 0), "side", "playerUnits")
  assertBattlefieldError(() => removeUnit(draft, "playerUnits", 0.5), "index", "整数")
  assertBattlefieldError(() => removeUnit(draft, "playerUnits", 5), "index", "超出")
  const noSide = { id: "no_side", rows: ["...", ".f.", "..."], playerUnits: [] }
  assertBattlefieldError(() => removeUnit(noSide, "enemyUnits", 0), "index", "还没有单位")
  assertBattlefieldError(() => removeUnit(null, "playerUnits", 0), "", "对象")
  // deepFreeze 输入安全
  const frozen = deepFreeze(JSON.parse(JSON.stringify(placed)))
  assert.doesNotThrow(() => removeUnit(frozen, "playerUnits", 0))
})

test("setUnitMeta：字段级合并（name 去空白 / level 夹取 / is_boss 开关 / characterId）；等值返回原引用", () => {
  const frozen = deepFreeze(JSON.parse(JSON.stringify(rowsDraft)))
  const promoted = setUnitMeta(frozen, "playerUnits", 0, {
    name: "  圣罗兰  ",
    level: 12,
    characterId: "char_roland",
    isBoss: true,
  })
  const unit = promoted.playerUnits[0]
  assert.equal(unit.name, "圣罗兰", "name trim 后写入")
  assert.equal(unit.level, 9, "level 夹取到 1..9（Godot clampi 口径）")
  assert.equal(unit.characterId, "char_roland")
  assert.equal(unit.is_boss, true)
  assert.equal(unit.class, "swordsman", "未提供的字段不动")
  assert.equal(unit.x, 0)
  assert.equal(unit.y, 1)
  const demoted = setUnitMeta(promoted, "playerUnits", 0, { level: 0, isBoss: false })
  assert.equal(demoted.playerUnits[0].level, 1)
  assert.equal(demoted.playerUnits[0].is_boss, undefined, "isBoss false → 移除 is_boss 字段")
  const sameRef = setUnitMeta(demoted, "playerUnits", 0, { level: 1 })
  assert.strictEqual(sameRef, demoted, "与现值等价返回原引用")
  // 逐项校验
  assertBattlefieldError(() => setUnitMeta(frozen, "playerUnits", 0, { name: "   " }), "playerUnits[0].name", "非空字符串")
  assertBattlefieldError(() => setUnitMeta(frozen, "playerUnits", 0, { level: "3" }), "playerUnits[0].level", "整数")
  assertBattlefieldError(() => setUnitMeta(frozen, "playerUnits", 0, { characterId: "" }), "playerUnits[0].characterId", "非空字符串")
  assertBattlefieldError(() => setUnitMeta(frozen, "playerUnits", 0, { isBoss: 1 }), "playerUnits[0].is_boss", "布尔")
  assertBattlefieldError(() => setUnitMeta(frozen, "playerUnits", 0, "x"), "meta", "对象")
  assertBattlefieldError(() => setUnitMeta(frozen, "playerUnits", 9, {}), "index", "超出")
})

test("setUnitMeta 对话组引用：固定写入 dialogue_id / null 回落自动 / 换角色清旧引用；不污染其他单位", () => {
  const draft = deepFreeze({
    id: "dialogue_draft",
    name: "对话草稿",
    rows: ["...", ".f.", "..."],
    playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
    enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
    npcUnits: [
      { class: "villager", asset_id: "npc_merchant", dialogue_id: "welcome", x: 1, y: 0 },
      { class: "guard", asset_id: "npc_guard", dialogue_id: "greet", x: 2, y: 0 },
    ],
  })
  assert.doesNotThrow(() => inspectBattlefield(draft), "合法 dialogue_id 文档应过结构校验")
  // 固定：写入新组 id（素材侧组重命名/换组场景）
  const fixed = setUnitMeta(draft, "npcUnits", 0, { dialogueId: "farewell" })
  assert.equal(fixed.npcUnits[0].dialogue_id, "farewell")
  assert.notStrictEqual(fixed, draft, "值变化返回新文档")
  assert.strictEqual(fixed.npcUnits[1], draft.npcUnits[1], "其他单位条目引用共享（不整列重建）")
  assert.strictEqual(fixed.enemyUnits, draft.enemyUnits, "其他阵营不动")
  assert.equal(fixed.npcUnits[1].dialogue_id, "greet", "相邻单位不受污染")
  // 等值 no-op：返回原引用
  assert.strictEqual(setUnitMeta(draft, "npcUnits", 0, { dialogueId: "welcome" }), draft)
  // 清空：null 删除字段（回落自动匹配）
  const auto = setUnitMeta(fixed, "npcUnits", 0, { dialogueId: null })
  assert.equal(auto.npcUnits[0].dialogue_id, undefined)
  assert.equal("dialogue_id" in auto.npcUnits[0], false, "null 应删除键而非写 null")
  assert.equal(auto.npcUnits[0].asset_id, "npc_merchant", "素材引用不受影响")
  // 省略 dialogueId 的其他编辑不动既有固定
  const leveled = setUnitMeta(fixed, "npcUnits", 0, { level: 4 })
  assert.equal(leveled.npcUnits[0].level, 4)
  assert.equal(leveled.npcUnits[0].dialogue_id, "farewell")
  // 换角色（同笔未给 dialogueId）：清旧引用
  const switched = setUnitMeta(fixed, "npcUnits", 0, { characterId: "char_roland" })
  assert.equal(switched.npcUnits[0].characterId, "char_roland")
  assert.equal(switched.npcUnits[0].dialogue_id, undefined, "换角色清旧对话组引用")
  // 同笔显式给出 dialogueId：以调用方为准（换角色同时选好新组）
  const switchedFixed = setUnitMeta(fixed, "npcUnits", 0, { characterId: "char_roland", dialogueId: "greet" })
  assert.equal(switchedFixed.npcUnits[0].dialogue_id, "greet")
  // characterId 未变化时不清
  const bound = setUnitMeta(draft, "npcUnits", 0, { characterId: "char_roland", dialogueId: "welcome" })
  const kept = setUnitMeta(bound, "npcUnits", 0, { characterId: "char_roland" })
  assert.strictEqual(kept, bound, "同角色同值 → no-op 原引用")
  assert.equal(kept.npcUnits[0].dialogue_id, "welcome")
  // 逐项校验
  assertBattlefieldError(() => setUnitMeta(draft, "npcUnits", 0, { dialogueId: "" }), "npcUnits[0].dialogue_id", "非空字符串或 null")
  assertBattlefieldError(() => setUnitMeta(draft, "npcUnits", 0, { dialogueId: 42 }), "npcUnits[0].dialogue_id", "非空字符串或 null")
})

test("parseUnits 校验 dialogue_id 形状：非空字符串，任意阵营；省略合法", () => {
  const draft = JSON.parse(
    JSON.stringify({
      id: "dialogue_shape",
      rows: ["...", ".f.", "..."],
      playerUnits: [{ class: "swordsman", x: 0, y: 1 }],
      enemyUnits: [{ class: "berserker", x: 2, y: 1 }],
      npcUnits: [{ class: "villager", dialogue_id: "welcome", x: 1, y: 0 }],
    }),
  )
  assert.doesNotThrow(() => inspectBattlefield(draft))
  const badNpc = structuredClone(draft)
  badNpc.npcUnits[0].dialogue_id = ""
  assertBattlefieldError(() => inspectBattlefield(badNpc), "npcUnits[0].dialogue_id", "非空字符串")
  const badNumber = structuredClone(draft)
  badNumber.npcUnits[0].dialogue_id = 7
  assertBattlefieldError(() => inspectBattlefield(badNumber), "npcUnits[0].dialogue_id", "非空字符串")
  const badPlayer = structuredClone(draft)
  badPlayer.playerUnits[0].dialogue_id = ""
  assertBattlefieldError(() => inspectBattlefield(badPlayer), "playerUnits[0].dialogue_id", "非空字符串")
  const badEnemy = structuredClone(draft)
  badEnemy.enemyUnits[0].dialogue_id = []
  assertBattlefieldError(() => inspectBattlefield(badEnemy), "enemyUnits[0].dialogue_id", "非空字符串")
  const omitted = structuredClone(draft)
  delete omitted.npcUnits[0].dialogue_id
  assert.doesNotThrow(() => inspectBattlefield(omitted), "省略 dialogue_id 合法（自动匹配）")
})

test("applyMapType 场景编译：对话组引用随单位保留；已有 npcUnits 不被敌方居民覆盖", () => {
  const compiled = {
    id: "camp",
    rows: ["...", "..."],
    playerUnits: [{ class: "swordsman", dialogue_id: "intro", x: 0, y: 0 }],
    enemyUnits: [
      { class: "villager", asset_id: "npc_merchant", dialogue_id: "welcome", x: 1, y: 0 },
      { class: "guard", asset_id: "npc_guard", x: 2, y: 0 },
      { class: "berserker", is_boss: true, drop_table: [{ item: "01" }], dialogue_id: "boss", x: 0, y: 1 },
    ],
  }
  const scene = applyMapType(compiled, { mapType: "scene" })
  assert.equal(scene.mapType, "scene")
  assert.equal(scene.npcUnits.length, 3, "旧营地把居民放敌方列表，编译转入中立")
  assert.equal(scene.npcUnits[0].dialogue_id, "welcome", "居民 dialogue_id 保留")
  assert.equal(scene.npcUnits[0].asset_id, "npc_merchant")
  assert.equal(scene.npcUnits[1].dialogue_id, undefined)
  assert.equal(scene.npcUnits[2].is_boss, undefined, "is_boss 不带入中立 NPC")
  assert.equal(scene.npcUnits[2].drop_table, undefined, "drop_table 不带入中立 NPC")
  assert.equal(scene.npcUnits[2].dialogue_id, "boss", "带对话引用的敌军同样转中立（字段保真）")
  assert.deepEqual(scene.enemyUnits, [])
  assert.equal(scene.playerUnits[0].dialogue_id, "intro", "我方单位的 dialogue_id 保真")
  assert.equal(scene.playerUnits.length, 1)
  assert.doesNotThrow(() => inspectBattlefield(scene))
  // 已有 npcUnits 的地图再编译：引用不变、不被敌方居民覆盖（不污染另一单位列表）
  const existing = {
    id: "camp2",
    rows: ["...", "..."],
    playerUnits: [{ class: "swordsman", x: 0, y: 0 }],
    npcUnits: [{ class: "guard", dialogue_id: "greet", x: 1, y: 0 }],
    enemyUnits: [{ class: "villager", dialogue_id: "welcome", x: 2, y: 0 }],
  }
  const recompiled = applyMapType(existing, { mapType: "scene" })
  assert.strictEqual(recompiled.npcUnits, existing.npcUnits, "已有 npcUnits 引用共享")
  assert.equal(recompiled.npcUnits.length, 1)
  assert.equal(recompiled.npcUnits[0].dialogue_id, "greet", "已有 npcUnits 不被敌方居民覆盖")
  assert.deepEqual(recompiled.enemyUnits, [])
  assert.doesNotThrow(() => inspectBattlefield(recompiled))
  // 非场景地图：不转换、原样返回
  const level = applyMapType({ id: "battle", rows: ["..."], playerUnits: [], enemyUnits: [{ class: "berserker", x: 0, y: 0 }] }, { mapType: undefined })
  assert.equal(level.npcUnits, undefined)
  assert.equal(level.enemyUnits.length, 1)
})

test("setTerrain：显式 block_layout 默认只读，allowWithBlockLayout 解锁（编辑器内核口径）", () => {
  const building = readFixture("building_demo")
  assertBattlefieldError(() => setTerrain(building, 0, 0, "forest"), "block_layout", "只读")
  const unlocked = setTerrain(building, 0, 0, "forest", { allowWithBlockLayout: true })
  assert.equal(terrainGrid(unlocked).grid[0][0], "forest")
  assert.strictEqual(unlocked.block_layout, building.block_layout, "地形编辑不动显式布局（两口径不混用）")
})

test("isStandableTerrain：water/wall 不可站；未知名按可站（与 _is_standable 同口径）", () => {
  assert.equal(isStandableTerrain("plain"), true)
  assert.equal(isStandableTerrain("forest"), true)
  assert.equal(isStandableTerrain("mountain"), true)
  assert.equal(isStandableTerrain("water"), false)
  assert.equal(isStandableTerrain("wall"), false)
  // 与 Godot `!= water and != wall` 同口径：集合判断，未知名不在集合内 → 可站。
  // 文档层（terrainGrid/parseTerrain）已保证地形 id 合法，未知名到不了这里。
  assert.equal(isStandableTerrain("lava"), true)
})

test("terrainGrid：三种形状网格解析，不做单位校验（与 inspectBattlefield 严格模式互补）", () => {
  const rows = terrainGrid(rowsDraft)
  assert.equal(rows.shape, "rows")
  assert.equal(rows.width, 3)
  assert.equal(rows.height, 3)
  assert.equal(rows.grid[1][1], "forest")
  const matrix = terrainGrid(matrixDraft)
  assert.equal(matrix.shape, "map-array")
  const mapString = terrainGrid({ id: "ms", map: ["plain forest plain", "water plain plain"] })
  assert.equal(mapString.shape, "map-string")
  assert.equal(mapString.grid[1][0], "water")
  // 空阵营文档：terrainGrid 可用（编辑器逐格操作不要求双方有人），inspect 拒绝
  const emptySides = { id: "empty_sides", rows: ["...", ".f.", "..."], playerUnits: [], enemyUnits: [] }
  assert.equal(terrainGrid(emptySides).grid[1][1], "forest")
  assertBattlefieldError(() => inspectBattlefield(emptySides), "playerUnits", "为空")
})

test("难度阵容独立检查落点与出场上限，允许仅从初始队伍自动出场", () => {
  const enemy = { class: "soldier", x: 2, y: 0 }
  const hero = { class: "swordsman", name: "主角", x: 0, y: 0 }
  const group = { playerUnits: [hero], enemyUnits: [enemy], deploymentLimit: 1 }
  const doc = {
    rows: ["..."], playerUnits: [], initialRoster: [{ class: "swordsman" }], deploymentLimit: 2,
    enemyUnits: [enemy], difficultyUnits: { hero: group },
  }
  assert.doesNotThrow(() => inspectBattlefield(doc))
  group.enemyUnits.push({ ...enemy })
  assert.throws(() => inspectBattlefield(doc), (e) => e.path.startsWith("difficultyUnits.hero.enemyUnits"))
  group.enemyUnits.pop()
  group.deploymentLimit = 0
  assert.throws(() => inspectBattlefield(doc), { path: "difficultyUnits.hero.deploymentLimit" })
})

test("漫步地图可独立移动中立 NPC，保留素材且不生成敌军", () => {
  const scene = {
    mapType: "scene", rows: ["..."], playerUnits: [{ class: "soldier", x: 0, y: 0 }],
    enemyUnits: [], npcUnits: [{ class: "soldier", asset_id: "npc_guard", x: 1, y: 0 }],
  }
  inspectBattlefield(scene)
  assert.throws(() => moveUnit(scene, "playerUnits", 0, 1, 0), BattlefieldError)
  const moved = moveUnit(scene, "npcUnits", 0, 2, 0)
  assert.deepEqual(moved.npcUnits, [{ ...scene.npcUnits[0], x: 2 }])
  assert.deepEqual(moved.enemyUnits, [])
})

test("战场单位抗性和免疫可独立配置、校验及清除", () => {
  const meta = { resistances: { fire: 50, ice: 100 }, immunities: ["burn", "freeze"] }
  const doc = setUnitMeta(rowsDraft, "enemyUnits", 0, meta)
  assert.deepEqual(doc.enemyUnits[0], { ...rowsDraft.enemyUnits[0], ...meta })
  inspectBattlefield(doc)
  for (const patch of [{ resistances: { fire: -1 } }, { resistances: { ice: 101 } },
    { resistances: { bad: 20 } }, { immunities: ["regen"] }, { immunities: ["burn", "burn"] }]) {
    assert.throws(() => setUnitMeta(doc, "enemyUnits", 0, patch), BattlefieldError)
    assert.throws(() => inspectBattlefield({ ...doc, enemyUnits: [{ ...doc.enemyUnits[0], ...patch }] }), BattlefieldError)
  }
  assert.deepEqual(setUnitMeta(doc, "enemyUnits", 0, { resistances: {}, immunities: [] }), rowsDraft)
})
