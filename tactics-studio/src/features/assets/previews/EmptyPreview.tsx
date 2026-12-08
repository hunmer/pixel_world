// previews/EmptyPreview.tsx — 无图像空态占位：提示各 kind 的素材要求。
export function EmptyPreview({ hint }: { hint: string }) {
  return (
    <div className="grid aspect-video w-full max-w-80 place-items-center rounded-lg border border-dashed bg-muted/30 p-6 text-center">
      <div>
        <p className="text-sm text-muted-foreground">尚未上传图像</p>
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      </div>
    </div>
  )
}
