// descriptor.mjs — 素材描述符纯函数：客户端即时校验、默认值、预览几何、上传合并。
// 校验规则镜像 game-archive/server/assets.mjs 的 validateAssetDescriptor，
// 契约源头是 scripts/assets/user_asset_catalog.gd（描述符合同）与
// docs/building_assets.md（四向帧序 0..3 从左到右、footprint 奇数旋转换宽高）。
// 服务端仍是权威校验，这里只做提交前拦截与 UI 反馈。

import { validateWeapon } from "../../../shared/weapon.mjs"

export const ASSET_KINDS = ["terrain", "plant", "building", "character", "weapon", "text"]

export const KIND_LABELS = {
  terrain: "地皮",
  plant: "植物",
  building: "建筑",
  character: "角色",
  weapon: "武器",
  text: "文本",
}

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"]
export const MAX_IMAGE_BYTES = 32 * 1024 * 1024
export const MAX_SIDE_PIXELS = 8192
// 文本素材：剧本 / 设定文档（镜像 server/assets.mjs）。
export const TEXT_TYPES = ["text/plain", "text/markdown"]
export const TEXT_EXTENSIONS = [".txt", ".md", ".markdown"]
export const MAX_TEXT_BYTES = 1024 * 1024
export const TEXT_CATEGORIES = ["script", "setting"]
export const TEXT_CATEGORY_LABELS = {
  script: "剧本",
  setting: "设定文档",
}

/** 由 mime 或文件名推断文本 Content-Type；非文本文件返回 null。 */
export function textContentType(file) {
  if (isPlainObject(file) && typeof file.type === "string" && TEXT_TYPES.includes(file.type)) {
    return file.type
  }
  const name = typeof file?.name === "string" ? file.name.toLowerCase() : ""
  if (name.endsWith(".md") || name.endsWith(".markdown")) return "text/markdown"
  if (name.endsWith(".txt")) return "text/plain"
  return null
}

/** 上传对话框的文本文件判定：浏览器对 .md 常报空 mime，按扩展名兜底。 */
export function isTextFile(file) {
  return textContentType(file) !== null
}
// 角色档案（profile）：音频白名单与集合上限（镜像 server/assets.mjs）。
export const AUDIO_TYPES = ["audio/mpeg", "audio/wav", "audio/x-wav", "audio/ogg"]
export const MAX_AUDIO_BYTES = 32 * 1024 * 1024
export const MAX_PROFILE_ENTRIES = 64
export const MAX_PROFILE_LABEL_CHARS = 64

const STRICT_ID_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/
const SHA256_PATTERN = /^[0-9a-f]{64}$/
const RENDER_MODES = ["full", "crop"]
const PIVOT_SPACES = ["content", "frame"]
const BUILDING_DIRECTIONS = 4

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isInteger(value) {
  return typeof value === "number" && Number.isInteger(value)
}

function fail(error, path) {
  return { error, path }
}

/** 校验素材稳定 ID；合法返回 null，否则返回错误消息。 */
export function validateAssetId(id) {
  if (typeof id !== "string" || !STRICT_ID_PATTERN.test(id)) {
    return "ID 必须以小写字母开头，仅含 a-z、0-9、_、.、-，且不超过 64 个字符。"
  }
  return null
}

// 校验顺序与字段规则对齐 server/assets.mjs；返回 {error, path} 或 null。
export function validateAssetDescriptor(descriptor) {
  if (!isPlainObject(descriptor)) return fail("描述符必须是对象", "")

  const idError = validateAssetId(descriptor.id)
  if (idError) return fail(idError, "id")

  if (!ASSET_KINDS.includes(descriptor.kind)) {
    return fail(`kind 必须是 ${ASSET_KINDS.join(" / ")}`, "kind")
  }
  if (typeof descriptor.name !== "string" || descriptor.name.trim() === "") {
    return fail("name 必须是非空字符串", "name")
  }
  if (descriptor.tags !== undefined) {
    if (!Array.isArray(descriptor.tags) || descriptor.tags.some((tag) => typeof tag !== "string")) {
      return fail("tags 必须是字符串数组", "tags")
    }
  }
  // category 仅文本素材支持：剧本 / 设定文档。
  if (descriptor.kind === "text") {
    if (!TEXT_CATEGORIES.includes(descriptor.category)) {
      return fail(`文本素材的 category 必须是 ${TEXT_CATEGORIES.join(" / ")}`, "category")
    }
  } else if (descriptor.category !== undefined) {
    return fail("只有文本素材支持 category", "category")
  }
  // image：文本素材可省略或留空（无来源图），其余 kind 必填非空。
  if (descriptor.image === undefined || descriptor.image === "") {
    if (descriptor.kind !== "text") {
      return fail("image 必须是非空字符串（来源 URL 或文件名）", "image")
    }
  } else if (typeof descriptor.image !== "string" || descriptor.image.trim() === "") {
    return fail("image 必须是非空字符串（来源 URL 或文件名）", "image")
  }
  if (descriptor.sha256 !== undefined && descriptor.sha256 !== "") {
    if (typeof descriptor.sha256 !== "string" || !SHA256_PATTERN.test(descriptor.sha256)) {
      return fail("sha256 必须是 64 位小写十六进制，或留空表示尚未上传字节", "sha256")
    }
  }
  if (descriptor.bytes !== undefined) {
    const maxBytes = descriptor.kind === "text" ? MAX_TEXT_BYTES : MAX_IMAGE_BYTES
    if (!isInteger(descriptor.bytes) || descriptor.bytes < 0 || descriptor.bytes > maxBytes) {
      return fail(`bytes 必须是 0 到 ${maxBytes} 的整数`, "bytes")
    }
  }
  const width = descriptor.width ?? 0
  const height = descriptor.height ?? 0
  for (const [key, value] of [
    ["width", width],
    ["height", height],
  ]) {
    if (!isInteger(value) || value < 0 || value > MAX_SIDE_PIXELS) {
      return fail(`${key} 必须是 0（未知）到 ${MAX_SIDE_PIXELS} 的整数`, key)
    }
  }
  if ((width > 0) !== (height > 0)) {
    return fail("width 与 height 必须同时已知或同时未知", "width")
  }
  const normalMapError = validateNormalMap(descriptor)
  if (normalMapError) return normalMapError
  if (descriptor.kind === "text" && (width > 0 || height > 0)) {
    return fail("文本素材没有图片尺寸，width / height 必须保持未知", "width")
  }

  if (descriptor.kind === "text") {
    // 文本素材是纯文档，不带渲染与演出参数。
    if (descriptor.render !== undefined && descriptor.render !== null) {
      return fail("文本素材不支持 render", "render")
    }
    if (descriptor.animation !== undefined) {
      return fail("文本素材不支持 animation", "animation")
    }
    if (descriptor.profile !== undefined) {
      return fail("文本素材不支持 profile", "profile")
    }
    return null
  }

  const renderError = validateRender(descriptor)
  if (renderError) return renderError

  if (descriptor.kind === "building") {
    if (descriptor.back_mode !== undefined || descriptor.back_asset_id !== undefined) {
      return fail("building 素材不支持 back_mode / back_asset_id", "back_mode")
    }
    if (descriptor.render?.direction_mode !== undefined && descriptor.render.direction_mode !== "four_directions") {
      return fail("building 素材的 render.direction_mode 必须是 four_directions", "render.direction_mode")
    }
    if (width > 0 && height > 0 && width !== height * BUILDING_DIRECTIONS) {
      return fail(`建筑素材必须是四方向精灵图（宽 = 高 × 4），当前 ${width} × ${height}`, "width")
    }
  }

  if (descriptor.kind === "weapon") return validateWeapon(descriptor.weapon)
  if (descriptor.kind === "character") {
    const animationError = validateAnimation(descriptor)
    if (animationError) return animationError
    const profileError = validateProfile(descriptor)
    if (profileError) return profileError
  }

  return null
}

function validateCrop(render, descriptor) {
  const crop = render.crop
  if (!isPlainObject(crop)) return fail("render.crop 必须是对象", "render.crop")
  for (const key of ["x", "y", "w", "h"]) {
    if (!isInteger(crop[key])) {
      return fail(`render.crop.${key} 必须是整数`, `render.crop.${key}`)
    }
  }
  if (crop.x < 0 || crop.y < 0) return fail("render.crop.x/y 不能为负", "render.crop")
  if (crop.w <= 0 || crop.h <= 0) return fail("render.crop.w/h 必须为正", "render.crop")
  const width = descriptor?.width ?? 0
  const height = descriptor?.height ?? 0
  if (width > 0 && height > 0) {
    if (crop.x + crop.w > width || crop.y + crop.h > height) {
      return fail("render.crop 超出图片范围", "render.crop")
    }
  }
  return null
}

function validateRender(descriptor) {
  const render = descriptor.render
  if (render === undefined || render === null) return null
  if (!isPlainObject(render)) return fail("render 必须是对象", "render")

  const mode = render.mode ?? "full"
  if (!RENDER_MODES.includes(mode)) {
    return fail(`render.mode 必须是 ${RENDER_MODES.join(" / ")}`, "render.mode")
  }
  if (mode === "full" && render.crop != null) {
    return fail("render.mode=full 时 crop 必须为空", "render.crop")
  }
  if (mode === "crop") {
    if (render.crop === undefined) return fail("render.mode=crop 时必须提供 crop", "render.crop")
    const error = validateCrop(render, descriptor)
    if (error) return error
  }

  if (render.pivot_space !== undefined && !PIVOT_SPACES.includes(render.pivot_space)) {
    return fail(`render.pivot_space 必须是 ${PIVOT_SPACES.join(" / ")}`, "render.pivot_space")
  }
  const pivot = render.pivot ?? { x: 0.5, y: 1 }
  if (!isPlainObject(pivot)) return fail("render.pivot 必须是对象", "render.pivot")
  for (const key of ["x", "y"]) {
    const value = pivot[key]
    if (typeof value !== "number" || !(value >= 0) || !(value <= 1)) {
      return fail(`render.pivot.${key} 必须是 0 到 1 之间的数值`, `render.pivot.${key}`)
    }
  }
  if (render.scale !== undefined) {
    if (typeof render.scale !== "number" || !(render.scale > 0) || render.scale > 16) {
      return fail("render.scale 必须是 (0, 16] 内的数值", "render.scale")
    }
  }
  if (render.footprint !== undefined) {
    const footprint = render.footprint
    if (!isPlainObject(footprint)) return fail("render.footprint 必须是对象", "render.footprint")
    for (const key of ["w", "h"]) {
      if (!isInteger(footprint[key]) || footprint[key] < 1 || footprint[key] > 8) {
        return fail(`render.footprint.${key} 必须是 1 到 8 的整数`, `render.footprint.${key}`)
      }
    }
  }
  if (render.ground_width_px !== undefined) {
    const groundWidth = render.ground_width_px
    if (typeof groundWidth !== "number" || !(groundWidth >= 0)) {
      return fail("render.ground_width_px 必须是不小于 0 的数值", "render.ground_width_px")
    }
  }
  if (render.interior !== undefined && !isPlainObject(render.interior)) {
    return fail("render.interior 必须是对象（室内配置细节由 Godot 加载器校验）", "render.interior")
  }
  return null
}

// 角色 animation 帧格：1..8192 整数，图片尺寸已知时必须整除（64px 语义来自 free_character_sheet）。
function validateAnimation(descriptor) {
  const animation = descriptor.animation
  if (animation === undefined || animation === null) return null
  if (!isPlainObject(animation)) return fail("animation 必须是对象", "animation")
  for (const key of ["frame_width", "frame_height"]) {
    if (!isInteger(animation[key]) || animation[key] < 1 || animation[key] > MAX_SIDE_PIXELS) {
      return fail(`animation.${key} 必须是 1 到 ${MAX_SIDE_PIXELS} 的整数`, `animation.${key}`)
    }
  }
  if (descriptor.width > 0 && descriptor.width % animation.frame_width !== 0) {
    return fail(`animation.frame_width=${animation.frame_width} 必须整除图片宽度 ${descriptor.width}`, "animation.frame_width")
  }
  if (descriptor.height > 0 && descriptor.height % animation.frame_height !== 0) {
    return fail(`animation.frame_height=${animation.frame_height} 必须整除图片高度 ${descriptor.height}`, "animation.frame_height")
  }
  return null
}

// ---- 角色档案（profile）：头像 / 表情集 / 语音集 --------------------------------
// 镜像 server/assets.mjs 的 validateProfile：sha256 空串 = 已登记待上传；
// 图片条目 width/height 同知同未知；音频条目 mime 白名单；不存时长。

function validateProfileEntryMeta(entry, basePath) {
  if (entry.label !== undefined && entry.label !== null && entry.label !== "") {
    const trimmed = entry.label.trim()
    if (typeof entry.label !== "string" || trimmed === "" || trimmed.length > MAX_PROFILE_LABEL_CHARS) {
      return fail(`${basePath}.label 必须是 1 到 ${MAX_PROFILE_LABEL_CHARS} 个字符（首尾空白不计）`, `${basePath}.label`)
    }
  }
  if (entry.image !== undefined && entry.image !== null && entry.image !== "") {
    if (typeof entry.image !== "string" || entry.image.trim() === "") {
      return fail(`${basePath}.image 必须是非空字符串（来源 URL 或文件名）`, `${basePath}.image`)
    }
  }
  return null
}

function validateProfileEntryBytes(entry, basePath, maxBytes) {
  if (entry.sha256 !== undefined && entry.sha256 !== null && entry.sha256 !== "") {
    if (typeof entry.sha256 !== "string" || !SHA256_PATTERN.test(entry.sha256)) {
      return fail(`${basePath}.sha256 必须是 64 位小写十六进制，或留空表示尚未上传字节`, `${basePath}.sha256`)
    }
  }
  if (entry.bytes !== undefined && entry.bytes !== null) {
    if (!isInteger(entry.bytes) || entry.bytes < 0 || entry.bytes > maxBytes) {
      return fail(`${basePath}.bytes 必须是 0 到 ${maxBytes} 的整数`, `${basePath}.bytes`)
    }
  }
  return null
}

function validateProfileImageEntry(entry, basePath) {
  const metaError = validateProfileEntryMeta(entry, basePath)
  if (metaError) return metaError
  if (entry.mime !== undefined && entry.mime !== null && entry.mime !== "") {
    return fail(`${basePath} 是图片条目，不能带 mime 字段（音频专用）`, `${basePath}.mime`)
  }
  const bytesError = validateProfileEntryBytes(entry, basePath, MAX_IMAGE_BYTES)
  if (bytesError) return bytesError
  const width = entry.width ?? 0
  const height = entry.height ?? 0
  for (const [key, value] of [
    ["width", width],
    ["height", height],
  ]) {
    if (!isInteger(value) || value < 0 || value > MAX_SIDE_PIXELS) {
      return fail(`${basePath}.${key} 必须是 0（未知）到 ${MAX_SIDE_PIXELS} 的整数`, `${basePath}.${key}`)
    }
  }
  if ((width > 0) !== (height > 0)) {
    return fail(`${basePath}.width 与 ${basePath}.height 必须同时已知或同时未知`, `${basePath}.width`)
  }
  return null
}

function validateProfileAudioEntry(entry, basePath) {
  const metaError = validateProfileEntryMeta(entry, basePath)
  if (metaError) return metaError
  if (
    (entry.width !== undefined && entry.width !== null && entry.width !== 0) ||
    (entry.height !== undefined && entry.height !== null && entry.height !== 0)
  ) {
    return fail(`${basePath} 是音频条目，不能带 width/height 字段（图片专用）`, `${basePath}.width`)
  }
  if (entry.mime !== undefined && entry.mime !== null && entry.mime !== "") {
    if (typeof entry.mime !== "string" || !AUDIO_TYPES.includes(entry.mime)) {
      return fail(`${basePath}.mime 必须是 ${AUDIO_TYPES.join(" / ")}`, `${basePath}.mime`)
    }
  }
  return validateProfileEntryBytes(entry, basePath, MAX_AUDIO_BYTES)
}

function validateProfileCollection(collection, basePath, validateEntry) {
  if (collection === undefined || collection === null) return null
  if (!isPlainObject(collection)) {
    return fail(`${basePath} 必须是对象（键 → 档案条目）`, basePath)
  }
  const keys = Object.keys(collection)
  if (keys.length > MAX_PROFILE_ENTRIES) {
    return fail(`${basePath} 最多 ${MAX_PROFILE_ENTRIES} 条`, basePath)
  }
  for (const key of keys) {
    const keyError = validateAssetId(key)
    if (keyError) {
      return fail(`${basePath} 的键 ${key}：${keyError}`, `${basePath}.${key}`)
    }
    if (!isPlainObject(collection[key])) {
      return fail(`${basePath}.${key} 必须是对象`, `${basePath}.${key}`)
    }
    const error = validateEntry(collection[key], `${basePath}.${key}`)
    if (error) return error
  }
  return null
}

export function validateProfile(descriptor) {
  if (descriptor.profile === undefined || descriptor.profile === null) return null
  if (!isPlainObject(descriptor.profile)) {
    return fail("profile 必须是对象（角色档案：头像 / 三视图 / 表情集 / 语音集）", "profile")
  }
  const { avatar, turnaround, expressions, voices } = descriptor.profile
  if (avatar !== undefined && avatar !== null) {
    if (!isPlainObject(avatar)) return fail("profile.avatar 必须是对象", "profile.avatar")
    const error = validateProfileImageEntry(avatar, "profile.avatar")
    if (error) return error
  }
  if (turnaround !== undefined && turnaround !== null) {
    if (!isPlainObject(turnaround)) return fail("profile.turnaround 必须是对象", "profile.turnaround")
    const error = validateProfileImageEntry(turnaround, "profile.turnaround")
    if (error) return error
  }
  const expressionsError = validateProfileCollection(expressions, "profile.expressions", validateProfileImageEntry)
  if (expressionsError) return expressionsError
  return validateProfileCollection(voices, "profile.voices", validateProfileAudioEntry)
}

function validateNormalMap(descriptor) {
  const normal = descriptor.normal_map
  if (normal === undefined || normal === null) return null
  if (descriptor.kind !== "character") return fail("normal_map 仅支持 character 素材", "normal_map")
  if (!isPlainObject(normal)) return fail("normal_map 必须是对象", "normal_map")
  if (typeof normal.sha256 !== "string" || !SHA256_PATTERN.test(normal.sha256)) {
    return fail("normal_map.sha256 必须是 64 位小写十六进制", "normal_map.sha256")
  }
  if (!isInteger(normal.bytes) || normal.bytes < 1 || normal.bytes > MAX_IMAGE_BYTES) {
    return fail(`normal_map.bytes 必须是 1 到 ${MAX_IMAGE_BYTES} 的整数`, "normal_map.bytes")
  }
  for (const key of ["width", "height"]) {
    if (!isInteger(normal[key]) || normal[key] < 1 || normal[key] > MAX_SIDE_PIXELS) {
      return fail(`normal_map.${key} 必须是 1 到 ${MAX_SIDE_PIXELS} 的整数`, `normal_map.${key}`)
    }
  }
  if (normal.width !== (descriptor.width ?? 0) || normal.height !== (descriptor.height ?? 0)) {
    return fail("normal_map 尺寸必须与角色精灵图一致", "normal_map.width")
  }
  if (normal.mime !== undefined && normal.mime !== "image/png") {
    return fail("normal_map.mime 必须是 image/png（法线图使用无损 PNG）", "normal_map.mime")
  }
  if (normal.source !== undefined && (typeof normal.source !== "string" || normal.source.length > 256)) {
    return fail("normal_map.source 必须是不超过 256 个字符的字符串", "normal_map.source")
  }
  return null
}

/** 从名称生成合法素材 ID 建议（小写、下划线、≤48 字符）。 */
export function slugifyAssetId(name) {
  const slug = String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48)
  return slug || "asset"
}

/**
 * 生成最小合法新素材描述符。building 预置 direction_mode 与 Godot
 * make_descriptor 一致的默认 pivot/footprint；其余 kind 的 render 留空，
 * 由 effectiveRender 在预览/导出侧补默认值。text 必须带 category
 * （剧本 / 设定文档），image 可省略。
 */
export function defaultDescriptor({ id, kind, name, image, category }) {
  const descriptor = { id, kind, name }
  if (image !== undefined) descriptor.image = image
  if (kind === "building") {
    descriptor.render = {
      direction_mode: "four_directions",
      pivot: { x: 0.5, y: 1 },
      footprint: { w: 1, h: 1 },
    }
  } else if (kind === "character") {
    descriptor.render = { pivot: { x: 0.5, y: 1 } }
    descriptor.animation = { frame_width: 64, frame_height: 64 }
  } else if (kind === "text") {
    descriptor.category = TEXT_CATEGORIES.includes(category) ? category : "script"
  }
  return descriptor
}

/**
 * 归一化 render 视图：不改原对象，返回带默认值的渲染参数。
 * 默认值对齐 user_asset_catalog.gd make_descriptor：pivot {0.5,1}、
 * footprint {1,1}（仅建筑/占地语义使用方读取）、ground_width_px 0 = 自动。
 */
export function effectiveRender(descriptor) {
  const render = isPlainObject(descriptor?.render) ? descriptor.render : {}
  const pivot = isPlainObject(render.pivot) ? { ...render.pivot } : {}
  if (typeof pivot.x !== "number") pivot.x = 0.5
  if (typeof pivot.y !== "number") pivot.y = 1
  const result = {
    mode: render.mode ?? "full",
    pivotSpace: render.pivot_space ?? "content",
    pivot,
    scale: typeof render.scale === "number" ? render.scale : 1,
    groundWidthPx: typeof render.ground_width_px === "number" ? render.ground_width_px : null,
    interior: isPlainObject(render.interior) ? render.interior : null,
  }
  if (isPlainObject(render.footprint)) {
    result.footprint = {
      w: isInteger(render.footprint.w) ? render.footprint.w : 1,
      h: isInteger(render.footprint.h) ? render.footprint.h : 1,
    }
  } else {
    result.footprint = { w: 1, h: 1 }
  }
  if (render.direction_mode !== undefined) result.directionMode = render.direction_mode
  if (isPlainObject(render.crop)) result.crop = { ...render.crop }
  return result
}

// ---- 预览几何 ----------------------------------------------------------------
//
// 雪碧图用 CSS background 百分比定位：元素尺寸 = 单帧尺寸时，
// x% = index / (count - 1) * 100（count = 1 时为 0%）。

/** 百分比定位公式：count<=1 时固定 0%。 */
export function spritePosition(index, count) {
  if (!Number.isInteger(index) || index < 0) return "0%"
  if (!Number.isInteger(count) || count <= 1) return "0%"
  const clamped = Math.min(index, count - 1)
  return `${(clamped / (count - 1)) * 100}%`
}

/** 建筑四向帧样式：4:1 横排，帧 direction 取 0..3（从左到右）。元素须为正方形。 */
export function buildingFrameStyle(direction) {
  const clamped = Math.min(Math.max(Number.isInteger(direction) ? direction : 0, 0), BUILDING_DIRECTIONS - 1)
  return {
    backgroundSize: `${BUILDING_DIRECTIONS * 100}% 100%`,
    backgroundPosition: `${spritePosition(clamped, BUILDING_DIRECTIONS)} 0%`,
    backgroundRepeat: "no-repeat",
  }
}

/** 角色帧格：返回 {cols, rows}；尺寸或帧格未知时返回 null。 */
export function frameGrid(descriptor) {
  const animation = descriptor?.animation
  if (!isPlainObject(animation)) return null
  const { width, height } = descriptor
  if (!isInteger(width) || width <= 0 || !isInteger(height) || height <= 0) return null
  if (!isInteger(animation.frame_width) || animation.frame_width <= 0) return null
  if (!isInteger(animation.frame_height) || animation.frame_height <= 0) return null
  if (width % animation.frame_width !== 0 || height % animation.frame_height !== 0) return null
  return {
    cols: Math.floor(width / animation.frame_width),
    rows: Math.floor(height / animation.frame_height),
    frameWidth: animation.frame_width,
    frameHeight: animation.frame_height,
  }
}

/** 角色单帧样式：元素尺寸 = 单帧尺寸。grid 为 null 时退化为整图。 */
export function characterFrameStyle(descriptor, col, row) {
  const grid = frameGrid(descriptor)
  if (!grid) {
    return { backgroundSize: "100% 100%", backgroundPosition: "0% 0%", backgroundRepeat: "no-repeat" }
  }
  return {
    backgroundSize: `${grid.cols * 100}% ${grid.rows * 100}%`,
    backgroundPosition: `${spritePosition(col, grid.cols)} ${spritePosition(row, grid.rows)}`,
    backgroundRepeat: "no-repeat",
  }
}

/**
 * 实例旋转后的占地：rotation 为奇数（90°/270°）时交换宽高，
 * 对齐 docs/building_assets.md「实例旋转为奇数时交换宽高」。
 * rotation 取 0..3；返回 {w, h}。
 */
export function footprintAfterRotation(footprint, rotation) {
  const w = isInteger(footprint?.w) ? footprint.w : 1
  const h = isInteger(footprint?.h) ? footprint.h : 1
  if (Number.isInteger(rotation) && ((rotation % 4) + 4) % 4 % 2 === 1) return { w: h, h: w }
  return { w, h }
}

/**
 * 图像字节上传成功后合并表单：服务端返回的 sha256/bytes/width/height 是新权威值，
 * 用户未保存的其他字段（name/tags/render/animation 等）保留为继续编辑状态。
 * 文本素材没有尺寸，width/height 固定合并为 0（未知）。
 */
export function mergeAfterUpload(form, serverAsset) {
  const isText = form?.kind === "text"
  return {
    ...form,
    sha256: serverAsset.sha256,
    bytes: serverAsset.bytes,
    width: isText ? 0 : serverAsset.width,
    height: isText ? 0 : serverAsset.height,
  }
}

/**
 * 档案子资源上传后的表单合并：条目字节字段（sha256/bytes + width/height 或 mime）
 * 以服务端为准，其余条目与 label/image 保留表单未保存编辑（对齐 mergeAfterUpload）。
 */
export function mergeProfileAfterUpload(form, serverAsset, slotKind, key) {
  const serverEntry = profileEntryOf(serverAsset, slotKind, key)
  if (!isPlainObject(serverEntry)) return form
  const localEntry = profileEntryOf(form, slotKind, key) ?? {}
  const merged = {
    ...localEntry,
    sha256: serverEntry.sha256,
    bytes: serverEntry.bytes,
  }
  if (slotKind === "voice") {
    merged.mime = serverEntry.mime
  } else {
    merged.width = serverEntry.width
    merged.height = serverEntry.height
  }
  const profile = { ...(form.profile ?? {}) }
  if (slotKind === "avatar") {
    profile.avatar = merged
  } else if (slotKind === "turnaround") {
    profile.turnaround = merged
  } else if (slotKind === "expression") {
    profile.expressions = { ...(profile.expressions ?? {}), [key]: merged }
  } else if (slotKind === "voice") {
    profile.voices = { ...(profile.voices ?? {}), [key]: merged }
  } else {
    return form
  }
  return { ...form, profile }
}

/** 人类可读的图像信息：尺寸与字节数。 */
export function describeImage(descriptor) {
  if (!isPlainObject(descriptor)) return ""
  const parts = []
  if (isInteger(descriptor.width) && descriptor.width > 0 && isInteger(descriptor.height) && descriptor.height > 0) {
    parts.push(`${descriptor.width} × ${descriptor.height}`)
  }
  if (isInteger(descriptor.bytes) && descriptor.bytes >= 0) {
    parts.push(formatBytes(descriptor.bytes))
  }
  return parts.join(" · ")
}

export function formatBytes(bytes) {
  if (!isInteger(bytes) || bytes < 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

/**
 * 上传前的客户端预检（类型/大小 + 解码后尺寸对描述符约束的判定）。
 * 返回 null 表示通过，否则返回 {error, path}。与服务端 415/422 对应，
 * 仅用于提前反馈；服务端仍是权威。
 */
export function precheckUpload({ file, width, height, descriptor }) {
  if (!isPlainObject(file)) return fail("未选择文件", "file")
  const isText = isPlainObject(descriptor) && descriptor.kind === "text"
  if (isText) {
    const contentType = textContentType(file)
    if (!contentType) {
      return fail(`不支持的文本类型，仅支持 .txt / .md / .markdown（text/plain、text/markdown）`, "file.type")
    }
    if (!isInteger(file.size) || file.size <= 0) return fail("文件为空", "file.size")
    if (file.size > MAX_TEXT_BYTES) {
      return fail(`文件 ${formatBytes(file.size)} 超出 ${formatBytes(MAX_TEXT_BYTES)} 上限`, "file.size")
    }
    return null
  }
  if (typeof file.type !== "string" || !IMAGE_TYPES.includes(file.type)) {
    return fail(`不支持的图片类型 ${file.type || "(未知)"}，仅支持 PNG / JPEG / WebP / GIF`, "file.type")
  }
  if (!isInteger(file.size) || file.size <= 0) return fail("文件为空", "file.size")
  if (file.size > MAX_IMAGE_BYTES) {
    return fail(`文件 ${formatBytes(file.size)} 超出 ${formatBytes(MAX_IMAGE_BYTES)} 上限`, "file.size")
  }
  if (!isInteger(width) || width <= 0 || !isInteger(height) || height <= 0) {
    return fail("无法解码图片尺寸", "file")
  }
  if (width > MAX_SIDE_PIXELS || height > MAX_SIDE_PIXELS) {
    return fail(`图片尺寸 ${width} × ${height} 超出 ${MAX_SIDE_PIXELS} 上限`, "width")
  }
  if (isPlainObject(descriptor) && descriptor.kind === "building" && width !== height * BUILDING_DIRECTIONS) {
    return fail(`建筑素材必须是四方向精灵图（宽 = 高 × 4），当前 ${width} × ${height}`, "width")
  }
  if (isPlainObject(descriptor) && descriptor.kind === "character" && isPlainObject(descriptor.animation)) {
    const animation = descriptor.animation
    if (
      isInteger(animation.frame_width) && animation.frame_width > 0 &&
      isInteger(animation.frame_height) && animation.frame_height > 0
    ) {
      if (width % animation.frame_width !== 0) {
        return fail(`帧宽 ${animation.frame_width} 必须整除图片宽度 ${width}`, "animation.frame_width")
      }
      if (height % animation.frame_height !== 0) {
        return fail(`帧高 ${animation.frame_height} 必须整除图片高度 ${height}`, "animation.frame_height")
      }
    }
  }
  return null
}

/**
 * 档案子资源上传前的客户端预检：头像/表情走图片分支（类型/大小/尺寸上限，
 * 无建筑四向与帧格整除约束），语音走音频分支（类型/大小）。返回 null 表示通过。
 */
export function precheckProfileUpload({ file, width, height, audio = false }) {
  if (!isPlainObject(file)) return fail("未选择文件", "file")
  if (!isInteger(file.size) || file.size <= 0) return fail("文件为空", "file.size")
  if (audio) {
    if (typeof file.type !== "string" || !AUDIO_TYPES.includes(file.type)) {
      return fail(`不支持的音频类型 ${file.type || "(未知)"}，仅支持 MP3 / WAV / OGG`, "file.type")
    }
    if (file.size > MAX_AUDIO_BYTES) {
      return fail(`文件 ${formatBytes(file.size)} 超出 ${formatBytes(MAX_AUDIO_BYTES)} 上限`, "file.size")
    }
    return null
  }
  if (typeof file.type !== "string" || !IMAGE_TYPES.includes(file.type)) {
    return fail(`不支持的图片类型 ${file.type || "(未知)"}，仅支持 PNG / JPEG / WebP / GIF`, "file.type")
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return fail(`文件 ${formatBytes(file.size)} 超出 ${formatBytes(MAX_IMAGE_BYTES)} 上限`, "file.size")
  }
  if (!isInteger(width) || width <= 0 || !isInteger(height) || height <= 0) {
    return fail("无法解码图片尺寸", "file")
  }
  if (width > MAX_SIDE_PIXELS || height > MAX_SIDE_PIXELS) {
    return fail(`图片尺寸 ${width} × ${height} 超出 ${MAX_SIDE_PIXELS} 上限`, "width")
  }
  return null
}

// ---- 档案槽位标识 --------------------------------------------------------------
// slotId 是 UI ↔ API 的稳定序列化："avatar" | "turnaround" | "expression/<key>" | "voice/<key>"，
// 与服务端路由 /profile/{avatar|turnaround|expressions/:key|voices/:key}/blob 一一对应。

export const PROFILE_SLOT_KINDS = ["avatar", "turnaround", "expression", "voice"]

export function profileSlotId(slotKind, key = null) {
  if (slotKind === "avatar") return "avatar"
  if (slotKind === "turnaround") return "turnaround"
  if (slotKind === "expression") return `expression/${key}`
  if (slotKind === "voice") return `voice/${key}`
  return null
}

export function parseProfileSlotId(slotId) {
  if (slotId === "avatar") return { slotKind: "avatar", key: null }
  if (slotId === "turnaround") return { slotKind: "turnaround", key: null }
  const slash = slotId.indexOf("/")
  if (slash <= 0) return null
  const head = slotId.slice(0, slash)
  const key = slotId.slice(slash + 1)
  if ((head === "expression" || head === "voice") && key !== "") return { slotKind: head, key }
  return null
}

/** 读描述符档案条目（不存在返回 undefined）；slotKind 校验见 parseProfileSlotId。 */
export function profileEntryOf(descriptor, slotKind, key) {
  const profile = descriptor?.profile ?? {}
  if (slotKind === "avatar") return profile.avatar
  if (slotKind === "turnaround") return profile.turnaround
  if (slotKind === "expression") return profile.expressions?.[key]
  if (slotKind === "voice") return profile.voices?.[key]
  return undefined
}

// ---- 角色动作帧（animation.actions，P5）--------------------------------------
// 对齐 scripts/studio/studio_unit_visual.gd 的宽松消费端：
//   actions = { "<idle|run|attack|hurt|downed>": { frames: [行优先帧索引...], fps } }
// Godot 端 fps 缺省 8、钳制 [0.5, 30]；非法声明整组丢弃、未知 pose 忽略。
// 网页是创作端，取严格口径：保存前把错误暴露出来，让发布描述符与 Godot
// 输入一致（不依赖运行时丢弃）。

export const UNIT_ACTION_POSES = ["idle", "run", "attack", "hurt", "downed"]
export const ACTION_POSE_LABELS = {
  idle: "待机",
  run: "奔跑",
  attack: "攻击",
  hurt: "受击",
  downed: "倒地",
}
export const ACTION_FPS_DEFAULT = 8
export const ACTION_FPS_MIN = 0.5
export const ACTION_FPS_MAX = 30

/**
 * 校验 animation.actions（frameCount = cols × rows，帧格未知时可传 Infinity
 * 只查结构性错误）。返回 { error, path } 或 null。
 */
export function validateAnimationActions(animation, frameCount) {
  if (!isPlainObject(animation)) return null
  const actions = animation.actions
  if (actions === undefined || actions === null) return null
  if (!isPlainObject(actions)) return fail("animation.actions 必须是对象", "animation.actions")
  const limit = frameCount === Infinity ? Infinity : Number(frameCount)
  for (const pose of Object.keys(actions)) {
    if (!UNIT_ACTION_POSES.includes(pose)) {
      return fail(
        `未知动作名 "${pose}"（仅支持 ${UNIT_ACTION_POSES.join(" / ")}）`,
        `animation.actions.${pose}`,
      )
    }
    const decl = actions[pose]
    if (!isPlainObject(decl)) return fail(`动作 ${pose} 的声明必须是对象`, `animation.actions.${pose}`)
    const frames = decl.frames
    if (!Array.isArray(frames) || frames.length === 0) {
      return fail(`动作 ${pose} 的 frames 必须是非空帧索引数组`, `animation.actions.${pose}.frames`)
    }
    const seen = new Set()
    for (const frame of frames) {
      if (!isInteger(frame) || frame < 0 || frame >= limit) {
        return fail(
          `动作 ${pose} 的帧索引 ${String(frame)} 非法（需为 0 到 ${limit === Infinity ? "帧数-1" : `${limit - 1}`} 的整数）`,
          `animation.actions.${pose}.frames`,
        )
      }
      if (seen.has(frame)) {
        return fail(`动作 ${pose} 的帧索引 ${frame} 重复`, `animation.actions.${pose}.frames`)
      }
      seen.add(frame)
    }
    const fps = decl.fps ?? ACTION_FPS_DEFAULT
    if (typeof fps !== "number" || !Number.isFinite(fps) || fps < ACTION_FPS_MIN || fps > ACTION_FPS_MAX) {
      return fail(
        `动作 ${pose} 的 fps 必须是 ${ACTION_FPS_MIN} 到 ${ACTION_FPS_MAX} 的数字（缺省 ${ACTION_FPS_DEFAULT}）`,
        `animation.actions.${pose}.fps`,
      )
    }
  }
  return null
}

/**
 * 描述符 → 动作表单：五个 pose 全量给出（无声明 → 空文本 + 缺省 fps），
 * frames 以逗号分隔文本编辑。
 */
export function animationActionsToForm(animation) {
  const actions = isPlainObject(animation) && isPlainObject(animation.actions) ? animation.actions : {}
  const form = {}
  for (const pose of UNIT_ACTION_POSES) {
    const decl = actions[pose]
    const frames = isPlainObject(decl) && Array.isArray(decl.frames) ? decl.frames : null
    form[pose] = {
      framesText: frames ? frames.join(",") : "",
      fps: isPlainObject(decl) && typeof decl.fps === "number" && Number.isFinite(decl.fps) ? decl.fps : ACTION_FPS_DEFAULT,
    }
  }
  return form
}

/**
 * 解析帧序文本：空白 → { frames: null }（该动作无声明）；"0,1,2" → 索引数组。
 * 非负整数段以外（含中文逗号/空格分隔后的残留）都报错。
 */
export function parseActionFrames(framesText) {
  const text = typeof framesText === "string" ? framesText.trim() : ""
  if (!text) return { frames: null }
  const parts = text.split(/[,，\s]+/).filter((part) => part !== "")
  const frames = []
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return { error: `「${part}」无法解析为帧索引（需非负整数，逗号分隔）` }
    frames.push(Number(part))
  }
  return { frames }
}

/**
 * 动作表单 → 描述符 actions 值。五个 pose 都无声明时返回 { actions: undefined }
 * （删除该键）；有声明则逐 pose 校验（帧越界/重复、fps 范围），错误带 path。
 */
export function animationActionsFromForm(form, frameCount) {
  const limit = frameCount === Infinity ? Infinity : Number(frameCount)
  const out = {}
  let any = false
  for (const pose of UNIT_ACTION_POSES) {
    const entry = isPlainObject(form) ? form[pose] : null
    if (!isPlainObject(entry)) continue
    const parsed = parseActionFrames(entry.framesText)
    if (parsed.error) return { error: parsed.error, path: `animation.actions.${pose}.frames` }
    if (parsed.frames === null) continue
    any = true
    const seen = new Set()
    for (const frame of parsed.frames) {
      if (frame >= limit) {
        return {
          error: `帧索引 ${frame} 超出范围（共 ${limit} 帧，最大 ${limit - 1}）`,
          path: `animation.actions.${pose}.frames`,
        }
      }
      if (seen.has(frame)) {
        return { error: `帧索引 ${frame} 重复`, path: `animation.actions.${pose}.frames` }
      }
      seen.add(frame)
    }
    const fps = typeof entry.fps === "number" && Number.isFinite(entry.fps) ? entry.fps : ACTION_FPS_DEFAULT
    if (fps < ACTION_FPS_MIN || fps > ACTION_FPS_MAX) {
      return {
        error: `fps 必须是 ${ACTION_FPS_MIN} 到 ${ACTION_FPS_MAX} 的数字`,
        path: `animation.actions.${pose}.fps`,
      }
    }
    out[pose] = { frames: parsed.frames, fps }
  }
  return { actions: any ? out : undefined }
}

/**
 * Godot _normalize_actions 的网页镜像：宽松消费端语义。
 * 非法声明（未知 pose / frames 任一索引非法或重复 / 空数组）整组丢弃，
 * 不合法 fps 回退缺省 8——返回的都是可安全播放的声明。
 */
export function normalizeAnimationActions(animation, frameCount) {
  const out = {}
  if (!isPlainObject(animation) || !isPlainObject(animation.actions)) return out
  const limit = frameCount === Infinity ? Infinity : Number(frameCount)
  for (const pose of UNIT_ACTION_POSES) {
    const decl = animation.actions[pose]
    if (!isPlainObject(decl)) continue
    const frames = decl.frames
    if (!Array.isArray(frames) || frames.length === 0) continue
    const seen = new Set()
    let valid = true
    for (const frame of frames) {
      if (!isInteger(frame) || frame < 0 || frame >= limit || seen.has(frame)) {
        valid = false
        break
      }
      seen.add(frame)
    }
    if (!valid) continue
    const rawFps = decl.fps
    const fps =
      typeof rawFps === "number" && Number.isFinite(rawFps)
        ? Math.min(ACTION_FPS_MAX, Math.max(ACTION_FPS_MIN, rawFps))
        : ACTION_FPS_DEFAULT
    out[pose] = { frames, fps }
  }
  return out
}
