import test from "node:test"
import assert from "node:assert/strict"
import { coversCell, validateArea } from "./skill_area.mjs"

test("半径 2 的预览与战棋契约一致，环形中心留空", () => {
  for (const [shape, count] of Object.entries({ diamond: 13, ring: 8, cone: 9, line: 3, rectangle: 9 })) {
    let hits = 0
    for (let y = -3; y <= 3; y++) {
      for (let x = -3; x <= 3; x++) hits += Number(coversCell(shape, 2, x, y))
    }
    assert.equal(hits, count, shape)
    assert.equal(coversCell(shape, 2, 0, 0), shape !== "ring")
    assert.equal(validateArea({ areaShape: shape, areaRadius: 2 }), null)
  }
  assert.ok(coversCell("cone", 2, 2, -2))
  assert.ok(!coversCell("cone", 2, 1, 0))
  assert.ok(!coversCell("line", 2, 0, 1))
})
