import { SkillAvatar } from "./editor/SkillAvatar"
import { useEffect, useId, useRef, useState, type ReactElement } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { StageTexture } from "./StageBackdropPreview"
import { assetThumbnailUrl, listAssets } from "./api"
import { bgmMediaPath, KIND_LABELS, type AssetDescriptor, type AssetKind } from "./descriptor.mjs"
import { builtinMediaFileUrl } from "./mediaApi.mjs"

export interface AssetPickerDialogProps {
  projectId: string
  kind: AssetKind
  trigger: ReactElement
  multiple?: boolean
  selectedIds?: readonly string[]
  onConfirm: (assets: AssetDescriptor[]) => void
}

export function filterPickerAssets(assets: AssetDescriptor[], kind: AssetKind, query: string) {
  const term = query.trim().toLowerCase()
  return assets.filter((asset) => asset.kind === kind && (!term ||
    [asset.name, asset.id, ...(asset.tags ?? [])].some((value) => value.toLowerCase().includes(term))))
}

export function togglePickerId(ids: readonly string[], id: string, multiple: boolean) {
  if (!multiple) return [id]
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]
}

export function pickerSelection(assets: AssetDescriptor[], ids: readonly string[], multiple: boolean) {
  const byId = new Map(assets.map((asset) => [asset.id, asset]))
  const selected = Array.from(new Set(ids)).flatMap((id) => byId.get(id) ?? [])
  return multiple ? selected : selected.slice(0, 1)
}

/** 每次打开重新挂载草稿。取消、Esc 和点遮罩均只丢弃草稿。 */
export function AssetPickerDialog({ trigger, ...props }: AssetPickerDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      {open && <PickerContent key={`${props.projectId}:${props.kind}`} {...props} />}
    </Dialog>
  )
}

function pauseOnUnmount(node: HTMLAudioElement | null) {
  if (node) return () => node.pause()
}

export function PickerPreview({ projectId, asset, onPlay }: {
  projectId: string
  asset: AssetDescriptor
  onPlay: (audio: HTMLAudioElement) => void
}) {
  if (asset.kind === "skill" && asset.iconId) {
    return <SkillAvatar projectId={projectId} iconId={asset.iconId} className="size-14 shrink-0 rounded" />
  }
  if (asset.kind === "stage" && asset.stage) {
    return asset.stage.preset === "original" ? <span className="text-xs text-muted-foreground">舞台地板</span> :
      <StageTexture projectId={projectId} id={asset.id} stage={asset.stage} slot="background"
        className="h-14 w-24 shrink-0 rounded object-cover" alt="" />
  }
  if (asset.kind === "bgm") {
    const path = bgmMediaPath(asset)
    return path && (
      <audio controls preload="none" className="h-9 w-full sm:w-72" aria-label={`试听 ${asset.name}`}
        src={builtinMediaFileUrl(projectId, path, asset.sha256)} ref={pauseOnUnmount}
        onPlay={(event) => onPlay(event.currentTarget)} />
    )
  }
  if (asset.kind === "text" || !asset.sha256) return null
  return <img className="size-14 shrink-0 rounded object-contain" loading="lazy" alt=""
    src={assetThumbnailUrl(projectId, asset.id, asset.sha256)} />
}

function PickerContent({ projectId, kind, multiple = false, selectedIds = [], onConfirm }: Omit<AssetPickerDialogProps, "trigger">) {
  const group = useId()
  const [assets, setAssets] = useState<AssetDescriptor[] | null>(null)
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState("")
  const [ids, setIds] = useState(selectedIds)
  const playing = useRef<HTMLAudioElement | null>(null)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (assets) list.current?.querySelector("input:checked")?.scrollIntoView({ block: "nearest" })
  }, [assets])

  useEffect(() => {
    let cancelled = false
    setError("")
    listAssets(projectId, kind).then((library) => {
      if (!cancelled) setAssets(filterPickerAssets(library.assets, kind, ""))
    }).catch((cause) => {
      if (!cancelled) setError(cause instanceof Error && cause.message ? cause.message : "素材加载失败。")
    })
    return () => { cancelled = true }
  }, [projectId, kind, attempt])

  const visible = filterPickerAssets(assets ?? [], kind, query)
  // 查询只改变可见项，跨搜索保留选择，确认时排除已删除或不属于此分类的 ID。
  const selected = pickerSelection(assets ?? [], ids, multiple)
  const checked = new Set(selected.map((asset) => asset.id))
  return (
    <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>选择{KIND_LABELS[kind]}</DialogTitle>
        <DialogDescription>{multiple ? "可多选" : "单选"} · 已选 {selected.length} 项</DialogDescription>
      </DialogHeader>
      <Input type="search" aria-label="搜索素材" placeholder="搜索名称、ID 或标签" value={query}
        onChange={(event) => setQuery(event.target.value)} />
      <div ref={list} className="scroll-area min-h-0 space-y-2 overflow-y-auto">
        {error ? (
          <div role="alert" className="space-y-2 py-6 text-center text-sm text-destructive">
            <p>{error}</p>
            <Button type="button" variant="outline" onClick={() => setAttempt((value) => value + 1)}>重试</Button>
          </div>
        ) : !assets ? (
          <p role="status" className="py-6 text-center text-sm">正在加载素材…</p>
        ) : !visible.length ? (
          <p role="status" className="py-6 text-center text-sm text-muted-foreground">
            {assets.length ? "没有匹配的素材" : "当前档案尚未登记此类素材"}
          </p>
        ) : visible.map((asset) => (
          <div key={asset.id} data-selected={checked.has(asset.id)}
            className="flex flex-col gap-2 rounded-md border p-2 data-[selected=true]:border-primary data-[selected=true]:bg-primary/5 sm:flex-row sm:items-center">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 p-1">
              <input name={group} type={multiple ? "checkbox" : "radio"} checked={checked.has(asset.id)}
                onChange={() => setIds((current) => togglePickerId(current, asset.id, multiple))} />
              <span className="min-w-0 break-all text-sm">
                {asset.name}
                <span className="block font-mono text-xs text-muted-foreground">{asset.id}</span>
              </span>
            </label>
            <PickerPreview projectId={projectId} asset={asset} onPlay={(audio) => {
              if (playing.current !== audio) playing.current?.pause()
              playing.current = audio
            }} />
          </div>
        ))}
      </div>
      <DialogFooter>
        <DialogClose asChild><Button type="button" variant="outline">取消</Button></DialogClose>
        <DialogClose asChild>
          <Button type="button" disabled={!selected.length} onClick={() => onConfirm(selected)}>确认选择</Button>
        </DialogClose>
      </DialogFooter>
    </DialogContent>
  )
}
