#!/usr/bin/env node
// pixelfx-skill-import.mjs — 先把缺失的 23 个烘焙 PixelFX 特效幂等创建到素材库，再绑定 24 个正式技能。
// 只创建清单内缺失的 effect、只更新既有正式技能的顶层 effectId / effectParams；不创建技能/演示素材，不改动已有素材内容；冲突时整批拒写。
import { once } from "node:events"
import { createHash, randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { createApp } from "../server/app.mjs"
import { validateAssetDescriptor } from "../server/assets.mjs"
import { validateEffectParams } from "../shared/pixel_effect.mjs"

export const PROJECT_ID = "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"

/** 已有旧特效 ID；新绑定不得与之重名，也不得改写它们的载荷。 */
export const PREEXISTING_FX_EFFECT_IDS = [
  "fx_flame_pillar", "fx_frost_nova", "fx_heal", "fx_lightning_strike", "fx_shield_block", "fx_sword_slash",
]

/**
 * 24 项技能 → 23 个烘焙效果的绑定清单（plans/2026-12-15-battle-skill-expansion.md §6）。
 * eventType 是该技能在战斗结算中触发的飘字卡点：damage / heal / status。
 * 盾击源为 impacts/shield-block，但复用旧 fx_shield_block 会带入 status 时间轴，故新 ID 为 fx_shield_bash。
 */
export const SKILL_FX_BINDINGS = [
  { skillId: "piercing_arrow", batch: "a", className: "archer", source: "impacts/crit-hit", effectId: "fx_crit_hit", eventType: "damage", effectParams: { boardScale: 0.85, particleDensity: 8 } },
  { skillId: "cross_slash", batch: "a", className: "swordsman", source: "melee/double-slash", effectId: "fx_double_slash", eventType: "damage", effectParams: { boardScale: 0.95, particleDensity: 12, color: "#ffd6c2" } },
  { skillId: "shield_bash", batch: "a", className: "knight", source: "impacts/shield-block", effectId: "fx_shield_bash", eventType: "damage", effectParams: { boardScale: 0.9, particleDensity: 10, color: "#ffd9a0" } },
  { skillId: "blood_cleave", batch: "a", className: "berserker", source: "melee/scythe-reap", effectId: "fx_scythe_reap", eventType: "damage", effectParams: { color: "#c83246", particleDensity: 16 } },
  { skillId: "venom_blade", batch: "a", className: "assassin", source: "melee/dagger-flurry", effectId: "fx_dagger_flurry", eventType: "damage", effectParams: { color: "#5fd35a", particleDensity: 10 } },
  { skillId: "piercing_thrust", batch: "a", className: "lancer", source: "melee/thrust", effectId: "fx_thrust", eventType: "damage", effectParams: { color: "#8fd4ff", boardScale: 1.0, particleDensity: 10 } },
  { skillId: "driving_blow", batch: "a", className: "recruitKnight", source: "impacts/blunt-hit", effectId: "fx_blunt_hit", eventType: "damage", effectParams: { color: "#ffd27a", boardScale: 1.05, particleDensity: 14 } },
  { skillId: "armor_break", batch: "a", className: "soldier", source: "melee/thrust", effectId: "fx_thrust", eventType: "damage", effectParams: { color: "#ffb347", boardScale: 0.9, particleDensity: 12 } },
  { skillId: "diving_strike", batch: "a", className: "pegasusKnight", source: "impacts/heavy-landing", effectId: "fx_heavy_landing", eventType: "damage", effectParams: { color: "#9ff0e8", boardScale: 1.0, particleDensity: 12 } },
  { skillId: "flame_meteor", batch: "a", className: "mage", source: "fire/meteor", effectId: "fx_meteor", eventType: "damage", effectParams: { color: "#ff8a3d", boardScale: 1.25, particleDensity: 24 } },
  { skillId: "mass_heal", batch: "a", className: "priest", source: "holy/heal-aoe", effectId: "fx_heal_aoe", eventType: "heal", effectParams: { color: "#8dffb8", boardScale: 1.15, particleDensity: 18 } },
  { skillId: "soul_drain", batch: "a", className: "bishop", source: "shadow/life-steal", effectId: "fx_life_steal", eventType: "damage", effectParams: { color: "#b46cff", boardScale: 0.95, particleDensity: 16 } },
  { skillId: "venom_arrow", batch: "b", className: "archer", source: "nature/acid-splash", effectId: "fx_acid_splash", eventType: "damage", effectParams: { color: "#66d95c", boardScale: 0.85, particleDensity: 10 } },
  { skillId: "whirlwind_slash", batch: "b", className: "swordsman", source: "melee/spin-slash", effectId: "fx_spin_slash", eventType: "damage", effectParams: { boardScale: 1.05, particleDensity: 14 } },
  { skillId: "ground_smash", batch: "b", className: "knight", source: "impacts/ground-slam", effectId: "fx_ground_slam", eventType: "damage", effectParams: { color: "#ffc766", boardScale: 1.2, particleDensity: 20 } },
  { skillId: "earth_cleave", batch: "b", className: "berserker", source: "melee/heavy-cleave", effectId: "fx_heavy_cleave", eventType: "damage", effectParams: { color: "#e0a458", boardScale: 1.05, particleDensity: 14 } },
  { skillId: "throat_cut", batch: "b", className: "assassin", source: "shadow/shadowstep-execution", effectId: "fx_shadowstep_execution", eventType: "damage", effectParams: { color: "#a66bff", boardScale: 0.85, particleDensity: 8 } },
  { skillId: "spear_sweep", batch: "b", className: "lancer", source: "melee/spear-sweep", effectId: "fx_spear_sweep", eventType: "damage", effectParams: { boardScale: 1.0, particleDensity: 12 } },
  { skillId: "brave_heart", batch: "b", className: "recruitKnight", source: "arcane/aura-burst", effectId: "fx_aura_burst", eventType: "status", effectParams: { color: "#ffd870", boardScale: 0.9, particleDensity: 10 } },
  { skillId: "stagger_blow", batch: "b", className: "soldier", source: "impacts/hit-spark", effectId: "fx_hit_spark", eventType: "damage", effectParams: { color: "#ffe39a", boardScale: 0.85, particleDensity: 8 } },
  { skillId: "wing_sweep", batch: "b", className: "pegasusKnight", source: "holy/feather-burst", effectId: "fx_feather_burst", eventType: "damage", effectParams: { color: "#d8f3ff", boardScale: 1.0, particleDensity: 12 } },
  { skillId: "thunderclap", batch: "b", className: "mage", source: "lightning/thunderclap", effectId: "fx_thunderclap", eventType: "damage", effectParams: { color: "#9ee7ff", boardScale: 1.1, particleDensity: 18 } },
  { skillId: "healing_bloom", batch: "b", className: "priest", source: "nature/healing-bloom", effectId: "fx_healing_bloom", eventType: "heal", effectParams: { color: "#9dffb0", boardScale: 0.9, particleDensity: 12 } },
  { skillId: "holy_judgment", batch: "b", className: "bishop", source: "holy/grand-cross", effectId: "fx_grand_cross", eventType: "damage", effectParams: { color: "#ffe082", boardScale: 1.15, particleDensity: 18 } },
]

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const FX_EVENT_TYPES = new Set(["damage", "heal", "status"])

export const FX_EFFECT_IDS = [...new Set(SKILL_FX_BINDINGS.map((binding) => binding.effectId))]

function clone(value) {
  return structuredClone(value)
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]))
  }
  return value
}

/** 结构相等（忽略对象键顺序）。 */
export function canonical(value) {
  return JSON.stringify(sortKeys(value))
}

function derivedEffectIdForSource(source) {
  const prefix = "fx_"
  return prefix + source.split("/").at(-1).replaceAll("-", "_")
}

function collectEffectSpecs(bindings) {
  if (!Array.isArray(bindings) || bindings.length === 0) throw new Error("绑定清单不能为空")
  const specs = new Map()
  const seenSkills = new Set()
  for (const binding of bindings) {
    if (!binding || typeof binding.skillId !== "string" || !binding.skillId) throw new Error("绑定项缺少 skillId")
    if (seenSkills.has(binding.skillId)) throw new Error(`技能 ${binding.skillId} 在绑定清单中重复`)
    seenSkills.add(binding.skillId)
    if (typeof binding.source !== "string" || !binding.source) throw new Error(`技能 ${binding.skillId} 缺少 source`)
    if (!FX_EVENT_TYPES.has(binding.eventType)) throw new Error(`技能 ${binding.skillId} 的卡点事件类型无效: ${binding.eventType}`)
    const derived = derivedEffectIdForSource(binding.source)
    const expected = binding.skillId === "shield_bash" ? "fx_shield_bash" : derived
    if (binding.effectId !== expected) {
      throw new Error(`技能 ${binding.skillId} 的 effectId ${binding.effectId} 应为 ${expected}`)
    }
    if (PREEXISTING_FX_EFFECT_IDS.includes(binding.effectId)) {
      throw new Error(`技能 ${binding.skillId} 的 effectId ${binding.effectId} 与已有旧特效重名`)
    }
    const paramsError = validateEffectParams(binding.effectParams)
    if (paramsError) throw new Error(`技能 ${binding.skillId} 的 effectParams 无效: ${paramsError}`)
    const previous = specs.get(binding.effectId)
    if (previous && (previous.source !== binding.source || previous.eventType !== binding.eventType)) {
      throw new Error(`共享 effectId ${binding.effectId} 的来源或卡点类型不一致`)
    }
    specs.set(binding.effectId, { source: binding.source, eventType: binding.eventType })
  }
  return specs
}

// 模块装载即自检映射表，避免漂移：24 技能、23 共享效果。
if (SKILL_FX_BINDINGS.length !== 24 || FX_EFFECT_IDS.length !== 23) {
  throw new Error(`绑定清单应为 24 技能共享 23 效果，实际 ${SKILL_FX_BINDINGS.length} / ${FX_EFFECT_IDS.length}`)
}
collectEffectSpecs(SKILL_FX_BINDINGS)

function fixtureProblem(descriptor, effectId, spec) {
  if (!descriptor || typeof descriptor !== "object" || Array.isArray(descriptor)) return "描述符必须是对象"
  if (descriptor.kind !== "effect") return "kind 必须为 effect"
  if (descriptor.id !== effectId) return `id 应为 ${effectId}`
  const assetError = validateAssetDescriptor(descriptor)
  if (assetError) return `素材校验失败 ${JSON.stringify(assetError)}`
  const effect = descriptor.effect
  if (!effect || typeof effect !== "object") return "缺少完整 effect 载荷"
  if (effect.source !== spec.source) return `来源 ${effect.source ?? "(缺失)"} 应为 ${spec.source}`
  const events = Array.isArray(effect.events) ? effect.events : []
  if (events.length === 0) return "缺少卡点事件"
  const bad = events.find((event) => event?.type !== spec.eventType)
  if (bad) {
    return `卡点事件类型应为 ${spec.eventType}，实际包含 ${[...new Set(events.map((event) => event?.type))].join(",")}`
  }
  return null
}

/**
 * 读取并校验烘焙目录中的 23 个 effect 描述符（文件名为 <effectId>.json）。
 * 只读取清单里的效果；任何文件缺失、来源不符或卡点类型不符都直接报错。
 */
export function loadFxFixtures(fxDir, bindings = SKILL_FX_BINDINGS) {
  if (!fxDir) throw new Error("需要 fxDir")
  const resolvedDir = resolve(fxDir)
  if (!existsSync(resolvedDir)) throw new Error(`烘焙特效目录不存在: ${resolvedDir}`)
  const specs = collectEffectSpecs(bindings)
  const byEffect = new Map()
  for (const [effectId, spec] of specs) {
    const filePath = join(resolvedDir, `${effectId}.json`)
    if (!existsSync(filePath)) throw new Error(`缺少烘焙特效夹具 ${effectId}.json（${filePath}）`)
    let descriptor
    try {
      descriptor = JSON.parse(readFileSync(filePath, "utf8"))
    } catch (error) {
      throw new Error(`烘焙特效夹具 ${effectId}.json 不是合法 JSON: ${error.message}`)
    }
    const problem = fixtureProblem(descriptor, effectId, spec)
    if (problem) throw new Error(`烘焙特效夹具 ${effectId}.json 校验失败: ${problem}`)
    byEffect.set(effectId, descriptor)
  }
  return { fxDir: resolvedDir, byEffect, effectCount: byEffect.size }
}

function targetEffectProblem(targetAsset, effectId, fixture, spec) {
  if (!targetAsset) return `目标特效 ${effectId} 不存在`
  if (targetAsset.kind !== "effect") return `目标素材 ${effectId} 不是 effect`
  const assetError = validateAssetDescriptor(targetAsset)
  if (assetError) return `目标特效 ${effectId} 校验失败 ${JSON.stringify(assetError)}`
  const effect = targetAsset.effect
  if (!effect || typeof effect.pngBase64 !== "string" || effect.pngBase64 === "") {
    return `目标特效 ${effectId} 缺少动画图集`
  }
  if (effect.source !== spec.source) return `目标特效 ${effectId} 的来源 ${effect.source ?? "(缺失)"} 应为 ${spec.source}`
  const events = Array.isArray(effect.events) ? effect.events : []
  if (events.length === 0) return `目标特效 ${effectId} 缺少卡点事件`
  if (events.some((event) => event?.type !== spec.eventType)) {
    return `目标特效 ${effectId} 的卡点事件类型应为 ${spec.eventType}`
  }
  if (canonical(effect) !== canonical(fixture.effect)) {
    return `目标特效 ${effectId} 载荷与烘焙夹具不一致`
  }
  return null
}

function summarizePlan(plan) {
  return plan.actions.map((action) => {
    if (action.action === "create") {
      return { id: action.id, target: "effect", action: "create" }
    }
    if (action.action === "update") {
      return { id: action.id, target: "skill", action: "update", effectId: action.effectId, effectParams: action.effectParams }
    }
    if (action.action === "conflict") return { id: action.id, target: action.target, action: "conflict", reason: action.reason }
    if (action.target === "effect") return { id: action.id, target: "effect", action: "skip" }
    return { id: action.id, target: "skill", action: "skip", effectId: action.effectId }
  })
}

export function summarizeSkillFxLibrary(library, bindings = SKILL_FX_BINDINGS) {
  const assets = Array.isArray(library?.assets) ? library.assets : []
  const skills = assets.filter((asset) => asset.kind === "skill")
  const formal = skills.filter((asset) => asset.skillId)
  const demo = skills.filter((asset) => !asset.skillId)
  const byId = new Map(assets.map((asset) => [asset.id, asset]))
  let boundTargets = 0
  let completeTargets = 0
  for (const binding of bindings) {
    const skill = byId.get(binding.skillId)
    if (skill?.effectId === binding.effectId) {
      boundTargets += 1
      if (canonical(skill.effectParams ?? null) === canonical(binding.effectParams ?? null)) completeTargets += 1
    }
  }
  return {
    assets: assets.length,
    formal: formal.length,
    demo: demo.length,
    effects: assets.filter((asset) => asset.kind === "effect").length,
    boundTargets,
    completeTargets,
  }
}

/**
 * 计算绑定计划：缺失的 23 个目标特效先 create，已存在且与夹具一致的 effect skip；
 * 再绑定清单中的 24 个既有正式技能（一致的 skip）。任何冲突整批拒写，包括不创建任何特效。
 */
export function planSkillFxBindings({ library, fixtures, bindings = SKILL_FX_BINDINGS }) {
  if (!library || !Array.isArray(library.assets)) throw new Error("目标素材库缺少 assets 数组")
  const fixturesById = fixtures?.byEffect instanceof Map ? fixtures.byEffect : fixtures
  if (!fixturesById || typeof fixturesById.get !== "function") throw new Error("缺少特效夹具映射")
  const specs = collectEffectSpecs(bindings)
  const targetById = new Map(library.assets.map((asset) => [asset.id, asset]))
  const actions = []
  const conflicts = []
  const pushConflict = (id, target, reason) => {
    conflicts.push({ id, target, reason })
    actions.push({ id, target, action: "conflict", reason })
  }
  const effectProblems = new Map()
  for (const [effectId, spec] of specs) {
    const fixture = fixturesById.get(effectId)
    if (!fixture) throw new Error(`缺少特效夹具 ${effectId}`)
    const problem = fixtureProblem(fixture, effectId, spec)
    if (problem) throw new Error(`烘焙特效夹具 ${effectId} 校验失败: ${problem}`)
    const targetAsset = targetById.get(effectId)
    if (!targetAsset) {
      const descriptorError = validateAssetDescriptor(fixture)
      if (descriptorError) {
        const reason = `烘焙特效夹具 ${effectId} 校验失败 ${JSON.stringify(descriptorError)}`
        effectProblems.set(effectId, reason)
        pushConflict(effectId, "effect", reason)
        continue
      }
      actions.push({ id: effectId, target: "effect", action: "create", descriptor: clone(fixture), effectId })
      continue
    }
    const targetProblem = targetEffectProblem(targetAsset, effectId, fixture, spec)
    if (targetProblem) {
      effectProblems.set(effectId, targetProblem)
      pushConflict(effectId, "effect", targetProblem)
      continue
    }
    actions.push({ id: effectId, target: "effect", action: "skip" })
  }
  for (const binding of bindings) {
    const skill = targetById.get(binding.skillId)
    if (!skill) {
      pushConflict(binding.skillId, "skill", "目标库缺少该正式技能")
      continue
    }
    if (skill.kind !== "skill") {
      pushConflict(binding.skillId, "skill", `目标素材 ${binding.skillId} 不是 skill`)
      continue
    }
    if (skill.skillId !== binding.skillId) {
      pushConflict(binding.skillId, "skill", `目标技能 skillId 为 ${skill.skillId ?? "(缺失)"}，应为 ${binding.skillId}`)
      continue
    }
    if (Array.isArray(skill.tags) && skill.tags.includes("demo")) {
      pushConflict(binding.skillId, "skill", "目标技能带 demo 标签，拒绝绑定")
      continue
    }
    const effectProblem = effectProblems.get(binding.effectId)
    if (effectProblem) {
      pushConflict(binding.skillId, "skill", effectProblem)
      continue
    }
    const desiredParams = binding.effectParams
    const existingEffectId = skill.effectId
    if (existingEffectId === undefined || existingEffectId === null || existingEffectId === "") {
      const hasParams = Object.hasOwn(skill, "effectParams") && skill.effectParams !== undefined
      if (hasParams) {
        pushConflict(binding.skillId, "skill", "技能已有 effectParams 但没有 effectId，拒绝覆盖")
        continue
      }
      const descriptor = clone(skill)
      descriptor.effectId = binding.effectId
      if (desiredParams !== undefined) descriptor.effectParams = clone(desiredParams)
      const descriptorError = validateAssetDescriptor(descriptor)
      if (descriptorError) {
        pushConflict(binding.skillId, "skill", `更新后素材校验失败 ${JSON.stringify(descriptorError)}`)
        continue
      }
      actions.push({
        id: binding.skillId,
        target: "skill",
        action: "update",
        descriptor,
        effectId: binding.effectId,
        effectParams: desiredParams === undefined ? undefined : clone(desiredParams),
      })
      continue
    }
    if (existingEffectId !== binding.effectId) {
      pushConflict(binding.skillId, "skill", `已有 effectId ${existingEffectId}，与期望 ${binding.effectId} 冲突`)
      continue
    }
    const hasParams = Object.hasOwn(skill, "effectParams") && skill.effectParams !== undefined
    const desiredHasParams = desiredParams !== undefined
    if (!desiredHasParams && hasParams) {
      pushConflict(binding.skillId, "skill", "技能已有 effectParams，但清单未指定参数")
      continue
    }
    if (desiredHasParams && !hasParams) {
      pushConflict(binding.skillId, "skill", "技能已有 effectId 但缺少 effectParams")
      continue
    }
    if (desiredHasParams && canonical(skill.effectParams) !== canonical(desiredParams)) {
      pushConflict(binding.skillId, "skill", "技能已有 effectParams 与清单不一致")
      continue
    }
    actions.push({ id: binding.skillId, target: "skill", action: "skip", effectId: binding.effectId })
  }
  return { aborted: conflicts.length > 0, conflicts, actions }
}

function backupTargetLibrary(library, { backupDir } = {}) {
  const directory = backupDir ? resolve(backupDir) : join(REPO_ROOT, ".tmp", "skill-fx", "backups")
  mkdirSync(directory, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const path = join(directory, `library.before-fx-binding.${stamp}-${randomUUID()}.json`)
  const body = JSON.stringify(library, null, 2) + "\n"
  writeFileSync(path, body, { flag: "wx" })
  return { path, sha256: createHash("sha256").update(body).digest("hex") }
}

function verifyBindingResult({ beforeLibrary, afterLibrary, plan, fixtures, bindings }) {
  const problems = []
  const beforeSummary = summarizeSkillFxLibrary(beforeLibrary, bindings)
  const afterSummary = summarizeSkillFxLibrary(afterLibrary, bindings)
  const createdActions = plan.actions.filter((action) => action.action === "create")
  const updatedActions = plan.actions.filter((action) => action.action === "update")
  const expectedAssets = beforeSummary.assets + createdActions.length
  const expectedEffects = beforeSummary.effects + createdActions.length
  if (afterSummary.assets !== expectedAssets) problems.push(`写入后 assets 数量变化: ${beforeSummary.assets} -> ${afterSummary.assets}，应为 ${expectedAssets}`)
  if (afterSummary.formal !== beforeSummary.formal) problems.push(`写入后 formal 数量变化: ${beforeSummary.formal} -> ${afterSummary.formal}`)
  if (afterSummary.demo !== beforeSummary.demo) problems.push(`写入后 demo 数量变化: ${beforeSummary.demo} -> ${afterSummary.demo}`)
  if (afterSummary.effects !== expectedEffects) problems.push(`写入后 effects 数量变化: ${beforeSummary.effects} -> ${afterSummary.effects}，应为 ${expectedEffects}`)
  if (afterSummary.completeTargets !== bindings.length) {
    problems.push(`写入后完整绑定目标 ${afterSummary.completeTargets} != ${bindings.length}`)
  }
  const beforeById = new Map(beforeLibrary.assets.map((asset) => [asset.id, asset]))
  const afterById = new Map(afterLibrary.assets.map((asset) => [asset.id, asset]))
  const touchedSkills = new Set(updatedActions.map((action) => action.id))
  const createdById = new Map(createdActions.map((action) => [action.id, action]))
  for (const action of updatedActions) {
    const written = afterById.get(action.id)
    if (!written || canonical(written) !== canonical(action.descriptor)) problems.push(`${action.id} 回读与计划不一致`)
  }
  for (const action of createdActions) {
    const written = afterById.get(action.id)
    if (!written) problems.push(`新建特效 ${action.id} 在写入后缺失`)
    else if (written.kind !== "effect" || canonical(written) !== canonical(action.descriptor)) {
      problems.push(`新建特效 ${action.id} 回读与烘焙夹具不一致`)
    }
  }
  for (const asset of beforeLibrary.assets) {
    const after = afterById.get(asset.id)
    if (!after) {
      problems.push(`素材 ${asset.id} 在写入后丢失`)
    } else if (!touchedSkills.has(asset.id) && canonical(after) !== canonical(asset)) {
      problems.push(`未绑定素材 ${asset.id} 被改动`)
    }
  }
  for (const asset of afterLibrary.assets) {
    if (!beforeById.has(asset.id) && !createdById.has(asset.id)) problems.push(`出现未预期新素材 ${asset.id}`)
  }
  const demoBefore = beforeLibrary.assets.filter((asset) => asset.kind === "skill" && !asset.skillId).map(canonical).sort()
  const demoAfter = afterLibrary.assets.filter((asset) => asset.kind === "skill" && !asset.skillId).map(canonical).sort()
  if (canonical(demoBefore) !== canonical(demoAfter)) problems.push("演示技能被改动")
  const fixturesById = fixtures.byEffect ?? fixtures
  const specs = collectEffectSpecs(bindings)
  for (const binding of bindings) {
    const skill = afterById.get(binding.skillId)
    if (
      !skill
      || skill.effectId !== binding.effectId
      || canonical(skill.effectParams ?? null) !== canonical(binding.effectParams ?? null)
    ) {
      problems.push(`${binding.skillId} 绑定结果不正确`)
      continue
    }
    const problem = targetEffectProblem(afterById.get(binding.effectId), binding.effectId, fixturesById.get(binding.effectId), specs.get(binding.effectId))
    if (problem) problems.push(problem)
  }
  return { ok: problems.length === 0, problems }
}

async function request(baseUrl, method, path, body) {
  const response = await fetch(baseUrl + path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = { raw: text }
  }
  return { status: response.status, body: json }
}

/**
 * 通过素材服务正常保存流程先创建缺失的 23 个 effect，再绑定 24 个正式技能（默认 dry-run，apply=true 才 PUT）。
 * 仅创建缺失 effect（201）并改动 24 个技能的顶层 effectId / effectParams（200）；releasesRoot 缺省为临时目录，不产生真实发布或 live 改动。
 * 有创建或更新时先备份目标库；任何冲突整批拒写；重入时一致项全部 skip、净增 0。
 */
export async function applySkillFxBindings({
  projectId = PROJECT_ID,
  fxDir,
  database,
  assetsRoot,
  releasesRoot,
  backupDir,
  apply = false,
  bindings = SKILL_FX_BINDINGS,
}) {
  if (!fxDir) throw new Error("需要 fxDir")
  if (!database) throw new Error("需要 database 路径")
  if (!assetsRoot) throw new Error("需要 assetsRoot 路径")
  const fixtures = loadFxFixtures(fxDir, bindings)
  const tempReleases = releasesRoot ? null : await mkdtemp(join(tmpdir(), "pixelfx-skill-import-"))
  const server = createApp({ database, assetsRoot, releasesRoot: releasesRoot ?? tempReleases }).listen(0, "127.0.0.1")
  await once(server, "listening")
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  try {
    const beforeResponse = await request(baseUrl, "GET", `/api/v1/projects/${projectId}/assets`)
    if (beforeResponse.status !== 200) throw new Error(`读取目标素材库失败 ${beforeResponse.status}: ${JSON.stringify(beforeResponse.body)}`)
    const beforeLibrary = beforeResponse.body.library
    const plan = planSkillFxBindings({ library: beforeLibrary, fixtures, bindings })
    const report = {
      projectId,
      fxDir: fixtures.fxDir,
      fxEffectCount: fixtures.effectCount,
      dryRun: !apply,
      aborted: plan.aborted,
      conflicts: plan.conflicts,
      before: summarizeSkillFxLibrary(beforeLibrary, bindings),
      plan: summarizePlan(plan),
      applied: [],
      backupPath: null,
      backupSha256: null,
      after: null,
      verification: {
        ok: !plan.aborted,
        problems: plan.aborted ? plan.conflicts.map((conflict) => `${conflict.id}: ${conflict.reason}`) : [],
      },
    }
    if (plan.aborted || !apply) return report

    const creates = plan.actions.filter((action) => action.action === "create")
    const updates = plan.actions.filter((action) => action.action === "update")
    const writeActions = [...creates, ...updates]
    if (writeActions.length > 0) {
      const backup = backupTargetLibrary(beforeLibrary, { backupDir })
      report.backupPath = backup.path
      report.backupSha256 = backup.sha256
      for (const action of writeActions) {
        const response = await request(baseUrl, "PUT", `/api/v1/projects/${projectId}/assets/${encodeURIComponent(action.id)}`, action.descriptor)
        report.applied.push({ id: action.id, target: action.target, action: action.action, status: response.status, effectId: action.effectId })
        const expectedStatus = action.action === "create" ? 201 : 200
        if (response.status !== expectedStatus) {
          throw new Error(`PUT ${action.id} 失败 ${response.status}: ${JSON.stringify(response.body)}`)
        }
      }
    }
    const afterResponse = await request(baseUrl, "GET", `/api/v1/projects/${projectId}/assets`)
    if (afterResponse.status !== 200) throw new Error(`回读目标素材库失败 ${afterResponse.status}`)
    const afterLibrary = afterResponse.body.library
    report.after = summarizeSkillFxLibrary(afterLibrary, bindings)
    report.verification = verifyBindingResult({ beforeLibrary, afterLibrary, plan, fixtures, bindings })
    return report
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose))
    if (tempReleases) await rm(tempReleases, { recursive: true, force: true })
  }
}

function parseArgs(argv) {
  const options = {}
  const booleanFlags = new Set(["apply", "dry-run", "help"])
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith("--")) throw new Error(`不支持的参数: ${arg}\n${usage()}`)
    let name = arg.slice(2)
    let value
    const equalsAt = name.indexOf("=")
    if (equalsAt >= 0) {
      value = name.slice(equalsAt + 1)
      name = name.slice(0, equalsAt)
    }
    if (booleanFlags.has(name)) {
      if (value !== undefined) throw new Error(`参数 --${name} 不接受取值`)
      options[name] = true
      continue
    }
    if (!["fx-dir", "project-id", "database", "assets-root", "releases-root", "backup-dir"].includes(name)) {
      throw new Error(`未知参数 --${name}\n${usage()}`)
    }
    if (value === undefined) {
      value = argv[index + 1]
      index += 1
    }
    if (!value || value.startsWith("--")) throw new Error(`参数 --${name} 缺少取值`)
    options[name] = value
  }
  if (options.apply && options["dry-run"]) throw new Error("--apply 与 --dry-run 不能同时使用")
  return options
}

function usage() {
  return `用法:
  node game-archive/tools/pixelfx-skill-import.mjs [--dry-run | --apply] [--fx-dir <dir>] [--project-id <uuid>]
    [--database <file>] [--assets-root <dir>] [--releases-root <dir>] [--backup-dir <dir>]
默认 dry-run 只读预演；--dry-run 显式预演；--apply 才通过素材服务 PUT 先创建缺失的 23 个 effect，再写 24 个正式技能。
--fx-dir 默认 .tmp/skill-fx，需含 23 个 <effectId>.json 标准 effect 描述符（来源与卡点事件类型须匹配）。
缺失的 effect 按夹具创建（201），已存在且载荷一致的跳过；再只更新 24 个正式技能的顶层 effectId / effectParams（200）。
不创建/修改演示技能，不覆盖已有不同载荷素材，不改其他素材，不产生真实发布。
--apply 且有创建或更新时先把目标库备份到 --backup-dir（默认 .tmp/skill-fx/backups）；冲突整批拒写；重入时全部 skip。
--project-id 默认 ${PROJECT_ID}；--database 默认 game-archive/game_data/projects.json；--assets-root 默认 game-archive/game_data/assets。`
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(usage())
    return
  }
  const fxDir = resolve(options["fx-dir"] ?? join(REPO_ROOT, ".tmp", "skill-fx"))
  const database = resolve(options.database ?? join(REPO_ROOT, "game-archive", "game_data", "projects.json"))
  const assetsRoot = options["assets-root"]
    ? resolve(options["assets-root"])
    : join(REPO_ROOT, "game-archive", "game_data", "assets")
  const releasesRoot = options["releases-root"] ? resolve(options["releases-root"]) : undefined
  const backupDir = options["backup-dir"]
    ? resolve(options["backup-dir"])
    : join(REPO_ROOT, ".tmp", "skill-fx", "backups")
  const report = await applySkillFxBindings({
    projectId: options["project-id"] ?? PROJECT_ID,
    fxDir,
    database,
    assetsRoot,
    releasesRoot,
    backupDir,
    apply: Boolean(options.apply),
  })
  console.log(JSON.stringify(report, null, 2))
  if (report.aborted || !report.verification.ok) process.exitCode = 1
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntry) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
