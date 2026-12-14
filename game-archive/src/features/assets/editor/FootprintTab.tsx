// editor/FootprintTab.tsx — 「占地」页：实例旋转 select + 占地网格 + 占地宽高；
// building=true 时额外提供底座宽与室内配置（只读）。
import { BuildingFootprint } from "./BuildingFootprint"
import { MARGIN } from "../../../../shared/footprint.mjs"
import { Field, NumberInput } from "./formControls"
import { FootprintGrid } from "../previews/FootprintGrid"
import { footprintAfterRotation } from "../descriptor.mjs"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { AssetsController } from "../useAssets"

const ROTATIONS = [0, 1, 2, 3]

export function FootprintTab({
  controller,
  rotation,
  onRotationChange,
  building = false,
  imageUrl = "",
}: {
  controller: AssetsController
  rotation: number
  onRotationChange: (rotation: number) => void
  building?: boolean
  imageUrl?: string
}) {
  const { form, patchRender } = controller
  if (!form) return null
  const render = (form.render ?? {}) as Record<string, unknown>
  const footprint = form.render?.footprint ?? { w: 1, h: 1 }
  const base = { w: footprint.w, h: footprint.h }
  function resize(w: number, h: number) {
    if (![w, h].every(n => Number.isInteger(n) && n >= 1 && n <= 8)) return
    const cells = footprint.cells?.filter(([x, y]) => x < w + MARGIN && y < h + MARGIN)
    patchRender({ footprint: { w, h, ...(cells?.length ? { cells } : {}) } })
  }
  const rotated = footprintAfterRotation(base, rotation)
  return (
    <div className="space-y-4">
      <Field label="实例旋转（奇数旋转换宽高，对齐 BuildingLayout）">
        <Select
          value={String(rotation)}
          onValueChange={(value) => onRotationChange(Number(value))}
        >
          <SelectTrigger className="w-40" aria-label="实例旋转">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROTATIONS.map((candidate) => (
              <SelectItem key={candidate} value={String(candidate)}>
                旋转 {candidate * 90}°
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {building ? (
        <BuildingFootprint form={form} url={imageUrl} rotation={rotation}
          onChange={cells => patchRender({ footprint: { ...base, cells } })} />
      ) : <FootprintGrid footprint={base} rotation={rotation} />}
      <p className="text-xs text-muted-foreground">
        基础矩形 {rotated.w} × {rotated.h}
        {rotated.w !== base.w && "（旋转后宽高已交换）"}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="占地宽（1–8 格）">
          <NumberInput value={footprint.w} min={1} max={8} step={1} onChange={(w) => resize(w ?? 1, base.h)} />
        </Field>
        <Field label="占地高（1–8 格）">
          <NumberInput value={footprint.h} min={1} max={8} step={1} onChange={(h) => resize(base.w, h ?? 1)} />
        </Field>
      </div>
      {building && (
        <>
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
        </>
      )}
    </div>
  )
}
