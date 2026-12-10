import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import builtinSkills from "../../../../game/data/skills.json"

type Skill = (typeof builtinSkills.skills)[number]
type EditableSkillFields = Pick<Skill, "name" | "mpCost" | "cooldown" | "power">
export type SkillSnapshot = typeof builtinSkills
const CASE = { str: 10, mag: 12, def: 5, res: 4, missingHp: 20 }
const numericFields = [
  ["mpCost", "MP 消耗"], ["cooldown", "冷却回合"], ["power", "威力"],
] as const

export function SkillSnapshotEditor({ value, onChange }: { value: SkillSnapshot | null; onChange: (value: SkillSnapshot | null) => void }) {
  return <Accordion type="single" collapsible className="mt-4 rounded-md border px-3">
    <AccordionItem value="skills">
      <AccordionTrigger className="py-3 text-sm font-medium">战役技能</AccordionTrigger>
      <AccordionContent>
        {!value ? <Button type="button" variant="outline" size="sm" onClick={() => onChange(structuredClone(builtinSkills))}>从内置技能创建快照</Button> :
          <div className="grid gap-3">
            <p className="text-xs text-muted-foreground">随本次发布固化。试算使用 STR 10、MAG 12、DEF 5、RES 4、已损失 20 HP，无装备、状态或背击。</p>
            {value.skills.map((skill, index) => {
              const patch = (change: Partial<EditableSkillFields>) => onChange({ ...value, skills: value.skills.map((item, i) => i === index ? { ...item, ...change } : item) })
              const magic = skill.element !== "physical"
              const damage = Math.max(0, (magic ? CASE.mag - CASE.res : CASE.str - CASE.def) + skill.power)
              const heal = Math.min(CASE.missingHp, skill.power + Math.floor(CASE.mag / 2))
              return <fieldset key={skill.id} className="grid gap-2 rounded-md border p-2">
                <legend className="px-1 text-xs">{skill.id}</legend>
                <Input aria-label="技能名称" value={skill.name} onChange={(event) => patch({ name: event.target.value })} />
                {numericFields.map(([key, label]) => <div key={key} className="grid gap-1">
                  <Label className="text-xs">{label}</Label>
                  <Input type="number" min={0} step={1} value={skill[key]} onChange={(event) => {
                    const number = event.target.valueAsNumber
                    if (Number.isSafeInteger(number) && number >= 0) patch({ [key]: number })
                  }} />
                </div>)}
                <p className="text-xs text-muted-foreground">
                  {skill.type === "damage" || skill.type === "aoe" ? `命中后每目标伤害 ${damage}`
                    : skill.type === "heal" ? `恢复 ${heal} HP` : `${skill.stat} ${skill.buffValue}，持续 ${skill.buffTurns} 回合`}
                </p>
              </fieldset>
            })}
            <Button type="button" variant="outline" size="sm" onClick={() => onChange(null)}>恢复内置技能</Button>
          </div>}
      </AccordionContent>
    </AccordionItem>
  </Accordion>
}
