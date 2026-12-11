// useExitGuards.ts — 工作区退出守卫：脏地图时「返回列表 / 返回总览 / 切换
// 全局工作区标签」都先过确认对话框（ConfirmDialog 统一呈现）；页签关闭用
// beforeunload 拦截。registerExitGuard 向 App 注册守卫通道：每次渲染刷新闭包
// （挂载时不传 deps，与原实现一致），确认后由 App 放行目标视图切换；例外是
// target "maps"（面包屑「战旗地图编辑器」），就地转 goToList 返回地图列表。
import { useEffect, type Dispatch, type SetStateAction } from "react"
import type { ConfirmConfig } from "./dialogs"

export interface ExitGuardsOptions {
  dirty: boolean
  closeMap: () => void
  onExit: () => void
  onExitTo?: (target: string) => void
  registerExitGuard?: (guard: ((next: string) => void) | null) => void
  setConfirm: Dispatch<SetStateAction<ConfirmConfig | null>>
}

export function useExitGuards({ dirty, closeMap, onExit, onExitTo, registerExitGuard, setConfirm }: ExitGuardsOptions) {
  // 有未保存修改时拦截关闭页签。
  useEffect(() => {
    if (!dirty) return
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => window.removeEventListener("beforeunload", onBeforeUnload)
  }, [dirty])

  function goToList() {
    if (dirty) {
      setConfirm({
        title: "放弃未保存的修改？",
        description: "返回列表将丢失未保存的本地修改（可先另存为新地图）。",
        confirmLabel: "放弃修改并返回",
        destructive: true,
        onConfirm: () => {
          closeMap()
        },
      })
      return
    }
    closeMap()
  }

  function exitToOverview() {
    if (dirty) {
      setConfirm({
        title: "放弃未保存的修改？",
        description: "返回总览将丢失未保存的本地修改（可先另存为新地图）。",
        confirmLabel: "放弃修改并返回总览",
        destructive: true,
        onConfirm: onExit,
      })
      return
    }
    onExit()
  }

  // 全局工作区标签的退出请求：与「返回总览」共用同一脏地图确认，确认后交给 App 切换视图。
  // 例外：target "maps" 是 App 层面包屑「战旗地图编辑器」的地图工作区内返回（见 App.tsx
  // exitMapEditor），语义是「返回地图列表」——必须走 goToList 通道（closeMap 清
  // route.mapId 回列表）。纯视图导航不行：canonicalRoute 在 maps 视图保留 mapId，
  // navigate({ view: "maps" }) 是等价路由 no-op，离不开编辑态。
  function exitTo(target: string) {
    if (target === "maps") {
      goToList()
      return
    }
    if (!onExitTo) return
    if (dirty) {
      setConfirm({
        title: "放弃未保存的修改？",
        description: "离开地图工作区将丢失未保存的本地修改（可先另存为新地图）。",
        confirmLabel: "放弃修改并继续",
        destructive: true,
        onConfirm: () => onExitTo(target),
      })
      return
    }
    onExitTo(target)
  }

  useEffect(() => {
    registerExitGuard?.(exitTo)
    return () => registerExitGuard?.(null)
  })

  return { goToList, exitToOverview, exitTo }
}
