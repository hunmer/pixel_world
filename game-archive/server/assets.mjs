// assets.mjs — 项目素材档案：每项目独立 library + 全局内容寻址 blob + 引用校验。
// 描述符合同对齐 Godot scripts/assets/user_asset_catalog.gd（P3 新增 character kind；
// 沉浸舞台 fx 演出新增 effect / skill 纯描述符——字节内嵌或同档案引用，无 blob）；
// 引用字段语义对齐 scripts/core/battlefield_loader.gd：
//   buildings[i].asset_id（building）、props[i].asset_id（plant，texture 条目跳过）、
//   tile_overrides["x,y"].asset_id（terrain）、user_assets 键（快照，任意 kind）。
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import express from "express"
import { footprintError } from "../shared/footprint.mjs"
import { validateWeapon } from "../shared/weapon.mjs"
import { splitAssetRef } from "../shared/dialogue.mjs"
import { STAGE_TEXTURES, validateStage } from "../shared/stages.mjs"
import { validateBattleSkill } from "../shared/battle_skill.mjs"
import { isSkillIconId } from "../shared/skill_icons.mjs"
import { validateArea } from "../shared/skill_area.mjs"
import { validatePixelEffect, validateEffectParams } from "../shared/pixel_effect.mjs"
import { applyListPaging, parseListPaging } from "../shared/paging.mjs"
import { ensureThumbnail, readThumbnailBytes } from "./thumbnails.mjs"
import { resolveBuiltinBgm } from "./media-library.mjs"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const ASSET_ID_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/
const SHA256_PATTERN = /^[0-9a-f]{64}$/

export const ASSET_KINDS = ["terrain", "plant", "building", "character", "weapon", "text", "bgm", "dialogue_background", "effect", "skill", "stage"]
// 纯描述符素材（沉浸舞台特效/技能）：动画字节内嵌在描述符里（effect.pngBase64 等），
// 无独立 blob / sha256 / 缩略图，不支持生图任务与字节上传；技能通过 effectId
// 引用同档案特效（存在性与 kind 校验在 PUT 路由做，删除侧防悬空）。
export const PURE_DESCRIPTOR_KINDS = ["effect", "skill", "stage"]
const RENDER_MODES = ["full", "crop"]
const PIVOT_SPACES = ["content", "frame"]
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"]

// 文本素材（剧本 / 设定文档）：MIME 白名单与字节上限。
export const TEXT_TYPES = ["text/plain", "text/markdown"]
export const TEXT_CATEGORIES = ["script", "setting"]
const MAX_TEXT_BYTES = 1024 * 1024
// blob 上传路由：图片走 express.raw 的 type 白名单；文本单独按 Content-Type 判定。
const BLOB_CONTENT_TYPES = [...IMAGE_TYPES, ...TEXT_TYPES]

const MAX_IMAGE_BYTES = 32 * 1024 * 1024
const MAX_AUDIO_BYTES = 32 * 1024 * 1024
const MAX_SIDE_PIXELS = 8192
const DESCRIPTOR_BODY_LIMIT = "512kb"
const REFERENCE_BODY_LIMIT = "2mb"
const BLOB_BODY_LIMIT = "32mb"

// 角色档案（profile）：表情/语音集合条数上限与 label 长度上限。
export const AUDIO_TYPES = ["audio/mpeg", "audio/wav", "audio/x-wav", "audio/ogg"]
const MAX_PROFILE_ENTRIES = 64
const MAX_PROFILE_LABEL_CHARS = 64
// 角色档案对话组（profile.dialogues）：NPC 气泡对话（前端镜像
// src/features/assets/descriptor.mjs）。conditions 语义：level = 玩家最近一次
// 成功出征的关卡 id；map = 地图正文 id（章节 id，非素材档案 UUID）；
// 全部满足才播放，空条件数组不限触发；未知条件类型运行时永不命中。
export const DIALOGUE_CONDITION_TYPES = ["level", "map"]
const MAX_DIALOGUE_GROUPS = 64
const MAX_DIALOGUE_CONDITIONS = 8
const MAX_DIALOGUE_MESSAGES = 32
const MAX_DIALOGUE_TEXT_CHARS = 512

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
    const error = footprintError(footprint)
    if (error) return fail(error, "render.footprint.cells")
  }
  if (render.shadow_mode !== undefined && !["footprint", "alpha"].includes(render.shadow_mode)) {
    return fail("建筑阴影模式必须是 footprint 或 alpha", "render.shadow_mode")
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

// ---- 角色档案（profile）：头像 / 表情集 / 语音集 --------------------------------
// 条目语义：sha256 空串 = 已登记键但尚未上传字节（对齐主图）；
// label / image 可选；图片条目带 width/height（0 = 未知，同知同未知）；
// 音频条目带 mime（上传时由魔数探测写入），不存时长。

// 档案条目公共字段：label / image 可选（空串视为未填）。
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

// 条目公共字段：sha256（空 = 待上传）与 bytes 上限。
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

function validateProfileImageEntry(entry, basePath, maxBytes) {
  const metaError = validateProfileEntryMeta(entry, basePath)
  if (metaError) return metaError
  if (entry.mime !== undefined && entry.mime !== null && entry.mime !== "") {
    return fail(`${basePath} 是图片条目，不能带 mime 字段（音频专用）`, `${basePath}.mime`)
  }
  const bytesError = validateProfileEntryBytes(entry, basePath, maxBytes)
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

function validateProfileAudioEntry(entry, basePath, maxAudioBytes) {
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
  return validateProfileEntryBytes(entry, basePath, maxAudioBytes)
}

// 集合（表情 / 语音）：键名走素材 ID 规则、条数上限、逐条目委托校验。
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
    if (!ASSET_ID_PATTERN.test(key)) {
      return fail(
        `${basePath} 的键 ${key} 必须是小写字母开头、仅含 a-z0-9_.- 且不超过 64 个字符`,
        `${basePath}.${key}`,
      )
    }
    if (!isPlainObject(collection[key])) {
      return fail(`${basePath}.${key} 必须是对象`, `${basePath}.${key}`)
    }
    const error = validateEntry(collection[key], `${basePath}.${key}`)
    if (error) return error
  }
  return null
}

/**
 * 校验 profile.dialogues 对话组数组（与前端 descriptor.mjs 同规则）；合法返回 null。
 * 组 id 本素材内唯一且创建后稳定（改名只动 name）；每组消息必须有序非空；
 * 逐条 senderId 空串 = 本人，其余必须是合法素材 ID（运行时素材缺席则跳过该句，
 * 因此不做跨素材引用完整性校验）。文字元数据不占字节，不涉及 blob 语义。
 */
export function validateProfileDialogues(dialogues, basePath = "profile.dialogues") {
  if (dialogues === undefined || dialogues === null) return null
  if (!Array.isArray(dialogues)) {
    return fail(`${basePath} 必须是对话组数组（NPC 气泡对话）`, basePath)
  }
  if (dialogues.length > MAX_DIALOGUE_GROUPS) {
    return fail(`${basePath} 最多 ${MAX_DIALOGUE_GROUPS} 组`, basePath)
  }
  const seenIds = new Set()
  for (let index = 0; index < dialogues.length; index += 1) {
    const group = dialogues[index]
    const groupPath = `${basePath}[${index}]`
    if (!isPlainObject(group)) {
      return fail(`${groupPath} 必须是对象（id / name / conditions / messages）`, groupPath)
    }
    if (typeof group.id !== "string" || !ASSET_ID_PATTERN.test(group.id)) {
      return fail(
        `${groupPath}.id 必须是小写字母开头、仅含 a-z0-9_.- 且不超过 64 个字符`,
        `${groupPath}.id`,
      )
    }
    if (seenIds.has(group.id)) {
      return fail(`对话组 id "${group.id}" 重复（本素材内必须唯一）`, `${groupPath}.id`)
    }
    seenIds.add(group.id)
    if (typeof group.name !== "string" || group.name.trim() === "") {
      return fail(`${groupPath}.name 必须是非空字符串（显示名，改名不影响 id）`, `${groupPath}.name`)
    }
    if (group.name.length > MAX_PROFILE_LABEL_CHARS) {
      return fail(`${groupPath}.name 最长 ${MAX_PROFILE_LABEL_CHARS} 个字符`, `${groupPath}.name`)
    }
    const conditions = group.conditions === undefined ? [] : group.conditions
    if (!Array.isArray(conditions)) {
      return fail(`${groupPath}.conditions 必须是条件数组（{ type, value }）`, `${groupPath}.conditions`)
    }
    if (conditions.length > MAX_DIALOGUE_CONDITIONS) {
      return fail(`${groupPath}.conditions 最多 ${MAX_DIALOGUE_CONDITIONS} 条`, `${groupPath}.conditions`)
    }
    for (let cIndex = 0; cIndex < conditions.length; cIndex += 1) {
      const condition = conditions[cIndex]
      const conditionPath = `${groupPath}.conditions[${cIndex}]`
      if (!isPlainObject(condition)) {
        return fail(`${conditionPath} 必须是对象（{ type, value }）`, conditionPath)
      }
      if (!DIALOGUE_CONDITION_TYPES.includes(condition.type)) {
        return fail(`${conditionPath}.type 必须是 ${DIALOGUE_CONDITION_TYPES.join(" / ")}`, `${conditionPath}.type`)
      }
      if (typeof condition.value !== "string" || condition.value.trim() === "") {
        return fail(
          `${conditionPath}.value 必须是非空字符串（level = 关卡 id；map = 地图正文 id）`,
          `${conditionPath}.value`,
        )
      }
    }
    const messages = group.messages
    if (!Array.isArray(messages) || messages.length === 0) {
      return fail(`${groupPath}.messages 必须是非空有序消息数组`, `${groupPath}.messages`)
    }
    if (messages.length > MAX_DIALOGUE_MESSAGES) {
      return fail(`${groupPath}.messages 最多 ${MAX_DIALOGUE_MESSAGES} 条`, `${groupPath}.messages`)
    }
    for (let mIndex = 0; mIndex < messages.length; mIndex += 1) {
      const message = messages[mIndex]
      const messagePath = `${groupPath}.messages[${mIndex}]`
      if (!isPlainObject(message)) {
        return fail(`${messagePath} 必须是对象（{ senderId, text }）`, messagePath)
      }
      const senderId = message.senderId
      if (senderId !== undefined && senderId !== null && typeof senderId !== "string") {
        return fail(`${messagePath}.senderId 必须是字符串（空串 = 本人，其余为角色素材 ID）`, `${messagePath}.senderId`)
      }
      if (typeof senderId === "string" && senderId !== "" && !ASSET_ID_PATTERN.test(senderId)) {
        return fail(
          `${messagePath}.senderId 必须是小写字母开头、仅含 a-z0-9_.- 的素材 ID（空串 = 本人）`,
          `${messagePath}.senderId`,
        )
      }
      if (typeof message.text !== "string" || message.text.trim() === "") {
        return fail(`${messagePath}.text 必须是非空字符串`, `${messagePath}.text`)
      }
      if (message.text.length > MAX_DIALOGUE_TEXT_CHARS) {
        return fail(`${messagePath}.text 最长 ${MAX_DIALOGUE_TEXT_CHARS} 个字符`, `${messagePath}.text`)
      }
    }
  }
  return null
}

export function validateProfile(descriptor, context = {}) {
  const maxBytes = context.maxBytes ?? MAX_IMAGE_BYTES
  const maxAudioBytes = context.maxAudioBytes ?? MAX_AUDIO_BYTES
  if (descriptor.profile === undefined || descriptor.profile === null) return null
  if (!isPlainObject(descriptor.profile)) {
    return fail("profile 必须是对象（角色档案：头像 / 三视图 / 表情集 / 语音集）", "profile")
  }
  const { avatar, turnaround, expressions, voices } = descriptor.profile
  if (avatar !== undefined && avatar !== null) {
    if (!isPlainObject(avatar)) return fail("profile.avatar 必须是对象", "profile.avatar")
    const error = validateProfileImageEntry(avatar, "profile.avatar", maxBytes)
    if (error) return error
  }
  if (turnaround !== undefined && turnaround !== null) {
    if (!isPlainObject(turnaround)) return fail("profile.turnaround 必须是对象", "profile.turnaround")
    const error = validateProfileImageEntry(turnaround, "profile.turnaround", maxBytes)
    if (error) return error
  }
  const expressionsError = validateProfileCollection(expressions, "profile.expressions", (entry, basePath) =>
    validateProfileImageEntry(entry, basePath, maxBytes),
  )
  if (expressionsError) return expressionsError
  const voicesError = validateProfileCollection(voices, "profile.voices", (entry, basePath) =>
    validateProfileAudioEntry(entry, basePath, maxAudioBytes),
  )
  if (voicesError) return voicesError
  return validateProfileDialogues(descriptor.profile.dialogues)
}

// 读描述符档案条目（avatar 直取；expression/voice 按 key；不存在返回 undefined）。
export function profileEntry(descriptor, slotKind, key) {
  const profile = descriptor.profile ?? {}
  if (slotKind === "avatar") return profile.avatar
  if (slotKind === "turnaround") return profile.turnaround
  if (slotKind === "expression") return profile.expressions?.[key]
  if (slotKind === "voice") return profile.voices?.[key]
  return undefined
}

// 返回写好条目的新描述符（浅拷贝 profile，保留其余档案字段）。
export function withProfileEntry(descriptor, slotKind, key, entry) {
  const profile = { ...(descriptor.profile ?? {}) }
  if (slotKind === "avatar") {
    profile.avatar = entry
  } else if (slotKind === "turnaround") {
    profile.turnaround = entry
  } else if (slotKind === "expression") {
    profile.expressions = { ...(profile.expressions ?? {}), [key]: entry }
  } else if (slotKind === "voice") {
    profile.voices = { ...(profile.voices ?? {}), [key]: entry }
  } else {
    return descriptor
  }
  return { ...descriptor, profile }
}

// 音频魔数探测：只识别容器/帧同步，不解码（时长不入库）。
// mp3 = ID3v2 标签或 MPEG 帧同步；wav = RIFF####WAVE；ogg = OggS。
export function probeAudio(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return { format: "mp3", mime: "audio/mpeg" }
  }
  if (bytes.length >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return { format: "ogg", mime: "audio/ogg" }
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return { format: "wav", mime: "audio/wav" }
  }
  // MPEG 帧同步：11 位同步 + 版本/层不是保留值（01 版本与 00 层保留）。
  if (bytes.length >= 4 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    const version = (bytes[1] & 0x18) >> 3
    const layer = (bytes[1] & 0x06) >> 1
    if (version !== 0b01 && layer !== 0b00) {
      return { format: "mp3", mime: "audio/mpeg" }
    }
  }
  return { error: "无法识别的音频格式（支持 MP3 / WAV / OGG）" }
}

function validateNormalMap(descriptor, maxBytes = MAX_IMAGE_BYTES) {
  const normal = descriptor.normal_map
  if (normal === undefined || normal === null) return null
  if (!["character", "building"].includes(descriptor.kind)) return fail("normal_map 仅支持 character 和 building 素材", "normal_map")
  if (!isPlainObject(normal)) return fail("normal_map 必须是对象", "normal_map")
  if (typeof normal.sha256 !== "string" || !SHA256_PATTERN.test(normal.sha256)) {
    return fail("normal_map.sha256 必须是 64 位小写十六进制", "normal_map.sha256")
  }
  if (!isInteger(normal.bytes) || normal.bytes < 1 || normal.bytes > maxBytes) {
    return fail(`normal_map.bytes 必须是 1 到 ${maxBytes} 的整数`, "normal_map.bytes")
  }
  for (const key of ["width", "height"]) {
    if (!isInteger(normal[key]) || normal[key] < 1 || normal[key] > MAX_SIDE_PIXELS) {
      return fail(`normal_map.${key} 必须是 1 到 ${MAX_SIDE_PIXELS} 的整数`, `normal_map.${key}`)
    }
  }
  if (normal.width !== (descriptor.width ?? 0) || normal.height !== (descriptor.height ?? 0)) {
    return fail("normal_map 尺寸必须与主图一致", "normal_map.width")
  }
  if (normal.mime !== undefined && normal.mime !== "image/png") {
    return fail("normal_map.mime 必须是 image/png（法线图使用无损 PNG）", "normal_map.mime")
  }
  if (normal.source !== undefined && (typeof normal.source !== "string" || normal.source.length > 256)) {
    return fail("normal_map.source 必须是不超过 256 个字符的字符串", "normal_map.source")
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
  // category 仅文本素材支持：剧本 / 设定文档。
  if (descriptor.kind === "text") {
    if (!TEXT_CATEGORIES.includes(descriptor.category)) {
      return fail(`文本素材的 category 必须是 ${TEXT_CATEGORIES.join(" / ")}`, "category")
    }
  } else if (descriptor.category !== undefined) {
    return fail("只有文本素材支持 category", "category")
  }
  // image：文本素材可省略或留空（无来源图），特效/技能是纯描述符（无来源图），
  // 其余 kind 必填非空。
  if (PURE_DESCRIPTOR_KINDS.includes(descriptor.kind)) {
    if (descriptor.image !== undefined && descriptor.image !== "") {
      return fail("纯描述符素材不支持 image", "image")
    }
  } else if (descriptor.image === undefined || descriptor.image === "") {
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
  // 纯描述符素材没有独立字节档案：sha256 / bytes 一律拒收非空值。
  if (PURE_DESCRIPTOR_KINDS.includes(descriptor.kind)) {
    if (descriptor.sha256 !== undefined && descriptor.sha256 !== "") {
      return fail("纯描述符素材不支持 sha256（无独立字节档案）", "sha256")
    }
    if (descriptor.bytes !== undefined && descriptor.bytes !== 0) {
      return fail("纯描述符素材不支持 bytes", "bytes")
    }
  }
  if (descriptor.bytes !== undefined) {
    const bytesLimit = descriptor.kind === "text" ? Math.min(maxBytes, MAX_TEXT_BYTES) : maxBytes
    if (!isInteger(descriptor.bytes) || descriptor.bytes < 0 || descriptor.bytes > bytesLimit) {
      return fail(`bytes 必须是 0 到 ${bytesLimit} 的整数`, "bytes")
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
  const normalMapError = validateNormalMap(descriptor, maxBytes)
  if (normalMapError) return normalMapError
  if (descriptor.kind === "bgm") {
    if (descriptor.image !== `res://assets/audio/bgm/${id}.mp3`) return fail("BGM 来源必须匹配音轨 ID", "image")
    if (!descriptor.sha256) return fail("BGM 必须提供内置音轨哈希", "sha256")
    if (!descriptor.bytes) return fail("BGM 必须提供内置音轨字节数", "bytes")
    for (const key of ["width", "height"]) {
      if (descriptor[key] !== 0) return fail(`BGM 的 ${key} 必须为 0`, key)
    }
    for (const key of ["render", "animation", "profile", "weapon"]) {
      if (descriptor[key] !== undefined) return fail(`BGM 不支持 ${key}`, key)
    }
    return null
  }
  if (PURE_DESCRIPTOR_KINDS.includes(descriptor.kind)) {
    // 特效/技能是纯描述符：无图片尺寸、无渲染档案 / 角色档案 / 武器挂件，
    if (descriptor.kind === "skill") {
      if (descriptor.iconId !== undefined && !isSkillIconId(descriptor.iconId)) {
        return fail("请选择有效的官方技能头像（01～53）", "iconId")
      }
      const ruleError = validateBattleSkill(descriptor)
      if (ruleError) return fail(ruleError.error, ruleError.path)
      const areaError = validateArea(descriptor)
      if (areaError) return fail(areaError, "areaShape")
      const error = validateEffectParams(descriptor.effectParams)
      if (error) return fail(error, "effectParams")
    }
    // 载荷各自校验（effect 帧动画参数 → shared/pixel_effect.mjs；技能 effectId
    // 形状在此校验，跨条目存在性与 kind 一致性在 PUT 路由做）。
    if (width > 0 || height > 0) {
      return fail("纯描述符素材没有图片尺寸，width / height 必须保持未知", "width")
    }
    for (const key of ["render", "animation", "profile", "weapon"]) {
      if (descriptor[key] !== undefined) return fail(`纯描述符素材不支持 ${key}`, key)
    }
    if (descriptor.kind === "stage") {
      if (descriptor.effect !== undefined || descriptor.effectId !== undefined) return fail("场景不支持特效载荷", "stage")
      const message = validateStage(descriptor.stage)
      return message ? fail(message, "stage") : null
    }
    if (descriptor.kind === "effect") {
      if (descriptor.effectId !== undefined) {
        return fail("特效素材不支持 effectId（帧动画参数在 effect 载荷里）", "effectId")
      }
      const message = validatePixelEffect(descriptor.effect)
      if (message) return fail(message, "effect")
    } else {
      if (descriptor.effect !== undefined) {
        return fail("技能素材不支持 effect（技能通过 effectId 引用特效）", "effect")
      }
      if (descriptor.effectId !== undefined && descriptor.effectId !== null && descriptor.effectId !== "") {
        if (typeof descriptor.effectId !== "string" || !ASSET_ID_PATTERN.test(descriptor.effectId)) {
          return fail("effectId 必须是小写字母开头、仅含 a-z0-9_.- 且不超过 64 个字符的素材 ID", "effectId")
        }
      }
    }
    return null
  }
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
    if (width > 0 && height > 0 && width !== height * 4) {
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

// 归一化：building 缺省补 direction_mode（对齐 Godot make_descriptor）。
export function normalizeDescriptor(descriptor) {
  const normalized = { ...descriptor }
  if (descriptor.kind === "building" && !isPlainObject(normalized.render)) {
    normalized.render = { direction_mode: "four_directions" }
  } else if (descriptor.kind === "building" && normalized.render.direction_mode === undefined) {
    normalized.render = { ...normalized.render, direction_mode: "four_directions" }
  }
  // 文本素材：image 未提供时补空串，读写端形状稳定（校验层对 text 放行
  // undefined 与空串，存库层统一为显式字段，列表/详情不产生 undefined 键）。
  if (descriptor.kind === "text" && normalized.image === undefined) {
    normalized.image = ""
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
  visitUnits(document?.initialRoster, "initialRoster")
  for (const [key, group] of Object.entries(document?.difficultyUnits ?? {})) {
    for (const side of ["playerUnits", "enemyUnits"]) visitUnits(group?.[side], `difficultyUnits.${key}.${side}`)
  }
  visitUnits(document?.playerUnits, "playerUnits")
  visitUnits(document?.enemyUnits, "enemyUnits")
  visitUnits(document?.npcUnits, "npcUnits")
  if (Array.isArray(document?.reinforcements)) {
    document.reinforcements.forEach((wave, index) => {
      visitUnits(wave?.units, `reinforcements[${index}].units`)
    })
  }
}

// 收集 document 实际引用的 asset_id → 首个引用位置（发布依赖收集用，与校验同源语义）。
// dialogues 的立绘/语音是复合引用（assetId#slot），回调拿到原始值自行 splitAssetRef。
function visitDialogueReferences(document, visit) {
  if (!Array.isArray(document?.dialogues)) return
  document.dialogues.forEach((node, index) => {
    if (!isPlainObject(node)) return
    for (const key of ["left_portrait", "right_portrait", "voice"]) {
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
  visitDialogueReferences(document, (value, path) => {
    const ref = typeof value === "string" ? splitAssetRef(value) : null
    // 非法格式按原串记录：后续「素材库中不存在」暴露问题（格式错误在 validateDialogue 层把关）。
    if (ref) record(ref.assetId, path)
    else if (typeof value === "string") record(value, path)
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
  // 对话复合引用：asset 部分必须存在且为 character；#slot 还要求角色档案里已配置该槽位。
  visitDialogueReferences(document, (value, path) => {
    if (typeof value !== "string" || value === "") {
      errors.push({ path, message: "asset_id 必须是非空字符串" })
      return
    }
    const ref = splitAssetRef(value)
    if (!ref) {
      errors.push({ path, message: `对话引用 "${value}" 不是合法的角色素材或档案槽位格式` })
      return
    }
    lookup(ref.assetId, path, "character")
    if (!ref.slot) return
    const asset = assetsById.get(ref.assetId)
    if (!asset) return
    const profile = asset.profile ?? {}
    const entry = ref.slot === "avatar" ? profile.avatar
      : ref.slot === "expression" ? profile.expressions?.[ref.key]
      : profile.voices?.[ref.key]
    if (!isPlainObject(entry) || typeof entry.sha256 !== "string" || entry.sha256 === "") {
      errors.push({ path, message: `角色 "${ref.assetId}" 未上传档案槽位 ${ref.slot}${ref.key ? `:${ref.key}` : ""} 的字节` })
    }
  })

  if (document.user_assets !== undefined) {
    if (!isPlainObject(document.user_assets)) {
      errors.push({ path: "user_assets", message: "必须是对象" })
    } else {
      for (const [key, snapshot] of Object.entries(document.user_assets)) {
        const asset = assetsById.get(key)
        if (!asset) {
          errors.push({ path: `user_assets[${key}]`, message: `素材库中不存在 asset_id "${key}"` })
        } else if (asset.kind === "bgm") {
          errors.push({ path: `user_assets[${key}]`, message: "BGM 请通过 bgm 字段引用音轨 ID" })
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

// 描述符可移除槽位，但不能直接指定未上传到该素材的全局哈希。
function ownsStageTextures(document, existing) {
  return Object.entries(document.stage.textures ?? {}).every(([key, sha]) => existing?.stage?.textures?.[key] === sha)
}

export function registerAssetRoutes(
  app,
  { assetsRoot, contentRoot, projectExists, authorize = PERMIT_ALL, live, launchEffectPreview, launchStagePreview },
) {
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
    const filtered = kind ? library.assets.filter((asset) => asset.kind === kind) : library.assets
    // 渐进式加载：?limit=&offset= 分页（不传 = 全量，旧调用方兼容）；
    // 响应附 total/offset/limit/hasMore，客户端按 hasMore 续拉下一页。
    const paging = parseListPaging(request.query)
    if (paging.error) return response.status(400).json(fail(paging.error, paging.path))
    const { items, total, offset, limit, hasMore } = applyListPaging(filtered, paging)
    response.json({
      library: { ...library, assets: items },
      total,
      offset,
      limit,
      hasMore,
    })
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

      const currentLibrary = readLibrary(assetsRoot, request.params.projectId)
      const existing = currentLibrary.assets.find((asset) => asset.id === descriptor.id)
      if (descriptor.kind === "stage" && !ownsStageTextures(descriptor, existing)) {
        return response.status(409).json(fail("场景纹理已变化，请刷新或重新上传。", "stage.textures"))
      }
      if (request.get("if-none-match") === "*" && existing) {
        return response.status(412).json(fail("素材已存在，请刷新后重试。", "id"))
      }
      if (existing && (existing.kind === "bgm") !== (descriptor.kind === "bgm")) {
        return response.status(409).json(fail("BGM 与其他素材不能相互覆盖", "kind"))
      }
      // 技能关联校验：effectId 必须命中同档案的 effect 素材——先存特效再存技能
      //（非法时序直接拒绝）、不得指向其他类型（错类引用拒绝），且被引特效必须
      // 已带动画图集（空草稿不可被技能绑定），防悬空引用与空动画。
      if (descriptor.kind === "skill" && descriptor.effectId) {
        const referenced = currentLibrary.assets.find((asset) => asset.id === descriptor.effectId)
        if (!referenced) {
          return response
            .status(400)
            .json(fail(`技能引用的特效 "${descriptor.effectId}" 不存在，请先保存特效素材`, "effectId"))
        }
        if (referenced.kind !== "effect") {
          return response
            .status(400)
            .json(fail(`effectId 必须引用 effect 素材，"${descriptor.effectId}" 是 ${referenced.kind}`, "effectId"))
        }
        if (typeof referenced.effect?.pngBase64 !== "string" || referenced.effect.pngBase64 === "") {
          return response.status(400).json(
            fail(
              `技能引用的特效 "${descriptor.effectId}" 还没有动画图集（草稿），请先在特效素材上保存完整 effect 载荷`,
              "effectId",
            ),
          )
        }
      }
      // 纯描述符素材（effect/skill）与其他类型不得相互覆盖（含 effect ↔ skill 互换：
      // 特效被技能覆盖会让既有技能引用悬空）。
      if (
        existing &&
        existing.kind !== descriptor.kind &&
        (PURE_DESCRIPTOR_KINDS.includes(existing.kind) || PURE_DESCRIPTOR_KINDS.includes(descriptor.kind))
      ) {
        return response.status(409).json(fail("特效与技能是纯描述符素材，不能与其他类型素材相互覆盖", "kind"))
      }
      // 清空防悬空：被技能引用的特效不得回退成无图集草稿——技能绑定的是
      // “有动画的特效”，清空等于让既有绑定悬空；请先解除技能绑定再清空载荷。
      if (
        existing &&
        existing.kind === "effect" &&
        (descriptor.effect === undefined || descriptor.effect === null)
      ) {
        const dependents = currentLibrary.assets.filter(
          (asset) => asset.kind === "skill" && asset.effectId === existing.id,
        )
        if (dependents.length > 0) {
          return response.status(409).json(
            fail(
              `特效 "${existing.id}" 仍被 ${dependents.length} 个技能引用（${dependents.map((skill) => skill.id).join("、")}），请先解除技能绑定再清空动画载荷`,
              "effect",
            ),
          )
        }
      }
      if (descriptor.kind === "bgm" && !resolveBuiltinBgm(request.params.projectId, descriptor, contentRoot)) {
        return response.status(400).json(fail("未找到与描述符匹配的内置 BGM", "image"))
      }
      const normalized = normalizeDescriptor(descriptor)
      const { created, library } = upsertAsset(assetsRoot, request.params.projectId, normalized)
      rebuildLive(request.params.projectId)
      response.status(created ? 201 : 200).json({ asset: normalized, library })
    },
  )

  // —— POST /assets/:assetId/godot-preview：场景与特效试玩（临时快照）———————
  // 请求体 { document: 当前完整场景或特效素材描述符 }（未保存的表单也能预览）。
  // 场景直接传递描述符，特效包成临时技能库快照交给 Godot 预览启动器；快照只存在于
  // launcher 的临时目录，本路由不写任何档案数据。约定见团队记忆
  // context/testbutton（快照含合成技能 studio_preview_skill，同名时换
  // studio_preview_skill_alt）。
  app.post(
    "/api/v1/projects/:projectId/assets/:assetId/godot-preview",
    requireProject,
    permit(authorize.preview),
    descriptorJson,
    async (request, response) => {
      if (!request.is("application/json")) {
        return response.status(415).json({ error: "Content-Type 必须是 application/json。" })
      }
      const document = request.body?.document
      if (!isPlainObject(document)) {
        return response.status(400).json(fail("请求体必须是 { document: <场景或特效素材描述符> }。", "document"))
      }
      const assetId = request.params.assetId
      const existing = readLibrary(assetsRoot, request.params.projectId).assets.find(
        (candidate) => candidate.id === assetId,
      )
      if (!existing) return response.status(404).json({ error: ASSET_NOT_FOUND })
      if (!["effect", "stage"].includes(existing.kind)) {
        return response.status(400).json(fail(`只有特效或场景素材支持 Godot 预览，该素材是 ${existing.kind}。`, "kind"))
      }
      if (typeof document.id === "string" && document.id !== assetId) {
        return response.status(400).json(fail("document.id 与路径 assetId 不一致。", "id"))
      }
      if (document.kind !== existing.kind) {
        return response.status(400).json(fail(`预览的描述符必须是 ${existing.kind} 素材，收到 ${document.kind ?? "空"}。`, "kind"))
      }
      document.id = assetId
      const error = validateAssetDescriptor(document)
      if (error) return response.status(400).json(error)
      if (document.kind === "stage") {
        if (!ownsStageTextures(document, existing)) return response.status(409).json(fail("场景纹理已变化，请刷新。", "stage.textures"))
        try {
          await launchStagePreview(document)
          return response.status(204).end()
        } catch (error) {
          return response.status(503).json({ error: error.message })
        }
      }
      if (document.effect === undefined || document.effect === null) {
        return response.status(400).json(fail("特效还没有动画图集（草稿），请先填写完整 effect 载荷再预览。", "effect"))
      }
      const skillId = document.id === "studio_preview_skill" ? "studio_preview_skill_alt" : "studio_preview_skill"
      const snapshot = {
        version: 1,
        assets: [document, { id: skillId, kind: "skill", name: document.name, effectId: document.id }],
      }
      try {
        await launchEffectPreview(snapshot)
        response.status(204).end()
      } catch (error) {
        response.status(503).json({ error: error.message })
      }
    },
  )

  // —— DELETE /assets/:assetId：删除素材档案 ——————————————————————————————
  // 只删 library.json 条目；blob（内容寻址，可能被共享）与引用的资源文件不动——
  // 需要同步删文件时由前端枚举关联文件逐个调资源树 DELETE（用户勾选确认）。
  app.delete(
    "/api/v1/projects/:projectId/assets/:assetId",
    requireProject,
    permit(authorize.write),
    (request, response) => {
      const projectId = request.params.projectId
      const assetId = request.params.assetId
      const library = readLibrary(assetsRoot, projectId)
      const index = library.assets.findIndex((asset) => asset.id === assetId)
      if (index < 0) return response.status(404).json({ error: ASSET_NOT_FOUND })
      // 删除防悬空：特效被技能引用时先解除关联（技能改存未绑定草稿）再删。
      if (library.assets[index].kind === "effect") {
        const dependents = library.assets.filter(
          (asset) => asset.kind === "skill" && asset.effectId === assetId,
        )
        if (dependents.length > 0) {
          return response.status(409).json(
            fail(
              `仍有 ${dependents.length} 个技能引用该特效（${dependents.map((skill) => skill.id).join("、")}），请先解除关联再删除`,
              "effectId",
            ),
          )
        }
      }
      // 区分从未启用正式技能的旧库与用户主动清空的技能表。
      if (library.assets[index].kind === "skill" && library.assets[index].skillId) {
        library.settings = { ...library.settings, battleSkills: true }
      }
      library.assets.splice(index, 1)
      library.updated_ms = Date.now()
      saveLibrary(assetsRoot, projectId, library)
      rebuildLive(projectId)
      response.json({ deleted: true, library })
    },
  )

  app.post(
    "/api/v1/projects/:projectId/assets/:assetId/blob",
    requireProject,
    permit(authorize.write),
    express.raw({ type: BLOB_CONTENT_TYPES, limit: BLOB_BODY_LIMIT }),
    (request, response) => {
      if (!Buffer.isBuffer(request.body)) {
        return response.status(415).json({
          error: `Content-Type 必须是 ${BLOB_CONTENT_TYPES.join(" / ")}`,
          path: "header[Content-Type]",
        })
      }
      const { projectId, assetId } = request.params
      const library = readLibrary(assetsRoot, projectId)
      const index = library.assets.findIndex((candidate) => candidate.id === assetId)
      if (index < 0) return response.status(404).json({ error: ASSET_NOT_FOUND })

      const contentType = (request.get("content-type") ?? "").split(";")[0].trim().toLowerCase()
      const isTextUpload = TEXT_TYPES.includes(contentType)
      const asset = library.assets[index]
      if (asset.kind === "bgm") return response.status(415).json(fail("内置 BGM 不支持上传替换", "kind"))
      if (PURE_DESCRIPTOR_KINDS.includes(asset.kind)) {
        return response
          .status(415)
          .json(fail("纯描述符素材动画字节内嵌在描述符里，不支持上传字节", "kind"))
      }
      const previousSha256 = request.get("x-asset-previous-sha256")
      if (previousSha256 !== undefined && previousSha256 !== (asset.sha256 || "")) {
        return response.status(412).json(fail("素材字节已被更新，请刷新后重试。", "sha256"))
      }
      if (isTextUpload && asset.kind !== "text") {
        return response.status(415).json({
          error: "文本 Content-Type 只能上传到 text 素材",
          path: "header[Content-Type]",
        })
      }
      if (!isTextUpload && asset.kind === "text") {
        return response.status(415).json({
          error: "文本素材只能上传文本文件（text/plain / text/markdown）",
          path: "header[Content-Type]",
        })
      }

      let probed
      if (isTextUpload) {
        // 文本字节：必须能按 UTF-8 无误解码；尺寸未知，format 标注为 txt / markdown。
        if (request.body.length > MAX_TEXT_BYTES) {
          return response.status(413).json({
            error: `文本文件超出 ${MAX_TEXT_BYTES} 字节（1 MiB）上限`,
            path: "body",
          })
        }
        let decoded
        try {
          decoded = new TextDecoder("utf-8", { fatal: true }).decode(request.body)
        } catch {
          return response.status(415).json({ error: "文本文件必须是 UTF-8 编码", path: "body" })
        }
        if (decoded.includes("\u0000")) {
          return response.status(415).json({ error: "文本文件包含 NUL 字符", path: "body" })
        }
        probed = { width: 0, height: 0, format: contentType === "text/markdown" ? "markdown" : "txt" }
      } else {
        probed = probeImage(request.body)
        if (probed.error) return response.status(415).json({ error: probed.error, path: "body" })
        if (probed.width > MAX_SIDE_PIXELS || probed.height > MAX_SIDE_PIXELS) {
          return response.status(422).json({
            error: `图片尺寸 ${probed.width} × ${probed.height} 超出 ${MAX_SIDE_PIXELS} 上限`,
            path: "width",
          })
        }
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
      const thumbnail = isTextUpload
        ? { status: "skipped", reason: "text" }
        : ensureThumbnail(assetsRoot, sha256, request.body)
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
    if (asset.kind === "bgm") {
      const file = resolveBuiltinBgm(request.params.projectId, asset, contentRoot)
      if (!file) return response.status(404).json({ error: "找不到对应的内置 BGM。" })
      return response.type("audio/mpeg").set("ETag", `"${asset.sha256}"`).set("Cache-Control", "private, no-cache").sendFile(file)
    }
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
      if (asset.kind === "bgm") return response.status(404).json({ error: "BGM 没有图片缩略图。" })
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

  // ---- 角色档案子资源：头像 / 表情 / 语音的字节上传与读取 ----------------------
  // 上传成功即把 sha256/bytes/尺寸（或 mime）写进描述符对应条目并整体重校验入库；
  // 读取端点与主图 blob 同语义（ETag = 条目 sha256，内容寻址共用 blobs/ 存储）。

  const profileRaw = express.raw({ type: [...IMAGE_TYPES, ...AUDIO_TYPES], limit: BLOB_BODY_LIMIT })

  const profileSlotKey = (slotKind, request) => {
    if (slotKind === "avatar" || slotKind === "turnaround") return { key: null }
    const key = request.params.key
    if (typeof key !== "string" || !ASSET_ID_PATTERN.test(key)) {
      return {
        error: {
          error: `档案键 ${key} 必须是小写字母开头、仅含 a-z0-9_.- 且不超过 64 个字符`,
          path: "key",
        },
      }
    }
    return { key }
  }

  const handleProfileUpload = (slotKind, media) => (request, response) => {
    const allowedTypes = media === "audio" ? AUDIO_TYPES : IMAGE_TYPES
    if (!Buffer.isBuffer(request.body)) {
      return response.status(415).json({
        error: `Content-Type 必须是 ${allowedTypes.join(" / ")}`,
        path: "header[Content-Type]",
      })
    }
    const slot = profileSlotKey(slotKind, request)
    if (slot.error) return response.status(400).json(slot.error)
    const key = slot.key ?? null

    const { projectId, assetId } = request.params
    const library = readLibrary(assetsRoot, projectId)
    const index = library.assets.findIndex((candidate) => candidate.id === assetId)
    if (index < 0) return response.status(404).json({ error: ASSET_NOT_FOUND })
    if (library.assets[index].kind !== "character") {
      return response.status(400).json({ error: "只有角色素材支持角色档案（profile）。", path: "kind" })
    }

    let probed
    if (media === "audio") {
      probed = probeAudio(request.body)
      if (probed.error) return response.status(415).json({ error: probed.error, path: "body" })
    } else {
      probed = probeImage(request.body)
      if (probed.error) return response.status(415).json({ error: probed.error, path: "body" })
      if (probed.width > MAX_SIDE_PIXELS || probed.height > MAX_SIDE_PIXELS) {
        return response.status(422).json({
          error: `图片尺寸 ${probed.width} × ${probed.height} 超出 ${MAX_SIDE_PIXELS} 上限`,
          path: "width",
        })
      }
    }

    const sha256 = createHash("sha256").update(request.body).digest("hex")
    const expected = request.get("x-asset-sha256")
    if (expected !== undefined && expected !== sha256) {
      return response.status(422).json({
        error: "字节校验和与 X-Asset-SHA256 不符",
        path: "header[X-Asset-SHA256]",
      })
    }

    // 保留既有 label / image（或旧 mime），只覆盖字节相关字段。
    const previous = profileEntry(library.assets[index], slotKind, key) ?? {}
    const entry = { ...previous, sha256, bytes: request.body.length }
    if (media === "audio") {
      entry.mime = probed.mime
    } else {
      entry.width = probed.width
      entry.height = probed.height
    }
    const descriptor = withProfileEntry(library.assets[index], slotKind, key, entry)
    const error = validateAssetDescriptor(descriptor)
    if (error) {
      return response
        .status(422)
        .json({ ...error, error: `${error.error}（描述符保持上传前状态）` })
    }

    storeBlob(assetsRoot, sha256, request.body)
    // 图片入库即生成缩略图（PNG 超阈值才生成；音频跳过）。
    const thumbnail = media === "audio" ? { status: "skipped" } : ensureThumbnail(assetsRoot, sha256, request.body)
    library.assets[index] = descriptor
    library.updated_ms = Date.now()
    saveLibrary(assetsRoot, projectId, library)
    rebuildLive(projectId)
    response.json({ asset: descriptor, format: probed.format, thumbnail: thumbnail.status })
  }

  const handleProfileDownload = (slotKind) => (request, response) => {
    const slot = profileSlotKey(slotKind, request)
    if (slot.error) return response.status(400).json(slot.error)
    const key = slot.key ?? null

    const asset = readLibrary(assetsRoot, request.params.projectId).assets.find(
      (candidate) => candidate.id === request.params.assetId,
    )
    if (!asset) return response.status(404).json({ error: ASSET_NOT_FOUND })
    if (asset.kind !== "character") {
      return response.status(400).json({ error: "只有角色素材支持角色档案（profile）。", path: "kind" })
    }
    const entry = profileEntry(asset, slotKind, key)
    if (!entry || !entry.sha256) {
      return response.status(409).json({ error: "该档案条目尚未上传字节。", path: "profile" })
    }
    const path = blobPath(assetsRoot, entry.sha256)
    if (!SHA256_PATTERN.test(entry.sha256) || !existsSync(path)) {
      return response.status(404).json({ error: "档案字节文件缺失。", path: "profile" })
    }
    response
      .set("ETag", `"${entry.sha256}"`)
      .set("Cache-Control", "private, max-age=0, must-revalidate")
      // 音频条目带 mime（上传时魔数探测写入）；图像条目同主图回退通用类型
      //（前端经 blob URL 消费，渲染不依赖 content-type）。
      .set("Content-Type", entry.mime ?? "application/octet-stream")
      .send(readFileSync(path))
  }

  for (const [route, slotKind, media] of [
    ["avatar/blob", "avatar", "image"],
    ["turnaround/blob", "turnaround", "image"],
    ["expressions/:key/blob", "expression", "image"],
    ["voices/:key/blob", "voice", "audio"],
  ]) {
    const base = `/api/v1/projects/:projectId/assets/:assetId/profile/${route}`
    app.post(base, requireProject, permit(authorize.write), profileRaw, handleProfileUpload(slotKind, media))
    app.get(base, requireProject, permit(authorize.preview), handleProfileDownload(slotKind))
  }

  const normalMapRaw = express.raw({ type: ["image/png"], limit: BLOB_BODY_LIMIT })
  const texturePath = "/api/v1/projects/:projectId/assets/:assetId/stage/:slot"
  const stageTexture = (request, response, next) => {
    const { projectId, assetId, slot } = request.params
    if (!STAGE_TEXTURES.includes(slot)) return response.status(400).json(fail("未知场景纹理", "slot"))
    const asset = readLibrary(assetsRoot, projectId).assets.find(item => item.id === assetId && item.kind === "stage")
    if (!asset) return response.status(404).json({ error: ASSET_NOT_FOUND })
    response.locals.asset = asset
    next()
  }
  app.post(texturePath, requireProject, permit(authorize.write),
    express.raw({ type: ["image/png", "image/jpeg", "image/webp"], limit: BLOB_BODY_LIMIT }),
    stageTexture, (request, response) => {
      const { projectId, slot } = request.params
      const asset = response.locals.asset
      const bytes = request.body
      const image = Buffer.isBuffer(bytes) && bytes.length >= 30 && probeImage(bytes)
      if (!image || !["png", "jpeg", "webp"].includes(image.format) ||
          image.width < 1 || image.height < 1 || Math.max(image.width, image.height) > MAX_SIDE_PIXELS) {
        return response.status(415).json(fail("请上传有效的 PNG、JPEG 或 WebP，单边不超过 8192 像素。", "body"))
      }
      const previous = request.get("x-asset-previous-sha256")
      if (previous !== undefined && previous !== (asset.stage.textures?.[slot] ?? "")) {
        return response.status(412).json(fail("纹理已更新，请刷新。", "slot"))
      }
      const sha = createHash("sha256").update(bytes).digest("hex")
      storeBlob(assetsRoot, sha, bytes)
      asset.stage.textures = { ...asset.stage.textures, [slot]: sha }
      upsertAsset(assetsRoot, projectId, asset)
      rebuildLive(projectId)
      response.json({ asset })
    })
  app.get(texturePath, requireProject, permit(authorize.preview), stageTexture, (request, response) => {
    const sha = response.locals.asset.stage.textures?.[request.params.slot]
    if (!SHA256_PATTERN.test(sha) || !existsSync(blobPath(assetsRoot, sha))) {
      return response.status(404).json({ error: "场景纹理不存在。" })
    }
    const bytes = readFileSync(blobPath(assetsRoot, sha))
    response.set("Cache-Control", "private, no-cache").set("ETag", `"${sha}"`)
      .type(`image/${probeImage(bytes).format}`).send(bytes)
  })

  const normalMapPath = "/api/v1/projects/:projectId/assets/:assetId/normal-map/blob"

  app.post(
    normalMapPath,
    requireProject,
    permit(authorize.write),
    normalMapRaw,
    (request, response) => {
      if (!Buffer.isBuffer(request.body)) {
        return response.status(415).json({ error: "法线贴图必须使用 image/png。", path: "header[Content-Type]" })
      }
      const { projectId, assetId } = request.params
      const library = readLibrary(assetsRoot, projectId)
      const index = library.assets.findIndex((candidate) => candidate.id === assetId)
      if (index < 0) return response.status(404).json({ error: ASSET_NOT_FOUND })
      const asset = library.assets[index]
      if (!["character", "building"].includes(asset.kind)) {
        return response.status(400).json({ error: "只有角色和建筑素材支持法线贴图。", path: "kind" })
      }
      const previousSha256 = request.get("x-asset-previous-sha256")
      if (previousSha256 !== undefined && previousSha256 !== (asset.normal_map?.sha256 ?? "")) {
        return response.status(412).json(fail("法线贴图已被更新，请刷新后重试。", "normal_map.sha256"))
      }
      const probed = probeImage(request.body)
      if (probed.error || probed.format !== "png") {
        return response.status(415).json({ error: probed.error ?? "法线贴图必须是 PNG。", path: "body" })
      }
      if (probed.width > MAX_SIDE_PIXELS || probed.height > MAX_SIDE_PIXELS) {
        return response.status(422).json({ error: `法线贴图尺寸超出 ${MAX_SIDE_PIXELS} 上限`, path: "normal_map.width" })
      }
      if (probed.width !== asset.width || probed.height !== asset.height) {
        return response.status(422).json({
          error: `法线贴图尺寸 ${probed.width} × ${probed.height} 必须与主图 ${asset.width} × ${asset.height} 完全一致。`,
          path: "normal_map.width",
        })
      }
      const sha256 = createHash("sha256").update(request.body).digest("hex")
      const expected = request.get("x-asset-sha256")
      if (expected !== undefined && expected !== sha256) {
        return response.status(422).json({ error: "字节校验和与 X-Asset-SHA256 不符", path: "header[X-Asset-SHA256]" })
      }
      const normal_map = {
        sha256,
        bytes: request.body.length,
        width: probed.width,
        height: probed.height,
        mime: "image/png",
      }
      const descriptor = { ...asset, normal_map }
      const error = validateAssetDescriptor(descriptor)
      if (error) {
        return response.status(422).json({ ...error, error: `${error.error}（描述符保持上传前状态）` })
      }
      storeBlob(assetsRoot, sha256, request.body)
      library.assets[index] = descriptor
      library.updated_ms = Date.now()
      saveLibrary(assetsRoot, projectId, library)
      rebuildLive(projectId)
      response.json({ asset: descriptor, format: probed.format })
    },
  )

  app.get(normalMapPath, requireProject, permit(authorize.preview), (request, response) => {
    const asset = readLibrary(assetsRoot, request.params.projectId).assets.find(
      (candidate) => candidate.id === request.params.assetId,
    )
    if (!asset) return response.status(404).json({ error: ASSET_NOT_FOUND })
    if (!["character", "building"].includes(asset.kind)) {
      return response.status(400).json({ error: "只有角色和建筑素材支持法线贴图。", path: "kind" })
    }
    const normal = asset.normal_map
    if (!normal || !normal.sha256) {
      return response.status(409).json({ error: "素材尚未上传法线贴图。", path: "normal_map" })
    }
    const path = blobPath(assetsRoot, normal.sha256)
    if (!SHA256_PATTERN.test(normal.sha256) || !existsSync(path)) {
      return response.status(404).json({ error: "法线贴图字节文件缺失。", path: "normal_map.sha256" })
    }
    response
      .set("ETag", `"${normal.sha256}"`)
      .set("Cache-Control", "private, max-age=0, must-revalidate")
      .set("Content-Type", normal.mime ?? "image/png")
      .send(readFileSync(path))
  })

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
