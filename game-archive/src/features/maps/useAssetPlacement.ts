// useAssetPlacement.ts — 素材摆放状态：当前素材分类（activeKind）、选中素材
// （selectedAssetId）与建筑朝向（buildingRotation），以及由素材库派生的摆放
// 辅助数据（选中素材条目 / 建筑占地表 / 全部素材 id 清单，网页侧 BuildingLayout
// 校验用）。打开的地图变化时重置这些瞬态。切到素材工具并清理吸管/粘贴等
// 跨工具瞬态的联动入口（selectPlacementAsset）在装配层 MapWorkspace。
import { useEffect, useMemo, useState } from "react"
import type { AssetLibraryEntry } from "./AssetBrushPanel"
import { DEFAULT_TORCH_LIGHT } from "./torchBrush.mjs"

export interface AssetPlacementOptions {
  assetLibrary: AssetLibraryEntry[] | null
  /** 打开的地图 id；变化时重置素材摆放瞬态。 */
  mapId: string | undefined
}

export function useAssetPlacement({ assetLibrary, mapId }: AssetPlacementOptions) {
  const [assetKind, setAssetKind] = useState("terrain")
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null)
  const [buildingRotation, setBuildingRotation] = useState<0 | 1 | 2 | 3>(0)

  const [torchLight, setTorchLight] = useState(DEFAULT_TORCH_LIGHT)

  function changeAssetKind(kind: string) {
    if (kind === assetKind) return
    setAssetKind(kind)
    setSelectedAssetId(null)
  }

  // 素材摆放数据：选中素材、建筑占地表（网页侧 BuildingLayout 校验用）。
  const selectedAsset = useMemo(
    () => (assetLibrary ?? []).find((item) => item.id === selectedAssetId) ?? null,
    [assetLibrary, selectedAssetId],
  )
  const { buildingFootprints, plantFootprints } = useMemo(() => {
    const buildings: Record<string, { w: number; h: number }> = {}
    const plants: Record<string, { w: number; h: number }> = {}
    for (const entry of assetLibrary ?? []) {
      if (entry.kind === "building") buildings[entry.id] = entry.footprint ?? { w: 1, h: 1 }
      if (entry.kind === "plant" && entry.footprint) plants[entry.id] = entry.footprint
    }
    return { buildingFootprints: buildings, plantFootprints: plants }
  }, [assetLibrary])
  const assetIdOptions = useMemo(() => (assetLibrary ?? []).map((entry) => entry.id), [assetLibrary])

  // 打开的地图变化时重置素材摆放瞬态。
  useEffect(() => {
    setAssetKind("terrain")
    setSelectedAssetId(null)
    setBuildingRotation(0)
    setTorchLight(DEFAULT_TORCH_LIGHT)
  }, [mapId])

  return {
    torchLight,
    setTorchLight,
    assetKind,
    setAssetKind,
    selectedAssetId,
    setSelectedAssetId,
    buildingRotation,
    setBuildingRotation,
    changeAssetKind,
    selectedAsset,
    buildingFootprints,
    plantFootprints,
    assetIdOptions,
  }
}
