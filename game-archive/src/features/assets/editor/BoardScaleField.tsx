export function BoardScaleField({ value = 1, onChange }: {
  value?: number
  onChange: (scale: number) => void
}) {
  return (
    <label className="flex w-full flex-wrap items-center gap-2 text-xs">
      战棋地图特效倍率
      <input type="range" min={25} max={200} step={5} value={Math.round(value * 100)}
        className="min-w-20 flex-1 accent-primary" aria-label="战棋地图特效倍率"
        aria-valuetext={Math.round(value * 100) + "%"}
        onChange={event => onChange(event.target.valueAsNumber / 100)} />
      <span className="w-10 text-right tabular-nums">{Math.round(value * 100)}%</span>
    </label>
  )
}
