const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const movementTypes = ["foot", "armor", "cavalry", "flying"]
// 与 Godot TerrainData 的地形进入费用保持一致。
const terrainCosts = new Map([
  ["plain", [1, 1, 1, 1]], ["forest", [2, 2, 3, 1]],
  ["mountain", [3, 99, 99, 1]], ["water", [99, 99, 99, 1]],
  ["fort", [1, 1, 1, 1]], ["village", [1, 1, 1, 1]],
  ["wall", [99, 99, 99, 99]], ["sand", [1, 1, 1, 1]],
  ["snow", [2, 2, 2, 1]], ["grass", [1, 1, 1, 1]], ["rocky", [2, 2, 3, 1]],
])

export function movementRange(grid, origin, units, blocked, moveType, budget) {
  const keyOf = (x, y) => `${x},${y}`
  const start = keyOf(origin.x, origin.y)
  const index = movementTypes.indexOf(moveType)
  const costs = new Map()
  const previous = new Map()
  const occupied = new Map(units.map(unit => [keyOf(unit.x, unit.y), unit.side]))
  if (grid[origin.y]?.[origin.x] !== undefined && index >= 0 && Number.isInteger(budget) && budget >= 0) {
    const queue = new Map([[0, [[origin.x, origin.y]]]])
    const maxCost = Math.min(budget, grid.reduce((sum, row) => sum + row.length, 0) * 3)
    costs.set(start, 0)
    for (let cost = 0; cost <= maxCost && queue.size; cost += 1) {
      const cells = queue.get(cost) ?? []
      queue.delete(cost)
      for (const [x, y] of cells) {
        const parent = keyOf(x, y)
        if (costs.get(parent) !== cost) continue
        for (const [dx, dy] of directions) {
          const nx = x + dx, ny = y + dy
          const step = terrainCosts.get(grid[ny]?.[nx])?.[index] ?? 99
          const key = keyOf(nx, ny)
          if (step >= 99 || cost + step > maxCost || blocked.has(key)) continue
          if (occupied.has(key) && occupied.get(key) !== origin.side) continue
          const nextCost = cost + step
          if (nextCost >= (costs.get(key) ?? Infinity)) continue
          costs.set(key, nextCost)
          previous.set(key, parent)
          if (!queue.has(nextCost)) queue.set(nextCost, [])
          queue.get(nextCost).push([nx, ny])
        }
      }
    }
  }
  function pathTo(x, y) {
    const goal = keyOf(x, y)
    if (!costs.has(goal) || (goal !== start && occupied.has(goal))) return []
    const path = []
    for (let key = goal; key !== undefined; key = previous.get(key)) path.push(key)
    return path.reverse()
  }
  return { costs, pathTo }
}
