// mediaApi.test.mjs — 内置媒体 API 客户端 URL 纯函数测试（node 直跑，不依赖 server）。
import test from "node:test"
import assert from "node:assert/strict"
import { builtinMediaFileUrl, builtinMediaThumbnailUrl } from "./mediaApi.mjs"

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
