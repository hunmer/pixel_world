import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useAssetImage } from "../assets/useAssetImage"
import { assetBlobUrl, profileBlobUrl } from "../assets/api"

interface Choice { text: string; to: string }
interface DialogueNode { id: string; speaker: string; text: string; next?: string; choices?: Choice[]; left_portrait?: string; right_portrait?: string; voice?: string }

/** 关卡表单透传的角色素材摘要（来自素材库 character 列表，含档案展开）。 */
export interface PortraitAsset {
  id: string
  name: string
  /** 主图（精灵图）字节哈希；无档案槽位时的立绘兜底。 */
  sha256?: string
  avatar?: { sha256: string; label?: string }
  expressions?: { key: string; sha256: string; label?: string }[]
  voices?: { key: string; sha256: string; label?: string }[]
}

// 复合引用格式（与 shared/dialogue.mjs 同规则）：<assetId> | <assetId>#avatar
// | <assetId>#expression:<键> | <assetId>#voice:<键>；严格校验在服务端，这里仅解析。
const ID_SOURCE = "[a-z][a-z0-9_.-]{0,63}"
const PORTRAIT_REF_PATTERN = new RegExp(`^${ID_SOURCE}(#(avatar|expression:${ID_SOURCE}|voice:${ID_SOURCE}))?$`)

function splitRef(value: string): { assetId: string; slot: string; key: string } | null {
  if (!PORTRAIT_REF_PATTERN.test(value)) return null
  const hashIndex = value.indexOf("#")
  if (hashIndex < 0) return { assetId: value, slot: "", key: "" }
  const rest = value.slice(hashIndex + 1)
  if (rest === "avatar") return { assetId: value.slice(0, hashIndex), slot: "avatar", key: "" }
  const colonIndex = rest.indexOf(":")
  return { assetId: value.slice(0, hashIndex), slot: rest.slice(0, colonIndex), key: rest.slice(colonIndex + 1) }
}

// Radix Select 不允许空字符串选项值：「未选择」语义用占位哨兵值表示。
const NONE = "__none__"

/** 解析复合引用 → 鉴权取流路径；主图走 assetBlobUrl，档案槽位走 profileBlobUrl。 */
function refBlobUrl(projectId: string, assets: PortraitAsset[], ref: string): string | undefined {
  const parsed = splitRef(ref)
  if (!parsed) return undefined
  const asset = assets.find((entry) => entry.id === parsed.assetId)
  if (!asset) return undefined
  if (!parsed.slot) {
    return asset.sha256 ? assetBlobUrl(projectId, asset.id, asset.sha256) : undefined
  }
  const sha = parsed.slot === "avatar" ? asset.avatar?.sha256
    : parsed.slot === "expression" ? asset.expressions?.find((entry) => entry.key === parsed.key)?.sha256
    : asset.voices?.find((entry) => entry.key === parsed.key)?.sha256
  if (!sha) return undefined
  const slotPath = parsed.slot === "avatar" ? "avatar" : `${parsed.slot}/${parsed.key}`
  return profileBlobUrl(projectId, asset.id, slotPath, sha)
}

function refDisplayName(assets: PortraitAsset[], ref: string): string {
  const parsed = splitRef(ref)
  if (!parsed) return ref
  const asset = assets.find((entry) => entry.id === parsed.assetId)
  const name = asset?.name || parsed.assetId
  if (!parsed.slot) return name
  const entryLabel = parsed.slot === "avatar" ? asset?.avatar?.label
    : parsed.slot === "expression" ? asset?.expressions?.find((entry) => entry.key === parsed.key)?.label
    : asset?.voices?.find((entry) => entry.key === parsed.key)?.label
  return `${name} · ${entryLabel || (parsed.key ? `${parsed.slot}:${parsed.key}` : parsed.slot)}`
}

function PortraitSlot(props: { projectId: string; assets: PortraitAsset[]; ref?: string; side: string }) {
  const url = useAssetImage(props.ref ? (refBlobUrl(props.projectId, props.assets, props.ref) ?? null) : null)
  if (!props.ref) return <div aria-label={`${props.side}侧未设置立绘`} className="grid h-24 w-24 place-items-center rounded-md border border-dashed text-xs text-muted-foreground">{props.side}·无</div>
  if (!url) return <div aria-label={`${props.side}侧立绘 ${props.ref} 不可用`} title={props.ref} className="grid h-24 w-24 place-items-center rounded-md border bg-muted/40 px-1 text-center text-[10px] leading-tight text-muted-foreground break-all">{props.side}·{props.ref}</div>
  return <img src={url} alt={`${props.side}侧立绘 ${refDisplayName(props.assets, props.ref)}`} aria-label={`${props.side}侧立绘 ${refDisplayName(props.assets, props.ref)}`} className="h-24 w-24 rounded-md border bg-background object-contain" style={{ imageRendering: "pixelated" }} />
}

/** 预览区的当前节语音播放（hook 收敛在子组件里，坏 JSON 早退不影响 hook 数量）。 */
function VoicePreview(props: { projectId: string; assets: PortraitAsset[]; voice?: string }) {
  const url = useAssetImage(props.voice ? (refBlobUrl(props.projectId, props.assets, props.voice) ?? null) : null)
  if (!props.voice || !url) return null
  return <audio controls preload="metadata" src={url} aria-label="对话节语音" className="h-8 w-full max-w-md" />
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
  const assets = portraitAssets ?? []
  // 立绘候选：角色档案（头像 + 表情集）优先；无档案图的角色回退主图（精灵图）。
  const portraitGroups = assets.map((asset) => {
    const slots: { value: string; label: string }[] = []
    if (asset.avatar) slots.push({ value: `${asset.id}#avatar`, label: asset.avatar.label || "头像" })
    for (const expression of asset.expressions ?? []) {
      slots.push({ value: `${asset.id}#expression:${expression.key}`, label: expression.label || expression.key })
    }
    if (slots.length === 0) slots.push({ value: asset.id, label: `${asset.name || asset.id} · 精灵图` })
    return { name: asset.name || asset.id, slots }
  })
  const voiceGroups = assets
    .filter((asset) => (asset.voices?.length ?? 0) > 0)
    .map((asset) => ({ id: asset.id, name: asset.name || asset.id, voices: asset.voices ?? [] }))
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
  const portraitSelect = (label: string, node: DialogueNode, current: string | undefined, onPick: (ref: string | undefined) => void) => {
    const knownRefs = portraitGroups.flatMap((group) => group.slots.map((slot) => slot.value))
    return <div className="grid gap-1.5">
      <Label>{label}</Label>
      <Select value={current || NONE} onValueChange={(ref) => onPick(ref === NONE ? undefined : ref)}>
        <SelectTrigger aria-label={label}>
          <SelectValue placeholder="不设置立绘" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>不设置立绘</SelectItem>
          {portraitGroups.map((group, index) => (
            <SelectGroup key={index}>
              <SelectLabel>{group.name}</SelectLabel>
              {group.slots.map((slot) => (
                <SelectItem key={slot.value} value={slot.value}>{slot.label}</SelectItem>
              ))}
            </SelectGroup>
          ))}
          {current && !knownRefs.includes(current) && (
            <SelectItem value={current}>缺失引用 {current}</SelectItem>
          )}
        </SelectContent>
      </Select>
    </div>
  }
  const voiceSelect = (label: string, node: DialogueNode, current: string | undefined, onPick: (ref: string | undefined) => void) => {
    const knownRefs = voiceGroups.flatMap((group) => group.voices.map((voice) => `${group.id}#voice:${voice.key}`))
    return <div className="grid gap-1.5">
      <Label>{label}</Label>
      <Select value={current || NONE} onValueChange={(ref) => onPick(ref === NONE ? undefined : ref)}>
        <SelectTrigger aria-label={label}>
          <SelectValue placeholder="不设置语音" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>不设置语音</SelectItem>
          {voiceGroups.map((group) => (
            <SelectGroup key={group.id}>
              <SelectLabel>{group.name}</SelectLabel>
              {group.voices.map((voice) => (
                <SelectItem key={`${group.id}:${voice.key}`} value={`${group.id}#voice:${voice.key}`}>{voice.label || voice.key}</SelectItem>
              ))}
            </SelectGroup>
          ))}
          {current && !knownRefs.includes(current) && (
            <SelectItem value={current}>缺失引用 {current}</SelectItem>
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
        {portraitSelect("左侧立绘", node, node.left_portrait, (ref) => update(index, { ...node, left_portrait: ref }))}
        {portraitSelect("右侧立绘", node, node.right_portrait, (ref) => update(index, { ...node, right_portrait: ref }))}
      </div>
      {voiceSelect("语音", node, node.voice, (ref) => update(index, { ...node, voice: ref }))}
      {!node.choices?.length && target("继续到", node, node.next ?? "", (id) => update(index, { ...node, next: id || undefined }))}
      {node.choices?.map((choice, choiceIndex) => <div key={choiceIndex} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <Input aria-label="选项文字" placeholder="选项文字" value={choice.text} maxLength={200} onChange={(event) => update(index, { ...node, choices: node.choices?.map((item, i) => i === choiceIndex ? { ...item, text: event.target.value } : item) })} />
        {target("前往", node, choice.to, (id) => update(index, { ...node, choices: node.choices?.map((item, i) => i === choiceIndex ? { ...item, to: id } : item) }) )}
        <Button type="button" variant="outline" size="sm" onClick={() => update(index, { ...node, choices: node.choices?.filter((_, i) => i !== choiceIndex) })}>删除选项</Button>
      </div>)}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={!!node.next || (node.choices?.length ?? 0) >= 8} onClick={() => update(index, { ...node, choices: [...(node.choices ?? []), { text: "", to: "" }] })}>添加分支</Button>
        <Button type="button" variant="outline" size="sm" onClick={() => save(nodes.filter((_, i) => i !== index).map((item) => ({ ...item, next: item.next === node.id ? undefined : item.next, choices: item.choices?.filter((choice) => choice.to !== node.id) })))}>删除对话节</Button>
      </div>
    </fieldset>)}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={!nodes.length} onClick={addNode}>添加对话节</Button>
      <Button type="button" variant="outline" disabled={!nodes.length} onClick={() => setPreview(nodes[0].id)}>从头预览</Button>
      <Button type="button" variant="ghost" disabled={!value} onClick={() => { setPreview(null); onChange("") }}>沿用地图对话</Button>
    </div>
    {active && <div className="grid gap-2 rounded-md border bg-muted/40 p-3" aria-live="polite">
      {projectId && portraitAssets && (
        <div className="flex items-center justify-center gap-6 py-1">
          <PortraitSlot projectId={projectId} assets={portraitAssets} ref={active.left_portrait} side="左" />
          <PortraitSlot projectId={projectId} assets={portraitAssets} ref={active.right_portrait} side="右" />
        </div>
      )}
      <strong>{active.speaker}</strong><p className="whitespace-pre-wrap text-sm">{active.text}</p>
      {projectId && portraitAssets && <VoicePreview projectId={projectId} assets={portraitAssets} voice={active.voice} />}
      <div className="flex flex-wrap gap-2">
        {active.choices?.length ? active.choices.map((choice, i) => <Button key={i} type="button" size="sm" onClick={() => setPreview(choice.to)}>{choice.text}</Button>) : <Button type="button" size="sm" onClick={() => setPreview(active.next ?? null)}>{active.next ? "继续" : "结束预览"}</Button>}
        <Button type="button" variant="outline" size="sm" onClick={() => setPreview(null)}>关闭预览</Button>
      </div>
    </div>}
  </div>
}
