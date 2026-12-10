// ResourceToolbar.tsx — 内容区工具栏：上传（隐藏 file input）/ 上传文件夹
// （隐藏 webkitdirectory input，保留目录层级）/ 新建文件夹 / 新建
// 文本 / 重命名 / 移动 / 删除（后三项目标 = opsTarget）/ 刷新 / 筛选与显示选项
// Popover / 列表·瀑布流视图切换 / 全局搜索框。上传与文件操作直接委托
// useResourceManager；视图切换走 props 回调。
import { useRef } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  FilePlus2,
  FolderInput,
  FolderPlus,
  FolderUp,
  LayoutGrid,
  List,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from "lucide-react"
import { ViewOptionsPopover } from "./ViewOptionsPopover"
import type { ColumnsPref } from "./useColumnsPref"
import type { ResourceManagerApi } from "./useResourceManager"

export function ResourceToolbar({
  rm,
  view,
  onViewChange,
  columns,
}: {
  rm: ResourceManagerApi
  /** 当前视图：list 或 masonry。 */
  view: "list" | "masonry"
  /** 切换视图（ResourceManager 本地状态）。 */
  onViewChange: (view: "list" | "masonry") => void
  /** 网格列数偏好（透传给 ViewOptionsPopover）。 */
  columns: ColumnsPref
}) {
  const uploadInputRef = useRef<HTMLInputElement | null>(null)
  const uploadFolderInputRef = useRef<HTMLInputElement | null>(null)
  const listView = view === "list"
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          void rm.handleUploadFiles(event.target.files, () => {
            if (uploadInputRef.current) uploadInputRef.current.value = ""
          })
        }}
      />
      <input
        ref={uploadFolderInputRef}
        type="file"
        multiple
        hidden
        // webkitdirectory 非标准属性，React 类型未收录，展开注入（同 PluginManagerDialog）。
        {...{ webkitdirectory: "" }}
        onChange={(event) => {
          void rm.handleUploadFolder(event.target.files, () => {
            if (uploadFolderInputRef.current) uploadFolderInputRef.current.value = ""
          })
        }}
      />
      <Button
        type="button"
        size="sm"
        disabled={rm.uploading}
        title={rm.uploading ? "上传中…" : "上传文件"}
        aria-label={rm.uploading ? "上传中" : "上传文件"}
        onClick={() => uploadInputRef.current?.click()}
      >
        <Upload aria-hidden />
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={rm.uploading}
        title={rm.uploading ? "上传中…" : "上传文件夹（在当前目录保留目录结构）"}
        aria-label={rm.uploading ? "上传中" : "上传文件夹"}
        onClick={() => uploadFolderInputRef.current?.click()}
      >
        <FolderUp aria-hidden />
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        title="新建文件夹"
        aria-label="新建文件夹"
        onClick={() => rm.setDialog({ kind: "new-folder", dirPath: rm.dirPath })}
      >
        <FolderPlus aria-hidden />
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        title="新建文本"
        aria-label="新建文本"
        onClick={() => rm.setDialog({ kind: "new-text", dirPath: rm.dirPath })}
      >
        <FilePlus2 aria-hidden />
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!rm.opsTarget}
        title={rm.opsTarget ? `重命名 ${rm.opsTarget.name}` : "选中文件或进入子文件夹后可用"}
        aria-label="重命名"
        onClick={() => {
          if (rm.opsTarget) rm.setDialog({ kind: "rename", path: rm.opsTarget.path, name: rm.opsTarget.name })
        }}
      >
        <Pencil aria-hidden />
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!rm.opsTarget}
        title={rm.opsTarget ? `移动 ${rm.opsTarget.name}` : "选中文件或进入子文件夹后可用"}
        aria-label="移动"
        onClick={() => {
          if (rm.opsTarget) rm.setDialog({ kind: "move", path: rm.opsTarget.path, name: rm.opsTarget.name, isDir: rm.opsTarget.isDir })
        }}
      >
        <FolderInput aria-hidden />
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!rm.opsTarget}
        title={rm.opsTarget ? `删除 ${rm.opsTarget.name}` : "选中文件或进入子文件夹后可用"}
        aria-label="删除"
        onClick={() => {
          if (rm.opsTarget) rm.setDialog({ kind: "delete", path: rm.opsTarget.path, name: rm.opsTarget.name })
        }}
      >
        <Trash2 aria-hidden />
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={rm.loading}
        title="刷新"
        aria-label="刷新"
        onClick={() => void rm.reload()}
      >
        <RefreshCw aria-hidden />
      </Button>
      <ViewOptionsPopover rm={rm} columns={columns} listView={listView} />
      <div className="flex gap-1" role="group" aria-label="资源视图">
        <Button
          type="button"
          size="sm"
          variant={listView ? "default" : "outline"}
          aria-label="列表视图"
          aria-pressed={listView}
          title="列表视图"
          onClick={() => onViewChange("list")}
        >
          <List aria-hidden />
        </Button>
        <Button
          type="button"
          size="sm"
          variant={listView ? "outline" : "default"}
          aria-label="瀑布流视图"
          aria-pressed={!listView}
          title="瀑布流视图"
          onClick={() => onViewChange("masonry")}
        >
          <LayoutGrid aria-hidden />
        </Button>
      </div>
      <div className="relative ml-auto min-w-0">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          className="h-8 w-52 pl-8"
          placeholder="搜索全部资源…"
          value={rm.searchInput}
          onChange={(event) => rm.setSearchInput(event.target.value)}
          aria-label="搜索全部资源"
          type="search"
        />
      </div>
    </div>
  )
}
