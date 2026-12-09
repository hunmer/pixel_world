// ProjectDialog.tsx — 新建 / 编辑档案对话框。
// 职责：表单状态、提交（POST / PATCH）与焦点还原（关闭后还回打开前的焦点元素）。
import { useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { api } from "./api"
import type { Project } from "./types"

export function ProjectDialog({ project, onClose, onSave }: {
  project: Project | null
  onClose: () => void
  onSave: (project: Project) => void
}) {
  // 记录打开弹窗前的焦点元素，关闭后还回去；body（程序化触发）视为没有来源。
  const [opener] = useState(() => {
    const element = document.activeElement
    return element instanceof HTMLElement && element !== document.body ? element : null
  })
  const [name, setName] = useState(project?.name ?? "")
  const [description, setDescription] = useState(project?.description ?? "")
  const [busy, setBusy] = useState(false)
  const [errorMessage, setErrorMessage] = useState("")

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setErrorMessage("")
    try {
      const result = await api<{ project: Project }>(project ? "/" + project.id : "", {
        method: project ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description }),
      })
      onSave(result.project)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "保存失败。")
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent showCloseButton={!busy} className="rounded-[28px] bg-card shadow-2xl" onCloseAutoFocus={(event) => {
        event.preventDefault()
        if (opener?.isConnected) opener.focus()
        else document.getElementById("new-project")?.focus()
      }}>
        <DialogHeader>
          <DialogTitle className="text-ink">{project ? "编辑档案信息" : "新建游戏档案"}</DialogTitle>
          <DialogDescription>设置剧本名称和简介。</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="project-name">档案名称</Label>
            <Input id="project-name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={80} disabled={busy} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="project-description">简介（选填）</Label>
            <Textarea id="project-description" value={description} onChange={(event) => setDescription(event.target.value)}
              maxLength={280} rows={3} disabled={busy}
            />
          </div>
          {errorMessage && <p className="text-sm text-destructive" role="alert">{errorMessage}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>取消</Button>
            <Button type="submit" disabled={busy || !name.trim()}>{busy ? "保存中…" : project ? "保存" : "创建档案"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
