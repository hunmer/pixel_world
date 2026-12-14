/**
 * descriptor.mjs 的类型声明（模式同 features/maps/regionOps.d.mts：
 * tsc 经本声明认类型，Node --test 直接执行 .mjs）。
 * 传输形状对齐 server/assets.mjs 的描述符合同（源头 scripts/assets/user_asset_catalog.gd）。
 */

export type CreatableAssetKind =
  | "terrain"
  | "plant"
  | "building"
  | "character"
  | "weapon"
  | "text"
  | "effect"
  | "skill"
  | "dialogue_background"
  | "stage"
export type AssetKind = CreatableAssetKind | "bgm"

/** 特效帧动画载荷（shared/pixel_effect.mjs 的 web 侧别名；字段合同见该模块）。 */
export type PixelEffectField = {
  events?: import("../../../shared/pixel_effect.mjs").PixelEffect["events"]
  audio?: import("../../../shared/pixel_effect.mjs").PixelEffect["audio"]
  version: 1
  frameWidth: number
  frameHeight: number
  columns: number
  frameCount: number
  fps: number
  pivotX: number
  pivotY: number
  pngBase64?: string
  gifBase64?: string
  source?: string
  [key: string]: unknown
}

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
  footprint?: { w: number; h: number; cells?: [number, number][] }
  ground_width_px?: number
  interior?: Record<string, unknown>
  direction_mode?: string
  shadow_mode?: "footprint" | "alpha"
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

// ---- 角色档案对话组（profile.dialogues）：NPC 气泡对话 ----

/** 触发条件类型：level = 最近一次成功出征的关卡 id；map = 地图正文 id（非档案 UUID）。 */
export type DialogueConditionType = "level" | "map"

export interface AssetDialogueCondition {
  type: DialogueConditionType
  value: string
}

/** 单条有序消息：senderId 空串 = 本人，其余为角色素材 ID（运行时缺席则跳过该句）。 */
export interface AssetDialogueMessage {
  senderId: string
  text: string
}

/** 对话组：id 本素材内唯一且创建后稳定（改名只动 name）；条件全满足才播放，空条件不限。 */
export interface AssetDialogue {
  id: string
  name: string
  conditions: AssetDialogueCondition[]
  messages: AssetDialogueMessage[]
}

export interface AssetProfile {
  avatar?: AssetProfileImageEntry | null
  turnaround?: AssetProfileImageEntry | null
  expressions?: Record<string, AssetProfileImageEntry> | null
  voices?: Record<string, AssetProfileAudioEntry> | null
  /** NPC 气泡对话组（对话编辑页维护；空组列表应省略该键）。 */
  dialogues?: AssetDialogue[]
  [key: string]: unknown
}

export interface AssetDescriptor {
  id: string
  kind: AssetKind
  name: string
  /** 文本素材可省略。内置 BGM 固定为 res://assets/audio/bgm/<id>.mp3。 */
  image?: string
  /** 仅 kind=text：剧本 / 设定文档分类，必填。 */
  category?: TextCategory
  /** 仅 kind=skill：绑定的特效素材 ID（同档案内，可省略 = 未绑定）。 */
  effectId?: string
  iconId?: string
  skillId?: string
  condition?: { kind: string; turns: number; amount?: number; maxStacks?: number }
  onHit?: {
    drainPercent?: number
    knockback?: number
    status?: { stat: string; value: number; turns: number }
  }
  professionIds?: string[]
  desc?: string
  type?: string
  targetType?: string
  element?: string
  range?: number[]
  power?: number
  mpCost?: number
  cooldown?: number
  hitBonus?: number
  stat?: string
  buffValue?: number
  buffTurns?: number
  areaShape?: string
  areaRadius?: number
  effectParams?: { color?: string; particleDensity?: number; boardScale?: number }
  /** 仅 kind=effect：帧动画载荷（可省略 = 草稿）。 */
  stage?: import("../../../shared/stages.mjs").StageConfig
  effect?: PixelEffectField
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
export const CREATABLE_ASSET_KINDS: CreatableAssetKind[]
export const PURE_DESCRIPTOR_KINDS: AssetKind[]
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
export function bgmMediaPath(asset: AssetDescriptor): string | null
export function validateAssetDescriptor(descriptor: unknown): DescriptorError | null
/** 动画 JSON 导入容错解包：裸 effect 载荷或 {effect:{...}} 包裹，其余原样返回。 */
export function unwrapPixelEffectImport(value: unknown): unknown
export function validateProfile(descriptor: unknown): DescriptorError | null
export function slugifyAssetId(name: string): string
export function defaultDescriptor(input: { skillType?: string; id: string; kind: CreatableAssetKind; name: string; image?: string; category?: TextCategory }): AssetDescriptor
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
  footprint: { w: number; h: number; cells?: [number, number][] }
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

// ---- 角色档案对话组（profile.dialogues）：表单往返 ----

export declare const DIALOGUE_CONDITION_TYPES: DialogueConditionType[]
export declare const DIALOGUE_CONDITION_LABELS: { [type: string]: string }
export declare const MAX_DIALOGUE_GROUPS: number
export declare const MAX_DIALOGUE_CONDITIONS: number
export declare const MAX_DIALOGUE_MESSAGES: number
export declare const MAX_DIALOGUE_TEXT_CHARS: number

export function validateProfileDialogues(
  dialogues: unknown,
  basePath?: string,
): DescriptorError | null

/** 描述符 dialogues → 表单模型（防御性归一，缺字段补默认）。 */
export function dialoguesToForm(dialogues: unknown): AssetDialogue[]

/** 对话表单 → 描述符值：校验失败带 error/path；空数组返回 dialogues: undefined（删键）。 */
export function dialoguesFromForm(
  groups: unknown,
): { error?: string; path?: string; dialogues?: AssetDialogue[] }
