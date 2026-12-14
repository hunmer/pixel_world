// battlefield_assets.test.mjs — placeProp/removeProp/placeBuilding/removeBuilding/
// attachUnitAsset 契约测试：对照 battlefield_loader.gd 的 _parse_props /
// _parse_buildings 与 BuildingLayout.validate_entries 的同口径（占用由素材
// footprint 派生、奇数旋转换宽高、越界/重叠整笔拒绝）。node 直跑（沙箱限制：
// 不用 node --test 子进程）。
import test from "node:test"
import assert from "node:assert/strict"
import {
  attachUnitAsset,
  buildingOccupiedCells,
  inspectBattlefield,
  placeBuilding,
  placeProp,
  placeUnit,
  removeBuilding,
  removeProp,
  setUnitMeta,
} from "./battlefield.mjs"

function assertBattlefieldError(fn, { path, message }) {
  try {
    fn()
  } catch (error) {
    assert.equal(error.name, "BattlefieldError")
    if (path !== undefined) assert.equal(error.path, path)
    if (message !== undefined) assert.ok(error.message.includes(message), `消息应包含「${message}」，实际「${error.message}」`)
    return
  }
  assert.fail("应当抛出 BattlefieldError")
}

function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) deepFreeze(value[key])
    Object.freeze(value)
  }
  return value
}

// 3×3：plain 为主，(1,0) 森林，(0,2) 水（不可站单位）；单位在 (2,0) 与 (2,2)。
function makeDraft() {
  return {
    id: "asset-ref-test",
    name: "素材引用测试",
    rows: [".f.", "...", "w.."],
    playerUnits: [{ class: "swordsman", x: 2, y: 0 }],
    enemyUnits: [{ class: "berserker", x: 2, y: 2 }],
  }
}

// ---------------------------------------------------------------------------
// 植物引用（props）
// ---------------------------------------------------------------------------

test("placeProp 追加 {x, y, asset_id} 条目且不改原文档", () => {
  const draft = deepFreeze(makeDraft())
  const next = placeProp(draft, "pine_tree", 1, 1)
  assert.deepEqual(next.props, [{ x: 1, y: 1, asset_id: "pine_tree" }])
  assert.equal(draft.props, undefined)
  // 同格允许多株（Godot 宽松解析不查植物重叠）
  const again = placeProp(next, "bush", 1, 1)
  assert.equal(again.props.length, 2)
})

test("placeProp 越界 / 空 ID 整笔拒绝", () => {
  const draft = deepFreeze(makeDraft())
  assertBattlefieldError(() => placeProp(draft, "pine", 3, 0), { path: "props.x", message: "越界" })
  assertBattlefieldError(() => placeProp(draft, "pine", 0, -1), { message: "越界" })
  assertBattlefieldError(() => placeProp(draft, "", 0, 0), { path: "props.asset_id" })
  assertBattlefieldError(() => placeProp(draft, 42, 0, 0), { path: "props.asset_id" })
})

test("removeProp 按索引删除（含 texture 旧条目）；删空移除字段", () => {
  const draft = {
    ...makeDraft(),
    props: [
      { x: 0, y: 0, texture: "res://assets/old_tree.png" },
      { x: 1, y: 1, asset_id: "pine_tree" },
    ],
  }
  const next = removeProp(draft, 0)
  assert.deepEqual(next.props, [{ x: 1, y: 1, asset_id: "pine_tree" }])
  const emptied = removeProp(next, 0)
  assert.equal(emptied.props, undefined)
  assertBattlefieldError(() => removeProp(draft, 2), { path: "index" })
})

// ---------------------------------------------------------------------------
// 建筑引用（buildings）
// ---------------------------------------------------------------------------

test("placeBuilding 缺省 1×1：自动 instance_id，条目形状对齐 Godot 五字段", () => {
  const draft = deepFreeze(makeDraft())
  const next = placeBuilding(draft, { assetId: "watchtower", x: 0, y: 1 })
  assert.deepEqual(next.buildings, [{ instance_id: "b1", asset_id: "watchtower", x: 0, y: 1, rotation: 0 }])
  const second = placeBuilding(next, { assetId: "hut", x: 1, y: 0 })
  assert.equal(second.buildings[1].instance_id, "b2")
  // 显式 instance_id 原样保留
  const named = placeBuilding(second, { instanceId: "gate_east", assetId: "gate", x: 1, y: 1, rotation: 2 })
  assert.equal(named.buildings[2].instance_id, "gate_east")
})

test("placeBuilding footprint 占地：奇数旋转换宽高，越界整笔拒绝", () => {
  const draft = deepFreeze(makeDraft())
  const footprints = { barn: { w: 2, h: 3 } }
  // rotation 0：占 x∈[0,2) y∈[1,4) —— y=3 越界（地图高 3）
  assertBattlefieldError(() => placeBuilding(draft, { assetId: "barn", x: 0, y: 1 }, { footprints }), {
    message: "占用越界",
  })
  // rotation 1：宽高互换 → 3×2，占 x∈[0,3) y∈[1,3) —— 界内，但 (2,2) 撞 enemyUnits[0]
  assertBattlefieldError(() => placeBuilding(draft, { assetId: "barn", x: 0, y: 1, rotation: 1 }, { footprints }), {
    message: "重叠",
  })
  // 挪到 y=0：占 (0..2, 0..2)？rotation 1 → x∈[0,3) y∈[0,2)，(2,0) 撞 playerUnits[0]
  assertBattlefieldError(() => placeBuilding(draft, { assetId: "barn", x: 0, y: 0, rotation: 1 }, { footprints }), {
    message: "重叠",
  })
  // 2×2 建筑 rotation 0 放 (0,1)：占 (0,1)(1,1)(0,2)(1,2) —— (0,2) 是水，但
  // 建筑占地不查地形通行（Godot 校验地面高度，不拒绝水面地基）
  const ok = placeBuilding(draft, { assetId: "hut2", x: 0, y: 1 }, { footprints: { hut2: { w: 2, h: 2 } } })
  assert.equal(ok.buildings[0].x, 0)
})

test("placeBuilding instance_id 重复与 rotation 越界拒绝", () => {
  const draft = { ...makeDraft(), buildings: [{ instance_id: "b1", asset_id: "hut", x: 0, y: 1, rotation: 0 }] }
  assertBattlefieldError(() => placeBuilding(deepFreeze(draft), { instanceId: "b1", assetId: "hut", x: 1, y: 0 }), {
    path: "buildings.instance_id",
    message: "重复",
  })
  assertBattlefieldError(() => placeBuilding(deepFreeze(makeDraft()), { assetId: "hut", x: 0, y: 1, rotation: 4 }), {
    path: "buildings.rotation",
  })
})

test("placeBuilding 建筑间占用重叠与单位冲突整笔拒绝", () => {
  const base = placeBuilding(makeDraft(), { assetId: "hut", x: 0, y: 1 })
  // 同格再放 → 与既有建筑重叠
  assertBattlefieldError(() => placeBuilding(deepFreeze(base), { assetId: "tower", x: 0, y: 1 }), { message: "重叠" })
  // 单位落点 (2,0)
  assertBattlefieldError(() => placeBuilding(deepFreeze(base), { assetId: "tower", x: 2, y: 0 }), { message: "重叠" })
  // 空 ID
  assertBattlefieldError(() => placeBuilding(deepFreeze(base), { assetId: "", x: 1, y: 0 }), {
    path: "buildings.asset_id",
  })
})

test("removeBuilding 按 instance_id 删除；删空移除字段；不存在抛错", () => {
  const draft = {
    ...makeDraft(),
    buildings: [
      { instance_id: "b1", asset_id: "hut", x: 0, y: 1, rotation: 0 },
      { instance_id: "b2", asset_id: "hut", x: 1, y: 0, rotation: 1 },
    ],
  }
  const next = removeBuilding(draft, "b1")
  assert.equal(next.buildings.length, 1)
  assert.equal(next.buildings[0].instance_id, "b2")
  const emptied = removeBuilding(next, "b2")
  assert.equal(emptied.buildings, undefined)
  assertBattlefieldError(() => removeBuilding(emptied, "b1"), { path: "buildings.instance_id" })
})

// ---------------------------------------------------------------------------
// 角色素材引用（unit.asset_id）
// ---------------------------------------------------------------------------

test("attachUnitAsset 写入与清除：保留条目其余字段，幂等返回原引用", () => {
  const draft = deepFreeze({
    ...makeDraft(),
    playerUnits: [{ class: "swordsman", name: "队长", level: 3, x: 2, y: 0 }],
  })
  const next = attachUnitAsset(draft, "playerUnits", 0, "hero_knight")
  assert.deepEqual(next.playerUnits[0], { class: "swordsman", name: "队长", level: 3, x: 2, y: 0, asset_id: "hero_knight" })
  // 同值幂等
  assert.equal(attachUnitAsset(next, "playerUnits", 0, "hero_knight"), next)
  // 清除
  const cleared = attachUnitAsset(next, "playerUnits", 0, null)
  assert.deepEqual(cleared.playerUnits[0], { class: "swordsman", name: "队长", level: 3, x: 2, y: 0 })
  // 已无字段时清除幂等
  assert.equal(attachUnitAsset(cleared, "playerUnits", 0, null), cleared)
})

test("attachUnitAsset 参数非法整笔拒绝", () => {
  const draft = deepFreeze(makeDraft())
  assertBattlefieldError(() => attachUnitAsset(draft, "playerUnits", 5, "hero"), { path: "index" })
  assertBattlefieldError(() => attachUnitAsset(draft, "playerUnits", 0, ""), { message: "非空字符串" })
  assertBattlefieldError(() => attachUnitAsset(draft, "enemyUnits", -1, "hero"), { path: "index" })
})

test("attachUnitAsset 换/清角色素材时连带清理 dialogue_id（回落自动匹配）", () => {
  const draft = deepFreeze({
    ...makeDraft(),
    npcUnits: [
      { class: "villager", asset_id: "npc_guard", dialogue_id: "welcome", name: "守卫", x: 1, y: 0 },
      { class: "guard", asset_id: "npc_guard", dialogue_id: "greet", x: 0, y: 1 },
    ],
  })
  // 同值幂等：字段保留（重选同一角色不清对话组）
  assert.equal(attachUnitAsset(draft, "npcUnits", 0, "npc_guard"), draft)
  // 换角色：asset_id 更新，旧 dialogue_id 一并清除
  const switched = attachUnitAsset(draft, "npcUnits", 0, "npc_merchant")
  assert.deepEqual(switched.npcUnits[0], { class: "villager", asset_id: "npc_merchant", name: "守卫", x: 1, y: 0 })
  assert.equal(switched.npcUnits[1], draft.npcUnits[1], "其他单位条目引用共享")
  assert.equal(switched.npcUnits[1].dialogue_id, "greet", "相邻单位不受污染")
  // 清除素材引用：连同 dialogue_id 删除
  const cleared = attachUnitAsset(draft, "npcUnits", 0, null)
  assert.deepEqual(cleared.npcUnits[0], { class: "villager", name: "守卫", x: 1, y: 0 })
  // 清后再清幂等；结构仍合法（省略 dialogue_id = 自动匹配）
  assert.equal(attachUnitAsset(cleared, "npcUnits", 0, null), cleared)
  assert.doesNotThrow(() => inspectBattlefield(draft))
  assert.doesNotThrow(() => inspectBattlefield(switched))
  // 换角色后可再固定新角色的对话组（attach → setUnitMeta 组合）
  const refixed = setUnitMeta(switched, "npcUnits", 0, { dialogueId: "bargain" })
  assert.equal(refixed.npcUnits[0].asset_id, "npc_merchant")
  assert.equal(refixed.npcUnits[0].dialogue_id, "bargain")
  assert.doesNotThrow(() => inspectBattlefield(refixed))
})

// ---------------------------------------------------------------------------
// 四类引用共存：inspect 通过 + JSON 往返保真（导入/发布链路不丢字段）
// ---------------------------------------------------------------------------

test("四类素材引用共存：inspect 通过且 JSON 往返保真", () => {
  let draft = makeDraft()
  draft = placeProp(draft, "pine_tree", 1, 1)
  draft = placeProp(draft, "bush", 1, 1)
  draft = placeBuilding(draft, { assetId: "watchtower", x: 0, y: 1 })
  draft = attachUnitAsset(draft, "enemyUnits", 0, "boss_lich")
  draft = {
    ...draft,
    tile_overrides: { "0,0": { asset_id: "terra_moss" } },
  }
  const report = inspectBattlefield(draft) // 不抛错 = 结构通过
  assert.ok(Array.isArray(report.warnings))
  const roundTrip = JSON.parse(JSON.stringify(draft))
  assert.deepEqual(roundTrip, draft)
  // 形状对照 Godot loader：props 条目 {x,y,asset_id}；buildings 五字段；
  // tile_overrides key "x,y" 值 {asset_id}
  for (const prop of roundTrip.props) {
    assert.deepEqual(Object.keys(prop).sort(), ["asset_id", "x", "y"])
  }
  for (const building of roundTrip.buildings) {
    assert.deepEqual(Object.keys(building).sort(), ["asset_id", "instance_id", "rotation", "x", "y"])
  }
  assert.deepEqual(roundTrip.tile_overrides["0,0"], { asset_id: "terra_moss" })
  assert.equal(roundTrip.enemyUnits[0].asset_id, "boss_lich")
})

test("placeUnit 后 attachUnitAsset 组合可撤销链路（每步独立命令）", () => {
  let draft = makeDraft()
  draft = placeUnit(draft, "enemyUnits", "archer", 1, 1)
  draft = attachUnitAsset(draft, "enemyUnits", 1, "ranger_green")
  assert.equal(draft.enemyUnits[1].class, "archer")
  assert.equal(draft.enemyUnits[1].asset_id, "ranger_green")
  inspectBattlefield(draft) // 不抛错 = 结构通过
})

test("不规则地基允许缺口共用，外伸阻挡，旋转和缩放以原矩形为准", () => {
  const footprints = { shop: { w: 2, h: 2, cells: [[0, 0], [0, 1], [1, 1], [0, 2]] } }
  const shop = { assetId: "shop", x: 0, y: 0 }
  const doc = placeBuilding(makeDraft(), shop, { footprints })
  const entry = doc.buildings[0]
  assert.deepEqual(buildingOccupiedCells({ ...entry, x: 1, rotation: 1 }, footprints), [[0,0], [1,0], [2,0], [1,1]])
  assert.equal(buildingOccupiedCells({ ...entry, scale: 2 }, footprints).length, 16)
  assert.doesNotThrow(() => placeBuilding(doc, { assetId: "box", x: 1, y: 0 }, { footprints }))
  assert.throws(() => placeBuilding(doc, { assetId: "box", x: 0, y: 2 }, { footprints }), /重叠/)
  assert.throws(() => placeBuilding(makeDraft(), { ...shop, rotation: 1 }, { footprints }), /越界/)
})
