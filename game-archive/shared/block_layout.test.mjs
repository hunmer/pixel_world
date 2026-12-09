// block_layout.test.mjs — ensureBlockLayout / setBlockHeight / setTileOverride
// 契约测试：对照 scripts/core/block_layout.gd 与 battlefield_loader.gd 的
// _parse_tile_overrides 同口径。node 直跑（沙箱限制：不用 node --test 子进程）。
import test from "node:test"
import assert from "node:assert/strict"
import {
  ensureBlockLayout,
  setBlockHeight,
  setTileOverride,
  terrainStandLevel,
  TERRAIN_STAND_LEVELS,
  inspectBattlefield,
  placeUnit,
} from "./battlefield.mjs"

function assertBattlefieldError(fn, { type, path, message }) {
  try {
    fn()
  } catch (error) {
    assert.equal(error.name, "BattlefieldError")
    if (type !== undefined) assert.equal(error.type, type)
    if (path !== undefined) assert.equal(error.path, path)
    if (message !== undefined) assert.ok(error.message.includes(message), `消息应包含「${message}」，实际「${error.message}」`)
    return
  }
  assert.fail("应当抛出 BattlefieldError")
}

function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) deepFreeze(value[key])
    Object.freeze(value)
  }
  return value
}

function makeRowsDraft() {
  return {
    id: "blk-test",
    name: "方块布局测试",
    rows: [".f.", "...", "w.."],
    playerUnits: [{ class: "swordsman", x: 2, y: 0 }],
    enemyUnits: [{ class: "berserker", x: 2, y: 2 }],
  }
}

test("terrainStandLevel 对照 Godot TERRAIN_STYLES.height", () => {
  assert.equal(terrainStandLevel("plain"), 2)
  assert.equal(terrainStandLevel("forest"), 2)
  assert.equal(terrainStandLevel("mountain"), 5)
  assert.equal(terrainStandLevel("water"), 1)
  assert.equal(terrainStandLevel("fort"), 3)
  assert.equal(terrainStandLevel("wall"), 4)
  assert.equal(terrainStandLevel("rocky"), 3)
  assert.equal(terrainStandLevel("sand"), 2)
  assert.equal(terrainStandLevel("snow"), 2)
  assert.equal(terrainStandLevel("grass"), 2)
  assert.equal(terrainStandLevel("village"), 2)
  // 未知地形按 plain=2 兜底（z_at 同语义）
  assert.equal(terrainStandLevel("unknown_tile"), 2)
  assert.equal(Object.keys(TERRAIN_STAND_LEVELS).length, 11)
})

test("ensureBlockLayout 隐式地图升级：cells 全格 row-major，z 取地形站立层", () => {
  const draft = makeRowsDraft()
  deepFreeze(draft)
  const explicit = ensureBlockLayout(draft)
  assert.notEqual(explicit, draft)
  assert.equal(explicit.block_layout.version, 1)
  assert.equal(explicit.block_layout.default_z, 0)
  assert.equal(explicit.block_layout.cells.length, 9)
  // row-major：cells[y*3+x] = {x,y,z}
  const zOf = (x, y) => explicit.block_layout.cells[y * 3 + x]
  assert.deepEqual(zOf(0, 0), { x: 0, y: 0, z: 2 })
  assert.deepEqual(zOf(1, 0), { x: 1, y: 0, z: 2 }) // forest=2
  assert.deepEqual(zOf(0, 2), { x: 0, y: 2, z: 1 }) // water=1
  // 升级后站立层连续：inspect 转为 terrainReadOnly
  assert.equal(inspectBattlefield(draft).terrainReadOnly, false)
  assert.equal(inspectBattlefield(explicit).terrainReadOnly, true)
  // 原文档未被改动
  assert.equal(draft.block_layout, undefined)
})

test("ensureBlockLayout 幂等：显式地图返回原引用", () => {
  const draft = makeRowsDraft()
  const explicit = ensureBlockLayout(draft)
  assert.equal(ensureBlockLayout(explicit), explicit)
})

test("setBlockHeight 改 z：仅目标条目变化；同值返回原引用", () => {
  const explicit = ensureBlockLayout(makeRowsDraft())
  const raised = setBlockHeight(explicit, 1, 0, 5)
  assert.equal(raised.block_layout.cells[0 * 3 + 1].z, 5)
  assert.equal(raised.block_layout.cells.length, 9)
  // 其余条目共享引用（结构性共享），值不变
  assert.equal(raised.block_layout.cells[0].z, 2)
  assert.equal(setBlockHeight(raised, 1, 0, 5), raised)
})

test("setBlockHeight 未命中格 append（稀疏 cells 兼容 set_z 语义）", () => {
  const explicit = ensureBlockLayout(makeRowsDraft())
  const cells = explicit.block_layout.cells.filter((entry) => !(entry.x === 1 && entry.y === 0))
  const sparse = { ...explicit, block_layout: { ...explicit.block_layout, cells } }
  const raised = setBlockHeight(sparse, 1, 0, 6)
  const hit = raised.block_layout.cells.find((entry) => entry.x === 1 && entry.y === 0)
  assert.deepEqual(hit, { x: 1, y: 0, z: 6 })
  assert.equal(raised.block_layout.cells.length, cells.length + 1)
})

test("setBlockHeight 校验：隐式地图 / z 越界 / 非整数 / 坐标越界", () => {
  assertBattlefieldError(() => setBlockHeight(makeRowsDraft(), 0, 0, 3), {
    path: "block_layout",
    message: "ensureBlockLayout",
  })
  const explicit = ensureBlockLayout(makeRowsDraft())
  assertBattlefieldError(() => setBlockHeight(explicit, 0, 0, 17), { path: "block_layout.z", message: "0..16" })
  assertBattlefieldError(() => setBlockHeight(explicit, 0, 0, -1), { path: "block_layout.z", message: "0..16" })
  assertBattlefieldError(() => setBlockHeight(explicit, 0, 0, 1.5), { path: "z", message: "整数" })
  assertBattlefieldError(() => setBlockHeight(explicit, 3, 0, 1), { path: "x", message: "越界" })
  assertBattlefieldError(() => setBlockHeight(explicit, 0, 3, 1), { path: "y", message: "越界" })
})

test("setTileOverride 写入/删除：key 为 \"x,y\"，值 {asset_id}，与地形独立", () => {
  const draft = makeRowsDraft()
  deepFreeze(draft)
  const withOverride = setTileOverride(draft, 1, 1, "terra_a")
  assert.deepEqual(withOverride.tile_overrides, { "1,1": { asset_id: "terra_a" } })
  // 地形与单位不受影响
  assert.deepEqual(withOverride.rows, draft.rows)
  assert.equal(withOverride.playerUnits, draft.playerUnits)
  assert.deepEqual(inspectBattlefield(withOverride).grid, inspectBattlefield(draft).grid)
  // 同值幂等
  assert.equal(setTileOverride(withOverride, 1, 1, "terra_a"), withOverride)
  // 追加第二格保留第一格
  const two = setTileOverride(withOverride, 2, 2, "brick_b")
  assert.deepEqual(two.tile_overrides, { "1,1": { asset_id: "terra_a" }, "2,2": { asset_id: "brick_b" } })
  // 删除
  const removed = setTileOverride(two, 1, 1, null)
  assert.deepEqual(removed.tile_overrides, { "2,2": { asset_id: "brick_b" } })
  assert.equal(setTileOverride(removed, 1, 1, null), removed) // 不存在 → 原引用
})

test("setTileOverride 空串为非法输入（与 loader 空 asset_id 同口径），删除用 null", () => {
  assertBattlefieldError(() => setTileOverride(makeRowsDraft(), 1, 1, ""), {
    path: "tile_overrides",
    message: "assetId",
  })
  const withOverride = setTileOverride(makeRowsDraft(), 1, 1, "terra_a")
  const removed = setTileOverride(withOverride, 1, 1, null)
  assert.equal(removed.tile_overrides, undefined)
})

test("setTileOverride 校验：非法 assetId / 坐标越界", () => {
  assertBattlefieldError(() => setTileOverride(makeRowsDraft(), 0, 0, ""), { path: "tile_overrides", message: "assetId" })
  assertBattlefieldError(() => setTileOverride(makeRowsDraft(), 0, 0, 42), { path: "tile_overrides", message: "assetId" })
  assertBattlefieldError(() => setTileOverride(makeRowsDraft(), -1, 0, "a"), { path: "x", message: "越界" })
  assertBattlefieldError(() => setTileOverride(makeRowsDraft(), 0, 9, "a"), { path: "y", message: "越界" })
})

test("显式 block_layout 地图：placeUnit 不受影响（通行与贴图独立）", () => {
  const explicit = ensureBlockLayout(makeRowsDraft())
  const next = placeUnit(explicit, "playerUnits", "archer", 0, 1)
  assert.equal(next.playerUnits.length, 2)
  assert.deepEqual(next.playerUnits[1], { class: "archer", x: 0, y: 1 })
  assert.equal(next.block_layout, explicit.block_layout)
})

test("已有 tile_overrides 的文档：setTileOverride 原样保留其余条目", () => {
  const draft = { ...makeRowsDraft(), tile_overrides: { "0,0": { asset_id: "old_a" } } }
  const next = setTileOverride(draft, 1, 2, "new_b")
  assert.deepEqual(next.tile_overrides, { "0,0": { asset_id: "old_a" }, "1,2": { asset_id: "new_b" } })
})
