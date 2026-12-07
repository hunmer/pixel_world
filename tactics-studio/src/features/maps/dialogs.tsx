import { useState, type FormEvent } from "react"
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
            <label className="text-sm font-medium" htmlFor="new-map-name">地图名称</label>
            <Input id="new-map-name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={60} disabled={busy} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <label className="text-sm font-medium" htmlFor="new-map-width">宽度（格）</label>
              <Input id="new-map-width" type="number" min={3} max={40} value={width} onChange={(event) => setWidth(event.target.value)} disabled={busy} />
            </div>
            <div className="grid gap-2">
              <label className="text-sm font-medium" htmlFor="new-map-height">高度（格）</label>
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
            <label className="text-sm font-medium" htmlFor="import-name">地图名称（选填，默认取文档 name）</label>
            <Input id="import-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} disabled={busy} placeholder="river_crossing" />
          </div>
          <div className="grid gap-2">
            <label className="text-sm font-medium" htmlFor="import-json">JSON 文档</label>
            <textarea
              id="import-json"
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={10}
              disabled={busy}
              spellCheck={false}
              aria-required
              className="rounded-md border border-input bg-background p-2.5 font-mono text-xs shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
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
            <label className="text-sm font-medium" htmlFor="save-as-name">新地图名称</label>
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
