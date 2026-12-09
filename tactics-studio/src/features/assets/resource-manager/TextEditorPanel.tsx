// TextEditorPanel.tsx — 文本编辑器面板（编辑时占据内容区底部）：路径标题 + 保存/
// 取消 + Textarea 草稿。保存条件 = 非 loading/saving 且草稿 ≠ 原文。
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import type { EditorState } from "./types"

export function TextEditorPanel({
  editor,
  onSave,
  onClose,
  onDraftChange,
}: {
  editor: EditorState
  onSave: () => void
  onClose: () => void
  onDraftChange: (draft: string) => void
}) {
  return (
    <section className="shrink-0 rounded-xl border bg-card p-4" aria-label="文本编辑器">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{editor.path.split("/").pop() ?? editor.path}</p>
          <p className="break-all font-mono text-[11px] text-muted-foreground">{editor.path}</p>
        </div>
        <div className="flex gap-1.5">
          <Button
            type="button"
            size="sm"
            disabled={editor.loading || editor.saving || editor.draft === editor.original}
            onClick={onSave}
          >
            {editor.saving ? "保存中…" : "保存"}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={editor.saving} onClick={onClose}>
            取消
          </Button>
        </div>
      </div>
      {editor.loading ? (
        <p className="py-4 text-sm text-muted-foreground" role="status">
          正在加载文本…
        </p>
      ) : (
        <>
          <Textarea
            className="min-h-48 font-mono text-xs"
            value={editor.draft}
            spellCheck={false}
            aria-label="文本内容"
            onChange={(event) => onDraftChange(event.target.value)}
          />
          {editor.error && (
            <p className="pt-2 text-sm text-destructive" role="alert">
              {editor.error}
            </p>
          )}
        </>
      )}
    </section>
  )
}
