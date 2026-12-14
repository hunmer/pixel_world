import { memo, useEffect, useLayoutEffect, useRef, useState } from "react"
import { AudioWaveform } from "../AudioWaveform"
import type { PixelEffectField } from "../descriptor.mjs"
import { markerRows, snapFrame, waveformPeaks } from "./effectTimeline.mjs"
import type { EffectTransport } from "./PixelEffectPlayer"

type Cue = NonNullable<PixelEffectField["events"]>[number]
type Target = "audio" | "cursor" | number
const colors = { damage: "bg-rose-600", heal: "bg-emerald-700", status: "bg-violet-600" }
const Wave = memo(AudioWaveform)

function useWave(base64?: string) {
  const [wave, setWave] = useState<{ peaks: number[]; duration: number } | null>()
  useEffect(() => {
    setWave(undefined)
    if (!base64) return
    let active = true
    async function decode() {
      const bytes = Uint8Array.from(atob(base64!), ch => ch.charCodeAt(0))
      const context = new OfflineAudioContext(1, 1, 24000)
      const buffer = await context.decodeAudioData(bytes.buffer)
      if (!active) return
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))
      setWave({ peaks: waveformPeaks(channels), duration: buffer.duration })
    }
    decode().catch(() => { if (active) setWave(null) })
    return () => { active = false }
  }, [base64])
  return wave
}

export function EffectWaveform({ effect, events, names, transport, busy, commit }: {
  effect: PixelEffectField
  events: Cue[]
  names: string[]
  transport: EffectTransport
  busy: boolean
  commit: (patch: Partial<PixelEffectField>) => void
}) {
  const { audio, frameCount: count, fps } = effect
  const wave = useWave(audio?.base64)
  const rail = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(400)
  const [frame, setFrame] = useState(transport.frame)
  const [drag, setDrag] = useState<{ id: number; target: Target; offset: number; frame: number }>()
  useLayoutEffect(() => {
    transport.onFrame = setFrame
    setFrame(transport.frame)
    return () => { transport.onFrame = undefined }
  }, [transport])
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(rail.current!)
    return () => observer.disconnect()
  }, [])

  const rows = markerRows(events, count, width)
  const laneHeight = (Math.max(-1, ...rows) + 1) * 26
  const position = (n: number) => `${n / count * 100}%`
  const start = drag?.target === "audio" ? drag.frame : audio?.frame ?? 0
  const cursor = drag?.frame ?? frame
  const conflict = typeof drag?.target === "number" && events.some((cue, i) =>
    i !== drag.target && cue.type === events[drag.target as number].type && cue.frame === drag.frame)

  function move(target: Target, next: number) {
    if (target === "audio" && audio) commit({ audio: { ...audio, frame: next } })
    if (typeof target === "number") commit({ events: events.map((cue, i) => i === target ? { ...cue, frame: next } : cue) })
  }

  function pointerFrame(x: number, offset = 0) {
    const rect = rail.current!.getBoundingClientRect()
    return snapFrame((x - rect.left - offset) / rect.width, count)
  }

  function begin(e: React.PointerEvent, target: Target, initial?: number) {
    if (busy || drag || e.button !== 0 || !e.isPrimary) return
    e.stopPropagation()
    const rect = rail.current!.getBoundingClientRect()
    const next = initial ?? pointerFrame(e.clientX)
    const offset = initial === undefined ? 0 : e.clientX - rect.left - initial / count * rect.width
    rail.current!.setPointerCapture(e.pointerId)
    setDrag({ id: e.pointerId, target, offset, frame: next })
    transport.seek(next)
  }

  function slider(target: Target, label: string, value: number) {
    return {
      role: "slider", tabIndex: busy ? -1 : 0, "aria-label": label, "aria-valuemin": 1,
      "aria-valuemax": count, "aria-valuenow": value + 1,
      "aria-valuetext": `第 ${value + 1} 帧，${(value / fps).toFixed(3)} 秒`,
      onPointerDown: (e: React.PointerEvent) => begin(e, target, target === "cursor" ? undefined : value),
      onKeyDown: (e: React.KeyboardEvent) => {
        if (busy || drag) return
        const keys: Record<string, number> = { ArrowLeft: value - 1, ArrowRight: value + 1, Home: 0, End: count - 1 }
        if (!Object.hasOwn(keys, e.key)) return
        e.preventDefault()
        const next = Math.max(0, Math.min(count - 1, keys[e.key]))
        transport.seek(next)
        if (value !== next) move(target, next)
      },
    }
  }

  return (
    <div className="min-w-0 rounded-lg border bg-muted/30 py-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-1 px-3">
        <span className="font-mono tabular-nums">第 {cursor + 1} / {count} 帧 · {(cursor / fps).toFixed(3)} s</span>
        <button type="button" className="font-medium text-primary hover:underline" onClick={() => transport.seek(0, true)}>从头试听</button>
      </div>
      <div ref={rail} className="relative mx-7 mt-2 touch-none select-none"
        onPointerMove={e => {
          if (drag?.id !== e.pointerId) return
          const next = pointerFrame(e.clientX, drag.offset)
          if (next === drag.frame) return
          setDrag({ ...drag, frame: next })
          transport.seek(next)
        }}
        onPointerUp={e => {
          if (drag?.id !== e.pointerId) return
          const next = pointerFrame(e.clientX, drag.offset)
          setDrag(undefined)
          transport.seek(next)
          if (!busy && drag.target !== "cursor" && next !== (drag.target === "audio" ? audio?.frame : events[drag.target].frame)) move(drag.target, next)
        }}
        onLostPointerCapture={() => setDrag(undefined)}
      >
        <div className="flex justify-between pb-1 font-mono text-muted-foreground">
          <span>0s</span><span>{(count / fps / 2).toFixed(2)}s</span><span>{(count / fps).toFixed(2)}s</span>
        </div>
        <div className="relative">
          <div {...slider("cursor", "定位动画帧", cursor)}
            className="relative h-16 cursor-crosshair overflow-hidden rounded border bg-background focus-visible:outline-ring">
            {[.25, .5, .75].map(x => <i key={x} className="absolute inset-y-0 border-l border-dashed" style={{ left: x * 100 + "%" }} />)}
            {audio && wave ? (
              <div className="pointer-events-none absolute inset-y-1 bg-sky-500/10"
                style={{ left: position(start), width: position(wave.duration * fps) }}>
                <Wave peaks={wave.peaks} className="[&_rect]:fill-sky-600 dark:[&_rect]:fill-sky-400" />
              </div>
            ) : <span className="absolute inset-0 grid place-items-center text-muted-foreground">
              {!audio ? "上传音频后显示波形" : wave === null ? "音频解码失败" : "正在读取波形…"}
            </span>}
          </div>
          <div style={{ height: laneHeight + (audio ? 27 : 0) }} />
          {audio && <div {...slider("audio", "音效起点", start)} title="拖动音效起点"
            className="absolute top-0 z-10 h-16 w-4 -translate-x-1/2 cursor-ew-resize focus-visible:outline-ring"
            style={{ left: position(start) }}>
            <i className="absolute inset-y-0 left-1/2 border-l-2 border-sky-600" />
            <span className="absolute left-1/2 top-full -translate-x-1/2 whitespace-nowrap rounded bg-sky-700 px-2 py-1 text-white">起点</span>
          </div>}
          {events.map((cue, i) => {
            const value = drag?.target === i ? drag.frame : cue.frame
            return <div key={i} {...slider(i, names[i], value)} title={`${names[i]} · 第 ${value + 1} 帧`}
              className="pointer-events-none absolute top-0 w-px focus-visible:outline-ring"
              style={{ left: position(value), height: 68 + (audio ? 27 : 0) + rows[i] * 26, zIndex: drag?.target === i ? 20 : 1 }}>
              <i className={`absolute inset-0 opacity-65 ${colors[cue.type]}`} />
              <span className={`pointer-events-auto absolute top-full -translate-x-1/2 cursor-ew-resize whitespace-nowrap rounded px-1.5 py-0.5 text-white ${colors[cue.type]}`}>{names[i]}</span>
            </div>
          })}
          <div className="pointer-events-none absolute inset-y-0 z-30 w-px bg-foreground" style={{ left: position(cursor) }}>
            <i className="absolute -top-0.5 -left-1 size-2 rotate-45 bg-foreground" />
          </div>
        </div>
      </div>
      <p className="mt-2 px-3 text-muted-foreground">
        {conflict ? "同类事件不能重叠，松开将还原。" : "拖动彩色标签调整时间，点击波形定位画面，方向键逐帧微调。"}
        {audio && wave && start + wave.duration * fps > count + 0.01 && " 超出动画的尾音将截断。"}
      </p>
    </div>
  )
}
