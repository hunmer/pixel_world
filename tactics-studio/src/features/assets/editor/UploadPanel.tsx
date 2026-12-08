// editor/UploadPanel.tsx — 图像字节上传面板：上传 / 替换不改变素材 ID，按内容哈希寻址。
import type { AssetsController } from "../useAssets"

export function UploadPanel({ controller }: { controller: AssetsController }) {
  const { form, uploading, uploadImage } = controller
  if (!form) return null
  const hasImage = typeof form.sha256 === "string" && form.sha256 !== ""
  return (
    <div className="rounded-lg border bg-background p-4">
      <h4 className="text-sm font-semibold">图像字节</h4>
      <p className="mt-1 text-xs text-muted-foreground">
        {hasImage
          ? `已上传 ${form.width} × ${form.height} · ${form.bytes ?? "?"} 字节 · sha256 ${(form.sha256 ?? "").slice(0, 12)}…`
          : "尚未上传字节（描述符 sha256 为空）。上传或替换都不会改变素材 ID。"}
      </p>
      <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-xs transition-colors hover:bg-muted">
        {uploading ? "上传中…" : hasImage ? "替换图像…" : "上传图像…"}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="sr-only"
          disabled={uploading}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ""
            if (file) void uploadImage(file)
          }}
        />
      </label>
      <p className="mt-2 text-xs text-muted-foreground">支持 PNG / JPEG / WebP / GIF，最大 32 MB；按内容哈希寻址存储。</p>
    </div>
  )
}
