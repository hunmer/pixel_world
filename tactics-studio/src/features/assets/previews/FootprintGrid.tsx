// previews/FootprintGrid.tsx — 建筑占地网格预览：奇数旋转换宽高（对齐 BuildingLayout）。
import { Button } from "@/components/ui/button"
import { footprintAfterRotation } from "../descriptor.mjs"

export function FootprintGrid({
  footprint,
  rotation,
  onRotationChange,
}: {
  footprint: { w: number; h: number }
  rotation: number
  onRotationChange: (rotation: number) => void
}) {
  const rotated = footprintAfterRotation(footprint, rotation)
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">占地（实例旋转）</span>
        {[0, 1, 2, 3].map((candidate) => (
          <Button
            key={candidate}
            type="button"
            size="sm"
            variant={candidate === rotation ? "default" : "outline"}
            onClick={() => onRotationChange(candidate)}
            aria-pressed={candidate === rotation}
          >
            旋转 {candidate * 90}°
          </Button>
        ))}
      </div>
      <div
        className="grid w-fit rounded-md border border-border/70 bg-muted/40"
        style={{ gridTemplateColumns: `repeat(${rotated.w}, 20px)` }}
        role="img"
        aria-label={`占地网格 ${rotated.w} 乘 ${rotated.h}`}
      >
        {Array.from({ length: rotated.w * rotated.h }, (_, index) => (
          <span key={index} className="m-px block h-5 rounded-[2px] bg-primary/25" />
        ))}
      </div>
    </div>
  )
}
