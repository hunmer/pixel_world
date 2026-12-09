// mediaApi.test.mjs — 内置媒体 API 客户端 URL 纯函数与波形拉取测试（node 直跑，不依赖 server）。
import test from "node:test"
import assert from "node:assert/strict"
import { AssetApiError } from "./api.mjs"
import {
  builtinMediaFileUrl,
  builtinMediaThumbnailUrl,
  fetchAudioWaveform,
  listBuiltinMedia,
} from "./mediaApi.mjs"

const UUID = "00000000-0000-4000-8000-000000000001"

test("builtinMediaFileUrl 指向字节端点并按哈希前缀失效缓存", () => {
  assert.equal(
    builtinMediaFileUrl(UUID, "tiles/grass.png"),
    `/api/v1/projects/${UUID}/media/file/tiles%2Fgrass.png`,
  )
  assert.equal(
    builtinMediaFileUrl(UUID, "tiles/grass.png", "abcdef123400" + "0".repeat(50)),
    `/api/v1/projects/${UUID}/media/file/tiles%2Fgrass.png?v=abcdef123400`,
  )
})

test("builtinMediaThumbnailUrl 指向缩略图端点并按哈希前缀失效缓存", () => {
  assert.equal(
    builtinMediaThumbnailUrl(UUID, "tiles/grass.png"),
    `/api/v1/projects/${UUID}/media/thumbnail/tiles%2Fgrass.png`,
  )
  assert.equal(
    builtinMediaThumbnailUrl(UUID, "tiles/grass.png", "abcdef123400" + "0".repeat(50)),
    `/api/v1/projects/${UUID}/media/thumbnail/tiles%2Fgrass.png?v=abcdef123400`,
  )
})

test("fetchAudioWaveform 请求波形端点并校验数据结构；无效结构/404 抛 AssetApiError", async (t) => {
  const valid = { version: 1, peaks: [0, 0.25, 0.5, 0.75, 1], durationMs: 1000 }
  const fetchMock = t.mock.method(globalThis, "fetch", async () =>
    new Response(JSON.stringify(valid), { status: 200, headers: { "content-type": "application/json" } }),
  )
  try {
    const waveform = await fetchAudioWaveform(UUID, "audio/bgm/theme.mp3", "abcdef123400" + "0".repeat(50))
    assert.deepEqual(waveform, valid)
    assert.equal(fetchMock.mock.calls[0].arguments[0], `/api/v1/projects/${UUID}/media/waveform/audio%2Fbgm%2Ftheme.mp3?v=abcdef123400`)
  } finally {
    fetchMock.mock.restore()
  }

  const emptyPeaks = t.mock.method(globalThis, "fetch", async () =>
    new Response(JSON.stringify({ version: 1, peaks: [], durationMs: 1000 }), { status: 200 }),
  )
  try {
    await assert.rejects(
      () => fetchAudioWaveform(UUID, "audio/bgm/theme.mp3"),
      (error) => error instanceof AssetApiError,
    )
  } finally {
    emptyPeaks.mock.restore()
  }

  const missing = t.mock.method(globalThis, "fetch", async () =>
    new Response(JSON.stringify({ error: "音频波形数据不可用（需要 ffmpeg）。" }), { status: 404 }),
  )
  try {
    await assert.rejects(
      () => fetchAudioWaveform(UUID, "audio/bgm/theme.mp3"),
      (error) => error instanceof AssetApiError,
    )
  } finally {
    missing.mock.restore()
  }
})

const MEDIA_DIRECTORY = {
  version: 1,
  categories: {},
  files: [],
  total: 0,
  offset: 0,
  limit: null,
  hasMore: false,
  kindCounts: { all: 0, image: 0, audio: 0, video: 0 },
  categoryCounts: [],
}

test("listBuiltinMedia 无参数时全量目录（不带查询串）；只透传出现的选项", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () =>
    new Response(JSON.stringify(MEDIA_DIRECTORY), { status: 200 }),
  )
  try {
    await listBuiltinMedia(UUID)
    assert.equal(fetchMock.mock.calls[0].arguments[0], `/api/v1/projects/${UUID}/media`)

    await listBuiltinMedia(UUID, { kind: "image", category: "ui", q: "icon", limit: 48, offset: 48 })
    assert.equal(
      fetchMock.mock.calls[1].arguments[0],
      `/api/v1/projects/${UUID}/media?kind=image&category=ui&q=icon&limit=48&offset=48`,
    )

    await listBuiltinMedia(UUID, { limit: 12 })
    assert.equal(fetchMock.mock.calls[2].arguments[0], `/api/v1/projects/${UUID}/media?limit=12`)

    // 空字符串可选过滤不出现在查询串里；显式 offset=0 是合法值照常透传。
    await listBuiltinMedia(UUID, { kind: "", category: "", q: "", offset: 0 })
    assert.equal(fetchMock.mock.calls[3].arguments[0], `/api/v1/projects/${UUID}/media?offset=0`)
  } finally {
    fetchMock.mock.restore()
  }
})

test("listBuiltinMedia 解析分页字段；响应缺 files 数组抛 AssetApiError", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () =>
    new Response(
      JSON.stringify({ ...MEDIA_DIRECTORY, files: [{ path: "a.png" }], total: 5, offset: 4, limit: 48, hasMore: false }),
      { status: 200 },
    ),
  )
  try {
    const directory = await listBuiltinMedia(UUID, { limit: 48, offset: 4 })
    assert.equal(directory.total, 5)
    assert.equal(directory.hasMore, false)
    assert.deepEqual(directory.files.map((file) => file.path), ["a.png"])
  } finally {
    fetchMock.mock.restore()
  }

  const broken = t.mock.method(globalThis, "fetch", async () =>
    new Response(JSON.stringify({ version: 1 }), { status: 200 }),
  )
  try {
    await assert.rejects(
      () => listBuiltinMedia(UUID),
      (error) => error instanceof AssetApiError && error.message.includes("内置媒体目录"),
    )
  } finally {
    broken.mock.restore()
  }
})
