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
import { manifestPath, normalizeBaseUrl } from "./logic.mjs"
import { TOKEN_CHANGED_EVENT, TOKEN_STORAGE_KEY } from "./Collaborators"
import {
	createReleasesClient,
	describeReleaseSummary,
	releaseErrorDetail,
	sortReleasesNewestFirst,
	type ReleaseErrorDetail,
	type ReleaseHistory,
	type ReleaseHistoryEntry,
	type ReleaseManifest,
} from "./api"

// releases/ReleaseHistory.tsx — P5 版本历史与推荐切换面板（独立模块）。
// 集成点：任意工作区挂载即可，例：
//   <ReleaseHistory projectId={projectId} onOpenMapDraft={(mapId) => ...} />
//
// 交互契约：
//   * 历史与草稿清单各自持有请求纪元（epoch）：projectId / baseUrl 变化即作废在途回写，
//     旧项目的响应绝不污染当前界面；
//   * 推荐切换成功后重拉历史；401/403/404 展示服务端中文错误并保留重试入口；
//     并发场景（他人已切换指针）在重拉后自然呈现最新状态；
//   * 清单 Dialog 的异步回调只更新「仍处于同一次查看动作」的状态（request 身份比对），
//     手动关闭或切换版本后迟到的结果不再弹回；
//   * 固定版本的 manifest / package.zip 是不可变资源：切换推荐指针不影响任何历史版本的可下载性。

const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" })

function formatDateTime(value?: string): string {
	if (!value) return "—"
	const date = new Date(value)
	return Number.isNaN(date.getTime()) ? value : dateFormat.format(date)
}

interface MapDraftSummary {
	id: string
	name: string
	revision: number
	updatedAt?: string
}

interface LevelDraftSummary {
	id: string
	name: string
	mapId?: string
	revision: number
	updatedAt?: string
}

interface DraftSummaries {
	maps: MapDraftSummary[]
	levels: LevelDraftSummary[]
}

interface ManifestViewer {
	open: boolean
	version: string
	packageUrl?: string
	request?: object
	status: "loading" | "ready" | "error"
	error?: ReleaseErrorDetail
	manifest?: ReleaseManifest | null
}

interface ReleaseHistoryPanelProps {
	/** 当前游戏档案（项目）id。 */
	projectId: string
	/** 草稿预览入口：打开地图草稿编辑；未提供时地图行不渲染跳转按钮。 */
	onOpenMapDraft?: (mapId: string) => void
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value)
}

// 草稿清单宽松归一化：坏元素降级为占位而不是整体失败。
function parseDraftList<T extends { id: string }>(
	payload: unknown,
	key: string,
	mapEntry: (entry: Record<string, unknown>) => T,
): T[] | null {
	if (!isPlainObject(payload) || !Array.isArray(payload[key])) return null
	return (payload[key] as unknown[])
		.filter(isPlainObject)
		.map(mapEntry)
		.filter((entry) => entry.id !== "")
}

export function ReleaseHistory({ projectId, onOpenMapDraft, className }: ReleaseHistoryPanelProps) {
	const [baseUrlInput, setBaseUrlInput] = useState("")
	const [appliedBase, setAppliedBase] = useState("")
	// 登录 token：与 Collaborators 面板共享 localStorage 键，登录/退出即时联动（免刷新）。
	const [token, setToken] = useState(() => window.localStorage.getItem(TOKEN_STORAGE_KEY) ?? "")
	const [history, setHistory] = useState<ReleaseHistory | null>(null)
	const [historyError, setHistoryError] = useState<ReleaseErrorDetail | null>(null)
	const [switchingTo, setSwitchingTo] = useState<string | null>(null)
	const [switchError, setSwitchError] = useState<ReleaseErrorDetail | null>(null)
	const [drafts, setDrafts] = useState<DraftSummaries | null>(null)
	const [draftsError, setDraftsError] = useState<ReleaseErrorDetail | null>(null)
	const [manifestViewer, setManifestViewer] = useState<ManifestViewer>({
		open: false,
		version: "",
		status: "loading",
	})

	// 历史与草稿清单各自的请求纪元：+1 即作废所有更早的在途回写。
	const historyEpoch = useRef(0)
	const draftsEpoch = useRef(0)

	const client = useMemo(
		() => createReleasesClient({ baseUrl: appliedBase, fetchImpl: studioFetch }),
		[appliedBase, token],
	)

	// token 在 Collaborators 面板登录/退出时通过自定义事件广播（跨标签页走 storage 事件）。
	useEffect(() => {
		const syncToken = () => setToken(window.localStorage.getItem(TOKEN_STORAGE_KEY) ?? "")
		window.addEventListener(TOKEN_CHANGED_EVENT, syncToken)
		window.addEventListener("storage", syncToken)
		return () => {
			window.removeEventListener(TOKEN_CHANGED_EVENT, syncToken)
			window.removeEventListener("storage", syncToken)
		}
	}, [])

	// 服务地址输入防抖 400ms 后应用；projectId 变化时重置异步状态，防止旧项目数据残留。
	useEffect(() => {
		const timer = window.setTimeout(() => setAppliedBase(baseUrlInput.trim()), 400)
		return () => window.clearTimeout(timer)
	}, [baseUrlInput])

	useEffect(() => {
		setHistory(null)
		setHistoryError(null)
		setSwitchError(null)
		setDrafts(null)
		setDraftsError(null)
	}, [projectId, appliedBase])

	const loadHistory = useCallback(() => {
		const epoch = ++historyEpoch.current
		setHistoryError(null)
		client
			.listReleases(projectId)
			.then((summary) => {
				if (epoch !== historyEpoch.current) return
				setHistory(summary)
			})
			.catch((error: unknown) => {
				if (epoch !== historyEpoch.current) return
				setHistory(null)
				setHistoryError(releaseErrorDetail(error))
			})
	}, [client, projectId])

	useEffect(() => {
		loadHistory()
	}, [loadHistory])

	// 草稿预览：地图与关卡草稿清单（预览权限：作者或协作者；401/403 时给出权限说明）。
	useEffect(() => {
		const epoch = ++draftsEpoch.current
		let cancelled = false
		const base = normalizeBaseUrl(appliedBase)
		const load = async () => {
			try {
				const [mapsPayload, levelsPayload] = await Promise.all([
					studioFetch(`${base}/api/v1/projects/${encodeURIComponent(projectId)}/maps`),
					studioFetch(`${base}/api/v1/projects/${encodeURIComponent(projectId)}/levels`),
				])
				if (epoch !== draftsEpoch.current) return
				const read = async (response: Response) => {
					const text = await response.text().catch(() => "")
					if (!text) return null
					try {
						return JSON.parse(text)
					} catch {
						return null
					}
				}
				const failed = mapsPayload.status === 401 || mapsPayload.status === 403 || levelsPayload.status === 401 || levelsPayload.status === 403
				if (failed) {
					setDrafts(null)
					setDraftsError({
						message: "草稿预览需要作者或协作者权限。",
						detail: "账号模式下请先登录协作者账号；本地模式不会出现此提示。",
					})
					return
				}
				const maps = parseDraftList(await read(mapsPayload), "maps", (entry) => ({
					id: typeof entry.id === "string" ? entry.id : "",
					name: typeof entry.name === "string" ? entry.name : "",
					revision: typeof entry.revision === "number" ? entry.revision : 0,
					updatedAt: typeof entry.updatedAt === "string" ? entry.updatedAt : undefined,
				})) ?? []
				const levels = parseDraftList(await read(levelsPayload), "levels", (entry) => ({
					id: typeof entry.id === "string" ? entry.id : "",
					name: typeof entry.name === "string" ? entry.name : "",
					mapId: typeof entry.mapId === "string" ? entry.mapId : undefined,
					revision: typeof entry.revision === "number" ? entry.revision : 0,
					updatedAt: typeof entry.updatedAt === "string" ? entry.updatedAt : undefined,
				})) ?? []
				if (cancelled || epoch !== draftsEpoch.current) return
				setDrafts({ maps, levels })
				setDraftsError(null)
			} catch {
				if (epoch !== draftsEpoch.current) return
				setDrafts(null)
				setDraftsError({ message: "无法读取草稿清单，请确认服务是否在运行。" })
			}
		}
		void load()
		return () => {
			cancelled = true
		}
	}, [appliedBase, projectId, token])

	const handleSetRecommended = useCallback(
		(version: string) => {
			setSwitchingTo(version)
			setSwitchError(null)
			client
				.setRecommended(projectId, version)
				.then(() => {
					// 刷新历史：并发场景下他人可能已切换指针，重拉后呈现服务端权威状态。
					loadHistory()
				})
				.catch((error: unknown) => {
					const detail = releaseErrorDetail(error)
					// 未登录提示指向协作者面板；其余（403 无权限/404 版本不存在）展示服务端文案。
					if (detail.status === 401) {
						detail.message = "请先在「协作与权限」面板登录，再切换推荐版本。"
					}
					setSwitchError(detail)
					// 失败也重拉：指针可能已被并发修改，界面不该停留在旧认知。
					loadHistory()
				})
				.finally(() => {
					setSwitchingTo(null)
				})
		},
		[client, loadHistory, projectId],
	)

	const openManifest = useCallback(
		(version: string) => {
			const trimmed = version.trim()
			if (!trimmed) return
			const base = normalizeBaseUrl(baseUrlInput)
			const packagePath = manifestPath(baseUrlInput, projectId, trimmed).replace(/\/manifest$/, "/package.zip")
			const url = URL.parse(packagePath, window.location.href)
			const packageUrl = url && (url.protocol === "https:" || url.protocol === "http:") ? url.href : undefined
			const request = {}
			setManifestViewer({ open: true, version: trimmed, request, packageUrl, status: "loading" })
			const manifestClient = base === appliedBase ? client : createReleasesClient({ baseUrl: base })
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
		[appliedBase, baseUrlInput, client, projectId],
	)

	const closeManifest = useCallback(() => {
		setManifestViewer((current) => ({ ...current, open: false }))
	}, [])

	const releases = useMemo(
		() => (history ? sortReleasesNewestFirst(history.releases) : []),
		[history],
	)
	const recommended = history?.recommendedVersion ?? null

	return (
		<section aria-labelledby="release-history-heading" className={cn("rounded-xl border bg-card", className)} id="release-history">
			<div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
				<div>
					<h2 id="release-history-heading" className="text-lg font-semibold tracking-tight">版本历史</h2>
					<p className="mt-0.5 text-xs text-muted-foreground">
						固定版本不可变；推荐指针决定公开目录默认下载的版本
					</p>
				</div>
				<Button variant="outline" size="sm" onClick={loadHistory}>刷新</Button>
			</div>

			<div className="grid gap-4 p-4">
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
					</span>
				</label>

				{historyError && (
					<div className="flex flex-wrap items-center justify-between gap-2">
						<ErrorNote error={historyError} className="grow" />
						<Button variant="outline" size="sm" onClick={loadHistory}>重试</Button>
					</div>
				)}
				{!historyError && history === null && (
					<p className="text-xs text-muted-foreground" role="status">正在加载版本历史…</p>
				)}

				{switchError && <ErrorNote error={switchError} />}

				{history !== null && releases.length === 0 && (
					<p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
						还没有发布过版本。发布地图修订或战役关卡后，这里会出现完整的版本历史。
					</p>
				)}

				{releases.length > 0 && (
					<ul className="grid gap-2">
						{releases.map((release) => (
							<ReleaseRow
								key={release.version}
								release={release}
								recommended={recommended === release.version}
								switching={switchingTo === release.version}
								anySwitching={switchingTo !== null}
								onSetRecommended={() => handleSetRecommended(release.version)}
								onOpenManifest={() => openManifest(release.version)}
							/>
						))}
					</ul>
				)}

				<div className="grid gap-2 rounded-lg border p-3">
					<h3 className="text-sm font-semibold">草稿预览</h3>
					<p className="text-xs text-muted-foreground">
						当前项目的地图与关卡草稿（未保存为版本的内容）；发布固定的是已保存的修订。
					</p>
					{draftsError && <ErrorNote error={draftsError} />}
					{!draftsError && drafts === null && (
						<p className="text-xs text-muted-foreground" role="status">正在读取草稿清单…</p>
					)}
					{drafts && drafts.maps.length === 0 && drafts.levels.length === 0 && (
						<p className="text-xs text-muted-foreground">暂无草稿。</p>
					)}
					{drafts && drafts.maps.length > 0 && (
						<div className="grid gap-1">
							<p className="text-xs font-medium text-muted-foreground">地图草稿 · {drafts.maps.length}</p>
							{drafts.maps.map((map) => (
								<div key={map.id} className="flex items-center justify-between gap-2 rounded-md border bg-background/50 px-2.5 py-1.5 text-sm">
									<span className="min-w-0 truncate">
										<span className="truncate">{map.name || "未命名地图"}</span>
										<span className="ml-2 font-mono text-xs text-muted-foreground">r{map.revision}</span>
									</span>
									{onOpenMapDraft && (
										<Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onOpenMapDraft(map.id)}>
											打开
										</Button>
									)}
								</div>
							))}
						</div>
					)}
					{drafts && drafts.levels.length > 0 && (
						<div className="grid gap-1">
							<p className="text-xs font-medium text-muted-foreground">关卡草稿 · {drafts.levels.length}</p>
							{drafts.levels.map((level) => (
								<div key={level.id} className="flex items-center justify-between gap-2 rounded-md border bg-background/50 px-2.5 py-1.5 text-sm">
									<span className="min-w-0 truncate">
										<span className="truncate">{level.name || "未命名关卡"}</span>
										<span className="ml-2 font-mono text-xs text-muted-foreground">r{level.revision}</span>
									</span>
								</div>
							))}
						</div>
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
								{manifestViewer.manifest.files.slice(0, 8).map((file) => (
									<p key={file.path} className="text-xs text-muted-foreground">
										<span className="font-mono">{file.path}</span>
									</p>
								))}
								{manifestViewer.manifest.files.length > 8 && (
									<p className="text-xs text-muted-foreground">…共 {manifestViewer.manifest.files.length} 个文件</p>
								)}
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

function ReleaseRow({
	release,
	recommended,
	switching,
	anySwitching,
	onSetRecommended,
	onOpenManifest,
}: {
	release: ReleaseHistoryEntry
	recommended: boolean
	switching: boolean
	anySwitching: boolean
	onSetRecommended: () => void
	onOpenManifest: () => void
}) {
	const summary = describeReleaseSummary(release)
	return (
		<li
			className={cn(
				"grid gap-2 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center",
				recommended && "border-ring/60 bg-background/60",
			)}
		>
			<div className="grid gap-0.5">
				<div className="flex flex-wrap items-center gap-2">
					<span className="font-mono text-sm font-semibold">v{release.version}</span>
					<span
						className={cn(
							"rounded border px-1.5 py-0.5 text-[11px] font-medium",
							release.kind === "campaign"
								? "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300"
								: "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300",
						)}
						title={release.kind === "campaign" ? "战役发布（多关卡）" : "地图发布（单战场）"}
					>
						{summary.typeLabel}
					</span>
					{recommended && (
						<span className="rounded border border-ring/50 bg-accent px-1.5 py-0.5 text-[11px] font-medium text-accent-foreground">
							推荐
						</span>
					)}
				</div>
				<p className="text-xs text-muted-foreground">
					{summary.detail || "—"} · 发布于 {formatDateTime(release.createdAt)}
				</p>
			</div>
			<div className="flex flex-wrap gap-2 sm:justify-end">
				<Button variant="outline" size="sm" onClick={onOpenManifest}>查看清单</Button>
				<Button
					variant={recommended ? "ghost" : "secondary"}
					size="sm"
					disabled={recommended || switching || anySwitching}
					onClick={onSetRecommended}
					aria-label={`把版本 v${release.version} 设为推荐`}
				>
					{switching ? "切换中…" : recommended ? "当前推荐" : "设为推荐"}
				</Button>
			</div>
		</li>
	)
}
