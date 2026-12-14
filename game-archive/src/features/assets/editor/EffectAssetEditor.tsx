// editor/EffectAssetEditor.tsx — 特效素材（纯描述符）编辑器：动画字节内嵌在描述符里，
// 无图像上传（uploadPanel=null）。tabs = 基本（基础字段）+ 动画（PixelFX 动画 JSON
// 导入 / 导出 + 只读参数表）。左侧预览 = PixelEffectPlayer（共用像素清晰播放器：
// 播放 / 暂停 / 逐帧 / 循环 / 倍速），导入或切换动画后即时跟随（播放器内部停旧动画）。
// 导入容错：裸 effect 载荷或 {effect:{...}} 包裹均可（unwrapPixelEffectImport）；
// 导出 = 当前 effect 载荷 JSON（供跨档案迁移 / 备份）。
// 预览区常显「在 Godot 测试」按钮（不限于动画 Tab）：把当前表单快照（含未保存导入）
// POST 给本地 Godot 演出（api.previewEffectInGodot，临时快照不落盘；204 = 已启动）。
import { useEffect, useRef, useState } from "react"
import { Download, Gamepad2, Loader2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { MAX_EMBEDDED_BASE64_CHARS, validatePixelEffect } from "../../../../shared/pixel_effect.mjs"
import { AssetEditorShell, type EditorTabSpec } from "./AssetEditorShell"
import { BasicFieldsForm } from "./BasicFieldsForm"
import { EffectWaveform } from "./EffectWaveform"
import { PixelEffectPlayer, type EffectTransport } from "./PixelEffectPlayer"
import { AssetApiError, previewEffectInGodot } from "../api"
import { unwrapPixelEffectImport, type PixelEffectField } from "../descriptor.mjs"
import { useFeedback } from "../feedback"
import type { AssetsController } from "../useAssets"

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function apiErrorText(error: unknown): string {
  if (error instanceof AssetApiError) return `${error.message}（HTTP ${error.status}）`
  return error instanceof Error ? error.message : String(error)
}

/** 只读参数表行（payload 字段 → 展示文本）。 */
function paramRows(effect: PixelEffectField): [string, string][] {
  const rows: [string, string][] = [
    ["合同版本", `v${String(effect.version)}`],
    ["帧尺寸", `${effect.frameWidth} × ${effect.frameHeight} px`],
    ["帧数 / 列数", `${effect.frameCount} 帧 · ${effect.columns} 列`],
    ["帧率", `${effect.fps} fps`],
    ["帧内锚点", `(${effect.pivotX}, ${effect.pivotY}) px`],
    [
      "atlas 布局（横向优先）",
      `${effect.columns * effect.frameWidth} × ${Math.ceil(effect.frameCount / effect.columns) * effect.frameHeight} px`,
    ],
  ]
  if (typeof effect.source === "string" && effect.source !== "") rows.push(["pixelfx 来源", effect.source])
  const pngChars = typeof effect.pngBase64 === "string" ? effect.pngBase64.length : 0
  const gifChars = typeof effect.gifBase64 === "string" ? effect.gifBase64.length : 0
  rows.push(["内嵌 base64", `PNG ${pngChars} 字符${gifChars > 0 ? ` · GIF ${gifChars} 字符` : ""}`])
  return rows
}

const labels = { damage: "伤害", heal: "治疗", status: "状态" }
type Cue = NonNullable<PixelEffectField["events"]>[number]

function Timeline({ effect, update, busy, setBusy, transport }: {
  transport: EffectTransport
  effect: PixelEffectField
  update: (effect: PixelEffectField) => void
  busy: boolean
  setBusy: (value: boolean) => void
}) {
  const feedback = useFeedback()
  const events = [...(effect.events ?? [])].sort((a, b) => a.frame - b.frame)
  const counters = { damage: 0, heal: 0, status: 0 }
  const names = events.map(cue => labels[cue.type] + ++counters[cue.type])
  const audio = effect.audio
  const available = Math.floor((MAX_EMBEDDED_BASE64_CHARS - (effect.pngBase64?.length ?? 0) - (effect.gifBase64?.length ?? 0)) / 4) * 3
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  function commit(patch: Partial<PixelEffectField>) {
    const next = { ...effect, ...patch }
    const error = validatePixelEffect(next)
    if (error) feedback.notify("error", error, "effect")
    else update(next)
  }

  async function upload(file: File) {
    setBusy(true)
    try {
      if (!/\.(wav|mp3)$/i.test(file.name) || file.size > available) throw Error(`当前图集最多可配 ${(available / 1024).toFixed(1)} KiB 的 WAV 或 MP3，建议使用短 MP3`)
      const format = file.name.toLowerCase().endsWith(".wav") ? "wav" : "mp3"
      const buffer = await file.arrayBuffer()
      const context = new AudioContext()
      try {
        await context.decodeAudioData(buffer.slice(0))
      } finally {
        await context.close()
      }
      const base64 = btoa(Array.from(new Uint8Array(buffer), b => String.fromCharCode(b)).join(""))
      if (active.current) commit({ audio: { format, base64, frame: audio?.frame ?? events[0]?.frame ?? 0 } })
    } catch (error) {
      feedback.notify("error", "音频导入失败：" + apiErrorText(error), "effect")
    } finally {
      setBusy(false)
    }
  }

  function frameInput(frame: number, change: (frame: number) => void) {
    return <label>第 <input className="w-16 rounded border px-1" type="number" min={1} max={effect.frameCount}
      value={frame + 1} onChange={e => e.target.value && change(Number(e.target.value) - 1)} /> 帧 · {(frame / effect.fps).toFixed(3)} 秒</label>
  }

  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-lg border p-4 text-sm">
      <legend className="font-semibold">音效与事件</legend>
      <label className="block cursor-pointer text-primary">
        {audio ? "替换音频" : "上传音频"}（WAV / MP3，最多 {(available / 1024).toFixed(1)} KiB）
        <input type="file" className="sr-only" accept=".wav,.mp3" onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (file) void upload(file)
        }} />
      </label>
      <EffectWaveform effect={effect} events={events} names={names} transport={transport} busy={busy} commit={commit} />
      {audio && <div className="flex flex-wrap items-center gap-2">
        音效起点 {frameInput(audio.frame, frame => commit({ audio: { ...audio, frame } }))}
        <Button type="button" size="sm" variant="outline" onClick={() => commit({ audio: undefined })}>移除音频</Button>
      </div>}
      <p className="text-xs text-muted-foreground">音效随预览播放，动画结束时截断。事件按时间自动编号，同类事件均分该次结算的飘字数值。</p>
      {events.map((cue, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          {names[i]}
          {frameInput(cue.frame, frame => commit({ events: events.map(e => e === cue ? { ...cue, frame } : e) }))}
          <Button type="button" size="sm" variant="outline" onClick={() => commit({ events: events.filter(e => e !== cue) })}>删除</Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {(Object.keys(labels) as Cue["type"][]).map(type => (
          <Button key={type} type="button" size="sm" variant="outline" onClick={() => {
            let frame = transport.frame
            const used = new Set(events.filter(e => e.type === type).map(e => e.frame))
            while (frame < effect.frameCount && used.has(frame)) frame++
            if (frame === effect.frameCount) {
              frame = 0
              while (used.has(frame)) frame++
            }
            commit({ events: [...events, { type, frame }] })
          }}>＋{labels[type]}</Button>
        ))}
      </div>
    </fieldset>
  )
}

function EffectPayloadPanel({
  transport,
  controller,
  importing,
  setImporting,
}: {
  transport: EffectTransport
  controller: AssetsController
  importing: boolean
  setImporting: (value: boolean) => void
}) {
  const { form, patchForm, saving } = controller
  const feedback = useFeedback()
  if (!form) return null
  const effect = isPlainObject(form.effect) ? (form.effect as PixelEffectField) : null

  async function pickFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    setImporting(true)
    try {
      const text = await file.text()
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        feedback.notify("error", "动画 JSON 解析失败：文件不是合法 JSON。", "effect")
        return
      }
      const candidate = unwrapPixelEffectImport(parsed)
      if (!isPlainObject(candidate)) {
        feedback.notify("error", "导入的 JSON 不是特效动画对象（应为 effect 载荷字段）。", "effect")
        return
      }
      const message = validatePixelEffect(candidate)
      if (message) {
        feedback.notify("error", `动画 JSON 校验失败：${message}`, "effect")
        return
      }
      patchForm({ effect: candidate as PixelEffectField })
      feedback.notify("success", "动画 JSON 已导入（点击「保存素材」写入档案）。")
    } catch (error) {
      feedback.notify("error", `导入失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setImporting(false)
    }
  }

  function exportJson() {
    if (!form || !effect) return
    const blob = new Blob([JSON.stringify(effect, null, 2)], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = `${form.id}.json`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border bg-background p-4">
        <h4 className="text-sm font-semibold">PixelFX 动画 JSON</h4>
        <p className="mt-1 text-xs text-muted-foreground">
          {effect
            ? "已载入动画载荷（保存后写入描述符 effect 字段）。可导出备份或导入新动画替换。"
            : "尚无动画载荷（草稿）。导入 PixelFX 动画 JSON 后可预览播放。"}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-xs transition-colors hover:bg-muted">
            {importing ? "导入中…" : effect ? "替换动画 JSON…" : "导入动画 JSON…"}
            <input
              type="file"
              accept=".json,application/json"
              className="sr-only"
              disabled={importing || saving}
              onChange={pickFile}
            />
          </label>
          {effect && (
            <Button type="button" variant="outline" size="sm" onClick={exportJson}>
              <Download aria-hidden />
              导出 JSON
            </Button>
          )}
          {importing && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          载荷合同：无前缀透明 PNG atlas（横向优先）+ 帧参数；图像与音频 base64 总量 ≤ 480 KiB。
          支持 {`{effect:{…}}`} 包裹的描述符导出或裸载荷两种格式。
        </p>
      </div>

      {effect && <Timeline transport={transport} effect={effect} busy={importing || saving} setBusy={setImporting}
        update={next => patchForm({ effect: next })} />}
      {effect ? (
        <dl className="grid gap-x-6 gap-y-2 rounded-lg border bg-background p-4 sm:grid-cols-2">
          {paramRows(effect).map(([label, value]) => (
            <div key={label} className="flex min-w-0 items-baseline justify-between gap-3 border-b border-dashed pb-1.5 last:border-b-0">
              <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
              <dd className="min-w-0 truncate font-mono text-xs">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="rounded-lg border border-dashed bg-muted/30 p-4 text-sm text-muted-foreground">
          特效素材是纯描述符：帧动画 PNG 内嵌在描述符 effect 载荷里，无独立图像文件与字节上传。
          导入动画 JSON 后，左侧预览将立即播放当前帧序列。
        </p>
      )}
    </div>
  )
}

/** 预览区常显的「在 Godot 测试」按钮：POST 当前表单快照（含未保存导入）给本地
 *  Godot 演出。不要求先保存或绑定技能；空图集 / 载荷无效 / 导入 / 保存 / 启动中禁用。 */
function GodotTestPanel({ controller, importing }: { controller: AssetsController; importing: boolean }) {
  const { form, projectId, saving } = controller
  const feedback = useFeedback()
  const [testing, setTesting] = useState(false)
  if (!form) return null
  const effect = isPlainObject(form.effect) ? (form.effect as PixelEffectField) : null
  const validationError = effect ? validatePixelEffect(effect) : null
  const hasAtlas = !!effect && typeof effect.pngBase64 === "string" && effect.pngBase64 !== ""
  const disabledReason = !effect
    ? "尚无动画载荷：先在「动画」页导入 PixelFX JSON。"
    : !hasAtlas
      ? "缺少内嵌图集（pngBase64 为空）：无法启动 Godot 测试。"
      : validationError
        ? `动画载荷无效：${validationError}`
        : importing
          ? "正在导入动画 JSON…"
          : saving
            ? "正在保存素材…"
            : testing
              ? "正在启动 Godot 测试…"
              : null

  async function runGodotTest() {
    if (!form || testing) return
    setTesting(true)
    try {
      await previewEffectInGodot(projectId, form.id, structuredClone(form))
      feedback.notify("success", "已启动 Godot 特效测试：请在游戏窗口查看演出。")
    } catch (error) {
      feedback.notify("error", `Godot 测试失败：${apiErrorText(error)}`)
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={disabledReason !== null}
          title={disabledReason ?? "把当前表单（含未保存的导入）作为临时快照发给本地 Godot 演出，不写入档案。"}
          onClick={() => void runGodotTest()}
        >
          {testing ? <Loader2 className="animate-spin" aria-hidden /> : <Gamepad2 aria-hidden />}
          {testing ? "启动中…" : "在 Godot 测试"}
        </Button>
        {testing && <span className="text-xs text-muted-foreground">正在启动 Godot 演出…</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        以当前表单（含未保存的导入）为临时快照，在 Godot 中自动播放一次，不写入档案。
      </p>
    </div>
  )
}

export function EffectAssetEditor({ controller }: { controller: AssetsController }) {
  const { form } = controller
  const [importing, setImporting] = useState(false)
  const [transport] = useState<EffectTransport>(() => ({ frame: 0, seek: () => {} }))
  const effect = form && isPlainObject(form.effect) ? (form.effect as PixelEffectField) : null
  const tabs: EditorTabSpec[] = [
    { value: "basic", label: "基本", content: <BasicFieldsForm controller={controller} /> },
    {
      value: "animation",
      label: "动画",
      content: <EffectPayloadPanel transport={transport} controller={controller} importing={importing} setImporting={setImporting} />,
    },
  ]
  // 纯描述符素材无图像字节：uploadPanel=null（动画 JSON 在「动画」页自置导入/导出）。
  return (
    <AssetEditorShell
      controller={controller}
      tabs={tabs}
      uploadPanel={null}
      preview={
        <div className="space-y-3">
          <PixelEffectPlayer transport={transport} effect={effect} emptyHint="导入 PixelFX 动画 JSON 后在此预览帧序列。" />
          <GodotTestPanel controller={controller} importing={importing} />
        </div>
      }
    />
  )
}
