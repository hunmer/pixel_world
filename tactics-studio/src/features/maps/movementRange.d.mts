type Cell = { x: number; y: number; side: string }
export function movementRange(grid: string[][], origin: Cell, units: Cell[], blocked: ReadonlySet<string>, moveType: string, budget: number): { costs: Map<string, number>; pathTo(x: number, y: number): string[] }
