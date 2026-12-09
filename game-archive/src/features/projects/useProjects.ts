// useProjects.ts — 档案列表加载 hook。
// 职责：首载 + 令牌变更 / 跨标签页 storage 事件触发的重置重载；
// epoch 计数保证只有最新一次请求的结果会落到状态（过期响应丢弃）。
import { useEffect, useRef, useState } from "react"
import { TOKEN_CHANGED_EVENT, TOKEN_STORAGE_KEY } from "../../studioFetch.mjs"
import { api } from "./api"
import type { Project } from "./types"

export interface UseProjectsOptions {
  /** 重置重载（令牌变更）时清空档案相关本地状态：关编辑器 / 回总览等，由 App 决定。 */
  onReset?: () => void
}

export function useProjects({ onReset }: UseProjectsOptions = {}) {
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const refreshEpoch = useRef(0)
  // onReset 依赖 App 的导航回调：用 ref 转发最新值，避免 effect 闭包过期。
  const onResetRef = useRef(onReset)
  onResetRef.current = onReset

  async function refresh(clear = false) {
    const epoch = ++refreshEpoch.current
    if (clear) {
      setProjects([])
      onResetRef.current?.()
    }
    setLoading(true)
    setLoadError("")
    try {
      const result = await api<{ projects: Project[] }>()
      if (epoch === refreshEpoch.current) setProjects(result.projects)
    } catch (error) {
      if (epoch === refreshEpoch.current) setLoadError(error instanceof Error ? error.message : "无法加载档案。")
    } finally {
      if (epoch === refreshEpoch.current) setLoading(false)
    }
  }

  useEffect(() => {
    const onTokenChanged = () => { void refresh(true) }
    const onStorage = (event: StorageEvent) => {
      if (event.key === TOKEN_STORAGE_KEY || event.key === null) onTokenChanged()
    }
    void refresh()
    window.addEventListener(TOKEN_CHANGED_EVENT, onTokenChanged)
    window.addEventListener("storage", onStorage)
    return () => {
      refreshEpoch.current++
      window.removeEventListener(TOKEN_CHANGED_EVENT, onTokenChanged)
      window.removeEventListener("storage", onStorage)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 与原 App 行为一致：只在挂载时注册监听并首载。
  }, [])

  return { projects, setProjects, loading, loadError, refresh }
}
