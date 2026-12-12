// DirTreeNodeRow.tsx — 目录树节点行（递归渲染）：展开/折叠、选中当前目录；
// hover 出 dots 菜单、右键弹出上下文菜单（两者共用 actions：新建子文件夹/在新标签页
// 打开/定位到目录/重命名/移动/删除）；official 目录图标右下角小盾牌。
import { Fragment, type ReactNode } from "react"
import {
  ChevronRight,
  EllipsisVertical,
  ExternalLink,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Pencil,
  Shield,
  Trash2,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import type { ResourceDirNode } from "../resourceApi.mjs"
import { isDirNode } from "./utils"

/** 目录行操作项：dots 下拉菜单与右键菜单共用（Item/Separator 原语不同，数据同源）。 */
type DirRowAction = {
  key: string
  icon: LucideIcon
  label: string
  destructive?: boolean
  onSelect: () => void
}

export function DirTreeNodeRow({
  node,
  depth,
  selectedPath,
  expanded,
  onSelect,
  onToggle,
  onNewSubFolder,
  onOpenInNewTab,
  onReveal,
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
  /** 在新标签页打开目录（已有该目录标签则激活它）；目录标签栏见 DirTabs。 */
  onOpenInNewTab: (dirPath: string) => void
  onReveal: (dirPath: string) => void
  onRename: (node: ResourceDirNode) => void
  onMove: (node: ResourceDirNode) => void
  onDelete: (node: ResourceDirNode) => void
}) {
  const isRoot = node.path === ""
  const isOpen = expanded.has(node.path)
  const active = selectedPath === node.path
  const subDirs = node.children.filter(isDirNode)

  const actions: DirRowAction[] = [
    { key: "new-folder", icon: FolderPlus, label: "新建子文件夹", onSelect: () => onNewSubFolder(node.path) },
    { key: "open-in-new-tab", icon: ExternalLink, label: "在新标签页打开", onSelect: () => onOpenInNewTab(node.path) },
    { key: "reveal", icon: FolderSearch, label: "定位到目录", onSelect: () => onReveal(node.path) },
  ]
  if (!isRoot) {
    actions.push(
      { key: "rename", icon: Pencil, label: "重命名", onSelect: () => onRename(node) },
      { key: "move", icon: FolderInput, label: "移动到…", onSelect: () => onMove(node) },
      { key: "delete", icon: Trash2, label: "删除", destructive: true, onSelect: () => onDelete(node) },
    )
  }

  /** 分隔线规则：普通操作与危险操作之间、首项（新建）与目录操作之间分隔。 */
  const needSeparatorBefore = (index: number) => index === 1 || actions[index].destructive === true

  return (
    <li>
      <ContextMenu>
        <ContextMenuTrigger asChild>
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
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`${node.name || "根目录"} 的更多操作`}
                  title="更多操作"
                  className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                >
                  <EllipsisVertical />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {actions.map((action, index): ReactNode => (
                  <Fragment key={action.key}>
                    {needSeparatorBefore(index) && <DropdownMenuSeparator />}
                    <DropdownMenuItem
                      variant={action.destructive ? "destructive" : "default"}
                      onSelect={action.onSelect}
                    >
                      <action.icon />
                      {action.label}
                    </DropdownMenuItem>
                  </Fragment>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          {actions.map((action, index): ReactNode => (
            <Fragment key={action.key}>
              {needSeparatorBefore(index) && <ContextMenuSeparator />}
              <ContextMenuItem
                variant={action.destructive ? "destructive" : "default"}
                onSelect={action.onSelect}
              >
                <action.icon />
                {action.label}
              </ContextMenuItem>
            </Fragment>
          ))}
        </ContextMenuContent>
      </ContextMenu>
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
              onOpenInNewTab={onOpenInNewTab}
              onReveal={onReveal}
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
