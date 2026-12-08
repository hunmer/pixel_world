// terrainColors.d.mts — shared/terrainColors.mjs 的类型声明（server 缩略图与前端 terrain.ts 共用配色）。

/** 地形顶面色（等距/俯视/缩略图同款）。 */
export const TERRAIN_COLORS: Readonly<Record<string, string>>

/** 未知地形兜底色。 */
export const TERRAIN_COLOR_UNKNOWN: string

/** hex 颜色按 amount（0..1）压暗；非法输入原样返回。 */
export function darkenHex(hex: string, amount: number): string

/** 缩略图单位标记配色：我方蓝 / 敌方红（键为阵营字段名）。 */
export const UNIT_COLORS: Readonly<{ playerUnits: string; enemyUnits: string }>
