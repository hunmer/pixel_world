import { isTerrainId } from "./shared"
import { TERRAIN_COLORS, TERRAIN_COLOR_UNKNOWN } from "../../../shared/terrainColors.mjs"

export interface TerrainMeta {
  id: string
  label: string
  color: string
  standable: boolean
}

// 顶面色取 shared/terrainColors.mjs 单一来源（服务端缩略图同款配色）。
export const TERRAIN_META: Record<string, TerrainMeta> = {
  plain: { id: "plain", label: "平原", color: TERRAIN_COLORS.plain, standable: true },
  grass: { id: "grass", label: "草地", color: TERRAIN_COLORS.grass, standable: true },
  forest: { id: "forest", label: "森林", color: TERRAIN_COLORS.forest, standable: true },
  mountain: { id: "mountain", label: "山地", color: TERRAIN_COLORS.mountain, standable: true },
  fort: { id: "fort", label: "要塞", color: TERRAIN_COLORS.fort, standable: true },
  village: { id: "village", label: "村落", color: TERRAIN_COLORS.village, standable: true },
  sand: { id: "sand", label: "沙地", color: TERRAIN_COLORS.sand, standable: true },
  snow: { id: "snow", label: "雪地", color: TERRAIN_COLORS.snow, standable: true },
  rocky: { id: "rocky", label: "怪岩", color: TERRAIN_COLORS.rocky, standable: true },
  water: { id: "water", label: "水域", color: TERRAIN_COLORS.water, standable: false },
  wall: { id: "wall", label: "城墙", color: TERRAIN_COLORS.wall, standable: false },
}

export { TERRAIN_COLOR_UNKNOWN }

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
