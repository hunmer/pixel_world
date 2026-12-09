// AudioPlayback.tsx — 音频播放组件：隐藏原生 audio 元素，波形/细条进度 + 自定义控制条
// （播放/暂停、循环、静音/音量、时间码）。波形峰值为可选注入（fetchPeaks，如
// fetchResourceWaveform 的服务端 ffmpeg 峰值），缺省或加载失败回退细进度条；
// 两种进度面统一支持指针拖拽（拖动预览、松手提交）与键盘方向键跳转。
import { useEffect, useRef, useState } from "react"
import { Music, Pause, Play, Repeat, Volume2, VolumeX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { cn } from "@/lib/utils"
import { AudioWaveform } from "../AudioWaveform"
import { formatDuration } from "./utils"

export interface AudioPlaybackProps {
  /** 音频资源地址（含缓存失效参数）。 */
  src: string
  /** 无障碍名称（aria-label，通常传文件名）。 */
  name?: string
  /** 已知时长（秒，来自索引元数据）；音频 loadedmetadata 后以解码器实测值为准。 */
  duration?: number | null
  /** 可选波形峰值加载器（如 fetchResourceWaveform）；提供且成功时以波形为进度面。 */
  fetchPeaks?: (signal: AbortSignal) => Promise<{ peaks: number[]; durationMs: number }>
  className?: string
}

/** 秒 → 0..1 比例（钳制；总时长无效返回 0）。 */
function ratioOf(value: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0
  return Math.min(1, Math.max(0, value / total))
}

/** 有限正数判定。 */
function positiveOrNull(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0
}

export function AudioPlayback({ src, name, duration, fetchPeaks, className }: AudioPlaybackProps) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [peaks, setPeaks] = useState<number[]>([])
  const [waveformDuration, setWaveformDuration] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [mediaDuration, setMediaDuration] = useState(0)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [loop, setLoop] = useState(false)
  const [dragRatio, setDragRatio] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  // fetchPeaks 以 ref 消费：父组件每次渲染新建闭包不应触发重新拉取（只随 src 变化）。
  const fetchPeaksRef = useRef(fetchPeaks)
  fetchPeaksRef.current = fetchPeaks

  // 时长优先级：解码器实测 > 索引元数据（duration 属性）> 波形端点附带值。
  const durationSec =
    mediaDuration > 0
      ? mediaDuration
      : typeof duration === "number" && duration > 0
        ? duration
        : waveformDuration
  // 拖拽中显示拖拽位置而非真实播放位置（松手才提交跳转，避免拖动期间频繁触发 range 请求）。
  const progressRatio = dragRatio ?? ratioOf(currentTime, durationSec)
  const displayTime = dragRatio !== null ? dragRatio * durationSec : currentTime

  // 换源重置播放态（同一组件实例被复用于不同文件时）。
  useEffect(() => {
    setPlaying(false)
    setCurrentTime(0)
    setMediaDuration(0)
    setError(null)
    setDragRatio(null)
  }, [src])

  // 音量/静音/循环同步到元素。
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.volume = volume
    audio.muted = muted
    audio.loop = loop
  }, [volume, muted, loop])

  // 波形峰值：src 变化时拉取一次；无提供方或失败保持空数组（回退细进度条）。
  useEffect(() => {
    setPeaks([])
    setWaveformDuration(0)
    const loader = fetchPeaksRef.current
    if (!loader) return
    const controller = new AbortController()
    let cancelled = false
    loader(controller.signal)
      .then((data) => {
        if (cancelled) return
        setPeaks(data.peaks)
        setWaveformDuration(positiveOrNull(data.durationMs) / 1000)
      })
      .catch(() => {})
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [src])

  const togglePlay = () => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) void audio.play().catch(() => setError("音频加载失败：浏览器无法播放该格式。"))
    else audio.pause()
  }

  const seekTo = (seconds: number) => {
    const audio = audioRef.current
    if (!audio || durationSec <= 0) return
    audio.currentTime = Math.min(durationSec, Math.max(0, seconds))
  }

  /** 指针位置 → 0..1 比例（以进度面自身宽度计算）。 */
  const ratioFromPointer = (event: React.PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return ratioOf(event.clientX - rect.left, rect.width)
  }

  /** 进度面统一指针交互：按下锁定拖拽 → 移动更新预览 → 松手提交跳转；取消丢弃。 */
  const seekPointerHandlers = {
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      if (durationSec <= 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      setDragRatio(ratioFromPointer(event))
    },
    onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
      if (dragRatio === null) return
      setDragRatio(ratioFromPointer(event))
    },
    onPointerUp: () => {
      if (dragRatio === null) return
      seekTo(dragRatio * durationSec)
      setDragRatio(null)
    },
    onPointerCancel: () => setDragRatio(null),
  }

  /** 进度面统一键盘交互：方向键 ±5s（Shift 精调 1s）、Home/End 到首尾。 */
  const handleSeekKeyDown = (event: React.KeyboardEvent) => {
    if (durationSec <= 0) return
    const step = event.shiftKey ? 1 : 5
    switch (event.key) {
      case "ArrowLeft":
        event.preventDefault()
        seekTo(currentTime - step)
        break
      case "ArrowRight":
        event.preventDefault()
        seekTo(currentTime + step)
        break
      case "Home":
        event.preventDefault()
        seekTo(0)
        break
      case "End":
        event.preventDefault()
        seekTo(durationSec)
        break
    }
  }

  const seekSurfaceProps = {
    role: "slider",
    tabIndex: 0,
    "aria-label": "音频进度",
    "aria-valuemin": 0,
    "aria-valuemax": Math.round(durationSec),
    "aria-valuenow": Math.round(displayTime),
    "aria-valuetext": `${formatDuration(displayTime)} / ${durationSec > 0 ? formatDuration(durationSec) : "未知时长"}`,
    onKeyDown: handleSeekKeyDown,
  }

  return (
    <div className={cn("w-full space-y-2 text-center", className)}>
      {/* 进度面：波形优先；无峰值/加载中回退细条；错误态给提示。 */}
      {error ? (
        <div className="grid h-20 place-items-center gap-1">
          <Music className="size-8 text-muted-foreground" aria-hidden />
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        </div>
      ) : peaks.length > 0 ? (
        <div
          {...seekSurfaceProps}
          {...seekPointerHandlers}
          className="relative h-20 w-full cursor-pointer touch-none rounded-md focus-visible:outline-2 focus-visible:outline-ring"
        >
          <AudioWaveform peaks={peaks} progress={progressRatio} playing={playing} className="h-full w-full" />
        </div>
      ) : (
        <div
          {...seekSurfaceProps}
          {...seekPointerHandlers}
          className="flex h-20 w-full cursor-pointer touch-none items-center focus-visible:outline-2 focus-visible:outline-ring"
        >
          <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div className="absolute inset-y-0 left-0 bg-primary" style={{ width: `${progressRatio * 100}%` }} />
          </div>
        </div>
      )}

      {/* 控制条：播放/暂停、循环、静音/音量、时间码。 */}
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={togglePlay}
          aria-label={playing ? "暂停" : "播放"}
          title={playing ? "暂停" : "播放"}
        >
          {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => setLoop((value) => !value)}
          aria-pressed={loop}
          aria-label={loop ? "关闭循环播放" : "循环播放"}
          title={loop ? "关闭循环播放" : "循环播放"}
          className={loop ? "text-primary" : "text-muted-foreground"}
        >
          <Repeat aria-hidden />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => setMuted((value) => !value)}
          aria-label={muted || volume === 0 ? "取消静音" : "静音"}
          title={muted || volume === 0 ? "取消静音" : "静音"}
          className="text-muted-foreground"
        >
          {muted || volume === 0 ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
        </Button>
        <Slider
          className="w-20"
          value={[Math.round((muted ? 0 : volume) * 100)]}
          max={100}
          step={1}
          aria-label="音量"
          onValueChange={(value) => {
            setVolume(value[0] / 100)
            if (value[0] > 0) setMuted(false)
          }}
        />
        <p className="ml-auto font-mono text-xs tabular-nums text-muted-foreground">
          {formatDuration(displayTime)} / {durationSec > 0 ? formatDuration(durationSec) : "–:–"}
        </p>
      </div>

      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        hidden
        aria-label={name ? `${name} 音频预览` : "音频预览"}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setMediaDuration(positiveOrNull(event.currentTarget.duration))}
        onDurationChange={(event) => setMediaDuration(positiveOrNull(event.currentTarget.duration))}
        onError={() => setError("音频加载失败：文件不存在或浏览器不支持该格式。")}
      />
    </div>
  )
}
