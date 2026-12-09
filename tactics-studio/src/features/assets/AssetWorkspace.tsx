// 素材工作区：双来源浏览页 —— 「内置媒体」（media_manifest.json 白名单目录，只读）
// 与「项目素材」（本档案已建档素材，来自素材编辑/上传的 /assets 库）。
// header 右侧「上传素材」批量建档上传；任一文件成功后自动切到项目素材并刷新，
// 形成「上传即可见」闭环；点击项目素材卡片跳素材编辑工作区（?view=asset-editor&asset=<ID>）。
import { useCallback, useEffect, useRef, useState } from "react"
import { Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useStudioRouter } from "@/router/studioRouter"
import { BuiltinMediaPanel } from "./BuiltinMediaPanel"
import { UploadAssetsDialog } from "./UploadAssetsDialog"
import { KIND_ICONS } from "./AssetEditorWorkspace"
import { listAssetsPage } from "./api.mjs"
import { AssetApiError } from "./api.mjs"
import {
  ASSET_KINDS,
  KIND_LABELS,
  TEXT_CATEGORY_LABELS,
  type AssetDescriptor,
  type AssetKind,
  type TextCategory,
} from "./descriptor.mjs"

export interface AssetWorkspaceProps {
  /** 当前游戏档案 ID（UUID）。 */
  projectId: string
}

type SourceTab = "builtin" | "project"
type KindFilter = AssetKind | "all"

const ASSET_PAGE_SIZE = 60

function hasBytes(asset: AssetDescriptor): boolean {
  return typeof asset.sha256 === "string" && asset.sha256 !== ""
}

/** 项目素材轻量浏览面板：kind 过滤 + 渐进分页 + 卡片网格；点击跳素材编辑。 */
function ProjectAssetsPanel({ projectId, refreshKey }: { projectId: string; refreshKey: number }) {
  const { navigate } = useStudioRouter()
  const [kindFilter, setKindFilter] = useState<KindFilter>("all")
  const [assets, setAssets] = useState<AssetDescriptor[] | null>(null)
  const [total, setTotal] = useState<number | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [listError, setListError] = useState("")
  const offsetRef = useRef(0)

  const reload = useCallback(async () => {
    setListError("")
    setAssets(null)
    setTotal(null)
    setHasMore(false)
    try {
      const page = await listAssetsPage(projectId, {
        kind: kindFilter === "all" ? undefined : kindFilter,
        limit: ASSET_PAGE_SIZE,
      })
      offsetRef.current = page.assets.length
      setAssets(page.assets)
      setTotal(page.total)
      setHasMore(page.hasMore)
    } catch (error) {
      setAssets([])
      setListError(error instanceof AssetApiError ? error.message : String(error))
    }
  }, [projectId, kindFilter])

  useEffect(() => {
    void reload()
  }, [reload, refreshKey])

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return
    setLoadingMore(true)
    try {
      const page = await listAssetsPage(projectId, {
        kind: kindFilter === "all" ? undefined : kindFilter,
        limit: ASSET_PAGE_SIZE,
        offset: offsetRef.current,
      })
      setAssets((current) => {
        if (!current) return page.assets
        const seen = new Set(current.map((asset) => asset.id))
        return [...current, ...page.assets.filter((asset) => !seen.has(asset.id))]
      })
      offsetRef.current += page.assets.length
      setHasMore(page.hasMore)
    } catch (error) {
      setListError(error instanceof AssetApiError ? error.message : String(error))
    } finally {
      setLoadingMore(false)
    }
  }, [projectId, kindFilter, hasMore, loadingMore])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 pb-3">
        <span className="mr-1 text-xs font-medium text-muted-foreground">
          已建档素材 · {assets?.length ?? "…"}
          {total !== null && total > (assets?.length ?? 0) ? ` / ${total}` : ""}
        </span>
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

      {listError && (
        <div className="pb-3 text-sm" role="alert">
          <p className="text-destructive">{listError}</p>
          <Button className="mt-2" variant="outline" size="sm" onClick={() => void reload()}>
            重试
          </Button>
        </div>
      )}

      {assets === null && !listError && (
        <p className="py-2 text-sm text-muted-foreground" role="status">
          正在加载…
        </p>
      )}

      {assets !== null && assets.length === 0 && (
        <p className="py-2 text-sm text-muted-foreground">
          {kindFilter === "all" ? "暂无已建档素材。点击右上角「上传素材」开始建档。" : "该分类下暂无素材。"}
        </p>
      )}

      <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {(assets ?? []).map((asset) => {
          const Icon = KIND_ICONS[asset.kind] ?? KIND_ICONS.text
          const textCategory =
            asset.kind === "text" && asset.category != null && asset.category in TEXT_CATEGORY_LABELS
              ? TEXT_CATEGORY_LABELS[asset.category as TextCategory]
              : null
          return (
            <li key={asset.id}>
              <button
                type="button"
                onClick={() => navigate({ view: "asset-editor", assetId: asset.id })}
                className="flex w-full flex-col gap-2 rounded-xl border bg-card p-3 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                <div className="flex items-center justify-between gap-2">
                  <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                  <span
                    className={cn(
                      "size-2 shrink-0 rounded-full border",
                      hasBytes(asset) ? "border-emerald-500 bg-emerald-500/70" : "border-muted-foreground/40 bg-transparent",
                    )}
                    title={hasBytes(asset) ? "已上传字节" : "未上传字节"}
                  />
                </div>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{asset.name}</span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">{asset.id}</span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    {textCategory ?? KIND_LABELS[asset.kind]}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      {assets !== null && (hasMore || loadingMore) && (
        <div className="pt-3">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loadingMore || !hasMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? "加载中…" : "加载更多"}
          </Button>
        </div>
      )}
    </div>
  )
}

export function AssetWorkspace({ projectId }: AssetWorkspaceProps) {
  const [uploadOpen, setUploadOpen] = useState(false)
  const [source, setSource] = useState<SourceTab>("builtin")
  const [projectRefreshKey, setProjectRefreshKey] = useState(0)

  return (
    <div id="asset-workspace" className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-5 pb-4 pt-6 sm:px-9 lg:pt-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">素材</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              内置媒体为本地只读目录；上传的素材进入项目素材库，可在此查看并点击进入编辑。
            </p>
          </div>
          <Button type="button" onClick={() => setUploadOpen(true)}>
            <Upload aria-hidden />
            上传素材
          </Button>
        </div>
        <div className="mt-4 flex flex-wrap gap-1.5" role="tablist" aria-label="素材来源">
          <Button
            type="button"
            size="sm"
            variant={source === "builtin" ? "default" : "outline"}
            onClick={() => setSource("builtin")}
            aria-pressed={source === "builtin"}
          >
            内置媒体
          </Button>
          <Button
            type="button"
            size="sm"
            variant={source === "project" ? "default" : "outline"}
            onClick={() => setSource("project")}
            aria-pressed={source === "project"}
          >
            项目素材
          </Button>
        </div>
      </div>

      <div className="scroll-area min-h-0 flex-1 px-5 pb-16 sm:px-9">
        {source === "builtin" ? (
          <BuiltinMediaPanel projectId={projectId} standalone />
        ) : (
          <ProjectAssetsPanel projectId={projectId} refreshKey={projectRefreshKey} />
        )}
      </div>

      <UploadAssetsDialog
        projectId={projectId}
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        onUploaded={() => {
          setSource("project")
          setProjectRefreshKey((key) => key + 1)
        }}
      />
    </div>
  )
}
