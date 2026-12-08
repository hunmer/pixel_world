import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useAssetImage } from "../assets/useAssetImage"
import { assetBlobUrl } from "../assets/api"

interface Choice { text: string; to: string }
interface DialogueNode { id: string; speaker: string; text: string; next?: string; choices?: Choice[]; left_portrait?: string; right_portrait?: string }

/** 关卡表单透传的角色素材摘要（来自素材库 character 列表）。 */
export interface PortraitAsset { id: string; name: string; sha256?: string }

// Radix Select 不允许空字符串选项值：「未选择」语义用占位哨兵值表示。
const NONE = "__none__"

function PortraitSlot(props: { projectId: string; assets: PortraitAsset[]; assetId?: string; side: string }) {
  const asset = props.assets.find((entry) => entry.id === props.assetId)
  const url = useAssetImage(asset ? assetBlobUrl(props.projectId, asset.id, asset.sha256) : null)
  if (!props.assetId) return <div aria-label={`${props.side}侧未设置立绘`} className="grid h-24 w-24 place-items-center rounded-md border border-dashed text-xs text-muted-foreground">{props.side}·无</div>
  if (!asset || !url) return <div aria-label={`${props.side}侧立绘 ${props.assetId} 不可用`} className="grid h-24 w-24 place-items-center rounded-md border bg-muted/40 px-1 text-center text-[10px] leading-tight text-muted-foreground break-all">{props.side}·{props.assetId}</div>
  return <img src={url} alt={`${props.side}侧立绘 ${asset.name || asset.id}`} aria-label={`${props.side}侧立绘 ${asset.name || asset.id}`} className="h-24 w-24 rounded-md border bg-background object-contain" style={{ imageRendering: "pixelated" }} />
}

export function DialogueEditor({ value, onChange, projectId, portraitAssets }: {
  value: string
  onChange: (value: string) => void
  projectId?: string
  portraitAssets?: PortraitAsset[]
}) {
  const [preview, setPreview] = useState<string | null>(null)
  let nodes: DialogueNode[] = []
  try {
    const parsed = value.trim() ? JSON.parse(value) : []
    if (!Array.isArray(parsed) || parsed.some((node) => !node || typeof node.id !== "string" || typeof node.speaker !== "string" || typeof node.text !== "string" || (node.choices !== undefined && (!Array.isArray(node.choices) || node.choices.some((choice: Choice) => !choice || typeof choice.text !== "string" || typeof choice.to !== "string"))))) throw new Error()
    nodes = parsed
  } catch {
    return <div className="grid gap-2">
      <Label>修正原有的对话 JSON 后即可使用表单</Label>
      <Textarea className="font-mono text-xs" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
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
  const options = portraitAssets ?? []
  const target = (label: string, node: DialogueNode, value: string, onSelect: (id: string) => void) => {
    const rest = nodes.filter((candidate) => candidate.id !== node.id)
    return <div className="grid gap-1.5">
      <Label>{label}</Label>
      <Select value={value || NONE} onValueChange={(id) => onSelect(id === NONE ? "" : id)}>
        <SelectTrigger aria-label={label}>
          <SelectValue placeholder="结束或未选择" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>结束或未选择</SelectItem>
          {value && !rest.some((candidate) => candidate.id === value) && (
            <SelectItem value={value}>无效目标 {value}</SelectItem>
          )}
          {rest.map((candidate) => (
            <SelectItem key={candidate.id} value={candidate.id}>
              {candidate.speaker || candidate.id} · {candidate.id}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  }
  const portraitSelect = (label: string, node: DialogueNode, current: string | undefined, onPick: (assetId: string | undefined) => void) => {
    return <div className="grid gap-1.5">
      <Label>{label}</Label>
      <Select value={current || NONE} onValueChange={(assetId) => onPick(assetId === NONE ? undefined : assetId)}>
        <SelectTrigger aria-label={label}>
          <SelectValue placeholder="不设置立绘" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>不设置立绘</SelectItem>
          {options.map((asset) => (
            <SelectItem key={asset.id} value={asset.id}>{asset.name || asset.id}</SelectItem>
          ))}
          {current && !options.some((asset) => asset.id === current) && (
            <SelectItem value={current}>缺失素材 {current}</SelectItem>
          )}
        </SelectContent>
      </Select>
    </div>
  }
  return <div className="grid gap-3">
    {nodes.map((node, index) => <fieldset key={`${node.id}:${index}`} className="grid gap-2 rounded-md border p-3">
      <legend className="px-1 text-sm">{index === 0 ? "开场 · " : ""}{node.id}</legend>
      <Input aria-label="说话者" placeholder="说话者" value={node.speaker} maxLength={80} onChange={(event) => update(index, { ...node, speaker: event.target.value })} />
      <Textarea aria-label="台词" placeholder="台词" className="min-h-16" value={node.text} maxLength={2000} onChange={(event) => update(index, { ...node, text: event.target.value })} />
      <div className="grid gap-2 sm:grid-cols-2">
        {portraitSelect("左侧立绘", node, node.left_portrait, (assetId) => update(index, { ...node, left_portrait: assetId }))}
        {portraitSelect("右侧立绘", node, node.right_portrait, (assetId) => update(index, { ...node, right_portrait: assetId }))}
      </div>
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
      {projectId && portraitAssets && (
        <div className="flex items-center justify-center gap-6 py-1">
          <PortraitSlot projectId={projectId} assets={portraitAssets} assetId={active.left_portrait} side="左" />
          <PortraitSlot projectId={projectId} assets={portraitAssets} assetId={active.right_portrait} side="右" />
        </div>
      )}
      <strong>{active.speaker}</strong><p className="whitespace-pre-wrap text-sm">{active.text}</p>
      <div className="flex flex-wrap gap-2">
        {active.choices?.length ? active.choices.map((choice, i) => <Button key={i} type="button" size="sm" onClick={() => setPreview(choice.to)}>{choice.text}</Button>) : <Button type="button" size="sm" onClick={() => setPreview(active.next ?? null)}>{active.next ? "继续" : "结束预览"}</Button>}
        <Button type="button" variant="outline" size="sm" onClick={() => setPreview(null)}>关闭预览</Button>
      </div>
    </div>}
  </div>
}
