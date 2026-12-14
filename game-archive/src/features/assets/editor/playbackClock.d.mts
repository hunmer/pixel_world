// editor/playbackClock.d.mts — playbackClock.mjs 的类型声明（PixelEffectPlayer.tsx 消费）。
export interface PlaybackCursor {
	frame: number
	acc: number
}

export interface PlaybackParams {
	fps: number
	speed: number
	total: number
	loop: boolean
}

export interface PlaybackTick extends PlaybackCursor {
	playing: boolean
}

export function advanceTick(cursor: PlaybackCursor, dt: number, params: PlaybackParams): PlaybackTick
export function shouldReplayFromStart(frame: number, params: { total: number; loop: boolean }): boolean
