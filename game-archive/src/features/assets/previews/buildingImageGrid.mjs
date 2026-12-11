/** 只提供整像素切分选项，保证任意两格可无缩放地交换。 */
export function gridDivisors(pixels) {
  return Array.from({ length: 16 }, (_, index) => index + 1)
    .filter((count) => pixels >= count && pixels % count === 0)
}

export function originalGridOrder(rows, cols) {
  return Array.from({ length: rows * cols }, (_, index) => index)
}

export function swapGridTiles(order, first, second) {
  const next = [...order]
  next[first] = order[second]
  next[second] = order[first]
  return next
}

/** 按目标格顺序从原图复制像素；坐标是行优先、零基的。 */
export function drawReorderedGrid(context, image, width, height, rows, cols, order) {
  const cellWidth = width / cols
  const cellHeight = height / rows
  if (!Number.isInteger(rows) || !Number.isInteger(cols) ||
    !Number.isInteger(cellWidth) || cellWidth <= 0 || !Number.isInteger(cellHeight) || cellHeight <= 0) {
    throw new Error("行列数必须能整除原图尺寸。")
  }
  const count = rows * cols
  if (order.length !== count || new Set(order).size !== count ||
    order.some((index) => !Number.isInteger(index) || index < 0 || index >= count)) {
    throw new Error("网格顺序无效。")
  }
  const x = (index) => (index % cols) * cellWidth
  const y = (index) => Math.floor(index / cols) * cellHeight
  context.imageSmoothingEnabled = false
  order.forEach((source, target) => {
    context.drawImage(image, x(source), y(source), cellWidth, cellHeight,
      x(target), y(target), cellWidth, cellHeight)
  })
}
