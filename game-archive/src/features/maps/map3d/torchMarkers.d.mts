import type { Group } from "three"
import type { MapTorch } from "../torchBrush.mjs"

export function createTorchMarkers(
  torches: readonly MapTorch[], cols: number, rows: number, tops: readonly number[],
): { group: Group; dispose: () => void } | null
