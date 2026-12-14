import { areaNames, coversCell } from "../../../../shared/skill_area.mjs"

type Area = { areaShape?: string; areaRadius?: number; range?: number[]; targetType?: string }

// 关闭范围或改成非菱形后，原地范围 [0,0] 不再合法：恢复为默认正射程。
export function reconcileAreaRange(value: Area, areaShape: string, areaRadius: number): { range?: number[] } {
  const range = value.range
  if (!range || range[1] !== 0 || value.targetType === "self") return {}
  const inPlace = value.targetType === "aoe_enemy" && (areaShape || "diamond") === "diamond" && areaRadius > 0
  return inPlace ? {} : { range: [1, 3] }
}

export function SkillAreaField({ value, onChange }: { value: Area; onChange: (area: Area) => void }) {
  const { areaShape: shape = "diamond", areaRadius: radius = 0 } = value
  const extent = Math.min(12, Math.max(2, radius + 1))
  const side = extent * 2 + 1
  const cells = Array.from({ length: side * side }, (_, i) =>
    coversCell(shape, radius, i % side - extent, Math.floor(i / side) - extent))
  const directional = ["line", "cone", "rectangle"].includes(shape)
  return <div className="grid gap-3 text-xs">
    <label className="grid gap-1">群体范围
      <select className="h-8 rounded-md border bg-background px-2" value={radius ? shape : ""}
        onChange={event => {
          const areaShape = event.target.value || "diamond"
          const areaRadius = event.target.value ? radius || 1 : 0
          onChange({ areaShape, areaRadius, ...reconcileAreaRange(value, areaShape, areaRadius) })
        }}>
        <option value="">不选中心格</option>
        {Object.entries(areaNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </label>
    {radius > 0 && <>
      <label className="grid gap-1">
        {directional ? "向前延伸" : "半径"} · {radius} 格
        <input type="range" min={1} max={Math.max(12, radius)} value={radius}
          onChange={event => {
            const areaRadius = event.target.valueAsNumber
            onChange({ areaShape: shape, areaRadius, ...reconcileAreaRange(value, shape, areaRadius) })
          }} />
      </label>
      <figure className="grid justify-items-center gap-2 rounded-md border bg-muted/30 p-2">
        <div className="grid aspect-square w-full max-w-48 gap-px" aria-hidden="true"
          style={{ gridTemplateColumns: `repeat(${side}, 1fr)` }}>
          {cells.map((hit, i) => <span key={i} className={`rounded-[2px] ${hit ? "bg-orange-400" : "bg-muted-foreground/15"} ${i === (cells.length - 1) / 2 ? "ring-2 ring-inset ring-sky-500" : ""}`} />)}
        </div>
        <figcaption className="text-center">蓝框为选定格 · 橙色覆盖 {cells.filter(Boolean).length} 格{radius > extent && "（仅显示局部）"}</figcaption>
      </figure>
      {directional && <p className="text-muted-foreground">示例朝上。实战沿施法者指向选定格的主轴延伸，斜向等距时优先横向。</p>}
    </>}
  </div>
}
