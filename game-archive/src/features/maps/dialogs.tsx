import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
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
import { studioFetch } from "../../studioFetch.mjs"
import { getMap } from "./api"
import {
  CampaignApiError,
  createCampaignsClient,
  type LevelSummary,
} from "../campaigns/api"
import { BIOMES, MAP_GENERATION_MAX_CELLS, type BiomeId } from "./biomes/generate.mjs"
import type { ResizeAnchor, ResizeCanvasPlan } from "./canvasResize.mjs"
import { prepareMapBundle, zipBundleFiles, type MapBundle } from "./mapBundle.mjs"
import { MAP_MIN_SIZE } from "./paintOps.mjs"
import { tryInspectEditor, type BattlefieldDocument, type VictoryPlan } from "./shared"
import type { MapMeta, UnitView, VictoryView } from "./types"
import type { NewMapInput, ConflictState } from "./useMapEditor"
import { VictoryPanel } from "./VictoryPanel"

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
  confirmDisabled?: boolean
  onConfirm: () => void
}

export interface GenerateInput {
  biome: BiomeId
  width: number
  height: number
}

export function GenerateDialog({
  currentWidth,
  currentHeight,
  onClose,
  onGenerate,
}: {
  currentWidth: number
  currentHeight: number
  onClose: () => void
  onGenerate: (input: GenerateInput) => void
}) {
  const [opener] = useOpener()
  const [biome, setBiome] = useState<BiomeId>("temperate")
  const [width, setWidth] = useState(String(currentWidth))
  const [height, setHeight] = useState(String(currentHeight))
  const [error, setError] = useState("")

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsedWidth = Number(width)
    const parsedHeight = Number(height)
    if (!Number.isSafeInteger(parsedWidth) || parsedWidth < 1) return setError("宽度需为正整数。")
    if (!Number.isSafeInteger(parsedHeight) || parsedHeight < 1) return setError("高度需为正整数。")
    if (parsedWidth * parsedHeight > MAP_GENERATION_MAX_CELLS) {
      return setError(`生成面积最多为 ${MAP_GENERATION_MAX_CELLS.toLocaleString()} 格。`)
    }
    setError("")
    onGenerate({ biome, width: parsedWidth, height: parsedHeight })
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent showCloseButton onCloseAutoFocus={returnFocus(opener)}>
        <DialogHeader>
          <DialogTitle>按群系生成地图</DialogTitle>
          <DialogDescription>
            生成会替换整张地图并清空单位和摆放物，可撤销。保存前请补充双方单位。
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="generate-biome">地形群系</Label>
            <select
              id="generate-biome"
              value={biome}
              onChange={(event) => setBiome(event.target.value as BiomeId)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              {Object.entries(BIOMES).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="generate-width">宽度（格）</Label>
              <Input id="generate-width" type="number" min={1} value={width} onChange={(event) => setWidth(event.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="generate-height">高度（格）</Label>
              <Input id="generate-height" type="number" min={1} value={height} onChange={(event) => setHeight(event.target.value)} />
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
            disabled={config.confirmDisabled}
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
    const parsedWidth = Number(width)
    const parsedHeight = Number(height)
    if (!name.trim()) return setError("请填写地图名称。")
    if (!Number.isSafeInteger(parsedWidth) || parsedWidth < 3) return setError("宽度需为至少 3 格的整数。")
    if (!Number.isSafeInteger(parsedHeight) || parsedHeight < 3) return setError("高度需为至少 3 格的整数。")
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
              <Input id="new-map-width" type="number" min={3} value={width} onChange={(event) => setWidth(event.target.value)} disabled={busy} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="new-map-height">高度（格）</Label>
              <Input id="new-map-height" type="number" min={3} value={height} onChange={(event) => setHeight(event.target.value)} disabled={busy} />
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

// 列表态基础属性编辑：复用 NewMapDialog 的表单形态（名称可改，宽高只读展示——
// 改尺寸=裁剪/扩展网格属破坏性操作，在编辑器内处理）；删除走 ConfirmDialog 二次确认。
// 「一个地图就是一个关卡」：附带发布关卡开关，保存时同步该地图关卡的 published 标记。
export function EditMapDialog({
  projectId,
  map,
  level,
  onClose,
  onSave,
  onDelete,
}: {
  projectId: string
  map: MapMeta
  /** 该地图当前最新关卡（列表态按 mapId 匹配）；null = 该地图还没有关卡。 */
  level: LevelSummary | null
  onClose: () => void
  onSave: (name: string) => Promise<boolean>
  onDelete: () => Promise<boolean>
}) {
  const [opener] = useOpener()
  const [name, setName] = useState(map.name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<ConfirmConfig | null>(null)
  const [publishLevel, setPublishLevel] = useState(level?.published === true)
  const levelClient = useMemo(() => createCampaignsClient({ fetchImpl: studioFetch }), [])

  // 打开时拉一次文档算当前尺寸（只读展示；失败显示「—」，不阻断改名）。
  useEffect(() => {
    let cancelled = false
    getMap(projectId, map.id)
      .then((current) => {
        if (cancelled) return
        const outcome = tryInspectEditor(current.document as BattlefieldDocument)
        if (outcome.ok) {
          const height = outcome.grid.length
          setSize({ width: height > 0 ? outcome.grid[0].length : 0, height })
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [projectId, map.id])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    if (!name.trim()) return setError("请填写地图名称。")
    setBusy(true)
    setError("")
    const ok = await onSave(name.trim())
    if (!ok) {
      setBusy(false)
      return
    }
    // 地图名保存成功后同步关卡发布标记；失败留在对话框展示错误（名称已生效）。
    const levelOk = await syncLevelPublish()
    if (levelOk) onClose()
    else setBusy(false)
  }

  // 同步「发布关卡」开关到该地图关卡的 published 标记：
  // 有关卡 → 基于最新修订整体保存（409 等冲突提示后可重试）；无关卡且勾选 → 创建空关卡。
  async function syncLevelPublish(): Promise<boolean> {
    if (publishLevel === (level?.published === true)) return true
    try {
      if (level) {
        const envelope = await levelClient.getLevel(projectId, level.id)
        const document = { ...envelope.document } as Record<string, unknown>
        if (publishLevel) document.published = true
        else delete document.published
        await levelClient.saveLevel(projectId, level.id, envelope.revision, document)
      } else {
        await levelClient.createLevel(projectId, { mapId: map.id, ...(publishLevel ? { published: true } : {}) })
      }
      return true
    } catch (error) {
      setError(error instanceof CampaignApiError ? error.message : "同步关卡发布标记失败。")
      return false
    }
  }

  function requestDelete() {
    setConfirmDelete({
      title: "删除地图？",
      description: `将永久删除「${map.name}」及其全部修订，无法恢复；若关卡正在使用这张地图，对应关卡将无法再打开它。`,
      confirmLabel: "删除",
      destructive: true,
      onConfirm: () => {
        setConfirmDelete(null)
        setBusy(true)
        void onDelete().then((ok) => {
          if (ok) onClose()
          else setBusy(false)
        })
      },
    })
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent showCloseButton={!busy} onCloseAutoFocus={returnFocus(opener)}>
        <DialogHeader>
          <DialogTitle>编辑地图属性</DialogTitle>
          <DialogDescription>
            修改地图名称并立即保存为一次新修订；画布尺寸调整请在编辑器内操作。
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="edit-map-name">地图名称</Label>
            <Input id="edit-map-name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={60} disabled={busy} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>宽度（格）</Label>
              <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                {size ? size.width : "—"}
              </p>
            </div>
            <div className="grid gap-2">
              <Label>高度（格）</Label>
              <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                {size ? size.height : "—"}
              </p>
            </div>
          </div>
          <label className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2.5 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={publishLevel}
              disabled={busy}
              onChange={(event) => setPublishLevel(event.target.checked)}
            />
            <span>
              发布关卡
              <span className="mt-0.5 block text-xs text-muted-foreground">
                一个地图就是一个关卡：勾选后纳入战役发布选择（详见列表页「发布战役」）；单位与胜利条件在编辑器「关卡设置…」中编排。
              </span>
            </span>
          </label>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="mr-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={busy}
              onClick={requestDelete}
            >
              删除地图
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
            <Button type="submit" disabled={busy}>{busy ? "保存中…" : "保存修改"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
      {confirmDelete && <ConfirmDialog config={confirmDelete} onClose={() => setConfirmDelete(null)} />}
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
            选择含有 manifest.json 的单地图 ZIP 或文件夹。导入会创建地图草稿，将建筑和方块同步到素材库，并将建筑、方块和原型图保存到种子目录。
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

// 锚点九宫格（Photoshop「画布大小」口径）：absolute 模式下原内容按锚点对齐。
const RESIZE_ANCHORS: ReadonlyArray<ReadonlyArray<{ id: ResizeAnchor; label: string }>> = [
	[{ id: "top-left", label: "左上" }, { id: "top", label: "上" }, { id: "top-right", label: "右上" }],
	[{ id: "left", label: "左" }, { id: "center", label: "中" }, { id: "right", label: "右" }],
	[{ id: "bottom-left", label: "左下" }, { id: "bottom", label: "下" }, { id: "bottom-right", label: "右下" }],
]

// 调整画布尺寸：固定大小（锚点对齐）/ 指定边扩展（四边增量，可负）。
// 被裁出界的单位、植物、建筑与占领格由 resizeCanvas 移除，统计在 applyResize 侧提示。
export function ResizeDialog({
	currentWidth,
	currentHeight,
	onClose,
	onResize,
}: {
	currentWidth: number
	currentHeight: number
	onClose: () => void
	onResize: (plan: ResizeCanvasPlan) => void
}) {
	const [opener] = useOpener()
	const [mode, setMode] = useState<"absolute" | "edges">("absolute")
	const [width, setWidth] = useState(String(currentWidth))
	const [height, setHeight] = useState(String(currentHeight))
	const [anchor, setAnchor] = useState<ResizeAnchor>("center")
	const [edges, setEdges] = useState({ left: "0", top: "0", right: "0", bottom: "0" })
	const [error, setError] = useState("")

	const target = (() => {
		if (mode === "absolute") {
			const w = Number(width)
			const h = Number(height)
			return Number.isSafeInteger(w) && Number.isSafeInteger(h) ? { w, h } : null
		}
		const values = { left: Number(edges.left), top: Number(edges.top), right: Number(edges.right), bottom: Number(edges.bottom) }
		if (!Object.values(values).every((value) => Number.isSafeInteger(value))) return null
		return { w: currentWidth + values.left + values.right, h: currentHeight + values.top + values.bottom }
	})()

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		const validate = (w: number, h: number) => {
			if (w < MAP_MIN_SIZE || h < MAP_MIN_SIZE) {
				setError(`调整后画布至少需为 ${MAP_MIN_SIZE}×${MAP_MIN_SIZE}（得到 ${w}×${h}）。`)
				return false
			}
			if (w * h > MAP_GENERATION_MAX_CELLS) {
				setError(`调整后面积最多为 ${MAP_GENERATION_MAX_CELLS.toLocaleString()} 格。`)
				return false
			}
			return true
		}
		if (mode === "absolute") {
			const w = Number(width)
			const h = Number(height)
			if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h)) return setError("宽高需为整数。")
			if (!validate(w, h)) return
			setError("")
			onResize({ mode, width: w, height: h, anchor })
		} else {
			const values = { left: Number(edges.left), top: Number(edges.top), right: Number(edges.right), bottom: Number(edges.bottom) }
			if (!Object.values(values).every((value) => Number.isSafeInteger(value))) return setError("边增量需为整数（正=扩展，负=裁剪）。")
			if (!validate(currentWidth + values.left + values.right, currentHeight + values.top + values.bottom)) return
			setError("")
			onResize({ mode, ...values })
		}
		onClose()
	}

	return (
		<Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
			<DialogContent showCloseButton onCloseAutoFocus={returnFocus(opener)}>
				<DialogHeader>
					<DialogTitle>调整画布尺寸</DialogTitle>
					<DialogDescription>
						内容按锚点/边整体平移；被裁出界的单位、植物、建筑与占领格会被移除，可撤销。
					</DialogDescription>
				</DialogHeader>
				<form className="grid gap-4" onSubmit={submit}>
					<div className="grid grid-cols-2 gap-2">
						<Button type="button" variant={mode === "absolute" ? "default" : "outline"} onClick={() => setMode("absolute")}>固定大小</Button>
						<Button type="button" variant={mode === "edges" ? "default" : "outline"} onClick={() => setMode("edges")}>指定边扩展</Button>
					</div>
					{mode === "absolute" ? (
						<div className="grid gap-3">
							<div className="grid grid-cols-2 gap-3">
								<div className="grid gap-2">
									<Label htmlFor="resize-width">宽度（格）</Label>
									<Input id="resize-width" type="number" min={MAP_MIN_SIZE} value={width} onChange={(event) => setWidth(event.target.value)} />
								</div>
								<div className="grid gap-2">
									<Label htmlFor="resize-height">高度（格）</Label>
									<Input id="resize-height" type="number" min={MAP_MIN_SIZE} value={height} onChange={(event) => setHeight(event.target.value)} />
								</div>
							</div>
							<div className="grid gap-2">
								<Label>锚点（原内容对齐方向）</Label>
								<div className="grid w-max grid-cols-3 gap-1">
									{RESIZE_ANCHORS.flatMap((row) => row.map(({ id, label }) => (
										<Button
											key={id}
											type="button"
											variant="outline"
											size="icon"
											aria-label={label}
											aria-pressed={anchor === id}
											className={anchor === id ? "border-primary bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground" : undefined}
											onClick={() => setAnchor(id)}
										>
											<span className="size-1.5 rounded-full bg-current" />
										</Button>
									)))}
								</div>
							</div>
						</div>
					) : (
						<div className="grid gap-2">
							<div className="grid grid-cols-2 gap-3">
								<div className="grid gap-2">
									<Label htmlFor="resize-left">左（格）</Label>
									<Input id="resize-left" type="number" value={edges.left} onChange={(event) => setEdges({ ...edges, left: event.target.value })} />
								</div>
								<div className="grid gap-2">
									<Label htmlFor="resize-top">上（格）</Label>
									<Input id="resize-top" type="number" value={edges.top} onChange={(event) => setEdges({ ...edges, top: event.target.value })} />
								</div>
								<div className="grid gap-2">
									<Label htmlFor="resize-right">右（格）</Label>
									<Input id="resize-right" type="number" value={edges.right} onChange={(event) => setEdges({ ...edges, right: event.target.value })} />
								</div>
								<div className="grid gap-2">
									<Label htmlFor="resize-bottom">下（格）</Label>
									<Input id="resize-bottom" type="number" value={edges.bottom} onChange={(event) => setEdges({ ...edges, bottom: event.target.value })} />
								</div>
							</div>
							<p className="text-xs text-muted-foreground">正数向外扩展，负数向内裁剪。</p>
						</div>
					)}
					<p className="text-sm text-muted-foreground">
						当前 {currentWidth}×{currentHeight} → 调整后{" "}
						<span className="font-medium text-foreground">
							{target ? `${target.w}×${target.h}（${target.w * target.h} 格）` : "—"}
						</span>
					</p>
					{error && <p className="text-sm text-destructive" role="alert">{error}</p>}
					<DialogFooter>
						<Button type="button" variant="outline" onClick={onClose}>取消</Button>
						<Button type="submit">调整画布</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	)
}

/**
 * 胜利条件对话框（menubar「地图 → 胜利条件…」）。
 *
 * 非模态（modal={false}）：seize 模式下「在网格上选择目标格」需要用户点击
 * 画布，模态遮罩会挡住拾取路径。拾取进行中（seizing）阻止点外部关闭，避免
 * 选格动作被误判为「关闭对话框」；其余时候点对话框外部照常关闭。
 */
export function VictoryDialog({
	victory,
	bosses,
	seizing,
	onChange,
	onToggleSeize,
	onRequestSwitchFromBoss,
	onClose,
}: {
	victory: VictoryView | null
	bosses: UnitView[]
	seizing: boolean
	onChange: (next: VictoryPlan) => void
	onToggleSeize: () => void
	onRequestSwitchFromBoss: () => void
	onClose: () => void
}) {
	const [opener] = useOpener()
	return (
		<Dialog
			open
			modal={false}
			onOpenChange={(open) => {
				if (!open) onClose()
			}}
		>
			<DialogContent
				showCloseButton
				className="sm:max-w-lg"
				onCloseAutoFocus={returnFocus(opener)}
				onInteractOutside={(event) => {
					if (seizing) event.preventDefault()
				}}
				onEscapeKeyDown={(event) => {
					// 拾取进行中时 Esc 优先取消拾取（交给工作区快捷键层），不关对话框。
					if (seizing) event.preventDefault()
				}}
			>
				<DialogHeader>
					<DialogTitle>胜利条件</DialogTitle>
					<DialogDescription>
						{victory?.editable === false
							? "该地图使用首领存活胜利，当前版本仅保留展示。"
							: "设置玩家达成何种条件即胜利。"}
					</DialogDescription>
				</DialogHeader>
				{victory ? (
					<VictoryPanel
						embedded
						victory={victory}
						bosses={bosses}
						seizing={seizing}
						onChange={onChange}
						onToggleSeize={onToggleSeize}
						onRequestSwitchFromBoss={onRequestSwitchFromBoss}
					/>
				) : (
					<p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground" role="note">
						当前地图尚未解析出文档，无法编辑胜利条件。
					</p>
				)}
				<DialogFooter>
					<Button type="button" variant="outline" onClick={onClose}>关闭</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}
