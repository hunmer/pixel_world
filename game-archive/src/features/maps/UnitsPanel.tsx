import { conditionLabels, elementLabels } from "../../../shared/battle_skill.mjs"
import { difficulties, type Difficulty } from "./unitDifficulty"
import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"
import { sideLabel, unitLabel } from "./documentView"
import type { UnitSide, UnitView } from "./types"
import {
  DIALOGUE_CONDITION_LABELS,
  type AssetDialogueCondition,
  type AssetDialogueMessage,
} from "../assets/descriptor.mjs"
import type { AssetLibraryEntry } from "./AssetBrushPanel"
import { UnitPortrait, type UnitPortraits } from "./unitPortraits"

/** setUnitMeta 的增量载荷（字段级合并，同 Godot unit_meta）。 */
export interface UnitMetaInput {
  name?: string
  level?: number
  characterId?: string
  resistances?: UnitView["resistances"]
  immunities?: UnitView["immunities"]
  isBoss?: boolean
  /** 固定对话组 id（写入 dialogue_id）；null 删除回落自动匹配；省略不修改。 */
  dialogueId?: string | null
}

interface UnitsPanelProps {
  isScene?: boolean
  difficulty: Difficulty
  onDifficultyChange: (key: Difficulty) => void
  limit?: number
  onLimitChange: (limit: number) => void
  units: UnitView[]
  portraits: UnitPortraits
  /** 素材库（角色对话组预览与固定 dialogue_id 的数据源）。 */
  assets: AssetLibraryEntry[]
  selection: { side: UnitSide; index: number } | null
  onSelectUnit: (unit: UnitView) => void
  onAddCharacter: () => void
  onEditUnitMeta: (side: UnitSide, index: number, meta: UnitMetaInput) => void
  onRemoveUnit: (side: UnitSide, index: number) => void
}

const SCENE_SIDES: UnitSide[] = ["playerUnits", "npcUnits"]
const SIDES: UnitSide[] = ["playerUnits", "enemyUnits"]

export function UnitsPanel({
  isScene, difficulty, onDifficultyChange, limit, onLimitChange,
  units,
  portraits,
  assets,
  selection,
  onSelectUnit,
  onAddCharacter,
  onEditUnitMeta,
  onRemoveUnit,
}: UnitsPanelProps) {
  const minimum = Math.max(1, units.filter((unit) => unit.side === "playerUnits").length)
  const selectedUnit = selection
    ? units.find((unit) => unit.side === selection.side && unit.index === selection.index) ?? null
    : null

  return (
    <section aria-labelledby="units-heading" className="rounded-lg border bg-card p-4">
      <h3 id="units-heading" className="text-sm font-semibold">单位</h3>
      {isScene ? <p className="mt-2 text-xs text-muted-foreground">自由漫步 · 队长与中立 NPC</p> : <>
        <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
          <label className="grid gap-1">难度
            <select className="rounded border bg-background p-2" value={difficulty}
              onChange={(event) => onDifficultyChange(event.target.value as Difficulty)}>
              {Object.entries(difficulties).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select>
          </label>
          <label className="grid gap-1">我方出场上限
            <input key={difficulty + ":" + limit} type="number" min={minimum} step={1}
              className="min-w-0 rounded border bg-background p-2" defaultValue={limit} placeholder="全员"
              onBlur={(event) => {
                const value = event.currentTarget.valueAsNumber
                if (Number.isSafeInteger(value) && value >= minimum) onLimitChange(value)
                else event.currentTarget.value = limit?.toString() ?? ""
              }}
              onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur() }} />
          </label>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">我方只放剧情必出角色，计入上限。其余队员由游戏自动布阵。</p>
      </>}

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
          {!isScene && <details className="rounded border bg-background p-2">
            <summary className="cursor-pointer font-medium">技能抗性与状态免疫</summary>
            <p className="my-2 text-muted-foreground">抗性按百分比减免技能直接伤害，不影响持续状态。</p>
            <div className="grid grid-cols-2 gap-2">
              {Object.entries(elementLabels).map(([key, name]) => {
                const value = selectedUnit.resistances?.[key] ?? 0
                return <label key={key} className="flex items-center gap-1">{name}
                  <input key={selection?.side + ":" + selectedUnit.index + ":" + value} type="number" min={0} max={100}
                    defaultValue={value} className="min-w-0 flex-1 rounded border bg-background p-1"
                    onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur() }}
                    onBlur={e => {
                      const n = e.currentTarget.valueAsNumber
                      if (!e.currentTarget.validity.valid || !Number.isInteger(n)) {
                        e.currentTarget.value = String(value)
                        return
                      }
                      if (n === value) return
                      const resistances = { ...selectedUnit.resistances }
                      if (n) resistances[key] = n
                      else delete resistances[key]
                      onEditUnitMeta(selectedUnit.side, selectedUnit.index, { resistances })
                    }} />%
                </label>
              })}
            </div>
            <p className="my-2">免疫状态</p>
            <div className="flex flex-wrap gap-2">
              {Object.entries(conditionLabels).filter(([kind]) => kind !== "regen").map(([kind, name]) => {
                const ids = selectedUnit.immunities ?? []
                return <label key={kind} className="flex items-center gap-1">
                  <input type="checkbox" checked={ids.includes(kind)}
                    onChange={e => onEditUnitMeta(selectedUnit.side, selectedUnit.index, {
                      immunities: e.target.checked ? [...ids, kind] : ids.filter(id => id !== kind),
                    })} />{name}
                </label>
              })}
            </div>
          </details>}
          <UnitMetaEditor
            key={`${selectedUnit.side}-${selectedUnit.index}`}
            unit={selectedUnit}
            assets={assets}
            onEdit={(meta) => onEditUnitMeta(selectedUnit.side, selectedUnit.index, meta)}
            onRemove={() => onRemoveUnit(selectedUnit.side, selectedUnit.index)}
          />
        </div>
      )}

      {(isScene ? SCENE_SIDES : SIDES).map((side) => (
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
  assets,
  onEdit,
  onRemove,
}: {
  unit: UnitView
  assets: AssetLibraryEntry[]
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
        {unit.side === "enemyUnits" && <label className="flex items-center gap-1.5 text-xs">
          <input
            type="checkbox"
            checked={unit.isBoss}
            onChange={(event) => onEdit({ isBoss: event.target.checked })}
            aria-label="设为敌方首领"
            className="size-3.5"
          />
          敌方首领（is_boss）
        </label>}
        <button
          type="button"
          onClick={onRemove}
          className="rounded-md border border-destructive/40 px-2 py-1 text-xs text-destructive transition-colors hover:bg-destructive/10 focus-visible:outline-2 focus-visible:outline-ring"
        >
          删除单位
        </button>
      </div>
      <UnitDialoguePicker unit={unit} assets={assets} onEdit={onEdit} />
    </div>
  )
}

/** 单位对话组选择：角色素材的各组条件与消息预览 + 固定（dialogue_id）/自动匹配。 */
function UnitDialoguePicker({
  unit,
  assets,
  onEdit,
}: {
  unit: UnitView
  assets: AssetLibraryEntry[]
  onEdit: (meta: UnitMetaInput) => void
}) {
  const asset = unit.assetId ? assets.find((entry) => entry.id === unit.assetId) ?? null : null
  if (!asset) {
    return (
      <p className="text-xs text-muted-foreground">
        对话组：未绑定角色素材（先在「素材」页签为该单位选角色，才能固定对话组）。
      </p>
    )
  }
  const groups = asset.dialogues ?? []
  const fixed = unit.dialogueId
  if (groups.length === 0 && fixed === undefined) {
    return (
      <p className="text-xs text-muted-foreground">
        对话组：角色「{asset.name}」暂无对话组（可在素材的【对话】页签维护）。
      </p>
    )
  }
  const stale = fixed !== undefined && !groups.some((group) => group.id === fixed)
  const value = fixed ?? ""
  return (
    <div className="grid gap-1.5 border-t pt-2">
      <label className="grid gap-1">
        <span className="text-muted-foreground">对话组</span>
        <select
          value={value}
          onChange={(event) => {
            const next = event.target.value
            onEdit({ dialogueId: next === "" ? null : next })
          }}
          aria-label={`角色 ${asset.name} 的对话组`}
          className="h-8 rounded-md border border-input bg-background px-2 text-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <option value="">自动匹配</option>
          {groups.map((group) => (
            <option key={group.id} value={group.id}>
              {group.name || group.id}
            </option>
          ))}
          {stale && <option value={fixed}>已失效：{fixed}</option>}
        </select>
      </label>
      {stale && (
        <p role="status" className="rounded border border-destructive/40 bg-destructive/5 px-2 py-1 text-xs text-destructive">
          已固定的对话组「{fixed}」不存在（角色素材可能已更新或删除该组），漫游时回落自动匹配；选「自动匹配」可清除失效引用。
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        固定组忽略条件直接命中；「自动匹配」按条件在候选组中随机。
      </p>
      {groups.length > 0 && (
        <ul className="grid gap-1.5">
          {groups.map((group) => (
            <li
              key={group.id}
              className={cn(
                "rounded-md border px-2 py-1.5 text-xs",
                group.id === fixed ? "border-primary/50 bg-primary/5" : "border-border",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{group.name || group.id}</span>
                {group.id === fixed && (
                  <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">固定</span>
                )}
              </div>
              <p className="mt-0.5 text-muted-foreground">{dialogueConditionLabel(group.conditions)}</p>
              {group.messages.length > 0 ? (
                <ul className="mt-1 space-y-0.5">
                  {group.messages.map((message, index) => (
                    <li key={index} className="leading-snug">
                      <span className="text-muted-foreground">{dialogueSenderLabel(message.senderId, assets)}：</span>
                      {message.text}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-muted-foreground">（无消息）</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function dialogueConditionLabel(conditions: AssetDialogueCondition[]): string {
  if (conditions.length === 0) return "无条件（任意场合命中）"
  return conditions
    .map((condition) => {
      const label = DIALOGUE_CONDITION_LABELS[condition.type] ?? condition.type
      return `${label}=${condition.value}`
    })
    .join(" · ")
}

function dialogueSenderLabel(senderId: AssetDialogueMessage["senderId"], assets: AssetLibraryEntry[]): string {
  if (senderId === "") return "本人"
  const sender = assets.find((entry) => entry.id === senderId)
  return sender ? sender.name : senderId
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
