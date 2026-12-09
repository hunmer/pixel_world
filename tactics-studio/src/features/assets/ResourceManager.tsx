// ResourceManager.tsx — 统一资源管理器：官方预置资源（official/）与用户资源同树展示，
// 像本地资源文件夹一样管理 —— 新建文件夹 / 上传 / 重命名 / 移动 / 删除 / 文本在线编辑。
// 布局：左目录树（可展开折叠、hover 出操作、official 标「官方资源」）+ 右内容区
// （面包屑 + 工具栏 + 筛选条 + 文件夹行 + 文件网格）；选中文件出详情面板
// （类 / 父引用 / 游戏内容三态 → PATCH meta；图片音频视频预览；文本双击进内联编辑器）。
// 所有变更操作成功后刷新树并尽量保持当前目录与选中项不丢。
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ChevronRight,
  File as FileIcon,
  FilePlus2,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Link2,
  Music,
  Pencil,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Upload,
} from "lucide-react"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { AssetApiError } from "./api.mjs"
import {
  createFolder,
  deleteResource,
  fetchResourceTree,
  moveResource,
  patchResourceMeta,
  renameResource,
  resourceFileUrl,
  saveTextResource,
  uploadResourceFile,
  type ResourceClassDef,
  type ResourceDirNode,
  type ResourceFileNode,
  type ResourceNode,
  type ResourceTreeResponse,
} from "./resourceApi.mjs"

// ---- 纯工具 -----------------------------------------------------------------

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

/** 拼接目录路径与名称（根目录 path 为空串）。 */
function joinPath(dir: string, name: string): string {
  return dir === "" ? name : `${dir}/${name}`
}

/** 父目录路径（根的父 = 根自身语义，返回空串）。 */
function parentPathOf(path: string): string {
  const slash = path.lastIndexOf("/")
  return slash === -1 ? "" : path.slice(0, slash)
}

function isDirNode(node: ResourceNode): node is ResourceDirNode {
  return node.type === "dir"
}

function findDirNode(node: ResourceDirNode, path: string): ResourceDirNode | null {
  if (node.path === path) return node
  for (const child of node.children) {
    if (!isDirNode(child)) continue
    const hit = findDirNode(child, path)
    if (hit) return hit
  }
  return null
}

function findFileNode(node: ResourceDirNode, path: string): ResourceFileNode | null {
  for (const child of node.children) {
    if (child.type === "file") {
      if (child.path === path) return child
    } else {
      const hit = findFileNode(child, path)
      if (hit) return hit
    }
  }
  return null
}

/** 平铺全部目录（含根，用于移动目标选择）。 */
function flattenDirs(node: ResourceDirNode, depth = 0): { node: ResourceDirNode; depth: number }[] {
  const rows = [{ node, depth }]
  for (const child of node.children) {
    if (isDirNode(child)) rows.push(...flattenDirs(child, depth + 1))
  }
  return rows
}

/** 平铺全部文件（用于父资源下拉）。 */
function flattenFiles(node: ResourceDirNode): ResourceFileNode[] {
  const files: ResourceFileNode[] = []
  for (const child of node.children) {
    if (child.type === "file") files.push(child)
    else files.push(...flattenFiles(child))
  }
  return files
}

function isTextMime(mime: string): boolean {
  return mime.startsWith("text/")
}

function fileIconFor(mime: string): typeof FileIcon {
  if (mime.startsWith("image/")) return ImageIcon
  if (mime.startsWith("audio/")) return Music
  if (mime.startsWith("video/")) return Film
  if (isTextMime(mime)) return FileText
  return FileIcon
}

function formatUpdatedAt(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString()
}

function errorText(error: unknown): string {
  return error instanceof AssetApiError ? error.message : error instanceof Error ? error.message : String(error)
}

// ---- 对话框状态 -------------------------------------------------------------

type DialogState =
  | { kind: "new-folder"; dirPath: string }
  | { kind: "new-text"; dirPath: string }
  | { kind: "rename"; path: string; name: string }
  | { kind: "move"; path: string; name: string; isDir: boolean }
  | { kind: "delete"; path: string; name: string }
  | null

/** 文本编辑器会话：打开 → GET file 拉原文 → 修改 → PUT text 保存。 */
interface EditorState {
  path: string
  original: string
  draft: string
  loading: boolean
  saving: boolean
  error: string
}

// ---- 通用名称输入对话框（新建文件夹 / 新建文本 / 重命名共用） -------------------

function NameDialog({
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

function MoveDialog({
  open,
  nodePath,
  nodeName,
  isDir,
  tree,
  onClose,
  onSubmit,
}: {
  open: boolean
  nodePath: string
  nodeName: string
  isDir: boolean
  tree: ResourceDirNode
  onClose: () => void
  onSubmit: (targetDir: string) => Promise<void>
}) {
  const [target, setTarget] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (open) {
      setTarget(null)
      setPending(false)
      setError("")
    }
  }, [open])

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

  const rows = flattenDirs(tree)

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

function DeleteConfirmDialog({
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

// ---- 目录树节点行 -------------------------------------------------------------

function DirTreeNodeRow({
  node,
  depth,
  selectedPath,
  expanded,
  onSelect,
  onToggle,
  onNewSubFolder,
  onRename,
  onMove,
  onDelete,
}: {
  node: ResourceDirNode
  depth: number
  selectedPath: string
  expanded: ReadonlySet<string>
  onSelect: (path: string) => void
  onToggle: (path: string) => void
  onNewSubFolder: (dirPath: string) => void
  onRename: (node: ResourceDirNode) => void
  onMove: (node: ResourceDirNode) => void
  onDelete: (node: ResourceDirNode) => void
}) {
  const isRoot = node.path === ""
  const isOpen = expanded.has(node.path)
  const active = selectedPath === node.path
  const subDirs = node.children.filter(isDirNode)

  return (
    <li>
      <div
        className={cn(
          "group flex items-center gap-1 rounded-md pr-1 transition-colors hover:bg-muted",
          active && "bg-accent font-medium text-accent-foreground",
        )}
        style={{ paddingLeft: depth * 12 + 2 }}
      >
        <button
          type="button"
          aria-label={isOpen ? `折叠 ${node.name || "根目录"}` : `展开 ${node.name || "根目录"}`}
          onClick={() => onToggle(node.path)}
          className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ChevronRight className={cn("size-4 text-muted-foreground transition-transform", isOpen && "rotate-90")} aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => onSelect(node.path)}
          aria-current={active ? "true" : undefined}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-1.5 text-left text-sm focus-visible:outline-2 focus-visible:outline-ring"
        >
          {isOpen ? (
            <FolderOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          ) : (
            <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className="min-w-0 truncate">{isRoot ? "资源根目录" : node.name}</span>
          {node.official && (
            <Badge variant="warning" className="gap-0.5 px-1.5 text-[10px]" title="官方资源：全局共享，改动影响所有项目">
              <Shield aria-hidden />
              官方资源
            </Badge>
          )}
        </button>
        <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`在 ${node.name || "根目录"} 下新建文件夹`}
            title="新建子文件夹"
            onClick={() => onNewSubFolder(node.path)}
          >
            <FolderPlus />
          </Button>
          {!isRoot && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`重命名 ${node.name}`}
                title="重命名"
                onClick={() => onRename(node)}
              >
                <Pencil />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`移动 ${node.name}`}
                title="移动"
                onClick={() => onMove(node)}
              >
                <FolderInput />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`删除 ${node.name}`}
                title="删除"
                onClick={() => onDelete(node)}
              >
                <Trash2 />
              </Button>
            </>
          )}
        </span>
      </div>
      {isOpen && subDirs.length > 0 && (
        <ul>
          {subDirs.map((child) => (
            <DirTreeNodeRow
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              expanded={expanded}
              onSelect={onSelect}
              onToggle={onToggle}
              onNewSubFolder={onNewSubFolder}
              onRename={onRename}
              onMove={onMove}
              onDelete={onDelete}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

// ---- 文件详情面板 -------------------------------------------------------------

function FileDetailPanel({
  projectId,
  file,
  classes,
  allFiles,
  busy,
  error,
  onPatchMeta,
  onOpenEditor,
}: {
  projectId: string
  file: ResourceFileNode
  classes: ResourceClassDef[]
  allFiles: ResourceFileNode[]
  busy: boolean
  error: string
  onPatchMeta: (patch: { class?: string; parentId?: string | null; inGame?: boolean | null }) => void
  onOpenEditor: (file: ResourceFileNode) => void
}) {
  const parentOptions = allFiles.filter((candidate) => candidate.id !== file.id)
  const inGameValue = file.inGame === null ? "default" : file.inGame ? "yes" : "no"
  const classLabel = classes.find((item) => item.key === file.class)?.label

  return (
    <section className="scroll-area max-h-72 shrink-0 overflow-y-auto rounded-xl border bg-card p-4" aria-label="资源详情">
      <div className="grid gap-4 md:grid-cols-[minmax(0,220px)_minmax(0,1fr)]">
        {/* 预览区：图片直接显示；音频/视频控件播放；文本给编辑入口。 */}
        <div className="grid min-h-32 place-items-center rounded-lg border bg-muted/30 p-3">
          {file.mime.startsWith("image/") ? (
            <img
              src={resourceFileUrl(projectId, file.path, file.sha256)}
              alt={`${file.name} 预览`}
              className="max-h-48 object-contain"
            />
          ) : file.mime.startsWith("audio/") ? (
            <div className="w-full space-y-2 text-center">
              <Music className="mx-auto size-8 text-muted-foreground" aria-hidden />
              <audio controls preload="none" src={resourceFileUrl(projectId, file.path, file.sha256)} className="w-full" />
            </div>
          ) : file.mime.startsWith("video/") ? (
            <video controls preload="metadata" src={resourceFileUrl(projectId, file.path, file.sha256)} className="max-h-48 w-full bg-black" />
          ) : isTextMime(file.mime) ? (
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenEditor(file)}>
              <FileText aria-hidden />
              打开文本编辑器
            </Button>
          ) : (
            <FileIcon className="size-8 text-muted-foreground" aria-hidden />
          )}
        </div>

        {/* 字段区：只读属性 + 可编辑元数据（类 / 父引用 / 游戏内容三态）。 */}
        <div className="min-w-0 space-y-3">
          <div className="space-y-1">
            <p className="truncate text-sm font-medium">{file.name}</p>
            <p className="break-all font-mono text-[11px] text-muted-foreground">{file.path}</p>
            <p className="font-mono text-[11px] text-muted-foreground">
              id {file.id} · {file.mime} · {formatBytes(file.bytes)} · {formatUpdatedAt(file.updatedAt)}
            </p>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <label className="space-y-1 text-xs text-muted-foreground">
              <span>资源类</span>
              <Select
                value={file.class}
                disabled={busy}
                onValueChange={(key) => onPatchMeta({ class: key })}
              >
                <SelectTrigger className="h-8 w-full text-xs" aria-label="资源类">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {classes.map((item) => (
                    <SelectItem key={item.key} value={item.key}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>

            <label className="space-y-1 text-xs text-muted-foreground">
              <span>父资源</span>
              <Select
                value={file.parentId ?? "__none__"}
                disabled={busy}
                onValueChange={(value) => onPatchMeta({ parentId: value === "__none__" ? null : value })}
              >
                <SelectTrigger className="h-8 w-full text-xs" aria-label="父资源">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">无</SelectItem>
                  {parentOptions.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      {candidate.label || candidate.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>

            <label className="space-y-1 text-xs text-muted-foreground">
              <span>游戏内容（当前生效：{file.effectiveInGame ? "游戏内容" : "开发资料"}）</span>
              <Select value={inGameValue} disabled={busy} onValueChange={(value) => onPatchMeta({ inGame: value === "default" ? null : value === "yes" })}>
                <SelectTrigger className="h-8 w-full text-xs" aria-label="游戏内容">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">跟随类默认{classLabel ? `（${classLabel}）` : ""}</SelectItem>
                  <SelectItem value="yes">是（游戏内容）</SelectItem>
                  <SelectItem value="no">否（开发资料）</SelectItem>
                </SelectContent>
              </Select>
            </label>
          </div>

          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}

// ---- 主组件 -------------------------------------------------------------------

export function ResourceManager({ projectId }: { projectId: string }) {
  // —— 目录树数据 ——
  const [treeData, setTreeData] = useState<ResourceTreeResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [treeError, setTreeError] = useState("")

  // —— 导航与选中（只存路径；节点每次渲染从树里派生，刷新后自然保持或丢弃）——
  const [dirPath, setDirPath] = useState("")
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())

  // —— 筛选（全部前端过滤）——
  const [classFilter, setClassFilter] = useState("all")
  const [scopeFilter, setScopeFilter] = useState<"all" | "ingame" | "dev">("all")
  const [searchInput, setSearchInput] = useState("")

  // —— 对话框 / 编辑器 / 操作反馈 ——
  const [dialog, setDialog] = useState<DialogState>(null)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [metaBusy, setMetaBusy] = useState(false)
  const [metaError, setMetaError] = useState("")
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState("")

  const uploadInputRef = useRef<HTMLInputElement | null>(null)
  const dirPathRef = useRef("")
  const editorRef = useRef<EditorState | null>(null)
  const initializedRef = useRef(false)
  const seqRef = useRef(0)

  useEffect(() => {
    editorRef.current = editor
  }, [editor])

  /** 刷新树：修剪展开集合、回退失效目录、关闭目标已消失的编辑器，尽量保持当前状态。 */
  const reload = useCallback(async () => {
    const mySeq = ++seqRef.current
    setLoading(true)
    setTreeError("")
    try {
      const result = await fetchResourceTree(projectId)
      if (mySeq !== seqRef.current) return
      setTreeData(result)
      const firstLoad = !initializedRef.current
      setExpanded((current) => {
        const next = new Set<string>()
        for (const path of current) {
          if (path === "" || findDirNode(result.tree, path)) next.add(path)
        }
        next.add("")
        // 首次加载：自动展开根与根下的 official 目录（官方资源一眼可见）。
        if (firstLoad) {
          for (const child of result.tree.children) {
            if (isDirNode(child) && child.official) next.add(child.path)
          }
        }
        return next
      })
      if (!findDirNode(result.tree, dirPathRef.current)) {
        let parent = parentPathOf(dirPathRef.current)
        while (parent !== "" && !findDirNode(result.tree, parent)) parent = parentPathOf(parent)
        dirPathRef.current = parent
        setDirPath(parent)
      }
      if (editorRef.current && !findFileNode(result.tree, editorRef.current.path)) {
        setEditor(null)
      }
      initializedRef.current = true
    } catch (error) {
      if (mySeq === seqRef.current) setTreeError(errorText(error))
    } finally {
      if (mySeq === seqRef.current) setLoading(false)
    }
  }, [projectId])

  // projectId 变化：复位导航与筛选（编辑器一并关闭），重新拉树。
  useEffect(() => {
    dirPathRef.current = ""
    setDirPath("")
    setSelectedFilePath(null)
    setExpanded(new Set())
    setClassFilter("all")
    setScopeFilter("all")
    setSearchInput("")
    setDialog(null)
    setEditor(null)
    setMetaError("")
    setUploadError("")
    initializedRef.current = false
    void reload()
  }, [projectId, reload])

  // —— 派生数据 ——
  const root = treeData?.tree ?? null
  const currentDir = root ? (findDirNode(root, dirPath) ?? root) : null
  const selectedNode = root && selectedFilePath !== null ? findFileNode(root, selectedFilePath) : null
  const classes = treeData?.classes ?? []
  const allFiles = useMemo(() => (root ? flattenFiles(root) : []), [root])

  const subDirs = currentDir?.children.filter(isDirNode) ?? []
  const files = currentDir?.children.filter((child): child is ResourceFileNode => child.type === "file") ?? []

  const keyword = searchInput.trim().toLowerCase()
  const visibleFiles = files.filter((file) => {
    if (classFilter !== "all" && file.class !== classFilter) return false
    if (scopeFilter === "ingame" && !file.effectiveInGame) return false
    if (scopeFilter === "dev" && file.effectiveInGame) return false
    if (keyword !== "" && !file.name.toLowerCase().includes(keyword)) return false
    return true
  })
  const visibleDirs = keyword === "" ? subDirs : subDirs.filter((node) => node.name.toLowerCase().includes(keyword))

  /** 工具栏重命名/移动/删除的作用对象：优先选中文件，否则当前目录（根目录不可改）。 */
  const opsTarget: { path: string; name: string; isDir: boolean } | null = selectedNode
    ? { path: selectedNode.path, name: selectedNode.name, isDir: false }
    : currentDir && currentDir.path !== ""
      ? { path: currentDir.path, name: currentDir.name, isDir: true }
      : null

  // —— 导航 ——
  function changeDir(path: string) {
    dirPathRef.current = path
    setDirPath(path)
    setSelectedFilePath(null)
    setExpanded((current) => (current.has(path) ? current : new Set([...current, path])))
  }

  function toggleExpanded(path: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  // —— 编辑器 ——
  const openEditor = useCallback(
    (file: ResourceFileNode) => {
      setEditor({ path: file.path, original: "", draft: "", loading: true, saving: false, error: "" })
      void fetch(resourceFileUrl(projectId, file.path, file.sha256))
        .then(async (response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          return response.text()
        })
        .then((text) => {
          setEditor((current) =>
            current && current.path === file.path ? { ...current, original: text, draft: text, loading: false } : current,
          )
        })
        .catch(() => {
          setEditor((current) =>
            current && current.path === file.path ? { ...current, loading: false, error: "文本加载失败，请重试。" } : current,
          )
        })
    },
    [projectId],
  )

  async function saveEditor() {
    const current = editorRef.current
    if (!current || current.loading || current.saving) return
    setEditor({ ...current, saving: true, error: "" })
    try {
      await saveTextResource(projectId, current.path, current.draft)
      const saved = current.draft
      await reload()
      setEditor((latest) => (latest && latest.path === current.path ? { ...latest, original: saved, saving: false } : latest))
    } catch (error) {
      setEditor((latest) => (latest && latest.path === current.path ? { ...latest, saving: false, error: errorText(error) } : latest))
    }
  }

  // —— 元数据 PATCH（详情面板三个下拉共用）——
  async function patchMeta(file: ResourceFileNode, patch: { class?: string; parentId?: string | null; inGame?: boolean | null }) {
    setMetaBusy(true)
    setMetaError("")
    try {
      await patchResourceMeta(projectId, file.path, patch)
      await reload()
    } catch (error) {
      setMetaError(errorText(error))
    } finally {
      setMetaBusy(false)
    }
  }

  // —— 上传（多选文件，逐个上传到当前目录）——
  async function handleUploadFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return
    setUploading(true)
    setUploadError("")
    const failures: string[] = []
    for (const file of Array.from(fileList)) {
      try {
        const bytes = await file.arrayBuffer()
        const mime = file.type || "application/octet-stream"
        await uploadResourceFile(projectId, joinPath(dirPathRef.current, file.name), bytes, mime)
      } catch (error) {
        failures.push(`${file.name}：${errorText(error)}`)
      }
    }
    if (uploadInputRef.current) uploadInputRef.current.value = ""
    setUploading(false)
    if (failures.length > 0) setUploadError(`部分文件上传失败 —— ${failures.join("；")}`)
    await reload()
  }

  // —— 面包屑段 ——
  const breadcrumb = useMemo(() => {
    const rows: { label: string; path: string }[] = [{ label: "资源根目录", path: "" }]
    if (dirPath !== "") {
      let acc = ""
      for (const segment of dirPath.split("/")) {
        acc = acc === "" ? segment : `${acc}/${segment}`
        rows.push({ label: segment, path: acc })
      }
    }
    return rows
  }, [dirPath])

  // —— 渲染 ——
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="grid min-h-0 flex-1 gap-4 md:h-full md:grid-cols-[260px_minmax(0,1fr)]">
        {/* 左：目录树 */}
        <aside className="scroll-area flex min-h-0 flex-col rounded-xl border bg-card p-2" aria-label="资源目录树">
          <h2 className="px-2 pb-2 pt-1 text-xs font-medium text-muted-foreground">
            资源目录{allFiles.length > 0 ? ` · ${allFiles.length} 个文件` : ""}
          </h2>
          {root && <DirTreeNodeRow
            node={root}
            depth={0}
            selectedPath={dirPath}
            expanded={expanded}
            onSelect={changeDir}
            onToggle={toggleExpanded}
            onNewSubFolder={(path) => setDialog({ kind: "new-folder", dirPath: path })}
            onRename={(node) => setDialog({ kind: "rename", path: node.path, name: node.name })}
            onMove={(node) => setDialog({ kind: "move", path: node.path, name: node.name, isDir: true })}
            onDelete={(node) => setDialog({ kind: "delete", path: node.path, name: node.name })}
          />}
        </aside>

        {/* 右：内容区 */}
        <section className="flex min-h-0 flex-col gap-3">
          {/* 面包屑 */}
          <nav aria-label="当前目录" className="flex min-w-0 flex-wrap items-center gap-1 text-sm">
            {breadcrumb.map((row, index) => (
              <span key={row.path} className="flex min-w-0 items-center gap-1">
                {index > 0 && <span className="text-muted-foreground">/</span>}
                <button
                  type="button"
                  onClick={() => changeDir(row.path)}
                  className={cn(
                    "min-w-0 truncate rounded-md px-1.5 py-0.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                    index === breadcrumb.length - 1 ? "font-medium text-foreground" : "text-muted-foreground",
                  )}
                >
                  {row.label}
                </button>
              </span>
            ))}
          </nav>

          {/* 工具栏 */}
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={uploadInputRef}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                void handleUploadFiles(event.target.files)
              }}
            />
            <Button type="button" size="sm" disabled={uploading} onClick={() => uploadInputRef.current?.click()}>
              <Upload aria-hidden />
              {uploading ? "上传中…" : "上传文件"}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setDialog({ kind: "new-folder", dirPath })}>
              <FolderPlus aria-hidden />
              新建文件夹
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setDialog({ kind: "new-text", dirPath })}>
              <FilePlus2 aria-hidden />
              新建文本
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!opsTarget}
              title={opsTarget ? `重命名 ${opsTarget.name}` : "选中文件或进入子文件夹后可用"}
              onClick={() => {
                if (opsTarget) setDialog({ kind: "rename", path: opsTarget.path, name: opsTarget.name })
              }}
            >
              <Pencil aria-hidden />
              重命名
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!opsTarget}
              title={opsTarget ? `移动 ${opsTarget.name}` : "选中文件或进入子文件夹后可用"}
              onClick={() => {
                if (opsTarget) setDialog({ kind: "move", path: opsTarget.path, name: opsTarget.name, isDir: opsTarget.isDir })
              }}
            >
              <FolderInput aria-hidden />
              移动
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!opsTarget}
              title={opsTarget ? `删除 ${opsTarget.name}` : "选中文件或进入子文件夹后可用"}
              onClick={() => {
                if (opsTarget) setDialog({ kind: "delete", path: opsTarget.path, name: opsTarget.name })
              }}
            >
              <Trash2 aria-hidden />
              删除
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={loading} onClick={() => void reload()}>
              <RefreshCw aria-hidden />
              刷新
            </Button>
          </div>

          {/* 筛选条 */}
          <div className="flex flex-wrap items-center gap-2">
            <Select value={classFilter} onValueChange={setClassFilter}>
              <SelectTrigger className="h-8 w-40" aria-label="按资源类筛选">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部类</SelectItem>
                {classes.map((item) => (
                  <SelectItem key={item.key} value={item.key}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex gap-1" role="group" aria-label="内容范围">
              {(
                [
                  { key: "all", label: "全部" },
                  { key: "ingame", label: "游戏内容" },
                  { key: "dev", label: "开发资料" },
                ] as const
              ).map((item) => (
                <Button
                  key={item.key}
                  type="button"
                  size="sm"
                  variant={scopeFilter === item.key ? "default" : "outline"}
                  aria-pressed={scopeFilter === item.key}
                  onClick={() => setScopeFilter(item.key)}
                >
                  {item.label}
                </Button>
              ))}
            </div>
            <div className="relative ml-auto">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                className="h-8 w-52 pl-8"
                placeholder="搜索名称…"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                aria-label="按名称搜索"
              />
            </div>
          </div>

          {uploadError && (
            <p className="text-sm text-destructive" role="alert">
              {uploadError}
            </p>
          )}
          {treeError && (
            <div className="text-sm" role="alert">
              <p className="text-destructive">{treeError}</p>
              <Button className="mt-2" variant="outline" size="sm" onClick={() => void reload()}>
                重试
              </Button>
            </div>
          )}

          {/* 内容网格（内部滚动） */}
          <div className="scroll-area min-h-0 flex-1 rounded-xl border bg-card p-3">
            {loading && !root && (
              <p className="py-2 text-sm text-muted-foreground" role="status">
                正在加载资源目录…
              </p>
            )}
            {root && (
              <>
                {visibleDirs.length === 0 && visibleFiles.length === 0 && (
                  <p className="py-2 text-sm text-muted-foreground">
                    {files.length === 0 && subDirs.length === 0 ? "此目录为空。上传文件或新建文件夹开始整理资源。" : "没有符合筛选条件的条目。"}
                  </p>
                )}
                {visibleDirs.length > 0 && (
                  <ul className="flex flex-wrap gap-2 pb-3">
                    {visibleDirs.map((node) => (
                      <li key={node.path}>
                        <button
                          type="button"
                          onClick={() => changeDir(node.path)}
                          className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2 text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                          <span className="max-w-48 truncate">{node.name}</span>
                          {node.official && (
                            <Badge variant="warning" className="gap-0.5 px-1.5 text-[10px]">
                              <Shield aria-hidden />
                              官方
                            </Badge>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {visibleFiles.length > 0 && (
                  <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                    {visibleFiles.map((file) => {
                      const Icon = fileIconFor(file.mime)
                      const active = selectedFilePath === file.path
                      return (
                        <li key={file.path}>
                          <button
                            type="button"
                            aria-pressed={active}
                            onClick={() => setSelectedFilePath(file.path)}
                            onDoubleClick={() => {
                              if (isTextMime(file.mime)) openEditor(file)
                            }}
                            title={isTextMime(file.mime) ? "单击选中；双击打开文本编辑器" : file.path}
                            className={cn(
                              "flex w-full flex-col gap-2 rounded-xl border bg-background p-3 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                              active && "border-primary bg-accent/40",
                            )}
                          >
                            <div className="grid h-20 place-items-center overflow-hidden rounded-lg bg-muted/40">
                              {file.mime.startsWith("image/") ? (
                                <img
                                  src={resourceFileUrl(projectId, file.path, file.sha256)}
                                  alt=""
                                  loading="lazy"
                                  className="h-full w-full object-contain"
                                />
                              ) : (
                                <Icon className="size-8 text-muted-foreground" aria-hidden />
                              )}
                            </div>
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-medium">{file.label || file.name}</span>
                              <span className="mt-0.5 block text-[11px] text-muted-foreground">{formatBytes(file.bytes)}</span>
                              <span className="mt-1 flex flex-wrap items-center gap-1">
                                {classes.find((item) => item.key === file.class) && (
                                  <Badge variant="outline" className="px-1.5 text-[10px]">
                                    {classes.find((item) => item.key === file.class)?.label}
                                  </Badge>
                                )}
                                {file.official && (
                                  <Badge variant="warning" className="gap-0.5 px-1.5 text-[10px]" title="官方资源：全局共享，改动影响所有项目">
                                    <Shield aria-hidden />
                                    官方
                                  </Badge>
                                )}
                                {file.parentId !== null && (
                                  <Badge variant="outline" className="gap-0.5 px-1.5 text-[10px]" title={`父资源 ${file.parentId}`}>
                                    <Link2 aria-hidden />
                                    引用
                                  </Badge>
                                )}
                                {file.effectiveInGame ? (
                                  <span className="ml-0.5 inline-flex items-center gap-1 text-[10px] text-emerald-700 dark:text-emerald-300" title="游戏内容：进入游戏包">
                                    <span className="size-2 rounded-full bg-emerald-500" aria-hidden />
                                    游戏内容
                                  </span>
                                ) : (
                                  <Badge variant="secondary" className="px-1.5 text-[10px]" title="开发资料：不进入游戏包">
                                    开发资料
                                  </Badge>
                                )}
                              </span>
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </>
            )}
          </div>

          {/* 详情面板 / 文本编辑器（选中或编辑时占据底部） */}
          {editor ? (
            <section className="shrink-0 rounded-xl border bg-card p-4" aria-label="文本编辑器">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{editor.path.split("/").pop() ?? editor.path}</p>
                  <p className="break-all font-mono text-[11px] text-muted-foreground">{editor.path}</p>
                </div>
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    disabled={editor.loading || editor.saving || editor.draft === editor.original}
                    onClick={() => void saveEditor()}
                  >
                    {editor.saving ? "保存中…" : "保存"}
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={editor.saving} onClick={() => setEditor(null)}>
                    取消
                  </Button>
                </div>
              </div>
              {editor.loading ? (
                <p className="py-4 text-sm text-muted-foreground" role="status">
                  正在加载文本…
                </p>
              ) : (
                <>
                  <Textarea
                    className="min-h-48 font-mono text-xs"
                    value={editor.draft}
                    spellCheck={false}
                    aria-label="文本内容"
                    onChange={(event) =>
                      setEditor((current) => (current ? { ...current, draft: event.target.value } : current))
                    }
                  />
                  {editor.error && (
                    <p className="pt-2 text-sm text-destructive" role="alert">
                      {editor.error}
                    </p>
                  )}
                </>
              )}
            </section>
          ) : selectedNode ? (
            <FileDetailPanel
              projectId={projectId}
              file={selectedNode}
              classes={classes}
              allFiles={allFiles}
              busy={metaBusy}
              error={metaError}
              onPatchMeta={(patch) => void patchMeta(selectedNode, patch)}
              onOpenEditor={openEditor}
            />
          ) : null}
        </section>
      </div>

      {/* 对话框们 */}
      {dialog?.kind === "new-folder" && (
        <NameDialog
          open
          title="新建文件夹"
          description={`位置：${dialog.dirPath === "" ? "资源根目录" : dialog.dirPath}`}
          placeholder="文件夹名称"
          confirmLabel="创建"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await createFolder(projectId, joinPath(dialog.dirPath, name))
            await reload()
          }}
        />
      )}
      {dialog?.kind === "new-text" && (
        <NameDialog
          open
          title="新建文本文件"
          description={`位置：${dialog.dirPath === "" ? "资源根目录" : dialog.dirPath}（默认 .md，可含其他后缀）`}
          initialName="新文档.md"
          placeholder="文件名，如 剧本.md"
          confirmLabel="创建"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            const fileName = name.includes(".") ? name : `${name}.md`
            const path = joinPath(dialog.dirPath, fileName)
            await saveTextResource(projectId, path, "")
            await reload()
            setSelectedFilePath(path)
          }}
        />
      )}
      {dialog?.kind === "rename" && (
        <NameDialog
          open
          title="重命名"
          description={dialog.path}
          initialName={dialog.name}
          placeholder="新名称"
          confirmLabel="重命名"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await renameResource(projectId, dialog.path, name)
            await reload()
          }}
        />
      )}
      {dialog?.kind === "move" && root && (
        <MoveDialog
          open
          nodePath={dialog.path}
          nodeName={dialog.name}
          isDir={dialog.isDir}
          tree={root}
          onClose={() => setDialog(null)}
          onSubmit={async (targetDir) => {
            await moveResource(projectId, dialog.path, targetDir)
            await reload()
          }}
        />
      )}
      {dialog?.kind === "delete" && (
        <DeleteConfirmDialog
          open
          name={dialog.name}
          path={dialog.path}
          onClose={() => setDialog(null)}
          onSubmit={async () => {
            await deleteResource(projectId, dialog.path)
            // 删除的是当前目录或选中文件时先归位，再刷新。
            if (dirPathRef.current === dialog.path || dirPathRef.current.startsWith(`${dialog.path}/`)) {
              const parent = parentPathOf(dialog.path)
              dirPathRef.current = parent
              setDirPath(parent)
            }
            if (selectedFilePath === dialog.path) setSelectedFilePath(null)
            await reload()
          }}
        />
      )}
    </div>
  )
}
