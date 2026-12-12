import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { sideLabel, unitLabel } from "./documentView"
import type { VictoryPlan } from "./shared"
import type { UnitView, VictoryView } from "./types"

interface VictoryPanelProps {
  victory: VictoryView
  bosses: UnitView[]
  seizing: boolean
  onChange: (victory: VictoryPlan) => void
  onToggleSeize: () => void
  onRequestSwitchFromBoss: () => void
  /** 嵌入对话框时置 true：去掉自带卡片外壳与标题（由 DialogHeader 承担）。 */
  embedded?: boolean
}

export function VictoryPanel({ victory, bosses, seizing, onChange, onToggleSeize, onRequestSwitchFromBoss, embedded = false }: VictoryPanelProps) {
  return (
    <section
      aria-labelledby={embedded ? undefined : "victory-heading"}
      className={embedded ? "grid gap-2" : "rounded-lg border bg-card p-4"}
    >
      {!embedded && <h3 id="victory-heading" className="text-sm font-semibold">胜利条件</h3>}

      {!victory.editable ? (
        <div className={embedded ? "grid gap-2 rounded-md border bg-accent/40 p-3" : "mt-3 grid gap-2 rounded-md border bg-accent/40 p-3"}>
          <p className="text-sm">
            该地图使用 <span className="font-mono text-xs">defeat_boss</span>（击败首领）胜利，当前版本仅保留展示。
          </p>
          <p className="text-xs text-muted-foreground">
            首领依赖（{bosses.length} 名敌方 is_boss 单位）：
          </p>
          {bosses.length === 0 ? (
            <p className="text-xs text-destructive">未找到首领单位——原文档可能不满足“恰好一名首领”的规则。</p>
          ) : (
            <ul className="grid gap-0.5">
              {bosses.map((boss) => (
                <li key={`${boss.index}`} className="text-xs">
                  {sideLabel(boss.side)}「{unitLabel(boss)}」({boss.x},{boss.y})
                </li>
              ))}
            </ul>
          )}
          <Button type="button" variant="outline" size="sm" className="mt-1 w-fit" onClick={onRequestSwitchFromBoss}>
            切换为常规胜利条件…
          </Button>
        </div>
      ) : (
        <div className="grid gap-2">
          {!embedded && <p className="text-xs text-muted-foreground">设置玩家达成何种条件即胜利。</p>}
          <div role="radiogroup" aria-label="胜利条件类型" className="grid gap-1.5">
            <VictoryOption
              label="歼灭全敌（rout）"
              description="击破敌方所有在场单位。"
              checked={victory.type === "rout"}
              onCheck={() => onChange({ type: "rout" })}
            />
            <VictoryOption
              label="坚守回合（defend_turns）"
              description="玩家存活到指定回合即胜利。"
              checked={victory.type === "defend_turns"}
              onCheck={() => onChange({ type: "defend_turns", turns: victory.turns ?? 5 })}
            >
              {victory.type === "defend_turns" && (
                <label className="mt-1.5 flex items-center gap-2 pl-6 text-sm">
                  坚守回合数
                  <Input
                    type="number"
                    min={1}
                    max={99}
                    value={victory.turns ?? 1}
                    onChange={(event) =>
                      onChange({ type: "defend_turns", turns: Math.max(1, Number(event.target.value) || 1) })
                    }
                    className="w-20"
                    aria-label="坚守回合数"
                  />
                </label>
              )}
            </VictoryOption>
            <VictoryOption
              label="夺取目标格（seize）"
              description="将任意玩家单位移动到指定格子并停留至回合结束。"
              checked={victory.type === "seize"}
              onCheck={() =>
                onChange({ type: "seize", cell: victory.cell ?? [0, 0] })
              }
            >
              {victory.type === "seize" && (
                <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-6">
                  <p className="text-sm">
                    目标格：
                    <span className="font-mono text-xs">
                      {victory.cell ? `(${victory.cell[0]}, ${victory.cell[1]})` : "未设置"}
                    </span>
                  </p>
                  <Button
                    type="button"
                    variant={seizing ? "default" : "outline"}
                    size="sm"
                    aria-pressed={seizing}
                    onClick={onToggleSeize}
                  >
                    {seizing ? "取消选择（Esc）" : "在网格上选择目标格"}
                  </Button>
                  {seizing && (
                    <p className="w-full text-xs text-muted-foreground" role="status">
                      点击网格中任意格子设为夺取目标。
                    </p>
                  )}
                </div>
              )}
            </VictoryOption>
          </div>
        </div>
      )}
    </section>
  )
}

function VictoryOption({
  label,
  description,
  checked,
  onCheck,
  children,
}: {
  label: string
  description: string
  checked: boolean
  onCheck: () => void
  children?: ReactNode
}) {
  return (
    <div className={cn("rounded-md border p-2.5", checked && "border-ring/60 bg-accent/30")}>
      <label className="flex items-start gap-2 text-sm font-medium">
        <input
          type="radio"
          name="victory-type"
          checked={checked}
          onChange={onCheck}
          className="mt-0.5 size-4 accent-primary"
        />
        <span>{label}</span>
      </label>
      <p className="pl-6 text-xs text-muted-foreground">{description}</p>
      {children}
    </div>
  )
}
