import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"
import { sideLabel, unitLabel } from "./documentView"
import type { UnitSide, UnitView } from "./types"
import { UnitPortrait, type UnitPortraits } from "./unitPortraits"

/** setUnitMeta 的增量载荷（字段级合并，同 Godot unit_meta）。 */
export interface UnitMetaInput {
  name?: string
  level?: number
  characterId?: string
  isBoss?: boolean
}

interface UnitsPanelProps {
  units: UnitView[]
  portraits: UnitPortraits
  selection: { side: UnitSide; index: number } | null
  onSelectUnit: (unit: UnitView) => void
  onAddCharacter: () => void
  onEditUnitMeta: (side: UnitSide, index: number, meta: UnitMetaInput) => void
  onRemoveUnit: (side: UnitSide, index: number) => void
}

const SIDES: UnitSide[] = ["playerUnits", "enemyUnits"]

export function UnitsPanel({
  units,
  portraits,
  selection,
  onSelectUnit,
  onAddCharacter,
  onEditUnitMeta,
  onRemoveUnit,
}: UnitsPanelProps) {
  const selectedUnit = selection
    ? units.find((unit) => unit.side === selection.side && unit.index === selection.index) ?? null
    : null

  return (
    <section aria-labelledby="units-heading" className="rounded-lg border bg-card p-4">
      <h3 id="units-heading" className="text-sm font-semibold">单位</h3>

      <button
        type="button"
        onClick={onAddCharacter}
        className="mt-3 w-full rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring"
      >
        添加角色
      </button>

      {selectedUnit && (
        <div className="mt-3 grid gap-2 rounded-md border bg-accent/40 px-3 py-2.5 text-xs text-accent-foreground">
          <p role="status">
            已选中 {sideLabel(selectedUnit.side)}「{unitLabel(selectedUnit)}」：点击网格空格移动，
            点击其他单位切换选择。
          </p>
          <UnitMetaEditor
            key={`${selectedUnit.side}-${selectedUnit.index}`}
            unit={selectedUnit}
            onEdit={(meta) => onEditUnitMeta(selectedUnit.side, selectedUnit.index, meta)}
            onRemove={() => onRemoveUnit(selectedUnit.side, selectedUnit.index)}
          />
        </div>
      )}

      {SIDES.map((side) => (
        <FactionList
          key={side}
          side={side}
          units={units.filter((unit) => unit.side === side)}
          portraits={portraits}
          selection={selection}
          onSelectUnit={onSelectUnit}
        />
      ))}
    </section>
  )
}

function UnitMetaEditor({
  unit,
  onEdit,
  onRemove,
}: {
  unit: UnitView
  onEdit: (meta: UnitMetaInput) => void
  onRemove: () => void
}) {
  const [name, setName] = useState(unit.name ?? "")
  useEffect(() => {
    setName(unit.name ?? "")
  }, [unit.name])

  return (
    <div className="grid gap-2 border-t pt-2">
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <label className="grid gap-1">
          <span className="text-muted-foreground">名字</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => {
              const trimmed = name.trim()
              if (trimmed !== (unit.name ?? "")) onEdit({ name: trimmed })
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur()
            }}
            maxLength={40}
            aria-label="单位名字"
            className="h-8 rounded-md border border-input bg-background px-2 text-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
        </label>
        <label className="grid gap-1">
          <span className="text-muted-foreground">等级</span>
          <select
            value={unit.level ?? 1}
            onChange={(event) => onEdit({ level: Number.parseInt(event.target.value, 10) })}
            aria-label="单位等级"
            className="h-8 rounded-md border border-input bg-background px-1.5 text-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {Array.from({ length: 9 }, (_, index) => index + 1).map((level) => (
              <option key={level} value={level}>
                Lv{level}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex items-center justify-between gap-2">
        <label className="flex items-center gap-1.5 text-xs">
          <input
            type="checkbox"
            checked={unit.isBoss}
            onChange={(event) => onEdit({ isBoss: event.target.checked })}
            aria-label="设为敌方首领"
            className="size-3.5"
          />
          敌方首领（is_boss）
        </label>
        <button
          type="button"
          onClick={onRemove}
          className="rounded-md border border-destructive/40 px-2 py-1 text-xs text-destructive transition-colors hover:bg-destructive/10 focus-visible:outline-2 focus-visible:outline-ring"
        >
          删除单位
        </button>
      </div>
    </div>
  )
}

function FactionList({
  side,
  units,
  portraits,
  selection,
  onSelectUnit,
}: {
  side: UnitSide
  units: UnitView[]
  portraits: UnitPortraits
  selection: { side: UnitSide; index: number } | null
  onSelectUnit: (unit: UnitView) => void
}) {
  return (
    <div className="mt-3">
      <h4 className="text-xs font-medium text-muted-foreground">
        {sideLabel(side)}单位 · {units.length}
      </h4>
      {units.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">暂无单位</p>
      ) : (
        <ul className="mt-1.5 space-y-1">
          {units.map((unit) => {
            const selected = selection?.side === side && selection.index === unit.index
            return (
              <li key={`${side}-${unit.index}`}>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onSelectUnit(unit)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-md border border-transparent px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                    selected && "border-border bg-accent font-medium",
                  )}
                >
                  <UnitPortrait unit={unit} portraits={portraits} className="size-8" />
                  <span className="min-w-0 flex-1 truncate">
                    {unitLabel(unit)}
                    {unit.level !== undefined ? ` Lv${unit.level}` : ""}
                  </span>
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">
                    ({unit.x},{unit.y})
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
