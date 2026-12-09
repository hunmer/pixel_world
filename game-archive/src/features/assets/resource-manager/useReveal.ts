// useReveal.ts — 定位到系统资源管理器（目录树 + 素材卡片菜单共用）：后端拉起
// explorer/Finder，失败（后端异常/路径已消失）用 alert 直报——一次性动作，
// 无内联状态可挂靠。
import { useCallback } from "react"
import { revealResource } from "../resourceApi.mjs"
import { errorText } from "./utils"

export function useReveal(projectId: string) {
  return useCallback(
    async (path: string) => {
      try {
        await revealResource(projectId, path)
      } catch (caught) {
        window.alert(`定位失败：${errorText(caught)}`)
      }
    },
    [projectId],
  )
}
