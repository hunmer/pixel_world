// 素材工作区：统一资源管理器入口页。官方预置资源（official/）与用户资源在同一棵
// 目录树里管理（新建文件夹 / 上传 / 重命名 / 移动 / 删除 / 文本在线编辑），
// 实现全部在 ResourceManager；本组件只保留页面标题与主体挂载。
import { ResourceManager } from "./resource-manager"

export interface AssetWorkspaceProps {
  /** 当前游戏档案 ID（UUID）。 */
  projectId: string
  /** URL 深链的当前资源目录（斜杠分隔；根目录为空串）。 */
  path: string
  /** 目录切换 → 同步回 URL path 参数。 */
  onPathChange: (path: string) => void
}

export function AssetWorkspace({ projectId, path, onPathChange }: AssetWorkspaceProps) {
  return (
    <div id="asset-workspace" className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-5 pb-4 pt-6 sm:px-9 lg:pt-7">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">素材</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          像本地资源文件夹一样管理官方与项目资源：目录树导航、上传、重命名、移动、删除与文本编辑。
        </p>
      </div>

      <div className="scroll-area min-h-0 flex-1 px-5 pb-16 sm:px-9 md:overflow-hidden md:pb-5">
        <ResourceManager projectId={projectId} path={path} onPathChange={onPathChange} />
      </div>
    </div>
  )
}
