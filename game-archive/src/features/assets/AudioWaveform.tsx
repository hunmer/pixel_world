// AudioWaveform.tsx — 音频波形渲染组件（SVG 柱状镜像波形）。
// 数据来自服务端 /media/waveform 端点（ffmpeg 提取的峰值数组），
// 前端负责渲染：不生成、不加载任何图片。
import { cn } from "@/lib/utils"

interface AudioWaveformProps {
	/** 每桶 |sample| 峰值（0..1）；长度随时长 1..256。 */
	peaks: number[]
	/** 已播放比例 0..1；playing 时已播放柱高亮为 primary 色。 */
	progress?: number
	playing?: boolean
	className?: string
}

/** SVG 柱状镜像波形：viewBox 宽度=桶数、高度=100，preserveAspectRatio 拉伸填满容器。 */
export function AudioWaveform({ peaks, progress = 0, playing = false, className }: AudioWaveformProps) {
	const count = peaks.length
	const playedBars = playing ? Math.max(0, Math.min(1, progress)) * count : 0
	return (
		<svg
			viewBox={`0 0 ${count} 100`}
			preserveAspectRatio="none"
			className={cn("block h-full w-full", className)}
			aria-hidden
		>
			{peaks.map((peak, index) => {
				const height = Math.max(2, Math.min(1, peak) * 96)
				return (
					<rect
						key={index}
						x={index + 0.12}
						y={50 - height / 2}
						width={0.76}
						height={height}
						rx={0.38}
						className={index < playedBars ? "fill-primary" : "fill-muted-foreground/70"}
					/>
				)
			})}
		</svg>
	)
}
