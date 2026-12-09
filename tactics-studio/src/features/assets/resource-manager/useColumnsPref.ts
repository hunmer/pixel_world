// useColumnsPref.ts — 内容网格列数偏好：null = 自动（响应式断点）；拖动滑条即时
// 预览、松手才落盘 localStorage。偏好与 Masonry 自动档常量都收在这里。
import { useCallback, useState } from "react"
import type { MasonryColumns } from "@/components/ui/masonry"

// —— 网格列数偏好（持久化到 localStorage，null = 自动按断点适配）——
const COLUMNS_PREF_STORAGE_KEY = "tactics-studio-resource-columns"
export const COLUMNS_PREF_MIN = 2
export const COLUMNS_PREF_MAX = 8
/** 自动档下滑条的展示位置（取响应式 xl 档列数）。 */
export const COLUMNS_PREF_AUTO_SHOWN = 5
/** Masonry 默认响应式列数（与引入滑条前一致）。 */
const MASONRY_COLUMNS_AUTO = { base: 2, sm: 3, lg: 4, xl: 5 } as const

function readColumnsPref(): number | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(COLUMNS_PREF_STORAGE_KEY)
    if (!raw) return null
    const n = Number.parseInt(raw, 10)
    return n >= COLUMNS_PREF_MIN && n <= COLUMNS_PREF_MAX ? n : null
  } catch {
    return null
  }
}

function storeColumnsPref(value: number | null) {
  try {
    if (value === null) window.localStorage.removeItem(COLUMNS_PREF_STORAGE_KEY)
    else window.localStorage.setItem(COLUMNS_PREF_STORAGE_KEY, String(value))
  } catch {
    /* 隐私模式等写入失败时仅影响持久化，不影响当次会话。 */
  }
}

export interface ColumnsPref {
  /** 当前偏好：null = 自动（响应式断点）。 */
  columnsPref: number | null
  /** Masonry 实际列数（偏好值或响应式自动档）。 */
  masonryColumns: MasonryColumns
  /** 拖动滑条：即时预览，只改内存不落盘。 */
  changeColumnsPref: (value: number) => void
  /** 松手：落盘（值已由预览写入 state）。 */
  commitColumnsPref: (value: number) => void
  /** 回到自动档：清 state + 清持久化。 */
  resetColumnsPref: () => void
}

export function useColumnsPref(): ColumnsPref {
  const [columnsPref, setColumnsPref] = useState<number | null>(readColumnsPref)
  const changeColumnsPref = useCallback((value: number) => setColumnsPref(value), [])
  const commitColumnsPref = useCallback((value: number) => storeColumnsPref(value), [])
  const resetColumnsPref = useCallback(() => {
    setColumnsPref(null)
    storeColumnsPref(null)
  }, [])
  return {
    columnsPref,
    masonryColumns: columnsPref ?? MASONRY_COLUMNS_AUTO,
    changeColumnsPref,
    commitColumnsPref,
    resetColumnsPref,
  }
}
