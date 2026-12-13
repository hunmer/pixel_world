// 素材编辑工作区：独立路由页（?view=asset-editor&asset=<素材ID>），素材库与编辑器的完整工作台。
// 布局：左栏 = 分类筛选 + 素材列表（固定高度内部滚动，点击切换编辑目标，仅 asset 参数变化不卸载）；
// 右栏 = AssetEditor 描述符表单。生成面板在「新建素材」对话框内。URL asset 参数是选中状态的唯一来源（支持深链）。
// 列表渐进式加载：kind 过滤下推到服务端查询参数，按 60 条/页分页；滚动到列表尾部或点
// 「加载更多」续拉；深链指向未加载页的素材时按 ID 单独拉取描述符。
// 保存/上传引起的列表更新不触发重选（selectedId 未变即早退），未保存编辑不被服务端基线覆盖；
// 编辑（dirty 状态）切换素材不做确认——与拆分前素材库内切换素材的行为一致。
import { useEffect, useRef, useState } from "react"
import { Castle, FileText, Grid2X2, Leaf, Plus, Swords, Trash2, Users } from "lucide-react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
import { useStudioRouter } from "@/router/studioRouter"
import { AssetEditor } from "./AssetEditor"
import { GenerationPanel } from "./GenerationPanel"
import {
  ASSET_KINDS,
  KIND_LABELS,
  TEXT_CATEGORIES,
  TEXT_CATEGORY_LABELS,
  slugifyAssetId,
  validateAssetId,
  type AssetDescriptor,
  type AssetKind,
  type TextCategory,
  type AssetProfileAudioEntry,
  type AssetProfileImageEntry,
} from "./descriptor.mjs"
import { FeedbackProvider, useFeedback } from "./feedback"
import { deleteResource, fetchResourceTree } from "./resourceApi.mjs"
import type { ResourceFileNode } from "./resourceApi.mjs"
import { errorText, flattenFiles } from "./resource-manager/utils"
import { useAssets, type NewAssetInput } from "./useAssets"

export interface AssetEditorWorkspaceProps {
  /** 当前游戏档案 ID（UUID）。 */
  projectId: string
  /** URL asset 参数：待编辑素材的稳定 ID；null = 未选择（空态）。 */
  assetId: string | null
}

// 素材工作区（AssetWorkspace）的项目素材面板复用本映射。
export const KIND_ICONS: Record<AssetKind, typeof Castle> = {
  terrain: Grid2X2,
  plant: Leaf,
  building: Castle,
  character: Users,
  weapon: Swords,
  text: FileText,
}

type KindFilter = AssetKind | "all"

function hasBytes(asset: { sha256?: unknown }): boolean {
  return typeof asset.sha256 === "string" && asset.sha256 !== ""
}

/** 素材 → 关联资源文件匹配（与资源管理器详情面板"关联素材"反查同一套规则）：
 * 主图 / profile 槽的 res://assets/ 引用路径（含 official/ 前缀变体）、
 * 主图与 profile 槽 sha256 精确匹配（内容寻址，名字无关）、文件名同名兜底。
 * 每个命中附关系标签（主图引用 / 上传内容一致 / 槽引用 / 同名），供删除对话框解释关联原因。 */
type LinkedResourceFile = { file: ResourceFileNode; relations: string[] }

function matchAssetFiles(asset: AssetDescriptor, files: ResourceFileNode[]): LinkedResourceFile[] {
  // 相对路径变体（裸 + official/ 前缀）→ 槽标签（Map：首个命中槽即可解释）。
  const mainPaths = new Set<string>()
  const slotPaths = new Map<string, string>()
  const addResPath = (target: Set<string> | Map<string, string>, value: unknown, label: string) => {
    if (typeof value !== "string" || !value.startsWith("res://assets/")) return
    const rel = value.slice("res://assets/".length)
    for (const variant of [rel, `official/${rel}`]) {
      if (target instanceof Set) target.add(variant)
      else if (!target.has(variant)) target.set(variant, label)
    }
  }
  const mainSha = typeof asset.sha256 === "string" && asset.sha256 !== "" ? asset.sha256 : ""
  const slotShas = new Map<string, string>()
  addResPath(mainPaths, asset.image, "主图")
  type ProfileSlotEntry = AssetProfileImageEntry | AssetProfileAudioEntry | null | undefined
  const profile = asset.profile
  if (profile) {
    const slots: [ProfileSlotEntry, string][] = [
      [profile.avatar, "头像"],
      [profile.turnaround, "三视图"],
      ...Object.entries(profile.expressions ?? {}).map(
        ([key, entry]) => [entry, key === "sheet" ? "表情表" : `表情·${key}`] as [ProfileSlotEntry, string],
      ),
      ...Object.entries(profile.voices ?? {}).map(([key, entry]) => [entry, `语音·${key}`] as [ProfileSlotEntry, string]),
    ]
    for (const [entry, label] of slots) {
      if (!entry) continue
      addResPath(slotPaths, entry.image, label)
      if (typeof entry.sha256 === "string" && entry.sha256 !== "") slotShas.set(entry.sha256, label)
    }
  }
  const results: LinkedResourceFile[] = []
  for (const file of files) {
    const relations: string[] = []
    if (mainPaths.has(file.path)) relations.push("主图引用")
    if (slotPaths.has(file.path)) relations.push(`${slotPaths.get(file.path)}引用`)
    if (mainSha !== "" && file.sha256 === mainSha) relations.push("上传内容一致")
    if (file.sha256 !== "" && slotShas.has(file.sha256)) relations.push(`${slotShas.get(file.sha256)}内容一致`)
    if (relations.length === 0 && file.name.replace(/\.[^.]+$/, "") === asset.name) relations.push("同名")
    if (relations.length > 0) results.push({ file, relations })
  }
  return results
}

function NewAssetDialog({
  open,
  onClose,
  onCreate,
  projectId,
  onLibraryChanged,
}: {
  open: boolean
  onClose: () => void
  onCreate: (input: NewAssetInput) => Promise<boolean>
  projectId: string
  onLibraryChanged: () => void
}) {
  const [kind, setKind] = useState<AssetKind>("terrain")
  const [textCategory, setTextCategory] = useState<TextCategory>("script")
  const [name, setName] = useState("")
  const [idDraft, setIdDraft] = useState("")
  const [image, setImage] = useState("")
  const id = idDraft || slugifyAssetId(name)
  const idError = validateAssetId(id)
  const isText = kind === "text"
  // 文本素材没有来源图：image 可整体留空；其余 kind 默认 `${id}.png`。
  const finalImage = isText ? image : image || `${id}.png`
  const canSubmit = name.trim() !== "" && !idError && (isText || finalImage.trim() !== "")

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent showCloseButton className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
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
          {isText && (
            <div>
              <span className="block pb-1.5 text-xs font-medium text-muted-foreground">分类</span>
              <div className="flex gap-2">
                {TEXT_CATEGORIES.map((candidate) => (
                  <button
                    key={candidate}
                    type="button"
                    onClick={() => setTextCategory(candidate)}
                    aria-pressed={textCategory === candidate}
                    className={cn(
                      "flex flex-1 items-center gap-2 rounded-lg border p-3 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                      textCategory === candidate && "border-primary bg-accent font-medium",
                    )}
                  >
                    <FileText className="size-4 text-muted-foreground" aria-hidden />
                    {TEXT_CATEGORY_LABELS[candidate]}
                    <span className="ml-auto font-mono text-[10px] text-muted-foreground">{candidate}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <label className="block space-y-1.5">
            <span className="block text-xs font-medium text-muted-foreground">
              来源文件名 / URL（{isText ? "文本素材可留空" : "可留空自动生成"}）
            </span>
            <Input value={image} onChange={(event) => setImage(event.target.value)} placeholder={isText ? "（可选）" : `${id || "asset"}.png`} className="text-xs" />
          </label>
          {kind === "building" && (
            <p className="rounded-md border bg-muted/30 p-2.5 text-xs text-muted-foreground">
              建筑需要 4:1 横排精灵图（宽 = 高 × 4），四个等大正方形帧从左到右为方向 0、1、2、3。
            </p>
          )}
          {isText && (
            <p className="rounded-md border bg-muted/30 p-2.5 text-xs text-muted-foreground">
              文本素材上传 TXT / Markdown（≤ 1 MB）作为剧本或设定文档，不参与地图渲染。
            </p>
          )}
        </div>
        <GenerationPanel projectId={projectId} onLibraryChanged={onLibraryChanged} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button
            disabled={!canSubmit}
            onClick={() => {
              void onCreate({ id, kind, name: name.trim(), image: finalImage, ...(isText ? { category: textCategory } : {}) }).then((created) => {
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

function AssetEditorWorkspaceInner({ projectId, assetId }: AssetEditorWorkspaceProps) {
  const { navigate } = useStudioRouter()
  const controller = useAssets(projectId)
  const {
    assets,
    selectedId,
    select,
    reload,
    kindFilter,
    setKindFilter,
    total,
    hasMore,
    loadingMore,
    loadMore,
  } = controller
  const [creating, setCreating] = useState(false)

  // 删除确认：deleting = 待删素材（非 null 即对话框打开）；打开时惰性拉资源树枚举关联文件；
  // linkedFiles = null 表示正在枚举；deleteFiles = 勾选同步删除关联文件。
  const feedback = useFeedback()
  const [deleting, setDeleting] = useState<AssetDescriptor | null>(null)
  const [linkedFiles, setLinkedFiles] = useState<LinkedResourceFile[] | null>(null)
  const [linkedFilesError, setLinkedFilesError] = useState("")
  const [deleteFiles, setDeleteFiles] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)

  useEffect(() => {
    if (!deleting) return
    let cancelled = false
    setLinkedFiles(null)
    setLinkedFilesError("")
    setDeleteFiles(false)
    fetchResourceTree(projectId)
      .then((result) => {
        if (!cancelled) setLinkedFiles(matchAssetFiles(deleting, flattenFiles(result.tree)))
      })
      .catch((error: unknown) => {
        if (!cancelled) setLinkedFilesError(errorText(error))
      })
    return () => {
      cancelled = true
    }
  }, [deleting, projectId])

  async function confirmDeleteAsset() {
    if (!deleting || deleteBusy) return
    const target = deleting
    setDeleteBusy(true)
    const fileFailures: string[] = []
    if (deleteFiles) {
      for (const { file } of linkedFiles ?? []) {
        try {
          await deleteResource(projectId, file.path)
        } catch {
          fileFailures.push(file.path)
        }
      }
    }
    const ok = await controller.removeAsset(target.id)
    setDeleteBusy(false)
    setDeleting(null)
    if (ok) {
      feedback.notify(
        "success",
        `已删除素材 "${target.name}"。`,
        fileFailures.length > 0
          ? `${fileFailures.length} 个关联文件删除失败：${fileFailures.join("、")}`
          : deleteFiles && (linkedFiles?.length ?? 0) > 0
            ? `已同步删除 ${linkedFiles?.length} 个关联文件。`
            : undefined,
      )
    }
  }

  // 列表尾部哨兵：进入视口（滚动接近底部）即续拉下一页。
  const listEndRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const node = listEndRef.current
    if (!node || !hasMore) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore()
      },
      { root: node.closest("ul.scroll-area"), rootMargin: "160px" },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, loadMore, assets])

  // URL → 选中状态同步：selectedId 落后 assetId 时才 select（初次进入 / 深链 / 库内切换）。
  // 保存或上传引起的 assets 更新不触发重选（selectedId 未变），未保存编辑不会被服务端基线覆盖；
  // select 在渐进式列表找不到时按 ID 单独拉取描述符，深链到未加载页也能打开。
  useEffect(() => {
    if (selectedId === assetId) return
    void select(assetId)
  }, [assetId, selectedId, select])

  // 新建成功：createAsset 已更新本地选中状态，这里只补 URL（同视图切换，不卸载）。
  async function createAsset(input: NewAssetInput): Promise<boolean> {
    const created = await controller.createAsset(input)
    if (created) navigate({ assetId: input.id })
    return created
  }

  return (
    <div id="asset-editor-workspace" className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-5 pb-4 pt-6 sm:px-9 lg:pt-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">素材编辑</h1>
          </div>
          <Button id="new-asset" onClick={() => setCreating(true)}>
            <Plus />新建素材
          </Button>
        </div>
      </div>

      <div className="scroll-area min-h-0 flex-1 px-5 pb-16 sm:px-9 md:overflow-hidden md:pb-5">
        <div className="grid gap-5 md:h-full md:grid-cols-[300px_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]">
          <aside className="flex flex-col rounded-xl border bg-card p-3">
          <h2 className="px-2 pb-2 pt-1 text-xs font-medium text-muted-foreground">
            素材 · {assets?.length ?? "…"}
            {total !== null && total > (assets?.length ?? 0) ? ` / ${total}` : ""}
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
              <Button className="mt-2" variant="outline" size="sm" onClick={() => void reload()}>
                重试
              </Button>
            </div>
          )}

          {assets === null && !controller.listError && (
            <p className="px-2 py-2 text-sm text-muted-foreground" role="status">
              正在加载…
            </p>
          )}

          {assets !== null && assets.length === 0 && (
            <p className="px-2 py-2 text-sm text-muted-foreground">
              {kindFilter === "all" ? "暂无素材。点击右上角「新建素材」开始建档。" : "该分类下暂无素材。"}
            </p>
          )}

          <ul className="scroll-area min-h-0 flex-1 space-y-1">
            {(assets ?? []).map((asset) => {
              const Icon = KIND_ICONS[asset.kind as AssetKind] ?? Grid2X2
              const active = selectedId === asset.id
              return (
                <li key={asset.id} className="group/item">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-current={active ? "true" : undefined}
                      onClick={() => navigate({ assetId: asset.id })}
                      className={cn(
                        "flex min-w-0 flex-1 items-center gap-2.5 rounded-md border border-transparent px-2.5 py-2.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                        active && "border-border bg-accent font-medium text-accent-foreground",
                      )}
                    >
                      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{asset.name}</span>
                        <span className="block truncate font-mono text-[11px] text-muted-foreground">{asset.id}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`删除素材 ${asset.name}`}
                      title="删除素材"
                      onClick={() => setDeleting(asset)}
                      className="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-[opacity,background-color,color] hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring group-hover/item:opacity-100"
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  </div>
                </li>
              )
            })}
            {assets !== null && (hasMore || loadingMore) && (
              <li className="px-1 pt-1 pb-2">
                <div ref={listEndRef} aria-hidden />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-full"
                  disabled={loadingMore || !hasMore}
                  onClick={() => void loadMore()}
                >
                  {loadingMore
                    ? "正在加载更多…"
                    : `加载更多${total !== null ? `（还有 ${Math.max(0, total - (assets?.length ?? 0))} 条）` : ""}`}
                </Button>
              </li>
            )}
          </ul>
        </aside>

        <section className="min-w-0 md:min-h-0 md:scroll-area md:pr-1">
          {controller.form ? (
            <AssetEditor controller={controller} />
          ) : (
            <div className="grid min-h-78 place-items-center rounded-xl border border-dashed bg-card px-6 py-10 text-center">
              <div className="max-w-sm space-y-2">
                <h3 className="text-base font-semibold">选择或新建一个素材</h3>
              </div>
            </div>
          )}
        </section>
        </div>
      </div>

      {creating && (
        <NewAssetDialog
          open={creating}
          onClose={() => setCreating(false)}
          onCreate={createAsset}
          projectId={projectId}
          onLibraryChanged={reload}
        />
      )}

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open && !deleteBusy) setDeleting(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除素材</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <span>
                确定删除素材「{deleting?.name}」（ID {deleting?.id}）？此操作不可撤销。
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto rounded-md border bg-muted/30 p-2 text-xs">
            {linkedFilesError ? (
              <p className="text-destructive">关联文件枚举失败：{linkedFilesError}</p>
            ) : linkedFiles === null ? (
              <p className="text-muted-foreground">正在枚举关联文件…</p>
            ) : linkedFiles.length === 0 ? (
              <p className="text-muted-foreground">未找到关联的资源文件。</p>
            ) : (
              linkedFiles.map(({ file, relations }) => (
                <p key={file.path} className="truncate font-mono" title={file.path}>
                  <span className="mr-1.5 not-italic text-muted-foreground">[{relations.join(" / ")}]</span>
                  {file.path}
                </p>
              ))
            )}
          </div>
          <label
            className={cn(
              "flex items-center gap-2 text-sm",
              (linkedFiles === null || linkedFilesError || linkedFiles.length === 0) && "pointer-events-none opacity-50",
            )}
          >
            <Checkbox
              checked={deleteFiles}
              onCheckedChange={(checked) => setDeleteFiles(checked === true)}
              disabled={linkedFiles === null || linkedFilesError !== "" || linkedFiles.length === 0}
            />
            同步删除以上 {linkedFiles?.length ?? 0} 个资源文件
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteBusy}>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              disabled={deleteBusy}
              onClick={(event) => {
                event.preventDefault()
                void confirmDeleteAsset()
              }}
            >
              {deleteBusy ? "删除中…" : "删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

export function AssetEditorWorkspace(props: AssetEditorWorkspaceProps) {
  return (
    <FeedbackProvider>
      <AssetEditorWorkspaceInner {...props} />
    </FeedbackProvider>
  )
}
