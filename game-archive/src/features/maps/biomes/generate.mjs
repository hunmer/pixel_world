import { BattlefieldError, BLOCK_LAYOUT_MAX_Z } from "../../../../shared/battlefield.mjs"

export const MAP_GENERATION_MAX_CELLS = 256 * 256

// 材质由地形字符决定，地貌高差由独立的 block_layout 保存。
export const BIOMES = Object.freeze({
  temperate: {
    label: "温带",
    sampleCell(u, v) {
      const elevation = relief(u, v)
      const waterline = 0.24
      if (elevation < waterline) return { glyph: "w", z: 1 }
      const moisture = sample(u * 0.85 + 9, v * 0.85 + 4, 533)
      return { glyph: moisture < 0.42 ? "g" : ".", z: 2 + Math.floor((elevation - waterline) * 7) }
    },
  },
  desert: {
    label: "沙漠",
    sampleCell(u, v) {
      // 风向一致的沙脊随低频地形弯曲，脊间落到较平缓的沙地。
      const bend = sample(u * 0.58 + 8, v * 0.58 + 2, 47)
      const phase = (u * 0.61 - v * 0.33 + bend * 0.85) * 2 * Math.PI
      const dune = ((1 + Math.cos(phase)) * 0.5) ** 1.8
      const base = relief(u, v)
      return { glyph: "s", z: 1 + Math.round(1.5 * base + (2.2 + base * 2.8) * dune) }
    },
  },
  snow: {
    label: "雪地",
    sampleCell(u, v) {
      const crest = relief(u + 3, v + 2)
      return { glyph: "S", z: 2 + Math.round(7 * crest ** 1.4) }
    },
  },
})

function latticeValue(x, y, field) {
  let value = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ field
  value = Math.imul(value ^ (value >>> 13), 1274126177)
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296
}

function smoothStep(t) {
  return t * t * (3 - 2 * t)
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function sample(x, y, field) {
  const left = Math.floor(x)
  const top = Math.floor(y)
  const tx = smoothStep(x - left)
  const ty = smoothStep(y - top)
  return lerp(
    lerp(latticeValue(left, top, field), latticeValue(left + 1, top, field), tx),
    lerp(latticeValue(left, top + 1, field), latticeValue(left + 1, top + 1, field), tx),
    ty,
  )
}

function relief(u, v) {
  return sample(u + 4, v + 7, 913) * 0.85 + sample(u * 2.1 + 6, v * 2.1 + 3, 47) * 0.15
}

// 两遍沿网格压低陡峰，让每条四邻边最多相差一层，同时保留低地和水位。
function limitSlopes(levels, width, height) {
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x
      if (x > 0) levels[index] = Math.min(levels[index], levels[index - 1] + 1)
      if (y > 0) levels[index] = Math.min(levels[index], levels[index - width] + 1)
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    for (let x = width - 1; x >= 0; x -= 1) {
      const index = y * width + x
      if (x + 1 < width) levels[index] = Math.min(levels[index], levels[index + 1] + 1)
      if (y + 1 < height) levels[index] = Math.min(levels[index], levels[index + width] + 1)
    }
  }
}

export function generateBattlefieldDocument({ biome, width, height }) {
  if (!Object.hasOwn(BIOMES, biome)) throw new BattlefieldError("未知地形群系", "biome")
  if (!Number.isSafeInteger(width) || width < 1) throw new BattlefieldError("宽度需为正整数", "width")
  if (!Number.isSafeInteger(height) || height < 1) throw new BattlefieldError("高度需为正整数", "height")
  if (width * height > MAP_GENERATION_MAX_CELLS) {
    throw new BattlefieldError(`生成面积最多为 ${MAP_GENERATION_MAX_CELLS} 格`, "size")
  }

  const { sampleCell } = BIOMES[biome]
  // 两轴用相同的采样间距。小图保留完整地貌，大图可容纳更多地貌。
  const scale = 2.6 / Math.max(9, Math.min(width, height, 48))
  const rows = []
  const levels = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    let row = ""
    const v = (y + 0.5) * scale
    for (let x = 0; x < width; x += 1) {
      const u = (x + 0.5) * scale
      const { glyph, z } = sampleCell(u, v)
      row += glyph
      levels[y * width + x] = z
    }
    rows.push(row)
  }
  limitSlopes(levels, width, height)
  const counts = new Uint32Array(BLOCK_LAYOUT_MAX_Z + 1)
  for (const z of levels) counts[z] += 1
  const defaultZ = counts.indexOf(Math.max(...counts))
  const cells = []
  for (let index = 0; index < levels.length; index += 1) {
    const z = levels[index]
    if (z !== defaultZ) cells.push({ x: index % width, y: Math.floor(index / width), z })
  }
  return { width, height, rows, block_layout: { version: 1, default_z: defaultZ, cells } }
}
