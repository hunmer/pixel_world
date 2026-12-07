import { studioFetch } from "../../studioFetch.mjs"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { manifestPath } from "./logic.mjs"
import {
  canPublish,
  createReleasesClient,
  normalizeBaseUrl,
  releaseErrorDetail,
  type CatalogSummary,
  type PublishResult,
  type ReleaseErrorDetail,
  type ReleaseManifest,
} from "./api"

// releases/ReleasePanel.tsx — P2 发布面板（独立模块，未接入 App/MapWorkspace）。
// 集成点：MapWorkspace 侧向本组件传 editor.record?.id / revision / editor.dirty 即可：
//   <ReleasePanel projectId={projectId} mapId={editor.record?.id ?? null}
//                 revision={editor.record?.revision ?? null} dirty={editor.dirty} />
//
// 异步串线约定（本组件的交互契约）：
//   * 「发布 / 查看清单」永远按界面正显示的地址（baseUrlInput 即时值）发起，
//     并顺带把防抖基准 appliedBase 同步到同一地址，目录刷新跟上；
//   * 目录与发布各有独立的请求纪元（epoch）：新请求发起即作废在途旧请求的回写，
//     过期结果绝不覆盖当前状态（改地址 / 重新发布 / 重试后旧响应被丢弃）；
//   * 清单 Dialog 的异步回调用函数式 setState 且只更新「仍处于同一查看动作」的
//     状态：手动关闭（open=false）或已切到别的版本后，迟到的结果不再弹回。

const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" })

function formatDateTime(value?: string): string {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date)
}

function formatBytes(size?: number): string {
  if (typeof size !== "number") return "—"
  return size >= 1024 ? `${(size / 1024).toFixed(1)} KB` : `${size} B`
}

type PublishState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "done"; result: PublishResult }
  | { kind: "error"; error: ReleaseErrorDetail }

interface ManifestViewer {
  open: boolean
  version: string
  packageUrl?: string
  request?: object
  status: "loading" | "ready" | "error"
  error?: ReleaseErrorDetail
  manifest?: ReleaseManifest | null
}

interface ReleasePanelProps {
  /** 当前游戏档案（项目）id。 */
  projectId: string
  /** 编辑器当前地图草稿 id；未选中地图时传 null。 */
  mapId: string | null
  /** 当前草稿已保存的修订号；未知时传 null。 */
  revision: number | null
  /** 编辑器是否有未保存修改；dirty 时禁止发布并提示先保存。 */
  dirty: boolean
  className?: string
}

function ErrorNote({ error, className }: { error: ReleaseErrorDetail; className?: string }) {
  return (
    <div
      role="alert"
      className={cn("rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm", className)}
    >
      <p className="font-medium text-destructive">{error.message}</p>
      {error.detail && (
        <p className="mt-0.5 break-all font-mono text-xs text-muted-foreground">{error.detail}</p>
      )}
    </div>
  )
}

export function ReleasePanel({ projectId, mapId, revision, dirty, className }: ReleasePanelProps) {
  const [baseUrlInput, setBaseUrlInput] = useState("")
  const [appliedBase, setAppliedBase] = useState("")
  const [catalog, setCatalog] = useState<CatalogSummary | null>(null)
  const [catalogError, setCatalogError] = useState<ReleaseErrorDetail | null>(null)
  const [publishState, setPublishState] = useState<PublishState>({ kind: "idle" })
  const [versionInput, setVersionInput] = useState("")
  const [manifestViewer, setManifestViewer] = useState<ManifestViewer>({
    open: false,
    version: "",
    status: "loading",
  })

  // 目录与发布各自的请求纪元：+1 即作废所有更早的在途回写。
  const catalogEpoch = useRef(0)
  const publishEpoch = useRef(0)

  const client = useMemo(() => createReleasesClient({ baseUrl: appliedBase, fetchImpl: studioFetch }), [appliedBase])
  const gate = useMemo(() => canPublish({ mapId, revision, dirty }), [mapId, revision, dirty])

  const loadCatalog = useCallback(() => {
    const epoch = ++catalogEpoch.current
    setCatalogError(null)
    client
      .fetchCatalog()
      .then((summary) => {
        if (epoch !== catalogEpoch.current) return
        setCatalog(summary)
      })
      .catch((error: unknown) => {
        if (epoch !== catalogEpoch.current) return
        setCatalog(null)
        setCatalogError(releaseErrorDetail(error))
      })
  }, [client])

  // 服务地址输入防抖 400ms 后应用并重拉目录；projectId 变化同样重拉。
  useEffect(() => {
    const timer = window.setTimeout(() => setAppliedBase(baseUrlInput.trim()), 400)
    return () => window.clearTimeout(timer)
  }, [baseUrlInput])

  useEffect(() => {
    loadCatalog()
  }, [loadCatalog, projectId])

  // 切换地图或修订后清空上一次发布结果，避免陈旧展示。
  useEffect(() => {
    setPublishState({ kind: "idle" })
  }, [mapId, revision])

  const currentProject = catalog?.projects.find((project) => project.id === projectId) ?? null

  // 版本输入为空时用「最近发布版本 → 目录推荐版本」预填。
  useEffect(() => {
    if (versionInput) return
    const preferred =
      publishState.kind === "done" ? publishState.result.version : currentProject?.recommendedVersion
    if (preferred) setVersionInput(preferred)
  }, [versionInput, publishState, currentProject])

  // 按界面正显示的地址取客户端：输入与防抖基准不一致时立即应用，目录刷新跟上。
  const clientForDisplayedBase = useCallback(() => {
    const base = normalizeBaseUrl(baseUrlInput)
    if (base !== appliedBase) setAppliedBase(base)
    return base === appliedBase ? client : createReleasesClient({ baseUrl: base })
  }, [appliedBase, baseUrlInput, client])

  const handlePublish = useCallback(() => {
    if (!gate.ok || !mapId || revision == null) return
    const epoch = ++publishEpoch.current
    const publishClient = clientForDisplayedBase()
    setPublishState({ kind: "loading" })
    publishClient
      .publishRelease(projectId, { mapId, revision })
      .then((result) => {
        if (epoch !== publishEpoch.current) return
        setPublishState({ kind: "done", result })
        loadCatalog()
      })
      .catch((error: unknown) => {
        if (epoch !== publishEpoch.current) return
        setPublishState({ kind: "error", error: releaseErrorDetail(error) })
      })
  }, [clientForDisplayedBase, gate.ok, loadCatalog, mapId, projectId, revision])

  const openManifest = useCallback(
    (version: string) => {
      const trimmed = version.trim()
      if (!trimmed) return
      const manifestClient = clientForDisplayedBase()
      const request = {}
      const packagePath = manifestPath(baseUrlInput, projectId, trimmed).replace(/\/manifest$/, "/package.zip")
      const url = URL.parse(packagePath, window.location.href)
      const packageUrl = url && (url.protocol === "https:" || url.protocol === "http:") ? url.href : undefined
      setManifestViewer({ open: true, version: trimmed, request, packageUrl, status: "loading" })
      manifestClient
        .fetchManifest(projectId, trimmed)
        .then((manifest) => {
          // 只更新「仍打开且仍是同一次查看动作」的状态：手动关闭或切换版本后不弹回。
          setManifestViewer((current) =>
            current.open && current.request === request
              ? { ...current, status: "ready", manifest }
              : current,
          )
        })
        .catch((error: unknown) => {
          setManifestViewer((current) =>
            current.open && current.request === request
              ? { ...current, status: "error", error: releaseErrorDetail(error) }
              : current,
          )
        })
    },
    [baseUrlInput, clientForDisplayedBase, projectId],
  )

  const closeManifest = useCallback(() => {
    setManifestViewer((current) => ({ ...current, open: false }))
  }, [])

  return (
    <section aria-labelledby="releases-heading" className={cn("rounded-xl border bg-card", className)}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div>
          <h2 id="releases-heading" className="text-lg font-semibold tracking-tight">发布</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">把已保存的草稿修订固定为不可变版本</p>
        </div>
        {catalog?.serverId && (
          <p
            className="font-mono text-xs text-muted-foreground"
            title={`服务器 ID ${catalog.serverId}`}
          >
            服务器 {catalog.serverId.slice(0, 8)}…
          </p>
        )}
      </div>

      <div className="grid gap-4 p-4">
        <div className="grid gap-1 rounded-lg border bg-background/50 p-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">地图草稿</span>
            <span className="truncate font-mono text-xs" title={mapId ?? undefined}>
              {mapId ?? "未选择"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">将发布修订</span>
            <span className="font-mono text-xs">{revision != null ? `r${revision}` : "—"}</span>
          </div>
        </div>

        {!gate.ok && (
          <div
            role="alert"
            className="rounded-md border border-amber-500/50 bg-amber-500/5 p-3 text-sm"
          >
            <p className="font-medium">暂不能发布</p>
            <p className="mt-0.5 text-muted-foreground">{gate.reason}</p>
          </div>
        )}

        <label className="grid gap-1.5 text-sm">
          <span className="font-medium">服务端基础 URL</span>
          <Input
            value={baseUrlInput}
            onChange={(event) => setBaseUrlInput(event.target.value)}
            placeholder="留空使用同源服务"
            spellCheck={false}
          />
          <span className="text-xs text-muted-foreground">
            {appliedBase === "" ? "当前：同源（相对路径请求）" : `当前：${appliedBase}`}
            {normalizeBaseUrl(baseUrlInput) !== appliedBase && "（输入中的地址将在发布/查看时立即生效）"}
          </span>
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={handlePublish} disabled={!gate.ok || publishState.kind === "loading"}>
            {publishState.kind === "loading"
              ? "发布中…"
              : revision != null
                ? `发布修订 r${revision}`
                : "发布"}
          </Button>
          <p className="text-xs text-muted-foreground">
            同一草稿修订重复发布是幂等的：服务端会返回原版本与原清单。
          </p>
        </div>

        {publishState.kind === "error" && <ErrorNote error={publishState.error} />}

        {publishState.kind === "done" && (
          <div className="grid gap-2 rounded-lg border border-ring/50 bg-background/50 p-3 text-sm">
            <p className="font-medium">
              ✓ 已发布版本 v{publishState.result.version}
              {publishState.result.idempotent && "（该修订此前已发布，返回原版本）"}
            </p>
            <div className="grid gap-1 text-xs text-muted-foreground">
              <p>
                草稿修订：
                <span className="font-mono">
                  r{publishState.result.release.draftRevision ?? "—"}
                </span>
                ；发布时间：{formatDateTime(publishState.result.release.createdAt)}
              </p>
              <p>
                校验：
                {publishState.result.validation.ok ? (
                  <span className="text-foreground">通过</span>
                ) : (
                  <span className="text-destructive">未通过</span>
                )}
                {publishState.result.validation.requires.length > 0 &&
                  `（要求：${publishState.result.validation.requires.join("、")}）`}
              </p>
              {publishState.result.release.manifest && (
                <p className="break-all font-mono">{publishState.result.release.manifest}</p>
              )}
            </div>
            <div>
              <Button variant="outline" size="sm" onClick={() => openManifest(publishState.result.version)}>
                查看清单
              </Button>
            </div>
          </div>
        )}

        <div className="grid gap-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid min-w-40 grow gap-1 text-sm">
              <span className="font-medium">查看版本清单</span>
              <Input
                value={versionInput}
                onChange={(event) => setVersionInput(event.target.value)}
                placeholder="版本号，如 1"
                inputMode="numeric"
                onKeyDown={(event) => {
                  if (event.key === "Enter") openManifest(versionInput)
                }}
              />
            </label>
            <Button
              variant="outline"
              onClick={() => openManifest(versionInput)}
              disabled={!versionInput.trim() || (manifestViewer.open && manifestViewer.status === "loading")}
            >
              {manifestViewer.open && manifestViewer.status === "loading" ? "获取中…" : "查看清单"}
            </Button>
          </div>

          {catalogError && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ErrorNote error={catalogError} className="grow" />
              <Button variant="outline" size="sm" onClick={loadCatalog}>重试</Button>
            </div>
          )}
          {!catalogError && catalog === null && (
            <p className="text-xs text-muted-foreground" role="status">正在加载发布目录…</p>
          )}
          {catalog !== null && (
            <p className="text-xs text-muted-foreground">
              {catalog.projects.length === 0
                ? "发布目录为空：还没有任何项目发布过版本。"
                : currentProject?.recommendedVersion
                  ? `当前项目推荐版本 v${currentProject.recommendedVersion}`
                  : "当前项目还没有发布过版本。"}
            </p>
          )}
        </div>
      </div>

      <Dialog open={manifestViewer.open} onOpenChange={(open) => !open && closeManifest()}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>版本清单 v{manifestViewer.version}</DialogTitle>
            <DialogDescription className="break-all font-mono text-xs">
              GET /api/v1/catalog/{projectId}/releases/{manifestViewer.version}/manifest
            </DialogDescription>
          </DialogHeader>

          {manifestViewer.status === "loading" && (
            <p className="py-6 text-center text-sm text-muted-foreground" role="status">
              正在获取清单…
            </p>
          )}
          {manifestViewer.status === "error" && manifestViewer.error && (
            <ErrorNote error={manifestViewer.error} />
          )}
          {manifestViewer.status === "ready" && manifestViewer.manifest && (
            <div className="grid gap-3">
              <div className="grid gap-1 text-sm">
                <p className="text-muted-foreground">
                  入口：
                  <span className="font-mono text-foreground">
                    {manifestViewer.manifest.entry.path ?? "—"}
                  </span>
                  （{manifestViewer.manifest.entry.kind ?? "—"}）；要求：
                  {manifestViewer.manifest.requires.join("、") || "—"}
                </p>
                {manifestViewer.manifest.files.map((file) => (
                  <p key={file.path} className="text-xs text-muted-foreground">
                    <span className="font-mono">{file.path}</span>
                    {file.sha256 && (
                      <span className="font-mono" title={file.sha256}>
                        {" "}
                        sha256:{file.sha256.slice(0, 16)}…
                      </span>
                    )}
                    {" "}
                    {formatBytes(file.size)}
                    {file.mediaType ? ` · ${file.mediaType}` : ""}
                  </p>
                ))}
              </div>
              {manifestViewer.packageUrl && (
                <Button asChild variant="outline" className="justify-self-start">
                  <a href={manifestViewer.packageUrl} download>下载离线包</a>
                </Button>
              )}
              <pre className="max-h-80 overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed">
                {JSON.stringify(manifestViewer.manifest, null, 2)}
              </pre>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
