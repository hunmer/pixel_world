// isoProjection.mjs — 等距投影/拾取纯函数（网页侧对照 Godot 契约）。
// 契约来源：
//   scripts/iso/iso_coords.gd           to_screen/to_cell、TILE_W/H、LEVEL_H
//   scripts/iso/isometric_column_batch.gd BASIS_X=(16,8) BASIS_Y=(-16,8) TOP_CENTER_OFFSET=(0,-2)
//   scripts/battle/battlefield_renderer.gd stand_level/visual_top_level/top_center_for/sort_for
//   scripts/battle/pick_world.gd(2D 分支)  显式=对角线逆序 point-in-polygon；隐式=lvl 递降 + fallback
//   scripts/core/block_layout.gd          z_at（default_z 兜底）、MIN_Z/MAX_Z
import { terrainStandLevel } from "../../../shared/battlefield.mjs"

export const ISO = Object.freeze({
  TILE_W: 32,
  TILE_H: 16,
  LEVEL_H: 10,
  BASIS_X: Object.freeze([16, 8]),
  BASIS_Y: Object.freeze([-16, 8]),
  TOP_CENTER_OFFSET: Object.freeze([0, -2]),
  PICK_MAX_LEVEL: 16,
})

// The 3D editor uses unit-width grid cells. Their projected diamond width is √2.
export const CAMERA_PITCH_3D = Math.PI / 6
export const LEVEL_HEIGHT_3D = Math.SQRT2 * ISO.LEVEL_H / (ISO.TILE_W * Math.cos(CAMERA_PITCH_3D))

/** 格中心投影（对照 iso_coords.gd to_screen）：((x-y)*16, (x+y)*8 - level*10)。 */
export function toScreen(x, y, level) {
  return { x: (x - y) * (ISO.TILE_W / 2), y: (x + y) * (ISO.TILE_H / 2) - level * ISO.LEVEL_H }
}

/** 屏幕坐标 → 格（对照 to_cell）：(round(sx/32+sy/16), round(sy/16-sx/32))。 */
export function toCell(sx, sy) {
  return {
    x: Math.round(sx / ISO.TILE_W + sy / ISO.TILE_H),
    y: Math.round(sy / ISO.TILE_H - sx / ISO.TILE_W),
  }
}

/**
 * 站立层（单位高度；对照 battlefield_renderer.gd stand_level）：
 * 显式 block_layout 用 z_at（稀疏 cells 线性扫描 + default_z 兜底）；
 * 隐式用地形默认表；越界 0。
 */
export function standLevelAt(grid, blockLayout, x, y) {
  if (y < 0 || y >= grid.length || x < 0 || x >= grid[y].length) return 0
  if (blockLayout !== undefined && blockLayout !== null) {
    const cells = Array.isArray(blockLayout.cells) ? blockLayout.cells : []
    for (const entry of cells) {
      if (entry && entry.x === x && entry.y === y) return entry.z
    }
    const defaultZ = blockLayout.default_z
    return typeof defaultZ === "number" ? defaultZ : 0
  }
  return terrainStandLevel(grid[y][x])
}

/**
 * 视觉顶面层（对照 visual_top_level）：显式布局 = 站立层；隐式 = 站立层 -
 * (water ? 0 : 1)（水面层与 plain 顶面平齐：water 1/1，plain 2/1）。
 */
export function visualTopLevelAt(grid, blockLayout, x, y) {
  const stand = standLevelAt(grid, blockLayout, x, y)
  if (blockLayout !== undefined && blockLayout !== null) return stand
  const inBounds = y >= 0 && y < grid.length && x >= 0 && x < grid[y].length
  const terrainId = inBounds ? grid[y][x] : null
  return terrainId === "water" ? stand : stand - 1
}

/** 格顶面中心（拾取/高亮锚点语义）：toScreen(x, y, visualTop) + TOP_CENTER_OFFSET。 */
export function topCenter(x, y, grid, blockLayout) {
  const s = toScreen(x, y, visualTopLevelAt(grid, blockLayout, x, y))
  return { x: s.x + ISO.TOP_CENTER_OFFSET[0], y: s.y + ISO.TOP_CENTER_OFFSET[1] }
}

/** 顶面菱形四角（上/右/下/左）：center ± BASIS_X/2 ± BASIS_Y/2 的四种组合。 */
export function topPolygonCorners(center) {
  return [
    [center.x, center.y - ISO.TILE_H / 2],
    [center.x + ISO.TILE_W / 2, center.y],
    [center.x, center.y + ISO.TILE_H / 2],
    [center.x - ISO.TILE_W / 2, center.y],
  ]
}

/** 点是否在顶面菱形内（|dx|/16 + |dy|/8 <= 1，闭边界）。 */
export function pointInDiamond(dx, dy) {
  return Math.abs(dx) / (ISO.TILE_W / 2) + Math.abs(dy) / (ISO.TILE_H / 2) <= 1
}

/** Y-sort 深度（对照 renderer sort_for=(x+y)*SORT_DIAGONAL_STRIDE+x；视图坐标上计算）。 */
export function sortKey(viewX, viewY) {
  return (viewX + viewY) * 128 + viewX
}

/** 四视角旋转：文档格 → 视图格（quadrant 0..3，对照 isometric_view.gd 四正交角）。 */
export function docToView(x, y, quadrant, width, height) {
  switch (quadrant) {
    case 1:
      return { x: height - 1 - y, y: x }
    case 2:
      return { x: width - 1 - x, y: height - 1 - y }
    case 3:
      return { x: y, y: width - 1 - x }
    default:
      return { x, y }
  }
}

/** 逆映射：视图格 → 文档格。 */
export function viewToDoc(vx, vy, quadrant, width, height) {
  switch (quadrant) {
    case 1:
      return { x: vy, y: height - 1 - vx }
    case 2:
      return { x: width - 1 - vx, y: height - 1 - vy }
    case 3:
      return { x: width - 1 - vy, y: vx }
    default:
      return { x: vx, y: vy }
  }
}

/** 视图尺寸（q1/q3 旋转 90° 后宽高互换）。 */
export function viewDimensions(width, height, quadrant) {
  return quadrant === 1 || quadrant === 3 ? [height, width] : [width, height]
}

/**
 * 屏幕点 → 文档格（对照 pick_world.gd 2D 分支；px/py 为未缩放投影坐标）。
 * 显式 block_layout：对角线 d=vw+vh-2 递减、对角线内 vx 递减，逐格
 * point-in-polygon(顶面)，先命中先返回（遮挡优先；无 fallback）。
 * 隐式：lvl 从 PICK_MAX_LEVEL 递降，candidate = toCell(px, py+2+lvl*10)，
 * 界内且 visualTop==lvl 命中；fallback = toCell(px, py) 界内即返回。
 * 越界/悬空未命中返回 null。
 */
export function pickCell(px, py, grid, blockLayout, quadrant = 0) {
  const height = grid.length
  const width = height > 0 ? grid[0].length : 0
  const [vw, vh] = viewDimensions(width, height, quadrant)
  const hasLayout = blockLayout !== undefined && blockLayout !== null
  if (hasLayout) {
    for (let d = vw + vh - 2; d >= 0; d -= 1) {
      const vxMax = Math.min(d, vw - 1)
      const vxMin = Math.max(0, d - vh + 1)
      for (let vx = vxMax; vx >= vxMin; vx -= 1) {
        const vy = d - vx
        const doc = viewToDoc(vx, vy, quadrant, width, height)
        // 显式布局 visual = stand；中心取该文档格的站立层
        const z = standLevelAt(grid, blockLayout, doc.x, doc.y)
        const s = toScreen(vx, vy, z)
        if (pointInDiamond(px - (s.x + ISO.TOP_CENTER_OFFSET[0]), py - (s.y + ISO.TOP_CENTER_OFFSET[1]))) {
          return doc
        }
      }
    }
    return null
  }
  for (let lvl = ISO.PICK_MAX_LEVEL; lvl >= 0; lvl -= 1) {
    const candidate = toCell(px, py - ISO.TOP_CENTER_OFFSET[1] + lvl * ISO.LEVEL_H)
    if (candidate.x >= 0 && candidate.y >= 0 && candidate.x < vw && candidate.y < vh) {
      const doc = viewToDoc(candidate.x, candidate.y, quadrant, width, height)
      if (visualTopLevelAt(grid, blockLayout, doc.x, doc.y) === lvl) return doc
    }
  }
  const fallback = toCell(px, py)
  if (fallback.x >= 0 && fallback.y >= 0 && fallback.x < vw && fallback.y < vh) {
    return viewToDoc(fallback.x, fallback.y, quadrant, width, height)
  }
  return null
}
