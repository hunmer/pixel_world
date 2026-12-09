// ResourceManagerDialogs.tsx — 对话框组：按 rm.dialog 的 kind 渲染新建文件夹 /
// 新建文本 / 重命名（NameDialog）、移动（MoveDialog）、删除确认
// （DeleteConfirmDialog）。提交动作走 rm.submit*，关闭统一 setDialog(null)。
import { DeleteConfirmDialog, MoveDialog, NameDialog } from "./dialogs"
import type { ResourceManagerApi } from "./useResourceManager"

export function ResourceManagerDialogs({ rm, projectId }: { rm: ResourceManagerApi; projectId: string }) {
  // const 捕获让对话框分支的收窄在 onSubmit 闭包内保持（rm.dialog 属性访问会失效）。
  const { dialog } = rm
  return (
    <>
      {dialog?.kind === "new-folder" && (
        <NameDialog
          open
          title="新建文件夹"
          description={`位置：${dialog.dirPath === "" ? "资源根目录" : dialog.dirPath}`}
          placeholder="文件夹名称"
          confirmLabel="创建"
          onClose={() => rm.setDialog(null)}
          onSubmit={(name) => rm.submitNewFolder(dialog!.dirPath, name)}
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
          onClose={() => rm.setDialog(null)}
          onSubmit={(name) => rm.submitNewText(dialog!.dirPath, name)}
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
          onClose={() => rm.setDialog(null)}
          onSubmit={(name) => rm.submitRename(dialog!.path, name)}
        />
      )}
      {dialog?.kind === "move" && (
        <MoveDialog
          open
          projectId={projectId}
          nodePath={dialog.path}
          nodeName={dialog.name}
          isDir={dialog.isDir}
          onClose={() => rm.setDialog(null)}
          onSubmit={(targetDir) => rm.submitMove(dialog!.path, targetDir)}
        />
      )}
      {dialog?.kind === "delete" && (
        <DeleteConfirmDialog
          open
          name={dialog.name}
          path={dialog.path}
          onClose={() => rm.setDialog(null)}
          onSubmit={() => rm.submitDelete(dialog!.path)}
        />
      )}
    </>
  )
}
