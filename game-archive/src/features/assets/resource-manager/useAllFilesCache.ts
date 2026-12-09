// useAllFilesCache.ts — 父资源下拉候选的全量文件缓存：增量树只包含已展开目录，
// 选中文件时按需拉一次全量文件列表，按 dataVersion 缓存（写操作刷新目录后失效重拉）。
import { useEffect, useState } from "react"
import { fetchResourceTree, type ResourceFileNode } from "../resourceApi.mjs"
import { flattenFiles } from "./utils"

export function useAllFilesCache(projectId: string, enabled: boolean, dataVersion: number): ResourceFileNode[] {
  const [cache, setCache] = useState<{
    projectId: string
    version: number
    files: ResourceFileNode[]
  } | null>(null)
  useEffect(() => {
    if (!enabled) return
    if (cache && cache.projectId === projectId && cache.version === dataVersion) {
      return
    }
    let cancelled = false
    fetchResourceTree(projectId)
      .then((data) => {
        if (!cancelled) setCache({ projectId, version: dataVersion, files: flattenFiles(data.tree) })
      })
      .catch(() => {
        // 拉取失败保持旧缓存或空列表，下拉降级为仅当前文件可见。
      })
    return () => {
      cancelled = true
    }
  }, [enabled, dataVersion, projectId, cache])
  return cache && cache.projectId === projectId ? cache.files : []
}
