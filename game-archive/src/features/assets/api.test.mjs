// api.test.mjs — 素材 API 客户端测试（node 直跑；mock fetch，不依赖 server 运行）。
// 断言对齐 server/assets.mjs registerAssetRoutes 的真实路由形状与错误码。
import test from "node:test"
import assert from "node:assert/strict"
import {
  AssetApiError,
  assetBlobUrl,
  assetThumbnailUrl,
  assetsPath,
  getAsset,
  listAssets,
  listAssetsPage,
  previewEffectInGodot,
  profileBlobUrl,
  putAsset,
  uploadAssetBlob,
  uploadProfileBlob,
  validateReferences,
} from "./api.mjs"

const UUID = "01234567-89ab-4def-a123-456789abcdef"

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

async function assertApiError(promise, status, messagePart, path) {
  try {
    await promise
    assert.fail("应当抛出 AssetApiError")
  } catch (error) {
    assert.ok(error instanceof AssetApiError, `错误类型应是 AssetApiError，实际 ${error?.constructor?.name}`)
    assert.equal(error.status, status)
    if (messagePart !== undefined) assert.ok(error.message.includes(messagePart), `消息应含「${messagePart}」：${error.message}`)
    assert.equal(error.path, path)
  }
}

test("assetsPath 对项目与素材 ID 做编码且不带多余斜杠", () => {
  assert.equal(assetsPath(UUID), `/api/v1/projects/${UUID}/assets`)
  assert.equal(assetsPath(UUID, "pine.tree"), `/api/v1/projects/${UUID}/assets/pine.tree`)
  assert.equal(assetsPath("a b", "x/y"), `/api/v1/projects/a%20b/assets/x%2Fy`)
})

test("listAssets 请求库并在响应缺 library 时回退空库", async () => {
  const calls = mockFetch(() => jsonResponse(200, { library: { version: 1, assets: [{ id: "pine", kind: "plant" }] } }))
  const library = await listAssets(UUID, "building")
  assert.equal(calls[0].path, `/api/v1/projects/${UUID}/assets?kind=building`)
  assert.equal(calls[0].init, undefined)
  assert.deepEqual(library.assets, [{ id: "pine", kind: "plant" }])
})

test("listAssets 无 kind 时不带查询参数；坏响应回退空库", async () => {
  const calls = mockFetch(() => jsonResponse(200, {}))
  const library = await listAssets(UUID)
  assert.equal(calls[0].path, `/api/v1/projects/${UUID}/assets`)
  assert.deepEqual(library, { assets: [] })
})

test("getAsset 解包 asset 字段", async () => {
  mockFetch(() => jsonResponse(200, { asset: { id: "pine", kind: "plant", name: "松树", image: "pine.png" } }))
  const asset = await getAsset(UUID, "pine")
  assert.equal(asset.id, "pine")
  assert.equal(asset.kind, "plant")
})

test("getAsset 404 映射为 AssetApiError 并保留服务端消息", async () => {
  mockFetch(() => jsonResponse(404, { error: "找不到素材。" }))
  await assertApiError(getAsset(UUID, "missing"), 404, "找不到素材", undefined)
})

test("putAsset 使用 PUT + JSON 描述符，透传 400 校验错误与 path", async () => {
  const calls = mockFetch(() => jsonResponse(400, { error: "name 必须是非空字符串", path: "name" }))
  await assertApiError(putAsset(UUID, "hut", { id: "hut", kind: "building", name: " ", image: "hut.png" }), 400, "name", "name")
  assert.equal(calls[0].init.method, "PUT")
  assert.equal(calls[0].init.headers["Content-Type"], "application/json")
  assert.deepEqual(JSON.parse(calls[0].init.body), { id: "hut", kind: "building", name: " ", image: "hut.png" })
  assert.equal(calls[0].path, `/api/v1/projects/${UUID}/assets/hut`)
})

test("putAsset 接受 201 新建与 200 更新并返回 asset 与 library", async () => {
  for (const status of [201, 200]) {
    const asset = { id: "hut", kind: "building", name: "小屋", image: "hut.png" }
    mockFetch(() => jsonResponse(status, { asset, library: { assets: [asset] } }))
    const result = await putAsset(UUID, "hut", asset)
    assert.equal(result.asset.id, "hut")
    assert.equal(result.library.assets.length, 1)
  }
})

test("uploadAssetBlob 发送图片 MIME 与校验和头并解包 format", async () => {
  const calls = mockFetch(() => jsonResponse(200, { asset: { id: "hut", sha256: "a".repeat(64) }, format: "png" }))
  const bytes = new ArrayBuffer(4)
  const result = await uploadAssetBlob(UUID, "hut", bytes, { contentType: "image/png", sha256: "a".repeat(64) })
  assert.equal(calls[0].path, `/api/v1/projects/${UUID}/assets/hut/blob`)
  assert.equal(calls[0].init.method, "POST")
  assert.equal(calls[0].init.headers["Content-Type"], "image/png")
  assert.equal(calls[0].init.headers["X-Asset-SHA256"], "a".repeat(64))
  assert.equal(calls[0].init.body, bytes)
  assert.equal(result.format, "png")
})

test("uploadAssetBlob 无 sha256 时不发送校验和头", async () => {
  const calls = mockFetch(() => jsonResponse(200, { asset: { id: "hut" }, format: "gif" }))
  await uploadAssetBlob(UUID, "hut", new ArrayBuffer(2), { contentType: "image/gif" })
  assert.equal("X-Asset-SHA256" in calls[0].init.headers, false)
})

test("uploadAssetBlob 映射服务端 415/422 错误（类型不符 / 帧格不整除）", async () => {
  mockFetch(() => jsonResponse(415, { error: "Content-Type 必须是 image/png / image/jpeg / image/webp / image/gif", path: "header[Content-Type]" }))
  await assertApiError(
    uploadAssetBlob(UUID, "hut", new ArrayBuffer(2), { contentType: "text/plain" }),
    415,
    "Content-Type",
    "header[Content-Type]",
  )
  mockFetch(() => jsonResponse(422, { error: "animation.frame_width=48 必须整除图片宽度 100", path: "animation.frame_width" }))
  await assertApiError(
    uploadAssetBlob(UUID, "hero", new ArrayBuffer(2), { contentType: "image/png" }),
    422,
    "整除图片宽度",
    "animation.frame_width",
  )
})

test("assetBlobUrl 按字节哈希前缀失效缓存", () => {
  assert.equal(assetBlobUrl(UUID, "hut"), `/api/v1/projects/${UUID}/assets/hut/blob`)
  assert.equal(assetBlobUrl(UUID, "hut", "abcdef123400" + "0".repeat(50)), `/api/v1/projects/${UUID}/assets/hut/blob?v=abcdef123400`)
})

test("uploadProfileBlob 按槽位路由头像 / 表情 / 语音并携带校验和头", async () => {
  const calls = mockFetch(() => jsonResponse(200, { asset: { id: "hero" }, format: "wav", thumbnail: "skipped" }))
  const bytes = new ArrayBuffer(8)
  const options = { contentType: "audio/wav", sha256: "b".repeat(64) }
  const result = await uploadProfileBlob(UUID, "hero", "voice/hello", bytes, options)
  assert.equal(calls[0].path, `/api/v1/projects/${UUID}/assets/hero/profile/voices/hello/blob`)
  assert.equal(calls[0].init.method, "POST")
  assert.equal(calls[0].init.headers["Content-Type"], "audio/wav")
  assert.equal(calls[0].init.headers["X-Asset-SHA256"], "b".repeat(64))
  assert.equal(calls[0].init.body, bytes)
  assert.equal(result.format, "wav")

  await uploadProfileBlob(UUID, "hero", "avatar", bytes, { contentType: "image/png" })
  assert.equal(calls[1].path, `/api/v1/projects/${UUID}/assets/hero/profile/avatar/blob`)
  await uploadProfileBlob(UUID, "hero", "expression/smile", bytes, { contentType: "image/png" })
  assert.equal(calls[2].path, `/api/v1/projects/${UUID}/assets/hero/profile/expressions/smile/blob`)
})

test("uploadProfileBlob 拒绝非法槽位（本地抛错，不发请求）", async () => {
  const calls = mockFetch(() => jsonResponse(200, { asset: {} }))
  await assertApiError(uploadProfileBlob(UUID, "hero", "expressions/smile", new ArrayBuffer(2), { contentType: "image/png" }), 0, "非法档案槽位", "slot")
  assert.equal(calls.length, 0)
})

test("profileBlobUrl 按槽位生成下载地址并按哈希前缀失效缓存", () => {
  assert.equal(profileBlobUrl(UUID, "hero", "avatar"), `/api/v1/projects/${UUID}/assets/hero/profile/avatar/blob`)
  assert.equal(
    profileBlobUrl(UUID, "hero", "expression/smile", "abcdef123400" + "0".repeat(50)),
    `/api/v1/projects/${UUID}/assets/hero/profile/expressions/smile/blob?v=abcdef123400`,
  )
  assert.equal(
    profileBlobUrl(UUID, "hero", "voice/hello"),
    `/api/v1/projects/${UUID}/assets/hero/profile/voices/hello/blob`,
  )
})

test("assetThumbnailUrl 指向缩略图端点并按字节哈希前缀失效缓存", () => {
  assert.equal(assetThumbnailUrl(UUID, "hut"), `/api/v1/projects/${UUID}/assets/hut/thumbnail`)
  assert.equal(
    assetThumbnailUrl(UUID, "hut", "abcdef123400" + "0".repeat(50)),
    `/api/v1/projects/${UUID}/assets/hut/thumbnail?v=abcdef123400`,
  )
})

test("validateReferences 提交文档并透传校验结果", async () => {
  const calls = mockFetch(() =>
    jsonResponse(200, {
      ok: false,
      errors: [{ path: "buildings[0].asset_id", message: '素材库中不存在 asset_id "hut"' }],
      checked: 3,
    }),
  )
  const result = await validateReferences(UUID, { buildings: [{ asset_id: "hut" }] })
  assert.equal(calls[0].path, `/api/v1/projects/${UUID}/assets/validate-references`)
  assert.equal(calls[0].init.method, "POST")
  assert.deepEqual(JSON.parse(calls[0].init.body), { document: { buildings: [{ asset_id: "hut" }] } })
  assert.equal(result.ok, false)
  assert.equal(result.errors[0].path, "buildings[0].asset_id")
  assert.equal(result.checked, 3)
})

test("validateReferences 400 时透传 document 定位", async () => {
  mockFetch(() => jsonResponse(400, { error: "body.document 必须是对象。", path: "document" }))
  await assertApiError(validateReferences(UUID, { document: [] }), 400, "document", "document")
})

test("网络失败归一为 status 0 的 AssetApiError", async () => {
  globalThis.fetch = async () => {
    throw new TypeError("fetch failed")
  }
  await assertApiError(listAssets(UUID), 0, "网络请求失败", undefined)
})

test("非 JSON 成功响应与服务端 HTML 错误页都可读", async () => {
  mockFetch(() => ({ ok: true, status: 200, text: async () => "<html>oops</html>" }))
  await assertApiError(listAssets(UUID), 200, "无法解析的内容", undefined)

  mockFetch(() => ({ ok: false, status: 502, text: async () => "<html>Bad Gateway</html>" }))
  await assertApiError(listAssets(UUID), 502, "请求失败（HTTP 502）", undefined)
})

test("空响应体按 null 处理（GET blob 等字节端点）", async () => {
  mockFetch(() => jsonResponse(200))
  const result = await putAsset(UUID, "hut", { id: "hut", kind: "plant", name: "x", image: "x.png" })
  assert.equal(result, null)
})

test("listAssetsPage 默认 limit=60、offset=0 并解析服务端分页字段", async () => {
  const calls = mockFetch(() =>
    jsonResponse(200, {
      library: { version: 1, assets: [{ id: "oak.tree", kind: "plant" }] },
      total: 61,
      offset: 0,
      limit: 60,
      hasMore: true,
    }),
  )
  const result = await listAssetsPage(UUID, { kind: "building" })
  assert.equal(calls[0].path, `/api/v1/projects/${UUID}/assets?kind=building&limit=60&offset=0`)
  assert.deepEqual(result.assets, [{ id: "oak.tree", kind: "plant" }])
  assert.equal(result.total, 61)
  assert.equal(result.offset, 0)
  assert.equal(result.limit, 60)
  assert.equal(result.hasMore, true)
})

test("listAssetsPage 自定义 limit/offset 并解析分页字段", async () => {
  const calls = mockFetch(() =>
    jsonResponse(200, {
      library: { version: 1, assets: [{ id: "oak.tree", kind: "plant" }] },
      total: 61,
      offset: 60,
      limit: 60,
      hasMore: true,
    }),
  )
  const result = await listAssetsPage(UUID, { kind: "plant", limit: 60, offset: 60 })
  assert.equal(calls[0].path, `/api/v1/projects/${UUID}/assets?kind=plant&limit=60&offset=60`)
  assert.equal(calls[0].init, undefined)
  assert.deepEqual(result.assets, [{ id: "oak.tree", kind: "plant" }])
  assert.equal(result.total, 61)
  assert.equal(result.offset, 60)
  assert.equal(result.limit, 60)
  assert.equal(result.hasMore, true)
})

test("listAssetsPage 不传 kind 时仅带分页参数", async () => {
  const calls = mockFetch(() =>
    jsonResponse(200, { library: { version: 1, assets: [] }, total: 0, offset: 0, limit: 60, hasMore: false }),
  )
  const result = await listAssetsPage(UUID)
  assert.equal(calls[0].path, `/api/v1/projects/${UUID}/assets?limit=60&offset=0`)
  assert.deepEqual(result.assets, [])
  assert.equal(result.total, 0)
  assert.equal(result.hasMore, false)
})

test("listAssetsPage 旧形状响应（无分页字段）回退：total=条数、hasMore=false、limit=null（全量）", async () => {
  mockFetch(() => jsonResponse(200, { library: { version: 1, assets: [{ id: "a" }, { id: "b" }] } }))
  const result = await listAssetsPage(UUID)
  assert.equal(result.total, 2)
  assert.equal(result.offset, 0)
  assert.equal(result.limit, null)
  assert.equal(result.hasMore, false)
  assert.deepEqual(result.assets, [{ id: "a" }, { id: "b" }])
})

// —— previewEffectInGodot：POST {document} 当前描述符快照 → 204；错误码透传 {error} ——

const EFFECT_DOCUMENT = {
  id: "fx_flame",
  kind: "effect",
  name: "火焰柱",
  effect: {
    version: 1,
    frameWidth: 64,
    frameHeight: 64,
    frameCount: 12,
    columns: 8,
    fps: 12,
    pivotX: 32,
    pivotY: 32,
    pngBase64: "iVBORw0KGgo=",
    source: "flame/pillar",
  },
}

test("previewEffectInGodot POST 当前描述符快照到 godot-preview，204 无响应体即成功", async () => {
  const calls = mockFetch(() => jsonResponse(204))
  await previewEffectInGodot(UUID, "fx_flame", EFFECT_DOCUMENT)
  assert.equal(calls[0].path, `/api/v1/projects/${UUID}/assets/fx_flame/godot-preview`)
  assert.equal(calls[0].init.method, "POST")
  assert.equal(calls[0].init.headers["Content-Type"], "application/json")
  const body = JSON.parse(calls[0].init.body)
  assert.deepEqual(Object.keys(body).sort(), ["document"])
  assert.deepEqual(body.document, EFFECT_DOCUMENT)
})

test("previewEffectInGodot 透传 503 启动失败错误", async () => {
  mockFetch(() => jsonResponse(503, { error: "Godot 启动失败：未找到可执行文件。" }))
  await assertApiError(
    previewEffectInGodot(UUID, "fx_flame", EFFECT_DOCUMENT),
    503,
    "Godot 启动失败",
    undefined,
  )
})

test("previewEffectInGodot 透传 400 描述符校验错误", async () => {
  mockFetch(() => jsonResponse(400, { error: "document.kind 必须是 effect", path: "kind" }))
  await assertApiError(previewEffectInGodot(UUID, "fx_flame", { ...EFFECT_DOCUMENT, kind: "skill" }), 400, "effect", "kind")
})

test("previewEffectInGodot 透传 404 素材不存在", async () => {
  mockFetch(() => jsonResponse(404, { error: "找不到素材。" }))
  await assertApiError(previewEffectInGodot(UUID, "missing", EFFECT_DOCUMENT), 404, "找不到素材", undefined)
})

test("previewEffectInGodot 透传 415 Content-Type 拒绝", async () => {
  mockFetch(() => jsonResponse(415, { error: "Content-Type 必须为 application/json" }))
  await assertApiError(previewEffectInGodot(UUID, "fx_flame", EFFECT_DOCUMENT), 415, "Content-Type", undefined)
})

test("previewEffectInGodot 网络失败映射为 status 0 的连接错误", async () => {
  mockFetch(() => {
    throw new Error("boom")
  })
  await assertApiError(previewEffectInGodot(UUID, "fx_flame", EFFECT_DOCUMENT), 0, "网络请求失败", undefined)
})

// 测试结束后清理全局 fetch 打桩，避免影响同进程其他测试文件。
test("清理 mock fetch", () => {
  delete globalThis.fetch
})
