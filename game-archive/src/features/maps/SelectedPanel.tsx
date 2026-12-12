import { useId, useState } from "react"
import { useAssetImage } from "../assets/useAssetImage"
import { assetThumbnailUrl } from "../assets/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { RotateCcw, RotateCw, Trash2 } from "lucide-react"
import { scaledBuildingFootprint } from "../../../shared/battlefield.mjs"
import type { AssetLibraryEntry } from "./AssetBrushPanel"
import type { DocumentBuildingRef } from "./useDocumentProjections"

export type SelectedMapItem =
  | { kind: "building"; instanceId: string }
  | { kind: "cell"; x: number; y: number }

interface SelectedPanelProps {
  projectId: string
  selection: SelectedMapItem | null
  building: DocumentBuildingRef | null
  buildingAsset: AssetLibraryEntry | null
  cell: { x: number; y: number; terrainId: string; terrainName: string; tileAsset: AssetLibraryEntry | null } | null
  onBuildingRotationChange: (rotation: 0 | 1 | 2 | 3) => void
  onBuildingScaleChange: (scale: number) => void
  onDelete: () => void
}

const ROTATION_LABELS = ["0°", "90°", "180°", "270°"] as const
const MIN_BUILDING_SCALE = 0.5
const MAX_BUILDING_SCALE = 4

function BuildingSizeField({ baseWidth, baseHeight, scale, onScaleChange }: {
  baseWidth: number
  baseHeight: number
  scale: number
  onScaleChange: (scale: number) => void
}) {
  const inputId = useId()
  const [draftWidth, setDraftWidth] = useState<string | null>(null)
  const minWidth = baseWidth * MIN_BUILDING_SCALE
  const maxWidth = baseWidth * MAX_BUILDING_SCALE

  return (
    <div className="grid gap-1 text-xs">
      <label htmlFor={inputId} className="text-muted-foreground">网格宽度（格）</label>
      <Input
        id={inputId}
        type="number"
        inputMode="decimal"
        min={minWidth}
        max={maxWidth}
        step="0.01"
        value={draftWidth ?? Number((baseWidth * scale).toFixed(2))}
        onChange={(event) => setDraftWidth(event.currentTarget.value)}
        onBlur={(event) => {
          const width = event.currentTarget.valueAsNumber
          if (draftWidth !== null && width >= minWidth && width <= maxWidth) {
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
      <span className="text-muted-foreground">网格高度 {Number((baseHeight * scale).toFixed(2))} 格（等比联动）</span>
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

export function SelectedPanel({
  projectId,
  selection,
  building,
  buildingAsset,
  cell,
  onBuildingRotationChange,
  onBuildingScaleChange,
  onDelete,
}: SelectedPanelProps) {
  if (!selection) {
    return <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">点击地图中的建筑或方块查看素材信息。</p>
  }

  if (selection.kind === "building") {
    if (!building) {
      return <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">选中的建筑已不存在。</p>
    }
    const scale = building.scale ?? 1
    const footprint = scaledBuildingFootprint(buildingAsset?.footprint, scale)
    const isRotated = building.rotation % 2 === 1
    const baseWidth = (isRotated ? buildingAsset?.footprint?.h : buildingAsset?.footprint?.w) ?? 1
    const baseHeight = (isRotated ? buildingAsset?.footprint?.w : buildingAsset?.footprint?.h) ?? 1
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
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">实例</dt><dd>{building.instance_id}</dd>
          <dt className="text-muted-foreground">位置</dt><dd>X{building.x + 1} / Y{building.y + 1}</dd>
          <dt className="text-muted-foreground">角度</dt><dd>{ROTATION_LABELS[building.rotation % 4]}</dd>
          <dt className="text-muted-foreground">缩放</dt><dd>×{scale.toFixed(2)}</dd>
          <dt className="text-muted-foreground">占地（向上取整）</dt>
          <dd>{footprintWidth}×{footprintHeight} 格</dd>
        </dl>
        <BuildingSizeField
          key={`${building.instance_id}:${building.rotation}`}
          baseWidth={baseWidth}
          baseHeight={baseHeight}
          scale={scale}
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
