// useSceneLayers.ts — 画布场景层：把文档的植物/建筑引用与素材库投影成两种
// 画布（3D / 俯视）共用的摆放数据 —— 3D 画布的建筑占地（含旋转展宽，与移动
// 预览/等距画布同一换算，assetId/rotation 供真实贴图摆放）、植物引用，以及
// 真实贴图来源（素材的 blob URL + render 元数据）。
import { useMemo } from "react"
import { assetBlobUrl } from "../assets/api"
import { scaledBuildingFootprint } from "../../../shared/battlefield.mjs"
import { readSceneLayers, sceneLayerTileStacks } from "../../../shared/sceneLayers.mjs"
import type { AssetLibraryEntry } from "./AssetBrushPanel"
import type { SceneAssetSource } from "./sceneBillboard.mjs"
import type { BattlefieldDocument } from "./shared"
import type { DocumentBuildingRef, DocumentPropRef } from "./useDocumentProjections"

export interface SceneLayersOptions {
  projectId: string
  assetLibrary: AssetLibraryEntry[] | null
  docProps: DocumentPropRef[]
  docBuildings: DocumentBuildingRef[]
  document?: BattlefieldDocument | null
  buildingFootprints: Record<string, { w: number; h: number }>
  assetUrl?: (entry: AssetLibraryEntry) => string
}

export interface SceneLayers {
  sceneBuildings: Array<{ instanceId: string; x: number; y: number; w: number; h: number; assetId: string; rotation: number; scale: number; opacity?: number }>
  sceneProps: Array<{ x: number; y: number; assetId: string; opacity?: number }>
  tileLayerStacks?: ReturnType<typeof sceneLayerTileStacks>
  sceneAssetSources: Map<string, SceneAssetSource>
}

export function useSceneLayers({ projectId, assetLibrary, docProps, docBuildings, document, buildingFootprints, assetUrl }: SceneLayersOptions): SceneLayers {
  const layers = useMemo(() => document && Object.hasOwn(document, "editor_scene_layers") ? readSceneLayers(document) : null, [document])
  const tileLayerStacks = useMemo(() => layers && document ? sceneLayerTileStacks(document) : undefined, [document, layers])
  // 3D 画布的建筑占地（含旋转展宽，与移动预览/等距画布同一换算）；assetId/rotation 供真实贴图摆放。
  const sceneBuildings = useMemo(() => {
    const entries: Array<DocumentBuildingRef & { opacity?: number }> = layers
      ? layers.flatMap(({ buildings, opacity }) => buildings.map((item) => ({ ...item, opacity }))) : docBuildings
    return entries.map(({ instance_id, x, y, asset_id, rotation, scale = 1, opacity }) => {
      const { w, h } = scaledBuildingFootprint(buildingFootprints[asset_id], scale)
      const [width, height] = rotation % 2 ? [h, w] : [w, h]
      return { instanceId: instance_id, x, y, w: width, h: height, assetId: asset_id, rotation, scale, opacity }
    })
  }, [docBuildings, buildingFootprints, layers])
  // 3D 画布的植物引用（docProps → assetId）。
  const sceneProps = useMemo(
    () => layers ? layers.flatMap(({ plants, opacity }) => plants.map(({ x, y, asset_id }) => ({ x, y, assetId: asset_id, opacity })))
      : docProps.map(({ x, y, asset_id }) => ({ x, y, assetId: asset_id })),
    [docProps, layers],
  )
  // 3D 视图的真实贴图来源：地块、植物和建筑。
  const sceneAssetSources = useMemo(() => {
    const map = new Map<string, SceneAssetSource>()
    for (const entry of assetLibrary ?? []) {
      if (entry.kind !== "terrain" && entry.kind !== "plant" && entry.kind !== "building") continue
      if (!entry.sha256) continue
      map.set(entry.id, {
        url: assetUrl ? assetUrl(entry) : assetBlobUrl(projectId, entry.id, entry.sha256),
        render: entry.render ?? null,
      })
    }
    return map
  }, [assetLibrary, projectId, assetUrl])

  return { sceneBuildings, sceneProps, sceneAssetSources, tileLayerStacks }
}
