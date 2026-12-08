import {
  TERRAIN_IDS,
  attachUnitAsset,
  ensureBlockLayout,
  eraseScenery,
  inspectBattlefield,
  moveUnit,
  placeBuilding,
  placeProp,
  placeUnit,
  removeUnit,
  removeBuilding,
  removeProp,
  setBlockHeight,
  setTerrain,
  setTileOverride,
  setUnitMeta,
  setVictory,
  terrainGrid,
} from "../../../shared/battlefield.mjs"
import type { SharedFailure } from "./types"

export type BattlefieldDocument = Parameters<typeof setTerrain>[0]
export type VictoryPlan = Parameters<typeof setVictory>[1]

export {
  attachUnitAsset,
  ensureBlockLayout,
  eraseScenery,
  moveUnit,
  placeBuilding,
  placeProp,
  placeUnit,
  removeUnit,
  removeBuilding,
  removeProp,
  setBlockHeight,
  setTerrain,
  setTileOverride,
  setUnitMeta,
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

// 编辑器口径的宽松检查：网格可渲染（terrainGrid 解析成功）是唯一硬门槛；
// 严格 inspect 的失败（如替换粘贴把某阵营删空——Godot 编辑器允许的过渡态）
// 降级为警告展示，保存时 server 侧仍走严格校验（保存即校验，同 Godot）。
export function tryInspectEditor(document: BattlefieldDocument): InspectOutcome {
  let grid: string[][]
  try {
    grid = terrainGrid(document).grid
  } catch (error) {
    return { ok: false, failure: toSharedFailure(error) }
  }
  const strict = tryInspect(document)
  const warnings = strict.ok
    ? strict.warnings
    : [strict.failure.path ? `${strict.failure.message}（${strict.failure.path}）` : strict.failure.message]
  const layout = (document as unknown as Record<string, unknown>).block_layout
  return {
    ok: true,
    grid,
    warnings,
    terrainReadOnly: typeof layout === "object" && layout !== null,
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
