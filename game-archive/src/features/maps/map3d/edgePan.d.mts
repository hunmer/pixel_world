import type { SceneBundle } from "./types"

export function canEdgePan(bundle: Pick<SceneBundle, "camera" | "terrain">): boolean
