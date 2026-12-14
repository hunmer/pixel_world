export const areaNames: Record<string, string>
export function validateArea(skill: { areaShape?: string; areaRadius?: number; targetType?: string }): string | null
export function coversCell(shape: string, radius: number, x: number, y: number): boolean
