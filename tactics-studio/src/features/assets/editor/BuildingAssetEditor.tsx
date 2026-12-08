// editor/BuildingAssetEditor.tsx — 建筑编辑器：自带左侧四方向帧预览
// （锚点 + 占地网格）+ 右侧 tabs（基本 / 渲染 / 占地）。
// 建筑契约：四方向帧 4:1 横排、整帧模式锁定 full、占地 1–8 格。
import type { ReactNode } from "react"
import { Field, NumberInput } from "./formControls"
import { ModeAndCropFields, PivotFields, ScaleField } from "./renderFields"
import { AssetEditorShell, type EditorTabSpec } from "./AssetEditorShell"
import { BasicFieldsForm } from "./BasicFieldsForm"
import { BuildingPreview } from "../previews/BuildingPreview"
import { usePreviewProps } from "../previews/usePreviewProps"
import type { AssetsController } from "../useAssets"

/** 「占地」页：占地宽高 + 底座宽 + 室内配置（只读）。 */
function FootprintTab({ controller }: { controller: AssetsController }) {
  const { form, patchRender } = controller
  if (!form) return null
  const render = (form.render ?? {}) as Record<string, unknown>
  const footprint = (render.footprint as { w?: number; h?: number } | undefined) ?? {}
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="占地宽（1–8 格）">
          <NumberInput value={footprint.w} min={1} max={8} step={1} onChange={(w) => patchRender({ footprint: { ...footprint, w: w ?? 1 } })} />
        </Field>
        <Field label="占地高（1–8 格）">
          <NumberInput value={footprint.h} min={1} max={8} step={1} onChange={(h) => patchRender({ footprint: { ...footprint, h: h ?? 1 } })} />
        </Field>
      </div>
      <Field label="底座宽 ground_width_px" hint="0 = 按单帧内容包围盒自动标定；实例旋转为奇数时占地交换宽高。">
        <NumberInput value={render.ground_width_px as number | undefined} min={0} step={1} onChange={(ground) => patchRender({ ground_width_px: ground ?? 0 })} />
      </Field>
      {render.interior !== undefined && (
        <Field label="室内配置（保留原值，P3 后续开放编辑）">
          <pre className="max-h-32 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-[11px] leading-relaxed">
            {JSON.stringify(render.interior, null, 2)}
          </pre>
        </Field>
      )}
    </div>
  )
}

export function BuildingAssetEditor({ controller }: { controller: AssetsController }) {
  const preview = usePreviewProps(controller)
  const tabs: { value: string; label: string; content: ReactNode }[] = [
    { value: "basic", label: "基本", content: <BasicFieldsForm controller={controller} /> },
    {
      value: "render",
      label: "渲染",
      content: (
        <div className="space-y-4">
          <Field label="方向模式">
            <span className="inline-flex items-center rounded-md border bg-muted/40 px-2.5 py-1.5 font-mono text-xs">
              four_directions
            </span>
          </Field>
          <PivotFields controller={controller} />
          <ScaleField controller={controller} />
          <ModeAndCropFields controller={controller} kind="building" />
        </div>
      ),
    },
    { value: "footprint", label: "占地", content: <FootprintTab controller={controller} /> },
  ]
  return (
    <AssetEditorShell
      controller={controller}
      tabs={tabs satisfies EditorTabSpec[]}
      preview={preview && <BuildingPreview {...preview} />}
    />
  )
}
