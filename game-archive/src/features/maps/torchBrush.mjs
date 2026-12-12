export const DEFAULT_TORCH_LIGHT = Object.freeze({ light_energy: 1.8, light_color: "#ff7a24", light_range: 3.6 })

export function readMapTorches(document) {
  const entries = document?.torches
  if (!Array.isArray(entries)) return []
  return entries.filter((entry) => entry !== null && typeof entry === "object" &&
    Number.isInteger(entry.x) && Number.isInteger(entry.y))
}

// 同一格再次摆放即更新光照参数；每次点击是一步地图编辑。
export function setMapTorch(document, x, y, settings) {
  const torches = readMapTorches(document).filter((torch) => torch.x !== x || torch.y !== y)
  if (settings !== null) torches.push({ x, y, ...settings })
  if (torches.length === 0) {
    const { torches: removed, ...rest } = document
    return removed === undefined ? document : rest
  }
  return { ...document, torches }
}
