// editor/playbackClock.test.mjs — PixelEffectPlayer 帧推进纯逻辑的可复现测试。
// 覆盖：低帧率（1–3 fps）推进、正常帧率步进、循环回卷、单次末帧停止、
// 单次末帧重播判定、倍速、暂停后从当前游标续播、大 dt 单 tick 的有界推进。
import { test } from "node:test"
import assert from "node:assert/strict"
import { advanceTick, shouldReplayFromStart } from "./playbackClock.mjs"

/** 模拟 rAF：每帧 dt 秒（组件已钳 ≤0.1s），跑 count 个 tick，返回最终游标。 */
function runTicks(cursor, dt, count, params) {
  let state = { frame: cursor.frame, acc: cursor.acc }
  for (let i = 0; i < count; i += 1) {
    state = advanceTick(state, dt, params)
    if (!state.playing) break
  }
  return state
}

test("1fps 能推进（旧版 0.25s 封顶会卡死）", () => {
  // 60 个 tick × 1/60s = 1s 墙钟 → 1fps 应走满一整帧。
  const state = runTicks({ frame: 0, acc: 0 }, 1 / 60, 60, { fps: 1, speed: 1, total: 10, loop: true })
  assert.ok(state.frame >= 1, `1fps 一秒后应至少推进 1 帧，实际 ${state.frame}`)
  assert.equal(state.playing, true)
})

test("3fps 能推进（step 1/3 > 旧版 0.25 封顶）", () => {
  // 0.5s 墙钟 = 30 tick；step≈0.333s → 推进 1 帧。
  const state = runTicks({ frame: 0, acc: 0 }, 1 / 60, 30, { fps: 3, speed: 1, total: 10, loop: true })
  assert.equal(state.frame, 1)
})

test("12fps 正常步进：攒满 step 才走，acc 保留部分进度", () => {
  const params = { fps: 12, speed: 1, total: 10, loop: true }
  const step = 1 / 12
  // 4 个 1/60 tick = 0.0667s < step → 不动。
  let state = runTicks({ frame: 0, acc: 0 }, 1 / 60, 4, params)
  assert.equal(state.frame, 0)
  assert.ok(state.acc > 0 && state.acc < step)
  // 第 5 个 tick 攒满 step → 走 1 帧。
  state = advanceTick(state, 1 / 60, params)
  assert.equal(state.frame, 1)
})

test("循环模式末帧回卷到第 0 帧", () => {
  // acc 攒到只差一个 step（真实运行中 acc 恒 < step）。
  const state = advanceTick({ frame: 3, acc: 1 / 12 - 0.01 }, 0.016, { fps: 12, speed: 1, total: 4, loop: true })
  assert.equal(state.frame, 0)
  assert.equal(state.playing, true)
})

test("单次模式到末帧停止播放", () => {
  // 单次模式同理：只差一个 step 时走最后一步并停。
  const state = advanceTick({ frame: 3, acc: 1 / 12 - 0.01 }, 0.016, { fps: 12, speed: 1, total: 4, loop: false })
  assert.equal(state.frame, 3)
  assert.equal(state.playing, false)
})

test("单次停在末帧后应从头重播；循环/未到末帧不需要", () => {
  assert.equal(shouldReplayFromStart(3, { total: 4, loop: false }), true)
  assert.equal(shouldReplayFromStart(2, { total: 4, loop: false }), false)
  assert.equal(shouldReplayFromStart(3, { total: 4, loop: true }), false)
})

test("暂停后从当前游标续播（跳帧后 acc 清零）", () => {
  // 用户手动跳到第 5 帧后按播放：advanceTick 从传入游标起算，不从旧游标回跳。
  const state = advanceTick({ frame: 5, acc: 0 }, 1 / 60, { fps: 12, speed: 1, total: 24, loop: true })
  assert.equal(state.frame, 5) // 单 tick 0.0167s < step 0.0833：停留当前帧
  const state2 = runTicks({ frame: 5, acc: 0 }, 1 / 60, 6, { fps: 12, speed: 1, total: 24, loop: true })
  assert.equal(state2.frame, 6) // 6 tick = 0.1s ≥ step 0.0833：从 5 走到 6（不是从旧游标数起）
})

test("2 倍速让推进加倍", () => {
  // 33 tick × 1/60s × speed2 ≈ 1.1s 有效时长 → 1fps 推进 1 帧（余约 0.1s 部分进度）。
  const state = runTicks({ frame: 0, acc: 0 }, 1 / 60, 33, { fps: 1, speed: 2, total: 10, loop: true })
  assert.equal(state.frame, 1)
  assert.ok(state.acc > 0.09 && state.acc < 1, `余量应约 0.1s，实际 ${state.acc}`)
})

test("大 dt（后台切回，钳 0.1s）单 tick 有界推进且 acc 不失控", () => {
  // fps12 speed2：单 tick acc=0.2 → 连走 2 帧后剩 0.033，不会雪崩。
  const state = advanceTick({ frame: 0, acc: 0 }, 0.1, { fps: 12, speed: 2, total: 100, loop: true })
  assert.equal(state.frame, 2)
  assert.ok(state.acc < 1 / 12, `acc 应清到 step 以下，实际 ${state.acc}`)
})

test("推进后 acc 始终小于一个 step（无累积溢出）", () => {
  for (const fps of [1, 3, 12, 30, 60]) {
    const params = { fps, speed: 1, total: 5, loop: true }
    let state = { frame: 0, acc: 0 }
    for (let i = 0; i < 600; i += 1) {
      state = advanceTick(state, 1 / 60, params)
      assert.ok(state.acc < 1 / fps, `fps=${fps} 第 ${i} tick acc=${state.acc} 溢出`)
    }
  }
})
