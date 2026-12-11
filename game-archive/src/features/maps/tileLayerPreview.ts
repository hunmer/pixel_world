export type TileLayerStacks = ReadonlyMap<string, readonly { assetId: string; opacity: number }[]>

export function terrainPreviewAssetIds(tileOverrides: ReadonlyMap<string, string>, stacks?: TileLayerStacks): string[] {
  if (!stacks) return [...new Set(tileOverrides.values())].sort()
  const ids = new Set<string>()
  for (const stack of stacks.values()) {
    for (const { assetId, opacity } of stack) {
      if (opacity > 0) ids.add(assetId)
    }
  }
  return [...ids].sort()
}
