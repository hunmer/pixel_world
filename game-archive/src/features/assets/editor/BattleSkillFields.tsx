import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useRef } from "react"
import professions from "../../../../../game/data/professions.json"
import type { AssetDescriptor } from "../descriptor.mjs"
import type { AssetsController } from "../useAssets"

import { elementLabels as elements, conditionLabels, isInPlaceArea, periodicKinds, skillStats as labels, skillTargets, skillTypes as kinds } from "../../../../shared/battle_skill.mjs"

const classes = professions.professions
const targets: Record<string, string> = { self: "自身", ally: "单个友军", enemy: "单个敌军", aoe_enemy: "群体敌军", aoe_ally: "群体友军" }

export type SkillRangeMemory = {
  positive?: number[]
  inPlace?: { areaRadius: number }
}

// 目标切换事件内按当前 skillId 记住该技能的正射程与原地菱形范围，换技能互不泄露。
// 仅当目标为 aoe_enemy 且保存过合法的原地菱形半径时恢复 [0,0]；正射程经 self 往返仍沿用。
export function switchTargetForSkill(
  memories: Map<string, SkillRangeMemory>,
  form: AssetDescriptor,
  targetType: string,
): Partial<AssetDescriptor> {
  const key = form.skillId ?? ""
  const memory = memories.get(key) ?? {}
  const [near, far] = form.range ?? [1, 1]
  const inPlace = form.targetType === "aoe_enemy" && far === 0 && isInPlaceArea(form) && (form.areaRadius ?? 0) > 0
  if (inPlace) {
    memory.inPlace = { areaRadius: form.areaRadius as number }
  } else if (form.targetType !== "self" && far > 0) {
    memory.positive = [near, far]
    // 当前 aoe_enemy 已是正射程，不再把旧的原地状态当作下次返回时的优先项。
    if (form.targetType === "aoe_enemy") delete memory.inPlace
  }
  memories.set(key, memory)

  if (targetType === "self") {
    return { targetType, range: [0, 0], areaRadius: undefined, areaShape: undefined }
  }
  if (targetType === "aoe_enemy" && memory.inPlace) {
    return {
      targetType,
      range: [0, 0],
      areaRadius: memory.inPlace.areaRadius,
      areaShape: "diamond",
    }
  }
  return {
    targetType,
    range: form.targetType !== "self" && far > 0 ? [near, far] : (memory.positive ? [...memory.positive] : [1, 3]),
    areaRadius: targetType.startsWith("aoe_") ? 1 : undefined,
    areaShape: undefined,
  }
}

function NumberField({ label, value, onChange, min }: {
  label: string; value: number; onChange: (value: number) => void; min?: number
}) {
  return <label className="grid gap-1.5 text-xs">{label}
    <Input type="number" step="1" min={min} value={Number.isNaN(value) ? "" : value}
      onChange={event => onChange(event.target.valueAsNumber)} />
  </label>
}

function HitEffects({ controller }: { controller: AssetsController }) {
  const effects = controller.form?.onHit ?? {}
  const { drainPercent, knockback, status } = effects
  function change(patch: AssetDescriptor["onHit"]) {
    const next = { ...effects, ...patch }
    controller.patchForm({ onHit: Object.values(next).some(v => v !== undefined) ? next : undefined })
  }
  return <fieldset className="grid gap-3 rounded-md border p-3 text-sm">
    <legend className="px-1 font-semibold">命中附加效果</legend>
    <label className="flex items-center gap-2"><input type="checkbox" checked={drainPercent !== undefined}
      onChange={e => change({ drainPercent: e.target.checked ? 25 : undefined })} />吸血</label>
    {drainPercent !== undefined && <NumberField label="实际伤害的百分比（1～100）" min={1} value={drainPercent}
      onChange={drainPercent => change({ drainPercent })} />}
    <label className="flex items-center gap-2"><input type="checkbox" checked={knockback !== undefined}
      onChange={e => change({ knockback: e.target.checked ? 1 : undefined })} />击退</label>
    {knockback !== undefined && <NumberField label="最多击退格数" min={1} value={knockback} onChange={knockback => change({ knockback })} />}
    <label className="flex items-center gap-2"><input type="checkbox" checked={!!status}
      onChange={e => change({ status: e.target.checked ? { stat: "def", value: -2, turns: 2 } : undefined })} />附加减益</label>
    {status && <div className="grid grid-cols-2 gap-2">
      <label className="col-span-2 grid gap-1 text-xs">降低属性
        <select value={status.stat} className="h-9 rounded-md border bg-background px-2"
          onChange={e => change({ status: { ...status, stat: e.target.value } })}>
          {Object.entries(labels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      <NumberField label="降低数值" min={1} value={-status.value} onChange={n => change({ status: { ...status, value: -n } })} />
      <NumberField label="持续回合" min={1} value={status.turns} onChange={turns => change({ status: { ...status, turns } })} />
    </div>}
    <p className="text-xs text-muted-foreground">每个命中目标结算一次。吸血向下取整，击退和减益只对存活目标生效。</p>
  </fieldset>
}

export function BattleSkillFields({ controller }: { controller: AssetsController }) {
  const { form, patchForm } = controller
  const rangeMemories = useRef(new Map<string, SkillRangeMemory>())
  if (!form?.skillId) return null
  const status = form.type === "buff" || form.type === "debuff"
  const damage = form.type === "damage" || form.type === "aoe"
  const { condition } = form
  const friendly = form.type === "heal" || form.type === "buff"
  const [near, far] = form.range ?? [1, 1]
  const inPlace = isInPlaceArea(form)
  const tags = form.tags ?? []
  const selected = form.professionIds ?? classes.filter(p => tags.includes(p.name)).map(p => p.id)
  function toggle(id: string) {
    const ids = selected.includes(id) ? selected.filter(v => v !== id) : [...selected, id]
    const other = tags.filter(tag => !["职业技能", "未分配职业"].includes(tag) && !classes.some(p => p.name === tag))
    const names = classes.filter(p => ids.includes(p.id)).map(p => p.name)
    patchForm({ professionIds: ids, tags: [...(ids.length ? ["职业技能", ...names] : ["未分配职业"]), ...other] })
  }
  return <>
    <p className="text-xs text-muted-foreground">{kinds[form.type ?? ""]} · {form.skillId} · 保存后重新进入战斗生效。战役指定的技能快照优先。</p>
    <label className="grid gap-1.5 text-xs">技能描述
      <Textarea value={form.desc ?? ""} rows={2} onChange={e => patchForm({ desc: e.target.value })} />
    </label>
    <div className="grid grid-cols-2 gap-3">
      <label className="grid gap-1.5 text-xs">元素
        <select className="h-9 rounded-md border bg-background px-2" value={form.element}
          onChange={e => patchForm({ element: e.target.value, anim: undefined })}>
          {Object.entries(elements).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      <label className="grid gap-1.5 text-xs">目标
        <select className="h-9 rounded-md border bg-background px-2" value={form.targetType}
          onChange={e => {
            const targetType = e.target.value
            patchForm(switchTargetForSkill(rangeMemories.current, form, targetType))
          }}>
          {skillTargets[form.type ?? ""]?.map(key => <option key={key} value={key}>{targets[key]}</option>)}
        </select>
      </label>
      {status && <label className="col-span-2 grid gap-1.5 text-xs">影响属性
        <select className="h-9 rounded-md border bg-background px-2" value={form.stat} onChange={e => patchForm({ stat: e.target.value })}>
          {Object.entries(labels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>}
      <NumberField label="MP 消耗" min={0} value={form.mpCost ?? 0} onChange={mpCost => patchForm({ mpCost })} />
      <NumberField label="冷却回合" min={0} value={form.cooldown ?? 0} onChange={cooldown => patchForm({ cooldown })} />
      {!status && <NumberField label={damage ? "威力" : "基础治疗量"} min={0} value={form.power ?? 0} onChange={power => patchForm({ power })} />}
      {damage && <NumberField label="基础命中" min={0} value={form.hitBonus ?? 100} onChange={hitBonus => patchForm({ hitBonus })} />}
      {status && <>
        <NumberField label={`${labels[form.stat ?? ""] ?? form.stat}变化量`} value={form.buffValue ?? 0} onChange={buffValue => patchForm({ buffValue })} />
        <NumberField label="持续回合" min={1} value={form.buffTurns ?? 1} onChange={buffTurns => patchForm({ buffTurns })} />
      </>}
      {form.targetType !== "self" && <>
        <NumberField label="最小射程" min={0} value={near} onChange={n => patchForm({ range: [n, far] })} />
        <NumberField label="最大射程" min={inPlace ? 0 : 1} value={far} onChange={n => patchForm({ range: [near, n] })} />
      </>}
    </div>
    {damage && <HitEffects controller={controller} />}
    <fieldset className="grid grid-cols-2 gap-2">
      <legend className="mb-2 text-sm font-semibold">持续状态</legend>
      <label className="grid gap-1.5 text-xs">附加状态
        <select className="h-9 rounded-md border bg-background px-2" value={condition?.kind ?? ""}
          onChange={e => {
            const kind = e.target.value
            patchForm({ condition: kind ? { kind, turns: condition?.turns ?? 1,
              ...(periodicKinds.includes(kind) ? { amount: condition?.amount ?? 5, maxStacks: condition?.maxStacks } : {}) } : undefined })
          }}>
          <option value="">无</option>
          {Object.entries(conditionLabels).filter(([kind]) => (kind === "regen") === friendly)
            .map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
        </select>
      </label>
      {condition && <>
        <NumberField label="目标回合数" min={1} value={condition.turns}
          onChange={turns => patchForm({ condition: { ...condition, turns } })} />
        {periodicKinds.includes(condition.kind) && <NumberField label={friendly ? "每回合恢复 HP" : "每回合扣除 HP"}
          min={1} value={condition.amount ?? 5} onChange={amount => patchForm({ condition: { ...condition, amount } })} />}
        {periodicKinds.includes(condition.kind) && <label className="grid gap-1.5 text-xs">叠层上限
          <select className="h-9 rounded-md border bg-background px-2" value={condition.maxStacks ?? 1}
            onChange={e => patchForm({ condition: { ...condition, maxStacks: Number(e.target.value) } })}>
            {Array.from({ length: 9 }, (_, i) => <option key={i} value={i + 1}>{i ? (i + 1) + " 层" : "只刷新时长"}</option>)}
          </select>
        </label>}
        <p className="col-span-2 text-xs text-muted-foreground">按目标所属阵营的回合计时，同类状态刷新时长。{(condition.maxStacks ?? 1) > 1 && "每次命中加一层，按最新单层数值结算。"}
          {condition.kind === "silence" ? "沉默期间只能普攻或使用物品。" : periodicKinds.includes(condition.kind) ? "回合开始时结算。" : "目标跳过行动。"}</p>
      </>}
    </fieldset>
    <fieldset className="grid grid-cols-2 gap-2">
      <legend className="mb-2 text-sm font-semibold">所属职业 · 已选 {selected.length}</legend>
      {classes.map(({ id, name, weaponType }) => {
        const magic = ["anima", "dark"].includes(weaponType)
        const staff = weaponType === "staff"
        const usable = form.element === "physical" ? !magic && !staff : magic || (staff && ["heal", "buff"].includes(form.type ?? ""))
        const mp = magic ? 30 : staff ? 24 : 12
        const reason = !usable ? "默认武器不匹配" : (form.mpCost ?? 0) > mp ? "初始 MP 不足" : ""
        return <label key={id} className="flex items-center gap-2 rounded-md border p-2 text-xs has-checked:border-primary has-checked:bg-accent">
          <input type="checkbox" checked={selected.includes(id)} onChange={() => toggle(id)} />
          <span>{name}{reason && <small className="block text-amber-600 dark:text-amber-400">{reason}</small>}</span>
        </label>
      })}
    </fieldset>
    <p className="text-xs text-muted-foreground">取消所有勾选将不再自动授予。职业变更适用于新建单位，已有存档保留原技能。</p>
  </>
}
