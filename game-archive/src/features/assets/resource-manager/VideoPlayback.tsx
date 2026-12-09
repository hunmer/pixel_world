// VideoPlayback.tsx — 视频播放组件：原生 video 画面 + 自定义控制条（播放/暂停、
// 进度拖拽、静音/音量、全屏）。单击画面播放/暂停，双击切全屏；控制条常驻视频
// 下方（黑底），全屏时覆盖底部半透明。非全屏高度沿用旧版 max-h-48 约束。
import { useEffect, useRef, useState } from "react"
import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { cn } from "@/lib/utils"
import { formatDuration } from "./utils"

export interface VideoPlaybackProps {
  /** 视频资源地址（含缓存失效参数）。 */
  src: string
  /** 无障碍名称（aria-label，通常传文件名）。 */
  name?: string
  className?: string
}

/** 有限正数判定（时长无效归零）。 */
function positiveOrNull(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0
}

export function VideoPlayback({ src, name, className }: VideoPlaybackProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  /** 拖拽进度条期间的预览秒数（null = 显示真实播放位置；松手 onValueCommit 才提交跳转）。 */
  const [seekPreview, setSeekPreview] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  // 换源重置播放态（同一组件实例被复用于不同文件时）。
  useEffect(() => {
    setPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setError(null)
    setSeekPreview(null)
  }, [src])

  // 音量/静音同步到元素。
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.volume = volume
    video.muted = muted
  }, [volume, muted])

  // 全屏状态跟踪（fullscreenchange 冒泡到 document；只认自己容器）。
  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === containerRef.current)
    document.addEventListener("fullscreenchange", onChange)
    return () => document.removeEventListener("fullscreenchange", onChange)
  }, [])

  const togglePlay = () => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) void video.play().catch(() => setError("视频加载失败：浏览器无法播放该格式。"))
    else video.pause()
  }

  const toggleFullscreen = () => {
    try {
      if (document.fullscreenElement === containerRef.current) {
        void document.exitFullscreen()
      } else {
        void containerRef.current?.requestFullscreen()
      }
    } catch {
      // 全屏请求被拒绝（iframe 权限/浏览器策略）：静默忽略。
    }
  }

  const durationKnown = duration > 0
  const displayTime = seekPreview ?? currentTime

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative flex w-full flex-col overflow-hidden rounded-lg bg-black",
        isFullscreen && "h-full",
        className,
      )}
    >
      <div className={cn("relative grid min-h-0 flex-1 place-items-center", isFullscreen && "h-full")}>
        <video
          ref={videoRef}
          src={src}
          preload="metadata"
          playsInline
          aria-label={name ? `${name} 视频预览` : "视频预览"}
          className={cn("block w-full object-contain", isFullscreen ? "h-full" : "max-h-48")}
          onClick={togglePlay}
          onDoubleClick={() => toggleFullscreen()}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
          onLoadedMetadata={(event) => setDuration(positiveOrNull(event.currentTarget.duration))}
          onDurationChange={(event) => setDuration(positiveOrNull(event.currentTarget.duration))}
          onError={() => setError("视频加载失败：文件不存在或浏览器不支持该格式。")}
        />
        {/* 暂停时居中的播放按钮（点击不冒泡到画面的播放切换）。 */}
        {!playing && !error && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              togglePlay()
            }}
            aria-label="播放视频"
            title="播放视频"
            className="absolute grid size-12 place-items-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-white/80"
          >
            <Play className="size-6 translate-x-0.5" aria-hidden />
          </button>
        )}
        {error && (
          <div className="absolute inset-0 grid place-items-center bg-black/70 p-4">
            <p role="alert" className="text-center text-sm text-white/90">
              {error}
            </p>
          </div>
        )}
      </div>

      {/* 控制条：视频下方常驻（黑底），全屏时覆盖底部半透明。图标按钮用白色系覆盖主题色。 */}
      <div
        className={cn(
          "flex items-center gap-1 bg-black px-2 py-1.5",
          isFullscreen ? "absolute inset-x-0 bottom-0 z-10 bg-black/80" : "",
        )}
      >
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={togglePlay}
          aria-label={playing ? "暂停" : "播放"}
          title={playing ? "暂停" : "播放"}
          className="text-white/90 hover:bg-white/15 hover:text-white"
        >
          {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
        </Button>
        <Slider
          className="min-w-0 flex-1 [&_[data-slot=slider-range]]:bg-white [&_[data-slot=slider-thumb]]:border-white [&_[data-slot=slider-thumb]]:bg-white [&_[data-slot=slider-track]]:bg-white/25"
          value={[durationKnown ? Math.round(displayTime * 10) / 10 : 0]}
          min={0}
          max={durationKnown ? Math.round(duration * 10) / 10 : 1}
          step={0.1}
          disabled={!durationKnown}
          aria-label="视频进度"
          onValueChange={(value) => setSeekPreview(value[0])}
          onValueCommit={(value) => {
            const video = videoRef.current
            if (video && durationKnown) video.currentTime = value[0]
            setSeekPreview(null)
          }}
        />
        <p className="shrink-0 font-mono text-[11px] tabular-nums text-white/80">
          {formatDuration(displayTime)} / {durationKnown ? formatDuration(duration) : "–:–"}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => setMuted((value) => !value)}
          aria-label={muted || volume === 0 ? "取消静音" : "静音"}
          title={muted || volume === 0 ? "取消静音" : "静音"}
          className="shrink-0 text-white/90 hover:bg-white/15 hover:text-white"
        >
          {muted || volume === 0 ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
        </Button>
        <Slider
          className="w-16 shrink-0 [&_[data-slot=slider-range]]:bg-white [&_[data-slot=slider-thumb]]:border-white [&_[data-slot=slider-thumb]]:bg-white [&_[data-slot=slider-track]]:bg-white/25"
          value={[Math.round((muted ? 0 : volume) * 100)]}
          max={100}
          step={1}
          aria-label="音量"
          onValueChange={(value) => {
            setVolume(value[0] / 100)
            if (value[0] > 0) setMuted(false)
          }}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={toggleFullscreen}
          aria-label={isFullscreen ? "退出全屏" : "进入全屏"}
          title={isFullscreen ? "退出全屏" : "进入全屏"}
          className="shrink-0 text-white/90 hover:bg-white/15 hover:text-white"
        >
          {isFullscreen ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
        </Button>
      </div>
    </div>
  )
}
