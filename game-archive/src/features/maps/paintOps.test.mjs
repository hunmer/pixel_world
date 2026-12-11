import assert from "node:assert/strict"
import { test } from "node:test"
import { BattlefieldError, DEFAULT_LEGEND, inspectBattlefield, terrainGrid } from "../../../shared/battlefield.mjs"
import {
  MAP_MIN_SIZE,
  clearRegion,
  fillRegion,
  floodFillAsset,
  floodFillTerrain,
  matchCells,
  resizeDocument,
  writeCells,
} from "./paintOps.mjs"
import { BIOMES, MAP_GENERATION_MAX_CELLS, generateBattlefieldDocument } from "./biomes/generate.mjs"
import { standLevelAt } from "./isoProjection.mjs"

// paintOps.test.mjs — 笔刷/生成/替换/清空/调尺寸内核的契约测试。
// 验收对应 scripts/editor/map_editor_paint_ops.gd + battlefield_doc.gd
// generate/resize + region_clipboard.gd clear_rect 的 TS 端口：
//   * 生成：按群系与尺寸生成固定战场；
//   * 洪水填充：四连通按「同地形」（素材版再加「同覆盖」），填充一并清覆盖；
//   * 体积填充：zLow !== zHigh 时全 footprint 填充 + 顶面找平（zHi）；
//   * 条件替换：terrain 源只匹配无覆盖格，asset 源按覆盖 id；写入不动高度；
//   * 清空区域：地形回平原、显式高度回 default_z、删区域内单位/植物，建筑不动；
//   * 调尺寸：保留左上交集、扩出补平原（自定义图例下修正补格）、建筑整栋取舍、
//     显式布局重建（交集 z 原样、扩出 default_z）；
//   * 不可变累积 + deepFreeze 输入不被 mutate；调整尺寸下限为 4。

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function deepFreeze(value) {
  if (Array.isArray(value)) value.forEach(deepFreeze)
  else if (isPlainObject(value)) Object.values(value).forEach(deepFreeze)
  return Object.freeze(value)
}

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
}

function overrideAt(document, x, y) {
  const entry = document.tile_overrides && document.tile_overrides[`${x},${y}`]
  return (entry && entry.asset_id) || ""
}

const plainDraft = {
  id: "fill_draft",
  name: "填充草稿",
  rows: ["...", ".f.", "..."],
  playerUnits: [{ class: "swordsman", x: 0, y: 2 }],
  enemyUnits: [{ class: "berserker", x: 2, y: 2 }],
}

const bigDraft = {
  id: "resize_draft",
  name: "调尺寸草稿",
  rows: [".....", ".....", ".....", ".....", "....."],
  playerUnits: [
    { class: "swordsman", x: 1, y: 0 },
    { class: "swordsman", x: 4, y: 0 },
  ],
  enemyUnits: [{ class: "berserker", x: 3, y: 3 }],
  props: [
    { x: 0, y: 0, asset_id: "prop1" },
    { x: 4, y: 4, asset_id: "prop2" },
  ],
  tile_overrides: {
    "3,0": { asset_id: "keepA" },
    "4,0": { asset_id: "dropA" },
  },
}

// ---------------------------------------------------------------------------
// 群系生成
// ---------------------------------------------------------------------------

test("群系生成：材质符合群系，独立高度形成连续坡面", () => {
  for (const [biome, palette] of Object.entries({ temperate: ".gw", desert: "s", snow: "S" })) {
    for (const [width, height] of [[12, 9], [64, 48]]) {
      const options = { biome, width, height }
      const doc = generateBattlefieldDocument(options)
      assert.deepEqual(doc, generateBattlefieldDocument(options))
      assert.equal(doc.playerUnits, undefined)
      const { grid } = terrainGrid(doc)
      const levels = new Set()
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const glyph = doc.rows[y][x]
          assert.ok(palette.includes(glyph), `${biome} 含有不对应的地形 ${glyph}`)
          const z = standLevelAt(grid, doc.block_layout, x, y)
          levels.add(z)
          if (glyph === "w") assert.equal(z, 1, "湖泊水面保持同一层")
          if (x) assert.ok(Math.abs(z - standLevelAt(grid, doc.block_layout, x - 1, y)) <= 1)
          if (y) assert.ok(Math.abs(z - standLevelAt(grid, doc.block_layout, x, y - 1)) <= 1)
        }
      }
      assert.ok(levels.size >= 4, `${biome} 应有多个高程层`)
      assert.ok(doc.rows.some((row) => row.includes(palette[0])))
      if (biome === "temperate") assert.ok(doc.rows.some((row) => row.includes("ww")), "温带有成片水域")
    }
  }
})

test("群系生成：战场尺寸精确，双方放置后可通过归档校验", () => {
  for (const biome of Object.keys(BIOMES)) {
    for (const [width, height] of [[1, 1], [1, 2], [64, 48]]) {
      const doc = generateBattlefieldDocument({ biome, width, height })
      assert.equal(doc.width, width)
      assert.equal(doc.height, height)
      assert.equal(doc.rows.length, height)
      for (const row of doc.rows) {
        assert.equal(row.length, width)
        for (const tile of row) assert.ok(Object.hasOwn(DEFAULT_LEGEND, tile))
      }
    }
    const doc = generateBattlefieldDocument({ biome, width: 12, height: 9 })
    const land = doc.rows.flatMap((row, y) => [...row].flatMap((glyph, x) => glyph === "w" ? [] : [{ x, y }]))
    assert.doesNotThrow(() => inspectBattlefield({
      ...doc,
      name: biome,
      playerUnits: [{ class: "swordsman", ...land[0] }],
      enemyUnits: [{ class: "berserker", ...land.at(-1) }],
    }))
  }
})

test("群系生成：拒绝未知群系和无效尺寸", () => {
  assertBattlefieldError(() => generateBattlefieldDocument({ biome: "unknown", width: 12, height: 9 }), "biome")
  assertBattlefieldError(() => generateBattlefieldDocument({ biome: "snow", width: 0, height: 9 }), "width")
  assertBattlefieldError(() => generateBattlefieldDocument({ biome: "snow", width: MAP_GENERATION_MAX_CELLS, height: 2 }), "size")
})

// ---------------------------------------------------------------------------
// 洪水填充
// ---------------------------------------------------------------------------

test("floodFillTerrain：同地形四连通整体改写；森林格不入扩散", () => {
  const { document: next, count } = floodFillTerrain(plainDraft, 0, 0, "water")
  // plain 连通域 = 全图除中心森林 (1,1) → 8 格
  assert.equal(count, 8)
  const grid = terrainGrid(next).grid
  assert.equal(grid[0][0], "water")
  assert.equal(grid[2][2], "water")
  assert.equal(grid[1][1], "forest", "森林（不同地形）阻断扩散")
})

test("floodFillTerrain：起点即目标且无覆盖 → no-op 原引用；越界/非法坐标同 no-op", () => {
  const sameTerrain = floodFillTerrain(plainDraft, 1, 1, "forest")
  assert.equal(sameTerrain.count, 0)
  assert.strictEqual(sameTerrain.document, plainDraft)
  const out = floodFillTerrain(plainDraft, 9, 9, "water")
  assert.equal(out.count, 0)
  assert.strictEqual(out.document, plainDraft)
})

test("floodFillTerrain：填充经过的格一并清地块覆盖（否则渲染看不见填充）", () => {
  const draft = {
    ...plainDraft,
    tile_overrides: { "0,0": { asset_id: "A" }, "2,2": { asset_id: "B" } },
  }
  const { document: next } = floodFillTerrain(draft, 0, 0, "water")
  assert.equal(overrideAt(next, 0, 0), "", "覆盖随填充清除")
  assert.equal(overrideAt(next, 2, 2), "", "连通域内覆盖全部清除")
  // 同地形 + 有覆盖 → 不再 no-op（为清覆盖而跑）
  const again = floodFillTerrain(draft, 0, 0, "plain")
  assert.ok(again.count > 0, "同地形但存在覆盖时仍执行（清覆盖）")
})

test("floodFillAsset：按同地形+同覆盖扩散，只写覆盖不动地形", () => {
  const draft = {
    ...plainDraft,
    tile_overrides: { "0,0": { asset_id: "A" }, "1,0": { asset_id: "A" } },
  }
  const { document: next, count } = floodFillAsset(draft, 2, 0, "B")
  // 起点 (2,0)：plain+无覆盖；扩散到全部 plain 无覆盖格（8 个 plain 格减 2 个 A 覆盖格）
  assert.equal(count, 6)
  assert.equal(overrideAt(next, 2, 0), "B")
  assert.equal(overrideAt(next, 0, 1), "B")
  assert.equal(overrideAt(next, 0, 0), "A", "已覆盖格不参与无覆盖域扩散")
  assert.equal(overrideAt(next, 1, 0), "A")
  assert.deepEqual(next.rows, plainDraft.rows, "素材填充不动地形")
})

test("floodFillAsset：空 id / 越界 / 起点已是目标 → no-op", () => {
  const empty = floodFillAsset(plainDraft, 0, 0, "")
  assert.equal(empty.count, 0)
  assert.strictEqual(empty.document, plainDraft)
  const out = floodFillAsset(plainDraft, 9, 9, "B")
  assert.equal(out.count, 0)
  const draft = { ...plainDraft, tile_overrides: { "0,0": { asset_id: "B" } } }
  const same = floodFillAsset(draft, 0, 0, "B")
  assert.equal(same.count, 0)
  assert.strictEqual(same.document, draft)
})

// ---------------------------------------------------------------------------
// 区域（体积）填充
// ---------------------------------------------------------------------------

test("fillRegion：内置地形写地形并清覆盖；count 为界内格数", () => {
  const draft = { ...plainDraft, tile_overrides: { "1,0": { asset_id: "A" } } }
  const { document: next, count, volume, leveled } = fillRegion(draft, { x: 0, y: 0, width: 2, height: 1 }, { kind: "terrain", id: "water" })
  assert.equal(count, 2)
  assert.equal(volume, false, "平面选择")
  assert.equal(leveled, 0)
  const grid = terrainGrid(next).grid
  assert.equal(grid[0][0], "water")
  assert.equal(grid[0][1], "water")
  assert.equal(overrideAt(next, 1, 0), "", "地形填充清地块覆盖")
  assert.equal(overrideAt(next, 0, 0), "")
})

test("fillRegion：素材方块只写覆盖不动地形", () => {
  const { document: next } = fillRegion(plainDraft, { x: 1, y: 0, width: 2, height: 2 }, { kind: "asset", id: "C" })
  assert.deepEqual(next.rows, plainDraft.rows)
  assert.equal(overrideAt(next, 1, 0), "C")
  assert.equal(overrideAt(next, 2, 1), "C")
  assert.equal(overrideAt(next, 0, 0), "", "区域外不受影响")
})

test("fillRegion：立体选择（zLow!==zHigh）→ 体积填充 + 顶面统一找平 zHi；高度随地形默认层升级", () => {
  const { document: next, count, leveled, volume, zHi } = fillRegion(plainDraft, { x: 0, y: 0, width: 2, height: 2 }, { kind: "terrain", id: "mountain", zLow: 2, zHigh: 5 })
  assert.equal(volume, true)
  assert.equal(zHi, 5)
  assert.equal(count, 4)
  assert.ok(leveled >= 4, "每个 footprint 格都会被找平（单块列模型=填整个选择范围）")
  assert.notEqual(next.block_layout, undefined, "体积填充升级为显式布局")
  const find = (doc, x, y) => doc.block_layout.cells.find((c) => c.x === x && c.y === y)
  assert.equal(find(next, 0, 0).z, 5)
  assert.equal(find(next, 1, 1).z, 5)
  // 界外格保持升级时地形默认层（plain=2 / forest=2）
  assert.equal(find(next, 2, 2).z, 2)
})

test("fillRegion：zLow>zHigh 时 zHi=max（拖拽反向选择）；矩形部分越界只计界内格", () => {
  const reversed = fillRegion(plainDraft, { x: 0, y: 0, width: 1, height: 1 }, { kind: "terrain", id: "wall", zLow: 5, zHigh: 2 })
  assert.equal(reversed.zHi, 5)
  const partial = fillRegion(plainDraft, { x: 2, y: 0, width: 5, height: 1 }, { kind: "terrain", id: "water" })
  assert.equal(partial.count, 1, "3 宽地图上 x=2 起 5 宽矩形只有 1 格界内")
})

test("fillRegion：id 空串回退 plain（清地形用）", () => {
  const { document: next } = fillRegion(plainDraft, { x: 1, y: 1, width: 1, height: 1 }, { kind: "terrain", id: "" })
  assert.equal(terrainGrid(next).grid[1][1], "plain", "空 id = 填平原")
})

// ---------------------------------------------------------------------------
// 条件替换（matchCells / writeCells）
// ---------------------------------------------------------------------------

test("matchCells：terrain 源只匹配无覆盖且地形相同的格；asset 源按覆盖 id；越界格跳过", () => {
  const draft = {
    id: "replace_draft",
    rows: ["f.", "f."],
    tile_overrides: { "1,1": { asset_id: "A" } },
  }
  const cells = [
    { x: 0, y: 0 },
    { x: 0, y: 1 },
    { x: 1, y: 1 },
    { x: 5, y: 5 }, // 越界：跳过
  ]
  assert.deepEqual(matchCells(draft, cells, "terrain", "forest"), [
    { x: 0, y: 0 },
    { x: 0, y: 1 },
  ])
  assert.deepEqual(matchCells(draft, cells, "asset", "A"), [{ x: 1, y: 1 }])
  assert.deepEqual(matchCells(draft, cells, "terrain", "plain"), [], "(1,1) 有覆盖 → 不匹配 terrain 源")
})

test("writeCells：terrain 目标写地形+清覆盖；asset 目标只写覆盖；高度一律不动", () => {
  const draft = {
    id: "replace_draft",
    rows: ["f.", "f."],
    tile_overrides: { "1,1": { asset_id: "A" } },
  }
  const toWater = writeCells(draft, [{ x: 0, y: 0 }, { x: 0, y: 1 }], "terrain", "water")
  assert.equal(terrainGrid(toWater.document).grid[0][0], "water")
  assert.equal(terrainGrid(toWater.document).grid[1][0], "water")
  assert.equal(toWater.count, 2)
  assert.equal(toWater.document.block_layout, undefined, "不动高度（不升级布局）")
  const toAsset = writeCells(draft, [{ x: 1, y: 1 }], "asset", "B")
  assert.equal(overrideAt(toAsset.document, 1, 1), "B", "asset 目标替换覆盖")
  assert.deepEqual(toAsset.document.rows, draft.rows)
})

// ---------------------------------------------------------------------------
// 区域清空
// ---------------------------------------------------------------------------

test("clearRegion：地形回平原、清覆盖、删区域内单位/植物；区域外与建筑不动", () => {
  const draft = {
    ...plainDraft,
    props: [
      { x: 1, y: 1, asset_id: "prop1" },
      { x: 2, y: 2, asset_id: "prop2" },
    ],
    tile_overrides: { "1,1": { asset_id: "A" }, "2,2": { asset_id: "B" } },
    buildings: [{ instance_id: "b1", asset_id: "house", x: 1, y: 1, rotation: 0 }],
  }
  const { document: next, count } = clearRegion(draft, { x: 0, y: 0, width: 2, height: 2 })
  assert.equal(count, 4)
  const grid = terrainGrid(next).grid
  assert.equal(grid[0][0], "plain")
  assert.equal(grid[1][1], "plain", "森林被清回平原")
  assert.equal(grid[2][2], "plain", "(2,2) 在区域外：地形保持（原为 plain）")
  assert.equal(overrideAt(next, 1, 1), "", "区域内覆盖清除")
  assert.equal(overrideAt(next, 2,2), "B", "区域外覆盖保留")
  assert.deepEqual(next.props.map((p) => [p.x, p.y]), [[2, 2]], "区域内植物删除")
  assert.equal(next.playerUnits.length, 1, "玩家 (0,2) 在区域外保留")
  assert.equal(next.enemyUnits.length, 1, "敌方 (2,2) 在区域外保留")
  assert.equal(next.buildings.length, 1, "建筑不动（Godot 同口径：占用建筑先手动移除）")
})

test("clearRegion：includeUnits/includeProps=false 时保留单位/植物", () => {
  const draft = {
    ...plainDraft,
    props: [{ x: 0, y: 0, asset_id: "prop1" }],
  }
  const keepAll = clearRegion(draft, { x: 0, y: 0, width: 3, height: 3 }, { includeUnits: false, includeProps: false })
  assert.equal(keepAll.document.playerUnits.length, 1)
  assert.deepEqual(keepAll.document.props, [{ x: 0, y: 0, asset_id: "prop1" }])
  assert.equal(terrainGrid(keepAll.document).grid[1][1], "plain", "地形仍被清")
})

test("clearRegion：区域越界 → BattlefieldError(path=region)；显式布局高度回 default_z", () => {
  assertBattlefieldError(() => clearRegion(plainDraft, { x: 2, y: 2, width: 2, height: 1 }), "region", "区域越界")
  const draft = {
    ...plainDraft,
    block_layout: { version: 1, default_z: 2, cells: [{ x: 0, y: 0, z: 7 }] },
  }
  const { document: next } = clearRegion(draft, { x: 0, y: 0, width: 1, height: 1 })
  assert.equal(next.block_layout.cells.find((c) => c.x === 0 && c.y === 0).z, 2, "高度回 default_z")
})

// ---------------------------------------------------------------------------
// 调尺寸
// ---------------------------------------------------------------------------

test("resizeDocument：缩小保留左上交集；越界单位/植物/覆盖剔除；界内保留", () => {
  const next = resizeDocument(bigDraft, 4, 4)
  assert.equal(next.rows.length, 4)
  for (const row of next.rows) assert.equal(row.length, 4)
  assert.deepEqual(
    next.playerUnits.map((u) => u.x),
    [1],
    "x=4 的单位剔除，x=1 保留",
  )
  assert.equal(next.enemyUnits.length, 1)
  assert.deepEqual(next.props.map((p) => [p.x, p.y]), [[0, 0]])
  assert.equal(overrideAt(next, 3, 0), "keepA")
  assert.equal(overrideAt(next, 4, 0), "", "越界覆盖键剔除")
})

test("resizeDocument：扩出补平原——rows 形状补 '.' 后逐格修正（自定义图例下 '.' 未必是平原）", () => {
  const legendDraft = {
    id: "legend_draft",
    rows: ["f.", ".f"],
    legend: { f: "forest", ".": "water" },
  }
  const next = resizeDocument(legendDraft, 4, 4)
  const grid = terrainGrid(next).grid
  assert.equal(grid[0][0], "forest", "交集地形保留")
  assert.equal(grid[0][1], "water")
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      if (x >= 2 || y >= 2) assert.equal(grid[y][x], "plain", `扩出格 (${x},${y}) 应为平原`)
    }
  }
})

test("resizeDocument：建筑整栋保留或剔除（占用格全部界内才保留）", () => {
  const draft = {
    ...bigDraft,
    buildings: [
      { instance_id: "b1", asset_id: "house", x: 3, y: 3, rotation: 0 },
      { instance_id: "b2", asset_id: "hut", x: 0, y: 0, rotation: 0 },
    ],
  }
  const footprints = { house: { w: 2, h: 2 }, hut: { w: 1, h: 1 } }
  const shrunk = resizeDocument(draft, 4, 4, { footprints })
  // house 占 (3,3)-(4,4)：缩到 4×4 时 (4,*) 越界 → 整栋剔除；hut 1×1 保留
  assert.deepEqual(
    shrunk.buildings.map((b) => b.instance_id),
    ["b2"],
  )
  const kept = resizeDocument(draft, 5, 5, { footprints })
  assert.equal(kept.buildings.length, 2, "原尺寸不动建筑")
  // 奇数 rotation 宽高互换：house rot1 占 w=2,h=2 同块（2×2 对称，仍整栋界内）
  const rotated = resizeDocument(
    { ...bigDraft, buildings: [{ instance_id: "b3", asset_id: "house", x: 3, y: 3, rotation: 1 }] },
    4,
    4,
    { footprints },
  )
  assert.equal(rotated.buildings, undefined, "rot1 house 同样越界剔除（字段被剥离）")
})

test("resizeDocument：显式 block_layout 重建——交集 z 原样、扩出格 default_z", () => {
  const draft = {
    ...bigDraft,
    block_layout: {
      version: 1,
      default_z: 2,
      cells: [
        { x: 0, y: 0, z: 5 },
        { x: 3, y: 0, z: 8 },
        { x: 4, y: 4, z: 9 },
      ],
    },
  }
  const next = resizeDocument(draft, 4, 4)
  assert.equal(next.block_layout.version, 1)
  assert.equal(next.block_layout.default_z, 2)
  assert.equal(next.block_layout.cells.length, 16, "重建全量 cells（不能省略默认格）")
  const find = (doc, x, y) => doc.block_layout.cells.find((c) => c.x === x && c.y === y)
  assert.equal(find(next, 0, 0).z, 5)
  assert.equal(find(next, 3, 0).z, 8)
  assert.equal(find(next, 3, 3).z, 2, "扩出格 default_z")
})

test("resizeDocument：map-array 形状同样支持（交集切片/扩出补 plain）", () => {
  const draft = {
    id: "array_draft",
    map: [
      ["forest", "water"],
      ["plain", "plain"],
    ],
    playerUnits: [],
    enemyUnits: [],
  }
  const next = resizeDocument(draft, 4, 4)
  const grid = terrainGrid(next).grid
  assert.equal(grid[0][0], "forest")
  assert.equal(grid[0][1], "water")
  assert.equal(grid[3][3], "plain")
  assert.equal(next.map.length, 4)
  assert.equal(next.map[0].length, 4)
})

test("resizeDocument：尺寸下限为 4，支持超过 40 格；block_layout 非对象 → 抛错", () => {
  const tiny = resizeDocument(bigDraft, 1, 2)
  assert.equal(tiny.rows.length, MAP_MIN_SIZE)
  const large = resizeDocument(bigDraft, 64, 48)
  assert.equal(large.rows.length, 48)
  for (const row of large.rows) assert.equal(row.length, 64)
  assertBattlefieldError(
    () => resizeDocument({ ...bigDraft, block_layout: "bad" }, 6, 6),
    "block_layout",
    "必须是对象",
  )
})

// ---------------------------------------------------------------------------
// 不可变累积
// ---------------------------------------------------------------------------

test("paintOps 全家桶：deepFreeze 输入不被 mutate（抛错与成功路径都不可变）", () => {
  const frozen = deepFreeze(JSON.parse(JSON.stringify(bigDraft)))
  assert.doesNotThrow(() => floodFillTerrain(frozen, 0, 0, "water"))
  assert.doesNotThrow(() => floodFillAsset(frozen, 0, 0, "B"))
  assert.doesNotThrow(() => fillRegion(frozen, { x: 0, y: 0, width: 2, height: 2 }, { kind: "terrain", id: "mountain", zLow: 1, zHigh: 4 }))
  assert.doesNotThrow(() => clearRegion(frozen, { x: 0, y: 0, width: 2, height: 2 }))
  assert.doesNotThrow(() => resizeDocument(frozen, 6, 6))
  assert.doesNotThrow(() => {
    const matched = matchCells(frozen, [{ x: 0, y: 0 }, { x: 1, y: 0 }], "terrain", "plain")
    writeCells(frozen, matched, "asset", "B")
  })
  // 生成器与深冻结输入互不影响
  assert.deepEqual(frozen, JSON.parse(JSON.stringify(bigDraft)))
})
