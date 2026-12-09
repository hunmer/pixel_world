// resourceApi.test.mjs — 资源管理器 API 客户端测试（node 直跑；mock fetch，不依赖 server 运行）。
// 断言对齐 /api/v1/projects/:projectId/resources 契约：URL / 方法 / 请求体 / 响应解析与错误抛出。
import test from "node:test"
import assert from "node:assert/strict"
import {
  createFolder,
  deleteResource,
  fetchResourceTree,
  moveResource,
  patchResourceMeta,
  renameResource,
  resourceFileUrl,
  saveTextResource,
  uploadResourceFile,
} from "./resourceApi.mjs"
import { AssetApiError } from "./api.mjs"

const UUID = "01234567-89ab-4def-a123-456789abcdef"
const BASE = `/api/v1/projects/${UUID}/resources`

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (payload === undefined ? "" : JSON.stringify(payload)),
  }
}

function mockFetch(handler) {
  const calls = []
  globalThis.fetch = async (path, init) => {
    calls.push({ path, init })
    return handler({ path, init, index: calls.length - 1 })
  }
  return calls
}

async function assertApiError(promise, status, messagePart) {
  try {
    await promise
    assert.fail("应当抛出 AssetApiError")
  } catch (error) {
    assert.ok(error instanceof AssetApiError, `错误类型应是 AssetApiError，实际 ${error?.constructor?.name}`)
    assert.equal(error.status, status)
    if (messagePart !== undefined) assert.ok(error.message.includes(messagePart), `消息应含「${messagePart}」：${error.message}`)
  }
}

function makeTree() {
  return {
    version: 1,
    tree: {
      name: "",
      path: "",
      type: "dir",
      official: false,
      children: [
        {
          name: "official",
          path: "official",
          type: "dir",
          official: true,
          children: [
            {
              name: "hero.png",
              path: "official/hero.png",
              type: "file",
              official: true,
              id: "res-hero",
              class: "avatar",
              label: "主角头像",
              parentId: null,
              inGame: null,
              effectiveInGame: true,
              mime: "image/png",
              bytes: 1024,
              sha256: "a".repeat(64),
              updatedAt: "2026-12-01T00:00:00.000Z",
            },
          ],
        },
      ],
    },
    classes: [{ key: "avatar", label: "头像", defaultInGame: true }],
  }
}

test("fetchResourceTree 请求 tree 端点并整体解析响应", async () => {
  const calls = mockFetch(() => jsonResponse(200, makeTree()))
  const result = await fetchResourceTree(UUID)
  assert.equal(calls[0].path, `${BASE}/tree`)
  assert.equal(calls[0].init, undefined)
  assert.equal(result.version, 1)
  assert.equal(result.tree.type, "dir")
  assert.equal(result.tree.children[0].official, true)
  assert.deepEqual(result.classes, [{ key: "avatar", label: "头像", defaultInGame: true }])
})

test("fetchResourceTree 缺 tree/classes 时抛格式错误（不发无效数据给调用方）", async () => {
  mockFetch(() => jsonResponse(200, { version: 1 }))
  await assertApiError(fetchResourceTree(UUID), 0, "资源目录响应格式无效")
  mockFetch(() => jsonResponse(200, { tree: { type: "dir" } }))
  await assertApiError(fetchResourceTree(UUID), 0, "资源目录响应格式无效")
})

test("fetchResourceTree 服务端错误透传 message（404/403）", async () => {
  mockFetch(() => jsonResponse(404, { error: "项目不存在。" }))
  await assertApiError(fetchResourceTree(UUID), 404, "项目不存在")
  mockFetch(() => jsonResponse(403, { error: "无权访问该项目的资源。" }))
  await assertApiError(fetchResourceTree(UUID), 403, "无权访问")
})

test("resourceFileUrl 用 query 传 path 并按哈希前缀失效缓存", () => {
  assert.equal(resourceFileUrl(UUID, "official/hero.png"), `${BASE}/file?path=official%2Fhero.png`)
  assert.equal(
    resourceFileUrl(UUID, "docs/设定 a.md", "abcdef123400" + "0".repeat(50)),
    `${BASE}/file?path=docs%2F%E8%AE%BE%E5%AE%9A%20a.md&v=abcdef123400`,
  )
})

test("createFolder POST JSON {path} 并解析 201 entry；409 透传重名错误", async () => {
  const calls = mockFetch(() => jsonResponse(201, { entry: { path: "scenes", type: "dir", official: false } }))
  const result = await createFolder(UUID, "scenes")
  assert.equal(calls[0].path, `${BASE}/folder`)
  assert.equal(calls[0].init.method, "POST")
  assert.equal(calls[0].init.headers["Content-Type"], "application/json")
  assert.deepEqual(JSON.parse(calls[0].init.body), { path: "scenes" })
  assert.equal(result.entry.path, "scenes")

  mockFetch(() => jsonResponse(409, { error: "同名条目已存在。", field: "path" }))
  await assertApiError(createFolder(UUID, "scenes"), 409, "已存在")
})

test("uploadResourceFile POST 原始字节（非 JSON），Content-Type=mime，path 走 query", async () => {
  const calls = mockFetch(() => jsonResponse(201, { entry: { path: "img/a.png", type: "file" } }))
  const bytes = new ArrayBuffer(8)
  const result = await uploadResourceFile(UUID, "img/a.png", bytes, "image/png")
  assert.equal(calls[0].path, `${BASE}/file?path=img%2Fa.png`)
  assert.equal(calls[0].init.method, "POST")
  assert.equal(calls[0].init.headers["Content-Type"], "image/png")
  assert.equal(calls[0].init.body, bytes)
  assert.equal(result.entry.path, "img/a.png")
})

test("saveTextResource PUT JSON {path, content}；400 校验错误透传", async () => {
  const calls = mockFetch(() => jsonResponse(200, { entry: { path: "docs/a.md", type: "file" } }))
  await saveTextResource(UUID, "docs/a.md", "# 你好\n")
  assert.equal(calls[0].path, `${BASE}/text`)
  assert.equal(calls[0].init.method, "PUT")
  assert.equal(calls[0].init.headers["Content-Type"], "application/json")
  assert.deepEqual(JSON.parse(calls[0].init.body), { path: "docs/a.md", content: "# 你好\n" })

  mockFetch(() => jsonResponse(400, { error: "content 必须是字符串。", field: "content" }))
  await assertApiError(saveTextResource(UUID, "docs/a.md", null), 400, "content")
})

test("moveResource POST JSON {from, to}；409 重名与 400 移进自身子目录透传", async () => {
  const calls = mockFetch(() => jsonResponse(200, { entry: { path: "b/a.png", type: "file" } }))
  const result = await moveResource(UUID, "a.png", "b")
  assert.equal(calls[0].path, `${BASE}/move`)
  assert.equal(calls[0].init.method, "POST")
  assert.deepEqual(JSON.parse(calls[0].init.body), { from: "a.png", to: "b" })
  assert.equal(result.entry.path, "b/a.png")

  mockFetch(() => jsonResponse(409, { error: "目标目录已有同名条目。", field: "to" }))
  await assertApiError(moveResource(UUID, "a.png", "b"), 409, "同名")
  mockFetch(() => jsonResponse(400, { error: "不能把目录移动到自身子目录内。", field: "to" }))
  await assertApiError(moveResource(UUID, "b", "b/c"), 400, "自身子目录")
})

test("renameResource POST JSON {path, name}", async () => {
  const calls = mockFetch(() => jsonResponse(200, { entry: { path: "b/新名.png", type: "file" } }))
  const result = await renameResource(UUID, "b/旧名.png", "新名.png")
  assert.equal(calls[0].path, `${BASE}/rename`)
  assert.equal(calls[0].init.method, "POST")
  assert.equal(calls[0].init.headers["Content-Type"], "application/json")
  assert.deepEqual(JSON.parse(calls[0].init.body), { path: "b/旧名.png", name: "新名.png" })
  assert.equal(result.entry.path, "b/新名.png")
})

test("deleteResource 走 DELETE + query 并解析 {deleted}", async () => {
  const calls = mockFetch(() => jsonResponse(200, { deleted: true }))
  const result = await deleteResource(UUID, "old folder/x")
  assert.equal(calls[0].path, `${BASE}/entry?path=old%20folder%2Fx`)
  assert.equal(calls[0].init.method, "DELETE")
  assert.deepEqual(result, { deleted: true })

  mockFetch(() => jsonResponse(404, { error: "条目不存在。" }))
  await assertApiError(deleteResource(UUID, "missing"), 404, "不存在")
})

test("patchResourceMeta PATCH JSON 合并 path 与 patch 字段（含 null 三态）", async () => {
  const calls = mockFetch(() => jsonResponse(200, { entry: { path: "a.png", inGame: null } }))
  await patchResourceMeta(UUID, "a.png", { class: "avatar" })
  assert.equal(calls[0].path, `${BASE}/meta`)
  assert.equal(calls[0].init.method, "PATCH")
  assert.equal(calls[0].init.headers["Content-Type"], "application/json")
  assert.deepEqual(JSON.parse(calls[0].init.body), { path: "a.png", class: "avatar" })

  await patchResourceMeta(UUID, "a.png", { parentId: null, inGame: null })
  assert.deepEqual(JSON.parse(calls[1].init.body), { path: "a.png", parentId: null, inGame: null })

  await patchResourceMeta(UUID, "a.png", { parentId: "res-hero", inGame: false })
  assert.deepEqual(JSON.parse(calls[2].init.body), { path: "a.png", parentId: "res-hero", inGame: false })

  mockFetch(() => jsonResponse(422, { error: "class 必须是已定义的资源类。", field: "class" }))
  await assertApiError(patchResourceMeta(UUID, "a.png", { class: "nope" }), 422, "资源类")
})

test("网络失败归一为 status 0 的 AssetApiError", async () => {
  globalThis.fetch = async () => {
    throw new TypeError("fetch failed")
  }
  await assertApiError(fetchResourceTree(UUID), 0, "网络请求失败")
})
