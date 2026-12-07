// isoColors.ts — 等距画布侧壁取色工具：把地形顶面色按比例压暗，
// 侧壁因此比顶面深，保持 Godot 等距渲染的立体观感。纯函数，无依赖。

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)))
}

/**
 * 把 hex 颜色按 amount（0..1）压暗后返回。输入非法（非 #rrggbb）时原样返回，
 * 保证未知地形兜底色也能安全渲染。
 */
export function darkenHex(hex: string, amount: number): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return hex
  const r = Number.parseInt(hex.slice(1, 3), 16)
  const g = Number.parseInt(hex.slice(3, 5), 16)
  const b = Number.parseInt(hex.slice(5, 7), 16)
  const factor = 1 - Math.max(0, Math.min(1, amount))
  const dr = clampChannel(r * factor)
  const dg = clampChannel(g * factor)
  const db = clampChannel(b * factor)
  return `#${[dr, dg, db].map((c) => c.toString(16).padStart(2, "0")).join("")}`
}
