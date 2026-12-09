// registry.tsx — 插件注册表 Provider：外部清单拉取（GET /api/v1/editor-plugins）+
// 内外合并 + 打开通道。App 根部挂载一次；导航（StudioNav）、总览（HomeDashboard）
// 与插件视图（PluginWorkspace / WorkspaceView）都从这里取注册表，不各自硬编码。
// 外部清单契约与同站校验见 plugins.mjs（纯函数，node --test 覆盖）；内置插件在
// viewRegistry.tsx 装配。外部插件 id 与内置冲突时内置优先（如 srpg-map）。
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import type { ReactNode } from "react"
import { studioFetch, TOKEN_CHANGED_EVENT } from "../studioFetch.mjs"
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
  installed: { id: string; label: string; source: "builtin" | "shared" | "project" }[]
  projectId: string | null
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
  projectId: string | null
  /** 打开插件（App 注入：统一走 navigate，保证 URL 深链与退出守卫流程）。 */
  openPlugin: (pluginId: string) => void
  /** 当前激活插件 id（App 从路由注入）。 */
  activePluginId: string | null
}

export function PluginRegistryProvider({ children, openPlugin, activePluginId, projectId }: PluginRegistryProviderProps) {
  const [shared, setShared] = useState<{ entries: ExternalPluginEntry[]; error: string | null } | null>(null)
  const [project, setProject] = useState<{ id: string; entries: ExternalPluginEntry[]; error: string | null } | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const reload = useCallback(() => setReloadToken((token) => token + 1), [])

  useEffect(() => {
    const reset = () => { setProject(null); reload() }
    window.addEventListener(TOKEN_CHANGED_EVENT, reset)
    return () => window.removeEventListener(TOKEN_CHANGED_EVENT, reset)
  }, [reload])

  useEffect(() => {
    const controller = new AbortController()
    async function load(id: string | null) {
      const endpoint = id ? `/api/v1/editor-plugins/projects/${encodeURIComponent(id)}` : "/api/v1/editor-plugins"
      try {
        const response = await studioFetch(endpoint, { signal: controller.signal })
        if (!response.ok) {
          if (id && [401, 403].includes(response.status)) return { entries: [], error: null }
          throw new Error(`插件清单加载失败（HTTP ${response.status}）。`)
        }
        const result = normalizeExternalPlugins(await response.json(), {
          origin: window.location.origin,
          builtinIds: BUILTIN_PLUGIN_IDS,
          projectId: id,
        })
        if (result.error !== null) throw new Error(result.error)
        return { entries: result.plugins, error: null }
      } catch (error) {
        return { entries: [], error: error instanceof Error ? error.message : "插件清单加载失败。" }
      }
    }
    void load(null).then((result) => { if (!controller.signal.aborted) setShared(result) })
    if (projectId) void load(projectId).then((result) => {
      if (!controller.signal.aborted) setProject({ ...result, id: projectId })
    })
    return () => controller.abort()
  }, [projectId, reloadToken])

  const currentProject = project?.id === projectId ? project : null
  const external = useMemo(() => {
    const sharedEntries = shared?.entries ?? []
    const sharedIds = new Set(sharedEntries.map(({ id }) => id))
    return [...sharedEntries, ...(currentProject?.entries ?? []).filter(({ id }) => !sharedIds.has(id))]
  }, [shared, currentProject])

  const descriptors = useMemo<PluginDescriptor[]>(() => {
    const externalDescriptors: PluginDescriptor[] = external.map((entry) => ({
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
    () => external.map((entry) => ({ id: entry.id, label: entry.label })),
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

  const installed = useMemo<PluginRegistryValue["installed"]>(() => [
    ...BUILTIN_PLUGINS.map(({ id, label }) => ({ id, label, source: "builtin" as const })),
    ...external.map(({ id, label, entryUrl }) => ({
      id, label, source: currentProject?.entries.some((entry) => entry.entryUrl === entryUrl) ? "project" as const : "shared" as const,
    })),
  ], [external, currentProject])
  const error = shared?.error ?? currentProject?.error ?? null
  const status: PluginRegistryStatus = shared === null || (projectId && !currentProject) ? "loading" : error ? "error" : "ready"

  const value = useMemo<PluginRegistryValue>(
    () => ({ status, error, navPlugins, installed, projectId, resolve, iframeSrc, openPlugin, activePluginId, reload }),
    [status, error, navPlugins, installed, projectId, resolve, iframeSrc, openPlugin, activePluginId, reload],
  )

  return <PluginRegistryContext.Provider value={value}>{children}</PluginRegistryContext.Provider>
}

/** 读取插件注册表（必须在 PluginRegistryProvider 内使用）。 */
export function usePluginRegistry(): PluginRegistryValue {
  const value = useContext(PluginRegistryContext)
  if (!value) throw new Error("usePluginRegistry 必须在 PluginRegistryProvider 内使用。")
  return value
}
