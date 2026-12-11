// MapEditorHeader.tsx — 编辑态页头：地图名（documentName）+ 未保存标记 +
// 修订号，右侧动作区（群系生成 / 快捷键帮助 / 保存 / 导出文件）。
import { Button } from "@/components/ui/button"

export interface MapEditorHeaderProps {
  title: string
  dirty: boolean
  revision: number
  saving: boolean
  helpOpen: boolean
  onToggleHelp: () => void
  onOpenGenerate: () => void
  onSave: () => void
  onExport: () => void
}

export function MapEditorHeader({ title, dirty, revision, saving, helpOpen, onToggleHelp, onOpenGenerate, onSave, onExport }: MapEditorHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 lg:shrink-0">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{title}</h1>
          {dirty && (
            <span className="rounded-full border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-600">
              未保存
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">修订 {revision}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onOpenGenerate}>
          按群系生成…
        </Button>
        <Button variant="outline" onClick={onToggleHelp} aria-pressed={helpOpen}>
          快捷键 ?
        </Button>
        <Button disabled={saving || !dirty} onClick={onSave}>
          {saving ? "保存中…" : "保存"}
        </Button>
        <Button variant="outline" disabled={saving} onClick={onExport}>
          导出文件
        </Button>
      </div>
    </div>
  )
}
