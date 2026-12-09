// useScanMedia.ts — 媒体元数据重扫（素材卡片右键菜单）：pending/错误在渲染层，
// API 与局部刷新在 useResourceManager.scanMedia（图片服务端字节探测，音视频
// 服务端 ffprobe 解析）。
import { useCallback, useState } from "react"
import type { ResourceFileNode } from "../resourceApi.mjs"
import { errorText } from "./utils"

/** 包装 scanMedia：叠加 busy/错误状态（错误聚合进详情面板，供调用方转发）。 */
export function useScanMedia(scanMedia: (path: string) => Promise<void>) {
  const [scanBusy, setScanBusy] = useState(false)
  const [scanError, setScanError] = useState("")
  const runScanMedia = useCallback(
    async (file: ResourceFileNode) => {
      setScanBusy(true)
      setScanError("")
      try {
        await scanMedia(file.path)
      } catch (caught) {
        setScanError(errorText(caught))
      } finally {
        setScanBusy(false)
      }
    },
    [scanMedia],
  )
  return { scanBusy, scanError, runScanMedia }
}
