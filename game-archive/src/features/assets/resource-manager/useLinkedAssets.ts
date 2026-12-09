// useLinkedAssets.ts — 关联素材反查（descriptor 库）：文件 ↔ 角色等素材档案。
// 拉取 listAssets（失败静默降级为空库，详情面板不显示关联区）；匹配规则
// （精确优先，同名兜底）：
//   主图：asset.image === `res://assets/<相对路径>`（official/ 前缀剥离）或主图 sha256 相等；
//   档案槽：character 的 profile（头像/三视图/表情/语音）里任一 sha256 相等；
//   同名：文件名去扩展 === asset.name 且无精确命中（busts/<name>.png 这类衍生图走
//         档案槽命中，未登记档案的素材靠同名仍可跳转）。
import { useEffect, useMemo, useState } from "react"
import { listAssets } from "../api"
import { KIND_LABELS, type AssetDescriptor } from "../descriptor.mjs"
import type { ResourceFileNode } from "../resourceApi.mjs"

/** 详情面板关联区条目：跳转素材编辑工作区所需的最小字段。 */
export interface LinkedAssetRef {
  id: string
  label: string
  relation: string
}

export function useLinkedAssets(projectId: string, file: ResourceFileNode | null): LinkedAssetRef[] {
  const [assetLibrary, setAssetLibrary] = useState<AssetDescriptor[]>([])
  useEffect(() => {
    let cancelled = false
    listAssets(projectId)
      .then((library) => {
        if (!cancelled) setAssetLibrary(library.assets ?? [])
      })
      .catch(() => {
        // 素材档案库不可用时静默降级：详情面板不显示关联区。
        if (!cancelled) setAssetLibrary([])
      })
    return () => {
      cancelled = true
    }
  }, [projectId])

  return useMemo(() => {
    if (!file || assetLibrary.length === 0) return []
    const relPath = file.path.startsWith("official/") ? file.path.slice("official/".length) : file.path
    const stem = file.name.replace(/\.[^.]+$/, "")
    const results: LinkedAssetRef[] = []
    for (const asset of assetLibrary) {
      const relations = new Set<string>()
      if (asset.image === `res://assets/${relPath}` || (asset.sha256 !== undefined && asset.sha256 === file.sha256)) {
        relations.add("来源图")
      }
      const profile = asset.profile
      if (profile && file.sha256) {
        if (profile.avatar?.sha256 === file.sha256) relations.add("头像")
        if (profile.turnaround?.sha256 === file.sha256) relations.add("三视图")
        for (const [key, entry] of Object.entries(profile.expressions ?? {})) {
          if (entry?.sha256 === file.sha256) relations.add(key === "sheet" ? "表情表" : `表情·${key}`)
        }
        for (const [key, entry] of Object.entries(profile.voices ?? {})) {
          if (entry?.sha256 === file.sha256) relations.add(`语音·${key}`)
        }
      }
      if (relations.size === 0 && stem === asset.name) relations.add("同名")
      if (relations.size > 0) {
        results.push({
          id: asset.id,
          label: `${KIND_LABELS[asset.kind] ?? asset.kind}【${asset.name}】`,
          relation: [...relations].join(" / "),
        })
      }
    }
    return results
  }, [file, assetLibrary])
}
