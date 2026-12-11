// PresetPanel.tsx — 方块预设面板：参数化高度场生成器（山峰/圆丘/高原/山脊/
// 火山口/台阶）。以当前选中区域的左上角为锚点把高度场写入 block_layout——
// 只改高度层，不动地形/贴图覆盖/单位；参数宽高独立于区域大小（区域只负责
// 定位），越出地图边界的格自动裁剪。参数改动实时反映在 z 场色块预览上。
import { useMemo, useState } from "react"
import { Mountain } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import { SHAPE_PRESETS, generateShapeZ } from "./shapePresets.mjs"
import type { Rect } from "./regionOps.mjs"

interface ShapePresetParams {
	width: number
	height: number
	maxZ: number
	steepness: number
}

interface ShapePresetDef {
	id: string
	label: string
	description: string
	params: ShapePresetParams
}

const PRESETS = SHAPE_PRESETS as ShapePresetDef[]
const PRESET_MAX_SIZE = 40

/** z→预览色：低=浅棕、高=深岩灰，顶部约 20% 泛白示意雪线。 */
function zColor(z: number, maxFieldZ: number): string {
	const t = Math.max(0, Math.min(1, z / maxFieldZ))
	if (t > 0.8) return "hsl(210 15% 88%)"
	const lightness = Math.round(62 - t * 45)
	return `hsl(28 32% ${lightness}%)`
}

export interface PresetPanelProps {
	/** 选中区域：左上角作为预设锚点；无选中时禁用应用。 */
	regionRect: Rect | null
	onApplyShapePreset: (presetId: string, params: ShapePresetParams) => void
}

export function PresetPanel({ regionRect, onApplyShapePreset }: PresetPanelProps) {
	const [activeId, setActiveId] = useState(PRESETS[0]?.id ?? "peak")
	const active = PRESETS.find((preset) => preset.id === activeId) ?? PRESETS[0]
	const [widthText, setWidthText] = useState(String(active.params.width))
	const [heightText, setHeightText] = useState(String(active.params.height))
	const [maxZ, setMaxZ] = useState(active.params.maxZ)
	const [steepness, setSteepness] = useState(active.params.steepness)

	const width = Number.parseInt(widthText, 10)
	const height = Number.parseInt(heightText, 10)
	const sizeValid =
		Number.isInteger(width) &&
		width >= 1 &&
		width <= PRESET_MAX_SIZE &&
		Number.isInteger(height) &&
		height >= 1 &&
		height <= PRESET_MAX_SIZE

	const field = useMemo(
		() =>
			sizeValid
				? (generateShapeZ(activeId, { width, height, maxZ, steepness }) as number[][])
				: ([] as number[][]),
		[activeId, sizeValid, width, height, maxZ, steepness],
	)

	function choosePreset(id: string) {
		const preset = PRESETS.find((item) => item.id === id)
		if (!preset) return
		setActiveId(preset.id)
		setWidthText(String(preset.params.width))
		setHeightText(String(preset.params.height))
		setMaxZ(preset.params.maxZ)
		setSteepness(preset.params.steepness)
	}

	const fieldRows = field.length
	const fieldCols = fieldRows > 0 ? field[0].length : 0
	const cell = Math.max(6, Math.min(18, Math.floor(264 / Math.max(fieldRows, fieldCols, 1))))
	const maxFieldZ = maxZ <= 0 ? 1 : maxZ

	return (
		<section className="rounded-lg border bg-card text-card-foreground shadow-sm">
			<div className="flex flex-col gap-3 p-4">
				<header className="flex items-center gap-2">
					<Mountain className="size-4 text-muted-foreground" aria-hidden />
					<h2 className="text-sm font-semibold">方块预设</h2>
				</header>
				<p className="text-xs text-muted-foreground">
					参数化高度造型：以<span className="font-medium text-foreground">选中区域的左上角为锚点</span>
					写入高度层，只改高度、不动地形/覆盖/单位；宽高独立于区域大小，越出地图边界的部分自动裁剪。
				</p>

				<div className="grid grid-cols-2 gap-2">
					{PRESETS.map((preset) => {
						const selected = preset.id === activeId
						return (
							<button
								key={preset.id}
								type="button"
								onClick={() => choosePreset(preset.id)}
								aria-pressed={selected}
								className={`flex flex-col items-start gap-1 rounded-md border px-2.5 py-2 text-left transition-colors ${
									selected
										? "border-primary bg-primary/10 text-primary"
										: "bg-background hover:bg-accent hover:text-accent-foreground"
								}`}
							>
								<span className="text-xs font-medium">{preset.label}</span>
								<span className="line-clamp-2 text-[10px] leading-tight text-muted-foreground">
									{preset.description}
								</span>
							</button>
						)
					})}
				</div>

				<div className="grid grid-cols-2 gap-2">
					<label className="grid gap-1">
						<span className="text-xs text-muted-foreground">宽（1-{PRESET_MAX_SIZE} 格）</span>
						<Input
							aria-label="预设宽"
							inputMode="numeric"
							placeholder="9"
							value={widthText}
							onChange={(event) => setWidthText(event.target.value)}
							className="h-8 text-xs"
						/>
					</label>
					<label className="grid gap-1">
						<span className="text-xs text-muted-foreground">高（1-{PRESET_MAX_SIZE} 格）</span>
						<Input
							aria-label="预设高"
							inputMode="numeric"
							placeholder="9"
							value={heightText}
							onChange={(event) => setHeightText(event.target.value)}
							className="h-8 text-xs"
						/>
					</label>
				</div>
				{!sizeValid && (
					<p className="text-xs text-destructive">宽高需为 1-{PRESET_MAX_SIZE} 的整数。</p>
				)}

				<div className="grid gap-1.5">
					<span className="text-xs text-muted-foreground">最大高度层 z：{maxZ}</span>
					<Slider
						aria-label="最大高度层"
						value={[maxZ]}
						min={0}
						max={16}
						step={1}
						onValueChange={(values) => setMaxZ(values[0] ?? maxZ)}
					/>
				</div>
				<div className="grid gap-1.5">
					<span className="text-xs text-muted-foreground">陡峭程度：{steepness.toFixed(1)}</span>
					<Slider
						aria-label="陡峭程度"
						value={[steepness]}
						min={0.4}
						max={6}
						step={0.1}
						onValueChange={(values) => setSteepness(values[0] ?? steepness)}
					/>
				</div>

				{fieldRows > 0 && (
					<div className="grid gap-1">
						<span className="text-xs text-muted-foreground">
							预览（{fieldCols}×{fieldRows}，颜色越深越高、顶部浅色示意雪线；悬停查看 z）
						</span>
						<div className="w-fit rounded-md border bg-muted/40 p-1.5">
							<div
								className="grid gap-px"
								style={{ gridTemplateColumns: `repeat(${fieldCols}, ${cell}px)` }}
							>
								{field.map((row, y) =>
									row.map((z, x) => (
										<div
											// biome-ignore lint/suspicious/noArrayIndexKey: 纯静态预览网格，索引即坐标。
											key={`${x}-${y}`}
											title={`第${y + 1}行 第${x + 1}列 z=${z}`}
											style={{
												width: cell,
												height: cell,
												background: zColor(z, maxFieldZ),
											}}
										/>
									)),
								)}
							</div>
						</div>
					</div>
				)}

				<Button
					size="sm"
					disabled={!regionRect || !sizeValid}
					onClick={() => onApplyShapePreset(activeId, { width, height, maxZ, steepness })}
				>
					应用「{active.label}」到选中区域
				</Button>
				{!regionRect && (
					<p className="text-xs text-muted-foreground">
						先用区域工具在地图上框选锚点：区域的左上角即预设的左上角。
					</p>
				)}
			</div>
		</section>
	)
}
