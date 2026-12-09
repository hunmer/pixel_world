// index.ts — resource-manager 目录对外出口：AssetWorkspace 只从这里 import。
export { ResourceManager } from "./ResourceManager"
export { FileDetailPanel } from "./FileDetailPanel"
export { DirTreeNodeRow } from "./DirTreeNodeRow"
export { DeleteConfirmDialog, MoveDialog, NameDialog } from "./dialogs"
export { useResourceManager } from "./useResourceManager"
export type { DialogState, EditorState } from "./types"
