// pixel_effect.mjs — 特效帧动画载荷校验，server 与 web 共享（浏览器安全：零 Node API）。
// 载荷合同（沉浸舞台 fx 演出素材，字节内嵌、无独立 blob）：
//   effect: {
//     version: 1,            // 合同版本，当前固定 1
//     frameWidth, frameHeight, // 帧边 1..512（整数，像素）
//     columns,               // atlas 列数 1..frameCount（整数）
//     frameCount,            // 帧数 1..240（整数）
//     fps,                   // 播放帧率 1..60（有限数值，允许小数）
//     pivotX, pivotY,        // 帧内像素整数锚点，允许边界（0..frameWidth / 0..frameHeight）
//     pngBase64,             // 无前缀透明 PNG atlas（载荷存在时必填），横向优先：
//                            //   宽 = columns × frameWidth，高 = ceil(frameCount/columns) × frameHeight
//     gifBase64?,            // 无前缀动图缩略图（预览用）
//     source?,               // pixelfx 相对 id（出处标注）
//   }
// 约束：atlas 单边 ≤ 4096 且像素面积 ≤ 8388608；pngBase64 + gifBase64 + audio.base64 总字符 ≤ 480KiB
//（描述符 JSON 需压进 server 端 512kb 请求体上限）。effect 整体可省略 = 草稿；
// 载荷一旦存在则 pngBase64 必填（草稿中途回退请整体删除 effect 字段）。
// validatePixelEffect 返回 null（合法）或中文错误字符串；只读载荷本体，
// 技能 effectId → 特效素材的跨条目存在性校验在 server/assets.mjs 路由层做。

export const PIXEL_EFFECT_VERSION = 1
export const MAX_FRAME_SIDE = 512
export const MAX_FRAME_COUNT = 240
export const MAX_FPS = 60
export const MAX_ATLAS_SIDE = 4096
export const MAX_ATLAS_AREA = 8388608
// 内嵌 base64 总预算：描述符需压到 480KiB 内（server 描述符端点体上限 512kb）。
export const MAX_EMBEDDED_BASE64_CHARS = 480 * 1024

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isInteger(value) {
  return typeof value === "number" && Number.isInteger(value)
}

// 解码严格 base64（无前缀、无空白）→ 字节。Node ≥16 与浏览器均有全局 atob。
function decodeEmbeddedBase64(value, label) {
  if (typeof value !== "string" || value === "") {
    return { error: `${label} 必须是无前缀 base64 字符串（未嵌入时请省略该字段）` }
  }
  if (value.length % 4 !== 0 || !BASE64_PATTERN.test(value)) {
    return { error: `${label} 不是合法的 base64（不允许 data: 前缀或空白字符）` }
  }
  try {
    const binary = atob(value)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return { bytes }
  } catch {
    return { error: `${label} 不是合法的 base64` }
  }
}

// PNG 头探测：签名 + IHDR 宽高（只读头部，不解码像素）。
function probePngSize(bytes) {
  if (bytes.length < 24) return { error: "字节太少，缺少 PNG IHDR 头" }
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index]) return { error: "不是 PNG 字节（签名不匹配）" }
  }
  if (String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== "IHDR") {
    return { error: "PNG 缺少 IHDR 头" }
  }
  const width = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0
  const height = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0
  return { width, height }
}

// GIF 头探测：签名 GIF87a/GIF89a + 逻辑屏幕宽高（小端 16 位）。
function probeGifSize(bytes) {
  if (bytes.length < 10) return { error: "字节太少，缺少 GIF 逻辑屏幕描述块" }
  const signature = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5])
  if (signature !== "GIF87a" && signature !== "GIF89a") return { error: "不是 GIF 字节（签名不匹配）" }
  return { width: bytes[6] | (bytes[7] << 8), height: bytes[8] | (bytes[9] << 8) }
}

export function validatePixelEffect(effect) {
  if (effect === undefined || effect === null) return null // 载荷未填 = 草稿。
  if (!isPlainObject(effect)) return "effect 必须是对象（帧动画参数）"
  if (effect.version !== PIXEL_EFFECT_VERSION) {
    return `effect.version 必须是 ${PIXEL_EFFECT_VERSION}`
  }

  for (const [key, max] of [
    ["frameWidth", MAX_FRAME_SIDE],
    ["frameHeight", MAX_FRAME_SIDE],
    ["frameCount", MAX_FRAME_COUNT],
  ]) {
    if (!isInteger(effect[key]) || effect[key] < 1 || effect[key] > max) {
      return `effect.${key} 必须是 1 到 ${max} 的整数`
    }
  }
  if (!isInteger(effect.columns) || effect.columns < 1 || effect.columns > effect.frameCount) {
    return `effect.columns 必须是 1 到 ${effect.frameCount} 的整数（不得超过帧数）`
  }
  if (typeof effect.fps !== "number" || !Number.isFinite(effect.fps) || effect.fps < 1 || effect.fps > MAX_FPS) {
    return `effect.fps 必须是 1 到 ${MAX_FPS} 的数值`
  }
  if (!isInteger(effect.pivotX) || effect.pivotX < 0 || effect.pivotX > effect.frameWidth) {
    return `effect.pivotX 必须是 0 到 ${effect.frameWidth} 的整数（帧内像素坐标，允许边界）`
  }
  if (!isInteger(effect.pivotY) || effect.pivotY < 0 || effect.pivotY > effect.frameHeight) {
    return `effect.pivotY 必须是 0 到 ${effect.frameHeight} 的整数（帧内像素坐标，允许边界）`
  }

  // atlas 结构上限（横向优先布局）。
  const atlasWidth = effect.columns * effect.frameWidth
  const atlasHeight = Math.ceil(effect.frameCount / effect.columns) * effect.frameHeight
  if (atlasWidth > MAX_ATLAS_SIDE || atlasHeight > MAX_ATLAS_SIDE) {
    return `atlas 边长超限（${atlasWidth} × ${atlasHeight}，单边不得超过 ${MAX_ATLAS_SIDE}）`
  }
  if (atlasWidth * atlasHeight > MAX_ATLAS_AREA) {
    return `atlas 像素面积超限（${atlasWidth} × ${atlasHeight} = ${atlasWidth * atlasHeight}，不得超过 ${MAX_ATLAS_AREA}）`
  }

  if (effect.source !== undefined && effect.source !== null) {
    if (typeof effect.source !== "string" || effect.source.length === 0 || effect.source.length > 256) {
      return "effect.source 必须是 1 到 256 个字符的字符串（pixelfx 相对 id）"
    }
  }

  // 内嵌字节：严格 base64 + 魔数/尺寸 + 总预算（防资源超限）。
  // pngBase64 必填：只有“未填 effect 整体”才是草稿；有载荷就必须带图集，
  // 否则技能可能绑定到空动画（无图可放）。
  if (typeof effect.pngBase64 !== "string" || effect.pngBase64 === "") {
    return "effect.pngBase64 必须是无前缀 base64 PNG 图集（载荷存在时必填；保存草稿请省略整个 effect 字段）"
  }
  const pngDecoded = decodeEmbeddedBase64(effect.pngBase64, "effect.pngBase64")
  if (pngDecoded.error) return pngDecoded.error
  const pngProbed = probePngSize(pngDecoded.bytes)
  if (pngProbed.error) return `effect.pngBase64 ${pngProbed.error}`
  if (pngProbed.width !== atlasWidth || pngProbed.height !== atlasHeight) {
    return (
      `effect.pngBase64 的 PNG 实际尺寸 ${pngProbed.width} × ${pngProbed.height} ` +
      `与 atlas 布局 ${atlasWidth} × ${atlasHeight} 不一致`
    )
  }
  if (effect.gifBase64 !== undefined && effect.gifBase64 !== null) {
    const decoded = decodeEmbeddedBase64(effect.gifBase64, "effect.gifBase64")
    if (decoded.error) return decoded.error
    const probed = probeGifSize(decoded.bytes)
    if (probed.error) return `effect.gifBase64 ${probed.error}`
    if (probed.width < 1 || probed.height < 1) {
      return "effect.gifBase64 的 GIF 尺寸不能为 0"
    }
    if (probed.width > MAX_ATLAS_SIDE || probed.height > MAX_ATLAS_SIDE) {
      return `effect.gifBase64 的 GIF 尺寸 ${probed.width} × ${probed.height} 超出 ${MAX_ATLAS_SIDE} 上限`
    }
  }
  const validFrame = frame => isInteger(frame) && frame >= 0 && frame < effect.frameCount
  if (effect.events !== undefined) {
    if (!Array.isArray(effect.events) || effect.events.length > effect.frameCount * 3) return "事件列表无效"
    const seen = new Set()
    for (const event of effect.events) {
      if (!isPlainObject(event) || !["damage", "heal", "status"].includes(event.type) || !validFrame(event.frame)) {
        return "事件类型无效或触发帧越界"
      }
      const key = event.type + event.frame
      if (seen.has(key)) return "同一帧不能重复触发同类事件"
      seen.add(key)
    }
  }
  const audio = effect.audio
  if (audio !== undefined) {
    if (!isPlainObject(audio) || !validFrame(audio.frame)) return "音效起始帧越界"
    const { bytes, error } = decodeEmbeddedBase64(audio.base64, "audio.base64")
    if (error) return error
    const tag = String.fromCharCode(...bytes.slice(0, 12))
    const valid = audio.format === "wav" ? bytes.length > 44 && tag.startsWith("RIFF") && tag.endsWith("WAVE")
      : audio.format === "mp3" && bytes.length > 12 && (tag.startsWith("ID3") || (bytes[0] === 255 && (bytes[1] & 224) === 224))
    if (!valid) return "音频格式无效，请使用 WAV 或 MP3"
  }
  const embeddedChars =
    (audio?.base64.length ?? 0) +
    (typeof effect.pngBase64 === "string" ? effect.pngBase64.length : 0) +
    (typeof effect.gifBase64 === "string" ? effect.gifBase64.length : 0)
  if (embeddedChars > MAX_EMBEDDED_BASE64_CHARS) {
    return (
      `内嵌 base64 总量 ${embeddedChars} 字符超出 ${MAX_EMBEDDED_BASE64_CHARS} 上限` +
      "（单个描述符需压缩到 480KiB 内）"
    )
  }
  return null
}

export function validateEffectParams(params) {
  if (params === undefined) return null
  if (!isPlainObject(params)) return "特效参数必须是对象"
  if (params.color !== undefined && (typeof params.color !== "string" || !/^#[0-9a-f]{6}$/i.test(params.color))) return "特效颜色应为 #RRGGBB"
  const scale = params.boardScale
  if (scale !== undefined && (!Number.isFinite(scale) || scale < 0.25 || scale > 2)) return "战棋特效倍率须在 0.25 到 2 之间"
  const density = params.particleDensity
  if (density !== undefined && (!isInteger(density) || density < 0 || density > 100)) return "附加粒子数应为 0 到 100 的整数"
  return null
}
