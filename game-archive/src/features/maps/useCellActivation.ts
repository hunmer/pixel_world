// useCellActivation.ts — 网格点击调度（两种画布 onActivate 的公共实现）：按
// 当前工具/模式把一次格点激活分发到对应功能 —— 吸管取样（替换源/目标方块）、
// 区域粘贴落点、胜利目标格拾取、素材摆放（地皮/植物/建筑/角色）、地形绘制
// （键盘激活单格）、橡皮擦（键盘激活单格）、放置单位、洪水填充、取色
// （覆盖 → 植物 → 地形，Godot 三元组取色顺序）、select 的选单位/移动单位。
// 高度笔刷与区域移动的拖动由 useRegionEditing 提交，点击不再处理。
// 所有写操作走 applyEdit（整笔撤销）。fromKeyboard 为键盘激活（方向导航 +
// Enter/空格）：pointerup 已提交的场景下避免重复绘制。
import { useCallback, type Dispatch, type SetStateAction } from "react"
import {
  attachUnitAsset,
  eraseScenery,
  isTerrainId,
  moveUnit,
  placeBuilding,
  placeProp,
  placeUnit,
  setTileOverride,
  setVictory,
} from "./shared"
import { applyRegionPaste, applyTerrainStroke, brushCellKeys, cellKey } from "./regionOps.mjs"
import type { RegionSnapshot } from "./regionOps.mjs"
import { floodFillTerrain } from "./paintOps.mjs"
import type { MapBlock } from "./BlockSelector"
import type { ReplaceSlot } from "./ReplacePanel"
import type { AssetLibraryEntry } from "./AssetBrushPanel"
import { setMapTorch, type TorchLightSettings } from "./torchBrush.mjs"
import type { NotifyFn } from "./feedback"
import { terrainMeta } from "./terrain"
import type { BattlefieldDocument } from "./shared"
import type { ApplyEdit } from "./useMapEditor"
import type { DocumentPropRef } from "./useDocumentProjections"
import type { EditorTool, UnitSelection, UnitSide, UnitView, VictoryView } from "./types"

export interface CellActivationContext {
  picking: "brush" | ReplaceSlot | null
  changeReplaceBlock: (slot: ReplaceSlot, block: MapBlock) => void
  docTileOverrides: Map<string, string>
  inspectGrid: string[][]
  pasteArmed: boolean
  clipboard: RegionSnapshot | null
  applyEdit: ApplyEdit
  notify: NotifyFn
  setPasteArmed: Dispatch<SetStateAction<boolean>>
  seizePicking: boolean
  setSeizePicking: Dispatch<SetStateAction<boolean>>
  victory: VictoryView | null
  tool: EditorTool
  selectedAsset: AssetLibraryEntry | null
  torchLight: TorchLightSettings | null
  buildingRotation: 0 | 1 | 2 | 3
  buildingFootprints: Record<string, { w: number; h: number }>
  lockedBuildingIds: ReadonlySet<string>
  placeSide: UnitSide
  placeClassId: string
  units: UnitView[]
  selection: UnitSelection | null
  setSelection: Dispatch<SetStateAction<UnitSelection | null>>
  selectedTerrain: string
  brushSize: number
  markTerrainUsed: (terrainId: string) => void
  selectRecentTerrain: (terrainId: string) => void
  docProps: DocumentPropRef[]
  assetLibrary: AssetLibraryEntry[] | null
  setAssetKind: Dispatch<SetStateAction<string>>
  setSelectedAssetId: Dispatch<SetStateAction<string | null>>
  setPicking: Dispatch<SetStateAction<"brush" | ReplaceSlot | null>>
}

export function useCellActivation(ctx: CellActivationContext) {
  const {
    picking,
    changeReplaceBlock,
    docTileOverrides,
    inspectGrid,
    pasteArmed,
    clipboard,
    applyEdit,
    notify,
    setPasteArmed,
    seizePicking,
    setSeizePicking,
    victory,
    tool,
    selectedAsset,
    torchLight,
    buildingRotation,
    buildingFootprints,
    lockedBuildingIds,
    placeSide,
    placeClassId,
    units,
    selection,
    setSelection,
    selectedTerrain,
    brushSize,
    markTerrainUsed,
    selectRecentTerrain,
    docProps,
    assetLibrary,
    setAssetKind,
    setSelectedAssetId,
    setPicking,
  } = ctx

  return useCallback(
    (x: number, y: number, fromKeyboard = false) => {
      if (picking === "source" || picking === "target") {
        const overrideId = docTileOverrides.get(cellKey(x, y))
        const terrainId = inspectGrid[y]?.[x]
        if (overrideId) changeReplaceBlock(picking, { kind: "asset", id: overrideId })
        else if (isTerrainId(terrainId)) changeReplaceBlock(picking, { kind: "terrain", id: terrainId })
        return
      }
      // 粘贴模式：本次点击为快照左上角落点；越界/碰撞由共享命令整笔拒绝。
      if (pasteArmed && clipboard) {
        let dropped = 0
        applyEdit(
          `粘贴区域（${clipboard.width}×${clipboard.height}）`,
          (doc) => {
            const result = applyRegionPaste(doc, clipboard, x, y)
            dropped = result.droppedUnits
            return result.document
          },
        )
        setPasteArmed(false)
        if (dropped > 0) {
          notify("warning", `粘贴已丢弃 ${dropped} 个单位（落点不可驻留或已被占用）。`)
        }
        return
      }
      if (seizePicking && victory?.editable) {
        applyEdit("设置目标格", (doc) => setVictory(doc, { type: "seize", cell: [x, y] }))
        setSeizePicking(false)
        return
      }
      if (tool === "asset") {
        if (torchLight !== null) {
          applyEdit("摆放火把", (doc) => setMapTorch(doc, x, y, torchLight))
          return
        }
        if (selectedAsset === null) {
          notify("info", "先在右侧素材面板选择一个素材。")
          return
        }
        if (selectedAsset.kind === "terrain") {
          applyEdit("地皮覆盖", (doc) => setTileOverride(doc, x, y, selectedAsset.id))
        } else if (selectedAsset.kind === "plant") {
          applyEdit("摆放植物", (doc) => placeProp(doc, selectedAsset.id, x, y))
        } else if (selectedAsset.kind === "building") {
          applyEdit("摆放建筑", (doc) =>
            placeBuilding(doc, { assetId: selectedAsset.id, x, y, rotation: buildingRotation }, { footprints: buildingFootprints }),
          )
        } else if (selectedAsset.kind === "character") {
          applyEdit("放置角色单位", (doc) => {
            const side = (doc as Record<string, unknown>)[placeSide]
            const index = Array.isArray(side) ? side.length : 0
            return attachUnitAsset(placeUnit(doc, placeSide, placeClassId, x, y), placeSide, index, selectedAsset.id)
          })
        } else {
          notify("info", "未知素材类型，无法摆放。")
        }
        return
      }
      if (tool === "terrain") {
        // 指针绘制已在 pointerup 提交，键盘激活则直接绘制一格。
        if (fromKeyboard && applyEdit("绘制地形", (doc) => applyTerrainStroke(doc, brushCellKeys(inspectGrid, x, y, brushSize), selectedTerrain))) {
          markTerrainUsed(selectedTerrain)
        }
        return
      }
      if (tool === "erase") {
        if (fromKeyboard) applyEdit("擦除建筑和植物", (doc) => eraseScenery(doc, [cellKey(x, y)], buildingFootprints, lockedBuildingIds))
        return
      }
      if (tool === "place") {
        applyEdit("放置单位", (doc) => placeUnit(doc, placeSide, placeClassId, x, y))
        return
      }
      // 洪水填充：单击即整片连通域填充（一次一步撤销）。
      if (tool === "fill") {
        let fillCount = 0
        applyEdit("地形填充", (doc) => {
          const result = floodFillTerrain(doc, x, y, selectedTerrain)
          fillCount = result.count
          return result.document as BattlefieldDocument
        })
        markTerrainUsed(selectedTerrain)
        if (fillCount === 0) notify("info", "该连通域已是所选地形。")
        return
      }
      // 取色：覆盖 → 植物 → 地形（Godot 三元组取色顺序）。
      if (tool === "pick") {
        const pickAsset = (assetId: string, what: string) => {
          const entry = (assetLibrary ?? []).find((item) => item.id === assetId)
          if (entry) {
            setAssetKind(entry.kind)
            setSelectedAssetId(assetId)
            setPicking(null)
            notify("success", `已选中${what}素材：${assetId}。`)
          } else {
            notify("error", `该格${what}素材 ${assetId} 不在项目素材库中，无法选中。`)
          }
        }
        const overrideId = docTileOverrides.get(cellKey(x, y))
        if (overrideId) {
          pickAsset(overrideId, "贴图覆盖")
          return
        }
        const prop = docProps.find((item) => item.x === x && item.y === y)
        if (prop) {
          pickAsset(prop.asset_id, "植物")
          return
        }
        const terrainId = inspectGrid[y]?.[x]
        if (typeof terrainId === "string" && isTerrainId(terrainId)) {
          selectRecentTerrain(terrainId)
          setPicking(null)
          notify("success", `已选中地形笔刷：${terrainMeta(terrainId)?.label ?? terrainId}。`)
        }
        return
      }
      // 区域移动由 useRegionEditing 处理拖动和方向键。
      if (tool === "move") {
        return
      }
      // 高度工具的提交走 pointerup 的笔刷路径（单击=单格笔刷），click 不再做事，
      // 更不能落入 select 分支误选/移动单位。
      if (tool === "height-raise" || tool === "height-lower") {
        return
      }
      // select：优先选中新单位；否则移动已选单位。
      const hit = units.find((unit) => unit.x === x && unit.y === y) ?? null
      if (hit) {
        setSelection({ side: hit.side, index: hit.index })
        return
      }
      if (selection) {
        const from = units.find((unit) => unit.side === selection.side && unit.index === selection.index)
        if (from && (from.x !== x || from.y !== y)) {
          applyEdit("移动单位", (doc) => moveUnit(doc, selection.side, selection.index, x, y))
        }
        setSelection(null)
      }
    },
    [picking, changeReplaceBlock, seizePicking, pasteArmed, clipboard, victory, tool, notify, applyEdit, markTerrainUsed, selectedTerrain, brushSize, placeSide, placeClassId, units, selection, selectedAsset, torchLight, buildingRotation, buildingFootprints, lockedBuildingIds, inspectGrid, docTileOverrides, docProps, assetLibrary, selectRecentTerrain],
  )
}
