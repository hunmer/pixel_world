// useReplaceBlocks.ts — 方块替换面板状态：源/目标方块（MapBlock，内置地形 /
// 地皮素材 / 文档已有贴图覆盖三类，见 blockOptions）与替换执行命令。吸管
// （ReplacePanel 的 pick 按钮）由装配层 picking 状态驱动：开启后点击画布经
// useCellActivation 取样并回调 changeReplaceBlock 写回对应槽位。
import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from "react"
import { assetBlobUrl } from "../assets/api"
import { sameBlock, type BlockOption, type MapBlock } from "./BlockSelector"
import { matchCells, writeCells } from "./paintOps.mjs"
import { rectCells } from "./regionOps.mjs"
import type { Rect } from "./regionOps.mjs"
import { terrainIds } from "./shared"
import { terrainMeta } from "./terrain"
import type { ReplaceSlot } from "./ReplacePanel"
import type { AssetLibraryEntry } from "./AssetBrushPanel"
import type { NotifyFn } from "./feedback"
import type { BattlefieldDocument } from "./shared"
import type { ApplyEdit } from "./useMapEditor"

export interface ReplaceBlocksOptions {
  document: BattlefieldDocument | null
  regionRect: Rect | null
  /** 钩子/回调里可安全使用的网格（装配层已窄化）。 */
  inspectGrid: string[][]
  docTileOverrides: Map<string, string>
  assetLibrary: AssetLibraryEntry[] | null
  projectId: string
  applyEdit: ApplyEdit
  notify: NotifyFn
  /** 替换面板两槽的吸管开关（装配层 picking 状态的 setter）。 */
  setPicking: Dispatch<SetStateAction<"brush" | ReplaceSlot | null>>
}

export function useReplaceBlocks({
  document,
  regionRect,
  inspectGrid,
  docTileOverrides,
  assetLibrary,
  projectId,
  applyEdit,
  notify,
  setPicking,
}: ReplaceBlocksOptions) {
  const [replaceSource, setReplaceSource] = useState<MapBlock>({ kind: "terrain", id: "water" })
  const [replaceTarget, setReplaceTarget] = useState<MapBlock>({ kind: "terrain", id: "plain" })
  const changeReplaceBlock = useCallback((slot: ReplaceSlot, block: MapBlock) => {
    if (slot === "source") setReplaceSource(block)
    else setReplaceTarget(block)
    setPicking(null)
  }, [])

  const blockOptions = useMemo<BlockOption[]>(() => {
    const assets = new Map<string, BlockOption>()
    for (const id of docTileOverrides.values()) assets.set(id, { kind: "asset", id, label: id })
    for (const asset of assetLibrary ?? []) {
      if (asset.kind !== "terrain") continue
      assets.set(asset.id, {
        kind: "asset",
        id: asset.id,
        label: `${asset.name || asset.id}（地皮素材）`,
        thumbnailUrl: asset.sha256 ? assetBlobUrl(projectId, asset.id, asset.sha256) : undefined,
      })
    }
    return [
      ...terrainIds.map((id): BlockOption => ({ kind: "terrain", id, label: terrainMeta(id)?.label ?? id })),
      ...assets.values(),
    ]
  }, [assetLibrary, docTileOverrides, projectId])

  const applyReplaceBlocks = useCallback(() => {
    if (!document) return
    if (sameBlock(replaceSource, replaceTarget)) return
    const cells = regionRect
      ? rectCells(regionRect)
      : inspectGrid.flatMap((row, y) => row.map((_, x) => ({ x, y })))
    const matched = matchCells(document, cells, replaceSource.kind, replaceSource.id)
    if (matched.length === 0) {
      notify("info", regionRect ? "选区内没有匹配的源方块。" : "全图没有匹配的源方块。")
      return
    }
    const sourceLabel = blockOptions.find((option) => sameBlock(option, replaceSource))?.label ?? replaceSource.id
    const targetLabel = blockOptions.find((option) => sameBlock(option, replaceTarget))?.label ?? replaceTarget.id
    if (applyEdit(
      `替换方块 ${sourceLabel} → ${targetLabel}（${matched.length} 格）`,
      (doc) => writeCells(doc, matched, replaceTarget.kind, replaceTarget.id).document,
    )) {
      notify("success", `已替换 ${matched.length} 格。`)
    }
  }, [document, replaceSource, replaceTarget, regionRect, inspectGrid, blockOptions, applyEdit, notify])

  return { replaceSource, replaceTarget, changeReplaceBlock, blockOptions, applyReplaceBlocks }
}
