// 与 game/scripts/core/skill_icons.gd 的稳定编号共用同一批官方纹理。
export const skillIcons = Object.freeze(Object.fromEntries(
  Array.from({ length: 53 }, (_, index) => {
    const id = String(index + 1).padStart(2, "0")
    const file = ["power_surge", "guard", "haste"][index - 50] ?? id
    return [id, `official/ui/skills/${file}.png`]
  }),
))

export function isSkillIconId(id) {
  return typeof id === "string" && Object.hasOwn(skillIcons, id)
}
