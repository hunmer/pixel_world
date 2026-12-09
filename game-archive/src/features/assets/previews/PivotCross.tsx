// previews/PivotCross.tsx — 锚点十字标记：按 0–1 比例定位在预览容器上。
export function PivotCross({ x, y }: { x: number; y: number }) {
  return (
    <div
      className="pointer-events-none absolute size-0"
      style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
      aria-hidden
    >
      <span className="absolute left-1/2 top-1/2 block size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-red-500 bg-red-500/30" />
      <span className="absolute left-1/2 top-1/2 h-px w-5 -translate-x-1/2 -translate-y-1/2 bg-red-500/80" />
      <span className="absolute left-1/2 top-1/2 h-5 w-px -translate-x-1/2 -translate-y-1/2 bg-red-500/80" />
    </div>
  )
}
