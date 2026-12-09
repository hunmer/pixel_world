// feedback.tsx — 素材工作区内部反馈条（样式对齐 features/maps/feedback.tsx，
// 保持 assets 模块自包含、不跨 feature 依赖，便于 Lead 独立挂载）。
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"

export type FeedbackKind = "success" | "error" | "info"

interface FeedbackItem {
  id: number
  kind: FeedbackKind
  message: string
  detail?: string
}

interface FeedbackApi {
  notify: (kind: FeedbackKind, message: string, detail?: string) => void
}

const FeedbackContext = createContext<FeedbackApi | null>(null)

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<FeedbackItem[]>([])
  const nextId = useRef(1)

  const notify = useCallback((kind: FeedbackKind, message: string, detail?: string) => {
    const id = nextId.current++
    setItems((current) => {
      const otherItems = current.filter((item) => item.kind !== kind || item.message !== message || item.detail !== detail)
      return [...otherItems.slice(-4), { id, kind, message, detail }]
    })
    window.setTimeout(() => {
      setItems((current) => current.filter((item) => item.id !== id))
    }, kind === "error" ? 8000 : 4000)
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
              item.kind === "success" && "border-ring/50",
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <p className={cn("text-sm font-medium", item.kind === "error" && "text-destructive")}>
                {item.kind === "success" ? "✓ " : item.kind === "error" ? "✕ " : ""}
                {item.message}
              </p>
              <button
                type="button"
                onClick={() => dismiss(item.id)}
                className="rounded px-1 text-xs text-muted-foreground hover:text-foreground"
                aria-label="关闭提示"
              >
                ✕
              </button>
            </div>
            {item.detail && <p className="mt-1 break-all text-xs text-muted-foreground">{item.detail}</p>}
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
