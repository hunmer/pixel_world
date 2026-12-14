// editor/NormalMapUploadPanel.tsx — 素材主图对应的法线 PNG 上传。
import type { AssetsController } from "../useAssets"

export function NormalMapUploadPanel({ controller }: { controller: AssetsController }) {
  const { form, saved, uploading, uploadNormalMap, clearNormalMap } = controller
  if (!form || !["character", "building"].includes(form.kind)) return null
  const normalMap = form.normal_map
  const removed = Boolean(saved?.normal_map && !normalMap)
  return (
    <div className="rounded-lg border bg-background p-4">
      <h4 className="text-sm font-semibold">法线贴图</h4>
      <p className="mt-1 text-xs text-muted-foreground">
        {normalMap
          ? `已上传 ${normalMap.width} × ${normalMap.height} · ${normalMap.bytes} 字节 · sha256 ${normalMap.sha256.slice(0, 12)}…`
          : removed
            ? "法线贴图已标记移除，点击编辑器底部「保存」后生效。"
            : "尚未上传法线贴图；上传后必须与主图尺寸一致。"}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-xs transition-colors hover:bg-muted">
          {uploading ? "上传中…" : normalMap ? "替换法线贴图…" : "上传法线贴图…"}
          <input
            type="file"
            accept="image/png,.png"
            className="sr-only"
            disabled={uploading}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ""
              if (file) void uploadNormalMap(file)
            }}
          />
        </label>
        {normalMap && (
          <button
            type="button"
            className="rounded-md border border-input px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted"
            disabled={uploading}
            onClick={clearNormalMap}
          >
            移除法线贴图
          </button>
        )}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">仅接收 PNG，法线数据保留线性 RGB；移除或更换精灵图后需重新上传匹配尺寸的法线图。</p>
    </div>
  )
}
