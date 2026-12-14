// battle-skill-expansion.test.mjs — 职业技能扩充工具：真实库来源表、增量导入、冲突拒写、幂等与保留 ID 回退。
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { once } from "node:events"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { createApp } from "../server/app.mjs"
import { archiveSkillTable } from "../shared/battle_skill.mjs"
import {
  A_SKILL_IDS, B_SKILL_CLASSES, B_SKILL_IDS, BASELINE_SKILL_IDS, applyExpansion,
  buildSimulationTables, canonical, checkExpansionLibrary, defaultLibraryPath, deriveBaselineLibrary, deriveNoFxLibrary,
  planImport, planRetire, readLibraryFile, summarizeLibrary, writeSimulationTables,
} from "./battle-skill-expansion.mjs"
import { FX_EFFECT_IDS, PREEXISTING_FX_EFFECT_IDS, SKILL_FX_BINDINGS } from "./pixelfx-skill-import.mjs"

const clone = (value) => structuredClone(value)
const TOOL_PATH = fileURLToPath(new URL("./battle-skill-expansion.mjs", import.meta.url))

function withoutB(library) {
  const copy = clone(library)
  copy.assets = copy.assets.filter((asset) => !(asset.kind === "skill" && B_SKILL_IDS.includes(asset.id)))
  return copy
}

function historicalLibrary() {
  return deriveNoFxLibrary(readLibraryFile(defaultLibraryPath()))
}

/** 无FX历史库 + 从绑定库复制 23 个新增 effect（不含任何技能绑定），模拟已导入特效素材的目标库。 */
function withNewFxEffects(noFxLibrary, boundLibrary) {
  const newIds = new Set(FX_EFFECT_IDS)
  const copy = clone(noFxLibrary)
  copy.assets.push(...boundLibrary.assets.filter((asset) => asset.kind === "effect" && newIds.has(asset.id)).map(clone))
  return copy
}

test("真实库：带 FX 绑定 441 素材 / 32 正式 / 6 演示 / 29 特效，三张模拟表只维护 ID 清单", () => {
  const library = readLibraryFile(defaultLibraryPath())
  const check = checkExpansionLibrary(library)
  assert.equal(check.ok, true, check.problems.join("; "))
  assert.equal(check.batch, "b")
  assert.equal(check.summary.formal, 32)
  assert.equal(check.summary.demo, 6)
  assert.equal(check.summary.assets, 441)
  assert.equal(check.summary.effects, 29)
  assert.equal(check.summary.fxEffects, 23)
  assert.equal(PREEXISTING_FX_EFFECT_IDS.length, 6)
  assert.equal(FX_EFFECT_IDS.length, 23)
  assert.equal(SKILL_FX_BINDINGS.length, 24)
  assert.deepEqual(check.summary.formalIds.slice(0, 8), BASELINE_SKILL_IDS)
  assert.deepEqual(check.summary.formalIds.slice(8, 20), A_SKILL_IDS)
  assert.deepEqual(check.summary.formalIds.slice(20), B_SKILL_IDS)

  const tables = buildSimulationTables(library)
  assert.deepEqual(tables.base.skills.map((skill) => skill.id), BASELINE_SKILL_IDS)
  assert.deepEqual(tables.a.skills.map((skill) => skill.id), [...BASELINE_SKILL_IDS, ...A_SKILL_IDS])
  assert.deepEqual(tables.b.skills.map((skill) => skill.id), [...BASELINE_SKILL_IDS, ...A_SKILL_IDS, ...B_SKILL_IDS])
  assert.equal(tables.base.defaultSkill, "fireball")
  assert.equal(tables.a.defaultSkill, "fireball")
  assert.equal(tables.b.defaultSkill, "fireball")
  assert.deepEqual(tables.bMissing, [])
  for (const oldId of ["powerSurge", "guard", "weaken"]) {
    assert.deepEqual(tables.base.skills.find((skill) => skill.id === oldId).professionIds, [])
  }
  // 三张表与素材库投影一致，数值没有第二份来源。
  assert.equal(canonical(tables.b), canonical(archiveSkillTable(library)))
  assert.equal(canonical(tables.a), canonical(archiveSkillTable(withoutB(library))))
  assert.equal(canonical(tables.base), canonical(archiveSkillTable(deriveBaselineLibrary(library))))
  const skillAssets = new Map(library.assets.filter((asset) => asset.kind === "skill").map((asset) => [asset.id, asset]))
  for (const binding of SKILL_FX_BINDINGS) {
    const asset = skillAssets.get(binding.skillId)
    assert.equal(asset.effectId, binding.effectId, `${binding.skillId} effectId`)
    assert.deepEqual(asset.effectParams, binding.effectParams, `${binding.skillId} effectParams`)
  }

  const outDir = mkdtempSync(join(tmpdir(), "battle-skill-tables-"))
  try {
    const written = writeSimulationTables(library, outDir)
    assert.equal(JSON.parse(readFileSync(written.base, "utf8")).skills.length, 8)
    assert.equal(JSON.parse(readFileSync(written.a, "utf8")).skills.length, 20)
    assert.ok(written.b, "B 完整时应写出 b.json")
    assert.equal(JSON.parse(readFileSync(written.b, "utf8")).skills.length, 32)
  } finally {
    rm(outDir, { recursive: true, force: true })
  }
})

test("441 带 FX 兼容：派生无 FX 历史夹具、严格引用校验与悬空引用拒写", async () => {
  const bound = readLibraryFile(defaultLibraryPath())
  const historical = deriveNoFxLibrary(bound)
  const histSummary = summarizeLibrary(historical)
  assert.equal(histSummary.assets, 418)
  assert.equal(histSummary.formal, 32)
  assert.equal(histSummary.demo, 6)
  assert.equal(histSummary.effects, 6)
  assert.equal(histSummary.fxEffects, 0)
  assert.equal(checkExpansionLibrary(historical).ok, true, checkExpansionLibrary(historical).problems.join("; "))
  for (const id of PREEXISTING_FX_EFFECT_IDS) {
    assert.ok(historical.assets.some((asset) => asset.kind === "effect" && asset.id === id), `历史夹具应保留旧特效 ${id}`)
    assert.equal(historical.assets.some((asset) => asset.id === id), bound.assets.some((asset) => asset.id === id))
  }
  for (const binding of SKILL_FX_BINDINGS) {
    const histSkill = historical.assets.find((asset) => asset.id === binding.skillId)
    const boundSkill = bound.assets.find((asset) => asset.id === binding.skillId)
    assert.equal(Object.hasOwn(histSkill, "effectId"), false, `${binding.skillId} 历史夹具应无 effectId`)
    assert.equal(Object.hasOwn(histSkill, "effectParams"), false, `${binding.skillId} 历史夹具应无 effectParams`)
    assert.equal(boundSkill.effectId, binding.effectId)
    assert.deepEqual(boundSkill.effectParams, binding.effectParams)
  }
  for (const id of BASELINE_SKILL_IDS) {
    assert.equal(
      canonical(historical.assets.find((asset) => asset.id === id)),
      canonical(bound.assets.find((asset) => asset.id === id)),
      `${id} 基线技能在派生历史夹具中应保持不变`,
    )
  }
  const baseBound = deriveBaselineLibrary(bound)
  const baseHist = deriveBaselineLibrary(historical)
  assert.equal(canonical(baseBound), canonical(baseHist))
  assert.equal(summarizeLibrary(baseBound).effects, 6)
  assert.equal(summarizeLibrary(baseBound).fxEffects, 0)

  // 检查器严格性：缺特效、悬空引用、绑定参数不符、缺旧特效都必须报错。
  const missing = clone(bound)
  const removedId = FX_EFFECT_IDS[0]
  missing.assets = missing.assets.filter((asset) => asset.id !== removedId)
  const missingCheck = checkExpansionLibrary(missing)
  assert.equal(missingCheck.ok, false)
  assert.equal(missingCheck.problems.some((problem) => problem.includes("缺少新增特效") && problem.includes(removedId)), true)

  const dangling = clone(bound)
  const danglingId = SKILL_FX_BINDINGS[0].skillId
  dangling.assets.find((asset) => asset.id === danglingId).effectId = "fx_missing_for_test"
  const danglingCheck = checkExpansionLibrary(dangling)
  assert.equal(danglingCheck.ok, false)
  assert.equal(danglingCheck.problems.some((problem) => problem.includes(`${danglingId} 引用不存在的特效`)), true)

  const wrongParams = clone(bound)
  wrongParams.assets.find((asset) => asset.id === danglingId).effectParams = { boardScale: 9.9 }
  const wrongParamsCheck = checkExpansionLibrary(wrongParams)
  assert.equal(wrongParamsCheck.ok, false)
  assert.equal(wrongParamsCheck.problems.some((problem) => problem.includes(`${danglingId} 的 effectParams 与绑定清单不一致`)), true)

  const missingOld = clone(bound)
  const oldEffectId = PREEXISTING_FX_EFFECT_IDS[0]
  missingOld.assets = missingOld.assets.filter((asset) => asset.id !== oldEffectId)
  const missingOldCheck = checkExpansionLibrary(missingOld)
  assert.equal(missingOldCheck.ok, false)
  assert.equal(missingOldCheck.problems.some((problem) => problem.includes(`缺少旧特效 ${oldEffectId}`)), true)

  // 无 FX 目标上带 FX 源库必须冲突拒写，不能产生悬空引用。
  const noFxTarget = withoutB(historical)
  const danglingPlan = planImport(bound, noFxTarget, { stage: "b" })
  assert.equal(danglingPlan.aborted, true)
  assert.equal(danglingPlan.conflicts.length, 12)
  assert.equal(danglingPlan.conflicts.every((entry) => entry.reason.includes("缺少特效") && entry.reason.includes("悬空引用")), true)
  assert.equal(danglingPlan.actions.some((action) => action.action === "create"), false)

  // 目标已有 23 特效但缺某一个时，只拒绝引用该特效的技能。
  const fxBaseline = withNewFxEffects(baseHist, bound)
  assert.equal(summarizeLibrary(fxBaseline).assets, 417)
  assert.equal(summarizeLibrary(fxBaseline).effects, 29)
  const bBinding = SKILL_FX_BINDINGS.find((binding) => binding.batch === "b")
  const partialTarget = clone(fxBaseline)
  partialTarget.assets = partialTarget.assets.filter((asset) => asset.id !== bBinding.effectId)
  const partialPlan = planImport(bound, partialTarget, { stage: "b" })
  assert.equal(partialPlan.aborted, true)
  assert.equal(partialPlan.conflicts.some((entry) => entry.id === bBinding.skillId && entry.reason.includes("缺少特效")), true)
  assert.equal(partialPlan.actions.filter((action) => action.action === "create").length < 12, true)
  const partialRetire = planRetire(bound, partialTarget, { stage: "b" })
  assert.equal(partialRetire.aborted, true)
  assert.equal(partialRetire.conflicts.some((entry) => entry.id === bBinding.skillId && entry.reason.includes("缺少特效")), true)

  // 隔离临时项目验证 441 带 FX 源库的 A/B 导入、幂等、回退保留 effectId/effectParams 与恢复。
  const studio = await createTempProject()
  try {
    const libraryPath = join(studio.assetsRoot, studio.projectId, "library.json")
    mkdirSync(join(studio.assetsRoot, studio.projectId), { recursive: true })
    writeFileSync(libraryPath, JSON.stringify(fxBaseline, null, 1) + "\n")
    const options = {
      finalLibrary: bound, projectId: studio.projectId, stage: "a", database: studio.database,
      assetsRoot: studio.assetsRoot, releasesRoot: studio.releasesRoot,
      backupDir: join(studio.directory, "source-copies"),
    }
    const bindingMap = new Map(SKILL_FX_BINDINGS.map((binding) => [binding.skillId, binding]))
    const dryA = await applyExpansion({ ...options, apply: false })
    assert.equal(dryA.aborted, false)
    assert.equal(dryA.plan.filter((action) => action.action === "create").length, 12)
    assert.equal(dryA.plan.filter((action) => action.action === "update").length, 3)
    const applyA = await applyExpansion({ ...options, apply: true })
    assert.equal(applyA.aborted, false)
    assert.equal(applyA.verification.ok, true, applyA.verification.problems.join("; "))
    assert.equal(applyA.applied.length, 15)
    assert.equal(applyA.after.assets, 429)
    assert.equal(applyA.after.formal, 20)
    assert.equal(applyA.after.demo, 6)
    assert.equal(applyA.after.effects, 29)
    assert.equal(applyA.after.fxEffects, 23)
    const afterA = readLibraryFile(libraryPath)
    for (const id of A_SKILL_IDS) {
      const asset = afterA.assets.find((entry) => entry.id === id)
      assert.equal(asset.effectId, bindingMap.get(id).effectId, `${id} effectId`)
      assert.deepEqual(asset.effectParams, bindingMap.get(id).effectParams, `${id} effectParams`)
    }
    const repeatA = await applyExpansion({ ...options, apply: true })
    assert.equal(repeatA.aborted, false)
    assert.equal(repeatA.verification.ok, true, repeatA.verification.problems.join("; "))
    assert.equal(repeatA.applied.length, 0)
    assert.equal(repeatA.plan.every((action) => action.action === "skip"), true)
    assert.equal(summarizeLibrary(readLibraryFile(libraryPath)).assets, 429)

    const optionsB = { ...options, stage: "b" }
    const applyB = await applyExpansion({ ...optionsB, apply: true })
    assert.equal(applyB.aborted, false)
    assert.equal(applyB.verification.ok, true, applyB.verification.problems.join("; "))
    assert.equal(applyB.applied.length, 12)
    assert.equal(applyB.after.assets, 441)
    assert.equal(applyB.after.formal, 32)
    assert.equal(applyB.after.demo, 6)
    assert.equal(applyB.after.effects, 29)
    const afterB = readLibraryFile(libraryPath)
    for (const binding of SKILL_FX_BINDINGS) {
      const asset = afterB.assets.find((entry) => entry.id === binding.skillId)
      assert.equal(asset.effectId, binding.effectId, `${binding.skillId} effectId`)
      assert.deepEqual(asset.effectParams, binding.effectParams, `${binding.skillId} effectParams`)
      assert.equal(canonical(asset), canonical(bound.assets.find((entry) => entry.id === binding.skillId)), `${binding.skillId} 应与最终库一致`)
    }
    for (const id of PREEXISTING_FX_EFFECT_IDS) {
      assert.equal(
        canonical(afterB.assets.find((entry) => entry.id === id)),
        canonical(bound.assets.find((entry) => entry.id === id)),
        `旧特效 ${id} 应保持不变`,
      )
    }
    const repeatB = await applyExpansion({ ...optionsB, apply: true })
    assert.equal(repeatB.aborted, false)
    assert.equal(repeatB.verification.ok, true, repeatB.verification.problems.join("; "))
    assert.equal(repeatB.applied.length, 0)
    assert.equal(repeatB.plan.every((action) => action.action === "skip"), true)
    assert.equal(summarizeLibrary(readLibraryFile(libraryPath)).assets, 441)

    const retireB = await applyExpansion({ ...optionsB, mode: "retire", apply: true })
    assert.equal(retireB.aborted, false)
    assert.equal(retireB.verification.ok, true, retireB.verification.problems.join("; "))
    assert.equal(retireB.applied.length, 12)
    assert.equal(retireB.after.assets, 441)
    const afterRetireB = readLibraryFile(libraryPath)
    for (const id of B_SKILL_IDS) {
      const asset = afterRetireB.assets.find((entry) => entry.id === id)
      assert.ok(asset)
      assert.equal(asset.effectId, bindingMap.get(id).effectId)
      assert.deepEqual(asset.effectParams, bindingMap.get(id).effectParams)
      assert.deepEqual(asset.professionIds, [])
      assert.deepEqual(asset.tags, ["未分配职业"])
    }
    const retireBRepeat = await applyExpansion({ ...optionsB, mode: "retire", apply: true })
    assert.equal(retireBRepeat.aborted, false)
    assert.equal(retireBRepeat.applied.length, 0)
    assert.equal(retireBRepeat.plan.every((action) => action.action === "skip"), true)

    const restoreB = await applyExpansion({ ...optionsB, apply: true })
    assert.equal(restoreB.aborted, false)
    assert.equal(restoreB.verification.ok, true, restoreB.verification.problems.join("; "))
    assert.equal(restoreB.applied.length, 12)
    assert.equal(restoreB.applied.every((entry) => entry.action === "update" && entry.status === 200), true)
    const afterRestoreB = readLibraryFile(libraryPath)
    assert.equal(summarizeLibrary(afterRestoreB).assets, 441)
    for (const binding of SKILL_FX_BINDINGS) {
      assert.equal(canonical(afterRestoreB.assets.find((entry) => entry.id === binding.skillId)), canonical(bound.assets.find((entry) => entry.id === binding.skillId)))
    }
    const restoreRepeat = await applyExpansion({ ...optionsB, apply: true })
    assert.equal(restoreRepeat.aborted, false)
    assert.equal(restoreRepeat.applied.length, 0)
    assert.equal(restoreRepeat.plan.every((action) => action.action === "skip"), true)
  } finally {
    await rm(studio.directory, { recursive: true, force: true })
  }
})

test("真实库 B 批完整数值、原地菱形范围与 32 技能职业授予数", () => {
  const library = readLibraryFile(defaultLibraryPath())
  const skills = new Map(library.assets.filter((asset) => asset.kind === "skill" && asset.skillId).map((asset) => [asset.id, asset]))
  const expected = {
    venom_arrow: { range: [2, 3], targetType: "enemy", mpCost: 4, cooldown: 1, power: 3, hitBonus: 90, condition: { kind: "poison", turns: 2, amount: 3, maxStacks: 3 } },
    whirlwind_slash: { range: [0, 0], targetType: "aoe_enemy", areaShape: "diamond", areaRadius: 1, mpCost: 7, cooldown: 3, power: 5, hitBonus: 90 },
    ground_smash: { range: [1, 1], targetType: "aoe_enemy", areaShape: "diamond", areaRadius: 1, mpCost: 7, cooldown: 3, power: 4, hitBonus: 85, onHit: { status: { stat: "def", value: -2, turns: 3 } } },
    earth_cleave: { range: [1, 1], targetType: "aoe_enemy", areaShape: "cone", areaRadius: 1, mpCost: 7, cooldown: 3, power: 7, hitBonus: 80 },
    throat_cut: { range: [1, 1], targetType: "enemy", mpCost: 5, cooldown: 3, power: 5, hitBonus: 90, condition: { kind: "silence", turns: 2 } },
    spear_sweep: { range: [1, 1], targetType: "aoe_enemy", areaShape: "cone", areaRadius: 1, mpCost: 6, cooldown: 3, power: 4, hitBonus: 90, onHit: { knockback: 1 } },
    brave_heart: { range: [0, 0], targetType: "self", mpCost: 3, cooldown: 3, power: 0, stat: "str", buffValue: 3, buffTurns: 3 },
    stagger_blow: { range: [1, 1], targetType: "enemy", mpCost: 5, cooldown: 3, power: 4, hitBonus: 90, condition: { kind: "stun", turns: 1 } },
    wing_sweep: { range: [1, 1], targetType: "aoe_enemy", areaShape: "rectangle", areaRadius: 1, mpCost: 7, cooldown: 3, power: 3, hitBonus: 85, onHit: { knockback: 1 } },
    thunderclap: { range: [1, 2], targetType: "aoe_enemy", areaShape: "diamond", areaRadius: 1, element: "lightning", mpCost: 14, cooldown: 4, power: 4, hitBonus: 80, condition: { kind: "stun", turns: 1 } },
    healing_bloom: { range: [1, 2], targetType: "ally", element: "holy", mpCost: 7, cooldown: 2, power: 8, condition: { kind: "regen", amount: 4, turns: 3, maxStacks: 2 } },
    holy_judgment: { range: [1, 3], targetType: "aoe_enemy", areaShape: "diamond", areaRadius: 1, element: "holy", mpCost: 11, cooldown: 3, power: 9, hitBonus: 90 },
  }
  for (const [id, fields] of Object.entries(expected)) {
    const asset = skills.get(id)
    assert.ok(asset, `缺少 B 批技能 ${id}`)
    for (const [key, value] of Object.entries(fields)) {
      assert.deepEqual(asset[key], value, `${id}.${key}`)
    }
    assert.deepEqual(asset.professionIds, [B_SKILL_CLASSES[id]], `${id} 职业`)
    assert.equal(asset.skillId, id)
  }
  const whirlwind = skills.get("whirlwind_slash")
  assert.deepEqual(whirlwind.range, [0, 0])
  assert.equal(whirlwind.areaShape, "diamond")
  assert.equal(whirlwind.areaRadius, 1)
  assert.equal(whirlwind.targetType, "aoe_enemy")
  assert.equal(skills.get("brave_heart").hitBonus, undefined)
  assert.equal(skills.get("healing_bloom").hitBonus, undefined)
  const groundSmash = skills.get("ground_smash")
  assert.ok(groundSmash.desc.includes("3 阶段"))
  assert.equal(groundSmash.desc.includes("3 回合"), false)
  assert.ok(skills.get("piercing_arrow").desc.includes("3 阶段"))
  assert.ok(skills.get("armor_break").desc.includes("3 阶段"))

  const table = archiveSkillTable(library)
  const grants = {}
  for (const skill of table.skills) {
    for (const classId of skill.professionIds ?? []) grants[classId] = (grants[classId] ?? 0) + 1
  }
  assert.deepEqual(grants, {
    archer: 2, swordsman: 4, knight: 4, berserker: 4, assassin: 3, lancer: 3,
    recruitKnight: 3, soldier: 4, pegasusKnight: 3, mage: 6, priest: 4, bishop: 6,
  })
})

test("A-only 目标库生成 base/a（b 缺失），B 可按 ID 增量、幂等并冲突拒写", () => {
  const finalLibrary = historicalLibrary()
  const aOnly = withoutB(finalLibrary)
  const tables = buildSimulationTables(aOnly)
  assert.equal(tables.base.skills.length, 8)
  assert.equal(tables.a.skills.length, 20)
  assert.equal(tables.b, null)
  assert.deepEqual(tables.bMissing, B_SKILL_IDS)
  const outDir = mkdtempSync(join(tmpdir(), "battle-skill-tables-a-only-"))
  try {
    const written = writeSimulationTables(aOnly, outDir)
    assert.equal(JSON.parse(readFileSync(written.base, "utf8")).skills.length, 8)
    assert.equal(JSON.parse(readFileSync(written.a, "utf8")).skills.length, 20)
    assert.equal(written.b, undefined)
  } finally {
    rm(outDir, { recursive: true, force: true })
  }

  const plan = planImport(finalLibrary, aOnly, { stage: "b" })
  assert.equal(plan.aborted, false)
  assert.equal(plan.actions.filter((action) => action.action === "create").length, 12)
  assert.equal(plan.actions.filter((action) => action.action === "skip").length, 0)
  assert.equal(plan.actions.some((action) => action.action === "conflict"), false)

  const same = planImport(finalLibrary, finalLibrary, { stage: "b" })
  assert.equal(same.aborted, false)
  assert.equal(same.actions.length, 12)
  assert.equal(same.actions.every((action) => action.action === "skip"), true)

  const occupied = clone(aOnly)
  occupied.assets.push({ id: "other_b_skill", kind: "skill", name: "占位", skillId: "venom_arrow", desc: "x", professionIds: ["archer"], tags: ["职业技能", "猎手"] })
  const idConflict = planImport(finalLibrary, occupied, { stage: "b" })
  assert.equal(idConflict.aborted, true)
  assert.equal(idConflict.conflicts.some((entry) => entry.id === "venom_arrow" && entry.reason.includes("占用")), true)

  const wrongB = clone(aOnly)
  wrongB.assets.push({ id: "venom_arrow", kind: "skill", name: "剧毒箭", skillId: "venom_arrow", desc: "被他人改动", professionIds: ["archer"], tags: ["职业技能", "猎手"] })
  const conflict = planImport(finalLibrary, wrongB, { stage: "b" })
  assert.equal(conflict.aborted, true)
  assert.equal(conflict.conflicts.some((entry) => entry.id === "venom_arrow"), true)
})

test("按 ID 增量与冲突拒写：基线 8→A 20，任一冲突整批拒绝", () => {
  const finalLibrary = historicalLibrary()
  const baseline = deriveBaselineLibrary(finalLibrary)
  const baseSummary = summarizeLibrary(baseline)
  assert.equal(baseSummary.assets, 394)
  assert.equal(baseSummary.formal, 8)
  assert.equal(baseSummary.demo, 6)
  assert.deepEqual(baseSummary.formalIds, BASELINE_SKILL_IDS)

  const plan = planImport(finalLibrary, baseline, { stage: "a" })
  assert.equal(plan.aborted, false)
  assert.equal(plan.actions.filter((action) => action.action === "create").length, 12)
  assert.equal(plan.actions.filter((action) => action.action === "update").length, 3)
  assert.equal(plan.actions.filter((action) => action.action === "skip").length, 0)
  assert.deepEqual(plan.actions.filter((action) => action.action === "update").map((action) => action.id), ["power_surge", "guard", "weaken"])

  const same = planImport(finalLibrary, finalLibrary, { stage: "a" })
  assert.equal(same.aborted, false)
  assert.equal(same.actions.every((action) => action.action === "skip"), true)

  const changedOld = clone(baseline)
  changedOld.assets.find((asset) => asset.id === "guard").buffValue = 99
  const oldConflict = planImport(finalLibrary, changedOld, { stage: "a" })
  assert.equal(oldConflict.aborted, true)
  assert.equal(oldConflict.conflicts.some((entry) => entry.id === "guard"), true)

  const occupied = clone(baseline)
  occupied.assets.push({ id: "other_skill", kind: "skill", name: "占位", skillId: "piercing_thrust", desc: "x", professionIds: ["archer"], tags: ["职业技能", "猎手"] })
  const idConflict = planImport(finalLibrary, occupied, { stage: "a" })
  assert.equal(idConflict.aborted, true)
  assert.equal(idConflict.conflicts.some((entry) => entry.id === "piercing_thrust" && entry.reason.includes("占用")), true)

  const wrongNew = clone(baseline)
  wrongNew.assets.push({ id: "cross_slash", kind: "skill", name: "十字连斩", skillId: "cross_slash", desc: "被他人改动", professionIds: ["swordsman"], tags: ["职业技能", "剑士"] })
  const newConflict = planImport(finalLibrary, wrongNew, { stage: "a" })
  assert.equal(newConflict.aborted, true)
  assert.equal(newConflict.conflicts.some((entry) => entry.id === "cross_slash"), true)
})

test("保留存档 ID 的安全回退计划：只清职业归属，不产生删除动作", () => {
  const finalLibrary = historicalLibrary()
  const plan = planRetire(finalLibrary, finalLibrary, { stage: "a" })
  assert.equal(plan.aborted, false)
  assert.equal(plan.actions.length, 15)
  assert.equal(plan.actions.some((action) => action.action === "delete"), false)
  assert.equal(plan.actions.filter((action) => action.action === "retire").length, 12)
  assert.equal(plan.actions.filter((action) => action.action === "restore-old").length, 3)
  const expectedSkillIds = { power_surge: "powerSurge", guard: "guard", weaken: "weaken" }
  for (const action of plan.actions) {
    assert.deepEqual(action.descriptor.professionIds, [])
    assert.deepEqual(action.descriptor.tags, ["未分配职业"])
    assert.equal(action.descriptor.id, action.id)
    assert.equal(action.descriptor.skillId, expectedSkillIds[action.id] ?? action.id)
  }
  const conflicts = clone(finalLibrary)
  conflicts.assets.find((asset) => asset.id === "venom_blade").power = 99
  const refused = planRetire(finalLibrary, conflicts, { stage: "a" })
  assert.equal(refused.aborted, true)
  assert.equal(refused.conflicts.some((entry) => entry.id === "venom_blade"), true)

  const planB = planRetire(finalLibrary, finalLibrary, { stage: "b" })
  assert.equal(planB.aborted, false)
  assert.equal(planB.actions.length, 12)
  assert.deepEqual(planB.actions.map((action) => action.id), B_SKILL_IDS)
  assert.equal(planB.actions.every((action) => action.action === "retire"), true)
  assert.equal(planB.actions.some((action) => action.action === "delete"), false)
  for (const action of planB.actions) {
    assert.deepEqual(action.descriptor.professionIds, [])
    assert.deepEqual(action.descriptor.tags, ["未分配职业"])
    assert.equal(action.descriptor.skillId, action.id)
  }
  const bConflicts = clone(finalLibrary)
  bConflicts.assets.find((asset) => asset.id === "whirlwind_slash").power = 99
  const bRefused = planRetire(finalLibrary, bConflicts, { stage: "b" })
  assert.equal(bRefused.aborted, true)
  assert.equal(bRefused.conflicts.some((entry) => entry.id === "whirlwind_slash"), true)

  // 回退态源库不能伪装成最终态源（否则 apply 可能全部 skip 而假成功）。
  const clearedB = clone(finalLibrary)
  for (const id of B_SKILL_IDS) {
    const asset = clearedB.assets.find((entry) => entry.id === id)
    asset.professionIds = []
    asset.tags = ["未分配职业"]
  }
  assert.throws(() => planImport(clearedB, finalLibrary, { stage: "b" }), /回退态.*完整源副本/)
  assert.throws(() => planRetire(clearedB, finalLibrary, { stage: "b" }), /回退态.*完整源副本/)
})

async function createTempProject() {
  const directory = await mkdtemp(join(tmpdir(), "battle-skill-expansion-test-"))
  const database = join(directory, "projects.json")
  const assetsRoot = join(directory, "assets")
  const releasesRoot = join(directory, "releases")
  const server = createApp({ database, assetsRoot, releasesRoot }).listen(0, "127.0.0.1")
  await once(server, "listening")
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    const response = await fetch(`${base}/api/v1/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "技能扩充测试项目", description: "隔离临时项目" }),
    })
    assert.equal(response.status, 201)
    const projectId = (await response.json()).project.id
    return { directory, database, assetsRoot, releasesRoot, projectId }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

test("集成：临时项目基线导入、幂等、冲突拒写与安全回退不改其他素材", async () => {
  const finalLibrary = historicalLibrary()
  const baseline = deriveBaselineLibrary(finalLibrary)
  const studio = await createTempProject()
  try {
    const libraryPath = join(studio.assetsRoot, studio.projectId, "library.json")
    mkdirSync(join(studio.assetsRoot, studio.projectId), { recursive: true })
    const writeBaseline = () => writeFileSync(libraryPath, JSON.stringify(baseline, null, 1) + "\n")
    writeBaseline()
    const options = {
      finalLibrary, projectId: studio.projectId, stage: "a", database: studio.database,
      assetsRoot: studio.assetsRoot, releasesRoot: studio.releasesRoot,
      backupDir: join(studio.directory, "source-copies"),
    }

    const dryRun = await applyExpansion({ ...options, apply: false })
    assert.equal(dryRun.aborted, false)
    assert.equal(dryRun.dryRun, true)
    assert.equal(dryRun.applied.length, 0)
    assert.equal(summarizeLibrary(readLibraryFile(libraryPath)).assets, 394)

    const first = await applyExpansion({ ...options, apply: true })
    assert.equal(first.aborted, false)
    assert.equal(first.verification.ok, true, first.verification.problems.join("; "))
    assert.deepEqual(
      first.applied.reduce((counts, entry) => {
        const key = `${entry.action}:${entry.status}`
        counts[key] = (counts[key] ?? 0) + 1
        return counts
      }, {}),
      { "create:201": 12, "update:200": 3 },
    )
    assert.deepEqual(first.after.formal, 20)
    assert.deepEqual(first.after.demo, 6)
    assert.equal(first.after.assets, 406)
    const imported = readLibraryFile(libraryPath)
    for (const id of [...A_SKILL_IDS, "power_surge", "guard", "weaken"]) {
      assert.equal(canonical(imported.assets.find((asset) => asset.id === id)), canonical(finalLibrary.assets.find((asset) => asset.id === id)))
    }

    const repeat = await applyExpansion({ ...options, apply: true })
    assert.equal(repeat.aborted, false)
    assert.equal(repeat.verification.ok, true, repeat.verification.problems.join("; "))
    assert.equal(repeat.applied.length, 0)
    assert.equal(repeat.plan.every((action) => action.action === "skip"), true)
    assert.equal(summarizeLibrary(readLibraryFile(libraryPath)).assets, 406)

    // 冲突拒写：他人改动了一个新技能，整批拒绝且文件保持原样。
    const conflicted = clone(imported)
    conflicted.assets.find((asset) => asset.id === "cross_slash").power = 999
    writeFileSync(libraryPath, JSON.stringify(conflicted, null, 1) + "\n")
    const beforeConflict = readFileSync(libraryPath, "utf8")
    const refused = await applyExpansion({ ...options, apply: true })
    assert.equal(refused.aborted, true)
    assert.equal(refused.applied.length, 0)
    assert.equal(refused.conflicts.some((entry) => entry.id === "cross_slash"), true)
    assert.equal(readFileSync(libraryPath, "utf8"), beforeConflict)

    // 安全回退：恢复 final 内容后执行回退，仍保留 20 正式 / 6 演示与全部 ID，只清空职业归属。
    writeFileSync(libraryPath, JSON.stringify(imported, null, 1) + "\n")
    const retired = await applyExpansion({ ...options, mode: "retire", apply: true })
    assert.equal(retired.aborted, false)
    assert.equal(retired.verification.ok, true, retired.verification.problems.join("; "))
    assert.equal(retired.applied.length, 15)
    assert.equal(retired.applied.every((entry) => entry.status === 200), true)
    assert.equal(retired.after.formal, 20)
    assert.equal(retired.after.demo, 6)
    assert.equal(retired.after.assets, 406)
    const afterRetire = readLibraryFile(libraryPath)
    for (const id of [...A_SKILL_IDS, "power_surge", "guard", "weaken"]) {
      const asset = afterRetire.assets.find((entry) => entry.id === id)
      assert.ok(asset, `${id} 被删除`)
      assert.equal(asset.skillId, id === "power_surge" ? "powerSurge" : id)
      assert.deepEqual(asset.professionIds, [])
      assert.deepEqual(asset.tags, ["未分配职业"])
    }
    assert.equal(archiveSkillTable(afterRetire).skills.length, 20)
    const retireRepeat = await applyExpansion({ ...options, mode: "retire", apply: true })
    assert.equal(retireRepeat.applied.length, 0)
    assert.equal(retireRepeat.plan.every((action) => action.action === "skip"), true)

    // 回退态可原地恢复 A 批（12 新技能 + 3 旧技能从回退态 update 回最终态），再执行一次净增 0。
    const restored = await applyExpansion({ ...options, apply: true })
    assert.equal(restored.aborted, false)
    assert.equal(restored.verification.ok, true, restored.verification.problems.join("; "))
    assert.equal(restored.applied.length, 15)
    assert.equal(restored.applied.every((entry) => entry.action === "update" && entry.status === 200), true)
    assert.equal(restored.after.formal, 20)
    assert.equal(restored.after.demo, 6)
    assert.equal(restored.after.assets, 406)
    const repeatedRestore = await applyExpansion({ ...options, apply: true })
    assert.equal(repeatedRestore.applied.length, 0)
    assert.equal(repeatedRestore.plan.every((action) => action.action === "skip"), true)

    // B 批：A-only 406 上增量 12 项，A 与基线模拟投影保持不变。
    const optionsB = { ...options, stage: "b" }
    const tablesBeforeB = buildSimulationTables(readLibraryFile(libraryPath))
    const bDryRun = await applyExpansion({ ...optionsB, apply: false })
    assert.equal(bDryRun.aborted, false)
    assert.equal(bDryRun.dryRun, true)
    assert.equal(bDryRun.plan.filter((action) => action.action === "create").length, 12)
    const bFirst = await applyExpansion({ ...optionsB, apply: true })
    assert.equal(bFirst.aborted, false)
    assert.equal(bFirst.verification.ok, true, bFirst.verification.problems.join("; "))
    assert.equal(bFirst.applied.length, 12)
    assert.equal(bFirst.applied.every((entry) => entry.action === "create" && entry.status === 201), true)
    assert.equal(bFirst.after.formal, 32)
    assert.equal(bFirst.after.demo, 6)
    assert.equal(bFirst.after.assets, 418)
    const afterB = readLibraryFile(libraryPath)
    for (const id of [...BASELINE_SKILL_IDS, ...A_SKILL_IDS, ...B_SKILL_IDS]) {
      assert.equal(canonical(afterB.assets.find((asset) => asset.id === id)), canonical(finalLibrary.assets.find((asset) => asset.id === id)), `${id} 内容应与最终库一致`)
    }
    const tablesAfterB = buildSimulationTables(afterB)
    assert.equal(canonical(tablesAfterB.base), canonical(tablesBeforeB.base))
    assert.equal(canonical(tablesAfterB.a), canonical(tablesBeforeB.a))
    assert.equal(canonical(tablesAfterB.b), canonical(archiveSkillTable(finalLibrary)))
    assert.equal(archiveSkillTable(afterB).skills.length, 32)

    const bRepeat = await applyExpansion({ ...optionsB, apply: true })
    assert.equal(bRepeat.aborted, false)
    assert.equal(bRepeat.verification.ok, true, bRepeat.verification.problems.join("; "))
    assert.equal(bRepeat.applied.length, 0)
    assert.equal(bRepeat.plan.length, 12)
    assert.equal(bRepeat.plan.every((action) => action.action === "skip"), true)
    assert.equal(summarizeLibrary(readLibraryFile(libraryPath)).assets, 418)

    // B 冲突拒写：他人改动一个 B 技能，整批拒绝且文件保持原样。
    const bConflicted = clone(afterB)
    bConflicted.assets.find((asset) => asset.id === "ground_smash").power = 999
    writeFileSync(libraryPath, JSON.stringify(bConflicted, null, 1) + "\n")
    const beforeBConflict = readFileSync(libraryPath, "utf8")
    const bRefused = await applyExpansion({ ...optionsB, apply: true })
    assert.equal(bRefused.aborted, true)
    assert.equal(bRefused.applied.length, 0)
    assert.equal(bRefused.conflicts.some((entry) => entry.id === "ground_smash"), true)
    assert.equal(readFileSync(libraryPath, "utf8"), beforeBConflict)

    // B 安全回退：保留 32 正式 / 6 演示与全部 ID，只清空 B 职业归属；A 不受影响。
    writeFileSync(libraryPath, JSON.stringify(afterB, null, 1) + "\n")
    const bRetired = await applyExpansion({ ...optionsB, mode: "retire", apply: true })
    assert.equal(bRetired.aborted, false)
    assert.equal(bRetired.verification.ok, true, bRetired.verification.problems.join("; "))
    assert.equal(bRetired.applied.length, 12)
    assert.equal(bRetired.applied.every((entry) => entry.action === "retire" && entry.status === 200), true)
    assert.equal(bRetired.after.formal, 32)
    assert.equal(bRetired.after.demo, 6)
    assert.equal(bRetired.after.assets, 418)
    const afterBRetire = readLibraryFile(libraryPath)
    for (const id of B_SKILL_IDS) {
      const asset = afterBRetire.assets.find((entry) => entry.id === id)
      assert.ok(asset, `${id} 被删除`)
      assert.equal(asset.skillId, id)
      assert.deepEqual(asset.professionIds, [])
      assert.deepEqual(asset.tags, ["未分配职业"])
    }
    for (const id of [...A_SKILL_IDS, "power_surge", "guard", "weaken"]) {
      assert.equal(canonical(afterBRetire.assets.find((asset) => asset.id === id)), canonical(finalLibrary.assets.find((asset) => asset.id === id)), `${id} 不应受 B 回退影响`)
    }
    assert.equal(archiveSkillTable(afterBRetire).skills.length, 32)
    const bRetireRepeat = await applyExpansion({ ...optionsB, mode: "retire", apply: true })
    assert.equal(bRetireRepeat.applied.length, 0)
    assert.equal(bRetireRepeat.plan.every((action) => action.action === "skip"), true)

    // 回退态原地恢复 B（12 项 update 回最终态），再执行一次净增 0。
    const bRestored = await applyExpansion({ ...optionsB, apply: true })
    assert.equal(bRestored.aborted, false)
    assert.equal(bRestored.verification.ok, true, bRestored.verification.problems.join("; "))
    assert.equal(bRestored.applied.length, 12)
    assert.equal(bRestored.applied.every((entry) => entry.action === "update" && entry.status === 200), true)
    assert.equal(bRestored.after.formal, 32)
    assert.equal(bRestored.after.demo, 6)
    assert.equal(bRestored.after.assets, 418)
    const afterBRestore = readLibraryFile(libraryPath)
    for (const id of B_SKILL_IDS) {
      assert.equal(canonical(afterBRestore.assets.find((asset) => asset.id === id)), canonical(finalLibrary.assets.find((asset) => asset.id === id)), `${id} 恢复后应与最终库一致`)
    }
    assert.equal(canonical(archiveSkillTable(afterBRestore)), canonical(archiveSkillTable(finalLibrary)))
    const bRestoreRepeat = await applyExpansion({ ...optionsB, apply: true })
    assert.equal(bRestoreRepeat.applied.length, 0)
    assert.equal(bRestoreRepeat.plan.every((action) => action.action === "skip"), true)

    // 双批同时回退后按批恢复（A 恢复时 B 仍为回退态，不误报完整态检查）。
    const mixedRetireA = await applyExpansion({ ...options, mode: "retire", apply: true })
    assert.equal(mixedRetireA.aborted, false)
    assert.equal(mixedRetireA.verification.ok, true, mixedRetireA.verification.problems.join("; "))
    assert.equal(mixedRetireA.applied.length, 15)
    const mixedRetireB = await applyExpansion({ ...optionsB, mode: "retire", apply: true })
    assert.equal(mixedRetireB.aborted, false)
    assert.equal(mixedRetireB.verification.ok, true, mixedRetireB.verification.problems.join("; "))
    assert.equal(mixedRetireB.applied.length, 12)
    const mixedAfterRetire = readLibraryFile(libraryPath)
    assert.equal(mixedAfterRetire.assets.length, 418)
    assert.equal(archiveSkillTable(mixedAfterRetire).skills.length, 32)
    for (const id of [...A_SKILL_IDS, ...B_SKILL_IDS, "power_surge", "guard", "weaken"]) {
      const asset = mixedAfterRetire.assets.find((entry) => entry.id === id)
      assert.ok(asset, `${id} 在双批回退后应保留`)
      assert.deepEqual(asset.professionIds, [])
      assert.deepEqual(asset.tags, ["未分配职业"])
    }
    const mixedRestoreA = await applyExpansion({ ...options, apply: true })
    assert.equal(mixedRestoreA.aborted, false)
    assert.equal(mixedRestoreA.verification.ok, true, mixedRestoreA.verification.problems.join("; "))
    assert.equal(mixedRestoreA.applied.length, 15)
    const mixedRestoreB = await applyExpansion({ ...optionsB, apply: true })
    assert.equal(mixedRestoreB.aborted, false)
    assert.equal(mixedRestoreB.verification.ok, true, mixedRestoreB.verification.problems.join("; "))
    assert.equal(mixedRestoreB.applied.length, 12)
    const mixedRestored = readLibraryFile(libraryPath)
    const oldAssetIds = { powerSurge: "power_surge", guard: "guard", weaken: "weaken" }
    for (const id of [...BASELINE_SKILL_IDS, ...A_SKILL_IDS, ...B_SKILL_IDS]) {
      const assetId = oldAssetIds[id] ?? id
      const expected = finalLibrary.assets.find((asset) => asset.id === assetId)
      const actual = mixedRestored.assets.find((asset) => asset.id === assetId)
      if (oldAssetIds[id]) {
        assert.deepEqual(actual.professionIds, expected.professionIds, `${id} 恢复后职业`)
        assert.deepEqual(actual.tags, expected.tags, `${id} 恢复后标签`)
      } else {
        assert.equal(canonical(actual), canonical(expected), `${id} 恢复后应与最终库一致`)
      }
    }
  } finally {
    await rm(studio.directory, { recursive: true, force: true })
  }
})

test("CLI：回退前保存唯一完整源副本，--library 指向源副本可恢复 A/B，回退态同路径作为源会失败", async () => {
  const finalLibrary = historicalLibrary()
  const baseline = deriveBaselineLibrary(finalLibrary)
  const studio = await createTempProject()
  try {
    const projectLibraryPath = join(studio.assetsRoot, studio.projectId, "library.json")
    mkdirSync(join(studio.assetsRoot, studio.projectId), { recursive: true })
    writeFileSync(projectLibraryPath, JSON.stringify(baseline, null, 1) + "\n")
    const fullSourcePath = join(studio.directory, "full-final-source.json")
    writeFileSync(fullSourcePath, JSON.stringify(finalLibrary, null, 2) + "\n")
    const backupDir = join(studio.directory, "source-copies")
    const sharedArgs = [
      "--project-id", studio.projectId,
      "--database", studio.database,
      "--assets-root", studio.assetsRoot,
      "--releases-root", studio.releasesRoot,
    ]
    const run = (command, stage, extra = [], library = fullSourcePath) => spawnSync(
      process.execPath,
      [TOOL_PATH, command, "--stage", stage, "--library", library, ...sharedArgs, ...extra],
      { encoding: "utf8" },
    )
    const parse = (result) => {
      assert.equal(result.status, 0, result.stderr || result.stdout)
      return JSON.parse(result.stdout)
    }

    // tables 输出只显示路径和数量，不打印整张模拟表。
    const tablesOut = join(studio.directory, "tables")
    const tablesResult = spawnSync(
      process.execPath,
      [TOOL_PATH, "tables", "--library", fullSourcePath, "--out", tablesOut],
      { encoding: "utf8" },
    )
    assert.equal(tablesResult.status, 0, tablesResult.stderr)
    const tablesJson = JSON.parse(tablesResult.stdout)
    assert.equal(tablesJson.base, 8)
    assert.equal(tablesJson.a, 20)
    assert.equal(tablesJson.b, 32)
    assert.equal(tablesJson.written.base, join(tablesOut, "base.json"))
    assert.equal(tablesJson.written.a, join(tablesOut, "a.json"))
    assert.equal(tablesJson.written.b, join(tablesOut, "b.json"))
    assert.equal(Object.hasOwn(tablesJson, "tables"), false)
    assert.equal(tablesResult.stdout.includes('"skills"'), false)

    const applyA = parse(run("apply", "a", ["--apply"]))
    assert.equal(applyA.applied.length, 15)
    assert.equal(summarizeLibrary(readLibraryFile(projectLibraryPath)).formal, 20)
    const repeatA = parse(run("apply", "a", ["--apply"]))
    assert.equal(repeatA.applied.length, 0)

    const applyB = parse(run("apply", "b", ["--apply"]))
    assert.equal(applyB.applied.length, 12)
    assert.equal(summarizeLibrary(readLibraryFile(projectLibraryPath)).assets, 418)

    // 回退 B：工具先保存完整最终态源副本到唯一新路径。
    const retireB = parse(run("retire", "b", ["--apply", "--backup-dir", backupDir]))
    assert.equal(retireB.applied.length, 12)
    const sourceCopyB = retireB.sourceCopy
    assert.ok(sourceCopyB)
    assert.notEqual(sourceCopyB, fullSourcePath)
    assert.notEqual(sourceCopyB, projectLibraryPath)
    assert.equal(canonical(readLibraryFile(sourceCopyB)), canonical(finalLibrary))
    const retiredBLibrary = readLibraryFile(projectLibraryPath)

    // 同路径回退态作为恢复源：明确失败，且不改动目标库。
    const samePathB = run("apply", "b", ["--apply"], projectLibraryPath)
    assert.notEqual(samePathB.status, 0)
    assert.match(samePathB.stderr, /回退态/)
    assert.match(samePathB.stderr, /--library/)
    assert.equal(canonical(readLibraryFile(projectLibraryPath)), canonical(retiredBLibrary))

    const restoreB = parse(run("apply", "b", ["--apply"], sourceCopyB))
    assert.equal(restoreB.applied.length, 12)
    const repeatRestoreB = parse(run("apply", "b", ["--apply"], sourceCopyB))
    assert.equal(repeatRestoreB.applied.length, 0)
    assert.equal(summarizeLibrary(readLibraryFile(projectLibraryPath)).formal, 32)

    // 回退 A：另一个唯一新路径的完整源副本；同路径恢复失败，指向源副本恢复成功。
    const retireA = parse(run("retire", "a", ["--apply", "--backup-dir", backupDir]))
    assert.equal(retireA.applied.length, 15)
    const sourceCopyA = retireA.sourceCopy
    assert.ok(sourceCopyA)
    assert.notEqual(sourceCopyA, sourceCopyB)
    const retiredALibrary = readLibraryFile(projectLibraryPath)
    const samePathA = run("apply", "a", ["--apply"], projectLibraryPath)
    assert.notEqual(samePathA.status, 0)
    assert.match(samePathA.stderr, /回退态/)
    assert.match(samePathA.stderr, /--library/)
    assert.equal(canonical(readLibraryFile(projectLibraryPath)), canonical(retiredALibrary))

    const restoreA = parse(run("apply", "a", ["--apply"], sourceCopyA))
    assert.equal(restoreA.applied.length, 15)
    const repeatRestoreA = parse(run("apply", "a", ["--apply"], sourceCopyA))
    assert.equal(repeatRestoreA.applied.length, 0)
    const restoredLibrary = readLibraryFile(projectLibraryPath)
    assert.equal(canonical(archiveSkillTable(restoredLibrary)), canonical(archiveSkillTable(finalLibrary)))
  } finally {
    await rm(studio.directory, { recursive: true, force: true })
  }
})
