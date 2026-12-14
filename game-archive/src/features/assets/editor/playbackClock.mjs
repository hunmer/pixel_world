// editor/playbackClock.mjs — PixelEffectPlayer 帧进度的纯逻辑（抽出便于 node --test 复现）。
// 设计约束（与组件内 rAF 驱动方式对应）：
// * dt 由调用方钳制（≤0.1s），累加器不再封顶——旧实现封顶 0.25s 会让 1–3 fps 的合法动画
//   永远攒不满一帧（1fps step=1s > 0.25 封顶），改为仅钳 dt：每 tick 至多推进 0.1×speed 秒，
//   while 循环天然把 acc 清到 step 以下，无丢帧雪崩风险。
// * 游标只有一个：手动跳帧 / 切换动画 / 播放推进都走 {frame, acc} 同一份状态，
//   跳帧后 acc 清零，续播从新游标开始而不是旧游标。
// * 单次（非循环）模式播放到末帧即停；停在末帧再按播放 = 从头重播。
/** 单位帧间隔下的推进状态。 */
// -- cursor：当前帧 + 累加器（秒，0 ≤ acc < step）。

/**
 * 推进一个 rAF tick。
 * @param cursor {{frame: number, acc: number}} 当前游标
 * @param dt {number} 本 tick 实际时长（秒，调用方已钳 ≤0.1）
 * @param params {{fps: number, speed: number, total: number, loop: boolean}}
 * @returns {{frame: number, acc: number, playing: boolean}} playing=false 表示单次模式已到末帧
 */
export function advanceTick(cursor, dt, params) {
	const { fps, speed, total, loop } = params
	const step = 1 / Math.max(1, fps)
	let frame = cursor.frame
	let acc = cursor.acc + dt * speed
	let playing = true
	let changed = false
	while (acc >= step) {
		acc -= step
		if (frame + 1 >= total) {
			if (loop) {
				frame = 0
			} else {
				// 单次模式：停在末帧并停止播放。
				frame = total - 1
				playing = false
				changed = true
				break
			}
		} else {
			frame += 1
		}
		changed = true
	}
	if (!changed) return { frame, acc, playing }
	return { frame, acc, playing }
}

/**
 * 单次模式停在末帧后再次按播放：应从头重播。
 * @param frame {number} 当前帧（组件的 frameRef）
 * @param params {{total: number, loop: boolean}}
 * @returns {boolean} true = 需要先复位到第 0 帧再播
 */
export function shouldReplayFromStart(frame, params) {
	return !params.loop && frame >= params.total - 1
}
