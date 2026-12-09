// previews/shared.ts — 预览组件共享契约：像素画渲染常量与统一 props。
import type { AssetDescriptor } from "../descriptor.mjs"

/** 像素画渲染：禁用浏览器平滑插值（对齐 Godot 最近邻采样）。 */
export const PIXELATED = { imageRendering: "pixelated" } as const

export interface AssetPreviewProps {
  form: AssetDescriptor
  blobUrl: string
  hasImage: boolean
}
