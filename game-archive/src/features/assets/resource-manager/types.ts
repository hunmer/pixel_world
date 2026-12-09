// types.ts — 资源管理器内部状态类型；节点/树类型 re-export 自 resourceApi。
export type {
  ResourceClassDef,
  ResourceDirNode,
  ResourceFileNode,
  ResourceNode,
  ResourceTreeResponse,
} from "../resourceApi.mjs"

/** 对话框状态：一次只开一个。 */
export type DialogState =
  | { kind: "new-folder"; dirPath: string }
  | { kind: "new-text"; dirPath: string }
  | { kind: "rename"; path: string; name: string }
  | { kind: "move"; path: string; name: string; isDir: boolean }
  | { kind: "delete"; path: string; name: string }
  | null

/** 文本编辑器会话：打开 → GET file 拉原文 → 修改 → PUT text 保存。 */
export interface EditorState {
  path: string
  original: string
  draft: string
  loading: boolean
  saving: boolean
  error: string
}
