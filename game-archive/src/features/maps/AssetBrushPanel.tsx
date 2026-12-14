// AssetBrushPanel.tsx — 素材摆放面板：从项目素材库选择素材，配合「素材摆放」
// 工具在画布上点击应用（地皮→tile_overrides 覆盖、植物→props 引用、建筑→
// buildings 四朝向摆放、角色→放单位并附 asset_id 引用）。「已使用」页签按
// asset_id 去重汇总当前地图的引用与使用计数（点击跳回对应类型并选中），
// 并保留植物/建筑实例的删除入口。所有写操作由 MapWorkspace 走 applyEdit
// （整笔撤销）。面板不自带外层卡片容器，直接填满「素材」页签高度（列表
// 内部滚动）。
import { useState } from "react"
import { localCells } from "../../../shared/footprint.mjs"
import type { BuildingFootprint } from "../../../shared/battlefield.mjs"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { assetThumbnailUrl, profileBlobUrl } from "../assets/api"
import { buildingFrameStyle } from "../assets/descriptor.mjs"
import { useAssetImage } from "../assets/useAssetImage"
import { listProfessions } from "./professions"
import type { SceneAssetRenderMeta } from "./sceneBillboard.mjs"
import type { UnitSide } from "./types"
import type { AssetDialogue } from "../assets/descriptor.mjs"
import type { MapTorch, TorchLightSettings } from "./torchBrush.mjs"

export function AssetThumbnail({ path, kind }: { path: string | null; kind?: string }) {
  const src = useAssetImage(path)
  if (src && kind === "building") {
    return (
      <span
        aria-hidden="true"
        className="h-8 w-8 shrink-0 rounded border bg-clip-padding"
        style={{ ...buildingFrameStyle(0), backgroundImage: `url(${src})`, imageRendering: "pixelated" }}
      />
    )
  }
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
  avatarSha256?: string
  bytes?: number
  footprint?: BuildingFootprint
  /** 服务端 descriptor 的 render 元数据（3D 视图真实贴图摆放用）。 */
  render?: SceneAssetRenderMeta | null
  /** 角色素材的对话组（单位页签固定 dialogue_id 用；无组为空数组）。 */
  dialogues?: AssetDialogue[]
}

export interface AssetBrushPanelProps {
  projectId: string
  assets: AssetLibraryEntry[]
  loading: boolean
  error: string | null
  onRetry: () => void
  activeKind: string
  onKindChange: (kind: string) => void
  selectedId: string | null
  onSelect: (id: string | null) => void
  rotation: 0 | 1 | 2 | 3
  onRotationChange: (rotation: 0 | 1 | 2 | 3) => void
  isScene?: boolean
  placeSide: UnitSide
  onPlaceSideChange: (side: UnitSide) => void
  placeClassId: string
  onPlaceClassIdChange: (classId: string) => void
  torchLight: TorchLightSettings
  onTorchLightChange: (settings: TorchLightSettings) => void
  torches: MapTorch[]
  onArmTorch: () => void
  onRemoveTorch: (x: number, y: number) => void
  torchArmed: boolean
  docProps: { x: number; y: number; asset_id: string }[]
  docBuildings: { instance_id: string; asset_id: string; x: number; y: number; rotation: number; scale?: number }[]
  /** 地皮覆盖明细（cellKey → asset_id），「已使用」页签的聚合数据源。 */
  docTileOverrides: Map<string, string>
  /** 带角色素材引用的单位 asset_id 清单，「已使用」页签的聚合数据源。 */
  unitAssetIds: string[]
  onRemoveProp: (index: number) => void
  onRemoveBuilding: (instanceId: string) => void
}

const KIND_TABS = [
  { kind: "used", label: "已使用" },
  { kind: "terrain", label: "地皮" },
  { kind: "plant", label: "植物" },
  { kind: "building", label: "建筑" },
  { kind: "character", label: "角色" },
  { kind: "light", label: "光源" },
] as const

/** 「已使用」聚合口径：asset_id → 各类型引用次数。 */
interface AssetUsage {
  terrain: number
  plant: number
  building: number
  character: number
}

const USAGE_KINDS: { key: keyof AssetUsage; label: string }[] = [
  { key: "terrain", label: "地皮" },
  { key: "plant", label: "植物" },
  { key: "building", label: "建筑" },
  { key: "character", label: "角色" },
]

function bumpUsage(map: Map<string, AssetUsage>, id: string, kind: keyof AssetUsage) {
  const usage = map.get(id) ?? { terrain: 0, plant: 0, building: 0, character: 0 }
  usage[kind] += 1
  map.set(id, usage)
}

/** 素材列表/已使用列表共用的缩略图地址（角色用头像，其余用贴图）。 */
function entryThumbUrl(projectId: string, entry: AssetLibraryEntry): string | null {
  if (entry.kind === "character") {
    return entry.avatarSha256 ? profileBlobUrl(projectId, entry.id, "avatar", entry.avatarSha256) : null
  }
  return entry.sha256 ? assetThumbnailUrl(projectId, entry.id, entry.sha256) : null
}

const ROTATION_LABELS = ["0°（正面）", "90°", "180°", "270°"] as const

function rotatedFootprint(entry: AssetLibraryEntry | null, rotation: number) {
  const w = entry?.footprint?.w ?? 1
  const h = entry?.footprint?.h ?? 1
  return rotation % 2 === 1 ? { w: h, h: w } : { w, h }
}

function TorchBrushControls({ torchLight, onTorchLightChange, torches, onArmTorch, onRemoveTorch, torchArmed }: AssetBrushPanelProps) {
  const [rangeDraft, setRangeDraft] = useState<string | null>(null)
  const { light_energy, light_color, light_range } = torchLight
  return (
    <div className="grid min-h-0 gap-3 text-xs">
      <fieldset className="grid gap-2 rounded-md border p-3">
        <legend className="px-1 font-medium">火把光源</legend>
        <label className="grid gap-1">
          <span>亮度 <span className="tabular-nums text-muted-foreground">{light_energy.toFixed(2)}</span></span>
          <input type="range" min={0} max={8} step={0.05} value={light_energy} className="w-full accent-primary"
            onChange={(event) => onTorchLightChange({ ...torchLight, light_energy: event.currentTarget.valueAsNumber })} />
        </label>
        <label className="flex items-center gap-2">
          颜色
          <Input type="color" value={light_color} className="h-8 w-14 px-1"
            onChange={(event) => onTorchLightChange({ ...torchLight, light_color: event.currentTarget.value })} />
          <span className="text-muted-foreground">{light_color.toUpperCase()}</span>
        </label>
        <label className="grid gap-1">
          光照范围（世界单位）
          <Input type="number" min={0.1} max={16} step={0.1} className="h-8 text-xs"
            value={rangeDraft ?? light_range}
            onChange={(event) => {
              const { value, valueAsNumber } = event.currentTarget
              setRangeDraft(value)
              if (valueAsNumber >= 0.1 && valueAsNumber <= 16) {
                onTorchLightChange({ ...torchLight, light_range: valueAsNumber })
              }
            }}
            onBlur={() => setRangeDraft(null)} />
        </label>
      </fieldset>
      <Button type="button" variant={torchArmed ? "default" : "outline"} size="sm" aria-pressed={torchArmed} onClick={onArmTorch}>火把笔刷</Button>
      <p className="text-muted-foreground">启用笔刷后点击地图放置；再点同一格可更新该火把。亮度为 0 时不照明。</p>
      {torches.length > 0 && (
        <ul className="max-h-48 space-y-1 overflow-y-auto" aria-label="已摆放火把">
          {torches.map(({ x, y, light_color: color }) => (
            <li key={`${x},${y}`} className="flex items-center gap-2 rounded-md border px-2 py-1">
              <span aria-hidden="true" className="size-3 rounded-full border" style={{ backgroundColor: color }} />
              <span className="flex-1">火把 ({x}, {y})</span>
              <Button type="button" variant="ghost" size="xs" aria-label={`删除火把 (${x}, ${y})`} onClick={() => onRemoveTorch(x, y)}>删除</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function AssetBrushPanel(props: AssetBrushPanelProps) {
  const {
    projectId,
    assets,
    loading,
    error,
    onRetry,
    activeKind,
    onKindChange,
    selectedId,
    onSelect,
    rotation,
    onRotationChange,
    isScene,
    placeSide,
    onPlaceSideChange,
    placeClassId,
    onPlaceClassIdChange,
    docProps,
    docBuildings,
    docTileOverrides,
    unitAssetIds,
    onRemoveProp,
    onRemoveBuilding,
  } = props

  const kindAssets = assets.filter((item) => item.kind === activeKind)
  // 素材搜索：按名称/ID 的大小写不敏感子串过滤，切换页签时清空。
  const [query, setQuery] = useState("")
  const normalizedQuery = query.trim().toLowerCase()
  const matchesQuery = (name: string, id: string) =>
    normalizedQuery === "" ||
    name.toLowerCase().includes(normalizedQuery) ||
    id.toLowerCase().includes(normalizedQuery)
  const visibleKindAssets =
    normalizedQuery === "" ? kindAssets : kindAssets.filter((item) => matchesQuery(item.name, item.id))
  const assetById = new Map(assets.map((item) => [item.id, item]))
  // 「已使用」聚合：地皮按覆盖格、植物/建筑/角色按实例计数。
  const usedUsage = new Map<string, AssetUsage>()
  for (const id of docTileOverrides.values()) bumpUsage(usedUsage, id, "terrain")
  for (const prop of docProps) bumpUsage(usedUsage, prop.asset_id, "plant")
  for (const building of docBuildings) bumpUsage(usedUsage, building.asset_id, "building")
  for (const id of unitAssetIds) bumpUsage(usedUsage, id, "character")
  const usedEntries = [...usedUsage.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, usage]) => ({ id, usage, asset: assetById.get(id) ?? null }))
  const visibleUsedEntries =
    normalizedQuery === ""
      ? usedEntries
      : usedEntries.filter(({ id, asset }) =>
          asset !== null ? matchesQuery(asset.name, asset.id) : id.toLowerCase().includes(normalizedQuery),
        )

  /** 切页签统一入口：清空搜索词后回调上层（上层会重置选中素材）。 */
  function changeKind(kind: string) {
    setQuery("")
    onKindChange(kind)
  }
  const selected = kindAssets.find((item) => item.id === selectedId) ?? null
  const professions = listProfessions()

  return (
    <>
      <h3 className="font-medium">素材摆放</h3>
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="素材类型">
        {KIND_TABS.map(({ kind, label }) => (
          <button key={kind} type="button" role="tab" aria-selected={activeKind === kind}
            className={`rounded-md border px-2 py-1 text-xs ${activeKind === kind ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent"}`}
            onClick={() => changeKind(kind)}>
            {label}（{kind === "used" ? usedUsage.size : kind === "light" ? props.torches.length : assets.filter((item) => item.kind === kind).length}）
          </button>
        ))}
      </div>
      {activeKind === "light" ? (
        <TorchBrushControls key={projectId} {...props} />
      ) : error !== null ? (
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
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索素材名称或 ID…"
            className="h-8 shrink-0 text-xs"
          />

          {activeKind === "used" ? (
            usedEntries.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                当前地图还没有引用任何素材。摆放地皮、植物、建筑或角色后会在这里汇总。
              </p>
            ) : visibleUsedEntries.length === 0 ? (
              <p className="text-xs text-muted-foreground">没有匹配「{query.trim()}」的已使用素材。</p>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col gap-3">
                <p className="text-xs text-muted-foreground">
                  地皮覆盖 {docTileOverrides.size} 格 · 植物 {docProps.length} · 建筑 {docBuildings.length} · 角色引用{" "}
                  {unitAssetIds.length}。点击素材跳到对应类型并选中，可直接继续摆放。
                </p>
                <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
                  {visibleUsedEntries.map(({ id, usage, asset }) => {
                    const parts = USAGE_KINDS.filter((meta) => usage[meta.key] > 0).map(
                      (meta) => `${meta.label}×${usage[meta.key]}`,
                    )
                    return (
                      <li key={id}>
                        {asset === null ? (
                          <div className="flex w-full items-center gap-2 rounded-md border border-dashed px-2 py-1 text-left text-xs text-muted-foreground">
                            <AssetThumbnail path={null} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{id}</span>
                              <span className="block truncate">素材库中不存在</span>
                            </span>
                            <span className="shrink-0">{parts.join(" · ")}</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="flex w-full items-center gap-2 rounded-md border px-2 py-1 text-left text-xs hover:bg-accent"
                            onClick={() => {
                              changeKind(asset.kind)
                              onSelect(asset.id)
                            }}
                          >
                            <AssetThumbnail path={entryThumbUrl(projectId, asset)} kind={asset.kind} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{asset.name}</span>
                              <span className="block truncate text-muted-foreground">{asset.id}</span>
                            </span>
                            <span className="shrink-0 text-muted-foreground">{parts.join(" · ")}</span>
                          </button>
                        )}
                      </li>
                    )
                  })}
                </ul>

                {docProps.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-xs font-medium">植物引用（{docProps.length}）</p>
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
                  </div>
                )}
                {docBuildings.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-xs font-medium">建筑引用（{docBuildings.length}）</p>
                    <ul className="max-h-24 space-y-1 overflow-y-auto text-xs text-muted-foreground">
                      {docBuildings.map((building) => (
                        <li key={building.instance_id} className="flex items-center justify-between gap-2">
                          <span className="truncate">
                            {building.instance_id}：{building.asset_id} @({building.x},{building.y}){" "}
                            {building.rotation * 90}°
                          </span>
                          <Button variant="ghost" size="xs" onClick={() => onRemoveBuilding(building.instance_id)}>
                            删除
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )
          ) : kindAssets.length === 0 ? (
            <p className="text-xs text-muted-foreground">该类型暂无素材。</p>
          ) : visibleKindAssets.length === 0 ? (
            <p className="text-xs text-muted-foreground">没有匹配「{query.trim()}」的素材。</p>
          ) : (
            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
              {visibleKindAssets.map((asset) => {
                const active = asset.id === selectedId
                const thumb = entryThumbUrl(projectId, asset)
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
                      <AssetThumbnail path={thumb} kind={asset.kind} />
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

          {activeKind !== "used" && selected !== null && selected.kind === "building" && (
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
                旋转后基础矩形 {(() => {
                  const size = rotatedFootprint(selected, rotation)
                  return `${size.w}×${size.h}`
                })()}，实际占地 {localCells(selected.id, selected.footprint ?? { w: 1, h: 1 }).length} 格。越界或与单位、建筑冲突时无法放置。
              </p>
            </div>
          )}

          {activeKind !== "used" && selected !== null && selected.kind === "character" && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                点击画布放置单位并附加角色素材引用（职业与阵营沿用下方设置；素材渲染接缝见任务报告）。
              </p>
              <div className="flex gap-1">
                {(["playerUnits", isScene ? "npcUnits" : "enemyUnits"] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    aria-pressed={placeSide === side}
                    className={`flex-1 rounded-md border px-2 py-1 text-xs ${
                      placeSide === side ? "border-primary bg-primary/10 text-primary" : "hover:bg-accent"
                    }`}
                    onClick={() => onPlaceSideChange(side)}
                  >
                    {side === "playerUnits" ? "玩家方" : isScene ? "中立 NPC" : "敌方"}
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

          {activeKind !== "used" && selected === null && (
            <p className="text-xs text-muted-foreground">选择素材后，点击画布摆放。</p>
          )}
        </div>
      )}
    </>
  )
}
