// DirTreeNodeRow.tsx — 目录树节点行（递归渲染）：展开/折叠、选中当前目录、
// hover 出快捷操作（新建子文件夹/重命名/移动/删除）；official 目录图标右下角小盾牌。
import {
  ChevronRight,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Pencil,
  Shield,
  Trash2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { ResourceDirNode } from "../resourceApi.mjs"
import { isDirNode } from "./utils"

export function DirTreeNodeRow({
  node,
  depth,
  selectedPath,
  expanded,
  onSelect,
  onToggle,
  onNewSubFolder,
  onRename,
  onMove,
  onDelete,
}: {
  node: ResourceDirNode
  depth: number
  selectedPath: string
  expanded: ReadonlySet<string>
  onSelect: (path: string) => void
  onToggle: (path: string) => void
  onNewSubFolder: (dirPath: string) => void
  onRename: (node: ResourceDirNode) => void
  onMove: (node: ResourceDirNode) => void
  onDelete: (node: ResourceDirNode) => void
}) {
  const isRoot = node.path === ""
  const isOpen = expanded.has(node.path)
  const active = selectedPath === node.path
  const subDirs = node.children.filter(isDirNode)

  return (
    <li>
      <div
        className={cn(
          "group flex items-center gap-1 rounded-md pr-1 transition-colors hover:bg-muted",
          active && "bg-accent font-medium text-accent-foreground",
        )}
        style={{ paddingLeft: depth * 12 + 2 }}
      >
        <button
          type="button"
          aria-label={isOpen ? `折叠 ${node.name || "根目录"}` : `展开 ${node.name || "根目录"}`}
          onClick={() => onToggle(node.path)}
          className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ChevronRight className={cn("size-4 text-muted-foreground transition-transform", isOpen && "rotate-90")} aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => onSelect(node.path)}
          aria-current={active ? "true" : undefined}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-1.5 text-left text-sm focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="relative inline-flex shrink-0" aria-hidden={node.official ? undefined : true}>
            {isOpen ? (
              <FolderOpen className="size-4 text-muted-foreground" aria-hidden />
            ) : (
              <Folder className="size-4 text-muted-foreground" aria-hidden />
            )}
            {node.official && (
              <span
                className="absolute -bottom-1 -right-1 grid size-3.5 place-items-center rounded-full bg-card shadow-sm"
                title="官方资源：全局共享，改动影响所有项目"
                role="img"
                aria-label="官方资源"
              >
                <Shield className="size-2.5 text-amber-600 dark:text-amber-400" aria-hidden />
              </span>
            )}
          </span>
          <span className="min-w-0 truncate">{isRoot ? "资源根目录" : node.name}</span>
        </button>
        <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`在 ${node.name || "根目录"} 下新建文件夹`}
            title="新建子文件夹"
            onClick={() => onNewSubFolder(node.path)}
          >
            <FolderPlus />
          </Button>
          {!isRoot && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`重命名 ${node.name}`}
                title="重命名"
                onClick={() => onRename(node)}
              >
                <Pencil />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`移动 ${node.name}`}
                title="移动"
                onClick={() => onMove(node)}
              >
                <FolderInput />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`删除 ${node.name}`}
                title="删除"
                onClick={() => onDelete(node)}
              >
                <Trash2 />
              </Button>
            </>
          )}
        </span>
      </div>
      {isOpen && subDirs.length > 0 && (
        <ul>
          {subDirs.map((child) => (
            <DirTreeNodeRow
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              expanded={expanded}
              onSelect={onSelect}
              onToggle={onToggle}
              onNewSubFolder={onNewSubFolder}
              onRename={onRename}
              onMove={onMove}
              onDelete={onDelete}
            />
          ))}
        </ul>
      )}
    </li>
  )
}
