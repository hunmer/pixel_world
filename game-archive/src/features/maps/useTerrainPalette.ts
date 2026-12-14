// useTerrainPalette.ts — 地形画笔与「历史方块」：selectedTerrain 驱动地形绘制 /
// 洪水填充 / 区域填充；recentTerrainOrder 是最近实际涂抹的地形顺序（初始为
// 全量地形顺序；仅选中不计入，由 markTerrainUsed 在各涂写提交点记账），渲染
// 画布上方的历史方块栏。选中地形若在素材库有对应地皮素材（种子库约定地皮
// 素材 id = terrain_<key>），通过 onTerrainAssetSync 联动素材面板（切到
// 「地皮」页签并高亮该条目）；反向由 selectTerrainFromAsset 承接（素材面板
// 选中地皮素材时同步 selectedTerrain，让历史方块栏高亮对应方块）。
import { useCallback, useState } from "react"
import type { AssetLibraryEntry } from "./AssetBrushPanel"
import { isTerrainId, terrainIds } from "./shared"

/** 种子库约定的地皮素材 id 前缀（terrain_<key> → 经典地形 key）。 */
const TERRAIN_ASSET_ID_PREFIX = "terrain_"

/** 反解地皮素材 id 中的经典地形 key（非约定 id 返回 null）。 */
function terrainKeyOfAssetId(assetId: string): string | null {
  if (!assetId.startsWith(TERRAIN_ASSET_ID_PREFIX)) return null
  const terrainId = assetId.slice(TERRAIN_ASSET_ID_PREFIX.length)
  return isTerrainId(terrainId) ? terrainId : null
}

export interface TerrainPaletteOptions {
  assetLibrary: AssetLibraryEntry[] | null
  /** 历史方块选中地皮素材时同步素材面板的回调（装配层接线）。 */
  onTerrainAssetSync: (assetId: string) => void
}

export function useTerrainPalette({ assetLibrary, onTerrainAssetSync }: TerrainPaletteOptions) {
  const [selectedTerrain, setSelectedTerrain] = useState("plain")
  // 历史方块：最近实际涂抹的地形排最前（初始为全量地形顺序；仅选中不计入，
  // 由 markTerrainUsed 在各涂写提交点记账），驱动画布上方的历史方块栏。
  const [recentTerrainOrder, setRecentTerrainOrder] = useState<readonly string[]>(terrainIds)

  // 历史方块选择：更新地形画笔并同步素材面板的地皮条目（种子库约定地皮素材
  // id = terrain_<key>；面板会自动切到「地皮」页签并高亮该条目）。是否记入
  // 历史看实际涂抹（markTerrainUsed），点击选中本身不算使用。
  const selectRecentTerrain = useCallback(
    (terrainId: string) => {
      setSelectedTerrain(terrainId)
      const syncedAssetId = `${TERRAIN_ASSET_ID_PREFIX}${terrainId}`
      if ((assetLibrary ?? []).some((item) => item.kind === "terrain" && item.id === syncedAssetId)) {
        onTerrainAssetSync(syncedAssetId)
      }
    },
    [assetLibrary, onTerrainAssetSync],
  )

  // 素材面板选中地皮素材的反向联动：按种子库约定 id = terrain_<key> 同步
  // selectedTerrain，历史方块栏高亮对应方块。只改选中，不回写素材面板（选中
  // 动作本身来自那里），也不计入历史（仍由 markTerrainUsed 在涂抹提交点记账）。
  const selectTerrainFromAsset = useCallback(
    (assetId: string) => {
      const entry = (assetLibrary ?? []).find((item) => item.id === assetId)
      if (entry?.kind !== "terrain") return
      const terrainId = terrainKeyOfAssetId(assetId)
      if (terrainId !== null) setSelectedTerrain(terrainId)
    },
    [assetLibrary],
  )

  // 实际涂抹（笔刷拖动 / 点格 / 洪水填充 / 区域填充的整笔提交）才把该地形顶到历史最前。
  const markTerrainUsed = useCallback((terrainId: string) => {
    setRecentTerrainOrder((prev) => [terrainId, ...prev.filter((item) => item !== terrainId)])
  }, [])

  return { selectedTerrain, recentTerrainOrder, selectRecentTerrain, selectTerrainFromAsset, markTerrainUsed }
}
