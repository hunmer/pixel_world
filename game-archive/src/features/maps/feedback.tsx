import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"

export type FeedbackKind = "success" | "error" | "info" | "warning"

export type FeedbackAction = { label: string; onClick: () => void }

interface FeedbackItem {
  id: number
  kind: FeedbackKind
  message: string
  detail?: string
  action?: FeedbackAction
}

interface FeedbackApi {
  notify: NotifyFn
}

/** 通知回调的最小类型（供拆分出的各功能 hook 声明依赖）。 */
export type NotifyFn = (kind: FeedbackKind, message: string, detail?: string, action?: FeedbackAction) => void

const FeedbackContext = createContext<FeedbackApi | null>(null)

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<FeedbackItem[]>([])
  const nextId = useRef(1)

  const notify = useCallback((kind: FeedbackKind, message: string, detail?: string, action?: FeedbackAction) => {
    const id = nextId.current++
    setItems((current) => {
      const otherItems = current.filter((item) => item.kind !== kind || item.message !== message || item.detail !== detail)
      return [...otherItems.slice(-4), { id, kind, message, detail, action }]
    })
    window.setTimeout(() => {
      setItems((current) => current.filter((item) => item.id !== id))
    }, kind === "error" ? 8000 : kind === "warning" ? 6000 : 4000)
  }, [])

  const dismiss = useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id))
  }, [])

  const api = useMemo(() => ({ notify }), [notify])

  return (
    <FeedbackContext value={api}>
      {children}
      <div
        aria-live="polite"
        role="status"
        className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col items-end gap-2 sm:inset-x-auto sm:right-6 sm:bottom-6"
      >
        {items.map((item) => (
          <div
            key={item.id}
            className={cn(
              "pointer-events-auto w-full max-w-sm rounded-lg border bg-card p-3 shadow-lg",
              item.kind === "error" && "border-destructive/60",
              item.kind === "warning" && "border-amber-500/60",
              item.kind === "success" && "border-ring/50",
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <p className={cn("text-sm font-medium", item.kind === "error" && "text-destructive", item.kind === "warning" && "text-amber-600")}>
                {item.kind === "success" ? "✓ " : item.kind === "error" ? "✕ " : item.kind === "warning" ? "△ " : ""}
                {item.message}
              </p>
              <button
                type="button"
                className="shrink-0 whitespace-nowrap rounded-sm p-0.5 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => dismiss(item.id)}
              >
                关闭
                <span className="sr-only">该提示</span>
              </button>
            </div>
            {item.detail && (
              <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{item.detail}</p>
            )}
            {item.action && (
              <button
                type="button"
                className="mt-2 rounded-md border px-3 py-1 text-sm font-medium hover:bg-accent"
                onClick={() => {
                  dismiss(item.id)
                  item.action?.onClick()
                }}
              >
                {item.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </FeedbackContext>
  )
}

export function useFeedback(): FeedbackApi {
  const context = useContext(FeedbackContext)
  if (!context) throw new Error("useFeedback 必须在 FeedbackProvider 内使用。")
  return context
}
