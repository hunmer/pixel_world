// CampaignLevelForm.tsx — 关卡编辑表单（纯受控展示，状态由 CampaignWorkspace 持有）。
// 分区：基本（名称/地图/修订锁定）、单位覆盖、胜利条件、失败/增援/对话/解锁 JSON、奖励。
// errorPath 命中的分区会显示错误行（本地校验与服务端 400 path 同一形状）。

import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import type { LevelForm, MapSummary, SideForm, UnitEntryForm } from "./api"
import type { Profession } from "../maps/professions"
import { DialogueEditor, type PortraitAsset } from "./DialogueEditor"
import type { StageBackdropInfo } from "./stages"

type Side = "playerUnits" | "enemyUnits"
type Patch = (updater: (form: LevelForm) => LevelForm) => void

const SIDES: { key: Side; label: string }[] = [
  { key: "playerUnits", label: "玩家阵营" },
  { key: "enemyUnits", label: "敌方阵营" },
]

const VICTORY_TYPES = [
  { value: "rout", label: "歼灭（击败全部敌人）" },
  { value: "seize", label: "占领（单位抵达目标格）" },
  { value: "defend_turns", label: "坚守（撑过 N 回合）" },
] as const

const selectClass =
  "h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
const textareaClass =
  "min-h-24 w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs leading-relaxed shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"

function Section({
  title,
  hint,
  error,
  children,
}: {
  title: string
  hint?: string
  error?: string | null
  children: ReactNode
}) {
  return (
    <section className="rounded-xl border bg-card px-5 py-5">
      <header className="mb-4">
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
        {error && (
          <p className="mt-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
            {error}
          </p>
        )}
      </header>
      {children}
    </section>
  )
}

// 演出背景站位预览：背景图（或舞台地板示意渐变）+ 双方站位点阵。
// 预览目的是表达「左右阵营、槽位数与大致站位分布」，不是像素级等距复刻：
// 网格坐标 → 屏幕：left = 50% + x·4.8%（左右），top = 50% + y·6%（+y 朝近景下方）。
function StageBackdropPreview({ backdrop }: { backdrop: StageBackdropInfo }) {
  const cellStyle = (cell: [number, number]) => ({
    left: `${50 + cell[0] * 4.8}%`,
    top: `${50 + cell[1] * 6}%`,
  })
  return (
    <div className="mt-4 space-y-2">
      <div className="relative h-40 overflow-hidden rounded-lg border bg-gradient-to-b from-sky-200/50 to-emerald-300/40 dark:from-sky-900/50 dark:to-emerald-900/40">
        {backdrop.hasImage && (
          <img
            src={`/api/v1/stages/${backdrop.id}/image`}
            alt={`${backdrop.label}背景`}
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
        {backdrop.allyCells.map((cell, index) => (
          <span
            key={`ally-${index}`}
            style={cellStyle(cell)}
            title={`我方站位 ${index + 1}（${cell[0]}, ${cell[1]}）`}
            className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/70 bg-blue-500 shadow"
          />
        ))}
        {backdrop.enemyCells.map((cell, index) => (
          <span
            key={`enemy-${index}`}
            style={cellStyle(cell)}
            title={`敌方站位 ${index + 1}（${cell[0]}, ${cell[1]}）`}
            className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/70 bg-red-500 shadow"
          />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {backdrop.label} · 我方 {backdrop.allyCells.length} 槽 · 敌方 {backdrop.enemyCells.length} 槽
        {backdrop.useStageFloor ? " · 复用舞台地板" : ""}
      </p>
    </div>
  )
}

function NumberField(props: {
  value: number
  onChange: (value: number) => void
  ariaLabel: string
  className?: string
  min?: number
}) {
  return (
    <Input
      type="number"
      aria-label={props.ariaLabel}
      className={cn("w-20 text-center tabular-nums", props.className)}
      min={props.min}
      value={Number.isFinite(props.value) ? String(props.value) : "0"}
      onChange={(event) => {
        const parsed = Number.parseInt(event.target.value, 10)
        props.onChange(Number.isFinite(parsed) ? parsed : 0)
      }}
    />
  )
}

/** 分区错误定位：errorPath 等于前缀（如 level.units.playerUnits）时返回完整错误。 */
function sectionError(errorPath: string | null, message: string | null, prefix: string) {
  if (!errorPath || !message) return null
  return errorPath === prefix || errorPath.startsWith(`${prefix}.`) || errorPath.startsWith(`${prefix}[`) ? message : null
}

export function CampaignLevelForm(props: {
  form: LevelForm
  maps: MapSummary[]
  mapEnvelope: { document: { [key: string]: unknown } } | null
  mapError: string | null
  professions: Profession[]
  errorPath: string | null
  errorMessage: string | null
  counts: { playerUnits: number; enemyUnits: number }
  projectId?: string
  portraitAssets?: PortraitAsset[]
  stageBackdrops?: StageBackdropInfo[]
  onPatch: Patch
  onCopyFromMap: (side: Side) => void
}) {
  const { form, maps, professions, onPatch } = props

  const patchSide = (side: Side, updater: (side: SideForm) => SideForm) => {
    onPatch((current) => ({ ...current, sides: { ...current.sides, [side]: updater(current.sides[side]) } }))
  }

  const patchUnit = (side: Side, index: number, updater: (unit: UnitEntryForm) => UnitEntryForm) => {
    patchSide(side, (current) => ({
      ...current,
      units: current.units.map((unit, at) => (at === index ? updater(unit) : unit)),
    }))
  }

  const addUnit = (side: Side) => {
    const fallbackClass = professions[0]?.id ?? "swordsman"
    patchSide(side, (current) => ({
      ...current,
      units: [...current.units, { class: fallbackClass, x: 0, y: 0 }],
    }))
  }

  return (
    <form className="space-y-5" onSubmit={(event) => event.preventDefault()}>
      <Section
        title="基本"
        hint="关卡引用一张地图；未锁定修订时始终使用地图的最新草稿。"
        error={sectionError(props.errorPath, props.errorMessage, "level.name") ?? sectionError(props.errorPath, props.errorMessage, "level.mapId") ?? sectionError(props.errorPath, props.errorMessage, "level.mapRevision")}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium">关卡名</span>
            <Input
              value={form.name}
              placeholder="留空则沿用地图名"
              onChange={(event) => onPatch((current) => ({ ...current, name: event.target.value }))}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium">使用地图</span>
            <select
              className={selectClass}
              value={form.mapId}
              onChange={(event) => onPatch((current) => ({ ...current, mapId: event.target.value }))}
            >
              {maps.length === 0 && <option value="">（该项目还没有地图）</option>}
              {maps.map((map) => (
                <option key={map.id} value={map.id}>
                  {map.name || "未命名地图"}（修订 {map.revision}）
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="mt-4 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={form.lockMapRevision}
            onChange={(event) => onPatch((current) => ({ ...current, lockMapRevision: event.target.checked }))}
          />
          <span>锁定地图修订（保存时地图已更新则报冲突）</span>
        </label>
        {form.lockMapRevision && (
          <div className="mt-3 flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">锁定到修订</span>
            <NumberField
              ariaLabel="锁定的地图修订号"
              min={1}
              value={form.mapRevision}
              onChange={(value) => onPatch((current) => ({ ...current, mapRevision: value }))}
            />
          </div>
        )}
        {props.mapError && <p className="mt-3 text-xs text-destructive">{props.mapError}</p>}
        {props.mapEnvelope && (
          <p className="mt-3 text-xs text-muted-foreground">
            预览与深校验基于该地图的最新草稿。
          </p>
        )}
      </Section>

      <Section
        title="战斗单位"
        hint="「覆盖」会整体替换地图上该阵营的单位编排；「继承」直接使用地图当前单位。"
        error={sectionError(props.errorPath, props.errorMessage, "level.units")}
      >
        <div className="space-y-5">
          {SIDES.map(({ key, label }) => {
            const side = form.sides[key]
            return (
              <div key={key} className="rounded-lg border bg-background p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 text-sm">
                    <span className="font-medium">{label}</span>
                    <span className="text-xs text-muted-foreground">
                      合成后 {props.counts[key]} 名单位
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        name={`${key}-mode`}
                        className="size-3.5 accent-primary"
                        checked={side.mode === "inherit"}
                        onChange={() => patchSide(key, () => ({ mode: "inherit", units: [] }))}
                      />
                      继承地图
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        name={`${key}-mode`}
                        className="size-3.5 accent-primary"
                        checked={side.mode === "override"}
                        onChange={() => patchSide(key, () => ({ mode: "override", units: [] }))}
                      />
                      覆盖
                    </label>
                  </div>
                </div>
                {side.mode === "override" && (
                  <div className="mt-3 space-y-2">
                    {side.units.length === 0 && (
                      <p className="text-xs text-muted-foreground">覆盖后该阵营没有任何单位。</p>
                    )}
                    {side.units.map((unit, index) => (
                      <div key={index} className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label={`${label} 第 ${index + 1} 名单位职业`}
                          className={cn(selectClass, "w-40 flex-1")}
                          value={unit.class}
                          onChange={(event) => patchUnit(key, index, (current) => ({ ...current, class: event.target.value }))}
                        >
                          {professions.map((profession) => (
                            <option key={profession.id} value={profession.id}>
                              {profession.name}
                            </option>
                          ))}
                        </select>
                        <NumberField
                          ariaLabel={`${label} 第 ${index + 1} 名单位 X 坐标`}
                          value={unit.x}
                          onChange={(value) => patchUnit(key, index, (current) => ({ ...current, x: value }))}
                        />
                        <NumberField
                          ariaLabel={`${label} 第 ${index + 1} 名单位 Y 坐标`}
                          value={unit.y}
                          onChange={(value) => patchUnit(key, index, (current) => ({ ...current, y: value }))}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`删除 ${label} 第 ${index + 1} 名单位`}
                          onClick={() =>
                            patchSide(key, (current) => ({
                              ...current,
                              units: current.units.filter((_, at) => at !== index),
                            }))
                          }
                        >
                          ✕
                        </Button>
                      </div>
                    ))}
                    <div className="flex gap-2 pt-1">
                      <Button type="button" variant="outline" size="sm" onClick={() => addUnit(key)}>
                        添加单位
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={!props.mapEnvelope}
                        onClick={() => props.onCopyFromMap(key)}
                      >
                        从地图复制
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </Section>

      <Section
        title="胜利条件"
        hint="覆盖后替换地图内置的胜利条件；同一张地图可以搭出目标完全不同的多个关卡。"
        error={sectionError(props.errorPath, props.errorMessage, "level.victory")}
      >
        <div className="flex items-center gap-4 text-xs">
          <label className="flex items-center gap-1.5">
            <input
              type="radio"
              name="victory-mode"
              className="size-3.5 accent-primary"
              checked={form.victoryMode === "inherit"}
              onChange={() => onPatch((current) => ({ ...current, victoryMode: "inherit" }))}
            />
            继承地图
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="radio"
              name="victory-mode"
              className="size-3.5 accent-primary"
              checked={form.victoryMode === "override"}
              onChange={() => onPatch((current) => ({ ...current, victoryMode: "override" }))}
            />
            覆盖
          </label>
        </div>
        {form.victoryMode === "override" && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <select
              aria-label="胜利条件类型"
              className={cn(selectClass, "w-56")}
              value={form.victory.type}
              onChange={(event) =>
                onPatch((current) => ({
                  ...current,
                  victory: { ...current.victory, type: event.target.value as LevelForm["victory"]["type"] },
                }))
              }
            >
              {VICTORY_TYPES.map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </select>
            {form.victory.type === "seize" && (
              <span className="flex items-center gap-2 text-sm">
                目标格
                <NumberField
                  ariaLabel="目标格 X 坐标"
                  value={form.victory.cell.x}
                  onChange={(value) =>
                    onPatch((current) => ({
                      ...current,
                      victory: { ...current.victory, cell: { ...current.victory.cell, x: value } },
                    }))
                  }
                />
                <NumberField
                  ariaLabel="目标格 Y 坐标"
                  value={form.victory.cell.y}
                  onChange={(value) =>
                    onPatch((current) => ({
                      ...current,
                      victory: { ...current.victory, cell: { ...current.victory.cell, y: value } },
                    }))
                  }
                />
              </span>
            )}
            {form.victory.type === "defend_turns" && (
              <span className="flex items-center gap-2 text-sm">
                坚守回合
                <NumberField
                  ariaLabel="坚守回合数"
                  min={1}
                  value={form.victory.turns}
                  onChange={(value) =>
                    onPatch((current) => ({ ...current, victory: { ...current.victory, turns: value } }))
                  }
                />
              </span>
            )}
          </div>
        )}
      </Section>

      <Section
        title="演出背景"
        hint="沉浸演出启用时战场使用的内置舞台背景与双方站位；不配置则使用默认舞台（花海）。"
        error={sectionError(props.errorPath, props.errorMessage, "level.backdrop")}
      >
        <label className="block max-w-sm text-sm">
          <span className="mb-1.5 block font-medium">背景舞台</span>
          <select
            className={selectClass}
            value={form.backdrop}
            onChange={(event) => onPatch((current) => ({ ...current, backdrop: event.target.value }))}
          >
            <option value="">默认（花海，不配置）</option>
            {(props.stageBackdrops ?? []).map((stage) => (
              <option key={stage.id} value={stage.id}>
                {stage.label}
              </option>
            ))}
          </select>
        </label>
        {(() => {
          const backdrop = (props.stageBackdrops ?? []).find((stage) => stage.id === form.backdrop)
          if (!backdrop) {
            return form.backdrop ? (
              <p className="mt-3 text-xs text-muted-foreground">
                当前值 {form.backdrop}（目录暂不可用，保存时会按内置白名单校验）
              </p>
            ) : null
          }
          return <StageBackdropPreview backdrop={backdrop} />
        })()}
      </Section>

      <Section
        title="战前对话"
        hint="从第一节开始播放。每节可以继续到下一节、提供分支或结束。"
        error={sectionError(props.errorPath, props.errorMessage, "level.dialogues")}
      >
        <DialogueEditor value={form.json.dialogues} onChange={(dialogues) =>
          onPatch((current) => ({ ...current, json: { ...current.json, dialogues } }))
        } projectId={props.projectId} portraitAssets={props.portraitAssets} />
      </Section>

      <Section
        title="失败 / 增援 / 解锁"
        hint="留空表示沿用地图；填写时必须是 JSON（对象或数组），保存前会用共享战场规则做整体校验。"
        error={
          sectionError(props.errorPath, props.errorMessage, "level.defeat") ??
          sectionError(props.errorPath, props.errorMessage, "level.reinforcements") ??
          sectionError(props.errorPath, props.errorMessage, "level.unlock")
        }
      >
        <div className="grid gap-4 lg:grid-cols-2">
          {(
            [
              { key: "defeat", label: "失败条件（对象）", placeholder: '{ "turns": 12 }' },
              { key: "reinforcements", label: "增援波次（数组）", placeholder: "[{ ... }]" },
              { key: "unlock", label: "解锁（数组）", placeholder: '["stage-3"]' },
            ] as const
          ).map((field) => (
            <label key={field.key} className="block text-sm">
              <span className="mb-1.5 block font-medium">{field.label}</span>
              <textarea
                className={textareaClass}
                spellCheck={false}
                placeholder={field.placeholder}
                value={form.json[field.key]}
                onChange={(event) =>
                  onPatch((current) => ({ ...current, json: { ...current.json, [field.key]: event.target.value } }))
                }
              />
            </label>
          ))}
        </div>
      </Section>

      <Section
        title="奖励"
        hint="首通与重复通关两套；掉落表按权重随机抽取 loot_rolls 次。"
        error={sectionError(props.errorPath, props.errorMessage, "level.rewards")}
      >
        <div className="grid gap-5 lg:grid-cols-2">
          {(
            [
              { key: "first_clear", label: "首通奖励" },
              { key: "repeat", label: "重复通关奖励" },
            ] as const
          ).map((branch) => {
            const value = form.rewards[branch.key]
            const patchBranch = (updater: (branch: LevelForm["rewards"]["first_clear"]) => LevelForm["rewards"]["first_clear"]) => {
              onPatch((current) => ({ ...current, rewards: { ...current.rewards, [branch.key]: updater(current.rewards[branch.key]) } }))
            }
            return (
              <div key={branch.key} className="rounded-lg border bg-background p-4">
                <h4 className="text-sm font-medium">{branch.label}</h4>
                <label className="mt-3 block text-sm">
                  <span className="mb-1.5 block text-xs font-medium text-muted-foreground">金币</span>
                  <Input
                    inputMode="numeric"
                    className="w-28"
                    placeholder="0"
                    value={value.gold}
                    onChange={(event) => patchBranch((current) => ({ ...current, gold: event.target.value }))}
                  />
                </label>
                <fieldset className="mt-4">
                  <legend className="mb-2 text-xs font-medium text-muted-foreground">固定物品</legend>
                  <div className="space-y-2">
                    {value.items.map((item, index) => (
                      <div key={index} className="flex items-center gap-2">
                        <Input
                          aria-label={`${branch.label}物品 ${index + 1} id`}
                          className="flex-1"
                          placeholder="物品 id"
                          value={item.id}
                          onChange={(event) =>
                            patchBranch((current) => ({
                              ...current,
                              items: current.items.map((entry, at) =>
                                at === index ? { ...entry, id: event.target.value } : entry,
                              ),
                            }))
                          }
                        />
                        <NumberField
                          ariaLabel={`${branch.label}物品 ${index + 1} 数量`}
                          min={1}
                          className="w-16"
                          value={item.count}
                          onChange={(number) =>
                            patchBranch((current) => ({
                              ...current,
                              items: current.items.map((entry, at) =>
                                at === index ? { ...entry, count: number } : entry,
                              ),
                            }))
                          }
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`删除 ${branch.label}物品 ${index + 1}`}
                          onClick={() =>
                            patchBranch((current) => ({
                              ...current,
                              items: current.items.filter((_, at) => at !== index),
                            }))
                          }
                        >
                          ✕
                        </Button>
                      </div>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => patchBranch((current) => ({ ...current, items: [...current.items, { id: "", count: 1 }] }))}
                    >
                      添加物品
                    </Button>
                  </div>
                </fieldset>
                <fieldset className="mt-4">
                  <legend className="mb-2 text-xs font-medium text-muted-foreground">掉落表（id / 数量 / 权重）</legend>
                  <div className="space-y-2">
                    {value.loot.map((entry, index) => (
                      <div key={index} className="flex items-center gap-2">
                        <Input
                          aria-label={`${branch.label}掉落 ${index + 1} id`}
                          className="flex-1"
                          placeholder="物品 id"
                          value={entry.id}
                          onChange={(event) =>
                            patchBranch((current) => ({
                              ...current,
                              loot: current.loot.map((row, at) =>
                                at === index ? { ...row, id: event.target.value } : row,
                              ),
                            }))
                          }
                        />
                        <NumberField
                          ariaLabel={`${branch.label}掉落 ${index + 1} 数量`}
                          min={1}
                          className="w-16"
                          value={entry.count}
                          onChange={(number) =>
                            patchBranch((current) => ({
                              ...current,
                              loot: current.loot.map((row, at) =>
                                at === index ? { ...row, count: number } : row,
                              ),
                            }))
                          }
                        />
                        <Input
                          aria-label={`${branch.label}掉落 ${index + 1} 权重`}
                          type="number"
                          step="any"
                          min="0"
                          className="w-20 text-center"
                          value={String(entry.weight)}
                          onChange={(event) => {
                            const parsed = Number.parseFloat(event.target.value)
                            patchBranch((current) => ({
                              ...current,
                              loot: current.loot.map((row, at) =>
                                at === index ? { ...row, weight: Number.isFinite(parsed) ? parsed : row.weight } : row,
                              ),
                            }))
                          }}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`删除 ${branch.label}掉落 ${index + 1}`}
                          onClick={() =>
                            patchBranch((current) => ({
                              ...current,
                              loot: current.loot.filter((_, at) => at !== index),
                            }))
                          }
                        >
                          ✕
                        </Button>
                      </div>
                    ))}
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() =>
                          patchBranch((current) => ({ ...current, loot: [...current.loot, { id: "", count: 1, weight: 1 }] }))
                        }
                      >
                        添加掉落
                      </Button>
                      <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                        掉落次数
                        <Input
                          aria-label={`${branch.label}掉落次数`}
                          inputMode="numeric"
                          className="h-7 w-16 text-center"
                          placeholder="1"
                          value={value.lootRolls}
                          onChange={(event) =>
                            patchBranch((current) => ({ ...current, lootRolls: event.target.value }))
                          }
                        />
                      </label>
                    </div>
                  </div>
                </fieldset>
              </div>
            )
          })}
        </div>
      </Section>
    </form>
  )
}
