// resourceApi.test.mjs — 资源管理器 API 客户端测试（node 直跑；mock fetch，不依赖 server 运行）。
// 断言对齐 /api/v1/projects/:projectId/resources 契约：URL / 方法 / 请求体 / 响应解析与错误抛出。
import test from "node:test"
import assert from "node:assert/strict"
import {
  createFolder,
  deleteResource,
  fetchResourceDirListing,
  fetchResourceTree,
  moveResource,
  patchResourceMeta,
  renameResource,
  resourceFileUrl,
  saveTextResource,
  scanAllMedia,
  scanResourceMedia,
  searchResources,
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

function makeListing() {
  return {
    version: 1,
    dir: "剧本",
    classes: [{ key: "script", label: "剧本", defaultInGame: true }],
    dirs: [{ name: "第一幕", path: "剧本/第一幕", official: false, hasChildren: true }],
    files: [
      {
        name: "总纲.md",
        path: "剧本/总纲.md",
        type: "file",
        official: false,
        id: "res-1",
        class: "script",
        label: null,
        parentId: null,
        inGame: null,
        effectiveInGame: true,
        mime: "text/markdown",
        bytes: 128,
        sha256: "b".repeat(64),
        width: null,
        height: null,
        duration: null,
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
    ],
  }
}

test("fetchResourceDirListing 用 dir 查询参数拉单层列表并整体解析", async () => {
  const calls = mockFetch(() => jsonResponse(200, makeListing()))
  const result = await fetchResourceDirListing(UUID, "剧本")
  assert.equal(calls[0].path, `${BASE}/tree?dir=${encodeURIComponent("剧本")}`)
  assert.equal(calls[0].init, undefined)
  assert.equal(result.dir, "剧本")
  assert.deepEqual(result.dirs, [{ name: "第一幕", path: "剧本/第一幕", official: false, hasChildren: true }])
  assert.equal(result.files[0].id, "res-1")
  // 根目录：空串也走 dir= 参数（服务端统一分支）。
  await fetchResourceDirListing(UUID, "")
  assert.equal(calls[1].path, `${BASE}/tree?dir=`)
})

test("fetchResourceDirListing 404 归一为 null（目录可能已被删除）", async () => {
  mockFetch(() => jsonResponse(404, { error: "目录不存在。", field: "dir" }))
  assert.equal(await fetchResourceDirListing(UUID, "已删除"), null)
})

test("fetchResourceDirListing 其他错误透传；缺 dirs/files/classes 抛格式错误", async () => {
  mockFetch(() => jsonResponse(403, { error: "无权访问该项目的资源。" }))
  await assertApiError(fetchResourceDirListing(UUID, "剧本"), 403, "无权访问")
  mockFetch(() => jsonResponse(200, { version: 1, dir: "剧本" }))
  await assertApiError(fetchResourceDirListing(UUID, "剧本"), 0, "目录列表响应格式无效")
})

test("scanResourceMedia POST scan-meta 只带 path（探测全在后端）；503/400 透传", async () => {
  const calls = mockFetch(() =>
    jsonResponse(200, { entry: { path: "clip/v.mp4", type: "file", width: 640, height: 360, duration: 12.5 } }),
  )
  const result = await scanResourceMedia(UUID, "clip/v.mp4")
  assert.equal(calls[0].path, `${BASE}/scan-meta?path=clip%2Fv.mp4`)
  assert.equal(calls[0].init.method, "POST")
  assert.equal(result.entry.width, 640)
  assert.equal(result.entry.duration, 12.5)

  mockFetch(() => jsonResponse(503, { error: "服务器未安装 ffprobe，无法探测音视频元数据。", field: "path" }))
  await assertApiError(scanResourceMedia(UUID, "clip/v.mp4"), 503, "ffprobe")
  mockFetch(() => jsonResponse(400, { error: "媒体探测失败：ffprobe 无法解析该文件。", field: "path" }))
  await assertApiError(scanResourceMedia(UUID, "broken.mp4"), 400, "无法解析")
})

test("searchResources 用 q 查询参数全库搜索并整体解析；400/格式错误透传", async () => {
  const calls = mockFetch(() =>
    jsonResponse(200, {
      version: 1,
      query: "剧本",
      results: [
        { name: "剧本", path: "剧本", type: "dir", official: false },
        { path: "剧本/act1.md", type: "file", official: false },
      ],
    }),
  )
  const result = await searchResources(UUID, "剧本")
  assert.equal(calls[0].path, `${BASE}/search?q=${encodeURIComponent("剧本")}`)
  assert.equal(result.query, "剧本")
  assert.equal(result.results.length, 2)
  assert.equal(result.results[0].type, "dir")
  assert.equal(result.results[1].type, "file")

  mockFetch(() => jsonResponse(400, { error: "搜索词不能为空。", field: "q" }))
  await assertApiError(searchResources(UUID, "  "), 400, "不能为空")
  mockFetch(() => jsonResponse(200, { version: 1, query: "x", results: "nope" }))
  await assertApiError(searchResources(UUID, "x"), 0, "搜索响应格式无效")
})

test("scanAllMedia POST scan-all 并解析统计；格式错误按整库重扫失败处理", async () => {
  const calls = mockFetch(() =>
    jsonResponse(200, { version: 1, ffprobeAvailable: true, scanned: 12, updated: 5, failed: 1, skipped: 0 }),
  )
  const result = await scanAllMedia(UUID)
  assert.equal(calls[0].path, `${BASE}/scan-all`)
  assert.equal(calls[0].init.method, "POST")
  assert.equal(result.ffprobeAvailable, true)
  assert.equal(result.scanned, 12)
  assert.equal(result.updated, 5)
  assert.equal(result.failed, 1)
  assert.equal(result.skipped, 0)

  mockFetch(() => jsonResponse(200, { version: 1, ffprobeAvailable: "yes", scanned: 3, updated: 0, failed: 0, skipped: 0 }))
  await assertApiError(scanAllMedia(UUID), 0, "整库重扫响应格式无效")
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

test("uploadResourceFile 媒体元数据（宽高/时长）以 query 追加；部分字段缺失只传存在的", async () => {
  const full = mockFetch(() => jsonResponse(201, { entry: { path: "clip/v.mp4", type: "file" } }))
  await uploadResourceFile(UUID, "clip/v.mp4", new ArrayBuffer(4), "video/mp4", {
    width: 640,
    height: 360,
    duration: 12.5,
  })
  assert.equal(
    full[0].path,
    `${BASE}/file?path=clip%2Fv.mp4&width=640&height=360&duration=12.5`,
  )

  const audioOnly = mockFetch(() => jsonResponse(201, { entry: { path: "voice/a.mp3", type: "file" } }))
  await uploadResourceFile(UUID, "voice/a.mp3", new ArrayBuffer(4), "audio/mpeg", { duration: 3.25 })
  assert.equal(audioOnly[0].path, `${BASE}/file?path=voice%2Fa.mp3&duration=3.25`)

  // 不传 meta：query 只有 path（保持兼容）。
  const none = mockFetch(() => jsonResponse(201, { entry: { path: "x.bin", type: "file" } }))
  await uploadResourceFile(UUID, "x.bin", new ArrayBuffer(1), "application/octet-stream")
  assert.equal(none[0].path, `${BASE}/file?path=x.bin`)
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
