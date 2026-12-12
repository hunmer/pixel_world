// DirTreeSidebar.tsx — 左侧目录树栏：标题（含当前目录文件数）+ 根节点递归渲染
// （DirTreeNodeRow）。目录操作（新建子文件夹/新标签页打开/定位/重命名/移动/删除）
// 在栏内统一转成对话框状态、标签页打开或 reveal 回调。
import type { ResourceDirNode } from "../resourceApi.mjs"
import { DirTreeNodeRow } from "./DirTreeNodeRow"
import type { ResourceManagerApi } from "./useResourceManager"

export function DirTreeSidebar({
  rm,
  onOpenInNewTab,
  onReveal,
}: {
  rm: ResourceManagerApi
  /** 在新标签页打开目录（ResourceManager 接线 dirTabs.open + changeDir）。 */
  onOpenInNewTab: (path: string) => void
  /** 定位到系统资源管理器（useReveal，失败 alert 直报）。 */
  onReveal: (path: string) => void
}) {
  return (
    <aside className="scroll-area flex min-h-0 flex-col rounded-xl border bg-card p-2" aria-label="资源目录树">
      <h2 className="px-2 pb-2 pt-1 text-xs font-medium text-muted-foreground">
        资源目录{rm.files.length > 0 ? ` · 当前 ${rm.files.length} 个文件` : ""}
      </h2>
      {rm.root && <DirTreeNodeRow
        node={rm.root}
        depth={0}
        selectedPath={rm.dirPath}
        expanded={rm.expanded}
        onSelect={rm.changeDir}
        onToggle={rm.toggleExpanded}
        onNewSubFolder={(path) => rm.setDialog({ kind: "new-folder", dirPath: path })}
        onOpenInNewTab={onOpenInNewTab}
        onReveal={(path) => void onReveal(path)}
        onRename={(node: ResourceDirNode) => rm.setDialog({ kind: "rename", path: node.path, name: node.name })}
        onMove={(node: ResourceDirNode) => rm.setDialog({ kind: "move", path: node.path, name: node.name, isDir: true })}
        onDelete={(node: ResourceDirNode) => rm.setDialog({ kind: "delete", path: node.path, name: node.name })}
      />}
    </aside>
  )
}
