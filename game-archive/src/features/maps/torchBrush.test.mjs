import assert from "node:assert/strict"
import test from "node:test"
import { DEFAULT_TORCH_LIGHT, readMapTorches, setMapTorch } from "./torchBrush.mjs"

test("火把按格保存、覆盖和删除，保留其他地图内容", () => {
  const initial = { name: "测试地图", rows: ["gg"] }
  const placed = setMapTorch(initial, 0, 0, DEFAULT_TORCH_LIGHT)
  const pair = setMapTorch(placed, 1, 0, DEFAULT_TORCH_LIGHT)
  const custom = { light_energy: 0, light_color: "#ffc050", light_range: 7.5 }
  const updated = setMapTorch(pair, 0, 0, custom)
  assert.deepEqual(readMapTorches(initial), [])
  assert.equal(readMapTorches(pair).length, 2)
  assert.deepEqual(readMapTorches(JSON.parse(JSON.stringify(updated))).find(({ x }) => x === 0), { x: 0, y: 0, ...custom })
  const deleted = setMapTorch(updated, 0, 0, null)
  assert.deepEqual(readMapTorches(deleted), [{ x: 1, y: 0, ...DEFAULT_TORCH_LIGHT }])
  assert.equal(deleted.rows, initial.rows)
})
