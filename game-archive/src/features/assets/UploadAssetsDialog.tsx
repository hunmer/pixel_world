// UploadAssetsDialog.tsx — 批量上传素材对话框：多选图片/文本文件 → 统一目标
// 位置 → 自动建档（PUT 描述符）并上传字节（POST blob）。目标选择为扁平一级：
// 图片类素材（地形/植物/建筑/角色）各一个入口，文本素材直接展开为「剧本」
// 「设定文档」两个入口（即上传落点，省去先选类型再选分类的两级操作）。
// 每文件独立状态，预检失败或上传出错只标记该文件，不阻塞其余文件。素材 ID
// 由文件名 slug 派生，与库内及批内冲突时自动加序号后缀；成功后经 onUploaded
// 通知外层刷新列表。对话框自包含错误展示（不依赖 FeedbackProvider，可在任意
// 工作区挂载）。
import { useEffect, useRef, useState } from "react"
import { AlertCircle, CheckCircle2, FileText, Loader2, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { listAssets, putAsset, uploadAssetBlob } from "./api"
import {
  CREATABLE_ASSET_KINDS,
  IMAGE_TYPES,
  KIND_LABELS,
  TEXT_CATEGORIES,
  TEXT_CATEGORY_LABELS,
  defaultDescriptor,
  formatBytes,
  isTextFile,
  precheckUpload,
  slugifyAssetId,
  textContentType,
  type CreatableAssetKind,
  type TextCategory,
} from "./descriptor.mjs"

const IMAGE_ACCEPT = IMAGE_TYPES.join(",")
const TEXT_ACCEPT = ".txt,.md,.markdown,text/plain,text/markdown"

/** 上传目标（判别联合）：一个按钮 = 一个明确落点。图片类按 kind 直达；
 *  文本类自带必填的二级分类（剧本/设定文档），kind 收窄后 category 必存在。 */
type UploadTarget =
  | { key: string; label: string; kind: Exclude<CreatableAssetKind, "text" | "effect" | "skill" | "stage"> }
  | { key: string; label: string; kind: "text"; category: TextCategory }

/** 扁平目标列表：图片类素材在前，文本二级分类（剧本/设定文档）殿后；
 *  特效/技能是纯描述符（无字节上传），不提供批量上传入口。 */
const UPLOAD_TARGETS: readonly UploadTarget[] = [
  ...CREATABLE_ASSET_KINDS.flatMap((kind): UploadTarget[] =>
    kind === "text" || kind === "effect" || kind === "skill" || kind === "stage" ? [] : [{ key: kind, label: KIND_LABELS[kind], kind }],
  ),
  ...TEXT_CATEGORIES.map((category) => ({
    key: `text-${category}`,
    label: TEXT_CATEGORY_LABELS[category],
    kind: "text" as const,
    category,
  })),
]

interface UploadItem {
  key: string
  file: File
  name: string
  id: string
  previewUrl: string
  /** 图片预览；文本文件无对象 URL（回收逻辑跳过空串）。 */
  isText: boolean
  status: "ready" | "uploading" | "done" | "error"
  message: string
}

export interface UploadAssetsDialogProps {
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 任一文件上传成功后触发（外层刷新素材列表）。 */
  onUploaded?: () => void
}

/** 在 used 集合内找不冲突的 id：base 冲突时追加 -2、-3… */
function uniqueId(base: string, used: Set<string>): string {
  if (!used.has(base)) return base
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`
    if (!used.has(candidate)) return candidate
  }
}

/** 浏览器解码图片尺寸（预检用；失败返回 null）。 */
async function decodeImageSize(file: File): Promise<{ width: number; height: number } | null> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    const loaded = new Promise<boolean>((resolve) => {
      image.onload = () => resolve(true)
      image.onerror = () => resolve(false)
    })
    image.src = url
    if (!(await loaded)) return null
    return { width: image.naturalWidth, height: image.naturalHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

function describeError(error: unknown): string {
  if (error instanceof Error && "status" in error && typeof (error as { status?: unknown }).status === "number") {
    const apiError = error as { message?: string; path?: string; status: number }
    return `${apiError.message ?? "请求失败"}${apiError.path ? `（${apiError.path}）` : ""}`
  }
  return error instanceof Error ? error.message : String(error)
}

let keyCounter = 0

export function UploadAssetsDialog({ projectId, open, onOpenChange, onUploaded }: UploadAssetsDialogProps) {
  const [target, setTarget] = useState<UploadTarget>(UPLOAD_TARGETS[0])
  const [items, setItems] = useState<UploadItem[]>([])
  /** 最近一次选择的文件里与当前位置不匹配、被忽略的提示（空串 = 无）。 */
  const [rejectMessage, setRejectMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const [libraryIds, setLibraryIds] = useState<Set<string>>(new Set())
  const fileInputRef = useRef<HTMLInputElement>(null)
  const isTextKind = target.kind === "text"

  // 切换目标丢弃旧列表（图片/文本文件不可混用，预览 URL 需回收）。
  function switchTarget(next: UploadTarget) {
    if (busy || next.key === target.key) return
    for (const item of items) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
    }
    setTarget(next)
    setItems([])
    setRejectMessage("")
  }

  // 打开时拉一次现有 ID 集合（派生 id 查重用）；清空上次会话残留。
  useEffect(() => {
    if (!open) return
    setItems([])
    setRejectMessage("")
    listAssets(projectId)
      .then((library) => setLibraryIds(new Set(library.assets.map((asset) => asset.id))))
      .catch(() => setLibraryIds(new Set()))
  }, [open, projectId])

  function patchItem(key: string, patch: Partial<UploadItem>) {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  }

  function addFiles(files: FileList | File[]) {
    // 目标落点决定文件过滤与预览形态（文本目标不建对象 URL）。
    // 纯计算放 setState 外：不匹配的文件不静默吞掉，而是给出可见提示。
    const textMode = target.kind === "text"
    const used = new Set([...libraryIds, ...items.map((item) => item.id)])
    const additions: UploadItem[] = []
    const rejected: string[] = []
    for (const file of Array.from(files)) {
      // 按当前目标过滤：图片目标只收图片 MIME，文本目标按扩展名/MIME 兜底判定。
      const accepted = textMode ? isTextFile(file) : IMAGE_TYPES.includes(file.type)
      if (!accepted) {
        rejected.push(file.name)
        continue
      }
      const name = file.name.replace(/\.[^.]+$/, "") || file.name
      const id = uniqueId(slugifyAssetId(name), used)
      used.add(id)
      additions.push({
        key: `upload-${keyCounter++}`,
        file,
        name,
        id,
        previewUrl: textMode ? "" : URL.createObjectURL(file),
        isText: textMode,
        status: "ready",
        message: "",
      })
    }
    if (additions.length > 0) setItems([...items, ...additions])
    setRejectMessage(
      rejected.length > 0
        ? `已忽略 ${rejected.length} 个与当前位置不匹配的文件（${textMode ? "仅接受 TXT / Markdown 文本" : "仅接受 PNG / JPEG / WebP / GIF 图片"}）：${rejected.slice(0, 3).join("、")}${rejected.length > 3 ? " 等" : ""}`
        : "",
    )
  }

  function removeItem(key: string) {
    setItems((current) => {
      const target = current.find((item) => item.key === key)
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl)
      return current.filter((item) => item.key !== key)
    })
  }

  async function uploadAll() {
    const pending = items.filter((item) => item.status === "ready" || item.status === "error")
    if (pending.length === 0) return
    setBusy(true)
    let anySuccess = false
    // 文本目标按落点分类建档（target.kind 收窄为 "text" 后 category 必存在）。
    const uploadTarget = target
    try {
      for (const item of pending) {
        patchItem(item.key, { status: "uploading", message: "" })
        try {
          const size = uploadTarget.kind === "text" ? null : await decodeImageSize(item.file)
          const descriptor = defaultDescriptor(
            uploadTarget.kind === "text"
              ? { id: item.id, kind: uploadTarget.kind, name: item.name, category: uploadTarget.category }
              : { id: item.id, kind: uploadTarget.kind, name: item.name, image: `local://${item.id}` },
          )
          const precheck = precheckUpload({
            file: item.file,
            width: size?.width ?? -1,
            height: size?.height ?? -1,
            descriptor,
          })
          if (precheck) {
            patchItem(item.key, { status: "error", message: precheck.error })
            continue
          }
          await putAsset(projectId, item.id, descriptor)
          const bytes = await item.file.arrayBuffer()
          const result = await uploadAssetBlob(projectId, item.id, bytes, {
            // .md 文件浏览器常报空 MIME：按扩展名兜底成文本 Content-Type。
            contentType:
              uploadTarget.kind === "text" ? (textContentType(item.file) ?? item.file.type) : item.file.type,
            sha256: await sha256Hex(bytes),
          })
          patchItem(item.key, {
            status: "done",
            message:
              uploadTarget.kind === "text"
                ? formatBytes(result.asset.bytes ?? item.file.size)
                : `${result.asset.width} × ${result.asset.height}`,
          })
          anySuccess = true
        } catch (error) {
          patchItem(item.key, { status: "error", message: describeError(error) })
        }
      }
    } finally {
      setBusy(false)
      if (anySuccess) onUploaded?.()
    }
  }

  const pendingCount = items.filter((item) => item.status === "ready" || item.status === "error").length
  const doneCount = items.filter((item) => item.status === "done").length

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!busy} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>上传素材</DialogTitle>
          <DialogDescription>
            {isTextKind
              ? "选择文本文件（剧本 / 设定文档）批量建档上传；素材 ID 由文件名自动派生（冲突自动加序号）。"
              : "选择图片文件批量建档上传；素材 ID 由文件名自动派生（冲突自动加序号），描述符细节可稍后在素材编辑中调整。"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">位置</span>
            {UPLOAD_TARGETS.map((candidate) => (
              <Button
                key={candidate.key}
                type="button"
                size="sm"
                variant={candidate.key === target.key ? "default" : "outline"}
                onClick={() => switchTarget(candidate)}
                disabled={busy}
              >
                {candidate.label}
              </Button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy}
            className="flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-8 text-sm text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
          >
            <Upload className="size-5" aria-hidden />
            <span>
              {isTextKind
                ? "点击选择文本文件（可多选，TXT / Markdown，最大 1 MB）"
                : "点击选择图片文件（可多选，PNG / JPEG / WebP / GIF）"}
            </span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept={isTextKind ? TEXT_ACCEPT : IMAGE_ACCEPT}
            multiple
            hidden
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files)
              event.target.value = ""
            }}
          />

          {rejectMessage && (
            <p className="flex items-start gap-1.5 text-xs text-destructive" role="alert">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {rejectMessage}
            </p>
          )}

          {items.length > 0 && (
            <ul className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
              {items.map((item) => (
                <li
                  key={item.key}
                  className="flex items-center gap-3 rounded-lg border px-3 py-2"
                >
                  {item.isText ? (
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded border bg-muted" aria-hidden>
                      <FileText className="size-4 text-muted-foreground" />
                    </span>
                  ) : (
                    <img
                      src={item.previewUrl}
                      alt=""
                      className="h-9 w-9 shrink-0 rounded border object-contain"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium" title={item.name}>
                      {item.name}
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      {item.id} · {formatBytes(item.file.size)}
                      {item.message ? ` · ${item.message}` : ""}
                    </div>
                  </div>
                  {item.status === "uploading" && <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />}
                  {item.status === "done" && <CheckCircle2 className="size-4 shrink-0 text-green-600" aria-hidden />}
                  {item.status === "error" && (
                    <span className="flex shrink-0 items-center gap-1 text-xs text-red-600" title={item.message}>
                      <AlertCircle className="size-4" aria-hidden />
                      失败
                    </span>
                  )}
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-7 shrink-0"
                    onClick={() => removeItem(item.key)}
                    disabled={busy || item.status === "uploading"}
                    aria-label={`移除 ${item.name}`}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            关闭
          </Button>
          <Button type="button" onClick={() => void uploadAll()} disabled={busy || pendingCount === 0}>
            {busy ? (
              <>
                <Loader2 className="animate-spin" aria-hidden />
                上传中…
              </>
            ) : (
              <>
                <Upload aria-hidden />
                上传{pendingCount > 0 ? ` ${pendingCount} 个文件` : ""}
              </>
            )}
          </Button>
        </DialogFooter>
        {doneCount > 0 && (
          <p className="text-xs text-muted-foreground">已成功 {doneCount} 个；上传后可在素材编辑中继续调整描述符。</p>
        )}
      </DialogContent>
    </Dialog>
  )
}
