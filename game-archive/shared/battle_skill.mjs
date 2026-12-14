import classes from "../../game/data/professions.json" with { type: "json" }

export const skillTypes = { damage: "单体伤害", aoe: "范围伤害", heal: "治疗", buff: "增益", debuff: "减益" }
export const skillTargets = {
  damage: ["enemy"], aoe: ["aoe_enemy"], heal: ["ally", "self", "aoe_ally"],
  buff: ["self", "ally", "aoe_ally"], debuff: ["enemy", "aoe_enemy"],
}
export const skillStats = { str: "力量", mag: "魔力", def: "防御", res: "魔防", spd: "速度", skl: "技巧", luk: "幸运" }

export function battleDefaults(type) {
  const status = type === "buff" || type === "debuff"
  return {
    type, targetType: skillTargets[type][0], element: { buff: "physical", debuff: "dark", heal: "holy" }[type] ?? "fire",
    range: type === "buff" ? [0, 0] : [1, 3], mpCost: 5, cooldown: 0, power: status ? 0 : 8,
    ...(status ? { stat: "def", buffTurns: 2, buffValue: type === "buff" ? 3 : -3 } : {}),
    ...(type === "aoe" ? { areaShape: "diamond", areaRadius: 1 } : {}),
    ...(type === "damage" || type === "aoe" ? { hitBonus: 90 } : {}),
  }
}

// 只投影战斗字段。保留既有驼峰运行时 ID，不将素材标签或演示技能写入快照。
export function archiveSkillTable(library) {
  const skills = library.assets.filter(a => a.kind === "skill" && a.skillId).map(asset => {
    const { id, kind, tags, skillId, ...fields } = asset
    return { ...fields, id: skillId }
  })
  if (!skills.length && !library.settings?.battleSkills) return null
  return { skills, defaultSkill: skills[0]?.id ?? "" }
}

export const elementLabels = { physical: "物理", fire: "火", ice: "冰", lightning: "雷", wind: "风", holy: "神圣", dark: "暗" }
export const conditionLabels = { burn: "灼烧", poison: "中毒", freeze: "冻结", stun: "眩晕", silence: "沉默", regen: "再生" }
export const periodicKinds = ["burn", "poison", "regen"]

export function validateCondition({ type, condition }) {
  if (condition === undefined) return null
  if (!condition || typeof condition.kind !== "string" || !Object.hasOwn(conditionLabels, condition.kind) ||
      (condition.kind === "regen" ? !["heal", "buff"].includes(type) : !["damage", "aoe", "debuff"].includes(type))) {
    return "持续状态与技能类型不匹配"
  }
  if (!Number.isSafeInteger(condition.turns) || condition.turns < 1) return "状态回合须为正整数"
  if (condition.maxStacks !== undefined && (!periodicKinds.includes(condition.kind) ||
      !Number.isInteger(condition.maxStacks) || condition.maxStacks < 1 || condition.maxStacks > 9)) {
    return "仅灼烧、中毒和再生可叠加，层数上限须为 1～9 的整数"
  }
  if (periodicKinds.includes(condition.kind)) {
    if (!Number.isSafeInteger(condition.amount) || condition.amount < 1) return "每回合数值须为正整数"
  } else if (condition.amount !== undefined) return "控制状态无需数值"
  return null
}

export function validateOnHit({ type, onHit }) {
  if (onHit === undefined) return null
  if (!["damage", "aoe"].includes(type) || !onHit || typeof onHit !== "object" || Array.isArray(onHit) ||
      Object.keys(onHit).some(k => !["drainPercent", "knockback", "status"].includes(k))) return "仅伤害技能可配置吸血、击退和减益"
  const { drainPercent, knockback, status } = onHit
  if (drainPercent !== undefined && (!Number.isInteger(drainPercent) || drainPercent < 1 || drainPercent > 100)) return "吸血比例须为 1～100 的整数"
  if (knockback !== undefined && (!Number.isSafeInteger(knockback) || knockback < 1)) return "击退距离须为正整数"
  if (status !== undefined && (!status || !Object.hasOwn(skillStats, status.stat) ||
      !Number.isSafeInteger(status.value) || status.value >= 0 || !Number.isSafeInteger(status.turns) || status.turns < 1)) {
    return "减益须选择属性，变化量为负整数，持续回合为正整数"
  }
  return null
}

// 原地范围：群体敌军技能以施法者所在格为中心，菱形且半径为正整数。
// areaShape 缺省语义为 diamond（与 validateArea / Godot _normalize 一致）。
export function isInPlaceArea(asset) {
  return asset.targetType === "aoe_enemy" && (asset.areaShape === undefined ? "diamond" : asset.areaShape) === "diamond" &&
    Number.isSafeInteger(asset.areaRadius) && asset.areaRadius > 0
}

// 技能射程规则（共享校验、素材描述符与战役技能快照共用；Godot validate_context 镜像）。
// 仅 self 技能与原地菱形群体敌军技能允许最大射程为 0。
export function skillRangeError(asset) {
  const r = asset.range
  const uint = n => Number.isSafeInteger(n) && n >= 0
  const self = asset.targetType === "self"
  if (!Array.isArray(r) || r.length !== 2 || !r.every(uint) || r[0] > r[1] ||
      (self ? r[1] !== 0 : (r[1] === 0 && !isInPlaceArea(asset)))) {
    return "请检查最小和最大射程，自身技能射程固定为 0，仅原地菱形群体敌军技能可原地施放"
  }
  return null
}

export function validateBattleSkill(asset) {
  const conditionError = validateCondition(asset)
  if (conditionError) return { path: "condition", error: conditionError }
  const error = validateOnHit(asset)
  if (error) return { path: "onHit", error }
  if (asset.skillId === undefined) return null
  if (typeof asset.skillId !== "string" || !asset.skillId ||
      (asset.id !== asset.skillId && asset.id !== asset.skillId.replace(/[A-Z]/g, letter => "_" + letter.toLowerCase()))) {
    return { path: "skillId", error: "实战 ID 应与素材 ID 对应" }
  }
  if (!Object.hasOwn(skillTypes, asset.type)) return { path: "type", error: "未知技能类型" }
  if (!skillTargets[asset.type].includes(asset.targetType)) return { path: "targetType", error: "技能目标与类型不匹配" }
  if (typeof asset.element !== "string" || !asset.element.trim()) return { path: "element", error: "请选择技能元素" }
  if (typeof asset.desc !== "string" || !asset.desc.trim()) return { path: "desc", error: "请填写技能描述" }
  const ids = asset.professionIds
  if (ids !== undefined && (!Array.isArray(ids) || new Set(ids).size !== ids.length ||
      ids.some(id => !classes.professions.some(p => p.id === id)))) {
    return { path: "professionIds", error: "所属职业含未知或重复的 ID" }
  }
  const uint = n => Number.isSafeInteger(n) && n >= 0
  for (const key of ["power", "mpCost", "cooldown", ...(asset.hitBonus === undefined ? [] : ["hitBonus"])]) {
    if (!uint(asset[key])) return { path: key, error: "威力、MP、冷却和命中必须为非负整数" }
  }
  const rangeError = skillRangeError(asset)
  if (rangeError) return { path: "range", error: rangeError }
  if (asset.type === "buff" || asset.type === "debuff") {
    if (!Object.hasOwn(skillStats, asset.stat) || !Number.isSafeInteger(asset.buffValue) || !asset.buffValue ||
        !uint(asset.buffTurns) || !asset.buffTurns) {
      return { path: "buffValue", error: "属性变化必须为非零整数，持续回合至少为 1" }
    }
  }
  return null
}
