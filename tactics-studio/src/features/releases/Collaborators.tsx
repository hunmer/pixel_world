import { studioFetch, TOKEN_CHANGED_EVENT, TOKEN_STORAGE_KEY } from "../../studioFetch.mjs"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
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
import { isValidUuid, normalizeBaseUrl } from "./logic.mjs"
import {
	createAccessClient,
	releaseErrorDetail,
	type ReleaseErrorDetail,
	type SessionSummary,
} from "./api"

// releases/Collaborators.tsx — P5 协作设置面板（独立模块）。
// 集成点：
//   <Collaborators projectId={id} ownerId={project.ownerId} collaborators={project.collaborators} />
// ownerId / collaborators 来自 GET /api/v1/projects（账号模式才携带；本地模式为 undefined）。
//
// 身份契约（对齐 server/access.mjs）：
//   * STUDIO_ACCESS=local（默认）：完全无鉴权，此面板只显示说明，不出现任何操作；
//   * STUDIO_ACCESS=accounts：Bearer token 登录；token 由本面板存入
//     localStorage("tactics-studio.token")，刷新后自动恢复会话；
//   * 协作者管理 = 仅作者（PUT collaborators 全量替换，userId 为账号 UUID）；
//   * 认领 = 迁移档案（ownerId 为空）先到先得，409 表示已被他人认领。

// token 存储键与变更事件（ReleaseHistory 监听同一事件，登录后无需刷新即可切换推荐）。
export { TOKEN_STORAGE_KEY, TOKEN_CHANGED_EVENT }

interface CollaboratorsPanelProps {
	/** 当前游戏档案（项目）id。 */
	projectId?: string
	/** 档案作者账号 id；本地模式或未知时为 undefined，待认领迁移档案为 null。 */
	ownerId?: string | null
	/** 当前协作者账号 id 列表（账号模式）。 */
	collaborators?: string[]
	/** 保存成功后回调（用于上层同步档案对象；可选）。 */
	onCollaboratorsChanged?: (collaborators: string[]) => void
	className?: string
}

interface RegisterState {
	open: boolean
	name: string
	submitting: boolean
	error: ReleaseErrorDetail | null
	// 注册成功：token 仅此一次返回，关闭对话框后不可再取。
	result: { id: string; name: string; token: string } | null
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

function shortId(id: string): string {
	return id.length > 13 ? `${id.slice(0, 13)}…` : id
}

// 多行 / 逗号分隔的账号输入 → UUID 列表（保留原文行以便错误定位）。
function parseUserIdsInput(text: string): { userIds: string[]; invalidLines: Array<{ line: string; index: number }> } {
	const lines = text
		.split(/[\n,]+/)
		.map((line) => line.trim())
		.filter((line) => line !== "")
	const userIds: string[] = []
	const invalidLines: Array<{ line: string; index: number }> = []
	for (const [index, line] of lines.entries()) {
		if (isValidUuid(line)) userIds.push(line)
		else invalidLines.push({ line, index })
	}
	return { userIds, invalidLines }
}

export function Collaborators({
	projectId,
	ownerId,
	collaborators,
	onCollaboratorsChanged,
	className,
}: CollaboratorsPanelProps) {
	const [token, setToken] = useState(() => window.localStorage.getItem(TOKEN_STORAGE_KEY) ?? "")
	const [tokenInput, setTokenInput] = useState("")
	const [session, setSession] = useState<SessionSummary | null>(null)
	const [sessionError, setSessionError] = useState<ReleaseErrorDetail | null>(null)
	const [claiming, setClaiming] = useState(false)
	const [claimError, setClaimError] = useState<ReleaseErrorDetail | null>(null)
	const [claimDone, setClaimDone] = useState(false)
	const [collabInput, setCollabInput] = useState(() => (collaborators ?? []).join("\n"))
	const [savingCollab, setSavingCollab] = useState(false)
	const [collabError, setCollabError] = useState<ReleaseErrorDetail | null>(null)
	const [collabSaved, setCollabSaved] = useState<string[] | null>(null)
	const [register, setRegister] = useState<RegisterState>({
		open: false,
		name: "",
		submitting: false,
		error: null,
		result: null,
	})
	const [copied, setCopied] = useState(false)

	const sessionEpoch = useRef(0)

	const client = useMemo(
		() => createAccessClient({ fetchImpl: studioFetch }),
		[token],
	)

	// 外层传入的 collaborators 变化时同步编辑区（未编辑时）。
	useEffect(() => {
		setCollabInput((collaborators ?? []).join("\n"))
		setCollabSaved(null)
	}, [collaborators])

	useEffect(() => {
		setSession(null)
		setSessionError(null)
		setClaimError(null)
		setClaimDone(false)
	}, [projectId, token])

	const loadSession = useCallback(() => {
		const epoch = ++sessionEpoch.current
		setSessionError(null)
		client
			.fetchSession()
			.then((summary) => {
				if (epoch !== sessionEpoch.current) return
				setSession(summary)
			})
			.catch((error: unknown) => {
				if (epoch !== sessionEpoch.current) return
				setSession(null)
				setSessionError(releaseErrorDetail(error))
			})
	}, [client])

	useEffect(() => {
		loadSession()
	}, [loadSession])

	const saveToken = useCallback(() => {
		const trimmed = tokenInput.trim()
		if (!trimmed) return
		window.localStorage.setItem(TOKEN_STORAGE_KEY, trimmed)
		window.dispatchEvent(new Event(TOKEN_CHANGED_EVENT))
		setToken(trimmed)
		setTokenInput("")
	}, [tokenInput])

	const clearToken = useCallback(() => {
		window.localStorage.removeItem(TOKEN_STORAGE_KEY)
		window.dispatchEvent(new Event(TOKEN_CHANGED_EVENT))
		setToken("")
	}, [])

	const handleClaim = useCallback(() => {
		if (!projectId) return
		setClaiming(true)
		setClaimError(null)
		setClaimDone(false)
		client
			.claimProject(projectId)
			.then(() => {
				setClaimDone(true)
				loadSession()
			})
			.catch((error: unknown) => {
				setClaimError(releaseErrorDetail(error))
			})
			.finally(() => {
				setClaiming(false)
			})
	}, [client, loadSession, projectId])

	const parsedInput = useMemo(() => parseUserIdsInput(collabInput), [collabInput])

	const handleSaveCollaborators = useCallback(() => {
		if (!projectId || parsedInput.invalidLines.length > 0) return
		setSavingCollab(true)
		setCollabError(null)
		client
			.putCollaborators(projectId, parsedInput.userIds)
			.then((result) => {
				setCollabSaved(result.collaborators)
				onCollaboratorsChanged?.(result.collaborators)
			})
			.catch((error: unknown) => {
				setCollabError(releaseErrorDetail(error))
			})
			.finally(() => {
				setSavingCollab(false)
			})
	}, [client, onCollaboratorsChanged, parsedInput, projectId])

	const submitRegister = useCallback(() => {
		const name = register.name.trim()
		if (!name || register.submitting) return
		setRegister((current) => ({ ...current, submitting: true, error: null }))
		client
			.registerUser(name)
			.then((result) => {
				setRegister((current) => ({ ...current, submitting: false, result }))
			})
			.catch((error: unknown) => {
				setRegister((current) => ({ ...current, submitting: false, error: releaseErrorDetail(error) }))
			})
	}, [client, register.name, register.submitting])

	const useRegisteredToken = useCallback(() => {
		if (!register.result) return
		window.localStorage.setItem(TOKEN_STORAGE_KEY, register.result.token)
		window.dispatchEvent(new Event(TOKEN_CHANGED_EVENT))
		setToken(register.result.token)
		setRegister({ open: false, name: "", submitting: false, error: null, result: null })
	}, [register.result])

	const copyToken = useCallback(async () => {
		if (!register.result) return
		try {
			await navigator.clipboard.writeText(register.result.token)
			setCopied(true)
			window.setTimeout(() => setCopied(false), 2000)
		} catch {
			// 剪贴板不可用时静默降级：token 已明文展示，可手动复制。
		}
	}, [register.result])

	const isOwner = session?.user != null && (ownerId === session.user.id || claimDone)

	return (
		<section aria-labelledby="collaborators-heading" className={cn("rounded-xl border bg-card", className)} id="collaborators">
			<div className="border-b p-4">
				<h2 id="collaborators-heading" className="text-lg font-semibold tracking-tight">协作设置</h2>
				<p className="mt-0.5 text-xs text-muted-foreground">
					账号模式下管理作者与协作者；本地模式无需账号
				</p>
			</div>

			<div className="grid gap-4 p-4">
				{sessionError && (
					<div className="flex flex-wrap items-center justify-between gap-2">
						<ErrorNote error={sessionError} className="grow" />
						<Button variant="outline" size="sm" onClick={loadSession}>重试</Button>
					</div>
				)}

				{!sessionError && session === null && (
					<p className="text-xs text-muted-foreground" role="status">正在读取会话…</p>
				)}

				{session?.mode === "local" && (
					<div className="grid gap-1 rounded-lg border p-3 text-sm">
						<p className="font-medium">本地模式（STUDIO_ACCESS=local）</p>
						<p className="text-xs text-muted-foreground">
							所有请求视为本地作者，无需登录与协作管理；行为与单机版一致。
							如需账号与协作，请在服务端设置 STUDIO_ACCESS=accounts 后重启。
						</p>
					</div>
				)}

				{session?.mode === "accounts" && (
					<div className="grid gap-3">
						<div className="grid gap-2 rounded-lg border p-3 text-sm">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<span className="font-medium">当前身份</span>
								{session.user ? (
									<Button variant="ghost" size="sm" onClick={clearToken}>退出登录</Button>
								) : (
									<Button variant="outline" size="sm" onClick={() => setRegister((current) => ({ ...current, open: true }))}>
										注册新账号
									)</Button>
								)}
							</div>
							{session.user ? (
								<p className="text-xs text-muted-foreground">
									已登录：<span className="font-medium text-foreground">{session.user.name}</span>
									<span className="ml-2 font-mono">{shortId(session.user.id)}</span>
								</p>
							) : (
								<p className="text-xs text-muted-foreground">未登录：注册账号或粘贴已有 token 登录。</p>
							)}
							{!session.user && (
								<div className="flex flex-wrap items-end gap-2">
									<label className="grid min-w-56 grow gap-1">
										<span className="text-xs text-muted-foreground">访问 token</span>
										<Input
											type="password"
											value={tokenInput}
											onChange={(event) => setTokenInput(event.target.value)}
											placeholder="粘贴注册时获得的 token"
											spellCheck={false}
											onKeyDown={(event) => {
												if (event.key === "Enter") saveToken()
											}}
										/>
									</label>
									<Button variant="secondary" size="sm" disabled={!tokenInput.trim()} onClick={saveToken}>
										登录
									</Button>
								</div>
							)}
						</div>

						{projectId && <>
						<div className="grid gap-2 rounded-lg border p-3 text-sm">
							<p className="font-medium">档案所有权</p>
							{ownerId != null && !claimDone ? (
								<p className="text-xs text-muted-foreground">
									作者：<span className="font-mono">{shortId(ownerId)}</span>
									{session.user && session.user.id !== ownerId && "（不是你）"}
								</p>
							) : session.user ? (
								<div className="grid gap-2">
									<p className="text-xs text-muted-foreground">
										此档案还没有作者（迁移档案）；先到先得认领。
									</p>
									<Button variant="secondary" size="sm" disabled={claiming} onClick={handleClaim}>
										{claiming ? "认领中…" : "认领此档案"}
									</Button>
									{claimDone && (
										<p className="text-xs text-foreground">✓ 认领成功，你已成为该档案作者。</p>
									)}
								</div>
							) : (
								<p className="text-xs text-muted-foreground">
									此档案还没有作者（迁移档案）；登录后可认领。
								</p>
							)}
						</div>

						{claimError && <ErrorNote error={claimError} />}

						<div className="grid gap-2 rounded-lg border p-3 text-sm">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<p className="font-medium">协作者</p>
								{isOwner && (
									<Button
										size="sm"
										disabled={savingCollab || parsedInput.invalidLines.length > 0}
										onClick={handleSaveCollaborators}
									>
										{savingCollab ? "保存中…" : "保存协作者"}
									</Button>
								)}
							</div>
							{isOwner ? (
								<div className="grid gap-1.5">
									<label className="grid gap-1">
										<span className="text-xs text-muted-foreground">
											每行一个账号 UUID（全量替换；作者不能同时是协作者；账号须已注册）
										</span>
										<textarea
											className="min-h-24 w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
											value={collabInput}
											spellCheck={false}
											onChange={(event) => {
												setCollabInput(event.target.value)
												setCollabSaved(null)
											}}
										/>
									</label>
									{parsedInput.invalidLines.length > 0 && (
										<p className="text-xs text-destructive" role="alert">
											第 {parsedInput.invalidLines.map(({ index }) => index + 1).join("、")} 行不是有效的账号
											UUID（{parsedInput.invalidLines[0].line.slice(0, 24)}…）。
										</p>
									)}
									{collabSaved && (
										<p className="text-xs text-foreground">
											✓ 已保存 {collabSaved.length} 位协作者。
										</p>
									)}
								</div>
							) : (
								<p className="text-xs text-muted-foreground">
									{(collaborators ?? []).length === 0
										? "暂无协作者。"
										: `共 ${(collaborators ?? []).length} 位协作者（仅作者可修改）。`}
								</p>
							)}
							{collabError && <ErrorNote error={collabError} />}
						</div>
						</>}
					</div>
				)}
			</div>

			<Dialog
				open={register.open}
				onOpenChange={(open) =>
					!open && setRegister({ open: false, name: "", submitting: false, error: null, result: null })
				}
			>
				<DialogContent className="sm:max-w-md">
					<DialogHeader>
						<DialogTitle>注册新账号</DialogTitle>
						<DialogDescription>
							注册后获得访问 token；token 仅显示一次，请立即保存。
						</DialogDescription>
					</DialogHeader>
					{register.result ? (
						<div className="grid gap-3">
							<p className="text-sm">
								✓ 账号 <span className="font-medium">{register.result.name}</span> 已创建。
							</p>
							<div className="grid gap-1">
								<p className="text-xs text-muted-foreground">访问 token（仅此一次显示）：</p>
								<code className="break-all rounded-md bg-muted p-3 font-mono text-xs">
									{register.result.token}
								</code>
							</div>
							<DialogFooter>
								<Button variant="outline" size="sm" onClick={copyToken}>
									{copied ? "已复制" : "复制 token"}
								</Button>
								<Button size="sm" onClick={useRegisteredToken}>保存并登录</Button>
							</DialogFooter>
						</div>
					) : (
						<div className="grid gap-3">
							<label className="grid gap-1.5 text-sm">
								<span className="font-medium">账号名称</span>
								<Input
									value={register.name}
									onChange={(event) => setRegister((current) => ({ ...current, name: event.target.value }))}
									placeholder="1 至 40 个字符"
									onKeyDown={(event) => {
										if (event.key === "Enter") submitRegister()
									}}
								/>
							</label>
							{register.error && <ErrorNote error={register.error} />}
							<DialogFooter>
								<Button disabled={!register.name.trim() || register.submitting} onClick={submitRegister}>
									{register.submitting ? "注册中…" : "注册"}
								</Button>
							</DialogFooter>
						</div>
					)}
				</DialogContent>
			</Dialog>
		</section>
	)
}
