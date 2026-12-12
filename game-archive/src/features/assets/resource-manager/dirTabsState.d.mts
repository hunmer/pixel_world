/**
 * dirTabsState.mjs 的类型声明（模式同 resourceApi.d.mts：tsc 经本声明认类型，
 * Node --test 直接执行 .mjs，useDirTabs.ts 经本模块消费）。
 */

/** 单个目录标签：id 仅会话内稳定（React key / 激活定位），path 为目录路径（根为空串）。 */
export interface DirTab {
  id: string
  /** 相对资源根的目录路径；资源根目录为空串。 */
  path: string
}

/** 标签集状态：tabs 恒非空（最后一个标签不可关闭），activeId 恒指向其中之一。 */
export interface DirTabsState {
  tabs: DirTab[]
  activeId: string
}

/** localStorage 记录的解析结果（id 不持久化，恢复时重新分配）。 */
export interface StoredDirTabs {
  paths: string[]
  activeIndex: number
}

/** 解析 localStorage 记录；形状非法 / 空列表 / 激活下标越界返回 null。 */
export function parseStoredDirTabs(raw: string): StoredDirTabs | null

/** 初始化标签集：持久化恢复 + URL 深链非空时深链接管激活标签。 */
export function initDirTabs(stored: StoredDirTabs | null, initialPath: string): DirTabsState

/** 打开目录标签（同目录去重激活；新目录尾部新增并激活）。 */
export function openDirTab(state: DirTabsState, path: string): DirTabsState

/** 关闭标签的结果：navigatePath = 关闭后应导航到的目录（null = 无需导航）。 */
export function closeDirTab(state: DirTabsState, id: string): {
  state: DirTabsState
  navigatePath: string | null
}

/** 目录内导航 → 激活标签 path 跟随（相同则原引用返回）。 */
export function syncDirTabPath(state: DirTabsState, path: string): DirTabsState

/** 序列化为 localStorage 记录。 */
export function serializeDirTabs(state: DirTabsState): string

/** 标签文案：根目录固定「根目录」，子目录取路径最后一段。 */
export function dirTabLabel(path: string): string
