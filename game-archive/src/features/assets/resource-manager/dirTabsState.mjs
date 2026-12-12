// dirTabsState.mjs — 资源管理器目录标签页纯逻辑：localStorage 记录的解析校验、
// 初始化（URL 深链优先于持久化激活目录）、打开（同目录去重）、关闭（相邻接替，
// 最后一个不可关）与标签文案。React 状态与 localStorage 读写编排在 useDirTabs.ts
// （node --test 直接执行；tsc 走 dirTabsState.d.mts 认类型，模式同 resourceApi.mjs）。

let idSeq = 0

/** 新标签 id：仅会话内保证唯一（持久化只存 path 顺序，恢复时重新分配 id）。 */
function newTabId() {
  idSeq += 1
  return `dir-tab-${idSeq}`
}

/**
 * 解析 localStorage 记录；形状非法 / 空列表 / 激活下标越界一律返回 null
 * （调用方回退为单标签）。记录形状：{"paths":["","a/b"],"activeIndex":1}。
 */
export function parseStoredDirTabs(raw) {
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (data === null || typeof data !== "object" || !Array.isArray(data.paths) || data.paths.length === 0) {
    return null
  }
  const paths = []
  for (const path of data.paths) {
    if (typeof path !== "string") return null
    paths.push(path)
  }
  const activeIndex = data.activeIndex
  if (
    typeof activeIndex !== "number" ||
    !Number.isInteger(activeIndex) ||
    activeIndex < 0 ||
    activeIndex >= paths.length
  ) {
    return null
  }
  return { paths, activeIndex }
}

/** 初始化标签集：无持久化 → 单标签指向 initialPath；有 → 恢复（id 重新分配）。
 * URL 深链非空且与持久化激活目录不同 → 深链接管激活标签（列表里已有该目录则
 * 激活它，否则改写激活标签的目录）。 */
export function initDirTabs(stored, initialPath) {
  if (!stored) {
    const tab = { id: newTabId(), path: initialPath }
    return { tabs: [tab], activeId: tab.id }
  }
  const paths = [...stored.paths]
  let activeIndex = stored.activeIndex
  if (initialPath !== "" && paths[activeIndex] !== initialPath) {
    const hit = paths.indexOf(initialPath)
    if (hit >= 0) activeIndex = hit
    else paths[activeIndex] = initialPath
  }
  const tabs = paths.map((path) => ({ id: newTabId(), path }))
  return { tabs, activeId: tabs[activeIndex].id }
}

/** 打开目录标签：同目录已存在 → 仅激活（已是激活则原样返回）；否则尾部新增并激活。 */
export function openDirTab(state, path) {
  const hit = state.tabs.find((tab) => tab.path === path)
  if (hit) {
    return hit.id === state.activeId ? state : { ...state, activeId: hit.id }
  }
  const tab = { id: newTabId(), path }
  return { tabs: [...state.tabs, tab], activeId: tab.id }
}

/**
 * 关闭标签：最后一个不可关（原样返回）；关闭非激活标签不影响激活、无需导航；
 * 关闭激活标签 → 右侧（无则左侧）相邻接替。navigatePath = 关闭后应导航到的目录
 * （null = 无需导航）。
 */
export function closeDirTab(state, id) {
  if (state.tabs.length <= 1) return { state, navigatePath: null }
  const index = state.tabs.findIndex((tab) => tab.id === id)
  if (index < 0) return { state, navigatePath: null }
  const tabs = state.tabs.filter((tab) => tab.id !== id)
  if (id !== state.activeId) return { state: { tabs, activeId: state.activeId }, navigatePath: null }
  const successor = state.tabs[index + 1] ?? state.tabs[index - 1]
  return { state: { tabs, activeId: successor.id }, navigatePath: successor.path }
}

/** 目录内导航（面包屑 / 目录树 / 双击目录卡 / 搜索跳转 / 失效回退）→ 激活标签跟随。 */
export function syncDirTabPath(state, path) {
  const active = state.tabs.find((tab) => tab.id === state.activeId)
  if (!active || active.path === path) return state
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.id === state.activeId ? { ...tab, path } : tab)),
  }
}

/** 序列化为 localStorage 记录（只存 path 顺序 + 激活下标；id 不跨会话复用）。 */
export function serializeDirTabs(state) {
  return JSON.stringify({
    paths: state.tabs.map((tab) => tab.path),
    activeIndex: Math.max(
      0,
      state.tabs.findIndex((tab) => tab.id === state.activeId),
    ),
  })
}

/** 标签文案：根目录固定「根目录」，子目录取路径最后一段。 */
export function dirTabLabel(path) {
  if (path === "") return "根目录"
  const slash = path.lastIndexOf("/")
  return slash === -1 ? path : path.slice(slash + 1)
}
