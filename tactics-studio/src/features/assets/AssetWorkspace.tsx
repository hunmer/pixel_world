// 素材工作区：本地内置媒体只读浏览页。
// BuiltinMediaPanel（media_manifest.json 白名单目录，含未入库资源）独立展示，
// 仅供筛选、搜索与预览；素材建档、生成与描述符编辑在素材编辑工作区（asset-editor 视图）。
// header 右侧提供「上传素材」入口：UploadAssetsDialog 批量建档上传到当前项目素材库。
import { useState } from "react"
import { Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { BuiltinMediaPanel } from "./BuiltinMediaPanel"
import { UploadAssetsDialog } from "./UploadAssetsDialog"

export interface AssetWorkspaceProps {
  /** 当前游戏档案 ID（UUID）。 */
  projectId: string
}

export function AssetWorkspace({ projectId }: AssetWorkspaceProps) {
  const [uploadOpen, setUploadOpen] = useState(false)

  return (
    <div id="asset-workspace" className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-5 pb-4 pt-6 sm:px-9 lg:pt-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">素材</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              本地只读媒体目录（含未入库资源），仅供按类目筛选、搜索与预览；建档与编辑请前往素材编辑。
            </p>
          </div>
          <Button type="button" onClick={() => setUploadOpen(true)}>
            <Upload aria-hidden />
            上传素材
          </Button>
        </div>
      </div>

      <div className="scroll-area min-h-0 flex-1 px-5 pb-16 sm:px-9">
        <BuiltinMediaPanel projectId={projectId} standalone />
      </div>

      <UploadAssetsDialog projectId={projectId} open={uploadOpen} onOpenChange={setUploadOpen} />
    </div>
  )
}
