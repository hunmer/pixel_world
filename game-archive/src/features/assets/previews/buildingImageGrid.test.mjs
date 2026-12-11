import assert from "node:assert/strict"
import { test } from "node:test"
import { drawReorderedGrid, gridDivisors, originalGridOrder, swapGridTiles } from "./buildingImageGrid.mjs"

test("行列选项只允许整像素切分，并保留四向默认网格", () => {
  assert.deepEqual(gridDivisors(13), [1, 13])
  assert.ok(gridDivisors(52).includes(4))
  assert.deepEqual(originalGridOrder(1, 4), [0, 1, 2, 3])
})

test("跨行交换以原始顺序取图，坐标无缩放、不修改原排列", () => {
  const original = originalGridOrder(2, 4)
  const order = swapGridTiles(original, 0, 7)
  assert.deepEqual(original, [0, 1, 2, 3, 4, 5, 6, 7])
  assert.deepEqual(order, [7, 1, 2, 3, 4, 5, 6, 0])
  assert.deepEqual(swapGridTiles(order, 0, 7), original)

  const image = {}
  const calls = []
  const context = { imageSmoothingEnabled: true, drawImage: (...args) => calls.push(args) }
  drawReorderedGrid(context, image, 32, 8, 2, 4, order)
  assert.equal(context.imageSmoothingEnabled, false)
  assert.equal(calls.length, 8)
  assert.deepEqual(calls[0], [image, 24, 4, 8, 4, 0, 0, 8, 4])
  assert.deepEqual(calls[1], [image, 8, 0, 8, 4, 8, 0, 8, 4])
  assert.deepEqual(calls[7], [image, 0, 0, 8, 4, 24, 4, 8, 4])
})

test("不整除或缺失图片块时不绘制", () => {
  const context = { drawImage: () => assert.fail("不应绘制") }
  assert.throws(() => drawReorderedGrid(context, {}, 16, 4, 1, 3, [0, 1, 2]), /整除/)
  assert.throws(() => drawReorderedGrid(context, {}, 16, 4, 1, 4, [0, 0, 2, 3]), /顺序无效/)
})
