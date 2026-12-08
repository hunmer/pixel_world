// AssetBrushPanel.tsx — 素材摆放面板：从项目素材库选择素材，配合「素材摆放」
// 工具在画布上点击应用（地皮→tile_overrides 覆盖、植物→props 引用、建筑→
// buildings 四朝向摆放、角色→放单位并附 asset_id 引用）。同时列出当前地图
// 已有引用并提供删除入口。所有写操作由 MapWorkspace 走 applyEdit（整笔撤销）。
// 面板不自带外层卡片容器，直接填满「素材」页签高度（素材列表内部滚动）。
import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { assetThumbnailUrl } from "../assets/api"
import { useAssetImage } from "../assets/useAssetImage"
import { listProfessions } from "./professions"
import type { SceneAssetRenderMeta } from "./sceneBillboard.mjs"
import type { UnitSide } from "./types"

function AssetThumbnail({ path }: { path: string | null }) {
  const src = useAssetImage(path)
  return src ? (
    <img src={src} alt="" className="h-8 w-8 shrink-0 rounded border object-contain" />
  ) : (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded border bg-muted text-[10px] text-muted-foreground">
      无图
    </span>
  )
}

/** 素材库条目（服务端 library.json 归一化后的最小形状）。 */
export interface AssetLibraryEntry {
  id: string
  kind: string
  name: string
  sha256?: string
  bytes?: number
  footprint?: { w: number; h: number }
  /** 服务端 descriptor 的 render 元数据（3D 视图真实贴图摆放用）。 */
  render?: SceneAssetRenderMeta | null
}

export interface AssetBrushPanelProps {
  projectId: string
  assets: AssetLibraryEntry[]
  loading: boolean
  error: string | null
  onRetry: () => void
  selectedId: string | null
  onSelect: (id: string | null) => void
  rotation: 0 | 1 | 2 | 3
  onRotationChange: (rotation: 0 | 1 | 2 | 3) => void
  placeSide: UnitSide
  onPlaceSideChange: (side: UnitSide) => void
  placeClassId: string
  onPlaceClassIdChange: (classId: string) => void
  docProps: { x: number; y: number; asset_id: string }[]
  docBuildings: { instance_id: string; asset_id: string; x: number; y: number; rotation: number }[]
  docOverrideCount: number
  docUnitAssetCount: number
  onRemoveProp: (index: number) => void
  onRemoveBuilding: (instanceId: string) => void
}

const KIND_TABS = [
  { kind: "terrain", label: "地皮" },
  { kind: "plant", label: "植物" },
  { kind: "building", label: "建筑" },
  { kind: "character", label: "角色" },
] as const

const ROTATION_LABELS = ["0°（正面）", "90°", "180°", "270°"] as const

function rotatedFootprint(entry: AssetLibraryEntry | null, rotation: number) {
  const w = entry?.footprint?.w ?? 1
  const h = entry?.footprint?.h ?? 1
  return rotation % 2 === 1 ? { w: h, h: w } : { w, h }
}

export function AssetBrushPanel(props: AssetBrushPanelProps) {
  const {
    projectId,
    assets,
    loading,
    error,
    onRetry,
    selectedId,
    onSelect,
    rotation,
    onRotationChange,
    placeSide,
    onPlaceSideChange,
    placeClassId,
    onPlaceClassIdChange,
    docProps,
    docBuildings,
    docOverrideCount,
    docUnitAssetCount,
    onRemoveProp,
    onRemoveBuilding,
  } = props

  const selected = useMemo(() => assets.find((item) => item.id === selectedId) ?? null, [assets, selectedId])
  const initialTab = selected?.kind ?? "terrain"
  const [kindTab, setKindTab] = useState<string>(initialTab)
  const activeTab = assets.some((item) => item.id === selectedId && item.kind === kindTab)
    ? kindTab
    : (selected?.kind ?? kindTab)
  const kindAssets = useMemo(() => assets.filter((item) => item.kind === activeTab), [assets, activeTab])
  const professions = listProfessions()

  return (
    <>
      <h3 className="font-medium">素材摆放</h3>
      {error !== null ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2">
          <p className="text-xs text-destructive">{error}</p>
          <Button variant="outline" size="xs" onClick={onRetry}>
            重试加载素材库
          </Button>
        </div>
      ) : loading ? (
        <p className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
          正在加载项目素材库…
        </p>
      ) : assets.length === 0 ? (
        <p className="flex flex-1 items-center justify-center px-6 text-center text-xs text-muted-foreground">
          项目还没有素材。先到素材档案里创建地皮、植物、建筑或角色，再回来摆放。
        </p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="素材类型">
            {KIND_TABS.map((tab) => {
              const count = assets.filter((item) => item.kind === tab.kind).length
              const active = activeTab === tab.kind
              return (
                <button
                  key={tab.kind}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`rounded-md border px-2 py-1 text-xs ${
                    active ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent"
                  }`}
                  onClick={() => setKindTab(tab.kind)}
                >
                  {tab.label}（{count}）
                </button>
              )
            })}
          </div>

          {kindAssets.length === 0 ? (
            <p className="text-xs text-muted-foreground">该类型暂无素材。</p>
          ) : (
            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
              {kindAssets.map((asset) => {
                const active = asset.id === selectedId
                const thumb = asset.sha256 ? assetThumbnailUrl(projectId, asset.id, asset.sha256) : null
                return (
                  <li key={asset.id}>
                    <button
                      type="button"
                      aria-pressed={active}
                      className={`flex w-full items-center gap-2 rounded-md border px-2 py-1 text-left text-xs ${
                        active ? "border-primary bg-primary/10" : "hover:bg-accent"
                      }`}
                      onClick={() => onSelect(active ? null : asset.id)}
                    >
                      <AssetThumbnail path={thumb} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{asset.name}</span>
                        <span className="block truncate text-muted-foreground">{asset.id}</span>
                      </span>
                      {asset.footprint !== undefined && (
                        <span className="shrink-0 text-muted-foreground">
                          {asset.footprint.w}×{asset.footprint.h}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}

          {selected !== null && selected.kind === "building" && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">朝向（四方向精灵帧）与占地预览：</p>
              <div className="flex flex-wrap gap-1">
                {([0, 1, 2, 3] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={rotation === value}
                    className={`rounded-md border px-2 py-1 text-xs ${
                      rotation === value ? "border-primary bg-primary/10 text-primary" : "hover:bg-accent"
                    }`}
                    onClick={() => onRotationChange(value)}
                  >
                    {ROTATION_LABELS[value]}
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                旋转后占地 {(() => {
                  const size = rotatedFootprint(selected, rotation)
                  return `${size.w}×${size.h}`
                })()}；越界或与单位/建筑冲突会被整笔拒绝。
              </p>
            </div>
          )}

          {selected !== null && selected.kind === "character" && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                点击画布放置单位并附加角色素材引用（职业与阵营沿用下方设置；素材渲染接缝见任务报告）。
              </p>
              <div className="flex gap-1">
                {(["playerUnits", "enemyUnits"] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    aria-pressed={placeSide === side}
                    className={`flex-1 rounded-md border px-2 py-1 text-xs ${
                      placeSide === side ? "border-primary bg-primary/10 text-primary" : "hover:bg-accent"
                    }`}
                    onClick={() => onPlaceSideChange(side)}
                  >
                    {side === "playerUnits" ? "玩家方" : "敌方"}
                  </button>
                ))}
              </div>
              <Input
                list="asset-brush-professions"
                value={placeClassId}
                onChange={(event) => onPlaceClassIdChange(event.target.value)}
                placeholder="职业 ID（如 swordsman）"
                className="h-8 text-xs"
              />
              <datalist id="asset-brush-professions">
                {professions.map((profession) => (
                  <option key={profession.id} value={profession.id}>
                    {profession.name}
                  </option>
                ))}
              </datalist>
            </div>
          )}

          {selected === null && (
            <p className="text-xs text-muted-foreground">选择素材后，用「素材摆放」工具点击画布应用。</p>
          )}

          <div className="space-y-1 border-t pt-2">
            <p className="text-xs font-medium">
              当前引用：植物 {docProps.length} · 建筑 {docBuildings.length} · 地皮覆盖 {docOverrideCount} 格 · 角色引用{" "}
              {docUnitAssetCount}
            </p>
            {docProps.length > 0 && (
              <ul className="max-h-24 space-y-1 overflow-y-auto text-xs text-muted-foreground">
                {docProps.map((prop, index) => (
                  <li key={`${prop.asset_id}-${index}`} className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      ({prop.x},{prop.y}) {prop.asset_id}
                    </span>
                    <Button variant="ghost" size="xs" onClick={() => onRemoveProp(index)}>
                      删除
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {docBuildings.length > 0 && (
              <ul className="max-h-24 space-y-1 overflow-y-auto text-xs text-muted-foreground">
                {docBuildings.map((building) => (
                  <li key={building.instance_id} className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      {building.instance_id}：{building.asset_id} @({building.x},{building.y}) {building.rotation * 90}°
                    </span>
                    <Button variant="ghost" size="xs" onClick={() => onRemoveBuilding(building.instance_id)}>
                      删除
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </>
  )
}
