// previews/SimplePreview.tsx — 地皮 / 植物通用预览：整图 + 锚点十字 + 裁切框。
import { effectiveRender } from "../descriptor.mjs"
import { EmptyPreview } from "./EmptyPreview"
import { PivotCross } from "./PivotCross"
import { PIXELATED, type AssetPreviewProps } from "./shared"

export function SimplePreview({ form, blobUrl, hasImage }: AssetPreviewProps) {
  const render = effectiveRender(form)
  if (!hasImage) {
    return <EmptyPreview hint="上传 PNG / JPEG / WebP / GIF 后在此预览" />
  }
  return (
    <div className="space-y-2">
      <div className="relative w-fit">
        <img src={blobUrl} alt={`${form.name} 预览`} className="max-w-full max-h-72 rounded-lg border" style={PIXELATED} />
        {render.mode === "crop" && render.crop && form.width && form.height ? (
          <div
            className="pointer-events-none absolute border-2 border-red-500/90"
            style={{
              left: `${(render.crop.x / form.width) * 100}%`,
              top: `${(render.crop.y / form.height) * 100}%`,
              width: `${(render.crop.w / form.width) * 100}%`,
              height: `${(render.crop.h / form.height) * 100}%`,
            }}
            aria-label="裁切框"
          />
        ) : null}
        <PivotCross x={render.pivot.x} y={render.pivot.y} />
      </div>
      <p className="text-xs text-muted-foreground">
        锚点 {render.pivot.x.toFixed(2)}, {render.pivot.y.toFixed(2)}（{render.pivotSpace} 空间）
        {render.mode === "crop" && render.crop
          ? `；裁切区域 ${render.crop.x}, ${render.crop.y} ${render.crop.w} × ${render.crop.h}`
          : ""}
        {render.scale !== 1 ? `；缩放 ×${render.scale}` : ""}
      </p>
    </div>
  )
}
