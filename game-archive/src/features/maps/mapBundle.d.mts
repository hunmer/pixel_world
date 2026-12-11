import type { AssetDescriptor } from "../assets/descriptor.mjs"
import type { BattlefieldDocument } from "./shared"

export interface MapBundleFile {
  path: string
  size: number
  read: () => Promise<Uint8Array<ArrayBuffer>>
}

export interface MapBundle {
  document: BattlefieldDocument
  assets: { descriptor: AssetDescriptor; bytes: Uint8Array<ArrayBuffer> }[]
  seedFiles: { kind: "building" | "terrain" | "reference"; id: string; file: string; bytes: Uint8Array<ArrayBuffer> }[]
}

export function syncMapBundleSeedFiles(projectId: string, files: MapBundle["seedFiles"]): Promise<void>

export function zipBundleFiles(file: Blob): Promise<MapBundleFile[]>
export function prepareMapBundle(files: MapBundleFile[]): Promise<MapBundle>
export function syncMapBundleAssets(projectId: string, assets: MapBundle["assets"]): Promise<{ uploaded: number; reused: number }>
