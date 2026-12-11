export interface SceneLayer {
  id: string
  name: string
  opacity: number
  tiles: Record<string, { asset_id: string }>
  plants: Array<{ x: number; y: number; asset_id: string }>
  buildings: Array<{ instance_id: string; x: number; y: number; asset_id: string; rotation: number; scale?: number }>
}

export function readSceneLayers(doc: object): SceneLayer[]
export function writeSceneLayers<T extends object>(doc: T, layers: SceneLayer[]): T
export function addSceneLayer<T extends object>(doc: T, id: string, name: string): T
export function nextSceneLayerId(doc: object): string
export function deleteSceneLayer<T extends object>(doc: T, id: string): T
export function mergeSceneLayerDown<T extends object>(doc: T, id: string): T
export function setSceneLayerOpacity<T extends object>(doc: T, id: string, opacity: number): T
export function editSceneLayers<T extends object>(doc: T, operation: (doc: T) => T): T
export function sceneLayerTileStacks(doc: object): Map<string, { assetId: string; opacity: number }[]>
