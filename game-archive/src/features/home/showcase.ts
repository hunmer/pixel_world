// showcase.ts — 总览「Games Assets」的数据层。
// 优先读取固定档案的内置媒体目录；普通档案没有内置媒体（服务端 404），回退到档案素材库。
// 两种来源归一成同一组分类与条目，视图层不感知差异。
import { useEffect, useState } from "react"
import { assetThumbnailUrl, listAssets } from "@/features/assets/api"
import type { AssetLibrary } from "@/features/assets/descriptor.mjs"
import {
  builtinMediaThumbnailUrl,
  listBuiltinMedia,
  type BuiltinMediaDirectory,
} from "@/features/assets/mediaApi.mjs"

export interface ShowcaseItem {
  id: string
  name: string
  /** 图片 / 音频字节地址（经 useAssetImage 渲染，兼容账号模式的 token）。 */
  url: string
  mime: string
  bytes: number
  group: string
  categoryId: string
}

export interface ShowcaseCategory {
  id: string
  label: string
  count: number
}

export type ShowcaseSource = "builtin" | "library"

export interface ShowcaseState {
  /** 当前数据对应的档案 id；与请求中的档案不一致即仍在加载。 */
  projectId: string | null
  categories: ShowcaseCategory[]
  groups: Record<string, ShowcaseItem[]>
  source: ShowcaseSource | null
  error: string | null
}

/** 分类固定顺序：内置媒体在前，档案素材库的 kind 在后。 */
const CATEGORY_ORDER = [
  "characters",
  "buildings",
  "bg",
  "ui",
  "audio",
  "terrain",
  "plant",
  "misc",
] as const

const CATEGORY_LABELS: Record<string, string> = {
  characters: "角色",
  buildings: "建筑",
  bg: "背景",
  ui: "图标",
  audio: "音频",
  terrain: "地皮",
  plant: "植物",
  misc: "其他",
}

/** 档案素材库的 kind → 统一分类 id。 */
const KIND_CATEGORY: Record<string, string> = {
  character: "characters",
  building: "buildings",
  terrain: "terrain",
  plant: "plant",
}

const EMPTY_STATE: ShowcaseState = {
  projectId: null,
  categories: [],
  groups: {},
  source: null,
  error: null,
}

/** 文件名 → 展示名：去扩展名，下划线 / 连字符转空格并首字母大写。 */
export function beautifyName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, "")
  const words = base.replace(/[_-]+/g, " ").trim()
  if (words === "") return fileName
  return words.replace(/\b\w/g, (letter) => letter.toUpperCase())
}

/** 字节数 → 人读格式（KB / MB）。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function categoryRank(id: string): number {
  const index = (CATEGORY_ORDER as readonly string[]).indexOf(id)
  return index === -1 ? CATEGORY_ORDER.length : index
}

function finishState(
  projectId: string,
  groups: Record<string, ShowcaseItem[]>,
  source: ShowcaseSource,
  labels: Record<string, string>,
): ShowcaseState {
  const categories = Object.keys(groups)
    .map((id) => ({ id, label: labels[id] ?? CATEGORY_LABELS[id] ?? id, count: groups[id].length }))
    .sort((first, second) => categoryRank(first.id) - categoryRank(second.id))
  return { projectId, categories, groups, source, error: null }
}

/** 遮罩图（草地 / 树冠通道图）不是可欣赏的画面，不进展示。 */
function isMaskFile(name: string): boolean {
  return /_mask\./i.test(name)
}

function buildBuiltinShowcase(
  projectId: string,
  directory: BuiltinMediaDirectory,
  limit: number,
): ShowcaseState {
  const groups: Record<string, ShowcaseItem[]> = {}
  for (const entry of directory.files) {
    if (isMaskFile(entry.name)) continue
    const list = (groups[entry.category] ??= [])
    if (list.length >= limit) continue
    list.push({
      id: entry.path,
      name: beautifyName(entry.name),
      url: builtinMediaThumbnailUrl(projectId, entry.path, entry.sha256),
      mime: entry.mime,
      bytes: entry.bytes,
      group: entry.group,
      categoryId: entry.category,
    })
  }
  return finishState(projectId, groups, "builtin", directory.categories)
}

function buildLibraryShowcase(
  projectId: string,
  library: AssetLibrary,
  limit: number,
): ShowcaseState {
  const groups: Record<string, ShowcaseItem[]> = {}
  for (const asset of library.assets) {
    if (asset.kind === "bgm") continue // 图片展示区不请求音轨缩略图
    const categoryId = KIND_CATEGORY[asset.kind] ?? "misc"
    const list = (groups[categoryId] ??= [])
    if (list.length >= limit) continue
    list.push({
      id: asset.id,
      name: asset.name,
      url: assetThumbnailUrl(projectId, asset.id, asset.sha256),
      mime: "image/*",
      bytes: asset.bytes ?? 0,
      group: asset.kind,
      categoryId,
    })
  }
  return finishState(projectId, groups, "library", {})
}

export interface ShowcaseResult extends ShowcaseState {
  loading: boolean
  /** 空态：请求成功但没有任何可展示的素材。 */
  empty: boolean
  reload: () => void
}

/**
 * 拉取档案的展示素材。切换档案时旧数据标记为 loading（不闪旧内容），
 * 请求按档案 id 隔离：晚到的旧档案响应不会覆盖当前档案。
 */
export function useShowcase(projectId: string | undefined, limit = 24): ShowcaseResult {
  const [state, setState] = useState<ShowcaseState>(EMPTY_STATE)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    if (!projectId) {
      setState(EMPTY_STATE)
      return
    }
    let cancelled = false
    void (async () => {
      let next: ShowcaseState
      try {
        const directory = await listBuiltinMedia(projectId)
        next = buildBuiltinShowcase(projectId, directory, limit)
      } catch {
        try {
          const library = await listAssets(projectId)
          next = buildLibraryShowcase(projectId, library, limit)
        } catch (error) {
          const message = error instanceof Error && error.message ? error.message : "无法加载素材。"
          next = { ...EMPTY_STATE, projectId, error: message }
        }
      }
      if (!cancelled) setState(next)
    })()
    return () => {
      cancelled = true
    }
  }, [projectId, limit, nonce])

  const loading = state.projectId !== (projectId ?? null)
  return {
    ...state,
    loading,
    empty: !loading && state.error === null && state.categories.length === 0,
    reload: () => setNonce((value) => value + 1),
  }
}
