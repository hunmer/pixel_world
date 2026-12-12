import assert from "node:assert/strict"
import test from "node:test"
import { Group, Matrix4, Vector3 } from "three"
import { readMapTorches, setMapTorch, DEFAULT_TORCH_LIGHT } from "../torchBrush.mjs"
import { createTorchMarkers } from "./torchMarkers.mjs"

test("火把标记位于对应地形柱顶，不因亮度为零而消失，移除后清理对象", () => {
  const doc = setMapTorch({}, 1, 0, { ...DEFAULT_TORCH_LIGHT, light_energy: 0 })
  const torches = [...readMapTorches(doc), { x: -1, y: 1 }, { x: 1, y: 1 }]
  const markers = createTorchMarkers(torches, 2, 2, [0, 2, 0, NaN])
  assert.ok(markers)
  const world = new Group()
  world.add(markers.group)
  for (const [index, mesh] of markers.group.children.entries()) {
    assert.equal(mesh.count, 1)
    const matrix = new Matrix4()
    mesh.getMatrixAt(0, matrix)
    const position = new Vector3().setFromMatrixPosition(matrix)
    assert.equal(position.x, 0.5)
    assert.equal(position.z, -0.5)
    assert.ok(Math.abs(position.y - (index === 0 ? 2.18 : 2.46)) < 1e-6)
  }
  markers.dispose()
  assert.equal(world.children.length, 0)
  assert.equal(createTorchMarkers(readMapTorches(setMapTorch(doc, 1, 0, null)), 2, 2, [0, 2, 0, 0]), null)
})
