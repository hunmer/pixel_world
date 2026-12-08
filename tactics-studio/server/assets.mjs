// assets.mjs — 项目素材档案：每项目独立 library + 全局内容寻址 blob + 引用校验。
// 描述符合同对齐 Godot scripts/assets/user_asset_catalog.gd（P3 新增 character kind）；
// 引用字段语义对齐 scripts/core/battlefield_loader.gd：
//   buildings[i].asset_id（building）、props[i].asset_id（plant，texture 条目跳过）、
//   tile_overrides["x,y"].asset_id（terrain）、user_assets 键（快照，任意 kind）。
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import express from "express"
import { ensureThumbnail, readThumbnailBytes } from "./thumbnails.mjs"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const ASSET_ID_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/
const SHA256_PATTERN = /^[0-9a-f]{64}$/

export const ASSET_KINDS = ["terrain", "plant", "building", "character"]
const RENDER_MODES = ["full", "crop"]
const PIVOT_SPACES = ["content", "frame"]
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"]

const MAX_IMAGE_BYTES = 32 * 1024 * 1024
const MAX_SIDE_PIXELS = 8192
const DESCRIPTOR_BODY_LIMIT = "512kb"
const REFERENCE_BODY_LIMIT = "2mb"
const BLOB_BODY_LIMIT = "32mb"

const PROJECT_NOT_FOUND = "找不到游戏档案。"
const ASSET_NOT_FOUND = "找不到素材。"

export function defaultAssetsRoot(database) {
  return join(dirname(database), "assets")
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isUUID(value) {
  return typeof value === "string" && UUID_PATTERN.test(value)
}

function isInteger(value) {
  return typeof value === "number" && Number.isInteger(value)
}

function fail(message, path) {
  return { error: message, path }
}

// ---- 描述符校验（移植 user_asset_catalog.gd validate_descriptor 语义）-----------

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
  if (descriptor.width > 0 && descriptor.height > 0) {
    if (crop.x + crop.w > descriptor.width || crop.y + crop.h > descriptor.height) {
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
    const width = render.ground_width_px
    if (typeof width !== "number" || !(width >= 0)) {
      return fail("render.ground_width_px 必须是不小于 0 的数值", "render.ground_width_px")
    }
  }
  if (render.interior !== undefined && !isPlainObject(render.interior)) {
    return fail("render.interior 必须是对象（室内配置细节由 Godot 加载器校验）", "render.interior")
  }
  return null
}

// 角色素材（P3）：可选 animation 帧格，对齐 free_character_sheet 的 64px 语义。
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
    return fail(
      `animation.frame_width=${animation.frame_width} 必须整除图片宽度 ${descriptor.width}`,
      "animation.frame_width",
    )
  }
  if (descriptor.height > 0 && descriptor.height % animation.frame_height !== 0) {
    return fail(
      `animation.frame_height=${animation.frame_height} 必须整除图片高度 ${descriptor.height}`,
      "animation.frame_height",
    )
  }
  return null
}

export function validateAssetDescriptor(descriptor, context = {}) {
  const maxBytes = context.maxBytes ?? MAX_IMAGE_BYTES
  if (!isPlainObject(descriptor)) return fail("描述符必须是对象", "")

  const id = descriptor.id
  if (typeof id !== "string" || !ASSET_ID_PATTERN.test(id)) {
    return fail("id 必须是小写字母开头、仅含 a-z0-9_.- 且不超过 64 个字符", "id")
  }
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
  if (typeof descriptor.image !== "string" || descriptor.image.trim() === "") {
    return fail("image 必须是非空字符串（来源 URL 或文件名）", "image")
  }
  if (descriptor.sha256 !== undefined && descriptor.sha256 !== "") {
    if (typeof descriptor.sha256 !== "string" || !SHA256_PATTERN.test(descriptor.sha256)) {
      return fail("sha256 必须是 64 位小写十六进制，或留空表示尚未上传字节", "sha256")
    }
  }
  if (descriptor.bytes !== undefined) {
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

  const renderError = validateRender(descriptor)
  if (renderError) return renderError

  if (descriptor.kind === "building") {
    if (descriptor.back_mode !== undefined || descriptor.back_asset_id !== undefined) {
      return fail("building 素材不支持 back_mode / back_asset_id", "back_mode")
    }
    if (descriptor.render?.direction_mode !== undefined && descriptor.render.direction_mode !== "four_directions") {
      return fail("building 素材的 render.direction_mode 必须是 four_directions", "render.direction_mode")
    }
    if (width > 0 && height > 0 && width !== height * 4) {
      return fail(`建筑素材必须是四方向精灵图（宽 = 高 × 4），当前 ${width} × ${height}`, "width")
    }
  }

  if (descriptor.kind === "character") {
    const animationError = validateAnimation(descriptor)
    if (animationError) return animationError
  }

  return null
}

// 归一化：building 缺省补 direction_mode（对齐 Godot make_descriptor）。
export function normalizeDescriptor(descriptor) {
  const normalized = { ...descriptor }
  if (descriptor.kind === "building" && !isPlainObject(normalized.render)) {
    normalized.render = { direction_mode: "four_directions" }
  } else if (descriptor.kind === "building" && normalized.render.direction_mode === undefined) {
    normalized.render = { ...normalized.render, direction_mode: "four_directions" }
  }
  return normalized
}

// ---- 库存储 ------------------------------------------------------------------

function libraryPath(assetsRoot, projectId) {
  return join(assetsRoot, projectId, "library.json")
}

function readLibrary(assetsRoot, projectId) {
  try {
    const parsed = JSON.parse(readFileSync(libraryPath(assetsRoot, projectId), "utf8"))
    if (isPlainObject(parsed) && Array.isArray(parsed.assets)) return parsed
  } catch (error) {
    if (error.code !== "ENOENT") throw error
  }
  return { version: 1, updated_ms: 0, settings: {}, assets: [] }
}

export { readLibrary }

function saveLibrary(assetsRoot, projectId, library) {
  const path = libraryPath(assetsRoot, projectId)
  mkdirSync(dirname(path), { recursive: true })
  const temporary = path + ".tmp"
  writeFileSync(temporary, JSON.stringify(library, null, "\t") + "\n", { mode: 0o600 })
  renameSync(temporary, path)
}

// P5 生成任务复用：入库与字节落盘走同一通道，保证草稿库单一写入口。
export function upsertAsset(assetsRoot, projectId, descriptor) {
  const library = readLibrary(assetsRoot, projectId)
  const index = library.assets.findIndex((asset) => asset.id === descriptor.id)
  if (index >= 0) library.assets[index] = descriptor
  else library.assets.push(descriptor)
  library.updated_ms = Date.now()
  saveLibrary(assetsRoot, projectId, library)
  return { created: index < 0, library }
}

// ---- 内容寻址 blob -----------------------------------------------------------

export function blobPath(assetsRoot, sha256) {
  return join(assetsRoot, "blobs", sha256.slice(0, 2), sha256)
}

// P5 生成任务复用：字节按内容寻址入库（已存在则跳过）。
export function storeBlob(assetsRoot, sha256, bytes) {
  const path = blobPath(assetsRoot, sha256)
  if (existsSync(path)) return
  mkdirSync(dirname(path), { recursive: true })
  const temporary = path + ".tmp"
  writeFileSync(temporary, bytes, { mode: 0o600 })
  renameSync(temporary, path)
}

// 魔数 + 头部字节探测图片格式与尺寸（PNG/WebP/GIF/JPEG，无第三方依赖）。
export function probeImage(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) return { error: "字节太少，无法识别图片" }
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { format: "png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  }
  if (bytes.toString("ascii", 0, 3) === "GIF") {
    return { format: "gif", width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) }
  }
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    const chunk = bytes.toString("ascii", 12, 16)
    if (chunk === "VP8X") {
      return {
        format: "webp",
        width: bytes.readUIntLE(24, 3) + 1,
        height: bytes.readUIntLE(27, 3) + 1,
      }
    }
    if (chunk === "VP8 ") {
      return { format: "webp", width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff }
    }
    if (chunk === "VP8L") {
      const bits = bytes.readUInt32LE(21)
      return { format: "webp", width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
    }
    return { error: "无法识别的 WebP 编码" }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1
        continue
      }
      const marker = bytes[offset + 1]
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2
        continue
      }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return {
          format: "jpeg",
          height: bytes.readUInt16BE(offset + 5),
          width: bytes.readUInt16BE(offset + 7),
        }
      }
      offset += 2 + bytes.readUInt16BE(offset + 2)
    }
    return { error: "JPEG 数据缺少 SOF 段" }
  }
  return { error: "无法识别的图片格式（支持 PNG / JPEG / WebP / GIF）" }
}

// ---- 引用收集与校验 ----------------------------------------------------------

function visitCharacterReferences(document, visit) {
  const visitUnits = (units, path) => {
    if (!Array.isArray(units)) return
    units.forEach((unit, index) => {
      if (isPlainObject(unit) && Object.hasOwn(unit, "asset_id")) {
        visit(unit.asset_id, `${path}[${index}].asset_id`)
      }
    })
  }
  visitUnits(document?.playerUnits, "playerUnits")
  visitUnits(document?.enemyUnits, "enemyUnits")
  if (Array.isArray(document?.reinforcements)) {
    document.reinforcements.forEach((wave, index) => {
      visitUnits(wave?.units, `reinforcements[${index}].units`)
    })
  }
}

// 收集 document 实际引用的 asset_id → 首个引用位置（发布依赖收集用，与校验同源语义）。
function visitDialogueReferences(document, visit) {
  if (!Array.isArray(document?.dialogues)) return
  document.dialogues.forEach((node, index) => {
    if (!isPlainObject(node)) return
    for (const key of ["left_portrait", "right_portrait"]) {
      if (Object.hasOwn(node, key)) visit(node[key], `dialogues[${index}].${key}`)
    }
  })
}

export function collectReferencedAssetIds(document) {
  const references = new Map()
  const record = (assetId, path) => {
    if (assetId !== "" && !references.has(assetId)) references.set(assetId, path)
  }

  if (Array.isArray(document?.buildings)) {
    document.buildings.forEach((entry, index) => {
      if (isPlainObject(entry) && typeof entry.asset_id === "string") {
        record(entry.asset_id, `buildings[${index}].asset_id`)
      }
    })
  }
  if (Array.isArray(document?.props)) {
    document.props.forEach((entry, index) => {
      if (isPlainObject(entry) && entry.texture === undefined && typeof entry.asset_id === "string") {
        record(entry.asset_id, `props[${index}].asset_id`)
      }
    })
  }
  if (isPlainObject(document?.tile_overrides)) {
    for (const [key, entry] of Object.entries(document.tile_overrides)) {
      if (isPlainObject(entry) && typeof entry.asset_id === "string") {
        record(entry.asset_id, `tile_overrides[${key}].asset_id`)
      }
    }
  }
  visitCharacterReferences(document, (assetId, path) => {
    if (typeof assetId === "string") record(assetId, path)
  })
  visitDialogueReferences(document, (assetId, path) => {
    if (typeof assetId === "string") record(assetId, path)
  })
  if (isPlainObject(document?.user_assets)) {
    for (const key of Object.keys(document.user_assets)) record(key, `user_assets[${key}]`)
  }
  return references
}

function collectReferenceErrors(document, assetsById) {
  const errors = []

  const lookup = (assetId, path, expectedKind) => {
    if (typeof assetId !== "string" || assetId === "") {
      errors.push({ path, message: "asset_id 必须是非空字符串" })
      return
    }
    const asset = assetsById.get(assetId)
    if (!asset) {
      errors.push({ path, message: `素材库中不存在 asset_id "${assetId}"` })
      return
    }
    if (expectedKind && asset.kind !== expectedKind) {
      errors.push({ path, message: `期望 ${expectedKind} 素材，实际是 ${asset.kind}` })
    }
  }

  if (document.buildings !== undefined) {
    if (!Array.isArray(document.buildings)) {
      errors.push({ path: "buildings", message: "必须是数组" })
    } else {
      document.buildings.forEach((entry, index) => {
        if (isPlainObject(entry)) lookup(entry.asset_id, `buildings[${index}].asset_id`, "building")
      })
    }
  }

  if (document.props !== undefined) {
    if (!Array.isArray(document.props)) {
      errors.push({ path: "props", message: "必须是数组" })
    } else {
      document.props.forEach((entry, index) => {
        if (isPlainObject(entry) && entry.texture === undefined) {
          lookup(entry.asset_id, `props[${index}].asset_id`, "plant")
        }
      })
    }
  }

  if (document.tile_overrides !== undefined) {
    if (!isPlainObject(document.tile_overrides)) {
      errors.push({ path: "tile_overrides", message: "必须是对象" })
    } else {
      for (const [key, entry] of Object.entries(document.tile_overrides)) {
        if (isPlainObject(entry)) lookup(entry.asset_id, `tile_overrides[${key}].asset_id`, "terrain")
      }
    }
  }

  visitCharacterReferences(document, (assetId, path) => lookup(assetId, path, "character"))
  visitDialogueReferences(document, (assetId, path) => lookup(assetId, path, "character"))

  if (document.user_assets !== undefined) {
    if (!isPlainObject(document.user_assets)) {
      errors.push({ path: "user_assets", message: "必须是对象" })
    } else {
      for (const [key, snapshot] of Object.entries(document.user_assets)) {
        const asset = assetsById.get(key)
        if (!asset) {
          errors.push({ path: `user_assets[${key}]`, message: `素材库中不存在 asset_id "${key}"` })
        } else if (isPlainObject(snapshot) && snapshot.kind !== undefined && snapshot.kind !== asset.kind) {
          errors.push({
            path: `user_assets[${key}]`,
            message: `快照 kind "${snapshot.kind}" 与素材库 kind "${asset.kind}" 不一致，请重新保存快照`,
          })
        }
      }
    }
  }

  return errors
}

// ---- 路由 --------------------------------------------------------------------

const PERMIT_ALL = { write: () => true, preview: () => true }

export function registerAssetRoutes(app, { assetsRoot, projectExists, authorize = PERMIT_ALL, live }) {
  // 素材描述符/字节更新后即时重建实时本地视图（失败仅告警，不影响保存响应）。
  const rebuildLive = (projectId) => live?.rebuild(projectId)
  // 权限中间件：置于 requireProject 之后（项目存在性公开，与发布目录一致）。
  const permit = (role) => (request, response, next) => {
    if (role(request, response, request.params.projectId)) next()
  }

  const requireProject = (request, response, next) => {
    if (!isUUID(request.params.projectId)) {
      return response.status(400).json({ error: "projectId 必须是 UUID。" })
    }
    if (!projectExists(request.params.projectId)) {
      return response.status(404).json({ error: PROJECT_NOT_FOUND })
    }
    next()
  }

  const descriptorJson = express.json({ limit: DESCRIPTOR_BODY_LIMIT })

  app.get("/api/v1/projects/:projectId/assets", requireProject, permit(authorize.preview), (request, response) => {
    const library = readLibrary(assetsRoot, request.params.projectId)
    const kind = request.query.kind
    const assets = kind ? library.assets.filter((asset) => asset.kind === kind) : library.assets
    response.json({ library: { ...library, assets } })
  })

  app.get(
    "/api/v1/projects/:projectId/assets/:assetId",
    requireProject,
    permit(authorize.preview),
    (request, response) => {
      const asset = readLibrary(assetsRoot, request.params.projectId).assets.find(
        (candidate) => candidate.id === request.params.assetId,
      )
      if (!asset) return response.status(404).json({ error: ASSET_NOT_FOUND })
      response.json({ asset })
    },
  )

  app.put(
    "/api/v1/projects/:projectId/assets/:assetId",
    requireProject,
    permit(authorize.write),
    descriptorJson,
    (request, response) => {
      const descriptor = request.body
      if (!isPlainObject(descriptor)) {
        return response.status(400).json(fail("描述符必须是对象", ""))
      }
      const idError =
        typeof descriptor?.id === "string" && descriptor.id !== request.params.assetId
          ? fail("body.id 与路径 assetId 不一致", "id")
          : null
      if (idError) return response.status(400).json(idError)
      descriptor.id = request.params.assetId

      const error = validateAssetDescriptor(descriptor)
      if (error) return response.status(400).json(error)

      const normalized = normalizeDescriptor(descriptor)
      const { created, library } = upsertAsset(assetsRoot, request.params.projectId, normalized)
      rebuildLive(request.params.projectId)
      response.status(created ? 201 : 200).json({ asset: normalized, library })
    },
  )

  app.post(
    "/api/v1/projects/:projectId/assets/:assetId/blob",
    requireProject,
    permit(authorize.write),
    express.raw({ type: IMAGE_TYPES, limit: BLOB_BODY_LIMIT }),
    (request, response) => {
      if (!Buffer.isBuffer(request.body)) {
        return response.status(415).json({
          error: `Content-Type 必须是 ${IMAGE_TYPES.join(" / ")}`,
          path: "header[Content-Type]",
        })
      }
      const { projectId, assetId } = request.params
      const library = readLibrary(assetsRoot, projectId)
      const index = library.assets.findIndex((candidate) => candidate.id === assetId)
      if (index < 0) return response.status(404).json({ error: ASSET_NOT_FOUND })

      const probed = probeImage(request.body)
      if (probed.error) return response.status(415).json({ error: probed.error, path: "body" })
      if (probed.width > MAX_SIDE_PIXELS || probed.height > MAX_SIDE_PIXELS) {
        return response.status(422).json({
          error: `图片尺寸 ${probed.width} × ${probed.height} 超出 ${MAX_SIDE_PIXELS} 上限`,
          path: "width",
        })
      }

      const sha256 = createHash("sha256").update(request.body).digest("hex")
      const expected = request.get("x-asset-sha256")
      if (expected !== undefined && expected !== sha256) {
        return response.status(422).json({
          error: "字节校验和与 X-Asset-SHA256 不符",
          path: "header[X-Asset-SHA256]",
        })
      }

      const descriptor = { ...library.assets[index], sha256, bytes: request.body.length, width: probed.width, height: probed.height }
      const error = validateAssetDescriptor(descriptor)
      if (error) {
        return response
          .status(422)
          .json({ ...error, error: `${error.error}（描述符保持上传前状态）` })
      }

      storeBlob(assetsRoot, sha256, request.body)
      // 入库即生成缩略图（PNG 超阈值才生成；失败不阻塞入库，读端点会惰性补生成）。
      const thumbnail = ensureThumbnail(assetsRoot, sha256, request.body)
      library.assets[index] = descriptor
      library.updated_ms = Date.now()
      saveLibrary(assetsRoot, projectId, library)
      rebuildLive(projectId)
      response.json({ asset: descriptor, format: probed.format, thumbnail: thumbnail.status })
    },
  )

  app.get(
    "/api/v1/projects/:projectId/assets/:assetId/blob",
    requireProject,
    permit(authorize.preview),
    (request, response) => {
    const asset = readLibrary(assetsRoot, request.params.projectId).assets.find(
      (candidate) => candidate.id === request.params.assetId,
    )
    if (!asset) return response.status(404).json({ error: ASSET_NOT_FOUND })
    if (!asset.sha256) return response.status(409).json({ error: "素材尚未上传字节。", path: "sha256" })
    const path = blobPath(assetsRoot, asset.sha256)
    if (!SHA256_PATTERN.test(asset.sha256) || !existsSync(path)) {
      return response.status(404).json({ error: "素材字节文件缺失。", path: "sha256" })
    }
    const bytes = readFileSync(path)
    response
      .set("ETag", `"${asset.sha256}"`)
      .set("Cache-Control", "private, max-age=0, must-revalidate")
      .set("Content-Type", "application/octet-stream")
      .send(bytes)
  })

  // 缩略图端点：页面网格/列表统一走这里拿小图。
  // 命中缓存或可惰性生成 → 512 PNG（内容寻址，可长缓存）；
  // 小图/非 PNG/解码失败 → 回退原图字节（语义与 blob 端点一致，但长缓存 ETag 同为 sha256）。
  app.get(
    "/api/v1/projects/:projectId/assets/:assetId/thumbnail",
    requireProject,
    permit(authorize.preview),
    (request, response) => {
      const asset = readLibrary(assetsRoot, request.params.projectId).assets.find(
        (candidate) => candidate.id === request.params.assetId,
      )
      if (!asset) return response.status(404).json({ error: ASSET_NOT_FOUND })
      if (!asset.sha256) return response.status(409).json({ error: "素材尚未上传字节。", path: "sha256" })
      if (!SHA256_PATTERN.test(asset.sha256)) {
        return response.status(404).json({ error: "素材字节文件缺失。", path: "sha256" })
      }
      const cached = readThumbnailBytes(assetsRoot, asset.sha256)
      if (cached) {
        return response
          .set("ETag", `"t:${asset.sha256}"`)
          .set("Cache-Control", "private, max-age=31536000, immutable")
          .set("Content-Type", "image/png")
          .send(cached)
      }
      const path = blobPath(assetsRoot, asset.sha256)
      if (!existsSync(path)) {
        return response.status(404).json({ error: "素材字节文件缺失。", path: "sha256" })
      }
      const bytes = readFileSync(path)
      const thumbnail = ensureThumbnail(assetsRoot, asset.sha256, bytes)
      if (thumbnail.status === "generated" || thumbnail.status === "exists") {
        const encoded = readThumbnailBytes(assetsRoot, asset.sha256)
        if (encoded) {
          return response
            .set("ETag", `"t:${asset.sha256}"`)
            .set("Cache-Control", "private, max-age=31536000, immutable")
            .set("Content-Type", "image/png")
            .send(encoded)
        }
      }
      // 回退原图：小图（<= 512）或不可处理格式（JPEG/WebP/GIF、坏 PNG）。
      response
        .set("ETag", `"${asset.sha256}"`)
        .set("Cache-Control", "private, max-age=0, must-revalidate")
        .set("Content-Type", "application/octet-stream")
        .send(bytes)
    },
  )

  app.post(
    "/api/v1/projects/:projectId/assets/validate-references",
    requireProject,
    permit(authorize.preview),
    express.json({ limit: REFERENCE_BODY_LIMIT }),
    (request, response) => {
      const document = request.body?.document
      if (!isPlainObject(document)) {
        return response.status(400).json({ error: "body.document 必须是对象。", path: "document" })
      }
      const library = readLibrary(assetsRoot, request.params.projectId)
      const assetsById = new Map(library.assets.map((asset) => [asset.id, asset]))
      const errors = collectReferenceErrors(document, assetsById)
      response.json({ ok: errors.length === 0, errors, checked: library.assets.length })
    },
  )
}
