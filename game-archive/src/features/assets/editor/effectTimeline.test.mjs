import { test } from "node:test"
import assert from "node:assert/strict"
import { markerRows, snapFrame, waveformPeaks } from "./effectTimeline.mjs"

test("按帧起点吸附，超出动画范围时停在首末帧", () => {
  assert.deepEqual([-1, 0, 7.49 / 61, 7.51 / 61, 1, 2].map(x => snapFrame(x, 61)), [0, 0, 7, 8, 60, 60])
  assert.equal(snapFrame(1, 1), 0)
})

test("按时间合并反相声道，保留末尾尖峰及静音段", () => {
  assert.deepEqual(waveformPeaks([[0, 0, 0.25, 0, 0.1], [0, 0, -0.25, 0, -0.5]], 3), [0, 0.5, 1])
  assert.deepEqual(waveformPeaks([[0, 0]]), [0, 0])
})

test("重叠事件可以独立拖动，后续标记复用空行", () => {
  assert.deepEqual(markerRows([0, 0, 1, 10].map(frame => ({ frame })), 20, 400), [0, 1, 2, 0])
})
