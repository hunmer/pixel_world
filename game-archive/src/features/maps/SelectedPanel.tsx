import { useId, useState } from "react"
import { useAssetImage } from "../assets/useAssetImage"
import { assetThumbnailUrl } from "../assets/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { BuildingAssetEditor } from "../assets/editor/BuildingAssetEditor"
import { FeedbackProvider } from "../assets/feedback"
import { useAssets } from "../assets/useAssets"
import { Pencil, RotateCcw, RotateCw, Trash2, ZoomIn, ZoomOut } from "lucide-react"
import { scaledBuildingFootprint } from "../../../shared/battlefield.mjs"
import type { AssetLibraryEntry } from "./AssetBrushPanel"
import type { DocumentBuildingRef, DocumentPropRef } from "./useDocumentProjections"
import { buildingGridWidth, stepBuildingScale, type BuildingBatchAction } from "./regionOps.mjs"

export type SelectedMapItem =
  | { kind: "building"; instanceId: string }
  | { kind: "cell"; x: number; y: number }
  | { kind: "scenery"; buildingIds: string[]; plants: DocumentPropRef[] }

interface SelectedPanelProps {
  projectId: string
  selection: SelectedMapItem | null
  building: DocumentBuildingRef | null
  buildingAsset: AssetLibraryEntry | null
  onAssetSaved: () => void
  cell: { x: number; y: number; terrainId: string; terrainName: string; tileAsset: AssetLibraryEntry | null } | null
  onBuildingRotationChange: (rotation: 0 | 1 | 2 | 3) => void
  onBuildingScaleChange: (scale: number) => void
  onBuildingBatchAction: (action: BuildingBatchAction) => void
  onDelete: () => void
}

const ROTATION_LABELS = ["0°", "90°", "180°", "270°"] as const
const MIN_BUILDING_SCALE = 0.5
const MAX_BUILDING_SCALE = 4

interface BuildingActionsPopoverProps extends Pick<SelectedPanelProps, "onBuildingRotationChange" | "onBuildingScaleChange" | "onDelete"> {
  building: DocumentBuildingRef
  footprint: AssetLibraryEntry["footprint"]
  clientX: number
  clientY: number
  onClose: () => void
}

export function BuildingActionsPopover({
  building, footprint, clientX, clientY, onBuildingRotationChange, onBuildingScaleChange, onDelete, onClose,
}: BuildingActionsPopoverProps) {
  const scale = building.scale ?? 1
  const baseWidth = buildingGridWidth(building.rotation, footprint)
  const largerScale = stepBuildingScale(baseWidth, scale, 1)
  const smallerScale = stepBuildingScale(baseWidth, scale, -1)
  const actions = [
    {
      label: "顺时针旋转",
      icon: RotateCw,
      run: () => onBuildingRotationChange(((building.rotation + 1) % 4) as 0 | 1 | 2 | 3),
    },
    {
      label: "逆时针旋转",
      icon: RotateCcw,
      run: () => onBuildingRotationChange(((building.rotation + 3) % 4) as 0 | 1 | 2 | 3),
    },
    {
      label: "放大尺寸",
      icon: ZoomIn,
      disabled: largerScale === undefined,
      run: () => { if (largerScale !== undefined) onBuildingScaleChange(largerScale) },
    },
    {
      label: "缩小尺寸",
      icon: ZoomOut,
      disabled: smallerScale === undefined,
      run: () => { if (smallerScale !== undefined) onBuildingScaleChange(smallerScale) },
    },
    { label: "删除建筑", icon: Trash2, run: onDelete, destructive: true },
  ]
  return (
    <Popover open onOpenChange={(open) => { if (!open) onClose() }}>
      <PopoverAnchor asChild>
        <span aria-hidden className="pointer-events-none fixed size-px" style={{ left: clientX, top: clientY }} />
      </PopoverAnchor>
      <PopoverContent side="top" sideOffset={8} collisionPadding={8} aria-label="建筑常用操作" className="flex w-auto gap-1 p-1.5">
        {actions.map(({ label, icon: Icon, run, disabled, destructive }) => (
          <Button
            key={label}
            type="button"
            variant={destructive ? "destructive" : "ghost"}
            size="icon-sm"
            aria-label={label}
            title={label}
            disabled={disabled}
            onClick={run}
          >
            <Icon aria-hidden />
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  )
}

function BuildingSizeField({ baseWidth, footprintWidth, footprintHeight, onScaleChange }: {
  baseWidth: number
  footprintWidth: number
  footprintHeight: number
  onScaleChange: (scale: number) => void
}) {
  const inputId = useId()
  const [draftWidth, setDraftWidth] = useState<string | null>(null)
  const minWidth = Math.ceil(baseWidth * MIN_BUILDING_SCALE)
  const maxWidth = baseWidth * MAX_BUILDING_SCALE

  return (
    <div className="grid gap-1 text-xs">
      <label htmlFor={inputId} className="text-muted-foreground">网格宽度（格）</label>
      <Input
        id={inputId}
        type="number"
        inputMode="numeric"
        min={minWidth}
        max={maxWidth}
        step={1}
        value={draftWidth ?? footprintWidth}
        onChange={(event) => setDraftWidth(event.currentTarget.value)}
        onBlur={(event) => {
          const width = event.currentTarget.valueAsNumber
          const validWidth = Number.isInteger(width) && width >= minWidth && width <= maxWidth
          if (draftWidth !== null && validWidth && width !== footprintWidth) {
            onScaleChange(width / baseWidth)
          }
          setDraftWidth(null)
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            event.currentTarget.blur()
          }
        }}
      />
      <span className="text-muted-foreground">网格高度 {footprintHeight} 格（等比向上取整）</span>
    </div>
  )
}

function AssetPreview({ projectId, asset }: { projectId: string; asset: AssetLibraryEntry | null }) {
  const path = asset?.sha256 ? assetThumbnailUrl(projectId, asset.id, asset.sha256) : null
  const src = useAssetImage(path)
  return src ? (
    <img src={src} alt="" className="size-12 shrink-0 rounded border bg-muted object-contain" />
  ) : (
    <span className="flex size-12 shrink-0 items-center justify-center rounded border bg-muted text-[10px] text-muted-foreground">
      无预览
    </span>
  )
}

function BuildingEditDialog({ projectId, asset, onSaved, onClose }: {
  projectId: string
  asset: AssetLibraryEntry
  onSaved: () => void
  onClose: () => void
}) {
  const controller = useAssets(projectId, { assetId: asset.id, onSaved })
  function close() {
    if (controller.saving || controller.uploading) return
    if (controller.dirty && !window.confirm("放弃未保存的建筑修改？")) return
    onClose()
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-[min(94vw,76rem)]"
        onKeyDown={(event) => event.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>编辑建筑 · {asset.name}</DialogTitle>
          <DialogDescription>修改项目共享素材 {asset.id}，所有引用它的建筑都会受影响。替换图片会立即上传。</DialogDescription>
        </DialogHeader>
        {controller.form?.kind === "building" ? (
          <BuildingAssetEditor controller={controller} />
        ) : (
          <p role="status">{controller.listError || (controller.form ? "素材类型不匹配" : "正在加载建筑素材…")}</p>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function SelectedPanel({
  projectId,
  selection,
  building,
  buildingAsset,
  onAssetSaved,
  cell,
  onBuildingRotationChange,
  onBuildingScaleChange,
  onBuildingBatchAction,
  onDelete,
}: SelectedPanelProps) {
  const [editingId, setEditingId] = useState<string | null>(null)
  if (!selection) {
    return <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">点击建筑或方块查看详情，按住 Ctrl 点击建筑或植物可多选。</p>
  }

  if (selection.kind === "scenery") {
    const buildingCount = selection.buildingIds.length
    const plantCount = selection.plants.length
    if (buildingCount + plantCount === 0) return <p className="text-xs text-muted-foreground">所选建筑或植物已不存在。</p>
    return (
      <section className="grid content-start gap-3 text-sm" aria-label="批量编辑">
        <p className="text-muted-foreground">已选 {buildingCount} 座建筑 · {plantCount} 株植物</p>
        {buildingCount > 0 && (
          <div className="grid grid-cols-2 gap-2" aria-label="批量调整建筑">
            <Button type="button" size="sm" variant="outline" onClick={() => onBuildingBatchAction("clockwise")}>
              <RotateCw aria-hidden />顺时针旋转
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => onBuildingBatchAction("counterclockwise")}>
              <RotateCcw aria-hidden />逆时针旋转
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => onBuildingBatchAction("grow")}>
              <ZoomIn aria-hidden />放大尺寸
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => onBuildingBatchAction("shrink")}>
              <ZoomOut aria-hidden />缩小尺寸
            </Button>
          </div>
        )}
        <Button type="button" size="sm" variant="destructive" onClick={onDelete}>
          <Trash2 aria-hidden />删除所选
        </Button>
      </section>
    )
  }

  if (selection.kind === "building") {
    if (!building) {
      return <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">选中的建筑已不存在。</p>
    }
    const scale = building.scale ?? 1
    const footprint = scaledBuildingFootprint(buildingAsset?.footprint, scale)
    const isRotated = building.rotation % 2 === 1
    const baseWidth = buildingGridWidth(building.rotation, buildingAsset?.footprint)
    const footprintWidth = isRotated ? footprint.h : footprint.w
    const footprintHeight = isRotated ? footprint.w : footprint.h
    return (
      <section className="grid content-start gap-3 text-sm" aria-label="选中建筑信息">
        <div className="flex items-center gap-3 rounded-md border p-3">
          <AssetPreview projectId={projectId} asset={buildingAsset} />
          <div className="min-w-0">
            <p className="truncate font-medium">{buildingAsset?.name ?? "未知建筑素材"}</p>
            <p className="truncate text-xs text-muted-foreground">{building.asset_id}</p>
          </div>
          <Button type="button" size="sm" variant="outline" className="ml-auto shrink-0"
            disabled={buildingAsset?.kind !== "building"} onClick={() => setEditingId(building.asset_id)}>
            <Pencil aria-hidden />编辑建筑
          </Button>
        </div>
        {buildingAsset && editingId === buildingAsset.id && (
          <FeedbackProvider>
            <BuildingEditDialog projectId={projectId} asset={buildingAsset} onSaved={onAssetSaved} onClose={() => setEditingId(null)} />
          </FeedbackProvider>
        )}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">实例</dt><dd>{building.instance_id}</dd>
          <dt className="text-muted-foreground">位置</dt><dd>X{building.x + 1} / Y{building.y + 1}</dd>
          <dt className="text-muted-foreground">角度</dt><dd>{ROTATION_LABELS[building.rotation % 4]}</dd>
        </dl>
        <BuildingSizeField
          key={`${building.instance_id}:${building.rotation}`}
          baseWidth={baseWidth}
          footprintWidth={footprintWidth}
          footprintHeight={footprintHeight}
          onScaleChange={onBuildingScaleChange}
        />
        <div className="grid grid-cols-4 gap-1" aria-label="建筑角度">
          {ROTATION_LABELS.map((label, rotation) => (
            <Button
              key={label}
              type="button"
              size="sm"
              variant={building.rotation % 4 === rotation ? "secondary" : "outline"}
              aria-pressed={building.rotation % 4 === rotation}
              onClick={() => onBuildingRotationChange(rotation as 0 | 1 | 2 | 3)}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => onBuildingRotationChange(((building.rotation + 3) % 4) as 0 | 1 | 2 | 3)}>
            <RotateCcw aria-hidden />逆时针
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => onBuildingRotationChange(((building.rotation + 1) % 4) as 0 | 1 | 2 | 3)}>
            <RotateCw aria-hidden />顺时针
          </Button>
        </div>
        <Button type="button" size="sm" variant="destructive" onClick={onDelete}>
          <Trash2 aria-hidden />删除建筑
        </Button>
      </section>
    )
  }

  if (!cell) {
    return <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">所选方块已超出当前地图范围。</p>
  }

  return (
    <section className="grid content-start gap-3 text-sm" aria-label="选中方块信息">
      <div className="flex items-center gap-3 rounded-md border p-3">
        <AssetPreview projectId={projectId} asset={cell.tileAsset} />
        <div className="min-w-0">
          <p className="font-medium">{cell.tileAsset?.name ?? cell.terrainName}</p>
          <p className="truncate text-xs text-muted-foreground">{cell.tileAsset?.id ?? cell.terrainId}</p>
        </div>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">坐标</dt><dd>X{cell.x + 1} / Y{cell.y + 1}</dd>
        <dt className="text-muted-foreground">地形</dt><dd>{cell.terrainName}（{cell.terrainId}）</dd>
        {cell.tileAsset && <><dt className="text-muted-foreground">地皮覆盖</dt><dd className="truncate">{cell.tileAsset.name}（{cell.tileAsset.id}）</dd></>}
      </dl>
      <Button type="button" size="sm" variant="destructive" onClick={onDelete}>
        <Trash2 aria-hidden />删除方块
      </Button>
    </section>
  )
}
