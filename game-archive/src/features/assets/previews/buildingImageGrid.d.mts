export function gridDivisors(pixels: number): number[]
export function originalGridOrder(rows: number, cols: number): number[]
export function swapGridTiles(order: number[], first: number, second: number): number[]
export function drawReorderedGrid(
  context: CanvasRenderingContext2D, image: CanvasImageSource,
  width: number, height: number, rows: number, cols: number, order: number[],
): void
