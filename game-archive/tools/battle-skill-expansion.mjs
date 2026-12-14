#!/usr/bin/env node
// battle-skill-expansion.mjs — 战棋职业技能扩充 A/B 批的模拟表生成、按 ID 增量导入与保留存档 ID 的回退。
// 技能数值只存在于真实素材库；本工具只维护 ID / 职业归属清单，不重复保存数值。
import { once } from "node:events"
import { createHash, randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import professions from "../../game/data/professions.json" with { type: "json" }
import { createApp } from "../server/app.mjs"
import { validateAssetDescriptor } from "../server/assets.mjs"
import { archiveSkillTable, validateBattleSkill } from "../shared/battle_skill.mjs"
import { isSkillIconId } from "../shared/skill_icons.mjs"
import { FX_EFFECT_IDS, PREEXISTING_FX_EFFECT_IDS, SKILL_FX_BINDINGS } from "./pixelfx-skill-import.mjs"

export const PROJECT_ID = "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"
export const BASELINE_SKILL_IDS = ["fireball", "smite", "heal", "blizzard", "powerSurge", "guard", "weaken", "haste"]
export const A_SKILL_IDS = [
  "piercing_arrow", "cross_slash", "shield_bash", "blood_cleave", "venom_blade", "piercing_thrust",
  "driving_blow", "armor_break", "diving_strike", "flame_meteor", "mass_heal", "soul_drain",
]
export const B_SKILL_IDS = [
  "venom_arrow", "whirlwind_slash", "ground_smash", "earth_cleave", "throat_cut", "spear_sweep",
  "brave_heart", "stagger_blow", "wing_sweep", "thunderclap", "healing_bloom", "holy_judgment",
]
export const A_SKILL_CLASSES = {
  piercing_arrow: "archer", cross_slash: "swordsman", shield_bash: "knight", blood_cleave: "berserker",
  venom_blade: "assassin", piercing_thrust: "lancer", driving_blow: "recruitKnight", armor_break: "soldier",
  diving_strike: "pegasusKnight", flame_meteor: "mage", mass_heal: "priest", soul_drain: "bishop",
}
export const B_SKILL_CLASSES = {
  venom_arrow: "archer", whirlwind_slash: "swordsman", ground_smash: "knight", earth_cleave: "berserker",
  throat_cut: "assassin", spear_sweep: "lancer", brave_heart: "recruitKnight", stagger_blow: "soldier",
  wing_sweep: "pegasusKnight", thunderclap: "mage", healing_bloom: "priest", holy_judgment: "bishop",
}
export const A_OLD_UPDATES = [
  { assetId: "power_surge", skillId: "powerSurge", professionIds: ["swordsman", "berserker"] },
  { assetId: "guard", skillId: "guard", professionIds: ["knight", "soldier"] },
  { assetId: "weaken", skillId: "weaken", professionIds: ["mage", "bishop"] },
]

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const CLASS_NAMES = Object.fromEntries(professions.professions.map((entry) => [entry.id, entry.name]))
const UNASSIGNED_TAG = "未分配职业"
const PROJECT_TAG = "职业技能"
const PHASE_DESC_IDS = ["piercing_arrow", "armor_break", "ground_smash"]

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

export function defaultLibraryPath(repoRoot = REPO_ROOT, projectId = PROJECT_ID) {
  return join(repoRoot, "game-archive", "game_data", "assets", projectId, "library.json")
}

export function readLibraryFile(path) {
  return JSON.parse(readFileSync(path, "utf8"))
}

export function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex")
}

export function summarizeLibrary(library) {
  const skills = library.assets.filter((asset) => asset.kind === "skill")
  const formal = skills.filter((asset) => asset.skillId)
  const demo = skills.filter((asset) => !asset.skillId)
  const effects = library.assets.filter((asset) => asset.kind === "effect")
  return {
    version: library.version,
    updated_ms: library.updated_ms,
    assets: library.assets.length,
    formal: formal.length,
    demo: demo.length,
    effects: effects.length,
    fxEffects: effects.filter((asset) => FX_EFFECT_IDS.includes(asset.id)).length,
    formalIds: formal.map((asset) => asset.skillId),
    demoIds: demo.map((asset) => asset.id),
  }
}

function tableFrom(skills) {
  return { skills, defaultSkill: skills.some((skill) => skill.id === "fireball") ? "fireball" : (skills[0]?.id ?? "") }
}

/**
 * 从真实素材库投影出基线（8）/ A 批（20）/ B 批（32）三张模拟表。
 * 数值全部来自传入的素材库；base 去掉 A/B 新技能并还原 3 项旧技能的未分配职业状态。
 * B 批尚未完整落库时 b 为 null，并给出缺失 ID。
 */
export function buildSimulationTables(library) {
  const table = archiveSkillTable(library)
  if (!table) throw new Error("素材库没有正式技能，无法生成模拟表")
  const byId = new Map()
  for (const skill of table.skills) {
    if (byId.has(skill.id)) throw new Error(`正式技能 ID 重复: ${skill.id}`)
    byId.set(skill.id, skill)
  }
  const missing = (ids) => ids.filter((id) => !byId.has(id))
  const missingBase = missing(BASELINE_SKILL_IDS)
  if (missingBase.length) throw new Error(`素材库缺少基线技能: ${missingBase.join(", ")}`)
  const baseline = BASELINE_SKILL_IDS.map((id) => clone(byId.get(id)))
  const oldSkillIds = new Set(A_OLD_UPDATES.map((entry) => entry.skillId))
  for (const skill of baseline) {
    if (oldSkillIds.has(skill.id)) skill.professionIds = []
  }
  const missingA = missing(A_SKILL_IDS)
  if (missingA.length) throw new Error(`素材库缺少 A 批技能: ${missingA.join(", ")}`)
  const aSkills = [...BASELINE_SKILL_IDS, ...A_SKILL_IDS].map((id) => clone(byId.get(id)))
  const missingB = missing(B_SKILL_IDS)
  const b = missingB.length
    ? null
    : tableFrom([...BASELINE_SKILL_IDS, ...A_SKILL_IDS, ...B_SKILL_IDS].map((id) => clone(byId.get(id))))
  return { base: tableFrom(baseline), a: tableFrom(aSkills), b, bMissing: missingB }
}

/** 把模拟表写到输出目录；b 缺失时不写 b.json，避免误生成不完整的 B 表。 */
export function writeSimulationTables(library, outDir) {
  const tables = buildSimulationTables(library)
  mkdirSync(outDir, { recursive: true })
  const written = {}
  for (const name of ["base", "a"]) {
    const path = join(outDir, `${name}.json`)
    writeFileSync(path, JSON.stringify(tables[name], null, 2) + "\n")
    written[name] = path
  }
  if (tables.b) {
    const path = join(outDir, "b.json")
    writeFileSync(path, JSON.stringify(tables.b, null, 2) + "\n")
    written.b = path
  }
  return { ...written, tables }
}

/**
 * 从带 FX 的绑定库派生无 FX 历史夹具：移除 23 个新增 effect，并清除 24 个新增技能上的
 * effectId/effectParams 关联；保留旧 6 个 effect 与其余素材（含职业归属）。
 */
export function deriveNoFxLibrary(library) {
  const newFxIds = new Set(FX_EFFECT_IDS)
  const boundSkillIds = new Set(SKILL_FX_BINDINGS.map((binding) => binding.skillId))
  const historical = clone(library)
  historical.assets = historical.assets.filter((asset) => !(asset.kind === "effect" && newFxIds.has(asset.id)))
  for (const asset of historical.assets) {
    if (asset.kind !== "skill") continue
    if (!boundSkillIds.has(asset.id) && !(typeof asset.effectId === "string" && newFxIds.has(asset.effectId))) continue
    delete asset.effectId
    delete asset.effectParams
  }
  return historical
}

/** 从真实库还原基线素材库（用于隔离测试/模拟）：移除 A/B 新技能与新增 FX，并清空 3 项旧技能的职业归属。 */
export function deriveBaselineLibrary(finalLibrary) {
  const removed = new Set([...A_SKILL_IDS, ...B_SKILL_IDS])
  const baseline = deriveNoFxLibrary(finalLibrary)
  baseline.assets = baseline.assets.filter((asset) => !(asset.kind === "skill" && removed.has(asset.id)))
  for (const update of A_OLD_UPDATES) {
    const asset = baseline.assets.find((entry) => entry.id === update.assetId)
    if (!asset) throw new Error(`素材库缺少旧技能 ${update.assetId}`)
    asset.professionIds = []
    asset.tags = [UNASSIGNED_TAG]
  }
  return baseline
}

function validateDescriptors(finalLibrary, ids) {
  const byId = new Map(finalLibrary.assets.map((asset) => [asset.id, asset]))
  return ids.map((id) => {
    const asset = byId.get(id)
    if (!asset || asset.kind !== "skill") throw new Error(`素材库缺少技能素材 ${id}`)
    const skillError = validateBattleSkill(asset)
    if (skillError) throw new Error(`技能校验失败 ${id}: ${skillError.path} ${skillError.error}`)
    const assetError = validateAssetDescriptor(asset)
    if (assetError) throw new Error(`素材校验失败 ${id}: ${JSON.stringify(assetError)}`)
    if (!isSkillIconId(asset.iconId)) throw new Error(`技能 ${id} 的图标不是官方图标: ${asset.iconId}`)
    return clone(asset)
  })
}

/** 回退态：保留全部数值/ID/图标，只清空职业归属。 */
function retiredDescriptor(desired) {
  const retired = clone(desired)
  retired.professionIds = []
  retired.tags = [UNASSIGNED_TAG]
  return retired
}

function stageManifest(stage) {
  if (stage === "a") return { newIds: A_SKILL_IDS, classes: A_SKILL_CLASSES, oldUpdates: A_OLD_UPDATES }
  if (stage === "b") return { newIds: B_SKILL_IDS, classes: B_SKILL_CLASSES, oldUpdates: [] }
  throw new Error(`未知批次 ${stage}（支持 a / b）`)
}

/**
 * 回退态源库（职业归属已清空）不能当作最终态源，否则 planImport 会把“全部 skip”误当成功。
 */
function assertFinalSource(finalLibrary, stage) {
  const { newIds, oldUpdates } = stageManifest(stage)
  const byId = new Map(finalLibrary.assets.map((asset) => [asset.id, asset]))
  for (const id of [...newIds, ...oldUpdates.map((entry) => entry.assetId)]) {
    const asset = byId.get(id)
    if (!asset || asset.kind !== "skill") throw new Error(`源库缺少 ${stage} 批技能 ${id}`)
    const cleared = !Array.isArray(asset.professionIds) || asset.professionIds.length === 0
    const unassigned = Array.isArray(asset.tags) && asset.tags.includes(UNASSIGNED_TAG)
    if (cleared || unassigned) {
      throw new Error(
        `源库 ${stage} 批技能 ${id} 已清空职业归属（回退态），不能作为最终态源；` +
        "请用 --library 指向回退前保存的完整源副本",
      )
    }
  }
  const fxProblems = skillFxProblems(finalLibrary)
  if (fxProblems.length > 0) throw new Error(`源库特效引用不完整: ${fxProblems[0]}`)
}

/** 目标库缺少技能所引用的特效（或特效没有图集）时拒绝写入，避免悬空引用。 */
function targetEffectProblem(descriptor, targetById) {
  if (!descriptor || descriptor.effectId === undefined || descriptor.effectId === null || descriptor.effectId === "") return null
  const referenced = targetById.get(descriptor.effectId)
  if (!referenced) return `目标库缺少特效 ${descriptor.effectId}，拒绝写入悬空引用`
  if (referenced.kind !== "effect") return `目标库 ${descriptor.effectId} 不是 effect 素材，拒绝写入悬空引用`
  if (typeof referenced.effect?.pngBase64 !== "string" || referenced.effect.pngBase64 === "") {
    return `目标库特效 ${descriptor.effectId} 缺少动画图集，拒绝写入悬空引用`
  }
  return null
}

/** 回退前把完整最终态源库写到唯一新路径，避免后续恢复到已被清空的目标库。 */
function saveFinalSourceCopy(finalLibrary, { stage, backupDir }) {
  const directory = backupDir
    ? resolve(backupDir)
    : join(REPO_ROOT, ".tmp", "skill-expansion", "source-copies")
  mkdirSync(directory, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const path = join(directory, `library.final.${stage}.${stamp}-${randomUUID()}.json`)
  writeFileSync(path, JSON.stringify(finalLibrary, null, 2) + "\n", { flag: "wx" })
  return path
}

/**
 * 按 ID 增量计划：目标缺少才 create，已与最终库一致则 skip，旧技能只允许 baseline→最终两态。
 * 任一项冲突则整批拒写（aborted=true），不会破坏目标库其他素材。
 */
export function planImport(finalLibrary, targetLibrary, { stage = "a" } = {}) {
  const { newIds, oldUpdates } = stageManifest(stage)
  assertFinalSource(finalLibrary, stage)
  const desiredNew = validateDescriptors(finalLibrary, newIds)
  const desiredOld = oldUpdates.map((update) => {
    const [asset] = validateDescriptors(finalLibrary, [update.assetId])
    if (asset.skillId !== update.skillId) throw new Error(`旧技能 ${update.assetId} 的实战 ID 与清单不一致`)
    return { update, desired: asset }
  })
  const targetById = new Map(targetLibrary.assets.map((asset) => [asset.id, asset]))
  const actions = []
  const conflicts = []
  const pushConflict = (id, reason, extra = {}) => {
    conflicts.push({ id, reason, ...extra })
    actions.push({ id, action: "conflict", reason })
  }

  for (const descriptor of desiredNew) {
    const fxProblem = targetEffectProblem(descriptor, targetById)
    if (fxProblem) {
      pushConflict(descriptor.id, fxProblem)
      continue
    }
    const occupant = targetLibrary.assets.find((asset) => asset.skillId === descriptor.skillId && asset.id !== descriptor.id)
    if (occupant) {
      pushConflict(descriptor.id, `实战 ID ${descriptor.skillId} 已被素材 ${occupant.id} 占用`)
      continue
    }
    const existing = targetById.get(descriptor.id)
    if (!existing) {
      actions.push({ id: descriptor.id, action: "create", descriptor })
    } else if (existing.kind === "skill" && canonical(existing) === canonical(descriptor)) {
      actions.push({ id: descriptor.id, action: "skip", descriptor })
    } else if (existing.kind === "skill" && canonical(existing) === canonical(retiredDescriptor(descriptor))) {
      // 只允许从本工具产生的回退态恢复职业归属，其余差异一律冲突。
      actions.push({ id: descriptor.id, action: "update", descriptor })
    } else {
      pushConflict(descriptor.id, "ID 已存在且内容与最终库不同", { existing, desired: descriptor })
    }
  }

  for (const { update, desired } of desiredOld) {
    const fxProblem = targetEffectProblem(desired, targetById)
    if (fxProblem) {
      pushConflict(update.assetId, fxProblem)
      continue
    }
    const baseline = clone(desired)
    baseline.professionIds = []
    baseline.tags = [UNASSIGNED_TAG]
    const existing = targetById.get(update.assetId)
    if (!existing) {
      pushConflict(update.assetId, "旧技能在目标库缺失", { desired })
      continue
    }
    if (canonical(existing) === canonical(desired)) {
      actions.push({ id: update.assetId, action: "skip", descriptor: desired })
    } else if (canonical(existing) === canonical(baseline)) {
      actions.push({ id: update.assetId, action: "update", descriptor: desired })
    } else {
      pushConflict(update.assetId, "旧技能既非基线态也非最终态（可能被他人修改）", { existing, desired })
    }
  }

  return { stage, aborted: conflicts.length > 0, conflicts, actions }
}

/**
 * 安全回退计划：绝不删除素材。只清空 A/B 新技能与 3 项旧技能的职业归属（保留 id/skillId/图标/数值），
 * 让已进入存档或显式快照的实战 ID 仍可加载，只是不再自动授予给新单位。
 */
export function planRetire(finalLibrary, targetLibrary, { stage = "a" } = {}) {
  const { newIds, oldUpdates } = stageManifest(stage)
  assertFinalSource(finalLibrary, stage)
  const desiredNew = validateDescriptors(finalLibrary, newIds)
  const desiredOld = oldUpdates.map((update) => {
    const [asset] = validateDescriptors(finalLibrary, [update.assetId])
    return { update, desired: asset }
  })
  const targetById = new Map(targetLibrary.assets.map((asset) => [asset.id, asset]))
  const actions = []
  const conflicts = []

  const handle = (id, finalDescriptor, action) => {
    const fxProblem = targetEffectProblem(finalDescriptor, targetById)
    if (fxProblem) {
      conflicts.push({ id, reason: fxProblem })
      actions.push({ id, action: "conflict", reason: fxProblem })
      return
    }
    const retired = retiredDescriptor(finalDescriptor)
    const existing = targetById.get(id)
    if (!existing) {
      conflicts.push({ id, reason: "目标库缺少该技能，无法保留其存档 ID" })
      actions.push({ id, action: "conflict", reason: "目标库缺少该技能，无法保留其存档 ID" })
      return
    }
    if (canonical(existing) === canonical(retired)) {
      actions.push({ id, action: "skip", descriptor: retired })
    } else if (canonical(existing) === canonical(finalDescriptor)) {
      actions.push({ id, action, descriptor: retired })
    } else {
      conflicts.push({ id, reason: "技能与最终库不一致，拒绝覆盖", existing, desired: retired })
      actions.push({ id, action: "conflict", reason: "技能与最终库不一致，拒绝覆盖" })
    }
  }

  for (const descriptor of desiredNew) handle(descriptor.id, descriptor, "retire")
  for (const { update, desired } of desiredOld) handle(update.assetId, desired, "restore-old")
  return { stage, aborted: conflicts.length > 0, conflicts, actions }
}

/** B 批 12 项是否已完整出现在正式技能 ID 列表中。 */
export function isBComplete(summary) {
  return B_SKILL_IDS.every((id) => summary.formalIds.includes(id))
}

function expectedProblems(summary) {
  const problems = []
  const bComplete = isBComplete(summary)
  const oldFxCount = PREEXISTING_FX_EFFECT_IDS.length
  const allFxCount = oldFxCount + FX_EFFECT_IDS.length
  const noFx = summary.effects === oldFxCount && summary.fxEffects === 0
  const fxComplete = summary.effects === allFxCount && summary.fxEffects === FX_EFFECT_IDS.length
  const expectedFormal = bComplete ? 32 : 20
  let expectedAssets
  if (noFx) {
    expectedAssets = bComplete ? 418 : 406
  } else if (fxComplete) {
    expectedAssets = (bComplete ? 418 : 406) + FX_EFFECT_IDS.length
  } else {
    problems.push(`特效素材状态不完整（总 ${summary.effects} / 新增 ${summary.fxEffects}），应为 6/0 或 29/23`)
    expectedAssets = (bComplete ? 418 : 406) + (summary.fxEffects ?? 0)
  }
  if (summary.formal !== expectedFormal) problems.push(`正式技能数 ${summary.formal} != ${expectedFormal}`)
  if (summary.demo !== 6) problems.push(`演示技能数 ${summary.demo} != 6`)
  if (summary.assets !== expectedAssets) problems.push(`素材总数 ${summary.assets} != ${expectedAssets}`)
  return problems
}

/** 旧 6 特效存在性、技能 effectId 引用完整性，以及出现新增 FX 时的 24 技能→23 特效绑定一致性。 */
function skillFxProblems(library) {
  const problems = []
  const effectById = new Map(library.assets.filter((asset) => asset.kind === "effect").map((asset) => [asset.id, asset]))
  for (const id of PREEXISTING_FX_EFFECT_IDS) {
    if (!effectById.has(id)) problems.push(`缺少旧特效 ${id}`)
  }
  let referencesNewFx = false
  for (const asset of library.assets) {
    if (asset.kind !== "skill" || typeof asset.effectId !== "string" || asset.effectId === "") continue
    if (!effectById.has(asset.effectId)) problems.push(`${asset.id} 引用不存在的特效 ${asset.effectId}`)
    if (FX_EFFECT_IDS.includes(asset.effectId)) referencesNewFx = true
  }
  const hasNewFx = referencesNewFx || FX_EFFECT_IDS.some((id) => effectById.has(id))
  if (!hasNewFx) return problems
  for (const id of FX_EFFECT_IDS) {
    if (!effectById.has(id)) problems.push(`缺少新增特效 ${id}`)
  }
  const skillById = new Map(library.assets.filter((asset) => asset.kind === "skill").map((asset) => [asset.id, asset]))
  for (const binding of SKILL_FX_BINDINGS) {
    const asset = skillById.get(binding.skillId)
    // A-only（或仅 A 已绑定的带 FX 库）尚无 B 技能；是否缺技能由正式清单/数量检查负责。
    if (!asset) continue
    if (asset.effectId !== binding.effectId) problems.push(`${binding.skillId} 应绑定特效 ${binding.effectId}`)
    if (canonical(asset.effectParams ?? null) !== canonical(binding.effectParams ?? null)) {
      problems.push(`${binding.skillId} 的 effectParams 与绑定清单不一致`)
    }
  }
  return problems
}

/**
 * 检查真实素材库落库结果：支持 A-only（20 正式 / 406 素材 / 无 B）与 B-complete（32 正式 / 418 素材）。
 * 校验正式技能 ID 清单、职业归属与标签、共享校验、官方图标不重复、三阶段描述。
 */
export function checkExpansionLibrary(library) {
  const summary = summarizeLibrary(library)
  const problems = expectedProblems(summary)
  for (const problem of skillFxProblems(library)) {
    if (!problems.includes(problem)) problems.push(problem)
  }
  const bComplete = isBComplete(summary)
  const bPresent = B_SKILL_IDS.filter((id) => summary.formalIds.includes(id))
  if (bPresent.length > 0 && !bComplete) {
    problems.push(`B 批不完整，缺少 ${B_SKILL_IDS.filter((id) => !summary.formalIds.includes(id)).join(", ")}`)
  }
  const assetsById = new Map(library.assets.map((asset) => [asset.id, asset]))
  const formal = library.assets.filter((asset) => asset.kind === "skill" && asset.skillId)
  const expectedFormal = new Set([...BASELINE_SKILL_IDS, ...A_SKILL_IDS, ...(bComplete ? B_SKILL_IDS : [])])
  for (const id of expectedFormal) {
    if (!summary.formalIds.includes(id)) problems.push(`缺少正式技能 ${id}`)
  }
  for (const id of summary.formalIds) {
    if (!expectedFormal.has(id)) problems.push(`出现清单外的正式技能 ${id}`)
  }
  if (new Set(summary.formalIds).size !== summary.formalIds.length) problems.push("正式技能实战 ID 不唯一")
  if (new Set(library.assets.map((asset) => asset.id)).size !== library.assets.length) problems.push("素材 ID 不唯一")
  const classes = bComplete ? { ...A_SKILL_CLASSES, ...B_SKILL_CLASSES } : A_SKILL_CLASSES
  for (const [id, classId] of Object.entries(classes)) {
    const asset = assetsById.get(id)
    if (!asset) continue
    if (asset.kind !== "skill" || asset.skillId !== id) problems.push(`${id} 的 kind/skillId 不匹配`)
    if (canonical(asset.professionIds) !== canonical([classId])) problems.push(`${id} 的职业应为 [${classId}]`)
    if (canonical(asset.tags) !== canonical([PROJECT_TAG, CLASS_NAMES[classId]])) problems.push(`${id} 的 tags 不正确`)
    const skillError = validateBattleSkill(asset)
    if (skillError) problems.push(`${id} 技能校验失败: ${skillError.path} ${skillError.error}`)
    const assetError = validateAssetDescriptor(asset)
    if (assetError) problems.push(`${id} 素材校验失败: ${JSON.stringify(assetError)}`)
  }
  for (const update of A_OLD_UPDATES) {
    const asset = assetsById.get(update.assetId)
    if (!asset) { problems.push(`缺少旧技能 ${update.assetId}`); continue }
    if (asset.skillId !== update.skillId) problems.push(`${update.assetId} 的实战 ID 应为 ${update.skillId}`)
    if (canonical(asset.professionIds) !== canonical(update.professionIds)) {
      problems.push(`${update.assetId} 的职业应为 ${update.professionIds.join(",")}`)
    }
    const expectedTags = [PROJECT_TAG, ...update.professionIds.map((classId) => CLASS_NAMES[classId])]
    if (canonical(asset.tags) !== canonical(expectedTags)) problems.push(`${update.assetId} 的 tags 不正确`)
  }
  const iconOwners = new Map()
  for (const asset of formal) {
    if (!Array.isArray(asset.professionIds) || asset.professionIds.length === 0) problems.push(`正式技能 ${asset.id} 未分配职业`)
    if (Array.isArray(asset.tags) && asset.tags.includes(UNASSIGNED_TAG)) problems.push(`正式技能 ${asset.id} 仍带未分配职业标签`)
    if (!isSkillIconId(asset.iconId)) {
      problems.push(`${asset.id} 图标 ${asset.iconId} 不在官方图标表`)
    } else if (iconOwners.has(asset.iconId)) {
      problems.push(`正式技能图标 ${asset.iconId} 被 ${iconOwners.get(asset.iconId)} 与 ${asset.id} 重复使用`)
    } else {
      iconOwners.set(asset.iconId, asset.id)
    }
  }
  const phaseIds = bComplete ? PHASE_DESC_IDS : PHASE_DESC_IDS.filter((id) => id !== "ground_smash")
  for (const id of phaseIds) {
    const desc = assetsById.get(id)?.desc ?? ""
    if (!desc.includes("3 阶段")) problems.push(`${id} 描述应写“3 阶段”`)
    if (desc.includes("3 回合")) problems.push(`${id} 描述不应写“3 回合”`)
  }
  return { ok: problems.length === 0, problems, summary, batch: bComplete ? "b" : "a" }
}

async function request(baseUrl, method, path, body) {
  const response = await fetch(baseUrl + path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let json
  try { json = JSON.parse(text) } catch { json = { raw: text } }
  return { status: response.status, body: json }
}

/**
 * 通过素材服务正常保存流程执行增量导入或安全回退（默认 dry-run，apply=true 才写入）。
 * releasesRoot 不传时使用临时目录，因此不会在目标项目产生真实发布或改写 live。
 */
export async function applyExpansion({
  finalLibrary,
  projectId = PROJECT_ID,
  stage = "a",
  mode = "import",
  database,
  assetsRoot,
  releasesRoot,
  backupDir,
  apply = false,
}) {
  if (!database) throw new Error("需要 database 路径")
  const tempReleases = await mkdtemp(join(tmpdir(), "battle-skill-expansion-"))
  const server = createApp({ database, assetsRoot, releasesRoot: releasesRoot ?? tempReleases }).listen(0, "127.0.0.1")
  await once(server, "listening")
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  try {
    const beforeResponse = await request(baseUrl, "GET", `/api/v1/projects/${projectId}/assets`)
    if (beforeResponse.status !== 200) throw new Error(`读取目标素材库失败 ${beforeResponse.status}: ${JSON.stringify(beforeResponse.body)}`)
    const beforeLibrary = beforeResponse.body.library
    const plan = mode === "retire"
      ? planRetire(finalLibrary, beforeLibrary, { stage })
      : planImport(finalLibrary, beforeLibrary, { stage })
    const beforeSummary = summarizeLibrary(beforeLibrary)
    const report = {
      projectId, stage, mode, dryRun: !apply, aborted: plan.aborted, conflicts: plan.conflicts,
      before: beforeSummary, plan: plan.actions.map((action) => ({ id: action.id, action: action.action })),
      applied: [], verification: { ok: true, problems: [] },
    }
    if (plan.aborted || !apply) return report

    if (mode === "retire") {
      report.sourceCopy = saveFinalSourceCopy(finalLibrary, { stage, backupDir })
    }

    for (const action of plan.actions) {
      if (action.action === "skip") continue
      if (!["create", "update", "retire", "restore-old"].includes(action.action)) {
        throw new Error(`未预期的写入动作 ${action.action}（${action.id}）`)
      }
      const response = await request(baseUrl, "PUT", `/api/v1/projects/${projectId}/assets/${encodeURIComponent(action.id)}`, action.descriptor)
      const expected = action.action === "create" ? 201 : 200
      report.applied.push({ id: action.id, action: action.action, status: response.status })
      if (response.status !== expected) throw new Error(`PUT ${action.id} 失败 ${response.status}: ${JSON.stringify(response.body)}`)
    }

    const afterResponse = await request(baseUrl, "GET", `/api/v1/projects/${projectId}/assets`)
    if (afterResponse.status !== 200) throw new Error(`回读目标素材库失败 ${afterResponse.status}`)
    const afterLibrary = afterResponse.body.library
    const afterSummary = summarizeLibrary(afterLibrary)
    const problems = []
    const afterById = new Map(afterLibrary.assets.map((asset) => [asset.id, asset]))
    const touched = plan.actions.filter((action) => action.action !== "skip")
    for (const action of touched) {
      const written = afterById.get(action.id)
      if (!written || canonical(written) !== canonical(action.descriptor)) problems.push(`${action.id} 回读与计划不一致`)
    }
    for (const problem of skillFxProblems(afterLibrary)) if (!problems.includes(problem)) problems.push(problem)
    if (mode === "import") {
      const created = plan.actions.filter((action) => action.action === "create").length
      if (afterLibrary.assets.length !== beforeLibrary.assets.length + created) problems.push("素材总数与新增数不符")
      if (afterSummary.formal !== beforeSummary.formal + created) problems.push("正式技能数与新增数不符")
      if (afterSummary.demo !== beforeSummary.demo) problems.push("演示技能数量被改动")
      problems.push(...expectedProblems(afterSummary))
      // 完整态（两批都已授予职业）时做全量清单检查；若另一批处于本工具产生的回退态，
      // 只在写入回读（上方 touched 比对）与数量上验收，允许之后按批恢复而不误报。
      const hasRetiredFormal = afterLibrary.assets.some((asset) =>
        asset.kind === "skill" && asset.skillId
        && Array.isArray(asset.professionIds) && asset.professionIds.length === 0)
      if (!hasRetiredFormal) {
        const check = checkExpansionLibrary(afterLibrary)
        for (const problem of check.problems) if (!problems.includes(problem)) problems.push(problem)
      }
      const demoTouched = beforeSummary.demoIds.some((id) => !afterById.has(id))
      if (demoTouched) problems.push("演示技能被移除")
    } else {
      if (afterLibrary.assets.length !== beforeLibrary.assets.length) problems.push("回退不得删除素材")
      if (afterSummary.formal !== beforeSummary.formal) problems.push("回退改变了正式技能数量")
      if (afterSummary.demo !== beforeSummary.demo) problems.push("回退改变了演示技能数量")
      for (const action of plan.actions) {
        if (action.action === "conflict") continue
        const still = afterById.get(action.id)
        if (!still || still.skillId === undefined) problems.push(`${action.id} 未保留实战 ID`)
        if (still && !(Array.isArray(still.professionIds) && still.professionIds.length === 0)) problems.push(`${action.id} 仍自动授予职业`)
      }
    }
    report.after = afterSummary
    report.verification = { ok: problems.length === 0, problems }
    return report
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose))
    await rm(tempReleases, { recursive: true, force: true })
  }
}

function parseArgs(argv) {
  const [command = "help", ...rest] = argv
  const options = { positionals: [] }
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index]
    if (arg === "--apply" || arg === "--help") {
      options[arg.slice(2)] = true
    } else if (arg.startsWith("--")) {
      options[arg.slice(2)] = rest[++index]
    } else {
      options.positionals.push(arg)
    }
  }
  return { command, options }
}

function usage() {
  return `用法:
  node game-archive/tools/battle-skill-expansion.mjs check [--library <file>]
  node game-archive/tools/battle-skill-expansion.mjs tables [--library <file>] [--out <dir>]
  node game-archive/tools/battle-skill-expansion.mjs apply --stage a|b [--library <file>] [--apply] [--database <file>] [--assets-root <dir>] [--releases-root <dir>]
  node game-archive/tools/battle-skill-expansion.mjs retire --stage a|b [--library <file>] [--apply] [--backup-dir <dir>] [--database <file>] [--assets-root <dir>] [--releases-root <dir>]
默认读取真实素材库（${PROJECT_ID}）；apply/retire 默认 dry-run，加 --apply 才走素材服务 PUT；releasesRoot 缺省为临时目录。
retire --apply 会在写入前把 --library 指向的完整最终态源库另存为唯一新路径的完整源副本（输出 sourceCopy）；
恢复必须用 --library 指向该完整源副本，不能用已回退的目标库。源批已清空时会明确报错失败。`
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2))
  const libraryPath = options.library ? resolve(options.library) : defaultLibraryPath()
  if (command === "help" || options.help) {
    console.log(usage())
    return
  }
  if (!existsSync(libraryPath)) throw new Error(`素材库不存在: ${libraryPath}`)
  const library = readLibraryFile(libraryPath)
  if (command === "check") {
    const result = checkExpansionLibrary(library)
    console.log(JSON.stringify({ library: libraryPath, sha256: sha256File(libraryPath), ...result }, null, 2))
    if (!result.ok) process.exitCode = 1
    return
  }
  if (command === "tables") {
    const outDir = options.out ? resolve(options.out) : join(REPO_ROOT, ".tmp", "skill-expansion")
    const result = writeSimulationTables(library, outDir)
    const written = { base: result.base, a: result.a }
    if (result.b) written.b = result.b
    console.log(JSON.stringify({
      outDir, base: result.tables.base.skills.length, a: result.tables.a.skills.length,
      b: result.tables.b ? result.tables.b.skills.length : "skipped",
      bMissing: result.tables.bMissing, written,
    }, null, 2))
    return
  }
  if (command === "apply" || command === "retire") {
    const database = resolve(options.database ?? join(REPO_ROOT, "game-archive", "game_data", "projects.json"))
    const assetsRoot = options["assets-root"] ? resolve(options["assets-root"]) : join(REPO_ROOT, "game-archive", "game_data", "assets")
    const releasesRoot = options["releases-root"] ? resolve(options["releases-root"]) : undefined
    const report = await applyExpansion({
      finalLibrary: library,
      projectId: options["project-id"] ?? PROJECT_ID,
      stage: options.stage ?? "a",
      mode: command === "retire" ? "retire" : "import",
      database, assetsRoot, releasesRoot,
      backupDir: options["backup-dir"] ? resolve(options["backup-dir"]) : undefined,
      apply: Boolean(options.apply),
    })
    console.log(JSON.stringify(report, null, 2))
    if (report.aborted || !report.verification.ok) process.exitCode = 1
    return
  }
  throw new Error(`未知命令 ${command}\n${usage()}`)
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntry) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
