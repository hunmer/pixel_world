import { useRef, useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { prepareMapBundle, zipBundleFiles, type MapBundle } from "./mapBundle.mjs"
import type { NewMapInput, ConflictState } from "./useMapEditor"

function useOpener() {
  return useState(() => document.activeElement)
}

function returnFocus(opener: unknown) {
  return (event: { preventDefault: () => void }) => {
    event.preventDefault()
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    else document.getElementById("map-back")?.focus()
  }
}

export interface ConfirmConfig {
  title: string
  description?: string
  confirmLabel: string
  destructive?: boolean
  onConfirm: () => void
}

export interface GenerateInput {
  seed: string
  width: number
  height: number
}

export function GenerateDialog({
  onClose,
  onGenerate,
}: {
  onClose: () => void
  onGenerate: (input: GenerateInput) => void
}) {
  const [opener] = useOpener()
  const [seed, setSeed] = useState(() => Date.now().toString(36).slice(-8))
  const [width, setWidth] = useState("12")
  const [height, setHeight] = useState("10")
  const [error, setError] = useState("")

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsedWidth = Number.parseInt(width, 10)
    const parsedHeight = Number.parseInt(height, 10)
    if (!seed.trim()) return setError("请填写生成种子（可点击「随机」）。")
    if (!Number.isFinite(parsedWidth) || parsedWidth < 4 || parsedWidth > 40) return setError("宽度需为 4–40 之间的整数。")
    if (!Number.isFinite(parsedHeight) || parsedHeight < 4 || parsedHeight > 40) return setError("高度需为 4–40 之间的整数。")
    setError("")
    onGenerate({ seed: seed.trim(), width: parsedWidth, height: parsedHeight })
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent showCloseButton onCloseAutoFocus={returnFocus(opener)}>
        <DialogHeader>
          <DialogTitle>按种子生成地图</DialogTitle>
          <DialogDescription>
            与 Godot 战场编辑器同一算法：地形、高度、贴图覆盖、植物与建筑体积完全由种子决定，
            同一种子生成同一张地图（可撤销）。生成会替换当前宽高并清空单位、覆盖与建筑，
            生成后请补充双方单位再保存。
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="generate-seed">种子</Label>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <Input
                id="generate-seed"
                value={seed}
                onChange={(event) => setSeed(event.target.value)}
                required
                maxLength={60}
                className="font-mono"
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => setSeed(Date.now().toString(36).slice(-8))}
              >
                随机
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="generate-width">宽度（格）</Label>
              <Input id="generate-width" type="number" min={4} max={40} value={width} onChange={(event) => setWidth(event.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="generate-height">高度（格）</Label>
              <Input id="generate-height" type="number" min={4} max={40} value={height} onChange={(event) => setHeight(event.target.value)} />
            </div>
          </div>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>取消</Button>
            <Button type="submit">生成并替换</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ConfirmDialog({ config, onClose }: { config: ConfirmConfig; onClose: () => void }) {
  const [opener] = useOpener()
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent showCloseButton onCloseAutoFocus={returnFocus(opener)}>
        <DialogHeader>
          <DialogTitle>{config.title}</DialogTitle>
          {config.description && <DialogDescription>{config.description}</DialogDescription>}
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>取消</Button>
          <Button
            variant={config.destructive ? "destructive" : "default"}
            onClick={() => {
              config.onConfirm()
              onClose()
            }}
          >
            {config.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function NewMapDialog({
  onClose,
  onCreate,
}: {
  onClose: () => void
  onCreate: (input: NewMapInput) => Promise<boolean>
}) {
  const [opener] = useOpener()
  const [name, setName] = useState("新地图")
  const [width, setWidth] = useState("10")
  const [height, setHeight] = useState("8")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const parsedWidth = Number.parseInt(width, 10)
    const parsedHeight = Number.parseInt(height, 10)
    if (!name.trim()) return setError("请填写地图名称。")
    if (!Number.isFinite(parsedWidth) || parsedWidth < 3 || parsedWidth > 40) return setError("宽度需为 3–40 之间的整数。")
    if (!Number.isFinite(parsedHeight) || parsedHeight < 3 || parsedHeight > 40) return setError("高度需为 3–40 之间的整数。")
    setBusy(true)
    setError("")
    const ok = await onCreate({ name: name.trim(), width: parsedWidth, height: parsedHeight })
    if (ok) onClose()
    else setBusy(false)
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent showCloseButton={!busy} onCloseAutoFocus={returnFocus(opener)}>
        <DialogHeader>
          <DialogTitle>新建战场地图</DialogTitle>
          <DialogDescription>
            创建空白地图并自动放置双方初始单位，之后可自由编辑地形、单位与胜利条件。
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="new-map-name">地图名称</Label>
            <Input id="new-map-name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={60} disabled={busy} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="new-map-width">宽度（格）</Label>
              <Input id="new-map-width" type="number" min={3} max={40} value={width} onChange={(event) => setWidth(event.target.value)} disabled={busy} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="new-map-height">高度（格）</Label>
              <Input id="new-map-height" type="number" min={3} max={40} value={height} onChange={(event) => setHeight(event.target.value)} disabled={busy} />
            </div>
          </div>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
            <Button type="submit" disabled={busy}>{busy ? "创建中…" : "创建并打开"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ImportDialog({
  onClose,
  onImport,
}: {
  onClose: () => void
  onImport: (text: string, name: string) => Promise<boolean>
}) {
  const [opener] = useOpener()
  const [name, setName] = useState("")
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    if (!text.trim()) return setError("请粘贴战场 JSON 文档。")
    setBusy(true)
    setError("")
    const ok = await onImport(text, name)
    if (ok) onClose()
    else setBusy(false)
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent showCloseButton={!busy} className="sm:max-w-xl" onCloseAutoFocus={returnFocus(opener)}>
        <DialogHeader>
          <DialogTitle>导入战场 JSON</DialogTitle>
          <DialogDescription>
            粘贴 battlefield JSON（如 data/battlefields 下的样例）。职业、增援、掉落与建筑等字段会原样保留。
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="import-name">地图名称（选填，默认取文档 name）</Label>
            <Input id="import-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} disabled={busy} placeholder="river_crossing" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="import-json">JSON 文档</Label>
            <Textarea
              id="import-json"
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={10}
              disabled={busy}
              spellCheck={false}
              aria-required
              className="font-mono text-xs"
              placeholder='{ "id": "…", "rows": ["……"], "playerUnits": [], "enemyUnits": [] }'
            />
          </div>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
            <Button type="submit" disabled={busy}>{busy ? "导入中…" : "导入并打开"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function MapBundleDialog({ onClose, onImport }: {
  onClose: () => void
  onImport: (bundle: MapBundle) => Promise<void>
}) {
  const [opener] = useOpener()
  const [source, setSource] = useState<{ zip: File } | { folder: File[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const zipInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !source) return
    setBusy(true)
    setError("")
    try {
      const files = "zip" in source
        ? await zipBundleFiles(source.zip)
        : source.folder.map((file) => ({
            path: file.webkitRelativePath,
            size: file.size,
            read: async () => new Uint8Array(await file.arrayBuffer()),
          }))
      await onImport(await prepareMapBundle(files))
      onClose()
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "无法导入地图包。"
      const path = failure instanceof Error && "path" in failure ? failure.path : null
      setError(typeof path === "string" && path ? `${message}（${path}）` : message)
    } finally {
      setBusy(false)
    }
  }

  const selected = source && ("zip" in source
    ? source.zip.name
    : source.folder[0].webkitRelativePath.split("/")[0])

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent showCloseButton={!busy} onCloseAutoFocus={returnFocus(opener)}>
        <DialogHeader>
          <DialogTitle>导入地图包</DialogTitle>
          <DialogDescription>
            选择含有 manifest.json 的单地图 ZIP 或文件夹。导入会创建地图草稿，并同步引用的建筑和方块到当前档案的素材库。
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="map-bundle-zip">ZIP 文件</Label>
            <Input ref={zipInput} id="map-bundle-zip"
              type="file" accept=".zip,application/zip" disabled={busy}
              onChange={(event) => {
                const zip = event.currentTarget.files?.[0]
                if (zip && folderInput.current) folderInput.current.value = ""
                setSource(zip ? { zip } : null)
                setError("")
              }} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="map-bundle-folder">地图文件夹</Label>
            <Input ref={folderInput} id="map-bundle-folder"
              type="file" multiple {...{ webkitdirectory: "" }} disabled={busy}
              onChange={(event) => {
                const folder = Array.from(event.currentTarget.files ?? [])
                if (folder.length && zipInput.current) zipInput.current.value = ""
                setSource(folder.length ? { folder } : null)
                setError("")
              }} />
          </div>
          {selected && <p className="break-all text-sm text-muted-foreground">已选择 {selected}</p>}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
            <Button type="submit" disabled={!source || busy}>{busy ? "导入中…" : "导入并打开"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function SaveAsDialog({
  defaultName,
  onClose,
  onSaveAs,
}: {
  defaultName: string
  onClose: () => void
  onSaveAs: (name: string) => Promise<boolean>
}) {
  const [opener] = useOpener()
  const [name, setName] = useState(defaultName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    if (!name.trim()) return setError("请填写新地图名称。")
    setBusy(true)
    setError("")
    const ok = await onSaveAs(name.trim())
    if (ok) onClose()
    else setBusy(false)
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent showCloseButton={!busy} onCloseAutoFocus={returnFocus(opener)}>
        <DialogHeader>
          <DialogTitle>另存为新地图</DialogTitle>
          <DialogDescription>以当前草稿为内容创建一张新地图，本地修改将随新地图保存。</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="save-as-name">新地图名称</Label>
            <Input id="save-as-name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={60} disabled={busy} />
          </div>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
            <Button type="submit" disabled={busy}>{busy ? "保存中…" : "另存为新地图"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ConflictDialog({
  conflict,
  onKeepLocal,
  onSaveAs,
  onReload,
}: {
  conflict: ConflictState
  onKeepLocal: () => void
  onSaveAs: () => void
  onReload: () => void
}) {
  const [opener] = useOpener()
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onKeepLocal() }}>
      <DialogContent showCloseButton onCloseAutoFocus={returnFocus(opener)}>
        <DialogHeader>
          <DialogTitle>版本冲突：地图已在别处更新</DialogTitle>
          <DialogDescription>
            服务器当前修订为 {conflict.serverRevision ?? "未知"}
            {conflict.message ? `（${conflict.message}）` : ""}。
            本地修改尚未保存，请选择处理方式。
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="sm:flex-col sm:items-stretch sm:justify-end gap-2">
          <Button variant="outline" onClick={onKeepLocal}>保留本地继续编辑（稍后手动保存）</Button>
          <Button onClick={onSaveAs}>另存为新地图…</Button>
          <Button variant="destructive" onClick={onReload}>加载服务器版本（放弃本地修改）</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
