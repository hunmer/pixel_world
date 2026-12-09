import assert from "node:assert/strict"
import { test } from "node:test"
import { movementRange } from "./movementRange.mjs"

const origin = { x: 0, y: 0, side: "playerUnits" }

test("步兵绕开高费用格，飞行单位可穿水但无法穿墙", () => {
  const grid = [["plain", "forest", "plain", "water", "wall"], ["plain", "plain", "plain", "wall", "wall"]]
  const foot = movementRange(grid, origin, [], new Set(["1,0"]), "foot", 4)
  assert.deepEqual(foot.pathTo(2, 0), ["0,0", "0,1", "1,1", "2,1", "2,0"])
  assert.equal(foot.costs.get("2,0"), 4)
  assert.deepEqual(foot.pathTo(3, 0), [])
  const flying = movementRange(grid, origin, [], new Set(), "flying", 5)
  assert.equal(flying.costs.get("3,0"), 3)
  assert.equal(flying.costs.has("4,0"), false)
})

test("友军可经过，敌军阻挡，已占格不能作为终点", () => {
  const grid = [["plain", "plain", "snow", "plain", "plain"]]
  const units = [origin, { x: 1, y: 0, side: "playerUnits" }, { x: 3, y: 0, side: "enemyUnits" }]
  const result = movementRange(grid, origin, units, new Set(), "foot", 8)
  assert.deepEqual(result.pathTo(1, 0), [])
  assert.deepEqual(result.pathTo(2, 0), ["0,0", "1,0", "2,0"])
  assert.equal(result.costs.get("2,0"), 3)
  assert.equal(result.costs.has("3,0"), false)
  assert.deepEqual(grid, [["plain", "plain", "snow", "plain", "plain"]])
})
