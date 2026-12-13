// dialogs.tsx — 故事工作区三个编辑对话框：自定义连线标签（EdgeEditorDialog，含删除）、
// 章节信息（ChapterEditorDialog）、幕信息（SceneEditorDialog）。条件挂载（每次打开重置
// 表单），表单状态与校验错误在对话框本地；保存经 onSave 回调写回（patch 已 trim），
// 返回错误文案则留在对话框内展示，返回 null 表示成功或由父层关闭（409 冲突横幅等）。
import { useState } from "react"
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

export interface EdgeEditorInitial {
  id: string
  label: string
}

export function EdgeEditorDialog({
  initial,
  onClose,
  onDelete,
  onCommit,
}: {
  initial: EdgeEditorInitial
  onClose: () => void
  /** 删除这条手绘连线（父层同时负责关闭对话框）。 */
  onDelete: (id: string) => void
  /** 保存标签（label 为 undefined 表示清空标签不显示）。 */
  onCommit: (id: string, label: string | undefined) => void
}) {
  const [label, setLabel] = useState(initial.label)
  const [error, setError] = useState<string | null>(null)

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>编辑自定义连线</DialogTitle>
          <DialogDescription>为这条手绘连线补充标签（例如「路线 A 延续」），留空则不显示。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="story-edge-label">标签</Label>
          <Input
            id="story-edge-label"
            value={label}
            maxLength={80}
            onChange={(event) => {
              setLabel(event.target.value)
              setError(null)
            }}
          />
          {error && <p className="text-xs text-rose-500">{error}</p>}
          <p className="text-[11px] text-slate-400 dark:text-slate-500">
            {initial.id}（{label.length}/80）
          </p>
        </div>
        <DialogFooter>
          <Button variant="destructive" onClick={() => onDelete(initial.id)}>
            删除连线
          </Button>
          <Button
            onClick={() => {
              const trimmed = label.trim()
              if (trimmed.length > 80) {
                setError("标签不能超过 80 个字符。")
                return
              }
              onCommit(initial.id, trimmed || undefined)
            }}
          >
            保存标签
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export interface ChapterEditorInitial {
  id: string
  title: string
  stageName: string
}

export function ChapterEditorDialog({
  initial,
  onSave,
  onClose,
}: {
  initial: ChapterEditorInitial
  /** 保存回调（字段已 trim）；返回 null = 成功或由父层关闭，返回错误文案则留在对话框内展示。 */
  onSave: (patch: { title: string; stageName: string }) => Promise<string | null>
  onClose: () => void
}) {
  const [title, setTitle] = useState(initial.title)
  const [stageName, setStageName] = useState(initial.stageName)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function submit() {
    const trimmed = title.trim()
    if (!trimmed) {
      setError("章节标题不能为空。")
      return
    }
    setSaving(true)
    try {
      const result = await onSave({ title: trimmed, stageName: stageName.trim() })
      if (result) setError(result)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>编辑章节</DialogTitle>
          <DialogDescription>
            修改章节标题与舞台名，保存后直接写回故事源文件（其余字段不受影响）。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="story-chapter-title">章节标题</Label>
          <Input
            id="story-chapter-title"
            value={title}
            maxLength={120}
            onChange={(event) => {
              setTitle(event.target.value)
              setError(null)
            }}
          />
          <Label htmlFor="story-chapter-stage">舞台名（可选）</Label>
          <Input
            id="story-chapter-stage"
            value={stageName}
            maxLength={120}
            onChange={(event) => {
              setStageName(event.target.value)
              setError(null)
            }}
          />
          {error && <p className="text-xs text-rose-500">{error}</p>}
          <p className="text-[11px] text-slate-400 dark:text-slate-500">
            {initial.id}（标题 {title.length}/120）
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button disabled={saving} onClick={() => void submit()}>
            {saving ? "保存中…" : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export interface SceneEditorInitial {
  id: string
  title: string
  trigger: string
}

export function SceneEditorDialog({
  initial,
  onSave,
  onClose,
}: {
  initial: SceneEditorInitial
  /** 保存回调（字段已 trim）；返回 null = 成功或由父层关闭，返回错误文案则留在对话框内展示。 */
  onSave: (patch: { title: string; trigger: string }) => Promise<string | null>
  onClose: () => void
}) {
  const [title, setTitle] = useState(initial.title)
  const [trigger, setTrigger] = useState(initial.trigger)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function submit() {
    const trimmed = title.trim()
    if (!trimmed) {
      setError("幕标题不能为空。")
      return
    }
    setSaving(true)
    try {
      const result = await onSave({ title: trimmed, trigger: trigger.trim() })
      if (result) setError(result)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>编辑幕</DialogTitle>
          <DialogDescription>
            修改幕标题与触发器，保存后直接写回故事源文件（台词与选项不受影响）。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="story-scene-title">幕标题</Label>
          <Input
            id="story-scene-title"
            value={title}
            maxLength={120}
            onChange={(event) => {
              setTitle(event.target.value)
              setError(null)
            }}
          />
          <Label htmlFor="story-scene-trigger">触发器（可选）</Label>
          <Input
            id="story-scene-trigger"
            value={trigger}
            maxLength={120}
            onChange={(event) => {
              setTrigger(event.target.value)
              setError(null)
            }}
          />
          {error && <p className="text-xs text-rose-500">{error}</p>}
          <p className="text-[11px] text-slate-400 dark:text-slate-500">
            {initial.id}（标题 {title.length}/120）
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button disabled={saving} onClick={() => void submit()}>
            {saving ? "保存中…" : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
