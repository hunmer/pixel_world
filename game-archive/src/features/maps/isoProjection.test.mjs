// isoProjection.test.mjs — 等距投影/拾取契约测试（期望值对照 Godot 公式手算）。
// node 直跑（沙箱限制：不用 node --test 子进程）。
import test from "node:test"
import assert from "node:assert/strict"
import {
  CAMERA_PITCH_3D,
  ISO,
  LEVEL_HEIGHT_3D,
  toScreen,
  toCell,
  standLevelAt,
  visualTopLevelAt,
  topCenter,
  topPolygonCorners,
  pointInDiamond,
  sortKey,
  docToView,
  viewToDoc,
  viewDimensions,
  pickCell,
} from "./isoProjection.mjs"

const PLAIN_2X2 = [
  ["plain", "plain"],
  ["plain", "plain"],
]

test("3D 正交相机下每 32 像素的菱形宽对应 10 像素侧壁厚度", () => {
  const projectedHeight = LEVEL_HEIGHT_3D * Math.cos(CAMERA_PITCH_3D)
  assert.ok(Math.abs(projectedHeight / Math.SQRT2 - 10 / 32) < 1e-12)
})

test("常量对照 Godot（iso_coords/isometric_column_batch/block_layout）", () => {
  assert.equal(ISO.TILE_W, 32)
  assert.equal(ISO.TILE_H, 16)
  assert.equal(ISO.LEVEL_H, 10)
  assert.deepEqual(ISO.BASIS_X, [16, 8])
  assert.deepEqual(ISO.BASIS_Y, [-16, 8])
  assert.deepEqual(ISO.TOP_CENTER_OFFSET, [0, -2])
  assert.equal(ISO.PICK_MAX_LEVEL, 16)
})

test("toScreen 公式：((x-y)*16, (x+y)*8 - level*10)", () => {
  assert.deepEqual(toScreen(0, 0, 0), { x: 0, y: 0 })
  assert.deepEqual(toScreen(1, 0, 0), { x: 16, y: 8 })
  assert.deepEqual(toScreen(0, 1, 0), { x: -16, y: 8 })
  assert.deepEqual(toScreen(0, 0, 2), { x: 0, y: -20 })
  assert.deepEqual(toScreen(3, 1, 4), { x: 32, y: 32 - 40 })
})

test("toCell 公式与整格往返", () => {
  assert.deepEqual(toCell(0, 0), { x: 0, y: 0 })
  assert.deepEqual(toCell(16, 8), { x: 1, y: 0 })
  assert.deepEqual(toCell(-16, 8), { x: 0, y: 1 })
  for (const [x, y] of [
    [0, 0],
    [3, 5],
    [7, 0],
    [0, 9],
    [12, 4],
  ]) {
    const s = toScreen(x, y, 0)
    assert.deepEqual(toCell(s.x, s.y), { x, y })
  }
})

test("standLevelAt：隐式地形表 / 显式 z_at（稀疏+default_z）/ 越界 0", () => {
  const grid = [
    ["plain", "mountain"],
    ["water", "forest"],
  ]
  assert.equal(standLevelAt(grid, undefined, 0, 0), 2)
  assert.equal(standLevelAt(grid, undefined, 1, 0), 5)
  assert.equal(standLevelAt(grid, undefined, 0, 1), 1)
  assert.equal(standLevelAt(grid, undefined, 1, 1), 2)
  assert.equal(standLevelAt(grid, undefined, 9, 9), 0)
  const sparse = { version: 1, default_z: 3, cells: [{ x: 1, y: 0, z: 7 }] }
  assert.equal(standLevelAt(grid, sparse, 1, 0), 7)
  assert.equal(standLevelAt(grid, sparse, 0, 0), 3) // default_z 兜底
})

test("visualTopLevelAt：显式=stand；隐式 water 平水面、陆地 stand-1", () => {
  const grid = [
    ["plain", "mountain"],
    ["water", "forest"],
  ]
  assert.equal(visualTopLevelAt(grid, undefined, 0, 0), 1) // plain 2-1
  assert.equal(visualTopLevelAt(grid, undefined, 1, 0), 4) // mountain 5-1
  assert.equal(visualTopLevelAt(grid, undefined, 0, 1), 1) // water 1（与 plain 平齐）
  const explicit = { version: 1, default_z: 0, cells: [{ x: 0, y: 0, z: 6 }] }
  assert.equal(visualTopLevelAt(grid, explicit, 0, 0), 6) // 显式 = stand
})

test("topCenter/topPolygonCorners：隐式 plain 顶面中心在 visual 层 -2 偏移", () => {
  // 2×2 plain：stand=2 visual=1 → center = toScreen(x,y,1) + (0,-2) = ((x-y)*16, (x+y)*8-12)
  assert.deepEqual(topCenter(0, 0, PLAIN_2X2, undefined), { x: 0, y: -12 })
  assert.deepEqual(topCenter(1, 0, PLAIN_2X2, undefined), { x: 16, y: -4 })
  assert.deepEqual(topCenter(0, 1, PLAIN_2X2, undefined), { x: -16, y: -4 })
  assert.deepEqual(topCenter(1, 1, PLAIN_2X2, undefined), { x: 0, y: 4 })
  assert.deepEqual(topPolygonCorners({ x: 0, y: -12 }), [
    [0, -20],
    [16, -12],
    [0, -4],
    [-16, -12],
  ])
})

test("pointInDiamond：中心/角/边内命中，菱形外不命中", () => {
  assert.equal(pointInDiamond(0, 0), true)
  assert.equal(pointInDiamond(16, 0), true) // 角（闭边界）
  assert.equal(pointInDiamond(0, 8), true)
  assert.equal(pointInDiamond(8, 4), true) // 边上（1）
  assert.equal(pointInDiamond(8, 4.1), false)
  assert.equal(pointInDiamond(17, 0), false)
  assert.equal(pointInDiamond(0, 0), true)
})

test("sortKey：(x+y)*128 + x（Y-sort 对角线步长）", () => {
  assert.equal(sortKey(0, 0), 0)
  assert.equal(sortKey(1, 0), 129)
  assert.equal(sortKey(0, 1), 128)
  assert.equal(sortKey(3, 2), 5 * 128 + 3)
})

test("旋转映射四象限往返 + 视图尺寸互换", () => {
  const w = 2
  const h = 3
  for (const q of [0, 1, 2, 3]) {
    for (const [x, y] of [
      [0, 0],
      [1, 2],
      [0, 2],
    ]) {
      const v = docToView(x, y, q, w, h)
      assert.deepEqual(viewToDoc(v.x, v.y, q, w, h), { x, y }, `q${q} (${x},${y}) 往返`)
    }
  }
  assert.deepEqual(viewDimensions(2, 3, 0), [2, 3])
  assert.deepEqual(viewDimensions(2, 3, 2), [2, 3])
  assert.deepEqual(viewDimensions(2, 3, 1), [3, 2])
  assert.deepEqual(viewDimensions(2, 3, 3), [3, 2])
  // q1 具体值：(x,y) → (h-1-y, x)
  assert.deepEqual(docToView(0, 0, 1, 2, 3), { x: 2, y: 0 })
  assert.deepEqual(docToView(1, 2, 1, 2, 3), { x: 0, y: 1 })
})

test("pickCell 隐式：顶面中心命中对应格（plain/water/mountain 高度）", () => {
  assert.deepEqual(pickCell(0, -12, PLAIN_2X2, undefined), { x: 0, y: 0 })
  assert.deepEqual(pickCell(16, -4, PLAIN_2X2, undefined), { x: 1, y: 0 })
  assert.deepEqual(pickCell(-16, -4, PLAIN_2X2, undefined), { x: 0, y: 1 })
  assert.deepEqual(pickCell(0, 4, PLAIN_2X2, undefined), { x: 1, y: 1 })
  const mountain = [["mountain"]]
  assert.deepEqual(pickCell(0, -42, mountain, undefined), { x: 0, y: 0 }) // visual=4
  const water = [["water"]]
  assert.deepEqual(pickCell(0, -10, water, undefined), { x: 0, y: 0 }) // 水面层 1
})

test("pickCell 隐式：fallback 与越界 null", () => {
  // 地图南侧空白：lvl 循环不匹配后 fallback 命中最近格
  assert.deepEqual(pickCell(0, 20, PLAIN_2X2, undefined), { x: 1, y: 1 })
  assert.equal(pickCell(1000, 1000, PLAIN_2X2, undefined), null)
})

test("pickCell 显式：高格顶面命中、悬空 default_z、无 fallback", () => {
  const layout = {
    version: 1,
    default_z: 2,
    cells: [
      { x: 0, y: 0, z: 2 },
      { x: 1, y: 0, z: 2 },
      { x: 0, y: 1, z: 2 },
      { x: 1, y: 1, z: 6 },
    ],
  }
  // (1,1) 高格顶面中心：toScreen(1,1,6)+(0,-2) = (0,-46)
  assert.deepEqual(pickCell(0, -46, PLAIN_2X2, layout), { x: 1, y: 1 })
  // 常规格顶面
  const center00 = toScreen(0, 0, 2)
  assert.deepEqual(pickCell(center00.x, center00.y - 2, PLAIN_2X2, layout), { x: 0, y: 0 })
  // 悬空布局：缺格走 default_z
  const sparse = { version: 1, default_z: 0, cells: [{ x: 1, y: 1, z: 6 }] }
  assert.deepEqual(pickCell(0, -2, PLAIN_2X2, sparse), { x: 0, y: 0 }) // (0,0) z=0 顶面
  // 显式分支无 fallback：空白点返回 null
  assert.equal(pickCell(0, 20, PLAIN_2X2, layout), null)
})

test("pickCell 旋转：q1 视图格 → 文档格映射一致", () => {
  // q0 下 (0,0) 顶面中心 (0,-12) 命中 (0,0)；q1 同一屏幕点命中 viewToDoc(0,0,q1)=(0,1)
  assert.deepEqual(pickCell(0, -12, PLAIN_2X2, undefined, 1), { x: 0, y: 1 })
  assert.deepEqual(pickCell(0, -12, PLAIN_2X2, undefined, 0), { x: 0, y: 0 })
})
