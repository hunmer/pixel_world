// dialogs.tsx — 资源管理器对话框：名称输入（新建文件夹/新建文本/重命名共用）、
// 移动目标目录选择、删除确认。提交失败在对话框内联展示错误，成功后由调用方刷新树。
import { useEffect, useState } from "react"
import { Folder, FolderOpen, Shield } from "lucide-react"
import { Badge } from "@/components/ui/badge"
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
import { cn } from "@/lib/utils"
import { fetchResourceTree, type ResourceDirNode } from "../resourceApi.mjs"
import { errorText, flattenDirs } from "./utils"

// ---- 通用名称输入对话框（新建文件夹 / 新建文本 / 重命名共用） -------------------

export function NameDialog({
  open,
  title,
  description,
  initialName,
  placeholder,
  confirmLabel,
  onClose,
  onSubmit,
}: {
  open: boolean
  title: string
  description?: string
  initialName?: string
  placeholder?: string
  confirmLabel: string
  onClose: () => void
  onSubmit: (name: string) => Promise<void>
}) {
  const [name, setName] = useState(initialName ?? "")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (open) {
      setName(initialName ?? "")
      setPending(false)
      setError("")
    }
  }, [open, initialName])

  async function submit() {
    const trimmed = name.trim()
    if (trimmed === "" || pending) return
    setPending(true)
    setError("")
    try {
      await onSubmit(trimmed)
      onClose()
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onClose()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-left">{title}</DialogTitle>
          {description && <DialogDescription className="break-all text-left">{description}</DialogDescription>}
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <Input
            autoFocus
            value={name}
            placeholder={placeholder}
            onChange={(event) => setName(event.target.value)}
            aria-label="名称"
          />
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={pending || name.trim() === ""}>
              {pending ? "处理中…" : confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---- 移动对话框：目标目录树选择 ----------------------------------------------

export function MoveDialog({
  open,
  projectId,
  nodePath,
  nodeName,
  isDir,
  onClose,
  onSubmit,
}: {
  open: boolean
  /** 移动目标目录必须完整（增量树只有已展开部分），打开时按需拉一次全量树。 */
  projectId: string
  nodePath: string
  nodeName: string
  isDir: boolean
  onClose: () => void
  onSubmit: (targetDir: string) => Promise<void>
}) {
  const [target, setTarget] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [tree, setTree] = useState<ResourceDirNode | null>(null)
  const [treeLoading, setTreeLoading] = useState(true)

  useEffect(() => {
    if (open) {
      setTarget(null)
      setPending(false)
      setError("")
    }
  }, [open])

  // 打开时拉全量目录树（目标列表要覆盖未展开目录；失败给重试提示）。
  useEffect(() => {
    if (!open) return
    let cancelled = false
    setTreeLoading(true)
    fetchResourceTree(projectId)
      .then((data) => {
        if (!cancelled) setTree(data.tree)
      })
      .catch(() => {
        if (!cancelled) setTree(null)
      })
      .finally(() => {
        if (!cancelled) setTreeLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, projectId])

  // 目录不能移进自身或自身子目录（服务端同样校验 400，这里前置禁选）。
  function forbidden(candidate: string): boolean {
    return isDir && (candidate === nodePath || candidate.startsWith(`${nodePath}/`))
  }

  async function submit() {
    if (target === null || pending) return
    setPending(true)
    setError("")
    try {
      await onSubmit(target)
      onClose()
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setPending(false)
    }
  }

  const rows = tree ? flattenDirs(tree) : []

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onClose()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-left">移动「{nodeName}」</DialogTitle>
          <DialogDescription className="break-all text-left">选择目标目录：{nodePath}</DialogDescription>
        </DialogHeader>
        <ul className="scroll-area max-h-64 space-y-1 rounded-lg border bg-muted/30 p-2" aria-label="目标目录">
          {treeLoading && (
            <li className="px-2 py-1.5 text-sm text-muted-foreground" role="status">
              正在加载目录…
            </li>
          )}
          {!treeLoading && tree === null && (
            <li className="px-2 py-1.5 text-sm text-destructive" role="alert">
              目录加载失败，请关闭后重试。
            </li>
          )}
          {rows.map(({ node, depth }) => {
            const disabled = forbidden(node.path)
            const active = target === node.path
            return (
              <li key={node.path}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setTarget(node.path)}
                  aria-pressed={active}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md border border-transparent px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-40",
                    active && "border-border bg-accent font-medium text-accent-foreground",
                  )}
                  style={{ paddingLeft: depth * 14 + 8 }}
                >
                  {node.path === "" ? <FolderOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                  <span className="min-w-0 truncate">{node.path === "" ? "资源根目录" : node.name}</span>
                  {node.official && (
                    <Badge variant="warning" className="ml-auto">
                      <Shield aria-hidden />
                      官方
                    </Badge>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
            取消
          </Button>
          <Button type="button" disabled={pending || target === null} onClick={() => void submit()}>
            {pending ? "移动中…" : "移动到此处"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---- 删除确认对话框 -----------------------------------------------------------

export function DeleteConfirmDialog({
  open,
  name,
  path,
  onClose,
  onSubmit,
}: {
  open: boolean
  name: string
  path: string
  onClose: () => void
  onSubmit: () => Promise<void>
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (open) {
      setPending(false)
      setError("")
    }
  }, [open])

  async function submit() {
    if (pending) return
    setPending(true)
    setError("")
    try {
      await onSubmit()
      onClose()
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onClose()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-left">删除「{name}」？</DialogTitle>
          <DialogDescription className="break-all text-left">
            {path} —— 删除后不可恢复{path.includes("/") ? "；目录删除会一并移除其中所有条目" : ""}。
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
            取消
          </Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={() => void submit()}>
            {pending ? "删除中…" : "确认删除"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
