import {
  TERRAIN_IDS,
  attachUnitAsset,
  ensureBlockLayout,
  inspectBattlefield,
  moveUnit,
  placeBuilding,
  placeProp,
  placeUnit,
  removeBuilding,
  removeProp,
  setBlockHeight,
  setTerrain,
  setTileOverride,
  setVictory,
} from "../../../shared/battlefield.mjs"
import type { SharedFailure } from "./types"

export type BattlefieldDocument = Parameters<typeof setTerrain>[0]
export type VictoryPlan = Parameters<typeof setVictory>[1]

export {
  attachUnitAsset,
  ensureBlockLayout,
  moveUnit,
  placeBuilding,
  placeProp,
  placeUnit,
  removeBuilding,
  removeProp,
  setBlockHeight,
  setTerrain,
  setTileOverride,
  setVictory,
}
export type {
  BuildingEntryInput,
  BuildingFootprint,
  PlaceBuildingOptions,
} from "../../../shared/battlefield.d.mts"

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

// P5：AI/模板批次入口（CLI 与网页共用，见 shared/aiBatch.mjs）。
export {
  applyAiBatch,
  validateAiBatch,
  describeDocumentChanges,
  createLocalTemplateSource,
} from "../../../shared/aiBatch.mjs"
export type {
  BatchCommand,
  BatchSelection,
  ApplyBatchResult,
  ValidateBatchResult,
  DocumentDiff,
  TemplateInfo,
  AiBatchSource,
} from "../../../shared/aiBatch.d.mts"
