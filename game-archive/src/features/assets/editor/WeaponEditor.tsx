import { useEffect, useRef, useState } from "react"
import type { PointerEvent } from "react"
import {
  bake,
  validateWeapon,
  type Weapon,
  type Pose,
  type Track,
  type Point,
} from "../../../../shared/weapon.mjs"
import { listAssets, assetBlobUrl } from "../api"
import type { AssetDescriptor } from "../descriptor.mjs"
import { useAssetImage } from "../useAssetImage"
import type { AssetsController } from "../useAssets"
import source from "../../../../../tools/weapon_equip/weapon_attach_data.json?raw"
import "./weapon-editor.css"

const strips = import.meta.glob<string>(
  "../../../../../tools/weapon_equip/assets/{sprites,sprites_r1}/*_strip.png",
  { eager: true, import: "default", query: "?url" },
)
const presets = JSON.parse(source) as {
  weapons: Record<string, { pivot: Point; name: string }>
  tracks: Record<string, Track>
}
const actions = Object.keys(presets.tracks).map((key) => {
  const [id, wid] = key.split("::")
  return { id, wid, name: presets.weapons[wid].name, track: presets.tracks[key] }
})
function strip(id: string, ref = false) {
  return Object.entries(strips).find(([k]) => k.endsWith(`/sprites${ref ? "_r1" : ""}/${id}_strip.png`))?.[1]
}
function useImage(url?: string) {
  const [img, set] = useState<HTMLImageElement>()
  useEffect(() => {
    set(undefined)
    if (!url) return
    const im = new Image()
    im.onload = () => set(im)
    im.src = url
    return () => {
      im.onload = null
    }
  }, [url])
  return img
}
function download(url: string, name: string) {
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
}
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
const angle = (r: number) => ((r + 540) % 360) - 180
const frames = Array.from({ length: 16 }, (_, i) => i)
type Tool = "移动" | "画笔" | "橡皮"
export default function WeaponEditor({ controller: c }: { controller: AssetsController }) {
  const form = c.form!
  const wid = form.id.replace(/^weapon_/, "")
  const preset = actions.find((a) => a.wid === wid) ?? actions[0]
  const data = (form.weapon as Weapon | undefined) ?? {
    pivot: presets.weapons[wid]?.pivot ?? ([(form.width || 10) / 2, (form.height || 32) * 0.8] as Point),
    action: preset.id,
    tracks: { [preset.id]: preset.track },
  }
  const [id, setId] = useState(data.action)
  const fallback = actions.find((a) => a.id === id) ?? preset
  const track = data.tracks[id] ?? fallback.track
  const [i, seek] = useState(0)
  const [playing, play] = useState(false)
  const [fps, rate] = useState(10)
  const [tool, mode] = useState<Tool>("移动")
  const [brush, size] = useState(3)
  const [zoom, magnify] = useState(6)
  const [bg, background] = useState("深色")
  const [flags, toggle] = useState<Record<string, boolean>>({ 遮罩: true, 握点: true, 吸附: true })
  const [custom, setCustom] = useState<string>()
  const [error, report] = useState("")
  const board = useRef<HTMLCanvasElement>(null)
  const timeline = useRef<HTMLCanvasElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ rotate: boolean; dx: number; dy: number; points: Point[] } | null>(null)
  const [cast, setCast] = useState<AssetDescriptor[]>([])
  const [actorId, selectActor] = useState("")
  useEffect(() => {
    let active = true
    listAssets(c.projectId, "character")
      .then(({ assets }) => {
        if (active)
          setCast(
            assets.filter(
              (a) =>
                a.sha256 &&
                a.animation?.frame_width === 64 &&
                a.animation?.frame_height === 64 &&
                (a.animation.actions as { attack?: { frames?: number[] } })?.attack?.frames?.length === 16,
            ),
          )
      })
      .catch(() => report("加载角色失败，仍可使用素体预览"))
    return () => {
      active = false
    }
  }, [c.projectId])
  useEffect(
    () => () => {
      if (custom) URL.revokeObjectURL(custom)
    },
    [custom],
  )
  const actor = cast.find((a) => a.id === actorId)
  const actorUrl = useAssetImage(actor ? assetBlobUrl(c.projectId, actor.id, actor.sha256) : null)
  const body = useImage(actor ? actorUrl : (custom ?? strip(id))),
    ref = useImage(strip(id, true))
  const cells = (actor?.animation?.actions as { attack?: { frames: number[] } })?.attack?.frames
  const cols = actor ? (actor.width ?? 384) / 64 : 16
  const weapon = useImage(useAssetImage(form.sha256 ? c.blobUrl : null))
  const p = track.bakedFrames[i]
  const mask = track.masks?.[i] ?? []
  const save = (patch: Partial<Weapon>) => {
    if (!c.uploading) c.editWeapon({ weapon: { ...data, ...patch } })
  }
  const change = (patch: Partial<Track>) =>
    save({ tracks: { ...data.tracks, [id]: bake({ ...track, ...patch }) } })
  const pose = (patch: Partial<Pose>) => {
    const next = { ...p, ...patch }
    next.scale = clamp(next.scale, 0.05, 8)
    next.x = clamp(next.x, -128, 128)
    next.y = clamp(next.y, -128, 128)
    change({ keyframes: { ...track.keyframes, [i]: next } })
  }
  const paint = (points: Point[]) => change({ masks: { ...track.masks, [i]: points } })
  function keyframe() {
    const keys = { ...track.keyframes }
    if (keys[i] && Object.keys(keys).length > 1) delete keys[i]
    else keys[i] = p
    change({ keyframes: keys })
  }
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => seek((n) => (n + 1) % 16), 1000 / fps)
    return () => clearInterval(timer)
  }, [playing, fps])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        c.uploading ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        (e.target as HTMLElement).matches("input,select,textarea")
      )
        return
      const keys: Record<string, () => void> = {
        " ": () => play(!playing),
        arrowleft: () => seek((i + 15) % 16),
        arrowright: () => seek((i + 1) % 16),
        a: () => pose({ x: p.x - 1 }),
        d: () => pose({ x: p.x + 1 }),
        w: () => pose({ y: p.y - 1 }),
        s: () => pose({ y: p.y + 1 }),
        q: () => pose({ rot: angle(p.rot - 5) }),
        e: () => pose({ rot: angle(p.rot + 5) }),
        k: keyframe,
        z: () => pose({ zOrder: p.zOrder === "front" ? "behind" : "front" }),
        b: () => mode("画笔"),
        x: () => mode("橡皮"),
        v: () => mode("移动"),
      }
      const action = keys[e.key.toLowerCase()]
      if (action) {
        e.preventDefault()
        action()
      }
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  })
  const handle: Point = [
    p.x + 17 * Math.sin((p.rot * Math.PI) / 180),
    p.y - 17 * Math.cos((p.rot * Math.PI) / 180),
  ]
  useEffect(() => {
    const ctx = board.current!.getContext("2d")!,
      sheet = timeline.current!.getContext("2d")!
    const small = preview.current!.getContext("2d")!
    sheet.clearRect(0, 0, 1024, 64)
    sheet.imageSmoothingEnabled = false
    for (const n of frames) {
      const t = track.bakedFrames[n]
      sheet.save()
      sheet.translate(n * 64, 0)
      sheet.beginPath()
      sheet.rect(0, 0, 64, 64)
      sheet.clip()
      const cell = cells?.[n] ?? n
      const actor = () =>
        body && sheet.drawImage(body, (cell % cols) * 64, Math.floor(cell / cols) * 64, 64, 64, 0, 0, 64, 64)
      if (t.zOrder === "front") actor()
      if (weapon && t.visible) {
        sheet.save()
        sheet.translate(t.x, t.y)
        sheet.rotate((t.rot * Math.PI) / 180)
        sheet.scale(t.scale * (t.flipX ? -1 : 1), t.scale * (t.flipY ? -1 : 1))
        sheet.drawImage(weapon, -data.pivot[0], -data.pivot[1])
        sheet.restore()
      }
      if (t.zOrder === "behind") actor()
      else if (track.masks?.[n]?.length) {
        sheet.beginPath()
        for (const [x, y] of track.masks[n]) sheet.rect(x, y, 1, 1)
        sheet.clip()
        actor()
      }
      sheet.restore()
    }
    small.clearRect(0, 0, 64, 64)
    small.drawImage(timeline.current!, 64 * i, 0, 64, 64, 0, 0, 64, 64)
    ctx.setTransform(zoom, 0, 0, zoom, 0, 0)
    ctx.clearRect(0, 0, 64, 64)
    ctx.imageSmoothingEnabled = false
    ctx.globalAlpha = 0.35
    if (flags["洋葱皮"] && i) ctx.drawImage(timeline.current!, 64 * (i - 1), 0, 64, 64, 0, 0, 64, 64)
    if (flags["原图"] && ref) ctx.drawImage(ref, 64 * i, 0, 64, 64, 0, 0, 64, 64)
    ctx.globalAlpha = 1
    ctx.drawImage(preview.current!, 0, 0)
    if (flags["网格"]) {
      ctx.fillStyle = "#9098b033"
      for (let j = 0; j < 64; j++) {
        ctx.fillRect(j, 0, 1 / zoom, 64)
        ctx.fillRect(0, j, 64, 1 / zoom)
      }
    }
    if (flags["遮罩"] && tool !== "移动") {
      ctx.fillStyle = "#ff539977"
      for (const [x, y] of mask) ctx.fillRect(x, y, 1, 1)
    }
    if (flags["握点"] && !playing && tool === "移动") {
      ctx.strokeStyle = "#63efad"
      ctx.lineWidth = 1 / zoom
      ctx.beginPath()
      ctx.moveTo(p.x, p.y)
      ctx.lineTo(...handle)
      ctx.stroke()
      for (const [x, y] of [[p.x, p.y], handle]) {
        ctx.beginPath()
        ctx.arc(x, y, 1, 0, Math.PI * 2)
        ctx.stroke()
      }
    }
  })
  function point(e: PointerEvent<HTMLCanvasElement>): Point {
    const r = e.currentTarget.getBoundingClientRect()
    return [((e.clientX - r.left) * 64) / r.width, ((e.clientY - r.top) * 64) / r.height]
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (c.uploading) return
    const d = drag.current
    if (!d) return
    const [x, y] = point(e)
    if (tool !== "移动") {
      const pixels = new Set(d.points.map(([x, y]) => y * 64 + x))
      for (let a = 0; a < brush; a++)
        for (let b = 0; b < brush; b++) {
          const u = Math.floor(x - brush / 2 + 0.5) + a,
            v = Math.floor(y - brush / 2 + 0.5) + b
          if (u >= 0 && v >= 0 && u < 64 && v < 64) pixels[tool === "画笔" ? "add" : "delete"](v * 64 + u)
        }
      d.points = [...pixels].map((n) => [n % 64, Math.floor(n / 64)])
      paint(d.points)
    } else if (d.rotate) pose({ rot: angle(Math.round((Math.atan2(x - p.x, p.y - y) * 180) / Math.PI)) })
    else {
      const snap = (v: number) => clamp(flags["吸附"] ? Math.round(v) : +v.toFixed(1), 0, 63)
      pose({ x: snap(x + d.dx), y: snap(y + d.dy) })
    }
  }
  function payload() {
    return JSON.stringify(
      {
        schemaVersion: 1,
        frameWidth: 64,
        frameHeight: 64,
        fps,
        weapons: { [wid]: { name: form.name, width: form.width, height: form.height, pivot: data.pivot } },
        tracks: Object.fromEntries(Object.entries(data.tracks).map(([aid, t]) => [aid + "::" + wid, t])),
      },
      null,
      2,
    )
  }
  async function importJson(file: Blob) {
    try {
      const json = JSON.parse(await file.text())
      const tracks = { ...data.tracks }
      let count = 0
      for (const a of actions) {
        const t = json.tracks?.[a.id + "::" + wid]
        if (t) {
          tracks[a.id] = bake({ ...t, masks: t.masks ?? {} })
          count++
        }
      }
      if (!count) throw Error("未找到当前武器的轨迹")
      const next = { ...data, pivot: json.weapons?.[wid]?.pivot ?? data.pivot, tracks }
      const err = validateWeapon(next)
      if (err) throw Error(err.error)
      save(next)
      report("")
    } catch (e) {
      report(String(e))
    }
  }
  const busy = c.uploading || (!!c.weaponStatus && c.weaponStatus !== "已保存")
  return (
    <section className="weapon-editor">
      <header>
        <input
          aria-label="武器名称"
          disabled={c.uploading}
          value={form.name}
          onChange={(e) => c.editWeapon({ name: e.target.value })}
        />
        <span>
          {form.width} × {form.height} px
        </span>
        <button disabled={!c.weaponStatus.includes("重试")} role="status" onClick={() => c.editWeapon({})}>
          {c.weaponStatus || "档案素材"}
        </button>
        <label>
          替换武器 PNG
          <input
            hidden
            type="file"
            accept="image/png"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void c.uploadImage(f, form.sha256)
            }}
          />
        </label>
      </header>
      <div className="we-row">
        <select
          aria-label="预览角色"
          value={actorId}
          onChange={(e) => {
            selectActor(e.target.value)
            setCustom(undefined)
          }}
        >
          <option value="">{custom ? "导入动作" : "素体预览"}</option>
          {cast.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select
          aria-label="预览动作"
          value={id}
          onChange={(e) => {
            setId(e.target.value)
            setCustom(undefined)
            seek(0)
            play(false)
          }}
        >
          {actions.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.id}
              {a.id === data.action ? " ★" : ""}
            </option>
          ))}
        </select>
        <button
          onClick={() => save({ action: id, tracks: { ...data.tracks, [id]: track } })}
          disabled={data.action === id && !!form.weapon}
        >
          设为默认动作
        </button>
        <button
          onClick={() => {
            if (confirm("恢复当前动作的默认轨迹与遮罩？")) change(fallback.track)
          }}
        >
          重置本动作
        </button>
        <select aria-label="背景" value={bg} onChange={(e) => background(e.target.value)}>
          {["深色", "浅色", "透明"].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        <select aria-label="缩放" value={zoom} onChange={(e) => magnify(+e.target.value)}>
          {[4, 6, 8, 10, 12].map((n) => (
            <option value={n} key={n}>
              {n}×
            </option>
          ))}
        </select>
      </div>
      <fieldset disabled={c.uploading} className="we-layout">
        <div className="we-stage" data-bg={bg}>
          <canvas
            ref={board}
            width={64 * zoom}
            height={64 * zoom}
            aria-label="逐帧编辑画布"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              play(false)
              const [x, y] = point(e)
              drag.current = {
                rotate: Math.hypot(x - handle[0], y - handle[1]) < 3,
                dx: p.x - x,
                dy: p.y - y,
                points: mask,
              }
              move(e)
            }}
            onPointerMove={move}
            onLostPointerCapture={() => (drag.current = null)}
            onWheel={(e) => {
              if (e.currentTarget.matches(":focus")) pose({ rot: angle(p.rot + Math.sign(e.deltaY) * 5) })
            }}
            tabIndex={0}
          />
        </div>
        <div className="we-settings">
          <div className="we-row">
            {(["移动", "画笔", "橡皮"] as Tool[]).map((t) => (
              <button key={t} aria-pressed={tool === t} onClick={() => mode(t)}>
                {t}
              </button>
            ))}
            {tool !== "移动" && (
              <select aria-label="笔刷" value={brush} onChange={(e) => size(+e.target.value)}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}px
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="we-row">
            {["原图", "洋葱皮", "网格", "握点", "遮罩", "吸附"].map((k) => (
              <button key={k} aria-pressed={!!flags[k]} onClick={() => toggle({ ...flags, [k]: !flags[k] })}>
                {k}
              </button>
            ))}
          </div>
          <div className="we-fields">
            {(["x", "y", "rot", "scale"] as const).map((k, j) => (
              <label key={k}>
                {["位置 X", "位置 Y", "角度", "比例"][j]}
                <input
                  type="number"
                  value={+p[k].toFixed(2)}
                  step={j === 3 ? 0.05 : 1}
                  onChange={(e) => pose({ [k]: +e.target.value })}
                />
              </label>
            ))}
            {data.pivot.map((v, j) => (
              <label key={j}>
                握柄 {"XY"[j]}
                <input
                  type="number"
                  step=".5"
                  value={v}
                  onChange={(e) => {
                    const pivot: Point = [...data.pivot]
                    pivot[j] = +e.target.value
                    save({ pivot })
                  }}
                />
              </label>
            ))}
          </div>
          <div className="we-row">
            <button onClick={() => pose({ zOrder: p.zOrder === "front" ? "behind" : "front" })}>
              {p.zOrder === "front" ? "人物前" : "人物后"}
            </button>
            {(["flipX", "flipY", "visible"] as const).map((k, j) => (
              <button key={k} aria-pressed={p[k]} onClick={() => pose({ [k]: !p[k] })}>
                {["水平翻转", "垂直翻转", "可见"][j]}
              </button>
            ))}
          </div>
          <div className="we-row">
            <button disabled={!i} onClick={() => paint(track.masks?.[i - 1] ?? [])}>
              复制上帧遮罩
            </button>
            <button onClick={() => paint([])}>清空遮罩</button>
            {mask.length} px
          </div>
          <div className="we-row">
            <canvas className="we-preview" ref={preview} width={64} height={64} />
            <span>
              实寸预览
              <br />
              悬停放大 2×
            </span>
          </div>
        </div>
      </fieldset>
      <div className="we-row">
        <button onClick={() => play(!playing)}>{playing ? "暂停" : "播放"}</button>
        <strong>F{i} / 15</strong>
        <input
          type="range"
          min="1"
          max="30"
          value={fps}
          aria-label="播放速度"
          onChange={(e) => rate(+e.target.value)}
        />
        {fps} fps
        <button onClick={keyframe}>{track.keyframes[i] ? "删除" : "添加"}关键帧</button>
        <select
          aria-label="插值"
          value={track.interp}
          onChange={(e) => change({ interp: e.target.value as Track["interp"] })}
        >
          <option value="linear">线性</option>
          <option value="smooth">平滑</option>
          <option value="step">阶梯</option>
        </select>
      </div>
      <div className="we-scroll">
        <div className="we-track">
          <canvas ref={timeline} width={1024} height={64} />
          {frames.map((n) => (
            <button
              key={n}
              style={{ gridColumn: n + 1 }}
              aria-pressed={i === n}
              onClick={() => {
                seek(n)
                play(false)
              }}
            >
              {track.keyframes[n] ? "◆ " : ""}
              {n}
            </button>
          ))}
        </div>
      </div>
      <p>空格播放 · ← → 切帧 · WASD 微调 · Q/E 或拖绿柄旋转 · K 关键帧 · Z 换层 · V/B/X 切换工具</p>
      <div className="we-row">
        <label>
          {custom ? "自定义预览中" : "导入预览动作"}
          <input
            hidden
            type="file"
            accept="image/png"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (!f) return
              const im = new Image()
              im.src = URL.createObjectURL(f)
              try {
                await im.decode()
                if (im.width !== 1024 || im.height !== 64) throw Error("动作条须为 1024 × 64")
                selectActor("")
                setCustom(im.src)
                report("")
              } catch (e) {
                URL.revokeObjectURL(im.src)
                report(String(e))
              }
            }}
          />
        </label>
        <label>
          导入 JSON
          <input
            hidden
            type="file"
            accept=".json"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void importJson(f)
            }}
          />
        </label>
        <button
          onClick={() =>
            void navigator.clipboard
              .readText()
              .then((text) => importJson(new Blob([text])))
              .catch(() => report("无法访问剪贴板，请导入 JSON 文件"))
          }
        >
          粘贴 JSON
        </button>
        <button
          onClick={() =>
            void navigator.clipboard.writeText(payload()).catch(() => report("无法访问剪贴板，请导出 JSON"))
          }
        >
          复制 JSON
        </button>
        <button
          onClick={() =>
            download("data:application/json;charset=utf-8," + encodeURIComponent(payload()), wid + ".json")
          }
        >
          导出 JSON
        </button>
        <button
          disabled={!body || !weapon}
          onClick={() => download(timeline.current!.toDataURL(), id + "_" + wid + ".png")}
        >
          导出融合精灵条
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
