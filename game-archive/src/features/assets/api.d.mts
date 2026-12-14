/**
 * api.mjs 的类型声明（模式同 features/releases：tsc 经本声明认类型，
 * Node --test 直接执行 .mjs，模块内经 api.ts 类型化门面消费）。
 */
import type { AssetDescriptor, AssetKind, AssetLibrary } from "./descriptor.mjs"

export declare class AssetApiError extends Error {
  readonly status: number
  readonly path?: string
  constructor(message: string, status: number, path?: string)
}

export function requestJson<T>(path: string, init?: RequestInit): Promise<T>
export function assetsPath(projectId: string, assetId?: string): string
export function listAssets(projectId: string, kind?: AssetKind): Promise<AssetLibrary>
export interface AssetListPage {
  assets: AssetDescriptor[]
  total: number
  offset: number
  limit: number | null
  hasMore: boolean
}
export function listAssetsPage(
  projectId: string,
  options?: { kind?: AssetKind; limit?: number; offset?: number },
): Promise<AssetListPage>
export function getAsset(projectId: string, assetId: string): Promise<AssetDescriptor>
export function putAsset(
  projectId: string,
  assetId: string,
  descriptor: AssetDescriptor,
  options?: { createOnly?: boolean },
): Promise<{ asset: AssetDescriptor; library: AssetLibrary }>
export function deleteAsset(
  projectId: string,
  assetId: string,
): Promise<{ deleted: boolean; library: AssetLibrary }>
/** 在 Godot 中测试场景或特效（临时快照，不落盘）：POST {document}；204 无响应体。 */
export const previewEffectInGodot: typeof previewAssetInGodot
export function previewAssetInGodot(
  projectId: string,
  assetId: string,
  document: AssetDescriptor,
): Promise<void>
export function uploadAssetBlob(
  projectId: string,
  assetId: string,
  bytes: ArrayBuffer,
  options: { contentType: string; sha256?: string; previousSha256?: string },
): Promise<{ asset: AssetDescriptor; format: string }>
export function assetBlobUrl(projectId: string, assetId: string, sha256?: string): string
export function normalMapBlobUrl(projectId: string, assetId: string, sha256?: string): string
export function uploadNormalMapBlob(
  projectId: string,
  assetId: string,
  bytes: ArrayBuffer,
  options: { contentType: "image/png"; sha256?: string; previousSha256?: string },
): Promise<{ asset: AssetDescriptor; format: string }>
export function assetThumbnailUrl(projectId: string, assetId: string, sha256?: string): string

// ---- 角色档案子资源（profile）：slot = "avatar" | "expression/<key>" | "voice/<key>" ----

export function uploadProfileBlob(
  projectId: string,
  assetId: string,
  slot: string,
  bytes: ArrayBuffer,
  options: { contentType: string; sha256?: string },
): Promise<{ asset: AssetDescriptor; format: string }>
export function profileBlobUrl(projectId: string, assetId: string, slot: string, sha256?: string): string

export interface ReferenceIssue {
  path: string
  message: string
}

export function validateReferences(
  projectId: string,
  document: Record<string, unknown>,
): Promise<{ ok: boolean; errors: ReferenceIssue[]; checked: number }>
