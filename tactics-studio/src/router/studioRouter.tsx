// studioRouter.tsx — 工作室路由 React 集成：路由上下文、popstate 同步与导航守卫。
// 纯逻辑在 routes.mjs（node --test 覆盖）；本文件只做 DOM/React 粘合：
//   - route 是唯一导航状态源（URL 查询串 ⇄ StudioRoute）；
//   - navigate 默认 push（可后退），replace 供地图打开/关闭等不打断历史的场景；
//   - 会卸载工作区的跳转先问导航守卫；守卫返回 false 拦截（URL 与状态都不动），
//     由守卫方在确认后用 force 重新发起；
//   - popstate（浏览器后退/前进）同样过守卫：被拦截时把 URL 顶回当前路由。

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { canonicalRoute, parseRoute, routeEquals, serializeRoute, switchesWorkspace } from "./routes.mjs"
import type { StudioRoute } from "./routes.mjs"

export type { RouteView, StudioRoute } from "./routes.mjs"

/** 导航守卫：返回 false 拦截本次跳转（守卫方在确认后用 force 重新发起）。 */
export type RouteGuard = (next: StudioRoute, current: StudioRoute) => boolean

export interface NavigateOptions {
  /** 替换当前历史记录（默认 push，产生可后退条目）。 */
  replace?: boolean
  /** 跳过导航守卫（守卫确认后的放行通道）。 */
  force?: boolean
}

interface StudioRouterValue {
  route: StudioRoute
  /** 基于当前路由合并更新并跳转；等价路由为 no-op。 */
  navigate: (update: Partial<StudioRoute>, options?: NavigateOptions) => void
  /** 注册导航守卫，返回注销函数。 */
  registerGuard: (guard: RouteGuard) => () => void
}

const StudioRouterContext = createContext<StudioRouterValue | null>(null)

export function StudioRouterProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<StudioRoute>(() => parseRoute(window.location.search))
  const routeRef = useRef(route)
  const guardsRef = useRef(new Set<RouteGuard>())
  // 正在处理 popstate（后退/前进）期间，守卫同步完成的跳转落回弹出的历史槽位
  // 用 replace 而非 push——否则会顶掉前进栈里的条目，forward 就回不去了。
  const handlingPopStateRef = useRef(false)
  // route 只在 commit/popstate 中变更；渲染期回写保证 ref 永不落后于已提交状态。
  routeRef.current = route

  const commit = useCallback((next: StudioRoute, replace: boolean) => {
    const url = serializeRoute(next) || window.location.pathname
    if (replace) window.history.replaceState(null, "", url)
    else window.history.pushState(null, "", url)
    routeRef.current = next
    setRoute(next)
  }, [])

  const navigate = useCallback(
    (update: Partial<StudioRoute>, options?: NavigateOptions) => {
      const current = routeRef.current
      const next = canonicalRoute({ ...current, ...update })
      if (routeEquals(next, current)) return
      if (!options?.force && switchesWorkspace(current, next)) {
        for (const guard of guardsRef.current) {
          // 守卫拦截：URL 与状态都不动，由守卫方弹确认，确认后 force 重发。
          if (!guard(next, current)) return
        }
      }
      commit(next, options?.replace ?? handlingPopStateRef.current)
    },
    [commit],
  )

  // 浏览器后退/前进：URL 已变，先过守卫再应用。被拦截时 pushState 把 URL 顶回
  // 当前路由（弹出的历史条目仍在栈里，确认后 force 重发即到达目标）。
  // 注意守卫可能在同步路径里就完成了跳转（如干净地图直接放行）——此时路由状态
  // 已前进，不能再按旧的 current 把 URL 顶回去，否则 URL 与状态错位。
  useEffect(() => {
    const onPopState = () => {
      const next = parseRoute(window.location.search)
      const current = routeRef.current
      if (routeEquals(next, current)) return
      handlingPopStateRef.current = true
      try {
        if (switchesWorkspace(current, next)) {
          for (const guard of guardsRef.current) {
            if (!guard(next, current)) {
              if (routeRef.current === current) {
                window.history.pushState(null, "", serializeRoute(current) || window.location.pathname)
              }
              return
            }
          }
        }
        routeRef.current = next
        setRoute(next)
      } finally {
        handlingPopStateRef.current = false
      }
    }
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [])

  const registerGuard = useCallback((guard: RouteGuard) => {
    guardsRef.current.add(guard)
    return () => {
      guardsRef.current.delete(guard)
    }
  }, [])

  const value = useMemo<StudioRouterValue>(() => ({ route, navigate, registerGuard }), [route, navigate, registerGuard])
  return <StudioRouterContext.Provider value={value}>{children}</StudioRouterContext.Provider>
}

export function useStudioRouter(): StudioRouterValue {
  const value = useContext(StudioRouterContext)
  if (!value) throw new Error("useStudioRouter 必须在 StudioRouterProvider 内使用。")
  return value
}
