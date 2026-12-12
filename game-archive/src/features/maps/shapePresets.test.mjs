import assert from "node:assert/strict"
import { test } from "node:test"
import { BattlefieldError, TERRAIN_STAND_LEVELS, terrainGrid } from "../../../shared/battlefield.mjs"
import { generateBattlefieldDocument } from "./biomes/generate.mjs"
import { SHAPE_PRESETS, applyShapePreset, generateShapeZ, projectShapePreset } from "./shapePresets.mjs"

// shapePresets.test.mjs — 参数化方块预设的契约测试：
//   * generateShapeZ：形状语义（峰心最高/边缘归零/山脊沿长轴/火山口环形内凹/
//     台阶量化）、参数截断（宽高/maxZ/steepness）、矩形椭圆归一（宽≠高不变形）；
//   * applyShapePreset：锚点写入 + 地图边界裁剪计数 + 只动高度层（地形/覆盖/
//     单位不变）+ 不可变（deepFreeze 输入不被 mutate）+ 未知预设抛错。

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function deepFreeze(value) {
  if (Array.isArray(value)) value.forEach(deepFreeze)
  else if (isPlainObject(value)) Object.values(value).forEach(deepFreeze)
  return Object.freeze(value)
}

function standAt(document, x, y) {
  const grid = terrainGrid(document).grid
  const layout = document.block_layout
  if (layout !== undefined && layout !== null) {
    const hit = (layout.cells ?? []).find((cell) => cell.x === x && cell.y === y)
    if (hit) return hit.z
    return layout.default_z
  }
  const terrain = grid[y][x]
  return TERRAIN_STAND_LEVELS[terrain] ?? 0
}

test("generateShapeZ：山峰中心最高、边缘归零、陡峭度只影响边坡", () => {
  const gentle = generateShapeZ("peak", { width: 9, height: 9, maxZ: 6, steepness: 0.5 })
  const steep = generateShapeZ("peak", { width: 9, height: 9, maxZ: 6, steepness: 4 })
  assert.equal(gentle.length, 9)
  assert.equal(gentle[0].length, 9)
  assert.equal(gentle[4][4], 6, "中心 = maxZ")
  assert.equal(gentle[4][0], 0, "左右边缘归零")
  assert.equal(gentle[0][4], 0, "上下边缘归零")
  assert.ok(steep[4][4] === 6, "陡峭版中心仍为 maxZ")
  assert.ok(steep[4][2] < gentle[4][2], "更陡 → 同一环带更低")
  assert.ok(steep[4][2] < steep[4][3], "陡峭版从中心向外单调不升")
})

test("generateShapeZ：圆丘 / 高原平顶 / 山脊长轴 / 火山口内凹 / 台阶量化", () => {
  const dome = generateShapeZ("dome", { width: 5, height: 5, maxZ: 4, steepness: 1 })
  assert.equal(dome[2][2], 4)
  assert.ok(dome[2][2] >= dome[2][1] && dome[2][1] >= dome[2][0], "圆丘单调不升")

  const mesa = generateShapeZ("mesa", { width: 9, height: 9, maxZ: 4, steepness: 3 })
  assert.equal(mesa[4][4], 4, "高原中心 = maxZ")
  assert.equal(mesa[4][3], 4, "顶面平坦（中心邻格同为 maxZ）")
  assert.equal(mesa[4][0], 0, "边缘归零")

  const ridge = generateShapeZ("ridge", { width: 13, height: 5, maxZ: 5, steepness: 1 })
  assert.equal(ridge[2][6], 5, "山脊线（长轴中线）= maxZ")
  assert.equal(ridge[0][6], 0, "短轴边缘归零")
  assert.ok(ridge[2][6] >= ridge[2][3], "沿长轴不高于脊线（连续衰减）")

  const crater = generateShapeZ("crater", { width: 11, height: 11, maxZ: 5, steepness: 1.8 })
  const rim = crater[5]
  const rimPeak = Math.max(...rim)
  assert.ok(rimPeak === 5, "环顶 = maxZ")
  assert.ok(crater[5][5] < rimPeak, "中心盆地低于环顶（内凹）")
  assert.equal(crater[5][0], 0, "外界归零")

  const stair = generateShapeZ("stair", { width: 9, height: 9, maxZ: 6, steepness: 2 })
  const steps = new Set(stair.flat())
  assert.ok(steps.size <= 4, "台阶量化：级数有限")
  assert.ok([...steps].every((z) => z % 2 === 0), "maxZ=6/steepness=2 → 步长 2 的整数倍")
})

test("generateShapeZ：参数截断与默认回退；宽≠高用椭圆归一不变形", () => {
  const clamped = generateShapeZ("peak", { width: 999, height: 999, maxZ: 99, steepness: 99 })
  assert.equal(clamped.length, 40, "宽高截断到 1..40")
  assert.equal(clamped[0].length, 40)
  assert.ok(clamped.every((row) => row.every((z) => z <= 16)), "z 截断到 0..16")
  assert.equal(generateShapeZ("peak", { width: 0, height: -3 }).length, 1, "非法尺寸截到 1")

  const fallback = generateShapeZ("dome")
  assert.equal(fallback.length, 7, "缺省参数回落预设默认值")

  const rect = generateShapeZ("peak", { width: 12, height: 6, maxZ: 5, steepness: 1.6 })
  assert.equal(rect[3][2], rect[3][9], "椭圆归一：关于半格中心左右对称（cx=5.5 → 2↔9）")
  assert.equal(rect[1][6], rect[4][6], "椭圆归一：上下对称（cy=2.5 → 1↔4）")
  const odd = generateShapeZ("peak", { width: 13, height: 7, maxZ: 5, steepness: 1.6 })
  assert.equal(odd[3][6], 5, "奇数场中心格 = maxZ（宽≠高不被拉扁）")
})

test("generateShapeZ：河流沿长轴蜿蜒贯通，水池四周留岸", () => {
  const river = generateShapeZ("river")
  const vertical = generateShapeZ("river", { width: 7, height: 17 })
  const columns = river[0].map((_, x) => river.map((row) => row[x]))
  assert.deepEqual(vertical, columns)
  assert.ok(columns.every((column) => column.includes(-1)))
  assert.ok(columns.slice(1).every((column, x) => column.some((z, y) => z !== null && columns[x][y] !== null)))
  assert.notDeepEqual(columns[0], columns[4], "水道中心随长轴偏移")

  const pond = generateShapeZ("pond")
  assert.equal(pond[4][5], -1)
  assert.ok(pond[0].every((z) => z === null))
  assert.ok(pond.at(-1).every((z) => z === null))
  assert.ok(pond.every((row) => row[0] === null && row.at(-1) === null))
  assert.deepEqual(generateShapeZ("pond", { width: 1, height: 1 }), [[-1]])
})

test("applyShapePreset：水池只写水面格，清除水面覆盖并按水面范围计裁剪", () => {
  const base = deepFreeze({
    rows: ["f....", ".....", ".....", ".....", "....."],
    tile_overrides: { "0,0": { asset_id: "shore" }, "2,2": { asset_id: "old" } },
  })
  const dimensions = { width: 5, height: 5 }
  const filled = applyShapePreset(base, { x: 0, y: 0 }, "pond", dimensions)
  assert.equal(filled.count, 5)
  assert.equal(filled.clipped, 0)
  assert.equal(terrainGrid(filled.document).grid[2][2], "water")
  assert.equal(standAt(filled.document, 2, 2), standAt(base, 0, 0) - 1)
  assert.equal(terrainGrid(filled.document).grid[0][0], "forest")
  assert.equal(standAt(filled.document, 0, 0), standAt(base, 0, 0))
  assert.deepEqual(filled.document.tile_overrides, { "0,0": { asset_id: "shore" } })

  const clipped = applyShapePreset(base, { x: 2, y: 0 }, "pond", { ...dimensions, maxZ: 16 })
  assert.equal(clipped.count, 4)
  assert.equal(clipped.clipped, 1)
  assert.equal(standAt(clipped.document, 4, 2), 0)
})

test("projectShapePreset：移动锚点重算高度和裁剪，预览与点击写入一致", () => {
  const document = deepFreeze({
    rows: [".....", ".....", ".....", ".....", "....."],
    block_layout: { version: 1, default_z: 2, cells: [{ x: 2, y: 2, z: 15 }] },
  })
  const { grid } = terrainGrid(document)
  const params = { width: 5, height: 5, maxZ: 4 }
  const field = generateShapeZ("dome", params)
  const first = projectShapePreset(field, { x: 0, y: 0 }, grid, document.block_layout)
  assert.equal(first.clipped, 0)
  assert.equal(first.cells.find(({ x, y }) => x === 2 && y === 2).z, 6)

  const anchor = { x: 2, y: 2 }
  const preview = projectShapePreset(field, anchor, grid, document.block_layout)
  const applied = applyShapePreset(document, anchor, "dome", params)
  assert.equal(preview.clipped, 16)
  assert.equal(applied.clipped, preview.clipped)
  assert.equal(applied.count, preview.cells.length)
  assert.equal(preview.cells.at(-1).z, 16)
  for (const { x, y, z } of preview.cells) assert.equal(standAt(applied.document, x, y), z)
  assert.equal(standAt(document, 4, 4), 2)
})

test("generateShapeZ：未知预设抛 BattlefieldError", () => {
  assert.throws(() => generateShapeZ("volcano", {}), BattlefieldError)
})

test("applyShapePreset：锚点写入高度、越界裁剪计数、只动高度层", () => {
  const base = generateBattlefieldDocument({ biome: "temperate", width: 10, height: 8 })
  const rect = { x: 2, y: 3, width: 1, height: 1 } // 锚点=左上角，宽高看参数
  const result = applyShapePreset(base, rect, "peak", { width: 9, height: 9, maxZ: 6, steepness: 1.6 })
  assert.equal(result.count, 40, "9×9 山峰锚在 (2,3)、地图 10×8：有效 8×5=40 格")
  assert.equal(result.clipped, 41)
  const baseZ = standAt(base, 2, 3)
  assert.equal(standAt(result.document, 2 + 4, 3 + 4), Math.min(16, baseZ + 6))
  assert.equal(standAt(result.document, 2, 3), baseZ)
  assert.equal(standAt(result.document, 0, 0), standAt(base, 0, 0), "场外高度保持原值")

  // 只动高度层：除 block_layout 外整文档 deepEqual（地形/覆盖/单位/植物等全不变）。
  const { block_layout: layoutBefore, ...restBefore } = base
  const { block_layout: layoutAfter, ...restAfter } = result.document
  assert.deepEqual(restAfter, restBefore)
  assert.notEqual(layoutAfter, layoutBefore, "block_layout 已建立/更新")

  // 不可变：冻结输入不抛 TypeError（内核不可变累积）。
  const frozen = deepFreeze(structuredClone(base))
  const fromFrozen = applyShapePreset(frozen, { x: 0, y: 0, width: 3, height: 3 }, "dome", {
    width: 3,
    height: 3,
    maxZ: 2,
    steepness: 1,
  })
  assert.equal(fromFrozen.count, 9)
  assert.equal(standAt(fromFrozen.document, 1, 1), Math.min(16, standAt(frozen, 0, 0) + 2))
})

test("applyShapePreset：矩形锚点缺失 / 未知预设抛错", () => {
  const base = generateBattlefieldDocument({ biome: "temperate", width: 6, height: 6 })
  assert.throws(() => applyShapePreset(base, null, "peak"), BattlefieldError)
  assert.throws(() => applyShapePreset(base, { x: 1, y: 1 }, "canyon"), BattlefieldError)
})

test("applyShapePreset：按顶面高度应用地形和地皮素材，裁剪后只写入覆盖范围内的格", () => {
  const base = deepFreeze({
    rows: [".....", ".....", ".....", "....."],
    block_layout: { version: 1, default_z: 2, cells: [{ x: 2, y: 1, z: 14 }] },
    tile_overrides: { "2,1": { asset_id: "old" }, "0,0": { asset_id: "outside" } },
  })
  const result = applyShapePreset(base, { x: 2, y: 1, width: 1, height: 1 }, "dome", {
    width: 5, height: 5, maxZ: 4,
  }, {
    0: { kind: "terrain", id: "forest" },
    4: { kind: "asset", id: "stone" },
  })
  assert.equal(result.count, 9)
  assert.equal(result.clipped, 16)
  assert.equal(terrainGrid(result.document).grid[1][2], "forest")
  assert.equal(result.document.tile_overrides["2,1"], undefined)
  assert.equal(standAt(result.document, 2, 1), 14)
  assert.equal(standAt(result.document, 4, 3), 16)
  assert.equal(standAt(result.document, 0, 0), 2)
  assert.equal(terrainGrid(result.document).grid[3][4], "plain")
  assert.equal(result.document.tile_overrides["4,3"].asset_id, "stone")
  assert.equal(result.document.tile_overrides["0,0"].asset_id, "outside")
  assert.equal(base.tile_overrides["2,1"].asset_id, "old")
})

test("applyShapePreset：随机候选逐格抽取，越界格不参与抽取", (context) => {
  const draws = [0.1, 0.9, 0.9, 0.1]
  const random = context.mock.method(Math, "random", () => draws.shift())
  const base = deepFreeze({ rows: ["...", "..."] })
  const result = applyShapePreset(base, { x: 1, y: 0 }, "dome", { width: 3, height: 2, maxZ: 0 }, [
    { kind: "terrain", id: "forest" },
    { kind: "asset", id: "stone" },
  ])

  assert.equal(random.mock.callCount(), 4)
  assert.equal(result.count, 4)
  assert.equal(result.clipped, 2)
  assert.deepEqual(result.document.rows, [".f.", "..f"])
  assert.deepEqual(result.document.tile_overrides, {
    "2,0": { asset_id: "stone" },
    "1,1": { asset_id: "stone" },
  })
  assert.equal(standAt(result.document, 2, 1), 2)
})

test("SHAPE_PRESETS：目录字段完整且 id 唯一", () => {
  const ids = new Set(SHAPE_PRESETS.map((preset) => preset.id))
  assert.equal(ids.size, SHAPE_PRESETS.length)
  for (const preset of SHAPE_PRESETS) {
    assert.equal(typeof preset.label, "string")
    assert.equal(typeof preset.description, "string")
    for (const key of ["width", "height", "maxZ", "steepness"]) {
      assert.equal(typeof preset.params[key], "number", `${preset.id}.${key}`)
    }
  }
})
