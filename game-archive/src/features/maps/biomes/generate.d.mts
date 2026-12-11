export type BiomeId = "temperate" | "desert" | "snow"

export const BIOMES: Readonly<Record<BiomeId, { label: string }>>
export const MAP_GENERATION_MAX_CELLS: number

export function generateBattlefieldDocument(options: {
  biome: BiomeId
  width: number
  height: number
}): {
  width: number
  height: number
  rows: string[]
  block_layout: {
    version: 1
    default_z: number
    cells: Array<{ x: number; y: number; z: number }>
  }
}
