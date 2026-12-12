// useDirTabs.ts — 目录标签页 React 编排：localStorage 持久化（按档案 ID 隔离）+
// dirTabsState.mjs 纯逻辑归约。open/close 的返回值经 ref 镜像立即可用，供
// ResourceManager 决定是否 changeDir 导航（模式同 useResourceManager 的 ref 镜像）。
import { useCallback, useEffect, useRef, useState } from "react"
import {
  closeDirTab,
  initDirTabs,
  openDirTab,
  parseStoredDirTabs,
  serializeDirTabs,
  syncDirTabPath,
  type DirTab,
  type DirTabsState,
} from "./dirTabsState.mjs"

const DIR_TABS_STORAGE_PREFIX = "game-archive-resource-tabs:"

function storageKey(projectId: string): string {
  return `${DIR_TABS_STORAGE_PREFIX}${projectId}`
}

/** 读取并解析持久化记录；无记录 / 隐私模式等异常 → null（回退单标签）。 */
function readStored(projectId: string) {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(storageKey(projectId))
    return raw === null ? null : parseStoredDirTabs(raw)
  } catch {
    return null
  }
}

export interface DirTabsController {
  /** 标签列表（恒非空）。 */
  tabs: DirTab[]
  activeId: string
  /** 激活标签（tabs 恒非空，必存在）。 */
  activeTab: DirTab
  /** 激活指定标签（未知 id / 已激活则 no-op）。 */
  activate: (id: string) => void
  /** 打开（或去重激活）目录标签；返回目标标签。 */
  open: (path: string) => DirTab
  /** 关闭标签；返回关闭后应导航到的目录（null = 无需导航；最后一个标签不可关）。 */
  close: (id: string) => string | null
  /** 目录内导航 → 激活标签 path 跟随。 */
  syncActivePath: (path: string) => void
}

export function useDirTabs(projectId: string, initialPath: string): DirTabsController {
  const [state, setState] = useState<DirTabsState>(() => initDirTabs(readStored(projectId), initialPath))
  // 状态 ref 镜像：事件回调里读写最新标签集并同步计算返回值（open/close 需要）。
  const stateRef = useRef(state)

  // 状态变化即落盘（量小，无需防抖）。
  useEffect(() => {
    stateRef.current = state
    try {
      window.localStorage.setItem(storageKey(projectId), serializeDirTabs(state))
    } catch {
      /* 隐私模式等写入失败仅影响持久化，不影响当次会话。 */
    }
  }, [projectId, state])

  // projectId 变化（无 key 重挂载的防御路径）：按新档案重新初始化并落盘。
  // 跳过挂载首轮——初始 state 已由 useState 惰性初始化（含 URL 深链接管）。
  const mountedRef = useRef(false)
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true
      return
    }
    const next = initDirTabs(readStored(projectId), "")
    stateRef.current = next
    setState(next)
  }, [projectId])

  const activate = useCallback((id: string) => {
    const current = stateRef.current
    if (id === current.activeId || !current.tabs.some((tab) => tab.id === id)) return
    const next = { ...current, activeId: id }
    stateRef.current = next
    setState(next)
  }, [])

  const open = useCallback((path: string): DirTab => {
    const next = openDirTab(stateRef.current, path)
    stateRef.current = next
    setState(next)
    return next.tabs.find((tab) => tab.id === next.activeId) ?? next.tabs[0]
  }, [])

  const close = useCallback((id: string): string | null => {
    const { state: next, navigatePath } = closeDirTab(stateRef.current, id)
    stateRef.current = next
    setState(next)
    return navigatePath
  }, [])

  const syncActivePath = useCallback((path: string) => {
    const next = syncDirTabPath(stateRef.current, path)
    if (next === stateRef.current) return
    stateRef.current = next
    setState(next)
  }, [])

  const activeTab = state.tabs.find((tab) => tab.id === state.activeId) ?? state.tabs[0]
  return { tabs: state.tabs, activeId: state.activeId, activeTab, activate, open, close, syncActivePath }
}
