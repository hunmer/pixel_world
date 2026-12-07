import {
  TERRAIN_IDS,
  inspectBattlefield,
  moveUnit,
  placeUnit,
  setTerrain,
  setVictory,
} from "../../../shared/battlefield.mjs"
import type { SharedFailure } from "./types"

export type BattlefieldDocument = Parameters<typeof setTerrain>[0]
export type VictoryPlan = Parameters<typeof setVictory>[1]

export { moveUnit, placeUnit, setTerrain, setVictory }

export interface InspectSuccess {
  ok: true
  grid: string[][]
  warnings: string[]
  terrainReadOnly: boolean
}

export type InspectOutcome = InspectSuccess | { ok: false; failure: SharedFailure }

export const terrainIds: readonly string[] = TERRAIN_IDS

export function isTerrainId(id: string): boolean {
  return terrainIds.includes(id)
}

export function toSharedFailure(error: unknown): SharedFailure {
  if (error instanceof Error) {
    const path = (error as Error & { path?: unknown }).path
    return {
      message: error.message,
      path: typeof path === "string" ? path : undefined,
    }
  }
  return { message: String(error) }
}

export function tryInspect(document: BattlefieldDocument): InspectOutcome {
  try {
    const result = inspectBattlefield(document)
    return {
      ok: true,
      grid: result.grid,
      warnings: result.warnings,
      terrainReadOnly: result.terrainReadOnly,
    }
  } catch (error) {
    return { ok: false, failure: toSharedFailure(error) }
  }
}
