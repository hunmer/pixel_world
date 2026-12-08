// 素材工作区：项目素材档案的列表、创建、编辑、图像上传与分类预览；
// 内部有 projectId 竞态保护，不依赖重挂载也能隔离项目状态。
import { useMemo, useState } from "react"
import { Castle, Grid2X2, Leaf, Plus, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { AssetEditor } from "./AssetEditor"
import { BuiltinMediaPanel } from "./BuiltinMediaPanel"
import { GenerationPanel } from "./GenerationPanel"
import { ASSET_KINDS, KIND_LABELS, slugifyAssetId, validateAssetId, type AssetKind } from "./descriptor.mjs"
import { FeedbackProvider } from "./feedback"
import { useAssets } from "./useAssets"

export interface AssetWorkspaceProps {
  /** 当前游戏档案 ID（UUID）。 */
  projectId: string
}

const KIND_ICONS: Record<AssetKind, typeof Castle> = {
  terrain: Grid2X2,
  plant: Leaf,
  building: Castle,
  character: Users,
}

type KindFilter = AssetKind | "all"

function hasBytes(asset: { sha256?: unknown }): boolean {
  return typeof asset.sha256 === "string" && asset.sha256 !== ""
}

function NewAssetDialog({
  open,
  onClose,
  onCreate,
}: {
  open: boolean
  onClose: () => void
  onCreate: (input: { id: string; kind: AssetKind; name: string; image: string }) => Promise<boolean>
}) {
  const [kind, setKind] = useState<AssetKind>("terrain")
  const [name, setName] = useState("")
  const [idDraft, setIdDraft] = useState("")
  const [image, setImage] = useState("")
  const id = idDraft || slugifyAssetId(name)
  const idError = validateAssetId(id)
  const finalImage = image || `${id}.png`
  const canSubmit = name.trim() !== "" && !idError && finalImage.trim() !== ""

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent showCloseButton>
        <DialogHeader>
          <DialogTitle>新建素材</DialogTitle>
          <DialogDescription>
            稳定 ID 创建后不可修改；地图与战场 JSON 通过 asset_id 引用它。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <span className="block pb-1.5 text-xs font-medium text-muted-foreground">类型</span>
            <div className="grid grid-cols-2 gap-2">
              {ASSET_KINDS.map((candidate) => {
                const Icon = KIND_ICONS[candidate]
                return (
                  <button
                    key={candidate}
                    type="button"
                    onClick={() => setKind(candidate)}
                    aria-pressed={kind === candidate}
                    className={cn(
                      "flex items-center gap-2 rounded-lg border p-3 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                      kind === candidate && "border-primary bg-accent font-medium",
                    )}
                  >
                    <Icon className="size-4 text-muted-foreground" aria-hidden />
                    {KIND_LABELS[candidate]}
                    <span className="ml-auto font-mono text-[10px] text-muted-foreground">{candidate}</span>
                  </button>
                )
              })}
            </div>
          </div>
          <label className="block space-y-1.5">
            <span className="block text-xs font-medium text-muted-foreground">名称</span>
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：中世纪瞭望塔" autoFocus />
          </label>
          <label className="block space-y-1.5">
            <span className="block text-xs font-medium text-muted-foreground">
              稳定 ID（默认按名称生成，可手动修改）
            </span>
            <Input value={idDraft} onChange={(event) => setIdDraft(event.target.value)} placeholder={slugifyAssetId(name || "asset")} className="font-mono text-xs" />
            {idError ? (
              <span className="block text-xs text-destructive">{idError}</span>
            ) : (
              <span className="block break-all text-xs text-muted-foreground">将创建：{id || "…"}</span>
            )}
          </label>
          <label className="block space-y-1.5">
            <span className="block text-xs font-medium text-muted-foreground">来源文件名 / URL（可留空自动生成）</span>
            <Input value={image} onChange={(event) => setImage(event.target.value)} placeholder={`${id || "asset"}.png`} className="text-xs" />
          </label>
          {kind === "building" && (
            <p className="rounded-md border bg-muted/30 p-2.5 text-xs text-muted-foreground">
              建筑需要 4:1 横排精灵图（宽 = 高 × 4），四个等大正方形帧从左到右为方向 0、1、2、3。
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button
            disabled={!canSubmit}
            onClick={() => {
              void onCreate({ id, kind, name: name.trim(), image: finalImage }).then((created) => {
                if (created) onClose()
              })
            }}
          >
            创建
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AssetWorkspaceInner({ projectId }: AssetWorkspaceProps) {
  const controller = useAssets(projectId)
  const [kindFilter, setKindFilter] = useState<KindFilter>("all")
  const [creating, setCreating] = useState(false)

  const visibleAssets = useMemo(
    () => (controller.assets ?? []).filter((asset) => kindFilter === "all" || asset.kind === kindFilter),
    [controller.assets, kindFilter],
  )

  return (
    <div id="asset-workspace" className="mx-auto max-w-[1280px] px-5 pb-16 pt-9 sm:px-9 sm:pt-12">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">素材库</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            地皮、建筑、植物与角色素材按稳定 ID 建档，供地图与战场 JSON 引用。
          </p>
        </div>
        <Button id="new-asset" onClick={() => setCreating(true)}>
          <Plus />新建素材
        </Button>
      </div>

      <div className="mt-8 grid gap-5 md:grid-cols-[300px_minmax(0,1fr)]">
        <aside className="h-fit rounded-xl border bg-card p-3">
          <h2 className="px-2 pb-2 pt-1 text-xs font-medium text-muted-foreground">
            素材 · {controller.assets?.length ?? "…"}
          </h2>

          <div className="flex flex-wrap gap-1.5 px-1 pb-3">
            {(["all", ...ASSET_KINDS] as KindFilter[]).map((candidate) => (
              <Button
                key={candidate}
                type="button"
                size="sm"
                variant={kindFilter === candidate ? "default" : "outline"}
                onClick={() => setKindFilter(candidate)}
                aria-pressed={kindFilter === candidate}
              >
                {candidate === "all" ? "全部" : KIND_LABELS[candidate]}
              </Button>
            ))}
          </div>

          {controller.listError && (
            <div className="px-2 py-2 text-sm" role="alert">
              <p className="text-destructive">{controller.listError}</p>
              <Button className="mt-2" variant="outline" size="sm" onClick={() => void controller.reload()}>
                重试
              </Button>
            </div>
          )}

          {controller.assets === null && !controller.listError && (
            <p className="px-2 py-2 text-sm text-muted-foreground" role="status">
              正在加载…
            </p>
          )}

          {controller.assets !== null && visibleAssets.length === 0 && (
            <p className="px-2 py-2 text-sm text-muted-foreground">
              {controller.assets.length === 0
                ? "暂无素材。点击右上角「新建素材」开始建档。"
                : "该分类下暂无素材。"}
            </p>
          )}

          <ul className="space-y-1">
            {visibleAssets.map((asset) => {
              const Icon = KIND_ICONS[asset.kind as AssetKind] ?? Grid2X2
              const active = controller.selectedId === asset.id
              return (
                <li key={asset.id}>
                  <button
                    type="button"
                    aria-current={active ? "true" : undefined}
                    onClick={() => controller.select(asset.id)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-md border border-transparent px-2.5 py-2.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                      active && "border-border bg-accent font-medium text-accent-foreground",
                    )}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{asset.name}</span>
                      <span className="block truncate font-mono text-[11px] text-muted-foreground">{asset.id}</span>
                    </span>
                    <span
                      className={cn("size-2 shrink-0 rounded-full border", hasBytes(asset) ? "border-emerald-500 bg-emerald-500/70" : "border-muted-foreground/40 bg-transparent")}
                      title={hasBytes(asset) ? "已上传字节" : "未上传字节"}
                    />
                  </button>
                </li>
              )
            })}
          </ul>

          <GenerationPanel projectId={projectId} onLibraryChanged={controller.reload} />
        </aside>

        <section className="min-w-0">
          {controller.form ? (
            <AssetEditor controller={controller} />
          ) : (
            <div className="grid min-h-78 place-items-center rounded-xl border border-dashed bg-card px-6 py-10 text-center">
              <div className="max-w-sm space-y-2">
                <h3 className="text-base font-semibold">选择或新建一个素材</h3>
                <p className="text-sm text-muted-foreground">
                  建筑用 4:1 横排四方向精灵图；角色用帧格动画（默认 64 × 64）；
                  地皮与植物直接上传贴图。素材按内容哈希存储字节，替换图像不会改变 ID。
                </p>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* 固定档案专属的内置媒体只读目录；普通档案内部自行隐藏。 */}
      <BuiltinMediaPanel projectId={projectId} />

      {creating && (
        <NewAssetDialog
          open={creating}
          onClose={() => setCreating(false)}
          onCreate={controller.createAsset}
        />
      )}
    </div>
  )
}

export function AssetWorkspace(props: AssetWorkspaceProps) {
  return (
    <FeedbackProvider>
      <AssetWorkspaceInner {...props} />
    </FeedbackProvider>
  )
}
