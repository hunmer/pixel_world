// registry.tsx — 插件注册表 Provider：外部清单拉取（GET /api/v1/editor-plugins）+
// 内外合并 + 打开通道。App 根部挂载一次；导航（StudioNav）、总览（HomeDashboard）
// 与插件视图（PluginWorkspace / WorkspaceView）都从这里取注册表，不各自硬编码。
// 外部清单契约与同站校验见 plugins.mjs（纯函数，node --test 覆盖）；内置插件在
// viewRegistry.tsx 装配。外部插件 id 与内置冲突时内置优先（如 srpg-map）。
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import type { ReactNode } from "react"
import { studioFetch } from "../studioFetch.mjs"
import type { ExternalPluginEntry } from "./plugins.mjs"
import { normalizeExternalPlugins, pluginIframeSrc } from "./plugins.mjs"
import { BUILTIN_PLUGINS, BUILTIN_PLUGIN_IDS } from "./viewRegistry"
import type { PluginDescriptor, PluginNavItem } from "./types"

/** 外部清单拉取状态：loading 首载中 / ready 完成（含空清单）/ error 拉取失败。 */
export type PluginRegistryStatus = "loading" | "ready" | "error"

interface PluginRegistryValue {
  /** 外部清单拉取状态（内置插件不受影响，随时可解析）。 */
  status: PluginRegistryStatus
  /** 清单拉取失败的错误信息（status=error 时非空）。 */
  error: string | null
  /** 导航条目：外部插件（内置工作区已有固定导航项，不重复出现）。 */
  navPlugins: PluginNavItem[]
  /** 解析插件描述符（内置 + 外部合并视图；未注册 → null）。 */
  resolve: (pluginId: string) => PluginDescriptor | null
  /** 外部插件 iframe src（同站契约校验失败 / 内置插件 → null）。 */
  iframeSrc: (pluginId: string, projectId: string | null) => string | null
  /** 打开插件工作区（view=plugin 深链；离开地图仍走既有退出守卫）。 */
  openPlugin: (pluginId: string) => void
  /** 当前激活插件 id（view=plugin 时导航高亮用）。 */
  activePluginId: string | null
  /** 重新拉取外部清单。 */
  reload: () => void
}

const PluginRegistryContext = createContext<PluginRegistryValue | null>(null)

interface PluginRegistryProviderProps {
  children: ReactNode
  /** 打开插件（App 注入：统一走 navigate，保证 URL 深链与退出守卫流程）。 */
  openPlugin: (pluginId: string) => void
  /** 当前激活插件 id（App 从路由注入）。 */
  activePluginId: string | null
}

export function PluginRegistryProvider({ children, openPlugin, activePluginId }: PluginRegistryProviderProps) {
  // 外部清单：null = 尚未完成首载；entries = 归一化后的外部插件；error = 拉取失败。
  const [external, setExternal] = useState<{ entries: ExternalPluginEntry[]; error: string | null } | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false
    void (async () => {
      try {
        const response = await studioFetch("/api/v1/editor-plugins", { signal: controller.signal })
        if (!response.ok) throw new Error(`插件清单加载失败（HTTP ${response.status}）。`)
        const payload: unknown = await response.json()
        const result = normalizeExternalPlugins(payload, {
          origin: window.location.origin,
          builtinIds: BUILTIN_PLUGIN_IDS,
        })
        if (cancelled) return
        if (result.error !== null) throw new Error(result.error)
        if (result.rejected.length > 0) {
          console.warn("[editor-plugins] 清单部分条目不符合契约，已忽略：", result.rejected)
        }
        setExternal({ entries: result.plugins, error: null })
      } catch (error) {
        if (cancelled || controller.signal.aborted) return
        setExternal({ entries: [], error: error instanceof Error ? error.message : "插件清单加载失败。" })
      }
    })()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [reloadToken])

  const reload = useCallback(() => setReloadToken((token) => token + 1), [])

  const descriptors = useMemo<PluginDescriptor[]>(() => {
    const externalDescriptors: PluginDescriptor[] = (external?.entries ?? []).map((entry) => ({
      id: entry.id,
      label: entry.label,
      kind: "external",
      entryUrl: entry.entryUrl,
    }))
    return [...BUILTIN_PLUGINS, ...externalDescriptors]
  }, [external])

  const resolve = useCallback(
    (pluginId: string) => descriptors.find((descriptor) => descriptor.id === pluginId) ?? null,
    [descriptors],
  )

  const navPlugins = useMemo<PluginNavItem[]>(
    () => (external?.entries ?? []).map((entry) => ({ id: entry.id, label: entry.label })),
    [external],
  )

  const iframeSrc = useCallback(
    (pluginId: string, projectId: string | null) => {
      const descriptor = descriptors.find((item) => item.id === pluginId)
      if (!descriptor || descriptor.kind !== "external" || !descriptor.entryUrl) return null
      return pluginIframeSrc(descriptor.entryUrl, descriptor.id, {
        origin: window.location.origin,
        projectId,
      })
    },
    [descriptors],
  )

  const status: PluginRegistryStatus = external === null ? "loading" : external.error !== null ? "error" : "ready"
  const error = external?.error ?? null

  const value = useMemo<PluginRegistryValue>(
    () => ({ status, error, navPlugins, resolve, iframeSrc, openPlugin, activePluginId, reload }),
    [status, error, navPlugins, resolve, iframeSrc, openPlugin, activePluginId, reload],
  )

  return <PluginRegistryContext.Provider value={value}>{children}</PluginRegistryContext.Provider>
}

/** 读取插件注册表（必须在 PluginRegistryProvider 内使用）。 */
export function usePluginRegistry(): PluginRegistryValue {
  const value = useContext(PluginRegistryContext)
  if (!value) throw new Error("usePluginRegistry 必须在 PluginRegistryProvider 内使用。")
  return value
}
