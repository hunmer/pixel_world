// shapePresets.mjs — 参数化方块（高度场）与水域预设。
// 纯函数内核：generateShapeZ 生成 z 矩阵（面板预览用），applyShapePreset 以
// 矩形锚点把高度场写入 block_layout。不可变累积、整笔原子（任一步抛错时输入
// document 保持原引用，调用方 useMapEditor.applyEdit 捕获后不落盘）。
// 方块按顶面高度指定，或从候选列表逐格抽取，沿用方块替换的地形与贴图覆盖语义。
// 锚点=矩形左上角；参数宽高独立于矩形大小（矩形只负责定位），越出地图边界
// 的格自动裁剪。预设本身不落盘、不写入地图文档——参数即所得。

import {
  BattlefieldError,
  BLOCK_LAYOUT_MAX_Z,
  BLOCK_LAYOUT_MIN_Z,
  ensureBlockLayout,
  setBlockHeight,
  terrainGrid,
} from "../../../shared/battlefield.mjs"
import { writeCells } from "./paintOps.mjs"
import { standLevelAt } from "./isoProjection.mjs"

/** 形状预设的宽高参数上限。 */
export const SHAPE_PRESET_MAX_SIZE = 40

const WATER_BLOCK = { kind: "terrain", id: "water" }

/**
 * 预设目录。params 为各参数默认值：
 * · width/height：占地宽高（格）
 * · maxZ：最大抬升（0..16），水域预设中表示水面下沉层数
 * · steepness：陡峭程度（0.4..6），水域预设中越大则水面越窄
 */
export const SHAPE_PRESETS = [
  {
    id: "peak",
    label: "山峰",
    description: "锥形尖峰：从中心向四周衰减，陡峭度越大边坡越陡、只在中心隆起。",
    params: { width: 9, height: 9, maxZ: 6, steepness: 1.6 },
  },
  {
    id: "dome",
    label: "圆丘",
    description: "半球缓坡：边缘平缓收拢，适合小土包、丘陵。",
    params: { width: 7, height: 7, maxZ: 3, steepness: 1 },
  },
  {
    id: "mesa",
    label: "高原",
    description: "平顶台地：顶面平坦，陡峭度越大边缘坡越窄（越像孤峰台地）。",
    params: { width: 11, height: 9, maxZ: 4, steepness: 2 },
  },
  {
    id: "ridge",
    label: "山脊",
    description: "沿长轴延伸的棱线，横截面向两侧衰减，适合分水岭、山脊防线。",
    params: { width: 13, height: 5, maxZ: 5, steepness: 1.4 },
  },
  {
    id: "crater",
    label: "火山口",
    description: "环形山：外坡隆起、内壁陡落、盆底缓升；陡峭度控制环宽。",
    params: { width: 11, height: 11, maxZ: 5, steepness: 1.8 },
  },
  {
    id: "stair",
    label: "台阶",
    description: "量化锥形：逐级下降的同心台阶，适合梯田、观礼台；陡峭度越大级数越少。",
    params: { width: 9, height: 9, maxZ: 6, steepness: 2 },
  },
  {
    id: "river",
    label: "河流",
    description: "沿长边贯穿预设范围的蜿蜒水道，可通过交换宽高改变流向。",
    water: true,
    params: { width: 17, height: 7, maxZ: 1, steepness: 2 },
  },
  {
    id: "pond",
    label: "水池",
    description: "在预设中央生成椭圆水面，四周保留原有地形。",
    water: true,
    params: { width: 11, height: 9, maxZ: 1, steepness: 2 },
  },
]

function clampNumber(value, lo, hi, fallback) {
  const num = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.min(hi, Math.max(lo, num))
}

function clampInt(value, lo, hi, fallback) {
  return Math.round(clampNumber(value, lo, hi, fallback))
}

/** 单格 z 值：r 为归一化径向距离（0=中心，1=矩形边界），矩形场用椭圆归一适配宽高。 */
function shapeZAt(id, r, alongAxis, { maxZ, steepness }) {
  let z = 0
  if (id === "peak") {
    z = r >= 1 ? 0 : maxZ * (1 - r) ** steepness
  } else if (id === "dome") {
    const inner = 1 - r * r
    z = inner <= 0 ? 0 : maxZ * Math.sqrt(inner)
  } else if (id === "mesa") {
    const edge = Math.min(1, Math.max(0.06, 1 / steepness))
    if (r >= 1) z = 0
    else if (r <= 1 - edge) z = maxZ
    else z = (maxZ * (1 - r)) / edge
  } else if (id === "ridge") {
    z = alongAxis >= 1 ? 0 : maxZ * (1 - alongAxis) ** steepness
  } else if (id === "crater") {
    const ring = Math.min(0.9, Math.max(0.15, 1.2 / steepness))
    const inner = 1 - ring
    if (r >= 1) z = 0
    else if (r >= inner) z = (maxZ * (1 - r)) / (1 - inner)
    else z = maxZ * (0.55 + (0.25 * r) / inner)
  } else if (id === "stair") {
    const t = maxZ * (1 - Math.min(r, 1))
    const step = Math.max(1, Math.round(maxZ / (1 + steepness)))
    z = Math.min(maxZ, Math.floor((t + 1e-9) / step) * step)
  }
  return Math.min(BLOCK_LAYOUT_MAX_Z, Math.max(BLOCK_LAYOUT_MIN_Z, Math.round(z)))
}

/**
 * 生成相对高度矩阵（field[y][x]）。水域内返回负的下沉层数，水域外返回 null。
 * params 缺省时回落到该预设的默认值；越界参数被截断到合法范围。
 */
export function generateShapeZ(presetId, params = {}) {
  const preset = SHAPE_PRESETS.find((item) => item.id === presetId)
  if (!preset) throw new BattlefieldError(`未知方块预设：${presetId}`)
  const width = clampInt(params.width, 1, SHAPE_PRESET_MAX_SIZE, preset.params.width)
  const height = clampInt(params.height, 1, SHAPE_PRESET_MAX_SIZE, preset.params.height)
  const maxZ = clampInt(params.maxZ, BLOCK_LAYOUT_MIN_Z, BLOCK_LAYOUT_MAX_Z, preset.params.maxZ)
  const steepness = clampNumber(params.steepness, 0.4, 6, preset.params.steepness)

  const cx = (width - 1) / 2
  const cy = (height - 1) / 2
  // 半轴至少 0.5，宽/高为 1 时中心即全场。
  const rx = Math.max(cx, 0.5)
  const ry = Math.max(cy, 0.5)
  const horizontal = width >= height
  const shortRadius = horizontal ? cy : cx
  const waterWidth = 0.85 - (steepness - 0.4) / 10

  const field = []
  for (let y = 0; y < height; y += 1) {
    const row = []
    for (let x = 0; x < width; x += 1) {
      const dx = x - cx
      const dy = y - cy
      if (presetId === "river") {
        const along = horizontal ? dx / rx : dy / ry
        const across = horizontal ? dy : dx
        const bend = shortRadius > 1 ? 0.45 * shortRadius * Math.sin(Math.PI * along) : 0
        const halfWidth = shortRadius > 1 ? Math.max(1, shortRadius * waterWidth * 0.65) : 0.5
        row.push(Math.abs(across - bend) <= halfWidth ? -maxZ : null)
        continue
      }
      if (presetId === "pond") {
        const pondRadius = Math.hypot(dx / Math.max(0.8, rx * waterWidth), dy / Math.max(0.8, ry * waterWidth))
        row.push(pondRadius <= 1 ? -maxZ : null)
        continue
      }
      const r = Math.sqrt((dx / rx) ** 2 + (dy / ry) ** 2)
      // 山脊沿短轴衰减（rx>=ry 时长轴为 x，衰减量看 |dy|/ry；否则反之）。
      const alongAxis = rx >= ry ? Math.abs(dy) / ry : Math.abs(dx) / rx
      row.push(shapeZAt(presetId, r, alongAxis, { maxZ, steepness }))
    }
    field.push(row)
  }
  return field
}

/** 将相对高度投影到地图格，供画布预览和实际写入共用。 */
export function projectShapePreset(field, anchor, grid, blockLayout) {
  const baseZ = standLevelAt(grid, blockLayout, anchor.x, anchor.y)
  const cells = []
  let clipped = 0
  for (let y = 0; y < field.length; y += 1) {
    for (let x = 0; x < field[y].length; x += 1) {
      const offset = field[y][x]
      if (offset === null) continue
      const tx = anchor.x + x
      const ty = anchor.y + y
      if (tx < 0 || tx >= (grid[ty]?.length ?? 0)) {
        clipped += 1
        continue
      }
      const z = Math.max(BLOCK_LAYOUT_MIN_Z, Math.min(BLOCK_LAYOUT_MAX_Z, baseZ + offset))
      cells.push({ x: tx, y: ty, z, offset })
    }
  }
  return { cells, clipped }
}

/**
 * 把预设高度场写入文档：以 rect 左上角为锚点，按参数宽高逐格 setBlockHeight
 * （隐式地图自动升级为显式 block_layout）。高度以锚点原有的站立层为基准，
 * 方块按预设相对高度配置或逐格随机选取。
 * 水域预设仅写入水面格。越出地图边界的目标格跳过（clipped 计数）。
 * 返回 { document, count, clipped }；count=实际写入格数。
 */
export function applyShapePreset(document, rect, presetId, params = {}, placement = {}) {
  if (
    rect === null ||
    rect === undefined ||
    !Number.isInteger(rect.x) ||
    !Number.isInteger(rect.y)
  ) {
    throw new BattlefieldError("应用方块预设需要一个矩形锚点")
  }
  const preset = SHAPE_PRESETS.find((item) => item.id === presetId)
  if (!preset) throw new BattlefieldError(`未知方块预设：${presetId}`)

  const field = generateShapeZ(presetId, params)
  const { grid } = terrainGrid(document)
  const { cells, clipped } = projectShapePreset(field, rect, grid, document.block_layout)
  if (preset.water && cells.length === 0) return { document, count: 0, clipped }
  let next = ensureBlockLayout(document)
  const cellsByBlock = new Map()
  const candidates = Array.isArray(placement) ? placement : null
  for (const { x, y, z, offset } of cells) {
    next = setBlockHeight(next, x, y, z)
    const block = preset.water ? WATER_BLOCK : candidates
      ? candidates[Math.floor(Math.random() * candidates.length)]
      : placement[offset]
    if (block) {
      if (!cellsByBlock.has(block)) cellsByBlock.set(block, [])
      cellsByBlock.get(block).push({ x, y })
    }
  }
  for (const [{ kind, id }, cells] of cellsByBlock) {
    next = writeCells(next, cells, kind, id).document
  }
  return { document: next, count: cells.length, clipped }
}
