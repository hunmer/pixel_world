import type { BuildingFootprint } from "./battlefield.mjs"
export type Cell = [number, number]
export const MARGIN: number
export function footprintError(base: BuildingFootprint): string | null
export function localCells(id: string, base: BuildingFootprint): Cell[]
export function rotateCell(cell: Cell, size: BuildingFootprint, rotation: number): Cell
export function scaledCells(id: string, base: BuildingFootprint, size: BuildingFootprint, rotation: number): Cell[]
