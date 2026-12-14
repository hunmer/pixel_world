// pixelfx-skill-import.test.mjs — 24 技能→23 特效绑定：映射校验、夹具校验、dry-run/备份/重入、冲突拒写与隔离验证。
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { createApp } from "../server/app.mjs"
import { archiveSkillTable } from "../shared/battle_skill.mjs"
import { validateEffectParams } from "../shared/pixel_effect.mjs"
import {
  A_SKILL_IDS, B_SKILL_IDS, BASELINE_SKILL_IDS, buildSimulationTables, canonical, defaultLibraryPath,
  deriveBaselineLibrary, planImport, planRetire, readLibraryFile,
} from "./battle-skill-expansion.mjs"
import {
  FX_EFFECT_IDS, PREEXISTING_FX_EFFECT_IDS, SKILL_FX_BINDINGS, applySkillFxBindings,
  loadFxFixtures, planSkillFxBindings, summarizeSkillFxLibrary,
} from "./pixelfx-skill-import.mjs"

const TOOL_PATH = fileURLToPath(new URL("./pixelfx-skill-import.mjs", import.meta.url))
const clone = (value) => structuredClone(value)
const bindingById = new Map(SKILL_FX_BINDINGS.map((binding) => [binding.skillId, binding]))
const sha256 = (text) => createHash("sha256").update(text).digest("hex")

function fakePngBase64(width, height) {
  const bytes = Buffer.alloc(24)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0)
  bytes.writeUInt32BE(13, 8)
  bytes.write("IHDR", 12, "ascii")
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes.toString("base64")
}

function makeFixtureDescriptor(binding) {
  const frameWidth = 16
  const frameHeight = 16
  const columns = 2
  const frameCount = 4
  return {
    id: binding.effectId,
    kind: "effect",
    name: `测试特效 ${binding.effectId}`,
    tags: ["pixelfx", "test"],
    effect: {
      version: 1,
      frameWidth,
      frameHeight,
      columns,
      frameCount,
      fps: 12,
      pivotX: 8,
      pivotY: 16,
      pngBase64: fakePngBase64(columns * frameWidth, Math.ceil(frameCount / columns) * frameHeight),
      source: binding.source,
      events: [{ type: binding.eventType, frame: 1 }, { type: binding.eventType, frame: 3 }],
    },
  }
}

function writeFixtureDir(dir) {
  const seen = new Set()
  for (const binding of SKILL_FX_BINDINGS) {
    if (seen.has(binding.effectId)) continue
    seen.add(binding.effectId)
    writeFileSync(
      join(dir, `${binding.effectId}.json`),
      JSON.stringify(makeFixtureDescriptor(binding), null, 2) + "\n",
    )
  }
  return dir
}

function withFxFixtureDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "pixelfx-skill-import-fx-"))
  try {
    writeFixtureDir(dir)
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** 真实库副本去掉本轮 23 个 effect 并清空 24 技能绑定，得到 418 素材（32 正式/6 演示/6 旧 effect）的原库投影。 */
function makeUnboundRealLibrary() {
  const library = clone(readLibraryFile(defaultLibraryPath()))
  library.assets = library.assets.filter((asset) => !FX_EFFECT_IDS.includes(asset.id))
  for (const binding of SKILL_FX_BINDINGS) {
    const skill = library.assets.find((asset) => asset.id === binding.skillId)
    assert.ok(skill, `真实库缺少技能 ${binding.skillId}`)
    delete skill.effectId
    delete skill.effectParams
  }
  return library
}

/** 原库投影 + 23 个已存在且与夹具一致的 effect（441 素材，用于验证幂等跳过与冲突）。 */
function makeTargetLibrary(fxDir) {
  const library = makeUnboundRealLibrary()
  const fixtures = loadFxFixtures(fxDir)
  for (const descriptor of fixtures.byEffect.values()) library.assets.push(clone(descriptor))
  return library
}

async function createTempProject() {
  const directory = await mkdtemp(join(tmpdir(), "pixelfx-skill-import-test-"))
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
      body: JSON.stringify({ name: "FX 技能绑定测试项目", description: "隔离临时项目" }),
    })
    assert.equal(response.status, 201)
    const projectId = (await response.json()).project.id
    return { directory, database, assetsRoot, releasesRoot, projectId }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

function seedLibrary(studio, library) {
  const libraryPath = join(studio.assetsRoot, studio.projectId, "library.json")
  mkdirSync(join(studio.assetsRoot, studio.projectId), { recursive: true })
  writeFileSync(libraryPath, JSON.stringify(library, null, 1) + "\n")
  return libraryPath
}

test("映射：24 技能共享 23 个 effectId，来源/卡点类型/参数有效且不碰旧特效与演示技能", () => {
  assert.equal(SKILL_FX_BINDINGS.length, 24)
  assert.equal(new Set(SKILL_FX_BINDINGS.map((binding) => binding.skillId)).size, 24)
  assert.deepEqual(
    SKILL_FX_BINDINGS.map((binding) => binding.skillId).sort(),
    [...A_SKILL_IDS, ...B_SKILL_IDS].sort(),
  )
  assert.equal(FX_EFFECT_IDS.length, 23)
  const byEffect = new Map()
  for (const binding of SKILL_FX_BINDINGS) {
    const list = byEffect.get(binding.effectId) ?? []
    list.push(binding.skillId)
    byEffect.set(binding.effectId, list)
    assert.equal(validateEffectParams(binding.effectParams), null)
    assert.equal(PREEXISTING_FX_EFFECT_IDS.includes(binding.effectId), false)
    assert.equal(binding.skillId.startsWith("demo_"), false)
    const derived = "fx_" + binding.source.split("/").at(-1).replaceAll("-", "_")
    const expected = binding.skillId === "shield_bash" ? "fx_shield_bash" : derived
    assert.equal(binding.effectId, expected)
  }
  assert.deepEqual(byEffect.get("fx_thrust").sort(), ["armor_break", "piercing_thrust"])
  assert.equal(bindingById.get("shield_bash").effectId, "fx_shield_bash")
  assert.equal(bindingById.get("shield_bash").source, "impacts/shield-block")
  assert.equal(bindingById.get("shield_bash").eventType, "damage")
  assert.equal(bindingById.get("brave_heart").eventType, "status")
  assert.equal(bindingById.get("mass_heal").eventType, "heal")
  assert.equal(bindingById.get("healing_bloom").eventType, "heal")
  assert.equal(SKILL_FX_BINDINGS.filter((binding) => binding.eventType === "damage").length, 21)
  assert.equal(SKILL_FX_BINDINGS.filter((binding) => binding.eventType === "heal").length, 2)
  assert.equal(SKILL_FX_BINDINGS.filter((binding) => binding.eventType === "status").length, 1)
})

test("夹具校验：缺失、来源不符、卡点类型不符或事件为空都拒绝", () => {
  const dir = mkdtempSync(join(tmpdir(), "pixelfx-skill-import-fixtures-"))
  try {
    writeFixtureDir(dir)
    const fixtures = loadFxFixtures(dir)
    assert.equal(fixtures.effectCount, 23)
    const file = join(dir, "fx_crit_hit.json")
    const good = JSON.parse(readFileSync(file, "utf8"))
    writeFileSync(file, JSON.stringify({ ...good, effect: { ...good.effect, source: "melee/thrust" } }))
    assert.throws(() => loadFxFixtures(dir), /来源.*应为 impacts\/crit-hit/)
    writeFileSync(file, JSON.stringify({ ...good, effect: { ...good.effect, events: [{ type: "heal", frame: 1 }] } }))
    assert.throws(() => loadFxFixtures(dir), /卡点事件类型应为 damage/)
    writeFileSync(file, JSON.stringify({ ...good, effect: { ...good.effect, events: [] } }))
    assert.throws(() => loadFxFixtures(dir), /缺少卡点事件/)
    rmSync(file)
    assert.throws(() => loadFxFixtures(dir), /缺少烘焙特效夹具 fx_crit_hit\.json/)
    assert.throws(() => loadFxFixtures(join(dir, "missing-dir")), /烘焙特效目录不存在/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("plan 冲突：已有不同 effectId、参数不一致、缺技能/特效或目标特效与夹具不一致均整批拒写", () => {
  withFxFixtureDir((fxDir) => {
    const fixtures = loadFxFixtures(fxDir)
    const base = makeTargetLibrary(fxDir)
    const clean = planSkillFxBindings({ library: base, fixtures })
    assert.equal(clean.aborted, false)
    assert.equal(clean.actions.filter((action) => action.action === "update").length, 24)
    assert.equal(clean.actions.filter((action) => action.target === "effect" && action.action === "skip").length, 23)
    assert.equal(clean.actions.filter((action) => action.action === "create").length, 0)

    let library = clone(base)
    let skill = library.assets.find((asset) => asset.id === "cross_slash")
    skill.effectId = "fx_flame_pillar"
    let plan = planSkillFxBindings({ library, fixtures })
    assert.equal(plan.aborted, true)
    assert.equal(plan.actions.filter((action) => action.action === "conflict").length, 1)
    assert.match(plan.conflicts[0].reason, /已有 effectId fx_flame_pillar/)

    library = clone(base)
    skill = library.assets.find((asset) => asset.id === "piercing_arrow")
    skill.effectId = "fx_crit_hit"
    skill.effectParams = { boardScale: 1.5 }
    plan = planSkillFxBindings({ library, fixtures })
    assert.equal(plan.aborted, true)
    assert.match(plan.conflicts.find((conflict) => conflict.id === "piercing_arrow").reason, /effectParams 与清单不一致/)

    library = clone(base)
    library.assets = library.assets.filter((asset) => asset.id !== "venom_arrow")
    plan = planSkillFxBindings({ library, fixtures })
    assert.equal(plan.aborted, true)
    assert.match(plan.conflicts.find((conflict) => conflict.id === "venom_arrow").reason, /缺少该正式技能/)

    library = clone(base)
    let effect = library.assets.find((asset) => asset.id === "fx_meteor")
    effect.effect = { ...effect.effect, source: "wrong/source" }
    plan = planSkillFxBindings({ library, fixtures })
    assert.equal(plan.aborted, true)
    assert.match(plan.conflicts.find((conflict) => conflict.id === "flame_meteor").reason, /来源 wrong\/source 应为 fire\/meteor/)

    library = clone(base)
    effect = library.assets.find((asset) => asset.id === "fx_meteor")
    effect.effect = { ...effect.effect, events: [{ type: "heal", frame: 1 }] }
    plan = planSkillFxBindings({ library, fixtures })
    assert.equal(plan.aborted, true)
    assert.match(plan.conflicts.find((conflict) => conflict.id === "flame_meteor").reason, /卡点事件类型应为 damage/)

    library = clone(base)
    effect = library.assets.find((asset) => asset.id === "fx_thrust")
    effect.effect = { ...effect.effect, frameWidth: 8 }
    plan = planSkillFxBindings({ library, fixtures })
    assert.equal(plan.aborted, true)
    const sharedConflicts = plan.conflicts.filter((conflict) => conflict.id === "piercing_thrust" || conflict.id === "armor_break")
    assert.equal(sharedConflicts.length, 2)
  })
})

test("隔离集成：dry-run 不写、apply 仅更新 24 个技能并备份、旧项与演示保持不变、重入净增 0", async () => {
  const fxDir = mkdtempSync(join(tmpdir(), "pixelfx-skill-import-fx-"))
  writeFixtureDir(fxDir)
  const studio = await createTempProject()
  try {
    const base = makeTargetLibrary(fxDir)
    assert.equal(base.assets.length, 441)
    assert.equal(summarizeSkillFxLibrary(base).formal, 32)
    assert.equal(summarizeSkillFxLibrary(base).demo, 6)
    assert.equal(summarizeSkillFxLibrary(base).effects, 29)
    const libraryPath = seedLibrary(studio, base)
    const originalText = readFileSync(libraryPath, "utf8")
    const options = {
      fxDir,
      projectId: studio.projectId,
      database: studio.database,
      assetsRoot: studio.assetsRoot,
      releasesRoot: studio.releasesRoot,
      backupDir: join(studio.directory, "backups"),
    }

    const dryRun = await applySkillFxBindings({ ...options, apply: false })
    assert.equal(dryRun.dryRun, true)
    assert.equal(dryRun.aborted, false)
    assert.equal(dryRun.plan.filter((action) => action.action === "update").length, 24)
    assert.equal(dryRun.applied.length, 0)
    assert.equal(dryRun.backupPath, null)
    assert.equal(dryRun.verification.ok, true)
    assert.equal(dryRun.before.assets, 441)
    assert.equal(dryRun.before.effects, 29)
    assert.equal(dryRun.before.completeTargets, 0)
    assert.equal(dryRun.plan.filter((action) => action.action === "create").length, 0)
    assert.equal(dryRun.plan.filter((action) => action.target === "effect" && action.action === "skip").length, 23)
    assert.equal(readFileSync(libraryPath, "utf8"), originalText)
    assert.equal(existsSync(join(studio.directory, "backups")), false)

    const first = await applySkillFxBindings({ ...options, apply: true })
    assert.equal(first.aborted, false)
    assert.equal(first.verification.ok, true, first.verification.problems.join("; "))
    assert.equal(first.applied.length, 24)
    assert.ok(first.applied.every((entry) => entry.action === "update" && entry.status === 200))
    assert.ok(first.backupPath && existsSync(first.backupPath))
    assert.equal(canonical(readLibraryFile(first.backupPath)), canonical(base))
    assert.equal(first.after.assets, 441)
    assert.equal(first.after.formal, 32)
    assert.equal(first.after.demo, 6)
    assert.equal(first.after.effects, 29)
    assert.equal(first.after.boundTargets, 24)
    assert.equal(first.after.completeTargets, 24)

    const written = readLibraryFile(libraryPath)
    assert.deepEqual(summarizeSkillFxLibrary(written), first.after)
    for (const binding of SKILL_FX_BINDINGS) {
      const skill = written.assets.find((asset) => asset.id === binding.skillId)
      assert.equal(skill.effectId, binding.effectId)
      assert.deepEqual(skill.effectParams, binding.effectParams)
    }
    const baseById = new Map(base.assets.map((asset) => [asset.id, asset]))
    const targetIds = new Set(SKILL_FX_BINDINGS.map((binding) => binding.skillId))
    for (const asset of written.assets) {
      if (!targetIds.has(asset.id)) assert.equal(canonical(asset), canonical(baseById.get(asset.id)), `未绑定素材 ${asset.id} 被改动`)
    }
    const demoBefore = base.assets.filter((asset) => asset.kind === "skill" && !asset.skillId).map(canonical).sort()
    const demoAfter = written.assets.filter((asset) => asset.kind === "skill" && !asset.skillId).map(canonical).sort()
    assert.deepEqual(demoAfter, demoBefore)

    const afterText = readFileSync(libraryPath, "utf8")
    const repeat = await applySkillFxBindings({ ...options, apply: true })
    assert.equal(repeat.aborted, false)
    assert.equal(repeat.verification.ok, true, repeat.verification.problems.join("; "))
    assert.equal(repeat.applied.length, 0)
    assert.equal(repeat.plan.filter((action) => action.action === "skip").length, 47)
    assert.equal(repeat.plan.filter((action) => action.target === "effect" && action.action === "skip").length, 23)
    assert.equal(repeat.plan.filter((action) => action.target === "skill" && action.action === "skip").length, 24)
    assert.equal(repeat.backupPath, null)
    assert.equal(readFileSync(libraryPath, "utf8"), afterText)
    assert.equal(repeat.after.assets, 441)
    assert.equal(repeat.after.completeTargets, 24)
  } finally {
    await rm(studio.directory, { recursive: true, force: true })
    rmSync(fxDir, { recursive: true, force: true })
  }
})

test("隔离冲突：目标已绑定到其他特效时 apply 拒写且不建备份、不改库", async () => {
  const fxDir = mkdtempSync(join(tmpdir(), "pixelfx-skill-import-fx-"))
  writeFixtureDir(fxDir)
  const studio = await createTempProject()
  try {
    const base = makeTargetLibrary(fxDir)
    const conflictLibrary = clone(base)
    conflictLibrary.assets.find((asset) => asset.id === "cross_slash").effectId = "fx_flame_pillar"
    const libraryPath = seedLibrary(studio, conflictLibrary)
    const beforeText = readFileSync(libraryPath, "utf8")
    const report = await applySkillFxBindings({
      fxDir,
      projectId: studio.projectId,
      database: studio.database,
      assetsRoot: studio.assetsRoot,
      releasesRoot: studio.releasesRoot,
      backupDir: join(studio.directory, "backups"),
      apply: true,
    })
    assert.equal(report.aborted, true)
    assert.equal(report.applied.length, 0)
    assert.equal(report.backupPath, null)
    assert.equal(report.verification.ok, false)
    assert.equal(report.conflicts.length, 1)
    assert.match(report.conflicts[0].reason, /已有 effectId fx_flame_pillar/)
    assert.equal(readFileSync(libraryPath, "utf8"), beforeText)
    assert.equal(existsSync(join(studio.directory, "backups")), false)
  } finally {
    await rm(studio.directory, { recursive: true, force: true })
    rmSync(fxDir, { recursive: true, force: true })
  }
})

test("从原库 418 一步创建 23 个效果并绑定 24 技能：441、三例/旧 6 款核对、重入净 0", async () => {
  const fxDir = mkdtempSync(join(tmpdir(), "pixelfx-skill-import-fx-"))
  writeFixtureDir(fxDir)
  const studio = await createTempProject()
  try {
    const base = makeUnboundRealLibrary()
    assert.equal(base.assets.length, 418)
    assert.equal(summarizeSkillFxLibrary(base).formal, 32)
    assert.equal(summarizeSkillFxLibrary(base).demo, 6)
    assert.equal(summarizeSkillFxLibrary(base).effects, 6)
    assert.equal(summarizeSkillFxLibrary(base).completeTargets, 0)
    const fixtures = loadFxFixtures(fxDir)
    const plan = planSkillFxBindings({ library: base, fixtures })
    assert.equal(plan.aborted, false)
    assert.equal(plan.actions.filter((action) => action.action === "create").length, 23)
    assert.equal(plan.actions.filter((action) => action.action === "update").length, 24)
    assert.equal(plan.actions.filter((action) => action.action === "skip").length, 0)

    const libraryPath = seedLibrary(studio, base)
    const options = {
      fxDir,
      projectId: studio.projectId,
      database: studio.database,
      assetsRoot: studio.assetsRoot,
      releasesRoot: studio.releasesRoot,
      backupDir: join(studio.directory, "backups"),
    }
    const first = await applySkillFxBindings({ ...options, apply: true })
    assert.equal(first.aborted, false)
    assert.equal(first.verification.ok, true, first.verification.problems.join("; "))
    assert.equal(first.applied.length, 47)
    const created = first.applied.filter((entry) => entry.action === "create")
    const updated = first.applied.filter((entry) => entry.action === "update")
    assert.equal(created.length, 23)
    assert.ok(created.every((entry) => entry.target === "effect" && entry.status === 201))
    assert.equal(updated.length, 24)
    assert.ok(updated.every((entry) => entry.target === "skill" && entry.status === 200))
    assert.ok(first.backupPath && existsSync(first.backupPath))
    assert.equal(canonical(readLibraryFile(first.backupPath)), canonical(base))
    assert.deepEqual(first.after, {
      assets: 441, formal: 32, demo: 6, effects: 29, boundTargets: 24, completeTargets: 24,
    })

    const written = readLibraryFile(libraryPath)
    const byId = new Map(written.assets.map((asset) => [asset.id, asset]))
    // 三例：盾击用独立 fx_shield_bash（旧 fx_shield_block 仍是 status 未被改写）；共享 fx_thrust；群体治愈走 heal 卡点。
    assert.equal(byId.get("shield_bash").effectId, "fx_shield_bash")
    assert.deepEqual(byId.get("shield_bash").effectParams, bindingById.get("shield_bash").effectParams)
    assert.equal(byId.get("fx_shield_block").effect.events[0].type, "status")
    assert.equal(byId.get("fx_shield_bash").effect.events[0].type, "damage")
    assert.equal(byId.get("piercing_thrust").effectId, "fx_thrust")
    assert.equal(byId.get("armor_break").effectId, "fx_thrust")
    assert.notEqual(canonical(byId.get("piercing_thrust").effectParams), canonical(byId.get("armor_break").effectParams))
    assert.equal(written.assets.filter((asset) => asset.id === "fx_thrust").length, 1)
    assert.equal(canonical(byId.get("fx_thrust").effect), canonical(fixtures.byEffect.get("fx_thrust").effect))
    assert.equal(byId.get("mass_heal").effectId, "fx_heal_aoe")
    assert.equal(byId.get("fx_heal_aoe").effect.events.some((event) => event.type === "heal"), true)
    assert.equal(byId.get("healing_bloom").effectId, "fx_healing_bloom")
    // 原 6 款 effect 逐项 canonical 不变。
    const oldEffectIds = ["fx_flame_pillar", "fx_frost_nova", "fx_heal", "fx_lightning_strike", "fx_shield_block", "fx_sword_slash"]
    for (const id of oldEffectIds) {
      assert.equal(canonical(byId.get(id)), canonical(base.assets.find((asset) => asset.id === id)), `旧特效 ${id} 被改动`)
    }
    const demoBefore = base.assets.filter((asset) => asset.kind === "skill" && !asset.skillId).map(canonical).sort()
    const demoAfter = written.assets.filter((asset) => asset.kind === "skill" && !asset.skillId).map(canonical).sort()
    assert.deepEqual(demoAfter, demoBefore)

    const afterFirstText = readFileSync(libraryPath, "utf8")
    const repeat = await applySkillFxBindings({ ...options, apply: true })
    assert.equal(repeat.aborted, false)
    assert.equal(repeat.applied.length, 0)
    assert.equal(repeat.backupPath, null)
    assert.equal(repeat.plan.filter((action) => action.action === "skip").length, 47)
    assert.equal(repeat.plan.filter((action) => action.action === "create").length, 0)
    assert.equal(repeat.after.assets, 441)
    assert.equal(repeat.after.completeTargets, 24)
    assert.equal(readFileSync(libraryPath, "utf8"), afterFirstText)
  } finally {
    await rm(studio.directory, { recursive: true, force: true })
    rmSync(fxDir, { recursive: true, force: true })
  }
})

test("部分效果已存在时只创建缺失项，已存在效果保持原样", async () => {
  const fxDir = mkdtempSync(join(tmpdir(), "pixelfx-skill-import-fx-"))
  writeFixtureDir(fxDir)
  const studio = await createTempProject()
  try {
    const fixtures = loadFxFixtures(fxDir)
    const base = makeUnboundRealLibrary()
    for (const id of ["fx_thrust", "fx_meteor"]) base.assets.push(clone(fixtures.byEffect.get(id)))
    assert.equal(base.assets.length, 420)
    const plan = planSkillFxBindings({ library: base, fixtures })
    assert.equal(plan.aborted, false)
    assert.equal(plan.actions.filter((action) => action.action === "create").length, 21)
    assert.equal(plan.actions.filter((action) => action.action === "skip" && action.target === "effect").length, 2)
    assert.equal(plan.actions.filter((action) => action.action === "update").length, 24)
    const libraryPath = seedLibrary(studio, base)
    const report = await applySkillFxBindings({
      fxDir,
      projectId: studio.projectId,
      database: studio.database,
      assetsRoot: studio.assetsRoot,
      releasesRoot: studio.releasesRoot,
      backupDir: join(studio.directory, "backups"),
      apply: true,
    })
    assert.equal(report.aborted, false)
    assert.equal(report.verification.ok, true, report.verification.problems.join("; "))
    assert.equal(report.applied.filter((entry) => entry.action === "create").length, 21)
    assert.equal(report.applied.filter((entry) => entry.action === "update").length, 24)
    assert.equal(report.applied.some((entry) => entry.id === "fx_thrust" || entry.id === "fx_meteor"), false)
    assert.deepEqual(report.after, {
      assets: 441, formal: 32, demo: 6, effects: 29, boundTargets: 24, completeTargets: 24,
    })
    const written = readLibraryFile(libraryPath)
    for (const id of ["fx_thrust", "fx_meteor"]) {
      assert.equal(canonical(written.assets.find((asset) => asset.id === id)), canonical(base.assets.find((asset) => asset.id === id)))
    }
  } finally {
    await rm(studio.directory, { recursive: true, force: true })
    rmSync(fxDir, { recursive: true, force: true })
  }
})

test("全量预检：技能冲突时整批拒写，缺失的 23 个效果一个也不创建", async () => {
  const fxDir = mkdtempSync(join(tmpdir(), "pixelfx-skill-import-fx-"))
  writeFixtureDir(fxDir)
  const studio = await createTempProject()
  try {
    const base = makeUnboundRealLibrary()
    base.assets.find((asset) => asset.id === "cross_slash").effectId = "fx_flame_pillar"
    assert.equal(base.assets.length, 418)
    const libraryPath = seedLibrary(studio, base)
    const beforeText = readFileSync(libraryPath, "utf8")
    const report = await applySkillFxBindings({
      fxDir,
      projectId: studio.projectId,
      database: studio.database,
      assetsRoot: studio.assetsRoot,
      releasesRoot: studio.releasesRoot,
      backupDir: join(studio.directory, "backups"),
      apply: true,
    })
    assert.equal(report.aborted, true)
    assert.equal(report.dryRun, false)
    assert.equal(report.applied.length, 0)
    assert.equal(report.backupPath, null)
    assert.equal(report.verification.ok, false)
    assert.equal(report.plan.filter((action) => action.action === "create").length, 23)
    assert.equal(report.conflicts.length, 1)
    assert.equal(report.conflicts[0].id, "cross_slash")
    assert.match(report.conflicts[0].reason, /已有 effectId fx_flame_pillar/)
    assert.equal(readFileSync(libraryPath, "utf8"), beforeText)
    const after = readLibraryFile(libraryPath)
    assert.equal(after.assets.length, 418)
    const oldEffectIds = ["fx_flame_pillar", "fx_frost_nova", "fx_heal", "fx_lightning_strike", "fx_shield_block", "fx_sword_slash"]
    assert.equal(after.assets.some((asset) => asset.id.startsWith("fx_") && !oldEffectIds.includes(asset.id)), false)
    assert.equal(existsSync(join(studio.directory, "backups")), false)
  } finally {
    await rm(studio.directory, { recursive: true, force: true })
    rmSync(fxDir, { recursive: true, force: true })
  }
})

test("CLI：默认/显式 dry-run、--apply、重入、冲突退出码 1，且真实库不变", async () => {
  const realLibraryPath = defaultLibraryPath()
  const realHash = sha256(readFileSync(realLibraryPath, "utf8"))
  const fxDir = mkdtempSync(join(tmpdir(), "pixelfx-skill-import-fx-"))
  writeFixtureDir(fxDir)
  const studio = await createTempProject()
  try {
    const base = makeUnboundRealLibrary()
    const libraryPath = seedLibrary(studio, base)
    const sharedArgs = [
      "--fx-dir", fxDir,
      "--project-id", studio.projectId,
      "--database", studio.database,
      "--assets-root", studio.assetsRoot,
      "--releases-root", studio.releasesRoot,
      "--backup-dir", join(studio.directory, "backups"),
    ]
    const run = (extra = []) => spawnSync(process.execPath, [TOOL_PATH, ...sharedArgs, ...extra], { encoding: "utf8" })

    const defaultRun = run()
    assert.equal(defaultRun.status, 0, defaultRun.stderr || defaultRun.stdout)
    const defaultJson = JSON.parse(defaultRun.stdout)
    assert.equal(defaultJson.dryRun, true)
    assert.equal(defaultJson.plan.filter((action) => action.action === "update").length, 24)
    assert.equal(defaultJson.plan.filter((action) => action.action === "create").length, 23)
    assert.equal(defaultJson.applied.length, 0)
    assert.equal(defaultJson.verification.ok, true)
    assert.equal(readFileSync(libraryPath, "utf8"), JSON.stringify(base, null, 1) + "\n")

    const explicitDry = run(["--dry-run"])
    assert.equal(explicitDry.status, 0, explicitDry.stderr || explicitDry.stdout)
    assert.equal(JSON.parse(explicitDry.stdout).dryRun, true)
    const both = run(["--dry-run", "--apply"])
    assert.equal(both.status, 1)
    assert.match(both.stderr, /--apply 与 --dry-run 不能同时使用/)

    const first = run(["--apply"])
    assert.equal(first.status, 0, first.stderr || first.stdout)
    const firstJson = JSON.parse(first.stdout)
    assert.equal(firstJson.applied.length, 47)
    assert.equal(firstJson.applied.filter((entry) => entry.action === "create" && entry.status === 201).length, 23)
    assert.equal(firstJson.applied.filter((entry) => entry.action === "update" && entry.status === 200).length, 24)
    assert.ok(firstJson.backupPath && existsSync(firstJson.backupPath))
    assert.equal(summarizeSkillFxLibrary(readLibraryFile(libraryPath)).completeTargets, 24)
    assert.equal(firstJson.after.assets, 441)

    const afterFirstText = readFileSync(libraryPath, "utf8")
    const repeat = run(["--apply"])
    assert.equal(repeat.status, 0, repeat.stderr || repeat.stdout)
    const repeatJson = JSON.parse(repeat.stdout)
    assert.equal(repeatJson.applied.length, 0)
    assert.equal(repeatJson.plan.filter((action) => action.action === "skip").length, 47)
    assert.equal(repeatJson.backupPath, null)
    assert.equal(readFileSync(libraryPath, "utf8"), afterFirstText)

    const tampered = readLibraryFile(libraryPath)
    const skill = tampered.assets.find((asset) => asset.id === "cross_slash")
    skill.effectParams = { ...skill.effectParams, boardScale: 1.99 }
    writeFileSync(libraryPath, JSON.stringify(tampered, null, 1) + "\n")
    const tamperedText = readFileSync(libraryPath, "utf8")
    const conflict = run(["--apply"])
    assert.equal(conflict.status, 1)
    const conflictJson = JSON.parse(conflict.stdout)
    assert.equal(conflictJson.aborted, true)
    assert.equal(conflictJson.applied.length, 0)
    assert.equal(conflictJson.conflicts.length, 1)
    assert.match(conflictJson.conflicts[0].reason, /effectParams 与清单不一致/)
    assert.equal(readFileSync(libraryPath, "utf8"), tamperedText)

    assert.equal(sha256(readFileSync(realLibraryPath, "utf8")), realHash)
  } finally {
    await rm(studio.directory, { recursive: true, force: true })
    rmSync(fxDir, { recursive: true, force: true })
  }
})

test("绑定后兼容扩充工具：模拟表/回退/恢复语义保留 effectId 与 effectParams", () => {
  withFxFixtureDir((fxDir) => {
    const target = makeTargetLibrary(fxDir)
    const fixtures = loadFxFixtures(fxDir)
    const plan = planSkillFxBindings({ library: target, fixtures })
    assert.equal(plan.aborted, false)
    const bound = clone(target)
    for (const action of plan.actions) {
      if (action.action !== "update") continue
      const index = bound.assets.findIndex((asset) => asset.id === action.id)
      bound.assets[index] = clone(action.descriptor)
    }
    assert.equal(summarizeSkillFxLibrary(bound).completeTargets, 24)

    const tables = buildSimulationTables(bound)
    assert.deepEqual(tables.b.skills.map((skill) => skill.id), [...BASELINE_SKILL_IDS, ...A_SKILL_IDS, ...B_SKILL_IDS])
    assert.equal(canonical(tables.b), canonical(archiveSkillTable(bound)))
    for (const binding of SKILL_FX_BINDINGS) {
      const tableSkill = tables.b.skills.find((skill) => skill.id === binding.skillId)
      assert.equal(tableSkill.effectId, binding.effectId)
      assert.deepEqual(tableSkill.effectParams, binding.effectParams)
    }

    const baseline = deriveBaselineLibrary(bound)
    for (const id of ["fireball", "smite", "heal", "blizzard"]) {
      const baselineSkill = baseline.assets.find((asset) => asset.id === id)
      const boundSkill = bound.assets.find((asset) => asset.id === id)
      assert.equal(canonical(baselineSkill), canonical(boundSkill))
    }
    // 派生基线不含新增特效：旧扩充工具只写技能，不能在无FX目标上创建悬空引用。
    assert.equal(baseline.assets.some((asset) => asset.kind === "effect" && FX_EFFECT_IDS.includes(asset.id)), false)
    const danglingPlan = planImport(bound, baseline, { stage: "a" })
    assert.equal(danglingPlan.aborted, true)
    assert.equal(danglingPlan.conflicts.some((entry) => entry.reason.includes("缺少特效") && entry.reason.includes("悬空引用")), true)
    assert.equal(danglingPlan.actions.some((action) => action.action === "create"), false)
    const danglingRetire = planRetire(bound, baseline, { stage: "b" })
    assert.equal(danglingRetire.aborted, true)
    assert.equal(danglingRetire.conflicts.some((entry) => entry.reason.includes("缺少特效")), true)

    // 目标库先具备 23 个特效素材（未绑定）时，带 FX 的源库可以按 ID 增量。
    const fxBaseline = clone(baseline)
    fxBaseline.assets.push(...target.assets.filter((asset) => asset.kind === "effect" && FX_EFFECT_IDS.includes(asset.id)).map(clone))
    const planA = planImport(bound, fxBaseline, { stage: "a" })
    assert.equal(planA.aborted, false)
    const created = planA.actions.filter((action) => action.action === "create")
    assert.equal(created.length, 12)
    for (const action of created) {
      const binding = bindingById.get(action.id)
      assert.equal(action.descriptor.effectId, binding.effectId)
      assert.deepEqual(action.descriptor.effectParams, binding.effectParams)
    }
    const missingFx = clone(fxBaseline)
    const missingBinding = SKILL_FX_BINDINGS[0]
    missingFx.assets = missingFx.assets.filter((asset) => asset.id !== missingBinding.effectId)
    const missingPlan = planImport(bound, missingFx, { stage: "a" })
    assert.equal(missingPlan.aborted, true)
    assert.equal(missingPlan.conflicts.some((entry) => entry.id === missingBinding.skillId && entry.reason.includes("缺少特效")), true)
    const bMissingBinding = SKILL_FX_BINDINGS.find((binding) => binding.batch === "b")
    const missingFxB = clone(fxBaseline)
    missingFxB.assets = missingFxB.assets.filter((asset) => asset.id !== bMissingBinding.effectId)
    const missingRetire = planRetire(bound, missingFxB, { stage: "b" })
    assert.equal(missingRetire.aborted, true)
    assert.equal(missingRetire.conflicts.some((entry) => entry.id === bMissingBinding.skillId && entry.reason.includes("缺少特效")), true)
    const planRepeat = planImport(bound, bound, { stage: "a" })
    assert.equal(planRepeat.aborted, false)
    assert.equal(planRepeat.actions.filter((action) => action.action !== "skip").length, 0)

    const retireB = planRetire(bound, bound, { stage: "b" })
    assert.equal(retireB.aborted, false)
    const retiredBActions = retireB.actions.filter((action) => action.action === "retire")
    assert.equal(retiredBActions.length, 12)
    const retiredB = clone(bound)
    for (const action of retiredBActions) {
      const binding = bindingById.get(action.id)
      assert.equal(action.descriptor.effectId, binding.effectId)
      assert.deepEqual(action.descriptor.effectParams, binding.effectParams)
      assert.deepEqual(action.descriptor.professionIds, [])
      const index = retiredB.assets.findIndex((asset) => asset.id === action.id)
      retiredB.assets[index] = clone(action.descriptor)
    }
    const recoverB = planImport(bound, retiredB, { stage: "b" })
    assert.equal(recoverB.aborted, false)
    const recovered = recoverB.actions.filter((action) => action.action === "update")
    assert.equal(recovered.length, 12)
    for (const action of recovered) {
      const binding = bindingById.get(action.id)
      assert.equal(action.descriptor.effectId, binding.effectId)
      assert.deepEqual(action.descriptor.effectParams, binding.effectParams)
    }

    const retireA = planRetire(bound, bound, { stage: "a" })
    assert.equal(retireA.aborted, false)
    const retiredAActions = retireA.actions.filter((action) => action.action === "retire")
    assert.equal(retiredAActions.length, 12)
    assert.equal(retireA.actions.filter((action) => action.action === "restore-old").length, 3)
    for (const action of retiredAActions) {
      const binding = bindingById.get(action.id)
      assert.equal(action.descriptor.effectId, binding.effectId)
      assert.deepEqual(action.descriptor.effectParams, binding.effectParams)
    }
  })
})
