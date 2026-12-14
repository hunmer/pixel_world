export type StageSlot = "background" | "foreground_grass_mask" | "canopy_mask"
export const STAGE_TEXTURES: StageSlot[]
export function windFields(preset: StagePreset): { key: string; label: string; max: number; step: number; initial: number }[]
export interface StageConfig {
  textures?: Partial<Record<StageSlot, string>>
  wind?: Record<string, number>
  static?: boolean
  preset: string
  allyCells: [number, number][]
  enemyCells: [number, number][]
  yaw: number
  elevation: number
  focus: number
  align: boolean
}
interface StagePreset extends Omit<StageConfig, "preset"> {
  id: string
  label: string
  image: string | null
  canopy_mask?: string
  foreground_grass_mask?: string
  wind: { canopy_bounds?: number[]; trunk_bounds?: number[]; shafts?: number[] }
  useStageFloor: boolean
}
export const STAGE_BACKDROPS: StagePreset[]
export function stageFromPreset(preset: StagePreset): StageConfig
export function findStageBackdrop(id: string): StagePreset | null
export function validateStage(config: StageConfig): string | null
