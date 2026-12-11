import { useState } from "react"
import { ArrowDown, Layers3, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"

export interface SceneLayer {
  id: string
  name: string
  opacity: number
  tileCount: number
  plantCount: number
  buildingCount: number
}

export interface SceneLayerPanelProps {
  layers: readonly SceneLayer[]
  onAdd: (name: string) => boolean
  onDelete: (id: string) => boolean
  onMergeDown: (id: string) => boolean
  onOpacityChange: (id: string, opacity: number) => boolean
}

function clampOpacity(value: number) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 1))
}

function contentSummary(layer: SceneLayer) {
  return `${layer.tileCount} 方块 · ${layer.plantCount} 植物 · ${layer.buildingCount} 建筑`
}

function LayerOpacity({ layer, onOpacityChange }: { layer: SceneLayer; onOpacityChange: SceneLayerPanelProps["onOpacityChange"] }) {
  const [draft, setDraft] = useState<string | null>(null)
  const percent = Math.round(layer.opacity * 100)
  function commit(value: string) {
    setDraft(null)
    if (value.trim() === "") return
    onOpacityChange(layer.id, clampOpacity(Number(value) / 100))
  }
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`scene-layer-opacity-${layer.id}`} className="text-muted-foreground">不透明度</label>
        <div className="flex items-center gap-1">
          <Input
            id={`scene-layer-opacity-${layer.id}`}
            className="h-7 w-16 px-1.5 text-right text-xs"
            type="number" min={0} max={100} step={1} inputMode="numeric"
            value={draft ?? percent}
            aria-label={`${layer.name}不透明度百分比`}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => { if (draft !== null) commit(draft) }}
            onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur() }}
          />
          <span className="text-muted-foreground">%</span>
        </div>
      </div>
      <Slider
        aria-label={`${layer.name}不透明度`} min={0} max={100} step={1}
        value={[draft === null || draft === "" ? percent : Math.round(clampOpacity(Number(draft) / 100) * 100)]}
        onValueChange={([value]) => setDraft(String(value))}
        onValueCommit={([value]) => commit(String(value))}
      />
    </div>
  )
}

export function SceneLayerPanel({ layers, onAdd, onDelete, onMergeDown, onOpacityChange }: SceneLayerPanelProps) {
  const [newName, setNewName] = useState("")

  function addLayer() {
    const name = newName.trim() || `场景图层 ${layers.length + 1}`
    if (onAdd(name)) setNewName("")
  }

  function confirmDelete(layer: SceneLayer) {
    if (window.confirm(`删除“${layer.name}”？\n\n该图层中的内容将被移除：${contentSummary(layer)}。此操作可通过撤销恢复。`)) onDelete(layer.id)
  }

  return (
    <section className="grid content-start gap-3 rounded-lg border bg-card/60 p-3 text-xs" aria-labelledby="scene-layers-heading">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 id="scene-layers-heading" className="flex items-center gap-1.5 text-sm font-medium"><Layers3 className="size-4" aria-hidden />场景图层</h3>
          <p className="mt-1 text-muted-foreground">图层从下到上叠放，无须切换。透明度仅影响编辑器预览。</p>
        </div>
        <span className="rounded border bg-muted/40 px-1.5 py-0.5 text-[11px] text-muted-foreground">{layers.length} 层</span>
      </div>
      <div className="rounded-md border border-dashed bg-muted/20 p-2 text-muted-foreground"><span className="font-medium text-foreground">基础地形</span> · 固定 · 不计入场景图层</div>
      <div className="grid gap-2" role="list" aria-label="场景图层列表">
        {layers.length === 0 ? <p className="rounded-md border p-2 text-muted-foreground">暂无场景图层。请添加一层以放置新内容。</p> : layers.map((layer, index) => {
          const isBottom = index === 0
          return (
            <article key={layer.id} role="listitem" className="grid gap-2 rounded-md border bg-background/70 p-2">
              <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="truncate font-medium text-foreground">{layer.name}</p><p className="mt-0.5 text-muted-foreground">{contentSummary(layer)}</p></div><div className="flex shrink-0 gap-1">
                <Button type="button" variant="ghost" size="icon-xs" title={isBottom ? "底层没有可合并的邻居" : "向下合并"} aria-label={`${layer.name}向下合并`} disabled={isBottom} onClick={() => onMergeDown(layer.id)}><ArrowDown aria-hidden /></Button>
                <Button type="button" variant="ghost" size="icon-xs" title={layers.length <= 1 ? "至少保留一个场景图层" : "删除图层"} aria-label={`删除${layer.name}`} disabled={layers.length <= 1} onClick={() => confirmDelete(layer)}><Trash2 aria-hidden /></Button>
              </div></div>
              <LayerOpacity layer={layer} onOpacityChange={onOpacityChange} />
              {!isBottom && <p className="text-[11px] text-muted-foreground">合并向下：冲突方块以上层为准，合并后使用目标层不透明度。</p>}
            </article>
          )
        })}
      </div>
      <div className="grid gap-2 border-t pt-2"><label htmlFor="new-scene-layer-name" className="font-medium text-foreground">添加场景图层</label><div className="flex gap-2"><Input id="new-scene-layer-name" className="h-8 text-xs" value={newName} placeholder={`场景图层 ${layers.length + 1}`} onChange={(event) => setNewName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") addLayer() }} /><Button type="button" size="sm" className="h-8 shrink-0" onClick={addLayer}><Plus aria-hidden />添加</Button></div><p className="text-[11px] text-muted-foreground">新放置的方块覆盖、植物和建筑会自动进入最上层。</p></div>
    </section>
  )
}
