import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { AssetApiError } from "./api"
import {
  GENERATION_KINDS,
  createGenerationsClient,
  describeGenerationStatus,
  isTerminalStatus,
  type GenerationTask,
} from "./generationsClient.mjs"

export interface GenerationPanelProps {
  projectId: string
  /** 任务完成入库后回调（刷新草稿库列表）。 */
  onLibraryChanged: () => void
}

const KIND_LABELS: Record<string, string> = {
  terrain: "地皮",
  plant: "植物",
  building: "建筑",
  character: "角色",
}

const POLL_INTERVAL_MS = 2000

// GenerationPanel — 素材生成任务面板（P5）：提交生成任务（本地确定性适配器，
// 同一 prompt+seed 恒同一字节）、轮询进度、失败重试；任务完成后产物以新稳定
// ID（gen.<task>.<n>）进入项目素材库 —— 不隐式替换任何既有素材，替换图像
// 仍在素材编辑器里显式操作。
export function GenerationPanel({ projectId, onLibraryChanged }: GenerationPanelProps) {
  const client = useMemo(() => createGenerationsClient(), [])
  const [kind, setKind] = useState("plant")
  const [prompt, setPrompt] = useState("")
  const [count, setCount] = useState(1)
  const [tasks, setTasks] = useState<GenerationTask[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [retryingId, setRetryingId] = useState<string | null>(null)
  const notifiedRef = useRef<Set<string>>(new Set())
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const refresh = useCallback(async () => {
    try {
      const next = await client.listGenerations(projectId)
      setTasks(next)
      setListError(null)
      // 新完成的任务 → 产物已入库，通知外层刷新草稿库（每个任务只通知一次）。
      for (const task of next) {
        if (task.status === "completed" && !notifiedRef.current.has(task.id)) {
          notifiedRef.current.add(task.id)
          onLibraryChanged()
        }
      }
    } catch (error) {
      setListError(error instanceof AssetApiError ? error.message : String(error))
    }
  }, [client, projectId, onLibraryChanged])

  // 存在排队/执行中的任务时轮询，全部终态即停（面板不空转）。
  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const active = (tasks ?? []).some((task) => !isTerminalStatus(task.status))
    if (!active) {
      if (pollRef.current) {
        clearInterval(pollRef.current)
        pollRef.current = null
      }
      return
    }
    if (pollRef.current) return
    pollRef.current = setInterval(() => {
      void refresh()
    }, POLL_INTERVAL_MS)
    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current)
        pollRef.current = null
      }
    }
  }, [tasks, refresh])

  useEffect(
    () => () => {
      if (pollRef.current) clearInterval(pollRef.current)
    },
    [],
  )

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setSubmitError(null)
    try {
      await client.submitGeneration(projectId, { kind, prompt, count })
      setPrompt("")
      await refresh()
    } catch (error) {
      setSubmitError(error instanceof AssetApiError ? error.message : String(error))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleRetry(taskId: string) {
    if (retryingId) return
    setRetryingId(taskId)
    try {
      await client.retryGeneration(projectId, taskId)
      await refresh()
    } catch (error) {
      setListError(error instanceof AssetApiError ? error.message : String(error))
    } finally {
      setRetryingId(null)
    }
  }

  return (
    <section className="mt-3 border-t pt-3">
      <p className="px-2 text-sm font-semibold">生成素材</p>
      <p className="px-2 pt-1 text-xs text-muted-foreground">
        用本地确定性适配器合成草稿（不调用外部服务）；产物以新 ID 入库，不会替换既有素材。
      </p>
      <form className="space-y-2 px-2 pt-2" onSubmit={handleSubmit}>
        <div className="flex gap-2">
          <label className="min-w-0 flex-1">
            <span className="text-xs text-muted-foreground">类型</span>
            <select
              className="mt-1 w-full rounded-md border bg-background px-2 py-1.5 text-sm"
              value={kind}
              onChange={(event) => setKind(event.target.value)}
            >
              {GENERATION_KINDS.map((item) => (
                <option key={item} value={item}>
                  {KIND_LABELS[item] ?? item}
                </option>
              ))}
            </select>
          </label>
          <label className="w-20">
            <span className="text-xs text-muted-foreground">数量</span>
            <Input
              className="mt-1 h-8 text-sm"
              type="number"
              min={1}
              max={8}
              value={count}
              onChange={(event) => setCount(Math.max(1, Math.min(8, Number(event.target.value) || 1)))}
            />
          </label>
        </div>
        <label className="block">
          <span className="text-xs text-muted-foreground">描述（1–500 字）</span>
          <Input
            className="mt-1 text-sm"
            value={prompt}
            maxLength={500}
            placeholder="例如：深绿阔叶草丛"
            onChange={(event) => setPrompt(event.target.value)}
          />
        </label>
        <Button type="submit" size="sm" className="h-7 w-full text-xs" disabled={submitting || prompt.trim() === ""}>
          {submitting ? "提交中…" : "提交生成任务"}
        </Button>
        {submitError && <p className="text-xs text-destructive">{submitError}</p>}
      </form>

      <div className="px-2 pt-3">
        {tasks === null && listError === null && <p className="text-xs text-muted-foreground">正在加载任务…</p>}
        {listError && (
          <div className="space-y-1">
            <p className="text-xs text-destructive">{listError}</p>
            <Button variant="outline" size="sm" className="h-6 text-xs" onClick={() => void refresh()}>
              重试加载
            </Button>
          </div>
        )}
        {tasks !== null && tasks.length === 0 && (
          <p className="text-xs text-muted-foreground">暂无生成任务。提交后可在此查看进度与产物。</p>
        )}
        <ul className="max-h-48 space-y-2 overflow-y-auto">
          {(tasks ?? []).map((task) => (
            <li key={task.id} className="rounded-md border p-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-medium">{task.prompt}</span>
                <span
                  className={
                    task.status === "completed"
                      ? "shrink-0 text-emerald-600 dark:text-emerald-400"
                      : task.status === "failed"
                        ? "shrink-0 text-destructive"
                        : "shrink-0 text-muted-foreground"
                  }
                >
                  {describeGenerationStatus(task.status)}
                </span>
              </div>
              <p className="pt-0.5 text-muted-foreground">
                {KIND_LABELS[task.kind] ?? task.kind} × {task.count} · 第 {task.attempts} 次尝试 ·{" "}
                {task.generator?.id ?? "unknown"}
              </p>
              {task.error && <p className="pt-1 text-destructive">{task.error}</p>}
              {task.status === "completed" && Array.isArray(task.assets) && task.assets.length > 0 && (
                <p className="pt-1 text-muted-foreground">
                  已入库：{task.assets.map((asset) => asset.id).join("、")}（关闭后在素材列表选择编辑；替换图像请到编辑器显式操作）
                </p>
              )}
              {task.status === "failed" && (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-1.5 h-6 text-xs"
                  disabled={retryingId !== null}
                  onClick={() => void handleRetry(task.id)}
                >
                  {retryingId === task.id ? "重试中…" : "重试任务"}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
