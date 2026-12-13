import test from "node:test"
import assert from "node:assert/strict"
import { bake, validateWeapon } from "./weapon.mjs"

const start = { x: 22, y: 45, rot: 175, scale: 0.8, flipX: false, flipY: false, visible: true, zOrder: "front" }
const end = { ...start, x: 42, rot: -175, zOrder: "behind" }
const track = bake({ interp: "linear", keyframes: { 2: start, 12: end }, masks: { 2: [[22, 45]] } })

test("握点插值走最短角度，两端持帧，遮挡层只在关键帧切换", () => {
  const frames = track.bakedFrames
  assert.equal(frames.length, 16)
  assert.deepEqual(frames[0], start)
  assert.deepEqual(frames[7], { ...start, x: 32, rot: 180 })
  assert.deepEqual(frames[15], end)
  assert.deepEqual(bake({ ...track, interp: "step" }).bakedFrames[11], start)
})

test("武器校验拒绝缺失的默认轨迹、无效缩放和越界遮罩", () => {
  const weapon = { pivot: [5.5, 24], action: "swing", tracks: { swing: track } }
  assert.equal(validateWeapon(weapon), null)
  assert.equal(validateWeapon({ ...weapon, action: "missing" }).path, "weapon.action")
  for (const patch of [{ masks: { 16: [] } }, { masks: { 0: [[-1, 0]] } }, { bakedFrames: [] },
    { keyframes: { 1: { ...start, scale: 0 } } }]) {
    assert.equal(validateWeapon({ ...weapon, tracks: { swing: { ...track, ...patch } } }).path, "weapon.tracks.swing")
  }
})
