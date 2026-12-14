// pixel_effect.d.mts — 特效帧动画载荷合同的 TypeScript 面向（web 编辑器消费）。
// effect 载荷整体可省略（草稿）；pngBase64 / gifBase64 / source 未嵌入时省略字段。
export type PixelEffect = {
  events?: { type: "damage" | "heal" | "status"; frame: number }[]
  audio?: { format: "wav" | "mp3"; frame: number; base64: string }
  version: 1
  /** 帧宽（像素），1..512。 */
  frameWidth: number
  /** 帧高（像素），1..512。 */
  frameHeight: number
  /** atlas 列数，1..frameCount。 */
  columns: number
  /** 帧数，1..240。 */
  frameCount: number
  /** 播放帧率，1..60（允许小数）。 */
  fps: number
  /** 帧内像素锚点 X，0..frameWidth（允许边界）。 */
  pivotX: number
  /** 帧内像素锚点 Y，0..frameHeight（允许边界）。 */
  pivotY: number
  /** 无前缀透明 PNG atlas（载荷存在时必填），横向优先：宽 = columns × frameWidth。 */
  pngBase64: string
  /** 无前缀动图缩略图。 */
  gifBase64?: string
  /** pixelfx 相对 id（出处标注，1..256 字符）。 */
  source?: string
}
/** 校验特效载荷；合法返回 null，非法返回中文错误信息。effect 省略/null = 草稿，放行。 */
export function validatePixelEffect(effect: unknown): string | null
export const PIXEL_EFFECT_VERSION: 1
export const MAX_FRAME_SIDE: 512
export const MAX_FRAME_COUNT: 240
export const MAX_FPS: 60
export const MAX_ATLAS_SIDE: 4096
export const MAX_ATLAS_AREA: 8388608
/** pngBase64 + gifBase64 + audio.base64 总字符预算（描述符需 < 480KiB）。 */
export const MAX_EMBEDDED_BASE64_CHARS: 491520

export function validateEffectParams(params: unknown): string | null
