// PresetPanel.tsx — 方块预设面板：参数化高度场与水域。以当前选中区域的左上角为锚点把高度场写入 block_layout，
// 并按顶面高度或随机候选应用方块；参数宽高独立于区域大小（区域只负责
// 定位），越出地图边界的格自动裁剪。参数改动实时反映在 z 场色块预览上。
import { useMemo, useRef, useState } from "react"
import { Mountain } from "lucide-react"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import { BLOCK_LAYOUT_MAX_Z, BLOCK_LAYOUT_MIN_Z } from "../../../shared/battlefield.mjs"
import { BlockSelector, type BlockOption, type MapBlock } from "./BlockSelector"
import { SHAPE_PRESETS, SHAPE_PRESET_MAX_SIZE, generateShapeZ, type ShapePresetParams, type ShapePresetBlocks, type ShapePresetPlacement } from "./shapePresets.mjs"
import type { Rect } from "./regionOps.mjs"

const PRESETS = SHAPE_PRESETS
const PRESET_MAX_SIZE = SHAPE_PRESET_MAX_SIZE

/** z→预览色：低=浅棕、高=深岩灰，顶部约 20% 泛白示意雪线。 */
function zColor(z: number, maxFieldZ: number): string {
	const t = Math.max(0, Math.min(1, z / maxFieldZ))
	if (t > 0.8) return "hsl(210 15% 88%)"
	const lightness = Math.round(62 - t * 45)
	return `hsl(28 32% ${lightness}%)`
}

export interface PresetPanelProps {
	/** 有选区时直接使用左上角，否则在地图上点选锚点。 */
	regionRect: Rect | null
	baseZ: number | null
	placing: boolean
	onCancelPlacement: () => void
	blockOptions: BlockOption[]
	defaultBlock: MapBlock
	onApplyShapePreset: (presetId: string, params: ShapePresetParams, placement: ShapePresetPlacement) => void
}

export function PresetPanel({ regionRect, baseZ, placing, onCancelPlacement, blockOptions, defaultBlock, onApplyShapePreset }: PresetPanelProps) {
	const [activeId, setActiveId] = useState(PRESETS[0]?.id ?? "peak")
	const active = PRESETS.find((preset) => preset.id === activeId) ?? PRESETS[0]
	const [widthText, setWidthText] = useState(String(active.params.width))
	const [heightText, setHeightText] = useState(String(active.params.height))
	const [maxZ, setMaxZ] = useState(active.params.maxZ)
	const [steepness, setSteepness] = useState(active.params.steepness)
	const [blockOverrides, setBlockOverrides] = useState<ShapePresetBlocks>({})
	const [randomPlacement, setRandomPlacement] = useState(false)
	const [candidates, setCandidates] = useState<Array<{ key: number; block?: MapBlock }>>([{ key: 0 }])
	const nextCandidateKey = useRef(1)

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
				? generateShapeZ(activeId, { width, height, maxZ, steepness })
				: [],
		[activeId, sizeValid, width, height, maxZ, steepness],
	)
	const levels = useMemo(() => [...new Set(field.flat().filter((z): z is number => z !== null))].sort((a, b) => a - b), [field])
	const blocks = Object.fromEntries(levels.map((z) => [z, blockOverrides[z] ?? defaultBlock]))
	const placement: ShapePresetPlacement = randomPlacement
		? candidates.map(({ block }) => block ?? defaultBlock)
		: blocks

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
	const heightLabel = active.water ? "水面下沉" : "最大抬升"
	const steepnessLabel = active.water ? "收窄程度" : "陡峭程度"

	return (
		<section className="rounded-lg border bg-card text-card-foreground shadow-sm">
			<div className="flex flex-col gap-3 p-4">
				<header className="flex items-center gap-2">
					<Mountain className="size-4 text-muted-foreground" aria-hidden />
					<h2 className="text-sm font-semibold">方块预设</h2>
				</header>
				<p className="text-xs text-muted-foreground">
					宽高决定预设范围。选区左上角或地图上点选的格子作为锚点，越界部分自动裁剪。
				</p>

				<div inert={placing} className="grid grid-cols-2 gap-2">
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

				<div inert={placing} className="grid grid-cols-2 gap-2">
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

				<div inert={placing} className="grid gap-1.5">
					<span className="text-xs text-muted-foreground">
						{heightLabel} {maxZ} 层{baseZ !== null && ` · 起始高度 z=${baseZ}`}
					</span>
					<Slider
						aria-label={`${heightLabel}层数`}
						value={[maxZ]}
						min={0}
						max={BLOCK_LAYOUT_MAX_Z}
						step={1}
						onValueChange={(values) => setMaxZ(values[0] ?? maxZ)}
					/>
				</div>
				<div inert={placing} className="grid gap-1.5">
						<span className="text-xs text-muted-foreground">{steepnessLabel} {steepness.toFixed(1)}</span>
					<Slider
						aria-label={steepnessLabel}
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
							预览（{fieldCols}×{fieldRows}，悬停查看高度）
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
										title={z === null ? "保留原地形" : `第${y + 1}行 第${x + 1}列 · ${baseZ === null ? `相对高度 ${z >= 0 ? "+" : ""}${z}` : `z=${Math.max(BLOCK_LAYOUT_MIN_Z, Math.min(BLOCK_LAYOUT_MAX_Z, baseZ + z))}`}`}
											style={{
												width: cell,
												height: cell,
												background: z === null ? "transparent" : active.water ? "hsl(202 66% 50%)" : zColor(z, maxFieldZ),
											}}
										/>
									)),
								)}
							</div>
						</div>
					</div>
				)}

				<Accordion type="single" collapsible className="rounded-md border px-3" hidden={active.water} inert={placing}>
					<AccordionItem value="blocks">
						<AccordionTrigger className="items-center py-2.5 text-xs">方块配置</AccordionTrigger>
						<AccordionContent className="grid gap-2 pb-3">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<label className="flex cursor-pointer items-center gap-2 text-xs">
									<input
										type="checkbox"
										role="switch"
										checked={randomPlacement}
										onChange={(event) => setRandomPlacement(event.target.checked)}
										className="size-4 accent-primary"
									/>
									随机放置
								</label>
							</div>
							{randomPlacement ? (
								<>
									<p className="text-xs text-muted-foreground">每格从候选方块中随机选一个。</p>
									{candidates.map(({ key, block }, index) => (
										<div key={key} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
											<BlockSelector
												label={`候选方块 ${index + 1}`}
												options={blockOptions}
												value={block ?? defaultBlock}
												onChange={(selected) => setCandidates((previous) => previous.map((candidate) =>
													candidate.key === key ? { key, block: selected } : candidate,
												))}
											/>
											<Button
												type="button"
												size="sm"
												variant="ghost"
												disabled={candidates.length === 1}
												aria-label={`移除候选方块 ${index + 1}`}
												onClick={() => setCandidates((previous) => previous.filter((candidate) => candidate.key !== key))}
											>
												移除
											</Button>
										</div>
									))}
									<Button type="button" size="sm" variant="outline" onClick={() => {
										const key = nextCandidateKey.current++
										setCandidates((previous) => [...previous, { key }])
									}}>
										添加候选方块
									</Button>
								</>
							) : levels.map((z) => (
								<BlockSelector
									key={z}
									label={`相对高度 +${z} 的方块`}
									options={blockOptions}
									value={blocks[z]}
									onChange={(block) => setBlockOverrides((previous) => ({ ...previous, [z]: block }))}
								/>
							))}
						</AccordionContent>
					</AccordionItem>
				</Accordion>

				{placing ? (
					<Button size="sm" variant="outline" onClick={onCancelPlacement}>取消放置</Button>
				) : (
					<Button
						size="sm"
						disabled={!sizeValid}
						onClick={() => onApplyShapePreset(activeId, { width, height, maxZ, steepness }, placement)}
					>
						{regionRect ? `应用「${active.label}」到选中区域` : `在地图上放置「${active.label}」`}
					</Button>
				)}
			</div>
		</section>
	)
}
