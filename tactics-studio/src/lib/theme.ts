// theme.ts — 亮/暗主题切换。
// 真值落在 <html> 的 dark class 上（index.html 首帧前已按 localStorage 恢复），
// hook 初始状态从 DOM 读回，避免 React 水合与持久化主题不一致。
import { useCallback, useEffect, useState } from "react"

export type Theme = "light" | "dark"

export const THEME_STORAGE_KEY = "tactics-studio-theme"

function readTheme(): Theme {
  if (typeof document === "undefined") return "light"
  return document.documentElement.classList.contains("dark") ? "dark" : "light"
}

/** 读/写 <html> 的 dark class 并持久化；组件卸载重挂后状态仍与 DOM 一致。 */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readTheme)

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark")
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      /* 隐私模式等写入失败时仅影响持久化，不影响当次会话。 */
    }
  }, [theme])

  const toggleTheme = useCallback(() => {
    setTheme((current) => (current === "dark" ? "light" : "dark"))
  }, [])

  return { theme, toggleTheme }
}
