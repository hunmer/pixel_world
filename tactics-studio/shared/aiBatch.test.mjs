import assert from "node:assert/strict"
import { test } from "node:test"

import {
  BATCH_OPS,
  applyAiBatch,
  createLocalTemplateSource,
  describeDocumentChanges,
  validateAiBatch,
} from "./aiBatch.mjs"

const fixtureDocument = () => ({
  name: "批次测试",
  rows: [".f.", "...", "w.."],
  playerUnits: [{ class: "swordsman", x: 2, y: 0 }],
  enemyUnits: [{ class: "berserker", x: 2, y: 2 }],
})

test("applyAiBatch 执行地形命令序列并给出 summary/counts", () => {
  const document = fixtureDocument()
  const commands = [
    { op: "setTerrain", x: 0, y: 0, terrainId: "forest" },
    { op: "setTerrain", x: 1, y: 1, terrainId: "sand" },
  ]
  const result = applyAiBatch(document, commands)
  assert.equal(result.ok, true)
  assert.equal(result.document.rows[0], "ff.")
  assert.equal(result.document.rows[1], ".s.")
  assert.equal(result.counts.setTerrain, 2)
  assert.ok(result.changes[0].summary.includes("平原"))
  // 原文档不被修改
  assert.equal(document.rows[0], ".f.")
})

test("applyAiBatch 命令失败时整批拒绝并带命令级错误位置", () => {
  const document = fixtureDocument()
  const commands = [
    { op: "setTerrain", x: 0, y: 0, terrainId: "forest" },
    { op: "placeBuilding", x: 0, y: 0 }, // 缺 assetId
  ]
  const result = applyAiBatch(document, commands)
  assert.equal(result.ok, false)
  assert.equal(result.index, 1)
  assert.ok(result.path.startsWith("commands[1]."))
  assert.ok(!("document" in result))
})

test("applyAiBatch 拒绝未知命令", () => {
  const result = applyAiBatch(fixtureDocument(), [{ op: "nuke", x: 0, y: 0 }])
  assert.equal(result.ok, false)
  assert.equal(result.path, "commands[0].op")
  assert.ok(result.message.includes("未知命令"))
})

test("applyAiBatch 选区约束：目标格超出选区即拒绝", () => {
  const commands = [{ op: "setTerrain", x: 2, y: 2, terrainId: "forest" }]
  const result = applyAiBatch(fixtureDocument(), commands, {
    selection: { x: 0, y: 0, width: 2, height: 2 },
  })
  assert.equal(result.ok, false)
  assert.equal(result.index, 0)
  assert.ok(result.message.includes("超出选区"))
})

test("applyAiBatch 素材约束：assetId 不在可用集合即拒绝", () => {
  const commands = [{ op: "placeProp", assetId: "plant-a", x: 1, y: 1 }]
  const limited = applyAiBatch(fixtureDocument(), commands, { assetIds: ["plant-b"] })
  assert.equal(limited.ok, false)
  assert.ok(limited.message.includes("不在可用素材集合"))
  const allowed = applyAiBatch(fixtureDocument(), commands, { assetIds: ["plant-a"] })
  assert.equal(allowed.ok, true)
  assert.equal(allowed.document.props.length, 1)
})

test("applyAiBatch 过期修订拒绝（stale）", () => {
  const result = applyAiBatch(fixtureDocument(), [], { baseRevision: 3, revision: 5 })
  assert.equal(result.ok, false)
  assert.equal(result.stale, true)
  assert.equal(result.baseRevision, 3)
  assert.equal(result.revision, 5)
  // 基准一致时放行
  const fresh = applyAiBatch(fixtureDocument(), [], { baseRevision: 5, revision: 5 })
  assert.equal(fresh.ok, true)
})

test("applyAiBatch 命令数超上限拒绝", () => {
  const commands = new Array(5001).fill({ op: "ensureBlockLayout" })
  const result = applyAiBatch(fixtureDocument(), commands)
  assert.equal(result.ok, false)
  assert.ok(result.message.includes("超过上限"))
})

test("applyAiBatch moveUnit summary 带原坐标", () => {
  const result = applyAiBatch(fixtureDocument(), [
    { op: "moveUnit", side: "playerUnits", index: 0, x: 1, y: 0 },
  ])
  assert.equal(result.ok, true)
  assert.ok(result.changes[0].summary.includes("(2,0)"))
  assert.ok(result.changes[0].summary.includes("(1,0)"))
  assert.equal(result.document.playerUnits[0].x, 1)
})

test("validateAiBatch 深校验失败时保留 changes 与 validation 位置", () => {
  // placeUnit 对水格自带校验；真正只有深校验能抓的组合错误：地形改水淹没脚下单位。
  const commands = [
    { op: "setTerrain", x: 2, y: 0, terrainId: "water" },
    { op: "setTileOverride", x: 1, y: 1, assetId: "terrain-x" },
  ]
  const result = validateAiBatch(fixtureDocument(), commands)
  assert.equal(result.ok, false)
  assert.ok(result.validation)
  assert.equal(result.validation.path, "playerUnits[0]")
  assert.ok(result.validation.message.includes("water"))
  assert.equal(result.changes.length, 2)
})

test("validateAiBatch 通过时返回 warnings", () => {
  const result = validateAiBatch(fixtureDocument(), [])
  assert.equal(result.ok, true)
  assert.ok(Array.isArray(result.warnings))
})

test("describeDocumentChanges 输出地形/单位/覆盖/高度差异", () => {
  const before = fixtureDocument()
  // 注意顺序：显式 block_layout 后 setTerrain 只读（地形与高度联动后续阶段开放），
  // 因此地形/单位/覆盖命令在前，高度命令最后。
  const applied = applyAiBatch(before, [
    { op: "setTerrain", x: 0, y: 0, terrainId: "mountain" },
    { op: "setTileOverride", x: 1, y: 1, assetId: "terrain-x" },
    { op: "placeUnit", side: "enemyUnits", classId: "archer", x: 0, y: 1 },
    { op: "ensureBlockLayout" },
    { op: "setBlockHeight", x: 2, y: 2, z: 7 },
  ])
  assert.equal(applied.ok, true)
  const diff = describeDocumentChanges(before, applied.document)
  assert.deepEqual(diff.terrain[0], { x: 0, y: 0, from: "plain", to: "mountain" })
  assert.equal(diff.units.length, 1)
  assert.equal(diff.units[0].kind, "added")
  assert.equal(diff.units[0].side, "enemyUnits")
  assert.deepEqual(diff.tileOverrides[0], { cell: "1,1", from: null, to: "terrain-x" })
  // 隐式 → 显式布局：只记 kind=explicit（不逐格罗列隐式推导值）
  assert.deepEqual(diff.heights, [{ kind: "explicit" }])
  // 两个显式布局之间逐格比较高度
  const base = applyAiBatch(before, [{ op: "ensureBlockLayout" }]).document
  const stepped = applyAiBatch(base, [{ op: "setBlockHeight", x: 2, y: 2, z: 7 }]).document
  const heightDiff = describeDocumentChanges(base, stepped)
  assert.deepEqual(heightDiff.heights, [{ cell: "2,2", from: 2, to: 7 }])
})

test("本地模板 terrain-fill：跳过已是目标地形的格子", () => {
  const source = createLocalTemplateSource()
  const result = source.buildBatch({
    document: fixtureDocument(),
    revision: 4,
    selection: { x: 0, y: 0, width: 3, height: 1 },
    template: "terrain-fill",
    params: { terrainId: "forest" },
  })
  assert.equal(result.ok, true)
  assert.equal(result.baseRevision, 4)
  // (1,0) 已是 forest，只剩 (0,0) 与 (2,0)
  assert.deepEqual(
    result.commands.map((command) => [command.x, command.y]),
    [[0, 0], [2, 0]],
  )
})

test("本地模板 scatter-props：交错格摆放", () => {
  const source = createLocalTemplateSource()
  const result = source.buildBatch({
    document: fixtureDocument(),
    selection: { x: 0, y: 0, width: 2, height: 2 },
    template: "scatter-props",
    params: { assetId: "bush-a" },
  })
  assert.equal(result.ok, true)
  assert.deepEqual(
    result.commands.map((command) => [command.x, command.y]),
    [[0, 0], [1, 1]],
  )
  const applied = applyAiBatch(fixtureDocument(), result.commands)
  assert.equal(applied.ok, true)
  assert.equal(applied.document.props.length, 2)
})

test("本地模板 step-heights：逐行阶梯并夹紧到 0..16", () => {
  const source = createLocalTemplateSource()
  const result = source.buildBatch({
    document: fixtureDocument(),
    selection: { x: 0, y: 0, width: 1, height: 3 },
    template: "step-heights",
    params: { base: 15, step: 1 },
  })
  assert.equal(result.ok, true)
  assert.equal(result.commands[0].op, "ensureBlockLayout")
  const zs = result.commands.filter((command) => command.op === "setBlockHeight").map((command) => command.z)
  assert.deepEqual(zs, [15, 16, 16])
  const applied = applyAiBatch(fixtureDocument(), result.commands)
  assert.equal(applied.ok, true)
  const cell = applied.document.block_layout.cells.find((entry) => entry.x === 0 && entry.y === 2)
  assert.equal(cell.z, 16)
})

test("本地模板缺少选区或参数时报错", () => {
  const source = createLocalTemplateSource()
  const noSelection = source.buildBatch({ document: fixtureDocument(), template: "terrain-fill", params: { terrainId: "forest" } })
  assert.equal(noSelection.ok, false)
  assert.ok(noSelection.error.includes("选区"))
  const noParam = source.buildBatch({
    document: fixtureDocument(),
    selection: { x: 0, y: 0, width: 1, height: 1 },
    template: "terrain-fill",
  })
  assert.equal(noParam.ok, false)
  assert.ok(noParam.error.includes("terrainId"))
  const unknown = source.buildBatch({
    document: fixtureDocument(),
    selection: { x: 0, y: 0, width: 1, height: 1 },
    template: "magic",
  })
  assert.equal(unknown.ok, false)
  assert.ok(unknown.error.includes("未知模板"))
})

test("模板批次走完整试算链路（validate → apply → 差异）", () => {
  const source = createLocalTemplateSource()
  const document = fixtureDocument()
  const built = source.buildBatch({
    document,
    revision: 2,
    selection: { x: 0, y: 0, width: 3, height: 3 },
    template: "terrain-fill",
    params: { terrainId: "grass" },
  })
  assert.equal(built.ok, true)
  const preview = validateAiBatch(document, built.commands, { baseRevision: built.baseRevision, revision: 2 })
  assert.equal(preview.ok, true)
  assert.equal(preview.counts.setTerrain, 9)
  const applied = applyAiBatch(document, built.commands)
  assert.equal(applied.ok, true)
  const diff = describeDocumentChanges(document, applied.document)
  assert.equal(diff.terrain.length, 9)
  assert.equal(diff.truncated, false)
})

test("BATCH_OPS 覆盖全部人工作业命令入口", () => {
  assert.deepEqual([...BATCH_OPS], [
    "setTerrain", "setBlockHeight", "ensureBlockLayout", "setTileOverride",
    "placeProp", "removeProp", "placeBuilding", "removeBuilding",
    "attachUnitAsset", "placeUnit", "moveUnit", "setVictory",
  ])
})
