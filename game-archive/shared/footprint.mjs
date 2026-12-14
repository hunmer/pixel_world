// 坐标以未旋转矩形的左上格为原点。矩形负责贴图定位，cells 独立描述实际占地。
export const MARGIN = 2

export function footprintError({ w, h, cells }) {
  if (cells === undefined) return null
  if (!Array.isArray(cells) || !cells.length) return "至少保留一个占地格"
  const seen = new Set()
  for (const cell of cells) {
    if (!Array.isArray(cell) || cell.length !== 2 || !cell.every(Number.isInteger)) return "占地格必须是整数坐标 [x, y]"
    const [x, y] = cell
    if (x < -MARGIN || y < -MARGIN || x >= w + MARGIN || y >= h + MARGIN) return "占地最多向外延伸两格"
    if (seen.has(String(cell))) return "占地格不能重复"
    seen.add(String(cell))
  }
  return null
}

export function localCells(id, { w, h, cells }) {
  if (cells) return cells
  const result = Array.from({ length: w * h }, (_, i) => [i % w, Math.floor(i / w)])
  // 兼容尚未保存自定义占地的旅行商店。
  if (id === "pine_shop" && w === 5 && h === 5) result.push([1,5], [2,5], [3,5], [2,6], [3,6])
  return result
}

export function rotateCell([x, y], { w, h }, rotation) {
  switch (rotation & 3) {
    case 1: return [h - 1 - y, x]
    case 2: return [w - 1 - x, h - 1 - y]
    case 3: return [y, w - 1 - x]
    default: return [x, y]
  }
}

// 缩放后按原格覆盖范围取整，重叠格只计一次。
export function scaledCells(id, base, size, rotation) {
  const result = new Map()
  for (const [x, y] of localCells(id, base)) {
    for (let j = Math.floor(y * size.h / base.h); j < Math.ceil((y + 1) * size.h / base.h); j++) {
      for (let i = Math.floor(x * size.w / base.w); i < Math.ceil((x + 1) * size.w / base.w); i++) {
        const cell = rotateCell([i, j], size, rotation)
        result.set(String(cell), cell)
      }
    }
  }
  return [...result.values()].sort(([x,y], [u,v]) => y - v || x - u)
}
