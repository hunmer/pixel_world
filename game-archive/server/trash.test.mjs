// trash.test.mjs — movePathsToTrash 契约：不存在的路径跳过；真实文件移入系统回收站后原路径消失。
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { movePathsToTrash } from "./trash.mjs"

test("movePathsToTrash skips missing paths without touching the system trash", async () => {
  const missing = join(tmpdir(), "game-archive-trash-missing", "nope.txt")
  assert.deepEqual(await movePathsToTrash([missing]), [])
})

test("movePathsToTrash sends real files to the system trash", async (t) => {
  // 回收站是平台能力：仅 win32 / darwin 必测；Linux 上无 gio/trash-put 等工具时跳过。
  if (process.platform !== "win32" && process.platform !== "darwin") {
    let available = false
    for (const tool of ["gio", "trash-put", "kioclient"]) {
      try {
        execFileSync(tool, ["--version"], { stdio: "ignore" })
        available = true
        break
      } catch {}
    }
    if (!available) return t.skip("无可用回收站工具")
  }
  const directory = mkdtempSync(join(tmpdir(), "game-archive-trash-"))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, "sent-to-trash.txt")
  writeFileSync(file, "trash me")
  const trashed = await movePathsToTrash([file])
  assert.deepEqual(trashed, [file])
  assert.equal(existsSync(file), false)
})
