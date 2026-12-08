// editor/renderFields.tsx — 渲染参数共享字段块：锚点 / 锚点空间 / 缩放 / 渲染模式与裁切。
// 各 kind 编辑器的「渲染」页按需组合；building 的模式锁定由 kind 参数控制。
import { Field, NumberInput, ToggleGroup } from "./formControls"
import type { AssetKind } from "../descriptor.mjs"
import type { AssetsController } from "../useAssets"

/** 锚点 X/Y + 锚点空间（所有 kind 共有）。 */
export function PivotFields({ controller }: { controller: AssetsController }) {
  const { form, patchRender } = controller
  if (!form) return null
  const render = (form.render ?? {}) as Record<string, unknown>
  const pivot = (render.pivot as { x?: number; y?: number } | undefined) ?? {}
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="锚点 X（0–1）">
          <NumberInput value={pivot.x} step={0.05} min={0} max={1} onChange={(x) => patchRender({ pivot: { ...pivot, x: x ?? 0.5 } })} />
        </Field>
        <Field label="锚点 Y（0–1）">
          <NumberInput value={pivot.y} step={0.05} min={0} max={1} onChange={(y) => patchRender({ pivot: { ...pivot, y: y ?? 1 } })} />
        </Field>
      </div>
      <Field label="锚点空间">
        <ToggleGroup
          options={[
            { value: "content", label: "content（内容包围盒）" },
            { value: "frame", label: "frame（完整画布）" },
          ]}
          value={(render.pivot_space as "content" | "frame" | undefined) ?? "content"}
          onChange={(pivotSpace) => patchRender({ pivot_space: pivotSpace })}
        />
      </Field>
    </>
  )
}

/** 额外缩放（terrain 无此项：地皮按格尺寸铺设）。 */
export function ScaleField({ controller }: { controller: AssetsController }) {
  const { form, patchRender } = controller
  if (!form) return null
  const render = (form.render ?? {}) as Record<string, unknown>
  return (
    <Field label="额外缩放 scale（0–16）">
      <NumberInput value={render.scale as number | undefined} min={0.01} max={16} step={0.1} onChange={(scale) => patchRender({ scale })} />
    </Field>
  )
}

/** 渲染模式（full/crop）+ crop 四值；building 契约锁定整帧模式。 */
export function ModeAndCropFields({ controller, kind }: { controller: AssetsController; kind: AssetKind }) {
  const { form, patchRender } = controller
  if (!form) return null
  const render = (form.render ?? {}) as Record<string, unknown>
  return (
    <>
      <Field label="渲染模式" hint={kind === "building" ? "建筑契约要求整帧模式（full），不支持裁切。" : undefined}>
        <ToggleGroup
          options={[
            { value: "full", label: "full（整帧）" },
            { value: "crop", label: "crop（裁切）" },
          ]}
          value={(render.mode as "full" | "crop" | undefined) ?? "full"}
          disabled={kind === "building"}
          onChange={(mode) => patchRender(mode === "crop" ? { mode, crop: render.crop ?? { x: 0, y: 0, w: 0, h: 0 } } : { mode, crop: null })}
        />
      </Field>

      {kind !== "building" && (render.mode ?? "full") === "crop" && (
        <div className="grid gap-4 sm:grid-cols-4">
          {(["x", "y", "w", "h"] as const).map((key) => {
            const crop = (render.crop as Record<string, number> | undefined) ?? {}
            return (
              <Field key={key} label={`crop.${key}`}>
                <NumberInput value={crop[key]} min={0} step={1} onChange={(value) => patchRender({ crop: { ...crop, [key]: value ?? 0 } })} />
              </Field>
            )
          })}
        </div>
      )}
    </>
  )
}
