import { useState } from "react"
import { StageWorkbench } from "./StageWorkbench"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { STAGE_BACKDROPS, STAGE_TEXTURES, windFields, stageFromPreset, type StageConfig } from "../../../../shared/stages.mjs"
import { StageTexture } from "../StageBackdropPreview"
import type { AssetsController } from "../useAssets"
import { AssetEditorShell } from "./AssetEditorShell"
import { BasicFieldsForm } from "./BasicFieldsForm"
import { Field } from "./formControls"

export function StageAssetEditor({ controller }: { controller: AssetsController }) {
  const [pendingMask, setPendingMask] = useState(false)
  const { form, patchForm } = controller
  const stage = form?.stage
  if (!form || !stage) return null
  const update = (patch: Partial<StageConfig>) => patchForm({ stage: { ...stage, ...patch } })
  const preset = STAGE_BACKDROPS.find(item => item.id === stage.preset)!
  const slots = { background: "背景图", foreground_grass_mask: "前景草遮罩", canopy_mask: "树冠遮罩" }
  const textures = (
    <fieldset className="space-y-4" disabled={pendingMask || controller.uploading || controller.saving}>
      <p className="text-xs text-muted-foreground">上传会立即替换对应图片。移除、风场和站位修改在保存后生效。支持 PNG、JPEG、WebP，最大 32 MiB。</p>
      {STAGE_TEXTURES.map(slot => {
        const isMask = slot !== "background"
        if (isMask && preset.id === "flower_meadow" && !stage.textures?.[slot]) return null
        return <div key={slot} className="space-y-2">
          <Field label={slots[slot]}>
            <Input type="file" aria-label={slots[slot]} accept="image/png,image/webp,image/jpeg" onChange={event => {
              const file = event.target.files?.[0]
              if (file) void controller.uploadStageTexture(slot, file)
              event.target.value = ""
            }} />
          </Field>
          {stage.textures?.[slot] && <div className="flex items-center gap-3">
            <StageTexture projectId={controller.projectId} id={form.id} stage={stage} slot={slot}
              className="h-16 w-28 rounded border object-contain" alt={slots[slot]} />
            <Button type="button" variant="outline" size="sm" onClick={() => {
              const next = { ...stage.textures }
              delete next[slot]
              update({ textures: next })
            }}>移除{slots[slot]}</Button>
          </div>}
        </div>
      })}
      {preset.id === "flower_meadow" && <p className="text-xs text-muted-foreground">花海风场自动识别花草。切换至森林预设可上传树冠和前景草遮罩。</p>}
      {preset.id !== "flower_meadow" && <p className="text-xs text-muted-foreground">
        遮罩按背景比例铺满，白色区域摆动，黑色区域静止。自定义背景不沿用预设遮罩。
      </p>}
    </fieldset>
  )
  const wind = (
    <>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={!stage.static} onChange={event => update({ static: !event.target.checked })} />
        启用动态背景
      </label>
      {windFields(preset).map(({ key, label, max, step, initial }) => {
        const value = stage.wind?.[key] ?? initial
        return <label key={key} className="grid gap-1 text-sm">
          <span className="flex justify-between">{label}<output className="font-mono">{value}</output></span>
          <input type="range" min={0} max={max} step={step} value={value} disabled={stage.static}
            onChange={event => update({ wind: { ...stage.wind, [key]: Number(event.target.value) } })} />
        </label>
      })}
      <Button type="button" variant="outline" size="sm" onClick={() => update({ wind: {}, static: false })}>恢复预设风场</Button>
    </>
  )
  const camera = (
    <>
      <Field label="背景预设（切换时重置相机、站位和风场）">
        <select disabled={pendingMask || controller.uploading} className="h-9 rounded-md border bg-background px-3 text-sm" value={stage.preset}
          onChange={event => {
            const preset = STAGE_BACKDROPS.find(item => item.id === event.target.value)
            if (preset) patchForm({ stage: { ...stageFromPreset(preset), textures: stage.textures } })
          }}>
          {STAGE_BACKDROPS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        {([["yaw", "水平角（°）", -180, 180], ["elevation", "仰角（°）", 0, 80], ["focus", "焦点高度", -10, 10]] as const)
          .map(([key, label, min, max]) => (
            <Field label={label} key={key}>
              <Input type="number" min={min} max={max} step="0.01" value={stage[key]}
                onChange={event => update({ [key]: Number(event.target.value) })} />
            </Field>
          ))}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={stage.align} onChange={event => update({ align: event.target.checked })} />
        同阵营统一朝向
      </label>
    </>
  )
  const formation = (
    <div className="grid gap-4 sm:grid-cols-2">
      {(["allyCells", "enemyCells"] as const).map(key => {
        const cells = stage[key]
        const label = key === "allyCells" ? "我方" : "敌方"
        return <div key={key} className="space-y-2">
          <h4 className="text-sm font-medium">{label}站位（X / Y）</h4>
          {cells.map((pair, i) => (
            <div className="flex items-center gap-1" key={i}>
              {pair.map((value, axis) => (
                <Input key={axis} type="number" min={-32} max={32} value={value}
                  aria-label={`${label}站位 ${i + 1} ${axis ? "Y" : "X"}`}
                  onChange={event => {
                    const next = structuredClone(cells)
                    next[i][axis] = Number(event.target.value)
                    update({ [key]: next })
                  }} />
              ))}
              <Button type="button" variant="ghost" size="sm" disabled={cells.length === 1}
                onClick={() => update({ [key]: cells.filter((_, j) => j !== i) })}>移除</Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" disabled={cells.length >= 5}
            onClick={() => update({ [key]: [...cells, [0, 0]] })}>添加站位</Button>
        </div>
      })}
    </div>
  )
  return <AssetEditorShell controller={controller} uploadPanel={null}
    previewLayout="top" pendingMask={pendingMask}
    preview={<StageWorkbench controller={controller} stage={stage} id={form.id} update={update}
      pending={pendingMask} setPending={setPendingMask} />}
    tabs={[
      { value: "stage", label: "场景", content: camera },
      ...preset.useStageFloor ? [] : [
        { value: "textures", label: "图片", content: textures },
        { value: "wind", label: "风场", content: wind },
      ],
      { value: "formation", label: "站位", content: formation },
      { value: "basic", label: "基本", content: <BasicFieldsForm controller={controller} /> },
    ]} />
}
