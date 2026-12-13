/**
 * descriptor.mjs 的类型声明（模式同 features/maps/regionOps.d.mts：
 * tsc 经本声明认类型，Node --test 直接执行 .mjs）。
 * 传输形状对齐 server/assets.mjs 的描述符合同（源头 scripts/assets/user_asset_catalog.gd）。
 */

export type AssetKind = "terrain" | "plant" | "building" | "character" | "weapon" | "text"

/** 文本素材分类：script = 剧本，setting = 设定文档。 */
export type TextCategory = "script" | "setting"

export interface RenderCrop {
  x: number
  y: number
  w: number
  h: number
}

export interface AssetRender {
  mode?: "full" | "crop"
  crop?: RenderCrop | null
  pivot_space?: "content" | "frame"
  pivot?: { x: number; y: number }
  scale?: number
  footprint?: { w: number; h: number }
  ground_width_px?: number
  interior?: Record<string, unknown>
  direction_mode?: string
  [key: string]: unknown
}

export interface AssetAnimation {
  frame_width: number
  frame_height: number
  [key: string]: unknown
}

export interface AssetNormalMap {
  sha256: string
  bytes: number
  width: number
  height: number
  mime?: "image/png"
  source?: string
}

// ---- 角色档案（profile）：头像 / 表情集 / 语音集 ----

export interface AssetProfileImageEntry {
  image?: string
  label?: string
  sha256?: string
  bytes?: number
  width?: number
  height?: number
  [key: string]: unknown
}

export interface AssetProfileAudioEntry {
  image?: string
  label?: string
  mime?: string
  sha256?: string
  bytes?: number
  [key: string]: unknown
}

export interface AssetProfile {
  avatar?: AssetProfileImageEntry | null
  turnaround?: AssetProfileImageEntry | null
  expressions?: Record<string, AssetProfileImageEntry> | null
  voices?: Record<string, AssetProfileAudioEntry> | null
  [key: string]: unknown
}

export interface AssetDescriptor {
  id: string
  kind: AssetKind
  name: string
  /** 文本素材可省略（无来源图）；提供时仍必须是非空字符串。 */
  image?: string
  /** 仅 kind=text：剧本 / 设定文档分类，必填。 */
  category?: TextCategory
  tags?: string[]
  sha256?: string
  bytes?: number
  width?: number
  height?: number
  render?: AssetRender
  animation?: AssetAnimation
  normal_map?: AssetNormalMap
  profile?: AssetProfile
  [key: string]: unknown
}

export interface AssetLibrary {
  version?: number
  updated_ms?: number
  settings?: Record<string, unknown>
  assets: AssetDescriptor[]
}

/** 校验失败：error 是中文消息，path 定位字段；服务端同形。 */
export interface DescriptorError {
  error: string
  path: string
}

export type PrecheckFile = {
  type?: string
  size?: number
}

export const ASSET_KINDS: AssetKind[]
export const KIND_LABELS: Record<AssetKind, string>
export const IMAGE_TYPES: string[]
export const MAX_IMAGE_BYTES: number
export const MAX_SIDE_PIXELS: number
export const TEXT_TYPES: string[]
export const TEXT_EXTENSIONS: string[]
export const MAX_TEXT_BYTES: number
export const TEXT_CATEGORIES: TextCategory[]
export const TEXT_CATEGORY_LABELS: Record<TextCategory, string>
export const AUDIO_TYPES: string[]
export const MAX_AUDIO_BYTES: number
export const MAX_PROFILE_ENTRIES: number
export const MAX_PROFILE_LABEL_CHARS: number

/** 由 mime 或文件名推断文本 Content-Type；非文本文件返回 null。 */
export function textContentType(file: PrecheckFile & { name?: string }): string | null

/** 上传对话框的文本文件判定：浏览器对 .md 常报空 mime，按扩展名兜底。 */
export function isTextFile(file: PrecheckFile & { name?: string }): boolean

export function validateAssetId(id: unknown): string | null
export function validateAssetDescriptor(descriptor: unknown): DescriptorError | null
export function validateProfile(descriptor: unknown): DescriptorError | null
export function slugifyAssetId(name: string): string
export function defaultDescriptor(input: { id: string; kind: AssetKind; name: string; image?: string; category?: TextCategory }): AssetDescriptor
export function precheckProfileUpload(input: { file: PrecheckFile; width: number; height: number; audio?: boolean }): DescriptorError | null

export type ProfileSlotKind = "avatar" | "turnaround" | "expression" | "voice"

export const PROFILE_SLOT_KINDS: ProfileSlotKind[]

export function profileSlotId(slotKind: ProfileSlotKind, key?: string | null): string | null

export interface ParsedProfileSlot {
  slotKind: ProfileSlotKind
  key: string | null
}

export function parseProfileSlotId(slotId: string): ParsedProfileSlot | null

export function profileEntryOf(
  descriptor: AssetDescriptor | null | undefined,
  slotKind: ProfileSlotKind,
  key: string | null,
): AssetProfileImageEntry | AssetProfileAudioEntry | undefined

export interface EffectiveRender {
  mode: "full" | "crop"
  pivotSpace: "content" | "frame"
  pivot: { x: number; y: number }
  scale: number
  groundWidthPx: number | null
  interior: Record<string, unknown> | null
  footprint: { w: number; h: number }
  directionMode?: string
  crop?: RenderCrop
}

export function effectiveRender(descriptor: AssetDescriptor): EffectiveRender
export function spritePosition(index: number, count: number): string

export interface FrameStyle {
  backgroundSize: string
  backgroundPosition: string
  backgroundRepeat: string
}

export function buildingFrameStyle(direction: number): FrameStyle

export interface FrameGrid {
  cols: number
  rows: number
  frameWidth: number
  frameHeight: number
}

export function frameGrid(descriptor: AssetDescriptor): FrameGrid | null
export function characterFrameStyle(descriptor: AssetDescriptor, col: number, row: number): FrameStyle
export function footprintAfterRotation(footprint: { w?: number; h?: number } | null | undefined, rotation: number): { w: number; h: number }
export function mergeAfterUpload(form: AssetDescriptor, serverAsset: AssetDescriptor): AssetDescriptor
export function mergeProfileAfterUpload(
  form: AssetDescriptor,
  serverAsset: AssetDescriptor,
  slotKind: ProfileSlotKind,
  key: string | null,
): AssetDescriptor
export function describeImage(descriptor: AssetDescriptor): string
export function formatBytes(bytes: number): string
export function precheckUpload(input: { file: PrecheckFile; width: number; height: number; descriptor: AssetDescriptor }): DescriptorError | null

// ---- 角色动作帧（animation.actions，P5）----
export declare const UNIT_ACTION_POSES: string[]
export declare const ACTION_POSE_LABELS: { [pose: string]: string }
export declare const ACTION_FPS_DEFAULT: number
export declare const ACTION_FPS_MIN: number
export declare const ACTION_FPS_MAX: number

export interface ActionPoseForm {
  framesText: string
  fps: number
}

export interface ActionDecl {
  frames: number[]
  fps: number
}

export interface DescriptorErrorWithPath {
  error: string
  path: string
}

export function validateAnimationActions(
  animation: { [key: string]: unknown } | undefined | null,
  frameCount: number,
): DescriptorErrorWithPath | null

export function animationActionsToForm(
  animation: { [key: string]: unknown } | undefined | null,
): { [pose: string]: ActionPoseForm }

export function parseActionFrames(framesText: string): { frames: number[] | null; error?: string }

export function animationActionsFromForm(
  form: { [pose: string]: ActionPoseForm } | null | undefined,
  frameCount: number,
): { actions?: { [pose: string]: ActionDecl }; error?: string; path?: string }

export function normalizeAnimationActions(
  animation: { [key: string]: unknown } | undefined | null,
  frameCount: number,
): { [pose: string]: ActionDecl }
