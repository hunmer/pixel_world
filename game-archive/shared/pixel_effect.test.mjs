// pixel_effect.test.mjs — validatePixelEffect 合同测试：
// 草稿放行、数值边界、atlas 结构上限、严格 base64、PNG 实际尺寸、GIF 签名与尺寸、
// 内嵌预算（防资源超限）、未知字段宽容。
import assert from "node:assert/strict"
import { test } from "node:test"
import {
  MAX_EMBEDDED_BASE64_CHARS,
  validateEffectParams,
  validatePixelEffect,
} from "./pixel_effect.mjs"

/** 最小 PNG 头（签名 + IHDR），probe 只读头部不解码像素；padding 追加尾部字节不校验。 */
function makePngHeader(width, height, paddingBytes = 0) {
  const header = Buffer.alloc(25)
  header.write("\x89PNG\r\n\x1a\n", 0, "binary")
  header.writeUInt32BE(13, 8) // IHDR 数据长度
  header.write("IHDR", 12, "ascii")
  header.writeUInt32BE(width, 16)
  header.writeUInt32BE(height, 20)
  return paddingBytes > 0 ? Buffer.concat([header, Buffer.alloc(paddingBytes, 0x55)]) : header
}

function makeGifHeader(width, height) {
  const header = Buffer.alloc(13)
  header.write("GIF89a", 0, "ascii")
  header.writeUInt16LE(width, 6)
  header.writeUInt16LE(height, 8)
  return header
}

const base64 = (bytes) => bytes.toString("base64")

// 4 帧 64×64、2 列横向优先 atlas → 128 × 128。
const validPayload = {
  version: 1,
  frameWidth: 64,
  frameHeight: 64,
  columns: 2,
  frameCount: 4,
  fps: 12,
  pivotX: 32,
  pivotY: 64,
  pngBase64: base64(makePngHeader(128, 128)),
  gifBase64: base64(makeGifHeader(96, 96)),
  source: "pixelfx/sword_slash",
}

test("完整载荷与草稿放行", () => {
  assert.equal(validatePixelEffect(validPayload), null)
  // 边界值全占满：fps=60、pivot 贴边、帧边 512、面积正好 8388608。
  assert.equal(
    validatePixelEffect({
      ...validPayload,
      frameWidth: 512,
      frameHeight: 512,
      columns: 8,
      frameCount: 32, // 4 行 × 8 列 → 4096 × 2048 = 8388608
      fps: 60,
      pivotX: 512,
      pivotY: 512,
      pngBase64: base64(makePngHeader(4096, 2048)),
    }),
    null,
  )
  assert.equal(validatePixelEffect(undefined), null)
  assert.equal(validatePixelEffect(null), null)
  // 未知字段宽容（载荷向前兼容）。
  assert.equal(validatePixelEffect({ ...validPayload, extra: "whatever" }), null)
  // 小数 fps 合法。
  assert.equal(validatePixelEffect({ ...validPayload, fps: 12.5 }), null)
})

test("载荷形态与版本", () => {
  assert.match(validatePixelEffect("nope"), /effect 必须是对象/)
  assert.match(validatePixelEffect([]), /effect 必须是对象/)
  assert.match(validatePixelEffect({ ...validPayload, version: 2 }), /effect.version 必须是 1/)
  assert.match(validatePixelEffect({ ...validPayload, version: "1" }), /effect.version 必须是 1/)
})

test("数值边界拒绝", () => {
  const cases = [
    [{ ...validPayload, frameWidth: 0 }, /frameWidth 必须是 1 到 512/],
    [{ ...validPayload, frameWidth: 513 }, /frameWidth 必须是 1 到 512/],
    [{ ...validPayload, frameHeight: 64.5 }, /frameHeight 必须是 1 到 512/],
    [{ ...validPayload, frameCount: 241 }, /frameCount 必须是 1 到 240/],
    [{ ...validPayload, columns: 0 }, /columns/],
    [{ ...validPayload, columns: 5 }, /columns/, "列数超过帧数"],
    [{ ...validPayload, fps: 0 }, /fps 必须是 1 到 60/],
    [{ ...validPayload, fps: 60.5 }, /fps 必须是 1 到 60/],
    [{ ...validPayload, fps: Number.NaN }, /fps 必须是 1 到 60/],
    [{ ...validPayload, fps: "12" }, /fps 必须是 1 到 60/],
    [{ ...validPayload, pivotX: 65 }, /pivotX/, "锚点越过帧边界"],
    [{ ...validPayload, pivotX: -1 }, /pivotX/],
    [{ ...validPayload, pivotY: 63.5 }, /pivotY/],
  ]
  for (const [payload, pattern] of cases) {
    assert.match(validatePixelEffect(payload), pattern)
  }
})

test("atlas 结构上限", () => {
  // 宽 4608 > 4096（512 × 9 列）。
  assert.match(
    validatePixelEffect({
      ...validPayload,
      frameWidth: 512,
      frameHeight: 8,
      columns: 9,
      frameCount: 9,
      pivotX: 512,
      pivotY: 8,
      pngBase64: undefined,
    }),
    /atlas 边长超限/,
  )
  // 面积 10485760 > 8388608（4096 × 2560）。
  assert.match(
    validatePixelEffect({
      ...validPayload,
      frameWidth: 512,
      frameHeight: 512,
      columns: 8,
      frameCount: 40, // 5 行 → 4096 × 2560
      pngBase64: undefined,
    }),
    /atlas 像素面积超限/,
  )
})

test("内嵌 base64：前缀、编码、PNG 实际尺寸、GIF 签名与尺寸", () => {
  assert.match(
    validatePixelEffect({ ...validPayload, pngBase64: `data:image/png;base64,${validPayload.pngBase64}` }),
    /base64/,
  )
  assert.match(validatePixelEffect({ ...validPayload, pngBase64: "A B C=" }), /base64/)
  assert.match(validatePixelEffect({ ...validPayload, pngBase64: "" }), /必须是无前缀 base64/)
  // 合法 base64 但不是 PNG（GIF 头字节 < 24 触发 PNG 头缺失，同样拒绝）。
  assert.match(validatePixelEffect({ ...validPayload, pngBase64: base64(makeGifHeader(128, 128)) }), /PNG/)
  // PNG 实际尺寸与 atlas 布局不一致。
  assert.match(
    validatePixelEffect({ ...validPayload, pngBase64: base64(makePngHeader(64, 128)) }),
    /实际尺寸 64 × 128 与 atlas 布局 128 × 128 不一致/,
  )
  assert.match(
    validatePixelEffect({ ...validPayload, pngBase64: base64(makePngHeader(128, 64)) }),
    /实际尺寸 128 × 64 与 atlas 布局 128 × 128 不一致/,
  )
  // GIF 签名错误。
  assert.match(validatePixelEffect({ ...validPayload, gifBase64: base64(makePngHeader(96, 96)) }), /不是 GIF/)
  // GIF 尺寸为 0。
  assert.match(validatePixelEffect({ ...validPayload, gifBase64: base64(makeGifHeader(0, 96)) }), /尺寸不能为 0/)
  // GIF 尺寸超上限。
  assert.match(
    validatePixelEffect({ ...validPayload, gifBase64: base64(makeGifHeader(4097, 96)) }),
    /超出 4096 上限/,
  )
})

test("内嵌预算：合法 PNG 但字节总量超 480KiB 被拒", () => {
  // 头部合法 + 大量尾随字节：结构合法（probe 只读头），但 base64 总量超预算。
  const oversized = base64(makePngHeader(128, 128, Math.ceil(((MAX_EMBEDDED_BASE64_CHARS + 4) * 3) / 4)))
  assert.ok(oversized.length > MAX_EMBEDDED_BASE64_CHARS)
  assert.match(validatePixelEffect({ ...validPayload, pngBase64: oversized }), /超出 491520 上限/)
  // png + gif 合计超预算同样被拒。
  const halfBudget = Math.ceil((MAX_EMBEDDED_BASE64_CHARS / 2 + 8) / 4) * 4
  const fatPng = base64(makePngHeader(128, 128, Math.ceil((halfBudget * 3) / 4)))
  const fatGif = base64(Buffer.concat([makeGifHeader(96, 96), Buffer.alloc(Math.ceil((halfBudget * 3) / 4), 1)]))
  assert.match(validatePixelEffect({ ...validPayload, pngBase64: fatPng, gifBase64: fatGif }), /超出 491520 上限/)
})

test("source 出处标注", () => {
  assert.equal(validatePixelEffect({ ...validPayload, source: undefined }), null)
  assert.equal(validatePixelEffect({ ...validPayload, source: null }), null)
  assert.match(validatePixelEffect({ ...validPayload, source: "" }), /effect.source/)
  assert.match(validatePixelEffect({ ...validPayload, source: "x".repeat(257) }), /effect.source/)
})

test("载荷存在即必填 pngBase64（空草稿只能整体省略 effect 字段）", () => {
  const { pngBase64, ...withoutPng } = validPayload
  assert.match(validatePixelEffect(withoutPng), /pngBase64 必须/)
  assert.match(validatePixelEffect({ ...validPayload, pngBase64: undefined }), /pngBase64 必须/)
  assert.match(validatePixelEffect({ ...validPayload, pngBase64: null }), /pngBase64 必须/)
  assert.match(validatePixelEffect({ ...validPayload, pngBase64: "" }), /pngBase64 必须/)
  // gifBase64 仍是可选预览字段。
  const { gifBase64, ...withoutGif } = validPayload
  assert.equal(validatePixelEffect(withoutGif), null)
})

test("音效与事件允许同帧，拒绝重复事件、越界帧与伪造音频", async () => {
  const { pixelCues } = await import("../tools/pixelfx-cues.mjs")
  const { audio, events } = pixelCues("sword_slash", 12, 4)
  const payload = { ...validPayload, audio, events }
  assert.equal(validatePixelEffect(payload), null)
  assert.ok(validatePixelEffect({ ...payload, events: [...events, ...events] }))
  assert.ok(validatePixelEffect({ ...payload, events: [{ type: "heal", frame: 4 }] }))
  assert.ok(validatePixelEffect({ ...payload, audio: { ...audio, frame: -1 } }))
  assert.ok(validatePixelEffect({ ...payload, audio: { ...audio, base64: payload.pngBase64 } }))
})

test("战棋地图倍率可省略，接受 25% 至 200% 的有限数值", () => {
  for (const boardScale of [undefined, 0.25, 0.55, 1, 2]) assert.equal(validateEffectParams({ boardScale }), null)
  for (const boardScale of [0, 0.24, 2.1, NaN, "1", null]) assert.ok(validateEffectParams({ boardScale }))
})
