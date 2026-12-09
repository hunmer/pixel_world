// terrainThumbnail.ts — 地形方块缩略图样式：复用 3D 视图地形图集的顶面切片（列 0），
// 与 MapGridView 俯视块、3D 材质同源；历史方块栏等 UI 共用。
import type { CSSProperties } from "react"
import { TERRAIN_COLOR_UNKNOWN } from "./terrain"
import atlasLayout from "./terrain-atlas.json"
import atlasUrl from "./terrain-atlas.png"

const ATLAS_TERRAIN_ROW = new Map(
  atlasLayout.terrainIds.flatMap((id, row) => (typeof id === "string" ? [[id, row] as const] : [])),
)

export function terrainTileStyle(terrainId: string): CSSProperties {
  const row = ATLAS_TERRAIN_ROW.get(terrainId)
  if (row === undefined) return { backgroundColor: TERRAIN_COLOR_UNKNOWN }
  const rows = atlasLayout.terrainIds.length
  return {
    backgroundImage: `url(${atlasUrl})`,
    backgroundSize: `${atlasLayout.columns * 100}% ${rows * 100}%`,
    backgroundPosition: `0% ${rows > 1 ? (row / (rows - 1)) * 100 : 0}%`,
    imageRendering: "pixelated",
  }
}
