import type { Difficulty } from "./unitDifficulty"
// MapEditorPanels.tsx — 编辑态右栏 Tabs 装配：单位 / 区域（方块替换 + 区域
// 五件套与预设 + 批量指令）/ 预设（参数化方块高度场）/ 素材 / 选中五页签。
// 各页签的具体实现已有独立面板组件（UnitsPanel/ReplacePanel/RegionPanel/
// PresetPanel/BatchPanel/AssetBrushPanel），这里只做装配与
// applyEdit 包装（整笔撤销）。切离「区域」页签时退出吸管模式（保留 brush 取色）。
// 胜利条件已移至 menubar「地图 → 胜利条件…」对话框（VictoryDialog）。
import type { ReactNode } from "react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { applyTerrainStroke, rectCellKeys } from "./regionOps.mjs"
import type { BuildingBatchAction, Rect, RegionSnapshot } from "./regionOps.mjs"
import type { RegionPreset } from "./presetStore.mjs"
import { removeProp, removeUnit, setUnitMeta } from "./shared"
import { terrainMeta } from "./terrain"
import { AssetBrushPanel, type AssetBrushPanelProps, type AssetLibraryEntry } from "./AssetBrushPanel"
import { BatchPanel } from "./BatchPanel"
import type { BlockOption, MapBlock } from "./BlockSelector"
import { EntitiesPanel } from "./EntitiesPanel"
import { PresetPanel, type PresetPanelProps } from "./PresetPanel"
import { RegionPanel } from "./RegionPanel"
import type { RegionResize } from "./regionResize"
import { ReplacePanel, type ReplaceSlot } from "./ReplacePanel"
import { UnitsPanel } from "./UnitsPanel"
import { SelectedPanel, type SelectedMapItem } from "./SelectedPanel"
import type { ApplyEdit } from "./useMapEditor"
import type { DocumentBuildingRef, DocumentPropRef } from "./useDocumentProjections"
import type { BattlefieldDocument, BatchCommand } from "./shared"
import type { UnitSelection, UnitSide, UnitView } from "./types"
import type { UnitPortraits } from "./unitPortraits"

export interface MapEditorPanelsProps {
  difficulty: Difficulty
  onDifficultyChange: (key: Difficulty) => void
  editorTab: string
  footerActions: ReactNode
  onTabChange: (tab: string) => void
  applyEdit: ApplyEdit
  units: UnitView[]
  portraits: UnitPortraits
  selection: UnitSelection | null
  selectedMapItem: SelectedMapItem | null
  grid: string[][]
  onSelectUnit: (unit: UnitView) => void
  onAddCharacter: () => void
  placeSide: UnitSide
  onPlaceSideChange: (side: UnitSide) => void
  placeClassId: string
  onPlaceClassIdChange: (classId: string) => void
  regionRect: Rect | null
  regionResize: RegionResize
  rotationTurns: number
  rotationError: string | null
  onTurnRegion: (direction: -1 | 1) => void
  onApplyRotation: () => void
  selectedTerrain: string
  markTerrainUsed: (terrainId: string) => void
  clipboard: RegionSnapshot | null
  pasteArmed: boolean
  presets: RegionPreset[]
  blockOptions: BlockOption[]
  replaceSource: MapBlock
  replaceTarget: MapBlock
  replacePicking: ReplaceSlot | null
  onReplaceBlockChange: (slot: ReplaceSlot, block: MapBlock) => void
  onToggleReplacePick: (slot: ReplaceSlot) => void
  onApplyReplace: () => void
  onCopyRegion: () => void
  onCutRegion: () => void
  onClearRegionContent: () => void
  onVolumeFill: (zLow: number, zHigh: number) => void
  presetDefaultBlock: MapBlock
  presetBaseZ: number | null
  placingShapePreset: boolean
  onCancelShapePlacement: () => void
  onApplyShapePreset: PresetPanelProps["onApplyShapePreset"]
  onTogglePaste: () => void
  onClearRegionSelection: () => void
  onSavePreset: (name: string) => void
  onApplyPreset: (preset: RegionPreset) => void
  onRenamePreset: (id: string, name: string) => void
  onRemovePreset: (id: string) => void
  onApplyOverride: (assetId: string) => void
  onClearOverride: () => void
  document: BattlefieldDocument
  revision: number
  assetIds: string[]
  onApplyBatch: (commands: BatchCommand[], label: string) => void
  projectId: string
  assets: AssetLibraryEntry[]
  assetsLoading: boolean
  assetsError: string | null
  onRetryAssets: () => void
  torchBrush: Pick<AssetBrushPanelProps, "torchLight" | "onTorchLightChange" | "torches" | "onArmTorch" | "onRemoveTorch" | "torchArmed">
  activeKind: string
  onKindChange: (kind: string) => void
  selectedAssetId: string | null
  onSelectAsset: (id: string | null) => void
  rotation: 0 | 1 | 2 | 3
  onRotationChange: (rotation: 0 | 1 | 2 | 3) => void
  onSelectedBuildingRotationChange: (rotation: 0 | 1 | 2 | 3) => void
  onSelectedBuildingScaleChange: (scale: number) => void
  onSelectedBuildingBatchAction: (action: BuildingBatchAction) => void
  onDeleteSelected: () => void
  docProps: DocumentPropRef[]
  docBuildings: DocumentBuildingRef[]
  hiddenBuildingIds: ReadonlySet<string>
  lockedBuildingIds: ReadonlySet<string>
  onToggleBuildingVisibility: (instanceId: string) => void
  onToggleBuildingLock: (instanceId: string) => void
  onFocusBuilding: (instanceId: string) => void
  onRemoveBuilding: (instanceId: string) => void
  /** 地皮覆盖明细（cellKey → asset_id），「已使用」页签的聚合数据源。 */
  docTileOverrides: Map<string, string>
}

export function MapEditorPanels(props: MapEditorPanelsProps) {
  const {
    editorTab,
    footerActions,
    onTabChange,
    applyEdit,
    units,
    portraits,
    selection,
    selectedMapItem,
    grid,
    onSelectUnit,
    onAddCharacter,
    placeSide,
    onPlaceSideChange,
    placeClassId,
    onPlaceClassIdChange,
    regionRect,
    selectedTerrain,
    markTerrainUsed,
    clipboard,
    pasteArmed,
    presets,
    blockOptions,
    replaceSource,
    replaceTarget,
    replacePicking,
    onReplaceBlockChange,
    onToggleReplacePick,
    onApplyReplace,
    onCopyRegion,
    onCutRegion,
    onClearRegionContent,
    onVolumeFill,
    presetDefaultBlock,
    presetBaseZ,
    onApplyShapePreset,
    onTogglePaste,
    onClearRegionSelection,
    onSavePreset,
    onApplyPreset,
    onRenamePreset,
    onRemovePreset,
    onApplyOverride,
    onClearOverride,
    document,
    revision,
    assetIds,
    onApplyBatch,
    projectId,
    assets,
    assetsLoading,
    assetsError,
    onRetryAssets,
    activeKind,
    onKindChange,
    selectedAssetId,
    onSelectAsset,
    rotation,
    onRotationChange,
    onSelectedBuildingRotationChange,
    onSelectedBuildingScaleChange,
    onSelectedBuildingBatchAction,
    onDeleteSelected,
    docProps,
    docBuildings,
    docTileOverrides,
  } = props

  const selectedBuilding = selectedMapItem?.kind === "building"
    ? docBuildings.find((building) => building.instance_id === selectedMapItem.instanceId) ?? null
    : null
  const selectedBuildingAsset = selectedBuilding
    ? assets.find((asset) => asset.id === selectedBuilding.asset_id) ?? null
    : null
  const selectedCell = selectedMapItem?.kind === "cell"
    ? (() => {
        const terrainId = grid[selectedMapItem.y]?.[selectedMapItem.x]
        if (terrainId === undefined) return null
        const tileAssetId = docTileOverrides.get(`${selectedMapItem.x},${selectedMapItem.y}`)
        return {
          x: selectedMapItem.x,
          y: selectedMapItem.y,
          terrainId,
          terrainName: terrainMeta(terrainId)?.label ?? terrainId,
          tileAsset: tileAssetId ? assets.find((asset) => asset.id === tileAssetId) ?? null : null,
        }
      })()
    : null

  return (
    <Tabs value={editorTab} onValueChange={onTabChange} className="min-h-0 lg:flex-1">
      <TabsList className="grid w-full shrink-0 auto-cols-fr grid-flow-col" aria-label="编辑面板">
        <TabsTrigger value="units">单位</TabsTrigger>
        <TabsTrigger value="region">区域</TabsTrigger>
        <TabsTrigger value="preset">预设</TabsTrigger>
        <TabsTrigger value="asset">素材</TabsTrigger>
        <TabsTrigger value="entities">实体</TabsTrigger>
        <TabsTrigger value="selected">选中</TabsTrigger>
      </TabsList>
      <TabsContent value="units" className="grid content-start gap-4 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
      <UnitsPanel
        isScene={(document as { mapType?: string }).mapType === "scene"}
        difficulty={props.difficulty}
        onDifficultyChange={props.onDifficultyChange}
        limit={(document as { deploymentLimit?: number }).deploymentLimit}
        onLimitChange={(deploymentLimit) => applyEdit("修改我方出场上限", (doc) => ({ ...doc, deploymentLimit }))}
        units={units}
        portraits={portraits}
        assets={assets}
        selection={selection}
        onSelectUnit={onSelectUnit}
        onAddCharacter={onAddCharacter}
        onEditUnitMeta={(side, index, meta) =>
          applyEdit("编辑单位属性", (doc) => setUnitMeta(doc, side, index, meta))
        }
        onRemoveUnit={(side, index) => applyEdit("删除单位", (doc) => removeUnit(doc, side, index))}
      />
      </TabsContent>
      <TabsContent value="region" className="grid content-start gap-4 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
       <ReplacePanel
        rect={regionRect}
        options={blockOptions}
        source={replaceSource}
        target={replaceTarget}
        picking={replacePicking}
        onChange={onReplaceBlockChange}
        onTogglePick={onToggleReplacePick}
        onApply={onApplyReplace}
       />
       <RegionPanel
        rect={regionRect}
        resize={props.regionResize}
        rotationTurns={props.rotationTurns}
        rotationError={props.rotationError}
        onTurn={props.onTurnRegion}
        onApplyRotation={props.onApplyRotation}
        cols={grid[0]?.length ?? 0}
        rows={grid.length}
        terrainLabel={terrainMeta(selectedTerrain)?.label ?? selectedTerrain}
        clipboard={clipboard}
        pasteArmed={pasteArmed}
        presets={presets}
        onFill={() => {
          if (!regionRect) return
          const keys = rectCellKeys(regionRect)
          applyEdit(`区域填充（${keys.length} 格）`, (doc) => applyTerrainStroke(doc, keys, selectedTerrain))
          markTerrainUsed(selectedTerrain)
        }}
        onCopy={onCopyRegion}
        onCut={onCutRegion}
        onClearRegion={onClearRegionContent}
        onVolumeFill={onVolumeFill}
        onTogglePaste={onTogglePaste}
        onClear={onClearRegionSelection}
        onSavePreset={onSavePreset}
        onApplyPreset={onApplyPreset}
        onRenamePreset={onRenamePreset}
        onRemovePreset={onRemovePreset}
        onApplyOverride={onApplyOverride}
        onClearOverride={onClearOverride}
       />
       <BatchPanel
        document={document as never}
        revision={revision}
        selection={regionRect}
        assetIds={assetIds}
        onApply={onApplyBatch}
      />
      </TabsContent>
      <TabsContent value="preset" className="grid content-start gap-4 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
         <PresetPanel
           regionRect={regionRect}
           baseZ={presetBaseZ}
           placing={props.placingShapePreset}
           onCancelPlacement={props.onCancelShapePlacement}
           blockOptions={blockOptions}
           defaultBlock={presetDefaultBlock}
           onApplyShapePreset={onApplyShapePreset}
         />
      </TabsContent>
      <TabsContent value="asset" className="flex min-h-0 flex-col gap-4 text-sm">
      <AssetBrushPanel
        isScene={(document as { mapType?: string }).mapType === "scene"}
        {...props.torchBrush}
        projectId={projectId}
        assets={assets}
        loading={assetsLoading}
        error={assetsError}
        onRetry={onRetryAssets}
        activeKind={activeKind}
        onKindChange={onKindChange}
        selectedId={selectedAssetId}
        onSelect={onSelectAsset}
        rotation={rotation}
        onRotationChange={onRotationChange}
        placeSide={placeSide}
        onPlaceSideChange={onPlaceSideChange}
        placeClassId={placeClassId}
        onPlaceClassIdChange={onPlaceClassIdChange}
        docProps={docProps}
        docBuildings={docBuildings}
        docTileOverrides={docTileOverrides}
        unitAssetIds={units.flatMap((unit) =>
          typeof unit.assetId === "string" && unit.assetId.length > 0 ? [unit.assetId] : [],
        )}
        onRemoveProp={(index) => applyEdit(`删除植物 #${index + 1}`, (doc) => removeProp(doc, index))}
        onRemoveBuilding={props.onRemoveBuilding}
      />
      </TabsContent>
      <TabsContent value="entities" className="grid content-start gap-4 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
        <EntitiesPanel
          projectId={projectId}
          buildings={docBuildings}
          assets={assets}
          hiddenBuildingIds={props.hiddenBuildingIds}
          lockedBuildingIds={props.lockedBuildingIds}
          onToggleBuildingVisibility={props.onToggleBuildingVisibility}
          onToggleBuildingLock={props.onToggleBuildingLock}
          onFocusBuilding={props.onFocusBuilding}
          onRemoveBuilding={props.onRemoveBuilding}
        />
      </TabsContent>
      <TabsContent value="selected" className="grid content-start gap-4 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
        <SelectedPanel
          projectId={projectId}
          selection={selectedMapItem}
          building={selectedBuilding}
          buildingAsset={selectedBuildingAsset}
          onAssetSaved={onRetryAssets}
          cell={selectedCell}
          onBuildingRotationChange={onSelectedBuildingRotationChange}
          onBuildingScaleChange={onSelectedBuildingScaleChange}
          onBuildingBatchAction={onSelectedBuildingBatchAction}
          onDelete={onDeleteSelected}
        />
      </TabsContent>
      <div role="group" aria-label="地图操作" className="flex shrink-0 flex-wrap gap-2 border-t pt-2">
        {footerActions}
      </div>
    </Tabs>
  )
}
