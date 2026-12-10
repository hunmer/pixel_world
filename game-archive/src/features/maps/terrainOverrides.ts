// Convert a baked isometric cube into the upright faces used by the terrain mesh.
import { studioFetch } from "../../studioFetch.mjs"
import type { SceneAssetSource } from "./sceneBillboard.mjs"

type Point = readonly [x: number, y: number]
type Face = readonly [Point, Point, Point, Point]

export function sampleTerrainFaces(source: ImageData, size: number, context: Pick<CanvasRenderingContext2D, "createImageData">): ImageData | null {
  const { width, height, data } = source
  const alphaAt = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height
    ? data[(y * width + x) * 4 + 3]
    : 0
  let left = width
  let right = -1
  let top = height
  let bottom = -1
  let opaque = 0
  let fallbackOffset = 0
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (alphaAt(x, y) < 128) continue
      if (opaque === 0) fallbackOffset = (y * width + x) * 4
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      opaque += 1
    }
  }
  if (opaque === 0) return null

  const flat: Face = [[left, top], [right, top], [right, bottom], [left, bottom]]
  let faces = [flat, flat, flat]
  const span = right - left
  if (span >= 8 && opaque < 0.85 * (span + 1) * (bottom - top + 1)) {
    // Inset the outer corners to avoid antialiasing and stray edge pixels.
    const inset = Math.max(1, Math.round(span * 0.04))
    const lx = left + inset
    const rx = right - inset
    let ly = top
    let ry = top
    while (ly < bottom && alphaAt(lx, ly) < 128) ly += 1
    while (ry < bottom && alphaAt(rx, ry) < 128) ry += 1
    const cx = (left + right) / 2
    const backY = top + 1
    const frontY = ly + ry - backY
    if (ly > backY && ry > backY && frontY < bottom - 1) {
      const back: Point = [cx, backY]
      const l: Point = [lx, ly]
      const r: Point = [rx, ry]
      const front: Point = [cx, frontY]
      const sideDepth = bottom - frontY
      const down = ([x, y]: Point): Point => [x, y + sideDepth]
      faces = [[back, r, front, l], [front, r, down(r), down(front)], [l, front, down(front), down(l)]]
    }
  }

  const result = context.createImageData(size * faces.length, size)
  faces.forEach(([a, b, c, d], face) => {
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        let u = (x + 0.5) / size
        let v = (y + 0.5) / size
        let sx = 0
        let sy = 0
        // Pull transparent silhouette pixels toward the face center so the mesh has no holes.
        for (let attempt = 0; attempt < 8; attempt += 1) {
          sx = Math.round((a[0] * (1 - u) + b[0] * u) * (1 - v) + (d[0] * (1 - u) + c[0] * u) * v)
          sy = Math.round((a[1] * (1 - u) + b[1] * u) * (1 - v) + (d[1] * (1 - u) + c[1] * u) * v)
          if (alphaAt(sx, sy) >= 128) break
          u = (u + 0.5) / 2
          v = (v + 0.5) / 2
        }
        const start = alphaAt(sx, sy) >= 128 ? (sy * width + sx) * 4 : fallbackOffset
        const dest = (y * result.width + face * size + x) * 4
        result.data.set(data.subarray(start, start + 3), dest)
        result.data[dest + 3] = 255
      }
    }
  })
  return result
}

export async function loadTerrainFaces(source: SceneAssetSource, size: number): Promise<ImageData | null> {
  const response = await studioFetch(source.url, { redirect: "error" })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const image = await createImageBitmap(await response.blob())
  try {
    const crop = source.render?.crop ?? { x: 0, y: 0, w: image.width, h: image.height }
    const scale = Math.min(1, 256 / Math.max(crop.w, crop.h))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(crop.w * scale))
    canvas.height = Math.max(1, Math.round(crop.h * scale))
    const context = canvas.getContext("2d")
    if (!context) return null
    context.imageSmoothingEnabled = false
    context.drawImage(image, crop.x, crop.y, crop.w, crop.h, 0, 0, canvas.width, canvas.height)
    return sampleTerrainFaces(context.getImageData(0, 0, canvas.width, canvas.height), size, context)
  } finally {
    image.close()
  }
}
