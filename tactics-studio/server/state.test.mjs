import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { createStateStore, saveState } from "./state.mjs"

// state.test.mjs — 事务原子性契约：写盘失败与 mutator 抛错都不得改变内存或已提交档案。
// 夹具技巧：把 <filename>.tmp 预置为目录，writeFileSync 必然 EISDIR，
// 模拟「写盘失败」，同时保证主状态文件不被触碰。

function temporaryDirectory() {
  return mkdtempSync(join(tmpdir(), "tactics-studio-state-"))
}

test("事务写盘失败：内存与磁盘都保持已提交状态", () => {
  const directory = temporaryDirectory()
  try {
    const filename = join(directory, "projects.json")
    const store = createStateStore(filename)
    store.transaction((state) => state.projects.push({ id: "p1", name: "先行档案" }))

    // 预置 .tmp 为目录 → saveState 的 writeFileSync 必然失败（EISDIR）。
    mkdirSync(`${filename}.tmp`)
    const diskBefore = readFileSync(filename, "utf8")

    assert.throws(
      () => store.transaction((state) => state.projects.push({ id: "p2", name: "幽灵档案" })),
      /EISDIR/,
    )
    // 修复点：mutator 已在 live state 上执行，写盘失败后内存变脏。
    assert.equal(
      store.read().projects.length,
      1,
      "写盘失败后内存状态不得包含未提交的修改",
    )
    assert.equal(readFileSync(filename, "utf8"), diskBefore, "磁盘档案必须保持已提交内容")
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("mutator 中途抛错：已做的修改全部回滚", () => {
  const directory = temporaryDirectory()
  try {
    const filename = join(directory, "projects.json")
    const store = createStateStore(filename)
    store.transaction((state) => state.users.push({ id: "u1", name: "既有账号" }))

    assert.throws(
      () =>
        store.transaction((state) => {
          state.users.push({ id: "u2", name: "半途账号" })
          state.projects.push({ id: "p1", name: "半途档案" })
          throw new Error("mutator 中途失败")
        }),
      /mutator 中途失败/,
    )
    assert.equal(store.read().users.length, 1, "mutator 抛错后内存不得残留半途修改")
    assert.equal(store.read().projects.length, 0)
    const parsed = JSON.parse(readFileSync(filename, "utf8"))
    assert.equal(parsed.users.length, 1, "磁盘档案保持已提交内容")
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("事务成功后：读端立即看到新状态，写入方对象进入存储", () => {
  const directory = temporaryDirectory()
  try {
    const store = createStateStore(join(directory, "projects.json"))
    const project = { id: "p1", name: "档案" }
    const returned = store.transaction((state) => {
      state.projects.push(project)
      return state.projects[0]
    })
    assert.equal(store.read().projects.length, 1)
    assert.equal(returned.id, "p1")
    assert.equal(JSON.parse(readFileSync(join(directory, "projects.json"), "utf8")).projects[0].id, "p1")
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("saveState 原子替换：失败不留半写主文件", () => {
  const directory = temporaryDirectory()
  try {
    const filename = join(directory, "projects.json")
    saveState(filename, { version: 1, users: [], projects: [] })
    const before = readFileSync(filename, "utf8")
    mkdirSync(`${filename}.tmp`)
    assert.throws(() => saveState(filename, { version: 1, users: [], projects: [{ id: "x" }] }), /EISDIR/)
    assert.equal(readFileSync(filename, "utf8"), before)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
