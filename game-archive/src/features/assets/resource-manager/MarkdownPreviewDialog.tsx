// MarkdownPreviewDialog.tsx — 文本文件只读预览对话框（双击文本文件弹出）：
// markdown（text/markdown）用 react-markdown + remark-gfm 渲染成排版正文
// （默认不解析内嵌 HTML，安全）；其余文本（json/txt 等）按原文 <pre> 展示，
// 避免空白折叠破坏格式。「编辑」转入内容区底部的 TextEditorPanel。
import { useEffect, useState } from "react"
import ReactMarkdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Pencil } from "lucide-react"
import { resourceFileUrl, type ResourceFileNode } from "../resourceApi.mjs"

/** react-markdown → Tailwind 排版映射（无 typography 插件，手写等价样式）。
 * 每项都解构丢弃 hast `node`（react-markdown passNode 注入），避免泄漏到 DOM 属性。 */
const markdownComponents: Components = {
  h1: ({ node, ...props }) => <h1 className="mb-3 mt-6 text-xl font-semibold tracking-tight first:mt-0" {...props} />,
  h2: ({ node, ...props }) => <h2 className="mb-2 mt-6 text-lg font-semibold tracking-tight first:mt-0" {...props} />,
  h3: ({ node, ...props }) => <h3 className="mb-2 mt-5 text-base font-semibold first:mt-0" {...props} />,
  h4: ({ node, ...props }) => <h4 className="mb-2 mt-4 text-sm font-semibold first:mt-0" {...props} />,
  h5: ({ node, ...props }) => <h5 className="mb-2 mt-4 text-sm font-semibold first:mt-0" {...props} />,
  h6: ({ node, ...props }) => <h6 className="mb-2 mt-4 text-sm font-semibold first:mt-0" {...props} />,
  p: ({ node, ...props }) => <p className="my-3 text-sm leading-relaxed first:mt-0 last:mb-0" {...props} />,
  ul: ({ node, ...props }) => <ul className="my-3 list-disc space-y-1 pl-6 first:mt-0 last:mb-0" {...props} />,
  ol: ({ node, ...props }) => <ol className="my-3 list-decimal space-y-1 pl-6 first:mt-0 last:mb-0" {...props} />,
  li: ({ node, ...props }) => <li className="text-sm leading-relaxed" {...props} />,
  a: ({ node, children, ...props }) => (
    <a className="text-primary underline underline-offset-2 hover:opacity-80" target="_blank" rel="noreferrer" {...props}>
      {children}
    </a>
  ),
  blockquote: ({ node, ...props }) => (
    <blockquote className="my-4 border-l-2 border-border pl-4 text-sm italic text-muted-foreground first:mt-0 last:mb-0" {...props} />
  ),
  hr: ({ node, ...props }) => <hr className="my-6 border-border" {...props} />,
  strong: ({ node, ...props }) => <strong className="font-semibold" {...props} />,
  code: ({ node, ...props }) => <code className="rounded-xs bg-muted px-1 py-0.5 font-mono text-xs" {...props} />,
  pre: ({ node, ...props }) => (
    <pre className="scroll-area my-4 overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed first:mt-0 last:mb-0" {...props} />
  ),
  table: ({ node, ...props }) => (
    <div className="scroll-area my-4 overflow-x-auto first:mt-0 last:mb-0">
      <table className="w-full border-collapse text-sm" {...props} />
    </div>
  ),
  thead: ({ node, ...props }) => <thead className="bg-muted/50" {...props} />,
  th: ({ node, ...props }) => <th className="border px-3 py-1.5 text-left font-medium" {...props} />,
  td: ({ node, ...props }) => <td className="border px-3 py-1.5 align-top" {...props} />,
  img: ({ node, ...props }) => <img className="my-3 max-w-full rounded-lg" {...props} />,
}

export function MarkdownPreviewDialog({
  projectId,
  file,
  onClose,
  onEdit,
}: {
  projectId: string
  /** 预览的文本文件（对话框存续期间只读同一文件）。 */
  file: ResourceFileNode
  onClose: () => void
  /** 转入文本编辑器（关闭预览，占内容区底部）。 */
  onEdit: (file: ResourceFileNode) => void
}) {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState("")
  const isMarkdown = file.mime === "text/markdown"

  // 拉取文件内容（与 openEditor 同款取数；sha256 变化时 URL 缓存自动失效）。
  useEffect(() => {
    let cancelled = false
    setText(null)
    setError("")
    fetch(resourceFileUrl(projectId, file.path, file.sha256))
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.text()
      })
      .then((content) => {
        if (!cancelled) setText(content)
      })
      .catch(() => {
        if (!cancelled) setError("文本加载失败，请重试。")
      })
    return () => {
      cancelled = true
    }
  }, [projectId, file.path, file.sha256])

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="truncate">{file.name || file.label}</DialogTitle>
          <DialogDescription className="break-all font-mono text-[11px]">{file.path}</DialogDescription>
        </DialogHeader>
        <div className="scroll-area min-h-0 max-h-[70dvh] overflow-y-auto rounded-lg border bg-muted/20 p-4" aria-label="文本预览">
          {error ? (
            <p className="text-sm text-destructive" role="alert">{error}</p>
          ) : text === null ? (
            <p className="py-4 text-sm text-muted-foreground" role="status">正在加载文本…</p>
          ) : isMarkdown ? (
            <article>
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                {text}
              </ReactMarkdown>
            </article>
          ) : (
            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">{text}</pre>
          )}
        </div>
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" onClick={() => onEdit(file)}>
            <Pencil aria-hidden />
            编辑
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
