import assert from "node:assert/strict"
import test from "node:test"
import { BoxGeometry, InstancedMesh, Matrix4, OrthographicCamera } from "three"
import { canEdgePan } from "./edgePan.mjs"

function mapView() {
  const terrain = new InstancedMesh(new BoxGeometry(8, 2, 4), undefined, 1)
  terrain.setMatrixAt(0, new Matrix4())
  const camera = new OrthographicCamera(-5, 5, 4, -4)
  camera.position.set(10, 10, 10)
  camera.lookAt(0, 0, 0)
  return { camera, terrain }
}

test("缩放后仅在视口容不下整张地图时允许边缘平移", () => {
  const view = mapView()
  assert.equal(canEdgePan(view), false)
  view.camera.zoom = 1.25
  assert.equal(canEdgePan(view), true)
  view.camera.zoom = 0.75
  assert.equal(canEdgePan(view), false)
})

test("按地图投影视口宽高分别判断，手动平移不改变全图缩放阈值", () => {
  const view = mapView()
  view.camera.position.x += 20
  assert.equal(canEdgePan(view), false)
  view.camera.top = 2.5
  view.camera.bottom = -2.5
  assert.equal(canEdgePan(view), true)
  view.camera.top = 4
  view.camera.bottom = -4
  view.camera.left = -4
  view.camera.right = 4
  assert.equal(canEdgePan(view), true)
})

test("没有地形时不允许边缘平移", () => {
  const view = mapView()
  assert.equal(canEdgePan({ ...view, terrain: null }), false)
})
