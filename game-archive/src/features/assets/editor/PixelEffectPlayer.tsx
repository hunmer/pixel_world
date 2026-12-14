// editor/PixelEffectPlayer.tsx — 特效动画共用播放器（effect.pngBase64 PNG atlas 帧序列）。
// 交互参照 game-asset-canvas pixelfx-studio/editor 的 Player（TransportBar / PlayerPanel / Viewport）：
// 播放/暂停、逐帧步进、回首帧/末帧、循环/单次、倍速（0.25 / 0.5 / 1 / 2）；
// 播放时钟 = rAF 累加器（dt 钳 0.1s；帧推进的纯逻辑在 playbackClock.mjs，可被 node --test 复现）：
// 累加器不封顶（旧版封顶 0.25s 会卡死 1–3 fps 的动画），游标单一份——手动跳帧 / 切换动画
// 同步复位游标与累加器，续播从新游标开始；单次模式停在末帧后再按播放 = 从头重播。
// canvas 最近邻采样（imageRendering pixelated）+ 整数倍缩放保持像素清晰；
// 切换 effect（atlas / 帧布局变化）即停旧动画：复位第 0 帧，atlas 按当前 pngBase64 标记，
// 解码完成自动播放（首帧可能全透明，直接播比停在第 0 帧更友好），过渡期不显示旧图。
// 特效与技能编辑器共用本组件，预览跟随选择即时切换。
import { useLayoutEffect, useMemo, useEffect, useRef, useState } from "react"
import { ArrowRightToLine, ChevronLeft, ChevronRight, Pause, Play, Repeat, SkipBack, SkipForward } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { PixelEffectField } from "../descriptor.mjs"
import { PivotCross } from "../previews/PivotCross"
import { advanceTick, shouldReplayFromStart } from "./playbackClock.mjs"
import { ToggleGroup } from "./formControls"

/** 播放倍速档位（对齐 pixelfx-studio TransportBar）。 */
const SPEEDS = [0.25, 0.5, 1, 2]

/** 透明像素底纹（与 CharacterFramesPreview 的 CHECKERBOARD 同款）。 */
const CHECKERBOARD =
	"bg-[repeating-conic-gradient(hsl(var(--muted))_0%_25%,transparent_0%_50%)] bg-[length:16px_16px]"

function positiveInt(value: unknown, fallback: number): number {
	if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.floor(value)
	return fallback
}

function clampedNumber(value: unknown, min: number, max: number): number | undefined {
	if (typeof value !== "number" || !Number.isFinite(value)) return undefined
	return Math.min(max, Math.max(min, value))
}

// 让波形单独订阅播放帧，避免逐帧重绘整个表单、重新校验图集。
export interface EffectTransport {
	frame: number
	seek: (frame: number, play?: boolean) => void
	onFrame?: (frame: number) => void
}

export interface PixelEffectPlayerProps {
	previewScale?: number
	transport?: EffectTransport
	/** 特效动画数据（描述符 effect 字段）；null / undefined = 空态占位。 */
	effect?: PixelEffectField | null
	/** 空态提示文案（技能编辑器传「选择特效后…」，特效编辑器传导入提示）。 */
	emptyHint?: string
	className?: string
}

export function PixelEffectPlayer({ effect, emptyHint, className, transport, previewScale = 1 }: PixelEffectPlayerProps) {
	const pngBase64 = typeof effect?.pngBase64 === "string" ? effect.pngBase64 : ""
	const frameWidth = positiveInt(effect?.frameWidth, 0)
	const frameHeight = positiveInt(effect?.frameHeight, 0)
	const columns = positiveInt(effect?.columns, 1)
	const frameCount = positiveInt(effect?.frameCount, 0)
	const fps = typeof effect?.fps === "number" && Number.isFinite(effect.fps) && effect.fps > 0 ? effect.fps : 12
	const pivotX = clampedNumber(effect?.pivotX, 0, frameWidth)
	const pivotY = clampedNumber(effect?.pivotY, 0, frameHeight)
	const total = frameCount
	const hasData = pngBase64 !== "" && frameWidth > 0 && frameHeight > 0 && total > 0

	const [playing, setPlaying] = useState(false)
	const [frame, setFrame] = useState(0)
	const [loop, setLoop] = useState(true)
	const [speed, setSpeed] = useState(1)
	const [atlas, setAtlas] = useState<HTMLImageElement | null>(null)
	/** atlas 属于哪个 pngBase64（内容寻址）：与当前不一致时只显示解码占位，防旧图闪现。 */
	const [atlasKey, setAtlasKey] = useState("")
	const [atlasError, setAtlasError] = useState("")
	const canvasRef = useRef<HTMLCanvasElement | null>(null)
	const stageRef = useRef<HTMLDivElement | null>(null)
	const [stageSize, setStageSize] = useState({ w: 320, h: 224 })
	const frameRef = useRef(0)
	const accRef = useRef(0)
	const loopRef = useRef(true)
	const speedRef = useRef(1)
	loopRef.current = loop
	speedRef.current = speed

	// 游标统一写入口：手动跳帧 / 切换动画 / 播放推进都改这一份（frameRef + frame 状态），
	// 并清零累加器（acc 是相对当前帧的部分进度，跳帧后清零，续播从新游标起算）。
	function setCursor(next: number) {
		const clamped = Math.min(Math.max(0, next), Math.max(0, total - 1))
		frameRef.current = clamped
		accRef.current = 0
		setFrame(clamped)
	}

	useLayoutEffect(() => {
		if (!transport) return
		transport.seek = (next, play = false) => {
			setCursor(next)
			setPlaying(play && total > 1)
		}
		return () => { transport.seek = () => {} }
	}, [transport, total])

	useLayoutEffect(() => {
		if (!transport) return
		transport.frame = frame
		transport.onFrame?.(frame)
	}, [transport, frame])

	// atlas 解码：data URL 载入 PNG；先清旧图（解码期间显示占位，防旧图闪现），
	// 解码完成按 pngBase64 记 key 并自动播放（首帧可能全透明，直接播更友好）。
	useEffect(() => {
		if (!hasData) {
			setAtlas(null)
			setAtlasKey("")
			setAtlasError("")
			return
		}
		let cancelled = false
		setAtlas(null)
		setAtlasKey("")
		setAtlasError("")
		const image = new Image()
		image.onload = () => {
			if (cancelled) return
			setAtlas(image)
			setAtlasKey(pngBase64)
			setAtlasError("")
			if (total > 1) setPlaying(true)
		}
		image.onerror = () => {
			if (cancelled) return
			setAtlas(null)
			setAtlasKey("")
			setAtlasError("动画 PNG 数据无法解码（pngBase64 不是合法图像）。")
		}
		image.src = `data:image/png;base64,${pngBase64}`
		return () => {
			cancelled = true
		}
		// 仅依赖 png 内容：帧布局变化（同 atlas 换切法）不重新解码。
	}, [hasData, pngBase64, total])

	// 切换动画（atlas / 帧布局变化）即停旧动画：游标复位第 0 帧（累加器随 setCursor 清零）；
	// 播放状态由解码完成回调接管（自动播放）；布局变化但 atlas 未变时保持当前播放状态。
	const effectKey = `${pngBase64}|${frameWidth}x${frameHeight}|${columns}|${total}`
	const effectKeyRef = useRef(effectKey)
	if (effectKeyRef.current !== effectKey) {
		effectKeyRef.current = effectKey
		setCursor(0)
	}

	// 播放时钟：rAF 累加器（dt 钳 0.1s，帧推进纯逻辑见 playbackClock.mjs）。
	useEffect(() => {
		if (!playing || !atlas || total <= 1) return
		let raf = 0
		let last = performance.now()
		const tick = (now: number) => {
			const dt = Math.min(0.1, (now - last) / 1000)
			last = now
			const next = advanceTick(
				{ frame: frameRef.current, acc: accRef.current },
				dt,
				{ fps, speed: speedRef.current, total, loop: loopRef.current },
			)
			accRef.current = next.acc
			if (next.frame !== frameRef.current) {
				frameRef.current = next.frame
				setFrame(next.frame)
			}
			if (!next.playing) {
				// 单次模式：停在末帧并停止播放。
				setPlaying(false)
				return
			}
			raf = requestAnimationFrame(tick)
		}
		raf = requestAnimationFrame(tick)
		return () => cancelAnimationFrame(raf)
	}, [playing, atlas, total, fps])

	// 用动画游标校正音轨，跨过起点、暂停续播和循环时都从相应位置开始。
	const [muted, setMuted] = useState(false)
	const track = effect?.audio
	const sound = useMemo(() => track && new Audio(
		`data:audio/${track.format === "mp3" ? "mpeg" : "wav"};base64,${track.base64}`
	), [track?.format, track?.base64])
	useEffect(() => () => sound?.pause(), [sound])
	useEffect(() => {
		if (!sound || !track) return
		if (muted || !playing || !atlas || frame < track.frame) {
			sound.pause()
			return
		}
		const time = (frame - track.frame) / fps + accRef.current
		if (time >= sound.duration) {
			sound.pause()
			return
		}
		sound.playbackRate = speed
		if (sound.paused || Math.abs(sound.currentTime - time) > 0.08) sound.currentTime = time
		if (sound.paused) void sound.play().catch(() => {}) // 浏览器可能要求用户先点击播放
	}, [sound, track, muted, playing, atlas, frame, fps, speed])

	// 舞台尺寸测量：整数倍缩放像素清晰（不足 1 倍时退 0.25 起的小数缩放）。
	useEffect(() => {
		const node = stageRef.current
		if (!node) return
		const observer = new ResizeObserver(() => setStageSize({ w: node.clientWidth, h: node.clientHeight }))
		observer.observe(node)
		setStageSize({ w: node.clientWidth, h: node.clientHeight })
		return () => observer.disconnect()
	}, [])

	// 帧绘制：从 atlas 按行主序（横向优先）切当前帧，最近邻采样。
	useEffect(() => {
		const canvas = canvasRef.current
		if (!canvas || !atlas) return
		canvas.width = frameWidth
		canvas.height = frameHeight
		const ctx = canvas.getContext("2d")
		if (!ctx) return
		const safeFrame = Math.min(Math.max(0, frame), Math.max(0, total - 1))
		const col = total > 0 ? safeFrame % columns : 0
		const row = total > 0 ? Math.floor(safeFrame / columns) : 0
		ctx.clearRect(0, 0, frameWidth, frameHeight)
		ctx.imageSmoothingEnabled = false
		ctx.drawImage(atlas, col * frameWidth, row * frameHeight, frameWidth, frameHeight, 0, 0, frameWidth, frameHeight)
	}, [atlas, frame, frameWidth, frameHeight, columns, total])

	if (!hasData) {
		return (
			<div className={cn("grid aspect-video w-full max-w-80 place-items-center rounded-lg border border-dashed bg-muted/30 p-6 text-center", className)}>
				<div>
					<p className="text-sm text-muted-foreground">尚无动画数据</p>
					<p className="mt-1 text-xs text-muted-foreground">{emptyHint ?? "导入 PixelFX 动画 JSON 后在此预览。"}</p>
				</div>
			</div>
		)
	}

	const pad = 24
	const fit = Math.min((stageSize.w - pad) / frameWidth, (stageSize.h - pad) / frameHeight)
	const zoom = fit >= 1 ? Math.min(6, Math.floor(fit)) : Math.max(0.25, fit)
	const displayW = Math.max(1, Math.round(frameWidth * zoom))
	const displayH = Math.max(1, Math.round(frameHeight * zoom))
	const safeFrame = Math.min(Math.max(0, frame), Math.max(0, total - 1))
	const canStep = total > 1
	const atlasReady = atlas !== null && atlasKey === pngBase64

	function stepFrame(delta: number) {
		setPlaying(false)
		setCursor(frameRef.current + delta)
	}

	function togglePlay() {
		if (!playing && shouldReplayFromStart(frameRef.current, { total, loop })) {
			// 单次模式停在末帧：再次播放 = 从头重播。
			setCursor(0)
		}
		setPlaying((current) => !current)
	}

	return (
		<div className={cn("space-y-3", className)}>
			<div
				ref={stageRef}
				className={cn("relative grid min-h-56 place-items-center overflow-hidden rounded-lg border border-dashed p-3", CHECKERBOARD)}
				aria-label="特效动画预览舞台"
			>
				{atlasError ? (
					<p className="max-w-64 text-center text-sm text-destructive" role="alert">
						{atlasError}
					</p>
				) : atlasReady ? (
					<div className="relative" style={{
						width: displayW, height: displayH,
						transform: `scale(${previewScale})`,
						transformOrigin: `${100 * (pivotX ?? frameWidth / 2) / frameWidth}% ${100 * (pivotY ?? frameHeight / 2) / frameHeight}%`,
					}}>
						<canvas
							ref={canvasRef}
							className="block"
							style={{ width: "100%", height: "100%", imageRendering: "pixelated" }}
							aria-label={`${effect?.frameCount ?? 0} 帧特效动画当前第 ${safeFrame + 1} 帧`}
						/>
						{pivotX !== undefined && pivotY !== undefined && (
							<PivotCross x={pivotX / frameWidth} y={pivotY / frameHeight} />
						)}
					</div>
				) : (
					<p className="text-sm text-muted-foreground" role="status">
						正在解码动画…
					</p>
				)}
			</div>

			<div className="flex flex-wrap items-center gap-1.5">
				<Button
					type="button"
					size="icon-sm"
					variant="outline"
					onClick={() => {
						setPlaying(false)
						setCursor(0)
					}}
					aria-label="回到首帧"
					title="回到首帧"
				>
					<SkipBack />
				</Button>
				<Button
					type="button"
					size="icon-sm"
					variant="outline"
					onClick={() => stepFrame(-1)}
					disabled={!canStep || safeFrame <= 0}
					aria-label="上一帧"
					title="上一帧"
				>
					<ChevronLeft />
				</Button>
				<Button
					type="button"
					size="icon-sm"
					onClick={togglePlay}
					disabled={!canStep || !atlasReady}
					aria-label={playing ? "暂停" : "播放"}
					aria-pressed={playing}
					title={playing ? "暂停" : "播放"}
				>
					{playing ? <Pause /> : <Play />}
				</Button>
				<Button
					type="button"
					size="icon-sm"
					variant="outline"
					onClick={() => stepFrame(1)}
					disabled={!canStep || safeFrame >= total - 1}
					aria-label="下一帧"
					title="下一帧"
				>
					<ChevronRight />
				</Button>
				<Button
					type="button"
					size="icon-sm"
					variant="outline"
					onClick={() => {
						setPlaying(false)
						setCursor(total - 1)
					}}
					aria-label="跳到末帧"
					title="跳到末帧"
				>
					<SkipForward />
				</Button>
				<Button
					type="button"
					size="sm"
					variant={loop ? "default" : "outline"}
					onClick={() => setLoop((current) => !current)}
					aria-pressed={loop}
					title={loop ? "循环播放（点击切到单次）" : "播放一次（点击切到循环）"}
				>
					{loop ? <Repeat /> : <ArrowRightToLine />}
					{loop ? "循环" : "单次"}
				</Button>
				{track && <Button type="button" size="sm" variant="outline" aria-pressed={muted} onClick={() => setMuted(!muted)}>
					{muted ? "开启音效" : "静音"}
				</Button>}
				<ToggleGroup
					options={SPEEDS.map((candidate) => ({ value: candidate, label: `${candidate}×` }))}
					value={speed}
					onChange={setSpeed}
				/>
				<span className="ml-auto font-mono text-xs text-muted-foreground">
					{String(safeFrame + 1).padStart(2, "0")} / {total} 帧 · {(safeFrame / Math.max(1, fps)).toFixed(2)}s /{" "}
					{(total / Math.max(1, fps)).toFixed(2)}s
				</span>
			</div>

			<p className="text-xs text-muted-foreground">
				单帧 {frameWidth} × {frameHeight} px · {total} 帧 · {fps} fps
				{typeof effect?.source === "string" && effect.source !== "" ? ` · 来源 ${effect.source}` : ""}
			</p>
		</div>
	)
}
