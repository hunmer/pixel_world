// displayMode.ts — 展示模式切换：APP 模式（圆角卡片居中）/ 网站模式（填满视口）。
// 真值落在 <html> 的 data-display-mode 属性上（index.html 首帧前已按 localStorage 恢复），
// hook 初始状态从 DOM 读回，避免 React 状态与持久化模式不一致；
// 切换经自定义事件同步同窗口内的多个 hook 实例（StudioShell 与设置页各持一份）。
import { useCallback, useEffect, useState } from "react"

export type DisplayMode = "app" | "web"

export const DISPLAY_MODE_STORAGE_KEY = "tactics-studio-display-mode"
export const DISPLAY_MODE_CHANGED_EVENT = "tactics-studio:display-mode-changed"

export function readDisplayMode(): DisplayMode {
  if (typeof document === "undefined") return "app"
  return document.documentElement.dataset.displayMode === "web" ? "web" : "app"
}

function applyDisplayMode(mode: DisplayMode) {
  if (mode === "web") document.documentElement.dataset.displayMode = "web"
  else delete document.documentElement.dataset.displayMode
  try {
    window.localStorage.setItem(DISPLAY_MODE_STORAGE_KEY, mode)
  } catch {
    /* 隐私模式等写入失败时仅影响持久化，不影响当次会话。 */
  }
  // 广播给同一窗口内的其他 hook 实例（StudioShell / 设置页各自订阅）。
  window.dispatchEvent(new CustomEvent(DISPLAY_MODE_CHANGED_EVENT, { detail: mode }))
}

/** 读/写展示模式并持久化；DOM 属性是真值源，组件卸载重挂后状态仍与 DOM 一致。 */
export function useDisplayMode() {
  const [displayMode, setDisplayModeState] = useState<DisplayMode>(readDisplayMode)

  useEffect(() => {
    const onChanged = () => setDisplayModeState(readDisplayMode())
    window.addEventListener(DISPLAY_MODE_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(DISPLAY_MODE_CHANGED_EVENT, onChanged)
  }, [])

  const setDisplayMode = useCallback((mode: DisplayMode) => {
    applyDisplayMode(mode)
    setDisplayModeState(mode)
  }, [])

  return { displayMode, setDisplayMode }
}
