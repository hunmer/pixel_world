// DetailSidebar.tsx — 右侧详情常驻栏：有选中文件 → FileDetailPanel（元数据编辑 +
// 关联素材跳转）；无选中 → 居中占位提示。元数据保存中的 busy/错误（含重扫错误）
// 在本栏聚合透传。
import { useStudioRouter } from "@/router/studioRouter"
import type { ResourceFileNode } from "../resourceApi.mjs"
import { FileDetailPanel } from "./FileDetailPanel"
import type { LinkedAssetRef } from "./useLinkedAssets"
import type { ResourceManagerApi } from "./useResourceManager"

export function DetailSidebar({
  rm,
  projectId,
  allFiles,
  linkedAssets,
  scanError,
}: {
  rm: ResourceManagerApi
  projectId: string
  /** 父资源下拉候选（useAllFilesCache，按 dataVersion 失效）。 */
  allFiles: ResourceFileNode[]
  /** 关联素材（useLinkedAssets 反查）。 */
  linkedAssets: LinkedAssetRef[]
  /** 媒体重扫错误（useScanMedia，与元数据错误聚合展示）。 */
  scanError: string
}) {
  const { navigate } = useStudioRouter()
  // const 捕获选中文件：让 onPatchMeta 闭包内的收窄保持（属性访问会失效）。
  const file = rm.selectedNode
  return (
    <aside className="flex min-h-0 flex-col" aria-label="文件详情">
      {file ? (
        <FileDetailPanel
          projectId={projectId}
          file={file}
          classes={rm.classes}
          allFiles={allFiles}
          busy={rm.metaBusy}
          error={rm.metaError || scanError}
          linkedAssets={linkedAssets}
          onOpenAsset={(assetId) => navigate({ view: "asset-editor", assetId })}
          onPatchMeta={(patch) => void rm.patchMeta(file, patch)}
          onOpenEditor={rm.openEditor}
        />
      ) : (
        <div className="grid flex-1 place-items-center rounded-xl border border-dashed bg-card/50 p-6 text-center text-sm text-muted-foreground">
          选择文件查看详情
        </div>
      )}
    </aside>
  )
}
