// presetStore.d.mts — 区域预设持久化类型声明（对照 presetStore.mjs）。
import type { RegionSnapshot } from "./regionOps.mjs"

export interface RegionPreset {
  id: string
  name: string
  createdAt: string
  snapshot: RegionSnapshot
}

export interface PresetStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function presetStorageKey(mapId: string): string
export function validatePreset(value: unknown): { ok: true; preset: RegionPreset } | { ok: false; error: string }
export function serializePresetList(list: ReadonlyArray<RegionPreset>): string
export function deserializePresetList(raw: unknown): { ok: true; list: RegionPreset[] } | { ok: false; error: string }
export function upsertPreset(list: ReadonlyArray<RegionPreset>, preset: RegionPreset): RegionPreset[]
export function removePreset(list: ReadonlyArray<RegionPreset>, id: string): RegionPreset[]
export function loadPresets(storageLike: PresetStorageLike | null, mapId: string): RegionPreset[]
export function savePresets(storageLike: PresetStorageLike | null, mapId: string, list: ReadonlyArray<RegionPreset>): boolean
