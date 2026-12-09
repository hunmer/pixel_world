// previews/CharacterFramesPreview.tsx — 角色专项预览（嵌在编辑器「动画」tab）：
// 不再展示整张精灵图，而是按帧格拆成动画帧逐帧展示——当前帧大图 + 逐帧
// 缩略条 + 动作播放（animation.actions，语义对齐 studio_unit_visual.gd）。
import { useEffect, useMemo, useState, type CSSProperties } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
	ACTION_POSE_LABELS,
	UNIT_ACTION_POSES,
	characterFrameStyle,
	effectiveRender,
	frameGrid,
	normalizeAnimationActions,
} from "../descriptor.mjs"
import { EmptyPreview } from "./EmptyPreview"
import { PivotCross } from "./PivotCross"
import { PIXELATED, type AssetPreviewProps } from "./shared"

const CHECKERBOARD = "rounded-md bg-[repeating-conic-gradient(hsl(var(--muted))_0%_25%,transparent_0%_50%)] bg-[length:16px_16px]"

export function CharacterFramesPreview({ form, blobUrl, hasImage }: AssetPreviewProps) {
	const [frame, setFrame] = useState(0)
	const [pose, setPose] = useState<string | null>(null)
	const [playIndex, setPlayIndex] = useState(0)
	const grid = frameGrid(form)
	const render = effectiveRender(form)
	const total = grid ? grid.cols * grid.rows : 0
	// 宽松归一（Godot _normalize_actions 镜像）：非法声明整组丢弃，fps 钳制。
	const actions = useMemo(
		() => (total > 0 ? normalizeAnimationActions(form.animation, total) : {}),
		[form, total],
	)
	const activeDecl = pose ? actions[pose] : undefined
	const activeSet = activeDecl ? new Set(activeDecl.frames) : null

	useEffect(() => {
		if (!pose) return
		const decl = actions[pose]
		if (!decl) {
			setPose(null)
			return
		}
		const interval = window.setInterval(() => {
			setPlayIndex((index) => (index + 1) % decl.frames.length)
		}, Math.max(16, 1000 / decl.fps))
		return () => window.clearInterval(interval)
	}, [pose, actions])

	if (!hasImage) {
		return <EmptyPreview hint="角色素材按帧格播放；默认帧 64 × 64（对齐 free_character_sheet 语义）" />
	}
	if (!grid) {
		return (
			<div className="space-y-2">
				<img src={blobUrl} alt={`${form.name} 整图`} className="max-w-full rounded-lg border" style={PIXELATED} />
				<p className="text-xs text-muted-foreground">
					帧格尚未配置或与图片尺寸不整除——在「动画」页填写帧宽/帧高后即可拆帧展示。
				</p>
			</div>
		)
	}

	const activeFrame = activeDecl ? activeDecl.frames[playIndex % activeDecl.frames.length] : frame
	const clampedFrame = Math.min(activeFrame, total - 1)
	const col = clampedFrame % grid.cols
	const row = Math.floor(clampedFrame / grid.cols)
	const poseList = UNIT_ACTION_POSES.filter((name) => actions[name])

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center gap-2">
				<span className="text-xs text-muted-foreground">
					动画帧展示 · 帧格 {grid.cols} × {grid.rows}（单帧 {grid.frameWidth} × {grid.frameHeight}，共 {total} 帧）
				</span>
				{poseList.length > 0 && (
					<span className="ml-auto flex flex-wrap items-center gap-1">
						{poseList.map((name) => (
							<Button
								key={name}
								type="button"
								variant={pose === name ? "default" : "outline"}
								size="sm"
								className="h-7 px-2 text-xs"
								onClick={() => {
									setPlayIndex(0)
									setPose(pose === name ? null : name)
								}}
							>
								{ACTION_POSE_LABELS[name]}
							</Button>
						))}
					</span>
				)}
			</div>

			<div className="flex flex-wrap items-start gap-6">
				{/* 当前帧大图（动作播放时随帧推进） */}
				<div className="relative w-40 shrink-0">
					<div
						className={cn("aspect-square w-full border", CHECKERBOARD)}
						style={{
							...characterFrameStyle(form, col, row),
							backgroundImage: `url(${blobUrl})`,
							aspectRatio: `${grid.frameWidth} / ${grid.frameHeight}`,
							...PIXELATED,
						}}
						role="img"
						aria-label={
							activeDecl
								? `动作 ${ACTION_POSE_LABELS[pose ?? ""] ?? pose} 第 ${(playIndex % activeDecl.frames.length) + 1}/${activeDecl.frames.length} 帧`
								: `第 ${clampedFrame} 帧（列 ${col} 行 ${row}）`
						}
					/>
					<PivotCross x={render.pivot.x} y={render.pivot.y} />
					<p className="mt-2 text-center text-xs text-muted-foreground">
						{activeDecl
							? `${ACTION_POSE_LABELS[pose ?? ""] ?? pose} · ${activeDecl.fps} fps · 第 ${(playIndex % activeDecl.frames.length) + 1}/${activeDecl.frames.length} 帧`
							: `第 ${clampedFrame} 帧（列 ${col} 行 ${row}）`}
					</p>
				</div>

				{/* 逐帧缩略条：精灵图按帧格拆为独立帧，点击放大查看 */}
				<div className="min-w-0 flex-1">
					<div className="flex flex-wrap gap-2">
						{Array.from({ length: total }, (_, index) => {
							const fcol = index % grid.cols
							const frow = Math.floor(index / grid.cols)
							const inPose = activeSet?.has(index) ?? false
							const style: CSSProperties = {
								...characterFrameStyle(form, fcol, frow),
								backgroundImage: `url(${blobUrl})`,
								aspectRatio: `${grid.frameWidth} / ${grid.frameHeight}`,
								width: 56,
								...PIXELATED,
							}
							return (
								<button
									key={index}
									type="button"
									onClick={() => {
										setPose(null)
										setFrame(index)
									}}
									aria-label={`选择第 ${index} 帧`}
									aria-pressed={index === clampedFrame}
									className={cn(
										"relative rounded-md border p-0.5 transition-colors",
										index === clampedFrame
											? "border-primary"
											: inPose
												? "border-primary/40 bg-primary/10"
												: "border-transparent hover:border-ring/60",
									)}
								>
									<div className={CHECKERBOARD} style={style} />
									<span className="absolute bottom-0 right-0 rounded bg-background/80 px-1 text-[9px] leading-4 tabular-nums text-muted-foreground">
										{index}
									</span>
								</button>
							)
						})}
					</div>
					<p className="mt-2 text-xs text-muted-foreground">
						精灵图已按帧格拆为 {total} 个动画帧；点击任一帧放大查看，配置动作后可按动作连续播放。
					</p>
				</div>
			</div>
			{poseList.length === 0 && (
				<p className="text-xs text-muted-foreground">未配置动作帧——在「动作帧」页填写帧序后可在此播放预览。</p>
			)}
		</div>
	)
}
