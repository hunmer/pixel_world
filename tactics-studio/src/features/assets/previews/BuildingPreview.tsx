// previews/BuildingPreview.tsx — 建筑专项预览：四方向帧（4:1 横排，帧 0..3 从左到右）
// + 锚点十字 + 占地网格（奇数旋转换宽高）。帧定位用 background 百分比公式（见 descriptor.mjs spritePosition）。
import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  buildingFrameStyle,
  effectiveRender,
  footprintAfterRotation,
} from "../descriptor.mjs"
import { EmptyPreview } from "./EmptyPreview"
import { FootprintGrid } from "./FootprintGrid"
import { PivotCross } from "./PivotCross"
import { PIXELATED, type AssetPreviewProps } from "./shared"

export function BuildingPreview({ form, blobUrl, hasImage }: AssetPreviewProps) {
  const [direction, setDirection] = useState(0)
  const [rotation, setRotation] = useState(0)
  const render = effectiveRender(form)
  const footprint = footprintAfterRotation(render.footprint, rotation)

  if (!hasImage) {
    return (
      <div className="space-y-3">
        <EmptyPreview hint="建筑需要 4:1 横排精灵图：宽 = 高 × 4，四个等大正方形帧从左到右为方向 0、1、2、3" />
        <FootprintGrid footprint={render.footprint} rotation={rotation} onRotationChange={setRotation} />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">预览方向</span>
        {[0, 1, 2, 3].map((candidate) => (
          <Button
            key={candidate}
            type="button"
            size="sm"
            variant={candidate === direction ? "default" : "outline"}
            onClick={() => setDirection(candidate)}
            aria-pressed={candidate === direction}
          >
            方向 {candidate}
          </Button>
        ))}
      </div>

      <div className="relative w-44">
        <div
          className="aspect-square w-full rounded-lg border bg-[repeating-conic-gradient(hsl(var(--muted))_0%_25%,transparent_0%_50%)] bg-[length:16px_16px]"
          style={{ ...buildingFrameStyle(direction), backgroundImage: `url(${blobUrl})`, ...PIXELATED }}
          role="img"
          aria-label={`建筑方向 ${direction} 预览`}
        />
        <PivotCross x={render.pivot.x} y={render.pivot.y} />
      </div>
      <p className="text-xs text-muted-foreground">
        帧序从左到右为方向 0、1、2、3；游戏内按相对方向取帧（相机象限 − 实例旋转）。
        锚点 {render.pivot.x.toFixed(2)}, {render.pivot.y.toFixed(2)}（{render.pivotSpace} 空间）。
      </p>

      <FootprintGrid footprint={render.footprint} rotation={rotation} onRotationChange={setRotation} />
      <p className="text-xs text-muted-foreground">
        当前占地 {footprint.w} × {footprint.h}
        {footprint.w !== render.footprint.w && "（旋转后宽高已交换）"}；底面等高、不重叠等校验由地图放置执行。
      </p>
    </div>
  )
}
