import type { BattlefieldDocument } from "./battlefield.d.mts"

/** 批次命令（人工作业命令的数据化形状；各 op 的参数见 shared/aiBatch.mjs 命令表）。 */
export type BatchCommand = { op: string; [key: string]: unknown }

/** 选区约束（矩形，含端点外沿）。 */
export interface BatchSelection {
  x: number
  y: number
  width: number
  height: number
}

/** 建筑占地表（instance footprints：assetId → 占地，placeBuilding 越界/重叠校验用）。 */
export interface BatchOptions {
  selection?: BatchSelection
  assetIds?: string[]
  footprints?: { [assetId: string]: { w: number; h: number } }
  baseRevision?: number
  revision?: number
}

export interface BatchChange {
  op: string
  index: number
  summary: string
}

export interface BatchCounts {
  [op: string]: number
}

export interface ApplyBatchOk {
  ok: true
  document: BattlefieldDocument
  changes: BatchChange[]
  counts: BatchCounts
  warnings?: string[]
}

export interface ApplyBatchCommandError {
  ok: false
  index: number
  path: string
  message: string
}

export interface ApplyBatchStaleError {
  ok: false
  stale: true
  baseRevision: number
  revision: number
  message: string
}

export interface ValidateBatchDeepError {
  ok: false
  validation: { path: string; message: string }
  changes: BatchChange[]
  counts: BatchCounts
}

export type ApplyBatchResult = ApplyBatchOk | ApplyBatchCommandError | ApplyBatchStaleError
export type ValidateBatchResult = ApplyBatchOk | ApplyBatchCommandError | ApplyBatchStaleError | ValidateBatchDeepError

export interface DocumentDiffTerrain { x: number; y: number; from: string | null; to: string | null }
export interface DocumentDiffUnit { side: string; index: number; kind: "added" | "removed" | "changed"; unit?: string; from?: string; to?: string }
export interface DocumentDiffEntry { key?: string; index?: number; kind: string; detail?: string; from?: string; to?: string }
export interface DocumentDiffOverride { cell: string; from: string | null; to: string | null }
export interface DocumentDiffHeight { kind?: string; cell?: string; from?: number | null; to?: number }

export interface DocumentDiff {
  terrain: DocumentDiffTerrain[]
  units: DocumentDiffUnit[]
  buildings: DocumentDiffEntry[]
  props: DocumentDiffEntry[]
  tileOverrides: DocumentDiffOverride[]
  heights: DocumentDiffHeight[]
  truncated: boolean
}

export interface TemplateInfo {
  id: string
  label: string
}

export interface BuildBatchContext {
  document: BattlefieldDocument
  revision?: number
  selection?: BatchSelection
  assetIds?: string[]
  template?: string
  params?: { [key: string]: unknown }
}

export interface BuildBatchOk {
  ok: true
  commands: BatchCommand[]
  baseRevision?: number
}

export interface BuildBatchError {
  ok: false
  error: string
}

export type BuildBatchResult = BuildBatchOk | BuildBatchError

export interface AiBatchSource {
  listTemplates?(): TemplateInfo[]
  buildBatch(context: BuildBatchContext): BuildBatchResult
}

export function applyAiBatch(
  document: BattlefieldDocument,
  commands: BatchCommand[],
  options?: BatchOptions,
): ApplyBatchResult
export function validateAiBatch(
  document: BattlefieldDocument,
  commands: BatchCommand[],
  options?: BatchOptions,
): ValidateBatchResult
export function describeDocumentChanges(
  before: BattlefieldDocument,
  after: BattlefieldDocument,
): DocumentDiff
export function createLocalTemplateSource(): AiBatchSource
export const BATCH_OPS: readonly string[]
