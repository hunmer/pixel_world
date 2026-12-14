import type { StageConfig } from "../../../shared/stages.mjs"

type Cell = [number, number]
const WIDTH = 1640
const HEIGHT = 800
export const STAGE_ASPECT = WIDTH / HEIGHT
const STEP = Math.SQRT1_2
const HALF = 0.35
const RAD = Math.PI / 180
const samples = [[HALF, .05, 0], [-HALF, .05, 0], [0, .05, HALF], [0, .05, -HALF], [0, 1.45, 0]]

// battle_backdrop.gd 的 PREVIEW_TEAMS 给三个森林预设各安排两人，其余为单挑。
// 缺少第二个槽时，按 immersive_stage_layout.gd 的候补顺序补齐取景点。
export function previewCount(stage: StageConfig) {
  return ["pine_clearing", "broadleaf_path", "ancient_grove"].includes(stage.preset) ? 2 : 1
}

function participants(stage: StageConfig, all: boolean) {
  const reserved = new Set([...stage.allyCells, ...stage.enemyCells].map(String))
  const count = previewCount(stage)
  function side(cells: Cell[], direction: number) {
    if (all || cells.length >= count) return all ? cells : cells.slice(0, count)
    const [x, y] = cells[0]
    for (let i = 1; ; i++) {
      const lateral = [0, -1, 1][i % 3]
      const next: Cell = [x + lateral, y - lateral + direction * 2 * Math.floor(i / 3)]
      if (!reserved.has(String(next))) {
        reserved.add(String(next))
        return [...cells, next]
      }
    }
  }
  return [...side(stage.allyCells, 1), ...side(stage.enemyCells, -1)]
}

// 对齐 immersive_stage.gd 的 _center_camera、_projected_overflow 和 IsoCamera.frame_perspective。
// 计算使用 Godot 默认窗口的逻辑像素，最后才换算成网页上的比例。
export function stageProjection(stage: StageConfig, all = false) {
  const cells = participants(stage, all)
  const xs = cells.map(([x]) => x * STEP)
  const zs = cells.map(([, y]) => y * STEP)
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2
  const cz = (Math.min(...zs) + Math.max(...zs)) / 2
  const radius = Math.hypot(Math.max(...xs) - cx + HALF, stage.focus, Math.max(...zs) - cz + HALF)
  const sy = Math.sin(stage.yaw * RAD), cy = Math.cos(stage.yaw * RAD)
  const se = Math.sin(stage.elevation * RAD), ce = Math.cos(stage.elevation * RAD)
  let zoom = 3.6, distance = 0, focal = 0

  function project([x, y]: Cell, dx = 0, height = 0, dz = 0): Cell {
    const u = x * STEP - cx + dx, v = y * STEP - cz + dz
    const forward = u * sy + v * cy
    const up = height - stage.focus
    const scale = focal / (distance - forward * ce - up * se)
    return [(u * cy - v * sy) * scale, (forward * se - up * ce) * scale]
  }

  for (let attempt = 0; attempt < 4; attempt++) {
    const size = HEIGHT / (32 * zoom)
    distance = Math.min(64, Math.max(size / (2 * Math.tan(14 * RAD)), radius + 1))
    focal = distance * HEIGHT / size
    let overflow = 1
    for (const cell of cells) {
      for (const [dx, h, dz] of samples) {
        const [x, y] = project(cell, dx, h, dz)
        overflow = Math.max(overflow, Math.abs(x) / (WIDTH / 2 - 48), Math.abs(y) / (HEIGHT / 2 - 56))
      }
    }
    if (overflow <= 1) break
    zoom = Math.max(.75, zoom / overflow)
  }

  return {
    point(cell: Cell): Cell {
      const [x, y] = project(cell)
      return [.5 + x / WIDTH, .5 + y / HEIGHT]
    },
    style(cell: Cell) {
      const [x, y] = this.point(cell)
      return { left: x * 100 + "%", top: y * 100 + "%" }
    },
    // 屏幕射线与地面相交。地平线以上没有有效交点，保留当前格。
    grid(x: number, y: number): Cell | null {
      const slope = (y - .5) * HEIGHT / focal
      const divisor = se + slope * ce
      if (Math.abs(divisor) < 1e-7) return null
      const forward = (slope * (distance + stage.focus * se) - stage.focus * ce) / divisor
      const depth = distance + stage.focus * se - forward * ce
      if (depth <= 0) return null
      const right = (x - .5) * WIDTH * depth / focal
      return [(cx + right * cy + forward * sy) / STEP, (cz - right * sy + forward * cy) / STEP]
    },
  }
}
