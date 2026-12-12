import { Eye, EyeOff, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { assetThumbnailUrl } from "../assets/api"
import { AssetThumbnail, type AssetLibraryEntry } from "./AssetBrushPanel"
import type { DocumentBuildingRef } from "./useDocumentProjections"

interface EntitiesPanelProps {
  projectId: string
  buildings: DocumentBuildingRef[]
  assets: AssetLibraryEntry[]
  hiddenBuildingIds: ReadonlySet<string>
  onToggleBuildingVisibility: (instanceId: string) => void
  onRemoveBuilding: (instanceId: string) => void
}

export function EntitiesPanel({
  projectId, buildings, assets, hiddenBuildingIds, onToggleBuildingVisibility, onRemoveBuilding,
}: EntitiesPanelProps) {
  if (!buildings.length) return <p className="p-3 text-xs text-muted-foreground">地图上还没有建筑。</p>

  const assetsById = new Map(assets.map((asset) => [asset.id, asset]))
  return (
    <ul className="divide-y rounded-md border" aria-label="地图建筑">
      {buildings.map(({ instance_id, asset_id, x, y }) => {
        const asset = assetsById.get(asset_id)
        const name = asset?.name ?? asset_id
        const thumbnailPath = asset?.sha256 ? assetThumbnailUrl(projectId, asset.id, asset.sha256) : null
        const hidden = hiddenBuildingIds.has(instance_id)
        const visibilityLabel = hidden ? "显示建筑" : "隐藏建筑"
        return (
          <li key={instance_id} className="group/building flex items-center gap-1 px-2 py-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className={hidden ? "text-muted-foreground" : undefined}
              title={visibilityLabel}
              aria-label={`${visibilityLabel} ${name}（${instance_id}）`}
              onClick={() => onToggleBuildingVisibility(instance_id)}
            >
              {hidden ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            </Button>
            <AssetThumbnail path={thumbnailPath} kind="building" />
            <div className="min-w-0 flex-1" title={name}>
              <p className="truncate text-sm font-medium">{name}</p>
              <p className="truncate text-xs text-muted-foreground">{instance_id} · X{x + 1} / Y{y + 1}</p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-destructive pointer-fine:opacity-0 group-hover/building:opacity-100 group-focus-within/building:opacity-100"
              title="删除建筑"
              aria-label={`删除建筑 ${name}（${instance_id}）`}
              onClick={() => onRemoveBuilding(instance_id)}
            >
              <Trash2 aria-hidden />
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
