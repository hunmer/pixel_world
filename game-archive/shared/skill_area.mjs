export const areaNames = { diamond: "菱形", line: "直线", cone: "扇形", rectangle: "矩形", ring: "环形" }

export function validateArea({ areaRadius = 0, areaShape = "diamond", targetType }) {
  if (!Number.isSafeInteger(areaRadius) || areaRadius < 0) return "范围必须是非负整数"
  if (typeof areaShape !== "string" || !Object.hasOwn(areaNames, areaShape)) return "未知范围形状"
  if (areaRadius && targetType !== undefined && !["aoe_enemy", "aoe_ally"].includes(targetType)) return "选格仅支持群体目标"
  return null
}

// 对应 SkillSystem.area_contains，编辑器将前进方向固定为上方。
export function coversCell(shape, radius, x, y) {
  const distance = Math.abs(x) + Math.abs(y)
  if (shape === "diamond") return distance <= radius
  if (shape === "ring") return distance === radius
  if (y > 0 || -y > radius) return false
  if (shape === "line") return x === 0
  if (shape === "cone") return Math.abs(x) <= -y
  return shape === "rectangle" && Math.abs(x) <= 1
}
