import assert from "node:assert/strict"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"

// 用项目已有的 Vite 在 Node 中加载 TSX，不启动监听端口，也不依赖浏览器。
const root = fileURLToPath(new URL("../../../", import.meta.url))
const vite = await createServer({
  root,
  configFile: false,
  resolve: { alias: { "@": `${root}src` } },
  server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
})
const { BattleSkillFields, switchTargetForSkill } = await vite.ssrLoadModule("/src/features/assets/editor/BattleSkillFields.tsx")
const { reconcileAreaRange } = await vite.ssrLoadModule("/src/features/assets/editor/SkillAreaField.tsx")
const { SkillAvatarField } = await vite.ssrLoadModule("/src/features/assets/editor/SkillAvatar.tsx")
const { filterPickerAssets, togglePickerId, pickerSelection, PickerPreview } = await vite
  .ssrLoadModule("/src/features/assets/AssetPickerDialog.tsx")
  .finally(() => vite.close())

const battle = { id: "fight_01", name: "出战", kind: "bgm", tags: ["Battle"] }
const camp = { id: "camp", name: "营地", kind: "bgm" }
const portrait = { id: "hero", name: "出战立绘", kind: "character" }
const library = [battle, camp, portrait]

test("试听使用内置媒体相对路径，图片使用项目素材缩略图", () => {
  const render = (asset) => renderToStaticMarkup(createElement(PickerPreview, {
    projectId: "demo", asset: { ...asset, sha256: "a".repeat(64) }, onPlay() {},
  }))
  const audio = render({ ...battle, image: "res://assets/audio/bgm/fight_01.mp3" })
  assert.match(audio, /<audio .*src="\/api\/v1\/projects\/demo\/media\/file\/audio%2Fbgm%2Ffight_01.mp3\?v=a{12}"/)
  const scene = render({ id: "forest", name: "松林", kind: "stage", stage: { preset: "pine_clearing", textures: { background: "a".repeat(64) } } })
  assert.ok(scene.includes("/api/v1/projects/demo/assets/forest/stage/background?v="))
  assert.match(render(portrait), /<img .*src="\/api\/v1\/projects\/demo\/assets\/hero\/thumbnail\?v=a{12}"/)
  assert.equal(render({ ...battle, image: "res://other/file.mp3" }), "")
})

test("素材选择器按指定分类过滤，可用名称、ID 或标签搜索", () => {
  assert.deepEqual(filterPickerAssets(library, "bgm", "出战"), [battle])
  assert.deepEqual(filterPickerAssets(library, "character", "出战"), [portrait])
  assert.deepEqual(filterPickerAssets(library, "bgm", " FIGHT_ "), [battle])
  assert.deepEqual(filterPickerAssets(library, "bgm", "battle"), [battle])
  assert.deepEqual(filterPickerAssets(library, "bgm", "hero"), [])
})

test("单选回显已登记 ID，替换草稿不影响原值，确认返回稳定 ID", () => {
  const tracks = filterPickerAssets(library, "bgm", "")
  const saved = Object.freeze(["hero", "removed", "camp", "fight_01"])
  assert.deepEqual(pickerSelection(tracks, saved, false), [camp])
  const draft = togglePickerId(saved, "fight_01", false)
  assert.deepEqual(draft, ["fight_01"])
  assert.equal(pickerSelection(tracks, draft, false)[0].id, "fight_01")
  assert.deepEqual(pickerSelection(tracks, saved, false), [camp])
  assert.deepEqual(pickerSelection([], draft, false), [])
})

test("多选按选择顺序跨搜索保留、去重、移除", () => {
  const tracks = filterPickerAssets(library, "bgm", "")
  const match = filterPickerAssets(tracks, "bgm", "出战")[0]
  const draft = togglePickerId(["camp", "camp"], match.id, true)
  assert.deepEqual(pickerSelection(tracks, draft, true), [camp, battle])
  assert.deepEqual(togglePickerId(draft, camp.id, true), [battle.id])
})

test("技能头像在编辑器与素材选择器中共用官方图标，没有主图也可显示", () => {
  for (const [iconId, name] of [["01", "01"], ["31", "31"], ["51", "power_surge"], ["52", "guard"], ["53", "haste"]]) {
    const asset = { kind: "skill", id: "test", name: "测试", iconId }
    const path = "/resources/file?path=official%2Fui%2Fskills%2F" + name + ".png"
    const editor = renderToStaticMarkup(createElement(SkillAvatarField, { controller: { projectId: "demo", form: asset } }))
    assert.ok(editor.includes(path))
    assert.ok(editor.includes("替换头像"))
    const preview = renderToStaticMarkup(createElement(PickerPreview, { projectId: "demo", asset }))
    assert.ok(preview.includes(path))
  }
})

test("正式技能按类型显示战斗字段并回显职业，演示技能隐藏", () => {
  const render = form => renderToStaticMarkup(createElement(BattleSkillFields, { controller: { form } }))
  const fire = render({ skillId: "fireball", type: "damage", professionIds: ["mage", "bishop"], range: [1, 3] })
  assert.match(fire, /基础命中/)
  const combo = render({ skillId: "drain_blast", type: "aoe", onHit: {
    drainPercent: 25, knockback: 2, status: { stat: "res", value: -3, turns: 2 },
  } })
  assert.match(combo, /实际伤害的百分比/)
  assert.match(combo, /最多击退格数/)
  assert.match(combo, /降低属性/)
  assert.match(fire, /魔导师/)
  assert.equal((fire.match(/checked=""/g) ?? []).length, 2)
  const guard = render({ skillId: "guard", type: "buff", stat: "def", targetType: "self", professionIds: [] })
  assert.match(guard, /防御变化量/)
  assert.doesNotMatch(guard, /最大射程|基础命中/)
  assert.equal(render({ id: "demo_heal" }), "")
})

test("原地菱形范围编辑器允许最大射程 0，切换范围时恢复正射程", () => {
  const render = form => renderToStaticMarkup(createElement(BattleSkillFields, { controller: { form } }))
  const base = { skillId: "whirlwind_slash", type: "aoe", targetType: "aoe_enemy", range: [0, 0], areaRadius: 1, areaShape: "diamond" }
  assert.match(render(base), /最大射程<input[^>]*min="0"/)
  assert.match(render({ ...base, areaShape: undefined }), /最大射程<input[^>]*min="0"/)
  assert.match(render({ ...base, areaShape: "line" }), /最大射程<input[^>]*min="1"/)
  assert.match(render({ ...base, areaRadius: 0 }), /最大射程<input[^>]*min="1"/)
  assert.match(render({ ...base, targetType: "aoe_ally" }), /最大射程<input[^>]*min="1"/)
  assert.deepEqual(reconcileAreaRange({ targetType: "aoe_enemy", range: [0, 0] }, "diamond", 1), {})
  assert.deepEqual(reconcileAreaRange({ targetType: "aoe_enemy", range: [0, 0] }, "line", 1), { range: [1, 3] })
  assert.deepEqual(reconcileAreaRange({ targetType: "aoe_enemy", range: [0, 0] }, "diamond", 0), { range: [1, 3] })
  assert.deepEqual(reconcileAreaRange({ targetType: "aoe_ally", range: [0, 0] }, "diamond", 1), { range: [1, 3] })
  assert.deepEqual(reconcileAreaRange({ targetType: "self", range: [0, 0] }, "diamond", 0), {})
})

test("切换目标按技能保存射程：原地菱形往返、正射程经 self 保留、跨技能隔离", () => {
  const memories = new Map()
  const inPlace = { skillId: "whirlwind_slash", type: "aoe", targetType: "aoe_enemy", range: [0, 0], areaRadius: 2, areaShape: "diamond" }

  const toEnemy = switchTargetForSkill(memories, inPlace, "enemy")
  assert.equal(toEnemy.targetType, "enemy")
  assert.deepEqual(toEnemy.range, [1, 3])
  assert.equal(toEnemy.areaRadius, undefined)
  assert.equal(toEnemy.areaShape, undefined)
  const enemy = { ...inPlace, ...toEnemy }
  const backToAoe = switchTargetForSkill(memories, enemy, "aoe_enemy")
  assert.deepEqual(backToAoe, { targetType: "aoe_enemy", range: [0, 0], areaRadius: 2, areaShape: "diamond" })

  // 原地范围经 self 往返仍恢复原地菱形半径。
  const toSelfFromInPlace = switchTargetForSkill(memories, inPlace, "self")
  assert.deepEqual(toSelfFromInPlace, { targetType: "self", range: [0, 0], areaRadius: undefined, areaShape: undefined })
  const selfFromInPlace = { ...inPlace, ...toSelfFromInPlace }
  const returnFromSelf = switchTargetForSkill(memories, selfFromInPlace, "aoe_enemy")
  assert.deepEqual(returnFromSelf, { targetType: "aoe_enemy", range: [0, 0], areaRadius: 2, areaShape: "diamond" })

  // 正射程 [2,3] 经 self 返回仍保留（不因历史原地范围被误恢复）。
  const positive = { skillId: "whirlwind_slash", type: "aoe", targetType: "enemy", range: [2, 3] }
  const toSelf = switchTargetForSkill(memories, positive, "self")
  assert.deepEqual(toSelf, { targetType: "self", range: [0, 0], areaRadius: undefined, areaShape: undefined })
  const self = { ...positive, ...toSelf }
  const enemyAgain = switchTargetForSkill(memories, self, "enemy")
  assert.deepEqual(enemyAgain, { targetType: "enemy", range: [2, 3], areaRadius: undefined, areaShape: undefined })

  const aoePositive = { skillId: "whirlwind_slash", type: "aoe", targetType: "aoe_enemy", range: [2, 3], areaRadius: 1, areaShape: "diamond" }
  const aoeToSelf = switchTargetForSkill(memories, aoePositive, "self")
  const aoeSelf = { ...aoePositive, ...aoeToSelf }
  const aoeAgain = switchTargetForSkill(memories, aoeSelf, "aoe_enemy")
  assert.deepEqual(aoeAgain.range, [2, 3])

  // 换技能：B 不继承 A 的正射程 [2,3] 与原地半径 2。
  const otherInPlace = { skillId: "other_skill", type: "aoe", targetType: "aoe_enemy", range: [0, 0], areaRadius: 1, areaShape: "diamond" }
  const otherToEnemy = switchTargetForSkill(memories, otherInPlace, "enemy")
  assert.deepEqual(otherToEnemy.range, [1, 3])
  const otherEnemy = { ...otherInPlace, ...otherToEnemy }
  const otherBack = switchTargetForSkill(memories, otherEnemy, "aoe_enemy")
  assert.deepEqual(otherBack, { targetType: "aoe_enemy", range: [0, 0], areaRadius: 1, areaShape: "diamond" })

  const otherPositive = { skillId: "other_skill_2", type: "aoe", targetType: "enemy", range: [1, 1] }
  const otherToAoe = switchTargetForSkill(memories, otherPositive, "aoe_enemy")
  assert.deepEqual(otherToAoe.range, [1, 1])
  assert.equal(otherToAoe.areaRadius, 1)
})
