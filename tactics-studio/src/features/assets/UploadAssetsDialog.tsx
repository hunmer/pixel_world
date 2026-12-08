// UploadAssetsDialog.tsx — 批量上传素材对话框：多选图片文件 → 统一 kind →
// 自动建档（PUT 描述符）并上传字节（POST blob）。每文件独立状态，预检失败或
// 上传出错只标记该文件，不阻塞其余文件。素材 ID 由文件名 slug 派生，与库内
// 及批内冲突时自动加序号后缀；成功后经 onUploaded 通知外层刷新列表。
// 对话框自包含错误展示（不依赖 FeedbackProvider，可在任意工作区挂载）。
import { useEffect, useRef, useState } from "react"
import { AlertCircle, CheckCircle2, Loader2, Trash2, Upload } from "lucide-react"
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
  ASSET_KINDS,
  KIND_LABELS,
  defaultDescriptor,
  formatBytes,
  precheckUpload,
  slugifyAssetId,
  type AssetKind,
} from "./descriptor.mjs"

const ACCEPTED_TYPES = ASSET_KINDS.length > 0 ? "image/png,image/jpeg,image/webp,image/gif" : ""

interface UploadItem {
  key: string
  file: File
  name: string
  id: string
  previewUrl: string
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
  const [kind, setKind] = useState<AssetKind>("terrain")
  const [items, setItems] = useState<UploadItem[]>([])
  const [busy, setBusy] = useState(false)
  const [libraryIds, setLibraryIds] = useState<Set<string>>(new Set())
  const fileInputRef = useRef<HTMLInputElement>(null)

  // 打开时拉一次现有 ID 集合（派生 id 查重用）；清空上次会话残留。
  useEffect(() => {
    if (!open) return
    setItems([])
    listAssets(projectId)
      .then((library) => setLibraryIds(new Set(library.assets.map((asset) => asset.id))))
      .catch(() => setLibraryIds(new Set()))
  }, [open, projectId])

  function patchItem(key: string, patch: Partial<UploadItem>) {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  }

  function addFiles(files: FileList | File[]) {
    setItems((current) => {
      const used = new Set([...libraryIds, ...current.map((item) => item.id)])
      const additions: UploadItem[] = []
      for (const file of Array.from(files)) {
        if (!ACCEPTED_TYPES.split(",").includes(file.type)) continue
        const name = file.name.replace(/\.[^.]+$/, "") || file.name
        const id = uniqueId(slugifyAssetId(name), used)
        used.add(id)
        additions.push({
          key: `upload-${keyCounter++}`,
          file,
          name,
          id,
          previewUrl: URL.createObjectURL(file),
          status: "ready",
          message: "",
        })
      }
      return [...current, ...additions]
    })
  }

  function removeItem(key: string) {
    setItems((current) => {
      const target = current.find((item) => item.key === key)
      if (target) URL.revokeObjectURL(target.previewUrl)
      return current.filter((item) => item.key !== key)
    })
  }

  async function uploadAll() {
    const pending = items.filter((item) => item.status === "ready" || item.status === "error")
    if (pending.length === 0) return
    setBusy(true)
    let anySuccess = false
    try {
      for (const item of pending) {
        patchItem(item.key, { status: "uploading", message: "" })
        try {
          const size = await decodeImageSize(item.file)
          const descriptor = defaultDescriptor({
            id: item.id,
            kind,
            name: item.name,
            image: `local://${item.id}`,
          })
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
            contentType: item.file.type,
            sha256: await sha256Hex(bytes),
          })
          patchItem(item.key, {
            status: "done",
            message: `${result.asset.width} × ${result.asset.height}`,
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
            选择图片文件批量建档上传；素材 ID 由文件名自动派生（冲突自动加序号），描述符细节可稍后在素材编辑中调整。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">类型</span>
            {ASSET_KINDS.map((candidate) => (
              <Button
                key={candidate}
                type="button"
                size="sm"
                variant={candidate === kind ? "default" : "outline"}
                onClick={() => setKind(candidate)}
                disabled={busy}
              >
                {KIND_LABELS[candidate]}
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
            <span>点击选择图片文件（可多选，PNG / JPEG / WebP / GIF）</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_TYPES}
            multiple
            hidden
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files)
              event.target.value = ""
            }}
          />

          {items.length > 0 && (
            <ul className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
              {items.map((item) => (
                <li
                  key={item.key}
                  className="flex items-center gap-3 rounded-lg border px-3 py-2"
                >
                  <img
                    src={item.previewUrl}
                    alt=""
                    className="h-9 w-9 shrink-0 rounded border object-contain"
                  />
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
