import assert from "node:assert/strict"
import test from "node:test"
import { placeBuilding, placeProp, removeBuilding, setTileOverride } from "./battlefield.mjs"
import {
  addSceneLayer, deleteSceneLayer, editSceneLayers, mergeSceneLayerDown, normalizeSceneLayerWrite,
  readSceneLayers, sceneLayerTileStacks, setSceneLayerOpacity, withoutSceneLayerMetadata,
} from "./sceneLayers.mjs"
import { applyRegionMove, applyRegionRotation } from "../src/features/maps/regionOps.mjs"

const base = () => ({
  rows: ["......", "......", "......", "......", "......", "......"],
  playerUnits: [{ classId: "soldier", x: 0, y: 0 }],
  enemyUnits: [{ classId: "soldier", x: 5, y: 5 }],
  tile_overrides: { "1,1": { asset_id: "moss" } },
  props: [{ x: 1, y: 2, asset_id: "oak" }],
  buildings: [{ x: 2, y: 2, asset_id: "mill", instance_id: "mill-1", rotation: 0 }],
})

function populated() {
  const layered = addSceneLayer(base(), "town", "城镇")
  return editSceneLayers(layered, (doc) => placeBuilding(
    placeProp(setTileOverride(doc, 1, 1, "road"), "reed", 2, 1),
    { x: 3, y: 3, assetId: "house", instanceId: "house-1" },
  ))
}

test("旧地图透明迁移；删顶层露出方块，只移除该层植物和建筑", () => {
  const source = base()
  assert.equal(readSceneLayers(source).length, 1)
  assert.equal(deleteSceneLayer(source, "base"), source)
  const doc = populated()
  assert.deepEqual(Object.keys(doc.tile_overrides), ["1,1"])
  assert.equal(doc.tile_overrides["1,1"].asset_id, "road")
  assert.deepEqual(withoutSceneLayerMetadata(deleteSceneLayer(doc, "town")), source)
})

test("透明度仅用于预览；向下合并保留上层方块和所有摆放", () => {
  const doc = populated()
  const faded = setSceneLayerOpacity(doc, "town", 0.25)
  assert.deepEqual(sceneLayerTileStacks(faded).get("1,1"), [
    { assetId: "moss", opacity: 1 }, { assetId: "road", opacity: 0.25 },
  ])
  assert.deepEqual(withoutSceneLayerMetadata(doc), withoutSceneLayerMetadata(faded))
  const merged = mergeSceneLayerDown(faded, "town")
  assert.deepEqual(readSceneLayers(merged).map((layer) => layer.id), ["base"])
  assert.deepEqual(withoutSceneLayerMetadata(merged), withoutSceneLayerMetadata(doc))
  assert.throws(() => setSceneLayerOpacity(doc, "town", Infinity), { path: "editor_scene_layers" })
})

test("正常编辑操作保留建筑归属；擦除清掉同格的所有覆盖层", () => {
  const doc = populated()
  const changed = editSceneLayers(doc, (input) => placeBuilding(removeBuilding(input, "mill-1"), {
    x: 2, y: 3, assetId: "mill", instanceId: "mill-1", rotation: 1,
  }))
  assert.equal(readSceneLayers(changed)[0].buildings[0].y, 3)
  const erased = editSceneLayers(changed, (input) => setTileOverride(input, 1, 1, null))
  assert.equal(sceneLayerTileStacks(erased).has("1,1"), false)
  assert.equal(erased.tile_overrides, undefined)
})

test("移动和旋转整个选区时，底下看不见的方块和植物也保留原图层", () => {
  const doc = populated()
  const rect = { x: 1, y: 1, width: 3, height: 3 }
  const moved = applyRegionMove(doc, rect, 1, 1).document
  assert.deepEqual(sceneLayerTileStacks(moved).get("2,2")?.map(({ assetId }) => assetId), ["moss", "road"])
  assert.deepEqual(readSceneLayers(moved).map(({ plants }) => plants.map((plant) => [plant.x, plant.y])), [[[2, 3]], [[3, 2]]])
  const turned = applyRegionRotation(doc, rect, 1).document
  assert.deepEqual(sceneLayerTileStacks(turned).get("3,1")?.map(({ assetId }) => assetId), ["moss", "road"])
  assert.deepEqual(readSceneLayers(turned).map(({ plants }) => plants.map((plant) => [plant.x, plant.y])), [[[2, 1]], [[3, 2]]])
})

test("保存重载保留完整层；旧客户端仍可以写平面字段", () => {
  const doc = populated()
  const cloned = JSON.parse(JSON.stringify(doc))
  assert.deepEqual(normalizeSceneLayerWrite(cloned), doc)
  assert.deepEqual(normalizeSceneLayerWrite(cloned, doc), doc)
  const external = JSON.parse(JSON.stringify(setTileOverride(placeProp(doc, "pine", 5, 1), 0, 0, "road")))
  const saved = normalizeSceneLayerWrite(external, doc)
  assert.deepEqual(readSceneLayers(saved).map(({ plants }) => plants.map(({ asset_id }) => asset_id)), [["oak"], ["reed", "pine"]])
  assert.equal(readSceneLayers(saved)[1].tiles["0,0"].asset_id, "road")
  assert.throws(() => normalizeSceneLayerWrite({ ...doc, editor_scene_layers: [] }), { path: "editor_scene_layers" })
})
