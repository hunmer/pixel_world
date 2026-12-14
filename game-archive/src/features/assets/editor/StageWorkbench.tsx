import { useEffect, useRef, useState, type PointerEvent } from "react"
import { Button } from "@/components/ui/button"
import type { StageConfig } from "../../../../shared/stages.mjs"
import grassUrl from "../../../../../game/tiles/plants/grass_tuft_lush.png"
import type { AssetsController } from "../useAssets"
import { stageProjection, STAGE_ASPECT, previewCount } from "../stageProjection"
import { useStageImage } from "../StageBackdropPreview"
import { createWind, type Mask } from "./stageWind"

type Cell = [number, number]
type Side = "allyCells" | "enemyCells"
type Mode = "站位" | "预览" | Mask
type Props = {
  controller: AssetsController
  id: string
  stage: StageConfig
  update: (patch: Partial<StageConfig>) => void
  pending: boolean
  setPending: (value: boolean) => void
}

function useImage(url?: string, required = false) {
  const [image, setImage] = useState<HTMLImageElement>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setImage(undefined)
    setFailed(false)
    if (!url) return
    const next = new Image()
    next.onload = () => setImage(next)
    next.onerror = () => setFailed(true)
    next.src = url
    return () => { next.onload = next.onerror = null }
  }, [url])
  const loaded = url && image?.getAttribute("src") === url ? image : undefined
  return { image: loaded, failed, loading: (required || !!url) && !loaded && !failed }
}

function Formation({ stage, update, all }: Pick<Props, "stage" | "update"> & { all: boolean }) {
  // 拖动期间锁定相机，松手后按新的阵形重新取景。
  const [drag, setDrag] = useState<{ camera: ReturnType<typeof stageProjection>; dx: number; dy: number }>()
  const camera = drag?.camera ?? stageProjection(stage, all)
  const count = all ? undefined : previewCount(stage)
  const [hover, setHover] = useState("")
  function move(side: Side, index: number, x: number, y: number) {
    const clamp = (v: number) => Math.min(32, Math.max(-32, Math.round(v)))
    const next = stage[side].slice()
    next[index] = [clamp(x), clamp(y)]
    update({ [side]: next })
  }
  return <>
    {(["allyCells", "enemyCells"] as const).map(side => stage[side].slice(0, count).map(([x, y], index) => {
      const ally = side === "allyCells"
      const label = (ally ? "我方" : "敌方") + (index + 1)
      const active = hover === label
      return <button key={label} type="button" aria-label={label} title={label + " · " + x + ", " + y}
        style={camera.style([x, y])}
        className={`absolute size-6 -translate-x-1/2 -translate-y-1/2 touch-none rounded-full border-2 border-white text-xs font-bold text-white shadow-md focus-visible:ring-2 cursor-grab active:cursor-grabbing ${ally ? "bg-blue-600" : "bg-red-600"} ${active ? "z-10" : ""}`}
        onPointerDown={event => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          const dot = event.currentTarget.getBoundingClientRect()
          setDrag({ camera, dx: event.clientX - dot.left - dot.width / 2, dy: event.clientY - dot.top - dot.height / 2 })
          setHover(label)
        }}
        onPointerMove={event => {
          if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return
          const box = event.currentTarget.parentElement!.getBoundingClientRect()
          const cell = camera.grid((event.clientX - box.left - drag.dx) / box.width,
            (event.clientY - box.top - drag.dy) / box.height)
          if (cell) move(side, index, ...cell)
        }}
        onLostPointerCapture={() => { setDrag(undefined); setHover("") }}
        onKeyDown={event => {
          const delta: Record<string, Cell> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }
          const d = delta[event.key]
          if (d) { event.preventDefault(); move(side, index, x + d[0], y + d[1]) }
        }}>
        {index + 1}
        {active && <span className="pointer-events-none absolute left-1/2 top-full -translate-x-1/2 rounded bg-black/80 px-2 py-1 whitespace-nowrap">{x}, {y}</span>}
      </button>
    }))}
  </>
}

export function StageWorkbench({ controller, id, stage, update, pending, setPending }: Props) {
  const { projectId, uploading, saving, uploadStageTexture } = controller
  const floor = stage.preset === "original"
  const meadow = stage.preset === "flower_meadow"
  const background = useImage(useStageImage(projectId, id, stage, "background"), !!stage.textures?.background)
  const canopy = useImage(useStageImage(projectId, id, stage, "canopy_mask"), !!stage.textures?.canopy_mask)
  const grass = useImage(useStageImage(projectId, id, stage, "foreground_grass_mask"), !!stage.textures?.foreground_grass_mask)
  const tuft = useImage(meadow ? grassUrl : undefined)
  const [mode, setMode] = useState<Mode>("站位")
  const slot = mode === "canopy_mask" || mode === "foreground_grass_mask" ? mode : null
  const [all, setAll] = useState(false)
  const [paused, setPaused] = useState(false)
  const [erase, setErase] = useState(false)
  const [diameter, setDiameter] = useState(36)
  const [opacity, setOpacity] = useState(0.55)
  const [error, setError] = useState("")
  const [encoding, setEncoding] = useState(false)
  const busy = uploading || saving || encoding
  const canvas = useRef<HTMLCanvasElement>(null)
  const mask = useRef<HTMLCanvasElement>(null)
  const last = useRef<Cell | null>(null)
  const history = useRef<ImageData[]>([])
  const [revision, setRevision] = useState(0)
  const [canUndo, setCanUndo] = useState(false)
  const renderer = useRef<ReturnType<typeof createWind> | null>(null)
  const bg = background.image
  const treeImage = canopy.image
  const grassImage = grass.image
  const tuftImage = tuft.image
  const images = [background, ...(floor || meadow ? [] : [canopy, grass]), tuft]
  const failed = images.some(item => item.failed)
  const loading = images.some(item => item.loading)
  const width = bg ? Math.max(1, Math.min(bg.width, 1536, Math.round(1536 * bg.width / bg.height))) : 960
  const height = bg ? Math.max(1, Math.round(width * bg.height / bg.width)) : 540
  const aspect = slot ? width / height : STAGE_ASPECT
  const animated = !floor && !stage.static && !!bg && !failed && !loading
  const [ready, setReady] = useState(false)
  const settings = useRef(stage)
  useEffect(() => { settings.current = stage }, [stage])

  useEffect(() => {
    if (floor || meadow) setMode(current => current === "预览" ? current : "站位")
  }, [floor, meadow])

  useEffect(() => {
    setReady(false)
    setError("")
    if (!animated || !canvas.current || !bg || (meadow && !tuftImage)) return
    try {
      const wind = createWind(canvas.current, settings.current, {
        background: bg, canopy_mask: treeImage, foreground_grass_mask: grassImage, grass: tuftImage,
      })
      renderer.current = wind
      setReady(true)
      return () => { wind.dispose(); renderer.current = null }
    } catch (cause) {
      console.warn(cause)
      setError("动态预览不可用，已显示静态背景。")
    }
  }, [animated, bg, treeImage, grassImage, tuftImage, meadow, stage.preset])

  const source = slot === "canopy_mask" ? treeImage : grassImage
  function resetMask() {
    const layer = mask.current
    if (!layer) return
    const ctx = layer.getContext("2d", { willReadFrequently: true })!
    ctx.fillStyle = "black"
    ctx.fillRect(0, 0, layer.width, layer.height)
    if (source) ctx.drawImage(source, 0, 0, layer.width, layer.height)
    history.current = []
    setCanUndo(false)
  }
  useEffect(() => {
    if (!pending) resetMask()
  }, [slot, source, width, height, pending])

  useEffect(() => {
    const wind = renderer.current
    if (!wind) return
    wind.mask("canopy_mask")
    wind.mask("foreground_grass_mask")
  }, [pending, animated, bg, treeImage, grassImage, tuftImage, stage.preset])

  useEffect(() => {
    if (slot && pending && mask.current) renderer.current?.mask(slot, mask.current)
  }, [slot, pending, revision, animated, bg, treeImage, grassImage, tuftImage, stage.preset])

  const clock = useRef(0)
  useEffect(() => {
    const wind = renderer.current
    if (!wind || !ready) return
    let previous = performance.now()
    let frame = 0
    function draw(now: number) {
      if (now - previous >= 32 || !frame) {
        if (!paused) clock.current += Math.min(100, now - previous) / 1000
        previous = now
        wind!.draw(clock.current, settings.current)
      }
      if (!paused) frame = requestAnimationFrame(draw)
    }
    draw(previous)
    return () => cancelAnimationFrame(frame)
  }, [ready, paused, stage, revision, pending, slot, bg, treeImage, grassImage, tuftImage])

  function snapshot() {
    const layer = mask.current!
    if (history.current.length >= 6) history.current.shift()
    history.current.push(layer.getContext("2d")!.getImageData(0, 0, width, height))
  }
  function changed() {
    setCanUndo(history.current.length > 0)
    setPending(true)
    setRevision(value => value + 1)
  }
  function paint(event: PointerEvent<HTMLCanvasElement>) {
    const layer = event.currentTarget
    if (busy || loading || failed || !layer.hasPointerCapture(event.pointerId)) return
    const box = layer.getBoundingClientRect()
    const point: Cell = [(event.clientX - box.left) * width / box.width, (event.clientY - box.top) * height / box.height]
    const ctx = layer.getContext("2d", { willReadFrequently: true })!
    ctx.strokeStyle = erase ? "black" : "white"
    ctx.lineWidth = diameter * width / box.width
    ctx.lineCap = "round"
    ctx.beginPath()
    ctx.moveTo(...(last.current ?? point))
    ctx.lineTo(...point)
    ctx.stroke()
    last.current = point
    changed()
  }
  async function apply() {
    if (!slot || !mask.current || !pending || busy) return
    setEncoding(true)
    try {
      const blob = await new Promise<Blob | null>(resolve => mask.current!.toBlob(resolve, "image/png"))
      if (!blob) { setError("无法生成遮罩图片。"); return }
      if (await uploadStageTexture(slot, new File([blob], slot + ".png", { type: "image/png" }))) setPending(false)
    } finally { setEncoding(false) }
  }

  const tools = [
    ["站位", "站位"], ["预览", "纯画面"], ["canopy_mask", "树冠遮罩"], ["foreground_grass_mask", "草地遮罩"],
  ] as const
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      {tools.map(([key, label], index) => index >= 2 && (floor || meadow) ? null :
        <Button key={key} type="button" size="sm" variant={mode === key ? "default" : "outline"}
          aria-pressed={mode === key} disabled={busy || pending || (index >= 2 && (!bg || failed || loading))}
          onClick={() => setMode(key)}>{label}</Button>)}
      {mode === "站位" && <label className="flex items-center gap-1 text-xs">
        <input type="checkbox" checked={all} onChange={event => setAll(event.target.checked)} />
        全部站位
      </label>}
      {ready && <Button type="button" size="sm" variant="outline" className="ml-auto"
        onClick={() => setPaused(!paused)}>{paused ? "继续播放" : "暂停风场"}</Button>}
    </div>
    <div className="relative isolate mx-auto overflow-hidden rounded-lg border bg-gradient-to-b from-sky-200/40 to-emerald-500/40 select-none"
      style={{ aspectRatio: aspect, maxWidth: `min(100%, ${52 * aspect}vh)` }}>
      {loading && <span className="absolute inset-0 grid place-items-center text-sm">正在加载场景纹理…</span>}
      {bg && !ready && <img src={bg.src} alt="场景背景" draggable={false} className="absolute inset-0 size-full object-cover" />}
      <canvas ref={canvas} width={width} height={height} hidden={!ready} aria-label="动态背景" className="absolute inset-0 size-full object-cover" />
      {mode === "站位" && <div className="absolute inset-0"><Formation stage={stage} update={update} all={all} /></div>}
      {slot && <canvas ref={mask} width={width} height={height} aria-label="绘制遮罩"
        className="absolute inset-0 size-full touch-none cursor-crosshair mix-blend-screen" style={{ opacity }}
        onPointerDown={event => {
          if (busy || loading || failed || !event.isPrimary || event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          last.current = null
          snapshot()
          paint(event)
        }}
        onPointerMove={paint} onLostPointerCapture={() => { last.current = null }} />}
    </div>
    {failed || error ? <p role="alert" className="text-sm text-destructive">{failed ? "场景图片加载失败，请检查素材。" : error}</p> : null}
    {mode === "站位" && <p className="text-xs text-muted-foreground">{all ? "按全部槽位取景" : `按 Godot 默认演示取景（每方 ${previewCount(stage)} 人）`} · 1640 × 800。蓝色为我方，红色为敌方。拖动编号或用方向键微调脚点。</p>}
    {slot && <fieldset disabled={busy || loading || failed} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Button type="button" size="sm" variant={erase ? "outline" : "default"} onClick={() => setErase(false)}>画笔</Button>
        <Button type="button" size="sm" variant={erase ? "default" : "outline"} onClick={() => setErase(true)}>橡皮</Button>
        <label className="flex items-center gap-2">笔径 {diameter}px<input type="range" min={2} max={160} value={diameter} onChange={e => setDiameter(+e.target.value)} /></label>
        <label className="flex items-center gap-2">遮罩显示<input type="range" min={0} max={1} step={0.05} value={opacity} onChange={e => setOpacity(+e.target.value)} /></label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={!canUndo} onClick={() => {
          const undo = history.current.pop()
          if (undo) mask.current!.getContext("2d")!.putImageData(undo, 0, 0)
          changed()
        }}>撤销</Button>
        <Button type="button" variant="outline" size="sm" onClick={() => {
          snapshot()
          const ctx = mask.current!.getContext("2d")!
          ctx.fillStyle = "black"
          ctx.fillRect(0, 0, width, height)
          changed()
        }}>清空</Button>
        <Button type="button" variant="ghost" size="sm" disabled={!pending} onClick={() => setPending(false)}>放弃草稿</Button>
        <Button type="button" size="sm" disabled={!pending} onClick={() => void apply()}>{busy ? "处理中…" : "应用遮罩"}</Button>
      </div>
      <p className="text-xs text-muted-foreground">白色表示受风区域。应用后立即上传 PNG 并替换对应遮罩。切换素材会丢弃未应用的笔迹。</p>
    </fieldset>}
  </div>
}
