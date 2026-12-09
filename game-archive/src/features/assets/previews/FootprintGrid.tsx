// previews/FootprintGrid.tsx — 建筑占地网格预览：按实例旋转显示换算结果
// （奇数旋转换宽高，对齐 BuildingLayout）；旋转控制由占地 tab 的 select 提供。
import { footprintAfterRotation } from "../descriptor.mjs"

export function FootprintGrid({
  footprint,
  rotation,
}: {
  footprint: { w: number; h: number }
  rotation: number
}) {
  const rotated = footprintAfterRotation(footprint, rotation)
  return (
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
  )
}
