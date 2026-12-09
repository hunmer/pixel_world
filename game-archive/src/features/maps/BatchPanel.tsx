import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { terrainIds, validateAiBatch, describeDocumentChanges, createLocalTemplateSource } from "./shared"
import type { Rect } from "./regionOps.mjs"
import type { AiBatchSource, BatchCommand } from "./shared"
import { TERRAIN_META } from "./terrain"

interface BatchPanelProps {
  document: unknown
  revision: number
  selection: Rect | null
  assetIds: string[]
  onApply: (commands: BatchCommand[], label: string) => void
}

interface BatchPreviewState {
  commands: BatchCommand[]
  lines: string[]
  warnings: string[]
}

function describeKindLabel(kind: string): string {
  if (kind === "added") return "新增"
  if (kind === "removed") return "移除"
  return "变更"
}

// BatchPanel — P5 结构化批次面板：模板/适配器产出命令序列，本地先「试算」
// （buildBatch → validateAiBatch：命令错误、选区/素材约束、深校验与过期修订
// 全部前置暴露 + 差异摘要），确认后一次性 applyEdit 提交 —— 共享命令的原子
// 归约保证整批成功或整批不变，撤销栈里是单步「AI 批次」。
export function BatchPanel({ document, revision, selection, assetIds, onApply }: BatchPanelProps) {
  const source = useMemo<AiBatchSource>(() => createLocalTemplateSourceMemo(), [])
  const templates = useMemo(() => source.listTemplates?.() ?? [], [source])
  const [templateId, setTemplateId] = useState("terrain-fill")
  const [terrainId, setTerrainId] = useState("forest")
  const [assetId, setAssetId] = useState("")
  const [baseHeight, setBaseHeight] = useState(2)
  const [stepHeight, setStepHeight] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const [errorPath, setErrorPath] = useState<string | null>(null)
  const [preview, setPreview] = useState<BatchPreviewState | null>(null)

  const template = templates.find((item) => item.id === templateId) ?? null

  function resetFeedback() {
    setError(null)
    setErrorPath(null)
    setPreview(null)
  }

  function handlePreview() {
    resetFeedback()
    const params: Record<string, unknown> =
      templateId === "terrain-fill"
        ? { terrainId }
        : templateId === "scatter-props"
          ? { assetId }
          : { base: baseHeight, step: stepHeight }
    const built = source.buildBatch({
      document: document as never,
      revision,
      selection: selection ?? undefined,
      assetIds,
      template: templateId,
      params,
    })
    if (!built.ok) {
      setError(built.error)
      return
    }
    const checked = validateAiBatch(document as never, built.commands, {
      selection: selection ?? undefined,
      assetIds,
      baseRevision: built.baseRevision,
      revision,
    })
    if (!checked.ok) {
      if ("validation" in checked) {
        setError(checked.validation.message)
        setErrorPath(checked.validation.path)
      } else if ("stale" in checked) {
        setError(checked.message)
        setErrorPath("baseRevision")
      } else {
        setError(checked.message)
        setErrorPath(checked.path ?? `commands[${checked.index}]`)
      }
      return
    }
    const diff = describeDocumentChanges(document as never, checked.document)
    const lines: string[] = []
    for (const item of diff.terrain.slice(0, 6)) {
      lines.push(`地形 (${item.x},${item.y})：${terrainLabelOf(item.from)} → ${terrainLabelOf(item.to)}`)
    }
    if (diff.terrain.length > 6) lines.push(`…另 ${diff.terrain.length - 6} 处地形`)
    for (const item of diff.units.slice(0, 4)) {
      lines.push(`单位 ${item.side}[${item.index}]：${describeKindLabel(item.kind)} ${item.unit ?? `${item.from} → ${item.to}`}`)
    }
    for (const item of diff.buildings.slice(0, 3)) {
      lines.push(`建筑 ${item.key ?? item.index ?? ""}：${describeKindLabel(item.kind)}${item.detail ? ` ${item.detail}` : ""}`)
    }
    for (const item of diff.props.slice(0, 3)) {
      lines.push(`植物 [${item.index ?? ""}]：${describeKindLabel(item.kind)}${item.detail ? ` ${item.detail}` : ""}`)
    }
    for (const item of diff.tileOverrides.slice(0, 3)) {
      lines.push(`地皮 ${item.cell}：${item.from ?? "无"} → ${item.to ?? "无"}`)
    }
    for (const item of diff.heights.slice(0, 4)) {
      lines.push(`高度 ${item.cell ?? item.kind ?? ""}：${item.from ?? "?"} → ${item.to ?? "?"}`)
    }
    if (diff.truncated) lines.push("…差异条目过多，仅显示前面部分")
    if (lines.length === 0) lines.push("命令未产生文档变化。")
    setPreview({ commands: built.commands, lines, warnings: checked.warnings ?? [] })
  }

  function handleApply() {
    if (!preview) return
    // 应用时在 applyEdit 里基于当前草稿重算批次（原子归约）：预览之后若又有
    // 人工编辑，命令会按当前文档重新执行；单条失败整批保持不变。
    onApply(preview.commands, `AI 批次：${template?.label ?? templateId}`)
    setPreview(null)
  }

  if (!selection) {
    return (
      <section className="border-t p-3 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">结构化批次</p>
        <p className="mt-1">先用选择工具在画布上框选一个区域，再从这里生成模板批次。</p>
      </section>
    )
  }

  return (
    <section className="border-t p-3 text-xs">
      <p className="font-medium text-foreground">结构化批次</p>
      <p className="mt-1 text-muted-foreground">
        选区 ({selection.x},{selection.y}) {selection.width}×{selection.height} · 修订 {revision} · 可用素材 {assetIds.length}
      </p>
      <div className="mt-2 space-y-2">
        <label className="block">
          <span className="text-muted-foreground">模板</span>
          <select
            className="mt-1 w-full rounded border bg-background px-2 py-1"
            value={templateId}
            onChange={(event) => {
              setTemplateId(event.target.value)
              resetFeedback()
            }}
          >
            {templates.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        {templateId === "terrain-fill" && (
          <label className="block">
            <span className="text-muted-foreground">目标地形</span>
            <select
              className="mt-1 w-full rounded border bg-background px-2 py-1"
              value={terrainId}
              onChange={(event) => {
                setTerrainId(event.target.value)
                resetFeedback()
              }}
            >
              {terrainIds.map((id) => (
                <option key={id} value={id}>
                  {TERRAIN_META[id]?.label ?? id}
                </option>
              ))}
            </select>
          </label>
        )}
        {templateId === "scatter-props" && (
          <label className="block">
            <span className="text-muted-foreground">植物素材 id</span>
            <Input
              className="mt-1 h-8 text-xs"
              list="batch-asset-ids"
              value={assetId}
              onChange={(event) => {
                setAssetId(event.target.value)
                resetFeedback()
              }}
            />
            <datalist id="batch-asset-ids">
              {assetIds.map((id) => (
                <option key={id} value={id} />
              ))}
            </datalist>
            {assetId && !assetIds.includes(assetId) && (
              <span className="mt-1 block text-destructive">该素材不在项目可用集合内，批次会被拒绝。</span>
            )}
          </label>
        )}
        {templateId === "step-heights" && (
          <div className="flex gap-2">
            <label className="flex-1">
              <span className="text-muted-foreground">基础高度</span>
              <Input
                className="mt-1 h-8 text-xs"
                type="number"
                min={0}
                max={16}
                value={baseHeight}
                onChange={(event) => {
                  setBaseHeight(Number(event.target.value) || 0)
                  resetFeedback()
                }}
              />
            </label>
            <label className="flex-1">
              <span className="text-muted-foreground">每列增量</span>
              <Input
                className="mt-1 h-8 text-xs"
                type="number"
                min={-4}
                max={4}
                value={stepHeight}
                onChange={(event) => {
                  setStepHeight(Number(event.target.value) || 0)
                  resetFeedback()
                }}
              />
            </label>
          </div>
        )}
        <div className="flex gap-2">
          <Button variant="outline" size="sm" className="h-7 flex-1 text-xs" onClick={handlePreview}>
            试算批次
          </Button>
          <Button size="sm" className="h-7 flex-1 text-xs" disabled={!preview} onClick={handleApply}>
            应用批次
          </Button>
        </div>
        {error && (
          <p className="rounded border border-destructive/40 bg-destructive/10 p-2 text-destructive">
            {errorPath ? <span className="font-mono">[{errorPath}] </span> : null}
            {error}
          </p>
        )}
        {preview && (
          <div className="space-y-1 rounded border bg-muted/30 p-2">
            <p className="font-medium text-foreground">试算结果（{preview.commands.length} 条命令）</p>
            <ul className="space-y-0.5">
              {preview.lines.map((line, index) => (
                <li key={index}>· {line}</li>
              ))}
            </ul>
            {preview.warnings.length > 0 && (
              <ul className="space-y-0.5 text-amber-600 dark:text-amber-400">
                {preview.warnings.map((warning, index) => (
                  <li key={index}>⚠ {warning}</li>
                ))}
              </ul>
            )}
            <p className="text-muted-foreground">应用后可在顶部撤销一次整批回退。</p>
          </div>
        )}
      </div>
    </section>
  )
}

function terrainLabelOf(id: string | null): string {
  if (!id) return "越界/无"
  return TERRAIN_META[id]?.label ?? id
}

// 面板内惰性创建本地确定性模板源；真正的模型适配器走同一 AiBatchSource
// 接口注入（见 shared/aiBatch.mjs 的 createLocalTemplateSource）。
function createLocalTemplateSourceMemo(): AiBatchSource {
  return createLocalTemplateSource()
}
