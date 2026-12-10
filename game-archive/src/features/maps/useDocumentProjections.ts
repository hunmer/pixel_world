// useDocumentProjections.ts — 战场文档的只读投影：把 document 派生成各视图
// 需要的最小形状（单位/首领/胜利条件/网格形状、植物与建筑引用、贴图覆盖、
// 角色 asset 引用计数、显式 block_layout）。全部为纯 memo（deps=[document]），
// 不持有可变状态。
import { useMemo } from "react"
import { bossUnits, documentShape, documentUnits, hasRowsAndMap, victoryView } from "./documentView"
import { readBlockLayout } from "./workspaceTools"
import type { BattlefieldDocument } from "./shared"

/** 文档的植物引用（props 数组的最小形状）。 */
export interface DocumentPropRef {
  x: number
  y: number
  asset_id: string
}

/** 文档的建筑引用（buildings 数组的最小形状）。 */
export interface DocumentBuildingRef {
  instance_id: string
  asset_id: string
  x: number
  y: number
  rotation: number
}

export interface DocumentProjections {
  units: ReturnType<typeof documentUnits>
  bosses: ReturnType<typeof bossUnits>
  victory: ReturnType<typeof victoryView> | null
  shape: ReturnType<typeof documentShape> | null
  dualField: boolean
  docProps: DocumentPropRef[]
  docBuildings: DocumentBuildingRef[]
  docOverrideCount: number
  docTileOverrides: Map<string, string>
  docUnitAssetCount: number
  blockLayout: ReturnType<typeof readBlockLayout>
}

export function useDocumentProjections(document: BattlefieldDocument | null): DocumentProjections {
  const units = useMemo(() => (document ? documentUnits(document) : []), [document])
  const bosses = useMemo(() => (document ? bossUnits(document) : []), [document])
  const victory = useMemo(() => (document ? victoryView(document) : null), [document])
  const shape = useMemo(() => (document ? documentShape(document) : null), [document])
  const dualField = useMemo(() => (document ? hasRowsAndMap(document) : false), [document])
  const docProps = useMemo(() => {
    const props = document ? (document as { props?: unknown }).props : undefined
    return Array.isArray(props) ? (props as DocumentPropRef[]) : []
  }, [document])
  const docBuildings = useMemo(() => {
    const buildings = document ? (document as { buildings?: unknown }).buildings : undefined
    return Array.isArray(buildings) ? (buildings as DocumentBuildingRef[]) : []
  }, [document])
  const docOverrideCount = useMemo(() => {
    const overrides = document ? (document as { tile_overrides?: unknown }).tile_overrides : undefined
    return overrides !== null && typeof overrides === "object" ? Object.keys(overrides as object).length : 0
  }, [document])
  const docTileOverrides = useMemo(() => {
    const overrides = document ? (document as { tile_overrides?: unknown }).tile_overrides : undefined
    const assets = new Map<string, string>()
    if (overrides !== null && typeof overrides === "object" && !Array.isArray(overrides)) {
      for (const [key, entry] of Object.entries(overrides)) {
        const assetId = (entry as { asset_id?: unknown } | null)?.asset_id
        if (typeof assetId === "string" && assetId.length > 0) assets.set(key, assetId)
      }
    }
    return assets
  }, [document])
  const docUnitAssetCount = useMemo(() => {
    if (!document) return 0
    let count = 0
    const doc = document as Record<string, unknown>
    for (const side of ["playerUnits", "enemyUnits"]) {
      const list = doc[side]
      if (!Array.isArray(list)) continue
      for (const entry of list) {
        const assetId = (entry as { asset_id?: unknown } | null)?.asset_id
        if (typeof assetId === "string" && assetId.length > 0) count += 1
      }
    }
    return count
  }, [document])
  const blockLayout = useMemo(() => (document ? readBlockLayout(document) : undefined), [document])

  return {
    units,
    bosses,
    victory,
    shape,
    dualField,
    docProps,
    docBuildings,
    docOverrideCount,
    docTileOverrides,
    docUnitAssetCount,
    blockLayout,
  }
}
