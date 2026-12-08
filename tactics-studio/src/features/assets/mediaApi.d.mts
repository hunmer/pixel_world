/**
 * mediaApi.mjs 的类型声明（模式同 api.d.mts：tsc 经本声明认类型，
 * Node --test 直接执行 .mjs，组件经本模块消费）。
 */
export interface BuiltinMediaEntry {
  /** 相对内容根的 POSIX 路径（同时是字节端点的寻址键）。 */
  path: string
  /** 文件名（含后缀）。 */
  name: string
  sha256: string
  bytes: number
  mime: string
  category: string
  group: string
}

export interface BuiltinMediaDirectory {
  version: number
  categories: Record<string, string>
  files: BuiltinMediaEntry[]
}

/** 音频波形峰值数据（服务端 ffmpeg 提取，内容寻址缓存）。 */
export interface AudioWaveformData {
  version: number
  /** 每桶 |sample| 峰值（0..1，3 位小数）；桶数随时长 1..256。 */
  peaks: number[]
  /** 音频总时长（毫秒，8kHz 采样率推算）。 */
  durationMs: number
}

export function listBuiltinMedia(projectId: string): Promise<BuiltinMediaDirectory>
export function builtinMediaFileUrl(projectId: string, path: string, sha256?: string): string
export function builtinMediaThumbnailUrl(projectId: string, path: string, sha256?: string): string
export function fetchAudioWaveform(projectId: string, path: string, sha256?: string): Promise<AudioWaveformData>
