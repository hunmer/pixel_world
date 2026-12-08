// mediaApi.test.mjs — 内置媒体 API 客户端 URL 纯函数与波形拉取测试（node 直跑，不依赖 server）。
import test from "node:test"
import assert from "node:assert/strict"
import { AssetApiError } from "./api.mjs"
import {
  builtinMediaFileUrl,
  builtinMediaThumbnailUrl,
  fetchAudioWaveform,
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
