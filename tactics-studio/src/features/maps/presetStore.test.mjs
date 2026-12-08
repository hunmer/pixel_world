// presetStore.test.mjs — 区域预设持久化测试（内存 storage，不依赖浏览器）。
// node 直跑（沙箱限制：不用 node --test 子进程）。
import test from "node:test"
import assert from "node:assert/strict"
import {
  presetStorageKey,
  validatePreset,
  serializePresetList,
  deserializePresetList,
  upsertPreset,
  removePreset,
  loadPresets,
  savePresets,
} from "./presetStore.mjs"

function makePreset(overrides = {}) {
  return {
    id: "preset-1",
    name: "前哨阵地",
    createdAt: "2026-12-07T03:00:00.000Z",
    snapshot: {
      width: 2,
      height: 2,
      terrain: [
        ["plain", "forest"],
        ["mountain", "plain"],
      ],
      units: [{ side: "playerUnits", classId: "swordsman", dx: 0, dy: 1 }],
      z: [
        [2, 2],
        [5, 2],
      ],
    },
    ...overrides,
  }
}

function makeStorage() {
  const map = new Map()
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, value)
    },
  }
}

test("presetStorageKey 按地图 id 隔离", () => {
  assert.equal(presetStorageKey("map_a"), "tactics-studio.presets.v1:map_a")
  assert.notEqual(presetStorageKey("map_a"), presetStorageKey("map_b"))
})

test("validatePreset 合法预设通过；非法形状逐项拒绝", () => {
  assert.deepEqual(validatePreset(makePreset()), { ok: true, preset: makePreset() })
  assert.equal(validatePreset(null).ok, false)
  assert.equal(validatePreset({ ...makePreset(), id: "" }).ok, false)
  assert.equal(validatePreset({ ...makePreset(), name: "" }).ok, false)
  assert.equal(validatePreset({ ...makePreset(), createdAt: "" }).ok, false)
  assert.equal(validatePreset({ ...makePreset(), snapshot: null }).ok, false)
  assert.equal(validatePreset({ ...makePreset(), snapshot: { ...makePreset().snapshot, width: 0 } }).ok, false)
  // terrain 形状与宽高不符
  assert.equal(
    validatePreset({ ...makePreset(), snapshot: { ...makePreset().snapshot, terrain: [["plain"]] } }).ok,
    false,
  )
  // z 层越界（>16）
  assert.equal(
    validatePreset({ ...makePreset(), snapshot: { ...makePreset().snapshot, z: [[2, 2], [99, 2]] } }).ok,
    false,
  )
  // 单位 side 非法
  assert.equal(
    validatePreset({
      ...makePreset(),
      snapshot: { ...makePreset().snapshot, units: [{ side: "neutral", classId: "swordsman", dx: 0, dy: 0 }] },
    }).ok,
    false,
  )
  // z 可省略（无高度预设）
  const noZ = makePreset()
  delete noZ.snapshot.z
  assert.equal(validatePreset(noZ).ok, true)
})

test("serialize/deserialize 往返；损坏数据整体拒绝", () => {
  const list = [makePreset()]
  const raw = serializePresetList(list)
  const back = deserializePresetList(raw)
  assert.equal(back.ok, true)
  assert.deepEqual(back.list, list)
  assert.equal(deserializePresetList("not json").ok, false)
  assert.equal(deserializePresetList("{}").ok, false)
  assert.equal(deserializePresetList('{"version":2,"presets":[]}').ok, false)
  // 列表内单条损坏 → 整体拒绝
  assert.equal(deserializePresetList('{"version":1,"presets":[{"id":""}]}').ok, false)
})

test("upsertPreset：同 id 替换原位、新 id 前插、上限 50", () => {
  const a = makePreset()
  const b = makePreset({ id: "preset-2", name: "桥梁" })
  const next = upsertPreset([a], b)
  assert.deepEqual(next, [b, a])
  const replaced = makePreset({ name: "改名" })
  assert.deepEqual(upsertPreset(next, replaced), [b, replaced])
  assert.throws(() => upsertPreset([a], { ...a, name: "" }))
  // 上限：塞 52 条，保留前 50
  let long = []
  for (let i = 0; i < 52; i += 1) long = upsertPreset(long, makePreset({ id: `p${i}` }))
  assert.equal(long.length, 50)
  assert.equal(long[0].id, "p51")
})

test("removePreset 过滤", () => {
  const a = makePreset()
  const b = makePreset({ id: "preset-2" })
  assert.deepEqual(removePreset([a, b], "preset-2"), [a])
  assert.deepEqual(removePreset([a], "missing"), [a])
})

test("load/save：内存 storage 往返、损坏降级空列表、无 storage 安全", () => {
  const storage = makeStorage()
  const list = [makePreset()]
  // 空存储
  assert.deepEqual(loadPresets(storage, "map_a"), [])
  assert.equal(savePresets(storage, "map_a", list), true)
  assert.deepEqual(loadPresets(storage, "map_a"), list)
  // 地图隔离
  assert.deepEqual(loadPresets(storage, "map_b"), [])
  // 损坏数据降级
  storage.setItem(presetStorageKey("map_c"), "{broken")
  assert.deepEqual(loadPresets(storage, "map_c"), [])
  // 无 storage（SSR/隐私模式）
  assert.deepEqual(loadPresets(null, "map_a"), [])
  assert.equal(savePresets(null, "map_a", list), false)
})

// —— 五层快照（map_editor.gd 端口）：tileOverrides / props / 单位元数据 ——

test("validatePreset：五层快照（覆盖/植物/单位元数据）合法通过并往返", () => {
  const fiveLayer = makePreset({
    snapshot: {
      width: 2,
      height: 2,
      terrain: [
        ["plain", "forest"],
        ["mountain", "plain"],
      ],
      z: [
        [2, 2],
        [5, 2],
      ],
      tileOverrides: { "1,1": "assetA", "0,0": "assetB" },
      props: [
        { dx: 0, dy: 0, assetId: "prop1" },
        { dx: 1, dy: 1, assetId: "prop2" },
      ],
      units: [
        {
          side: "enemyUnits",
          classId: "berserker",
          dx: 1,
          dy: 0,
          level: 4,
          name: "血斧",
          characterId: "char_axe",
          isBoss: true,
        },
      ],
    },
  })
  assert.equal(validatePreset(fiveLayer).ok, true)
  const back = deserializePresetList(serializePresetList([fiveLayer]))
  assert.equal(back.ok, true)
  assert.deepEqual(back.list[0], fiveLayer)
})

test("validatePreset：五层快照非法条目逐项拒绝", () => {
  const base = () => makePreset().snapshot
  // 覆盖：键越界 / 非法键 / 空 id
  assert.equal(
    validatePreset(makePreset({ snapshot: { ...base(), tileOverrides: { "2,0": "assetA" } } })).ok,
    false,
    "覆盖键越界",
  )
  assert.equal(
    validatePreset(makePreset({ snapshot: { ...base(), tileOverrides: { "x,y": "assetA" } } })).ok,
    false,
    "覆盖键非法",
  )
  assert.equal(
    validatePreset(makePreset({ snapshot: { ...base(), tileOverrides: { "0,0": "" } } })).ok,
    false,
    "覆盖空 id",
  )
  // 植物：越界 / 空 assetId
  assert.equal(
    validatePreset(makePreset({ snapshot: { ...base(), props: [{ dx: 5, dy: 0, assetId: "p" }] } })).ok,
    false,
    "植物越界",
  )
  assert.equal(
    validatePreset(makePreset({ snapshot: { ...base(), props: [{ dx: 0, dy: 0, assetId: "" }] } })).ok,
    false,
    "植物空 id",
  )
  // 单位元数据：level 越界 / name 非串 / characterId 空 / isBoss 非布尔
  const unitMeta = (meta) =>
    makePreset({ snapshot: { ...base(), units: [{ side: "playerUnits", classId: "swordsman", dx: 0, dy: 0, ...meta }] } })
  assert.equal(validatePreset(unitMeta({ level: 10 })).ok, false, "level>9")
  assert.equal(validatePreset(unitMeta({ level: 0 })).ok, false, "level<1")
  assert.equal(validatePreset(unitMeta({ name: 42 })).ok, false, "name 非串")
  assert.equal(validatePreset(unitMeta({ characterId: "" })).ok, false, "characterId 空")
  assert.equal(validatePreset(unitMeta({ isBoss: "yes" })).ok, false, "isBoss 非布尔")
  // 合法元数据通过
  assert.equal(validatePreset(unitMeta({ level: 3, name: "罗兰", characterId: "char_1", isBoss: false })).ok, true)
})
