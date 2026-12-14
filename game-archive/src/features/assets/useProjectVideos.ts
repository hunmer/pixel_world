import { useEffect, useState } from "react"
import { fetchResourceTree, type ResourceFileNode, type ResourceNode } from "./resourceApi.mjs"

function projectVideos(tree: ResourceNode, mode: "preview" | "story") {
  const files: ResourceFileNode[] = []
  function visit(node: ResourceNode) {
    if (node.official || node.path === "official" || node.path.startsWith("official/")) return
    if (node.type === "dir") node.children.forEach(visit)
    else if (node.mime.startsWith("video/")) files.push(node)
  }
  visit(tree)
  // 同目录同名的 MP4 用于网页预览，OGV 用于剧情引用。
  const originals = new Set(files.filter(file => /\.mp4$/i.test(file.path)).map(file => file.path.slice(0, -4)))
  return files.filter(file => {
    const ogv = /\.ogv$/i.test(file.path)
    return mode === "story" ? ogv && file.path.length <= 512 : !ogv || !originals.has(file.path.slice(0, -4))
  }).sort((a, b) => a.path.localeCompare(b.path))
}

export function useProjectVideos(projectId: string, mode: "preview" | "story", enabled = true) {
  const [videos, setVideos] = useState<ResourceFileNode[] | null>(null)
  const [videosError, setVideosError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    setVideos(null)
    setVideosError(null)
    if (!enabled) return
    let cancelled = false
    void fetchResourceTree(projectId).then(({ tree }) => {
      if (!cancelled) setVideos(projectVideos(tree, mode))
    }).catch((cause: unknown) => {
      if (!cancelled) setVideosError(cause instanceof Error ? cause.message : "读取项目视频失败。")
    })
    return () => { cancelled = true }
  }, [projectId, mode, enabled, attempt])
  return { videos, videosError, videosLoading: videos === null && videosError === null, refreshVideos: () => setAttempt(n => n + 1) }
}
