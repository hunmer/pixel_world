import assert from "node:assert/strict"
import test from "node:test"
import builtin from "../../game/data/skills.json" with { type: "json" }
import { validateAssetDescriptor as client } from "../src/features/assets/descriptor.mjs"
import { validateAssetDescriptor as server } from "../server/assets.mjs"

test("正式技能数值与职业在前后端校验一致，空职业表示不授予", () => {
  for (const validate of [client, server]) {
    for (const rule of builtin.skills) {
      const skill = { ...rule, id: rule.id === "powerSurge" ? "power_surge" : rule.id,
        kind: "skill", skillId: rule.id, professionIds: [] }
      assert.equal(validate(skill), null)
      assert.equal(validate({ ...skill, professionIds: ["mage", "bishop"] }), null)
      for (const patch of [{ desc: " " }, { professionIds: ["unknown"] }, { professionIds: ["mage", "mage"] },
        { range: [3, 1] }, { mpCost: -1 }, { cooldown: 0.5 }, { power: NaN }, { skillId: "other" }]) {
        assert.equal(validate({ ...skill, ...patch })?.path, Object.keys(patch)[0])
      }
      if (rule.type === "buff") assert.ok(validate({ ...skill, buffValue: 0 }))
    }
  }
})

test("五类新技能使用声明创建，不要求预登记", async () => {
  const { defaultDescriptor } = await import("../src/features/assets/descriptor.mjs")
  for (const skillType of ["damage", "aoe", "heal", "buff", "debuff"]) {
    const skill = defaultDescriptor({ id: "novel_" + skillType, name: "新技能", kind: "skill", skillType })
    assert.equal(skill.skillId, skill.id)
    assert.equal(skill.type, skillType)
    for (const validate of [client, server]) {
      assert.equal(validate(skill), null)
      assert.equal(validate({ ...skill, targetType: "invalid" })?.path, "targetType")
    }
  }
})

test("命中组合只用于伤害技能，限制字段与数值", async () => {
  const { defaultDescriptor } = await import("../src/features/assets/descriptor.mjs")
  const { validateSkills } = await import("../server/project-content.mjs")
  const skill = defaultDescriptor({ id: "drain_blast", name: "汲取冲击", kind: "skill", skillType: "aoe" })
  const status = { stat: "def", value: -3, turns: 2 }
  const good = { drainPercent: 25, knockback: 2, status }
  for (const validate of [client, server]) {
    assert.equal(validate({ ...skill, onHit: good }), null)
    assert.equal(validate({ ...skill, type: "heal", targetType: "aoe_ally", onHit: good })?.path, "onHit")
    for (const onHit of [{ drainPercent: 101 }, { knockback: 0 }, { status: { ...status, turns: 0 } },
      { status: { ...status, value: 2 } }, { status: { ...status, stat: "foo" } }, { unknown: 1 }]) {
      assert.equal(validate({ ...skill, onHit })?.path, "onHit")
      assert.equal(validateSkills({ skills: [{ ...skill, onHit }] }).ok, false)
    }
  }
})

test("持续状态按技能类型和回合数校验", () => {
  for (const validate of [client, server]) {
    for (const type of ["damage", "aoe", "heal", "buff", "debuff"]) {
      const rule = builtin.skills.find(s => s.type === type)
      if (!rule) continue
      const skill = { ...rule, kind: "skill", skillId: rule.id, id: rule.id.replace(/[A-Z]/g, c => "_" + c.toLowerCase()) }
      const friendly = ["heal", "buff"].includes(type)
      const condition = { kind: friendly ? "regen" : "burn", amount: 4, turns: 2 }
      assert.equal(validate({ ...skill, condition }), null)
      assert.equal(validate({ ...skill, condition: { ...condition, maxStacks: 3 } }), null)
      for (const patch of [{ maxStacks: 0 }, { maxStacks: 10 }, { maxStacks: 1.5 }, { turns: 0 }, { amount: -1 }, { kind: friendly ? "poison" : "regen" }, { kind: "silence" }]) {
        assert.equal(validate({ ...skill, condition: { ...condition, ...patch } })?.path, "condition")
      }
      if (!friendly) assert.equal(validate({ ...skill, condition: { kind: "stun", turns: 1 } }), null)
    }
  }
})

test("原地菱形范围：仅群体敌军且菱形正整数半径允许 [0,0]", async () => {
  const { defaultDescriptor } = await import("../src/features/assets/descriptor.mjs")
  const { validateSkills } = await import("../server/project-content.mjs")
  const base = defaultDescriptor({ id: "whirlwind_slash", name: "旋风斩", kind: "skill", skillType: "aoe" })
  const good = { ...base, targetType: "aoe_enemy", range: [0, 0], areaShape: "diamond", areaRadius: 1 }
  for (const validate of [client, server]) {
    assert.equal(validate(good), null)
    assert.equal(validate({ ...good, areaShape: undefined }), null)
    assert.equal(validate({ ...good, targetType: "aoe_ally" })?.path, "targetType")
    for (const patch of [
      { type: "heal", targetType: "aoe_ally" }, { areaShape: "line" }, { areaShape: "ring" }, { areaShape: "cone" },
      { areaRadius: 0 }, { areaRadius: 1.5 }, { areaRadius: -1 }, { range: [1, 0] },
      { type: "damage", targetType: "enemy", range: [0, 0] },
    ]) {
      assert.equal(validate({ ...good, ...patch })?.path, "range", JSON.stringify(patch))
    }
    assert.equal(validate({ ...good, type: "buff", targetType: "self", range: [0, 0], areaRadius: 0, areaShape: undefined, stat: "str", buffValue: 3, buffTurns: 2 }), null)
    assert.equal(validate({ ...good, type: "buff", targetType: "self", range: [1, 1], stat: "str", buffValue: 3, buffTurns: 2 })?.path, "range")
  }
  const table = patch => validateSkills({ defaultSkill: "whirlwind_slash", skills: [{ ...good, ...patch }] }).ok
  assert.equal(table({}), true)
  assert.equal(table({ areaShape: undefined }), true)
  for (const patch of [{ targetType: "aoe_ally" }, { areaShape: "line" }, { areaShape: "ring" },
    { areaRadius: 0 }, { areaRadius: 1.5 }, { range: [1, 0] }, { type: "damage", targetType: "enemy" }]) {
    assert.equal(table(patch), false, JSON.stringify(patch))
  }
})
