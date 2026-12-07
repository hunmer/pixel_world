import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

interface Choice { text: string; to: string }
interface DialogueNode { id: string; speaker: string; text: string; next?: string; choices?: Choice[] }

export function DialogueEditor({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [preview, setPreview] = useState<string | null>(null)
  let nodes: DialogueNode[] = []
  try {
    const parsed = value.trim() ? JSON.parse(value) : []
    if (!Array.isArray(parsed) || parsed.some((node) => !node || typeof node.id !== "string" || typeof node.speaker !== "string" || typeof node.text !== "string" || (node.choices !== undefined && (!Array.isArray(node.choices) || node.choices.some((choice: Choice) => !choice || typeof choice.text !== "string" || typeof choice.to !== "string"))))) throw new Error()
    nodes = parsed
  } catch {
    return <label className="block text-sm">修正原有的对话 JSON 后即可使用表单
      <textarea className="block w-full rounded-md border p-2" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  }
  const save = (next: DialogueNode[]) => {
    setPreview(null)
    onChange(JSON.stringify(next))
  }
  const update = (index: number, node: DialogueNode) => save(nodes.map((current, i) => i === index ? node : current))
  const addNode = () => {
    let counter = 1
    while (nodes.some((node) => node.id === `line-${counter}`)) counter++
    save([...nodes, { id: `line-${counter}`, speaker: "", text: "" }])
  }
  const active = nodes.find((node) => node.id === preview)
  const target = (label: string, node: DialogueNode, value: string, onSelect: (id: string) => void) => {
    const options = nodes.filter((candidate) => candidate.id !== node.id)
    return <label className="block text-sm">{label}
      <select className="block w-full rounded-md border bg-background p-2" value={value} onChange={(event) => onSelect(event.target.value)}>
        <option value="">结束或未选择</option>
        {value && !options.some((candidate) => candidate.id === value) && <option value={value}>无效目标 {value}</option>}
        {options.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.speaker || candidate.id} · {candidate.id}</option>)}
      </select>
    </label>
  }
  return <div className="grid gap-3">
    {nodes.map((node, index) => <fieldset key={`${node.id}:${index}`} className="grid gap-2 rounded-md border p-3">
      <legend className="px-1 text-sm">{index === 0 ? "开场 · " : ""}{node.id}</legend>
      <Input aria-label="说话者" placeholder="说话者" value={node.speaker} maxLength={80} onChange={(event) => update(index, { ...node, speaker: event.target.value })} />
      <textarea aria-label="台词" placeholder="台词" className="rounded-md border bg-transparent p-2 text-sm" value={node.text} maxLength={2000} onChange={(event) => update(index, { ...node, text: event.target.value })} />
      {!node.choices?.length && target("继续到", node, node.next ?? "", (id) => update(index, { ...node, next: id || undefined }))}
      {node.choices?.map((choice, choiceIndex) => <div key={choiceIndex} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <Input aria-label="选项文字" placeholder="选项文字" value={choice.text} maxLength={200} onChange={(event) => update(index, { ...node, choices: node.choices?.map((item, i) => i === choiceIndex ? { ...item, text: event.target.value } : item) })} />
        {target("前往", node, choice.to, (id) => update(index, { ...node, choices: node.choices?.map((item, i) => i === choiceIndex ? { ...item, to: id } : item) }))}
        <Button type="button" variant="outline" size="sm" onClick={() => update(index, { ...node, choices: node.choices?.filter((_, i) => i !== choiceIndex) })}>删除选项</Button>
      </div>)}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={!!node.next || (node.choices?.length ?? 0) >= 8} onClick={() => update(index, { ...node, choices: [...(node.choices ?? []), { text: "", to: "" }] })}>添加分支</Button>
        <Button type="button" variant="outline" size="sm" onClick={() => save(nodes.filter((_, i) => i !== index).map((item) => ({ ...item, next: item.next === node.id ? undefined : item.next, choices: item.choices?.filter((choice) => choice.to !== node.id) })))}>删除对话节</Button>
      </div>
    </fieldset>)}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={nodes.length >= 128} onClick={addNode}>添加对话节</Button>
      <Button type="button" variant="outline" disabled={!nodes.length} onClick={() => setPreview(nodes[0].id)}>从头预览</Button>
      <Button type="button" variant="ghost" disabled={!value} onClick={() => { setPreview(null); onChange("") }}>沿用地图对话</Button>
    </div>
    {active && <div className="grid gap-2 rounded-md border bg-muted/40 p-3" aria-live="polite">
      <strong>{active.speaker}</strong><p className="whitespace-pre-wrap text-sm">{active.text}</p>
      <div className="flex flex-wrap gap-2">
        {active.choices?.length ? active.choices.map((choice, i) => <Button key={i} type="button" size="sm" onClick={() => setPreview(choice.to)}>{choice.text}</Button>) : <Button type="button" size="sm" onClick={() => setPreview(active.next ?? null)}>{active.next ? "继续" : "结束预览"}</Button>}
        <Button type="button" variant="outline" size="sm" onClick={() => setPreview(null)}>关闭预览</Button>
      </div>
    </div>}
  </div>
}
