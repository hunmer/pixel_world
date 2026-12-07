import { isTerrainId } from "./shared"

export interface TerrainMeta {
  id: string
  label: string
  color: string
  standable: boolean
}

export const TERRAIN_META: Record<string, TerrainMeta> = {
  plain: { id: "plain", label: "平原", color: "#f3efe3", standable: true },
  grass: { id: "grass", label: "草地", color: "#cfe3bd", standable: true },
  forest: { id: "forest", label: "森林", color: "#9dbd8a", standable: true },
  mountain: { id: "mountain", label: "山地", color: "#b3a184", standable: true },
  fort: { id: "fort", label: "要塞", color: "#d9b382", standable: true },
  village: { id: "village", label: "村落", color: "#e0c3a0", standable: true },
  sand: { id: "sand", label: "沙地", color: "#ecdfae", standable: true },
  snow: { id: "snow", label: "雪地", color: "#edf1f4", standable: true },
  rocky: { id: "rocky", label: "怪岩", color: "#c4beb2", standable: true },
  water: { id: "water", label: "水域", color: "#a7c8e4", standable: false },
  wall: { id: "wall", label: "城墙", color: "#8f8f8f", standable: false },
}

export const TERRAIN_COLOR_UNKNOWN = "#d8d3c8"

export const DEFAULT_LEGEND: Record<string, string> = {
  ".": "plain",
  p: "plain",
  f: "forest",
  m: "mountain",
  w: "water",
  "~": "water",
  F: "fort",
  v: "village",
  "#": "wall",
  s: "sand",
  S: "snow",
  g: "grass",
  r: "rocky",
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function resolveLegend(document: Record<string, unknown>): Record<string, string> {
  const legend = document.legend
  if (!isPlainObject(legend)) return DEFAULT_LEGEND
  const merged: Record<string, string> = { ...DEFAULT_LEGEND }
  for (const [key, value] of Object.entries(legend)) {
    if (key.length === 1 && typeof value === "string") merged[key] = value
  }
  return merged
}

export function terrainForCell(cell: string, legend: Record<string, string>): string | null {
  const mapped = legend[cell]
  if (typeof mapped === "string" && isTerrainId(mapped)) return mapped
  if (isTerrainId(cell)) return cell
  return null
}

export function terrainMeta(id: string | null): TerrainMeta | null {
  if (!id) return null
  return TERRAIN_META[id] ?? null
}
