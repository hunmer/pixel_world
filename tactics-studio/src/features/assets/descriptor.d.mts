/**
 * descriptor.mjs 的类型声明（模式同 features/maps/regionOps.d.mts：
 * tsc 经本声明认类型，Node --test 直接执行 .mjs）。
 * 传输形状对齐 server/assets.mjs 的描述符合同（源头 scripts/assets/user_asset_catalog.gd）。
 */

export type AssetKind = "terrain" | "plant" | "building" | "character"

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

export interface AssetDescriptor {
  id: string
  kind: AssetKind
  name: string
  image: string
  tags?: string[]
  sha256?: string
  bytes?: number
  width?: number
  height?: number
  render?: AssetRender
  animation?: AssetAnimation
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

export function validateAssetId(id: unknown): string | null
export function validateAssetDescriptor(descriptor: unknown): DescriptorError | null
export function slugifyAssetId(name: string): string
export function defaultDescriptor(input: { id: string; kind: AssetKind; name: string; image: string }): AssetDescriptor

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
