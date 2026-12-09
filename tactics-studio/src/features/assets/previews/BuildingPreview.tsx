// previews/BuildingPreview.tsx — 建筑专项预览：大容器内居中显示当前方向帧
// （4:1 横排精灵图，帧 0..3 = 0°/90°/180°/270°），容器底部为方向按钮 +
// 自动旋转开关，下方为占地网格；实例旋转 rotation 由编辑器（占地 tab）提升传入。
// 帧定位用 background 百分比公式（见 descriptor.mjs spritePosition）。
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Pause, Play } from "lucide-react"
import { buildingFrameStyle, effectiveRender } from "../descriptor.mjs"
import { EmptyPreview } from "./EmptyPreview"
import { FootprintGrid } from "./FootprintGrid"
import { PivotCross } from "./PivotCross"
import { PIXELATED, type AssetPreviewProps } from "./shared"

const DIRECTIONS = [0, 1, 2, 3]
const AUTO_ROTATE_INTERVAL_MS = 800

export function BuildingPreview({
  form,
  blobUrl,
  hasImage,
  rotation,
}: AssetPreviewProps & { rotation: number }) {
  const [direction, setDirection] = useState(0)
  const [autoRotate, setAutoRotate] = useState(false)
  const render = effectiveRender(form)

  useEffect(() => {
    if (!autoRotate) return
    const timer = setInterval(
      () => setDirection((current) => (current + 1) % DIRECTIONS.length),
      AUTO_ROTATE_INTERVAL_MS,
    )
    return () => clearInterval(timer)
  }, [autoRotate])

  return (
    <div className="space-y-4">
      <div className="flex min-h-72 flex-col overflow-hidden rounded-xl border bg-[repeating-conic-gradient(hsl(var(--muted))_0%_25%,transparent_0%_50%)] bg-[length:16px_16px]">
        <div className="flex flex-1 items-center justify-center p-8">
          {hasImage ? (
            <div className="relative w-full max-w-xs">
              <div
                className="aspect-square w-full"
                style={{ ...buildingFrameStyle(direction), backgroundImage: `url(${blobUrl})`, ...PIXELATED }}
                role="img"
                aria-label={`建筑方向 ${direction} 预览`}
              />
              <PivotCross x={render.pivot.x} y={render.pivot.y} />
            </div>
          ) : (
            <EmptyPreview hint="建筑需要 4:1 横排精灵图：宽 = 高 × 4，四个等大正方形帧从左到右为方向 0、1、2、3" />
          )}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 border-t bg-background/60 p-3">
          {DIRECTIONS.map((candidate) => (
            <Button
              key={candidate}
              type="button"
              size="sm"
              variant={candidate === direction ? "default" : "outline"}
              onClick={() => setDirection(candidate)}
              aria-pressed={candidate === direction}
            >
              {candidate * 90}°
            </Button>
          ))}
          <Button
            type="button"
            size="sm"
            variant={autoRotate ? "default" : "outline"}
            onClick={() => setAutoRotate((value) => !value)}
            aria-pressed={autoRotate}
          >
            {autoRotate ? <Pause /> : <Play />}
            自动旋转
          </Button>
        </div>
      </div>
    </div>
  )
}
