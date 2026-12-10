import assert from "node:assert/strict"
import test from "node:test"
import { sampleTerrainFaces } from "./terrainOverrides.ts"

function createImageData(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) }
}

const context = { createImageData }

function pixel(image, x, y) {
  const offset = (y * image.width + x) * 4
  return Array.from(image.data.subarray(offset, offset + 4))
}

test("等距方块分别采样顶面、右侧和左侧，且外缘透明像素不会在柱体上开洞", () => {
  const image = createImageData(64, 64)
  const top = [200, 40, 10, 255]
  const right = [30, 190, 20, 255]
  const left = [20, 20, 190, 255]
  for (let x = 6; x <= 58; x += 1) {
    const distance = Math.abs(x - 32)
    const start = 6 + Math.floor(distance / 2)
    const seam = 32 - Math.floor(distance / 2)
    for (let y = start; y <= seam + 18; y += 1) {
      image.data.set(y <= seam ? top : x < 32 ? left : right, (y * image.width + x) * 4)
    }
  }
  const faces = sampleTerrainFaces(image, 32, context)
  assert.equal(faces.width, 96)
  assert.deepEqual(pixel(faces, 16, 16), top)
  assert.deepEqual(pixel(faces, 48, 16), right)
  assert.deepEqual(pixel(faces, 80, 16), left)
  for (let i = 3; i < faces.data.length; i += 4) assert.equal(faces.data[i], 255)
})

test("矩形贴图可以铺到三面，空白素材回退到内置地形", () => {
  const image = createImageData(4, 4)
  assert.equal(sampleTerrainFaces(image, 32, context), null)
  image.data.fill(255)
  assert.ok(sampleTerrainFaces(image, 32, context).data.every((component) => component === 255))
})
