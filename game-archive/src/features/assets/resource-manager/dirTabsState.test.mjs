// dirTabsState.test.mjs — 目录标签页纯逻辑测试（node 直跑 / node --test 均可）。
import test from "node:test"
import assert from "node:assert/strict"
import {
  parseStoredDirTabs,
  initDirTabs,
  openDirTab,
  closeDirTab,
  syncDirTabPath,
  serializeDirTabs,
  dirTabLabel,
} from "./dirTabsState.mjs"

/** paths + 激活下标 → 状态（id 由 init 分配，测试只关心 path 顺序与激活位置）。 */
function stateOf(paths, activeIndex = 0) {
  return initDirTabs({ paths, activeIndex }, "")
}

function pathsOf(state) {
  return state.tabs.map((tab) => tab.path)
}

test("parseStoredDirTabs：合法记录解析，非法形状返回 null", () => {
  assert.deepEqual(parseStoredDirTabs(JSON.stringify({ paths: ["", "a"], activeIndex: 1 })), {
    paths: ["", "a"],
    activeIndex: 1,
  })
  assert.equal(parseStoredDirTabs("not-json"), null)
  assert.equal(parseStoredDirTabs(JSON.stringify({ paths: [], activeIndex: 0 })), null)
  assert.equal(parseStoredDirTabs(JSON.stringify({ paths: ["a", 3], activeIndex: 0 })), null)
  assert.equal(parseStoredDirTabs(JSON.stringify({ paths: ["a"], activeIndex: -1 })), null)
  assert.equal(parseStoredDirTabs(JSON.stringify({ paths: ["a"], activeIndex: 1 })), null)
  assert.equal(parseStoredDirTabs(JSON.stringify({ paths: ["a"] })), null)
})

test("initDirTabs：无持久化 → 单标签指向初始目录", () => {
  const state = initDirTabs(null, "a/b")
  assert.deepEqual(pathsOf(state), ["a/b"])
  assert.equal(state.tabs[0].path, "a/b")
})

test("initDirTabs：持久化恢复，URL 深链为空时保持持久化激活目录", () => {
  const stored = { paths: ["", "a/b", "c"], activeIndex: 1 }
  const state = initDirTabs(stored, "")
  assert.deepEqual(pathsOf(state), ["", "a/b", "c"])
  assert.equal(state.tabs[1].id, state.activeId)
})

test("initDirTabs：URL 深链命中已存目录 → 激活该标签", () => {
  const state = initDirTabs({ paths: ["", "a/b", "c"], activeIndex: 0 }, "c")
  assert.deepEqual(pathsOf(state), ["", "a/b", "c"])
  assert.equal(state.tabs[2].id, state.activeId)
})

test("initDirTabs：URL 深链不在列表 → 改写激活标签的目录", () => {
  const state = initDirTabs({ paths: ["", "a/b"], activeIndex: 0 }, "x/y")
  assert.deepEqual(pathsOf(state), ["x/y", "a/b"])
  assert.equal(state.tabs[0].id, state.activeId)
})

test("openDirTab：新目录尾部新增并激活", () => {
  const state = openDirTab(stateOf(["", "a"]), "b")
  assert.deepEqual(pathsOf(state), ["", "a", "b"])
  assert.equal(state.tabs[2].id, state.activeId)
})

test("openDirTab：同目录去重激活，不新增；已激活则原引用返回", () => {
  const before = stateOf(["", "a"], 1)
  const activated = openDirTab(before, "")
  assert.deepEqual(pathsOf(activated), ["", "a"])
  assert.equal(activated.tabs[0].id, activated.activeId)
  assert.equal(openDirTab(activated, ""), activated)
})

test("closeDirTab：最后一个标签不可关（原样返回且无需导航）", () => {
  const before = stateOf([""])
  const { state, navigatePath } = closeDirTab(before, before.activeId)
  assert.equal(state, before)
  assert.equal(navigatePath, null)
})

test("closeDirTab：关闭非激活标签 → 激活不变、无需导航", () => {
  const before = stateOf(["", "a", "b"], 1)
  const idle = before.tabs[0]
  const { state, navigatePath } = closeDirTab(before, idle.id)
  assert.deepEqual(pathsOf(state), ["a", "b"])
  assert.equal(state.activeId, before.activeId)
  assert.equal(navigatePath, null)
})

test("closeDirTab：关闭激活标签 → 右侧相邻接替并导航", () => {
  const before = stateOf(["", "a", "b"], 1)
  const { state, navigatePath } = closeDirTab(before, before.activeId)
  assert.deepEqual(pathsOf(state), ["", "b"])
  assert.equal(navigatePath, "b")
  assert.equal(state.tabs[1].id, state.activeId)
})

test("closeDirTab：关闭末尾激活标签 → 左侧相邻接替", () => {
  const before = stateOf(["", "a", "b"], 2)
  const { state, navigatePath } = closeDirTab(before, before.activeId)
  assert.deepEqual(pathsOf(state), ["", "a"])
  assert.equal(navigatePath, "a")
})

test("closeDirTab：未知 id 原样返回", () => {
  const before = stateOf(["", "a"], 1)
  const { state, navigatePath } = closeDirTab(before, "nope")
  assert.equal(state, before)
  assert.equal(navigatePath, null)
})

test("syncDirTabPath：激活标签跟随目录导航，其余标签不动", () => {
  const before = stateOf(["", "a"], 0)
  const state = syncDirTabPath(before, "a/c")
  assert.deepEqual(pathsOf(state), ["a/c", "a"])
  assert.equal(state.tabs[0].id, state.activeId)
})

test("syncDirTabPath：路径相同 → 原引用返回（避免无效渲染）", () => {
  const before = stateOf(["", "a"], 1)
  assert.equal(syncDirTabPath(before, "a"), before)
})

test("serializeDirTabs ↔ parseStoredDirTabs：往返一致（丢 id 只存顺序与激活位）", () => {
  const state = stateOf(["", "a/b", "c"], 2)
  const restored = parseStoredDirTabs(serializeDirTabs(state))
  assert.deepEqual(restored, { paths: ["", "a/b", "c"], activeIndex: 2 })
})

test("dirTabLabel：根目录与子目录末段", () => {
  assert.equal(dirTabLabel(""), "根目录")
  assert.equal(dirTabLabel("a"), "a")
  assert.equal(dirTabLabel("a/b/c"), "c")
})
