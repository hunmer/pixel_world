// useAssetLibrary.ts — 项目素材库加载：拉取 server /assets 的 library.json 并
// 归一化为面板需要的 AssetLibraryEntry（render 元数据经 effectiveRender 归一
// 化，pivot/pivotSpace/footprint/groundWidthPx/scale 供 3D 视图按真实素材贴图
// 摆放植物 / 建筑）。项目切换 / 手动重试时重新拉取，cancelled 标志保证慢
// 响应不污染新项目。
import { useEffect, useState } from "react"
import type { AssetLibraryEntry } from "./AssetBrushPanel"
import { AssetApiError, listAssets } from "../assets/api"
import { dialoguesToForm, effectiveRender, type AssetDescriptor } from "../assets/descriptor.mjs"

// 项目素材库条目（server library.json 的描述符）→ 面板需要的最小形状。
export function toAssetEntry(raw: Record<string, unknown>): AssetLibraryEntry {
  const descriptor = raw as unknown as AssetDescriptor
  const render = effectiveRender(descriptor)
  const avatarSha = descriptor.profile?.avatar?.sha256
  return {
    id: String(raw.id ?? ""),
    kind: String(raw.kind ?? ""),
    name: String(raw.name ?? raw.id ?? ""),
    sha256: typeof raw.sha256 === "string" && raw.sha256.length > 0 ? raw.sha256 : undefined,
    avatarSha256: typeof avatarSha === "string" && avatarSha.length > 0 ? avatarSha : undefined,
    bytes: typeof raw.bytes === "number" && Number.isFinite(raw.bytes) ? raw.bytes : undefined,
    footprint: render.footprint,
    dialogues: dialoguesToForm(descriptor.profile?.dialogues),
    render: {
      crop: render.mode === "crop" ? render.crop : null,
      pivot: render.pivot,
      pivotSpace: render.pivotSpace,
      footprint: render.footprint,
      groundWidthPx: render.groundWidthPx ?? undefined,
      scale: render.scale,
      directionMode: render.directionMode ?? null,
    },
  }
}

export interface AssetLibraryState {
  assetLibrary: AssetLibraryEntry[] | null
  assetsLoading: boolean
  assetsError: string | null
  /** 素材面板「重试」：递增令牌触发 effect 重新拉取。 */
  reloadAssets: () => void
}

export function useAssetLibrary(projectId: string): AssetLibraryState {
  const [assetLibrary, setAssetLibrary] = useState<AssetLibraryEntry[] | null>(null)
  const [assetsLoading, setAssetsLoading] = useState(false)
  const [assetsError, setAssetsError] = useState<string | null>(null)
  const [assetReloadToken, setAssetReloadToken] = useState(0)

  useEffect(() => {
    let cancelled = false
    setAssetsLoading(true)
    setAssetsError(null)
    listAssets(projectId)
      .then((library) => {
        if (cancelled) return
        // 音轨由关卡设置选择，不进入画笔和 3D 贴图加载流程。
        setAssetLibrary(library.assets
          .filter((asset) => asset.kind !== "bgm")
          .map((raw) => toAssetEntry(raw as Record<string, unknown>)))
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setAssetLibrary([])
        setAssetsError(
          error instanceof AssetApiError ? error.message : "素材库加载失败，请稍后重试。",
        )
      })
      .finally(() => {
        if (!cancelled) setAssetsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [projectId, assetReloadToken])

  return {
    assetLibrary,
    assetsLoading,
    assetsError,
    reloadAssets: () => setAssetReloadToken((token) => token + 1),
  }
}
