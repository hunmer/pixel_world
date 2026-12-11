import { useState } from "react"
import { Bookmark, Image as ImageIcon, RotateCcw, RotateCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { BLOCK_LAYOUT_MAX_Z, BLOCK_LAYOUT_MIN_Z } from "../../../shared/battlefield.mjs"
import type { Rect, RegionSnapshot } from "./regionOps.mjs"
import { rotatedRegionRect } from "./regionOps.mjs"
import type { RegionPreset } from "./presetStore.mjs"
import { REGION_CORNERS, resizeRegionFootprint, type RegionResize } from "./regionResize"

interface RegionPanelProps {
  rect: Rect | null
  resize: RegionResize
  rotationTurns: number
  rotationError: string | null
  onTurn: (direction: -1 | 1) => void
  onApplyRotation: () => void
  cols: number
  rows: number
  terrainLabel: string
  clipboard: RegionSnapshot | null
  pasteArmed: boolean
  presets: RegionPreset[]
  onFill: () => void
  onCopy: () => void
  onCut: () => void
  onClearRegion: () => void
  onVolumeFill: (zLow: number, zHigh: number) => void
  onTogglePaste: () => void
  onClear: () => void
  onSavePreset: (name: string) => void
  onApplyPreset: (preset: RegionPreset) => void
  onRenamePreset: (id: string, name: string) => void
  onRemovePreset: (id: string) => void
  onApplyOverride: (assetId: string) => void
  onClearOverride: () => void
}

interface RangeInputProps {
  label: string
  value: number
  min: number
  max: number
  onCommit: (value: number) => void
}

function RangeInput({ label, value, min, max, onCommit }: RangeInputProps) {
  const [draft, setDraft] = useState<{ text: string; initial: number } | null>(null)

  return (
    <Input
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      step={1}
      aria-label={label}
      value={draft?.text ?? value}
      onChange={(event) => {
        const { value: text, valueAsNumber: number } = event.currentTarget
        setDraft({ text, initial: draft?.initial ?? value })
        if (Number.isInteger(number) && number >= min && number <= max && number !== value) {
          onCommit(number)
        }
      }}
      onBlur={(event) => {
        const number = event.currentTarget.valueAsNumber
        setDraft(null)
        if (!Number.isInteger(number)) return
        const next = Math.max(min, Math.min(max, number))
        if (next !== value) onCommit(next)
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          event.currentTarget.blur()
        } else if (event.key === "Escape") {
          event.preventDefault()
          setDraft(null)
          if (draft && draft.initial !== value) onCommit(draft.initial)
        }
      }}
      className="h-7 px-2 text-xs tabular-nums md:text-xs"
    />
  )
}

function RegionBounds({ rect, resize, cols, rows }: { rect: Rect; resize: RegionResize; cols: number; rows: number }) {
  const left = rect.x + 1
  const right = rect.x + rect.width
  const top = rect.y + 1
  const bottom = rect.y + rect.height

  return (
    <fieldset className="space-y-2 rounded-md border px-2 pb-2">
      <legend className="px-1 text-xs font-medium">选区范围</legend>
      <table className="w-full table-fixed text-xs">
        <thead className="text-muted-foreground">
          <tr>
            <th scope="col" className="px-1 pb-1 text-left font-medium">角点</th>
            <th scope="col" className="px-1 pb-1 text-left font-medium">X（列）</th>
            <th scope="col" className="px-1 pb-1 text-left font-medium">Y（行）</th>
          </tr>
        </thead>
        <tbody>
          {REGION_CORNERS.map((corner) => {
            const x = corner.right ? right : left
            const y = corner.bottom ? bottom : top
            return (
              <tr key={corner.id}>
                <th scope="row" className="px-1 py-0.5 text-left font-normal">{corner.label}</th>
                <td className="px-1 py-0.5">
                  <RangeInput
                    label={`${corner.label} X（列）`}
                    value={x}
                    min={corner.right ? left : 1}
                    max={corner.right ? cols : right}
                    onCommit={(next) => resize.onResize(resizeRegionFootprint(rect, corner, next - x, 0, cols, rows))}
                  />
                </td>
                <td className="px-1 py-0.5">
                  <RangeInput
                    label={`${corner.label} Y（行）`}
                    value={y}
                    min={corner.bottom ? top : 1}
                    max={corner.bottom ? rows : bottom}
                    onCommit={(next) => resize.onResize(resizeRegionFootprint(rect, corner, 0, next - y, cols, rows))}
                  />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="grid grid-cols-3 items-center gap-2 px-1 text-xs">
        <span>高度（Z）</span>
        <label className="grid gap-1 text-muted-foreground">
          下限
          <RangeInput
            label="选区高度 Z 下限"
            value={resize.low}
            min={BLOCK_LAYOUT_MIN_Z}
            max={resize.high}
            onCommit={(low) => resize.onResize(rect, { low, high: resize.high })}
          />
        </label>
        <label className="grid gap-1 text-muted-foreground">
          上限
          <RangeInput
            label="选区高度 Z 上限"
            value={resize.high}
            min={resize.low}
            max={BLOCK_LAYOUT_MAX_Z}
            onCommit={(high) => resize.onResize(rect, { low: resize.low, high })}
          />
        </label>
      </div>
    </fieldset>
  )
}

// RegionPanel — 区域工具面板：框选区域后填充地形、复制/粘贴区域快照、
// 存取区域预设（localStorage，不进地图文档）与区域贴图覆盖（tile_overrides，
// 与地形类型/通行独立）。预设与贴图覆盖收纳为按钮行尾的图标按钮，点击弹
// Popover 操作。粘贴以点击格为快照左上角，越界或碰撞由共享命令整笔拒绝
// （applyEdit 捕获后提示）。
export function RegionPanel({
  rect,
  resize,
  rotationTurns,
  rotationError,
  onTurn,
  onApplyRotation,
  cols,
  rows,
  terrainLabel,
  clipboard,
  pasteArmed,
  presets,
  onFill,
  onCopy,
  onCut,
  onClearRegion,
  onVolumeFill,
  onTogglePaste,
  onClear,
  onSavePreset,
  onApplyPreset,
  onRenamePreset,
  onRemovePreset,
  onApplyOverride,
  onClearOverride,
}: RegionPanelProps) {
  const [presetName, setPresetName] = useState("")
  const [overrideAssetId, setOverrideAssetId] = useState("")
  const [renameId, setRenameId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState("")
  const rotationRect = rect && rotationTurns !== 0 ? rotatedRegionRect(rect, rotationTurns) : null
  const rotationLabel = rotationTurns === 3 ? "逆时针 90°" : rotationTurns === 1 ? "顺时针 90°" : "180°"

  if (!rect && !clipboard && !pasteArmed && presets.length === 0) return null
  return (
    <section aria-labelledby="region-heading" className="rounded-xl border bg-card">
      <h2 id="region-heading" className="border-b p-3 text-sm font-semibold">区域与预设</h2>
      <div className="grid gap-3 p-3">
        {rect ? (
          <p className="text-xs text-muted-foreground">
            已选 {rect.width}×{rect.height}（{rect.width * rect.height} 格），左上角第 {rect.y + 1} 行第 {rect.x + 1} 列
            {` · Z ${resize.low}–${resize.high}`}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">未选择区域：在「选择 / 移动」工具下按住拖动框选。</p>
        )}
        {rect && <RegionBounds key={resize.selectionId} rect={rect} resize={resize} cols={cols} rows={rows} />}
        {rect && (
          <fieldset className="space-y-2 rounded-md border px-2 pb-2">
            <legend className="px-1 text-xs font-medium">旋转选区</legend>
            <div className="flex flex-wrap gap-1.5">
              <Button type="button" size="sm" variant="outline" disabled={pasteArmed} onClick={() => onTurn(-1)}>
                <RotateCcw aria-hidden />逆时针
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={pasteArmed} onClick={() => onTurn(1)}>
                <RotateCw aria-hidden />顺时针
              </Button>
              <Button type="button" size="sm" disabled={pasteArmed || !rotationRect || !!rotationError} onClick={onApplyRotation}>
                应用旋转
              </Button>
            </div>
            {rotationRect && (
              <p className="text-xs text-muted-foreground" role="status">
                预览 {rotationLabel} · {rotationRect.width}×{rotationRect.height}
              </p>
            )}
            {rotationError && <p className="text-xs text-destructive" role="alert">{rotationError}</p>}
          </fieldset>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!rect}
            onClick={onFill}
          >
            填充（{terrainLabel}）
          </Button>
          <Button size="sm" variant="outline" disabled={!rect} onClick={onCopy}>
            复制区域
          </Button>
          <Button size="sm" variant="outline" disabled={!rect} onClick={onCut}>
            剪切区域
          </Button>
          <Button size="sm" variant="outline" disabled={!rect} onClick={onClearRegion}>
            清空区域
          </Button>
          <Button
            size="sm"
            variant={pasteArmed ? "secondary" : "default"}
            aria-pressed={pasteArmed}
            disabled={!clipboard}
            onClick={onTogglePaste}
          >
            {pasteArmed ? "取消粘贴" : "粘贴"}
          </Button>
          <Button size="sm" variant="ghost" disabled={!rect} onClick={onClear}>
            清除选择
          </Button>
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline" title="区域预设" aria-label="区域预设">
                <Bookmark className="size-4" aria-hidden />
                预设{presets.length > 0 ? `（${presets.length}）` : ""}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80">
              <p className="text-xs font-medium">区域预设</p>
              <p className="mt-1 text-xs text-muted-foreground">
                把当前选中区域（含高度层与单位）保存为预设，供本地图随时复用；预设保存在浏览器本地，不写入地图文档。
              </p>
              <div className="mt-2 flex gap-2">
                <Input
                  aria-label="预设名称"
                  placeholder="预设名称"
                  value={presetName}
                  onChange={(event) => setPresetName(event.target.value)}
                  className="h-8 text-xs"
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!rect || presetName.trim() === ""}
                  onClick={() => {
                    onSavePreset(presetName)
                    setPresetName("")
                  }}
                >
                  存为预设
                </Button>
              </div>
              {presets.length > 0 && (
                <ul className="mt-2 grid max-h-64 gap-1.5 overflow-y-auto">
                  {presets.map((preset) => (
                    <li key={preset.id} className="flex items-center justify-between gap-2 rounded-md border px-2 py-1.5">
                      <span className="min-w-0 truncate text-xs">
                        {preset.name}
                        <span className="ml-1 text-muted-foreground">
                          {preset.snapshot.width}×{preset.snapshot.height}·{preset.snapshot.units.length} 单位
                        </span>
                      </span>
                      <span className="flex shrink-0 gap-1">
                        {renameId === preset.id ? (
                          <>
                            <input
                              autoFocus
                              value={renameValue}
                              onChange={(event) => setRenameValue(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  const trimmed = renameValue.trim()
                                  if (trimmed !== "") onRenamePreset(preset.id, trimmed)
                                  setRenameId(null)
                                } else if (event.key === "Escape") {
                                  setRenameId(null)
                                }
                              }}
                              aria-label="预设新名称"
                              className="h-7 w-24 rounded-md border border-input bg-background px-2 text-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                            />
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={renameValue.trim() === ""}
                              onClick={() => {
                                const trimmed = renameValue.trim()
                                if (trimmed !== "") onRenamePreset(preset.id, trimmed)
                                setRenameId(null)
                              }}
                            >
                              确认
                            </Button>
                          </>
                        ) : (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            setRenameId(preset.id)
                            setRenameValue(preset.name)
                          }}
                        >
                          改名
                        </Button>
                        )}
                        <Button size="xs" variant="outline" onClick={() => onApplyPreset(preset)}>
                          应用
                        </Button>
                        <Button size="xs" variant="ghost" onClick={() => onRemovePreset(preset.id)}>
                          删除
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </PopoverContent>
          </Popover>
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline" title="区域贴图覆盖" aria-label="区域贴图覆盖">
                <ImageIcon className="size-4" aria-hidden />
                贴图覆盖
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80">
              <p className="text-xs font-medium">区域贴图覆盖</p>
              <p className="mt-1 text-xs text-muted-foreground">
                给选中区域的每格写入 tile_overrides
                贴图素材 id（如 terra_a）：只改外观，不改地形类型与通行规则；清除会移除这些格的覆盖。
              </p>
              <div className="mt-2 flex gap-2">
                <Input
                  aria-label="素材 id"
                  placeholder="asset_id，如 terra_a"
                  value={overrideAssetId}
                  onChange={(event) => setOverrideAssetId(event.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="mt-2 flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="flex-1"
                  disabled={!rect || overrideAssetId.trim() === ""}
                  onClick={() => onApplyOverride(overrideAssetId)}
                >
                  应用贴图
                </Button>
                <Button size="sm" variant="ghost" className="flex-1" disabled={!rect} onClick={onClearOverride}>
                  清除
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        </div>
        {rect && (
          <Button
            size="sm"
            variant="outline"
            className="justify-self-start"
            onClick={() => onVolumeFill(resize.low, resize.high)}
          >
            体积填充（{terrainLabel}）
          </Button>
        )}
        {clipboard && (
          <p className="text-xs text-muted-foreground">
            已复制 {clipboard.width}×{clipboard.height}（含 {clipboard.units.length} 个单位
            {clipboard.props && clipboard.props.length > 0 ? `、${clipboard.props.length} 棵植物` : ""}
            {clipboard.tileOverrides && Object.keys(clipboard.tileOverrides).length > 0
              ? `、${Object.keys(clipboard.tileOverrides).length} 格贴图覆盖`
              : ""}
            ）。
            {pasteArmed
              ? "点击网格以快照左上角对齐粘贴（Esc 取消）；越界或碰撞会被整笔拒绝。"
              : "点击「粘贴」后选择落点。"}
          </p>
        )}

      </div>
    </section>
  )
}
