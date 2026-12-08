import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { Rect, RegionSnapshot } from "./regionOps.mjs"
import type { RegionPreset } from "./presetStore.mjs"

interface RegionPanelProps {
  rect: Rect | null
  terrainDisabled: boolean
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

// RegionPanel — 区域工具面板：框选区域后填充地形、复制/粘贴区域快照、
// 存取区域预设（localStorage，不进地图文档）与区域贴图覆盖（tile_overrides，
// 与地形类型/通行独立）。block_layout 只读地图上地形填充禁用，但高度快照、
// 单位与预设链路仍可用；粘贴以点击格为快照左上角，越界或碰撞由共享命令
// 整笔拒绝（applyEdit 捕获后提示）。
export function RegionPanel({
  rect,
  terrainDisabled,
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
  const [zLowText, setZLowText] = useState("0")
  const [zHighText, setZHighText] = useState("0")
  const [renameId, setRenameId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState("")
  const zLow = Number.parseInt(zLowText, 10)
  const zHigh = Number.parseInt(zHighText, 10)
  const zValid = Number.isInteger(zLow) && Number.isInteger(zHigh) && zLow >= 0 && zHigh >= 0

  if (!rect && !clipboard && !pasteArmed && presets.length === 0) return null
  return (
    <section aria-labelledby="region-heading" className="rounded-xl border bg-card">
      <h2 id="region-heading" className="border-b p-3 text-sm font-semibold">区域与预设</h2>
      <div className="grid gap-3 p-3">
        {rect ? (
          <p className="text-xs text-muted-foreground">
            已选 {rect.width}×{rect.height}（{rect.width * rect.height} 格），左上角第 {rect.y + 1} 行第 {rect.x + 1} 列
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">未选择区域：在「选择 / 移动」工具下按住拖动框选。</p>
        )}
        {terrainDisabled && (
          <p className="text-xs text-muted-foreground">
            该地图地形由 block_layout 生成：地形填充不可用，但高度、单位与预设操作仍可用。
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!rect || terrainDisabled}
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
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">体积填充</span>
          <input
            value={zLowText}
            onChange={(event) => setZLowText(event.target.value)}
            inputMode="numeric"
            aria-label="体积填充低层 z"
            className="h-8 w-16 rounded-md border border-input bg-background px-2 text-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
          <span className="text-xs text-muted-foreground">→</span>
          <input
            value={zHighText}
            onChange={(event) => setZHighText(event.target.value)}
            inputMode="numeric"
            aria-label="体积填充高层 z"
            className="h-8 w-16 rounded-md border border-input bg-background px-2 text-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!rect || terrainDisabled || !zValid}
            onClick={() => onVolumeFill(zLow, zHigh)}
          >
            区域填充（{terrainLabel}）
          </Button>
        </div>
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

        <div className="border-t pt-3">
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
            <ul className="mt-2 grid gap-1.5">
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
                          className="h-7 w-28 rounded-md border border-input bg-background px-2 text-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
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
        </div>

        <div className="border-t pt-3">
          <p className="text-xs font-medium">区域贴图覆盖</p>
          <p className="mt-1 text-xs text-muted-foreground">
            给选中区域的每格写入 tile_overrides 贴图素材 id（如 terra_a）：只改外观，不改地形类型与通行规则；清除会移除这些格的覆盖。
          </p>
          <div className="mt-2 flex gap-2">
            <Input
              aria-label="素材 id"
              placeholder="asset_id，如 terra_a"
              value={overrideAssetId}
              onChange={(event) => setOverrideAssetId(event.target.value)}
              className="h-8 text-xs"
            />
            <Button
              size="sm"
              variant="outline"
              disabled={!rect || overrideAssetId.trim() === ""}
              onClick={() => onApplyOverride(overrideAssetId)}
            >
              应用贴图
            </Button>
            <Button size="sm" variant="ghost" disabled={!rect} onClick={onClearOverride}>
              清除
            </Button>
          </div>
        </div>
      </div>
    </section>
  )
}
