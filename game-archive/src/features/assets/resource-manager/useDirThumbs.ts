// useDirThumbs.ts — 目录大卡封面数据：对内容区可见子目录按需拉取单层列表
// （fetchResourceDirListing，独立于 rm.listings 懒加载体系，纯读无副作用），每个
// 目录取最多 4 个媒体文件作封面拼贴（图片优先，仅当没有图片时才用视频首帧）+ 直接
// 子项计数。模块级缓存按 projectId+dataVersion 分代：上传/删除/重扫推进 dataVersion
// 时旧代键整体淘汰，切换目录往返不重复拉取。
import { useEffect, useState } from "react"
import { fetchResourceDirListing, type ResourceFileNode } from "../resourceApi.mjs"

/** 单个目录的封面信息。 */
export type DirThumbInfo = {
  /** 封面拼贴候选（最多 4 个：先图片、无图片才视频；服务端已按名称排序）。 */
  thumbs: ResourceFileNode[]
  /** 直接子项总数（子目录 + 文件）；0 = 空文件夹。 */
  total: number
}

const EMPTY_INFO: DirThumbInfo = { thumbs: [], total: 0 }

const cache = new Map<string, DirThumbInfo>()

const cachePrefix = (projectId: string, version: number) => `${projectId}|${version}|`

function pickThumbs(files: ResourceFileNode[]): ResourceFileNode[] {
  const images = files.filter((file) => file.mime.startsWith("image/"))
  if (images.length > 0) return images.slice(0, 4)
  return files.filter((file) => file.mime.startsWith("video/")).slice(0, 4)
}

/**
 * 拉取一组目录的封面信息；返回 path → info（未加载完成的目录不在记录里，卡片先渲染
 * 图标兜底，到达后自动补上）。目录不存在（404）或网络失败按空封面处理，不重试
 * （下次 dataVersion 推进或重新进入该目录视图时自然重拉）。
 */
export function useDirThumbs(
  projectId: string,
  dirPaths: string[],
  dataVersion: number,
): Record<string, DirThumbInfo> {
  const [infos, setInfos] = useState<Record<string, DirThumbInfo>>({})
  // dirPaths 每次渲染都是新数组（派生 filter 结果），用 join 串做稳定依赖。
  const pathsKey = dirPaths.join("\n")

  useEffect(() => {
    let cancelled = false
    const prefix = cachePrefix(projectId, dataVersion)
    // 代际淘汰：只保留当前 projectId+dataVersion 代的缓存键。
    for (const key of cache.keys()) {
      if (!key.startsWith(prefix)) cache.delete(key)
    }
    const cached: Record<string, DirThumbInfo> = {}
    const pending: string[] = []
    for (const path of dirPaths) {
      const hit = cache.get(prefix + path)
      if (hit) cached[path] = hit
      else pending.push(path)
    }
    if (pending.length === 0) {
      if (Object.keys(cached).length > 0) setInfos(cached)
      return
    }
    // 先同步显示缓存命中项，再异步补齐缺口。
    setInfos((current) => ({ ...current, ...cached }))
    void (async () => {
      const loaded = await Promise.all(
        pending.map(async (path): Promise<[string, DirThumbInfo]> => {
          try {
            const listing = await fetchResourceDirListing(projectId, path)
            if (!listing) return [path, EMPTY_INFO]
            return [
              path,
              {
                thumbs: pickThumbs(listing.files),
                total: listing.dirs.length + listing.files.length,
              },
            ]
          } catch {
            return [path, EMPTY_INFO]
          }
        }),
      )
      if (cancelled) return
      const patch: Record<string, DirThumbInfo> = {}
      for (const [path, info] of loaded) {
        cache.set(prefix + path, info)
        patch[path] = info
      }
      setInfos((current) => ({ ...current, ...patch }))
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dirPaths 以 join 串为稳定依赖。
  }, [projectId, dataVersion, pathsKey])

  return infos
}
