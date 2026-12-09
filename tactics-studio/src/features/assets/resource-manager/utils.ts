// utils.ts — 资源树纯工具：路径拼接/查找/平铺、mime 判断与图标、格式化、错误文案。
import {
  File as FileIcon,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
} from "lucide-react"
import { AssetApiError } from "../api.mjs"
import type { ResourceDirNode, ResourceFileNode, ResourceNode } from "../resourceApi.mjs"

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

/** 拼接目录路径与名称（根目录 path 为空串）。 */
export function joinPath(dir: string, name: string): string {
  return dir === "" ? name : `${dir}/${name}`
}

/** 父目录路径（根的父 = 根自身语义，返回空串）。 */
export function parentPathOf(path: string): string {
  const slash = path.lastIndexOf("/")
  return slash === -1 ? "" : path.slice(0, slash)
}

export function isDirNode(node: ResourceNode): node is ResourceDirNode {
  return node.type === "dir"
}

export function findDirNode(node: ResourceDirNode, path: string): ResourceDirNode | null {
  if (node.path === path) return node
  for (const child of node.children) {
    if (!isDirNode(child)) continue
    const hit = findDirNode(child, path)
    if (hit) return hit
  }
  return null
}

export function findFileNode(node: ResourceDirNode, path: string): ResourceFileNode | null {
  for (const child of node.children) {
    if (child.type === "file") {
      if (child.path === path) return child
    } else {
      const hit = findFileNode(child, path)
      if (hit) return hit
    }
  }
  return null
}

/** 平铺全部目录（含根，用于移动目标选择）。 */
export function flattenDirs(node: ResourceDirNode, depth = 0): { node: ResourceDirNode; depth: number }[] {
  const rows = [{ node, depth }]
  for (const child of node.children) {
    if (isDirNode(child)) rows.push(...flattenDirs(child, depth + 1))
  }
  return rows
}

/** 平铺全部文件（用于父资源下拉）。 */
export function flattenFiles(node: ResourceDirNode): ResourceFileNode[] {
  const files: ResourceFileNode[] = []
  for (const child of node.children) {
    if (child.type === "file") files.push(child)
    else files.push(...flattenFiles(child))
  }
  return files
}

export function isTextMime(mime: string): boolean {
  return mime.startsWith("text/")
}

export function fileIconFor(mime: string): typeof FileIcon {
  if (mime.startsWith("image/")) return ImageIcon
  if (mime.startsWith("audio/")) return Music
  if (mime.startsWith("video/")) return Film
  if (isTextMime(mime)) return FileText
  return FileIcon
}

export function formatUpdatedAt(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString()
}

export function errorText(error: unknown): string {
  return error instanceof AssetApiError ? error.message : error instanceof Error ? error.message : String(error)
}
