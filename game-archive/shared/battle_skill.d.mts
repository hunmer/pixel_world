import type { AssetDescriptor, AssetLibrary } from "../src/features/assets/descriptor.mjs"
export const skillTypes: Record<string, string>
export const skillTargets: Record<string, string[]>
export const skillStats: Record<string, string>
export function battleDefaults(type: string): Partial<AssetDescriptor>
export type Rule = Pick<AssetDescriptor, "id" | "name" | "areaShape" | "areaRadius" | "effectId" | "effectParams" | "stat" | "buffValue" | "buffTurns" | "condition" | "onHit"> & { type: string; element: string; targetType: string; power: number; mpCost: number; cooldown: number }
export function archiveSkillTable(library: AssetLibrary): { defaultSkill: string; skills: Rule[] } | null
export const elementLabels: Record<string, string>
export const conditionLabels: Record<string, string>
export const periodicKinds: string[]
export function validateCondition(asset: object): string | null
export function validateOnHit(asset: object): string | null
export function isInPlaceArea(asset: object): boolean
export function skillRangeError(asset: object): string | null
export function validateBattleSkill(asset: object): { path: string; error: string } | null
