// sceneBillboard.d.mts — 植物 / 建筑 billboard 摆放契约类型声明（对照 sceneBillboard.mjs）。

/** TILE_PIXELS：1 格 = 32 贴图像素。 */
export const TILE_PIXELS: number
/** 建筑每条占地边的水平投影，以名义像素计。 */
export const BUILDING_TARGET_WIDTH_STEP_PX: number
/** 默认 alpha 阈值（不透明包围盒判定）。 */
export const DEFAULT_ALPHA_THRESHOLD: number

/** 素材服务端 descriptor 的 render 元数据（前端窄化时不再丢弃的部分）。 */
export interface SceneAssetRenderMeta {
	crop?: { x: number; y: number; w: number; h: number } | null
	/** 描述符里的 pivot；缺省 x=0.5、y=1。 */
	pivot?: { x?: number; y?: number } | null
	/** pivot 参照空间：frame=整帧归一化，content=不透明内容包围盒归一化。 */
	pivotSpace?: "frame" | "content" | null
	/** 占地格尺寸（建筑用于 displayScale 目标宽）。 */
	footprint?: { w?: number; h?: number } | null
	/** 建筑贴图中地面菱形的像素宽（displayScale 的源宽）。 */
	groundWidthPx?: number | null
	/** 用户设定缩放。 */
	scale?: number | null
	/** 朝向模式："four_directions" = 1×4 横排四朝向帧（对齐 Godot direction_mode）。 */
	directionMode?: string | null
}

/** 3D 视图需要的素材来源：blob URL + render 元数据。 */
export interface SceneAssetSource {
	url: string
	render?: SceneAssetRenderMeta | null
}

/** 半开像素包围盒（帧局部坐标，含 minX/minY、不含 maxX/maxY）。 */
export interface PixelBounds {
	minX: number
	minY: number
	maxX: number
	maxY: number
}

/** 一张贴图的摆放输入（植物 frames=1；建筑 frames=4，frameBounds 逐帧）。 */
export interface SpriteSheetLayoutInput {
	widthPx: number
	heightPx: number
	frames: number
	frameIndex: number
	frameBounds: PixelBounds[]
	render: SceneAssetRenderMeta | null | undefined
}

/** 摆放换算结果（世界单位，1 格 = 1）。 */
export interface BillboardPlacement {
	/** 面片宽。 */
	worldW: number
	/** 面片高。 */
	worldH: number
	/** 面片中心相对锚点：沿「相机水平右方向」的位移。 */
	rightDx: number
	/** 面片中心相对锚点：世界 Y 位移。 */
	upDy: number
	/** 帧内不透明底缘相对帧中心的像素数（向下为正）。 */
	bottomPx: number
	/** 参与换算的 display_scale。 */
	displayScale: number
}

/** 加载完成的 sprite 图（image 可直接喂给 THREE.Texture）。 */
export interface LoadedSpriteSheet {
	image: HTMLImageElement
	objectUrl: string
	widthPx: number
	heightPx: number
	frames: number
	alpha: Uint8Array
	frameBounds: PixelBounds[]
}

export function frameForDirection(quadrant: number, rotation: number): number
export function buildingDisplayScale(render: SceneAssetRenderMeta | null | undefined, contentWidthPx: number): number
export function plantDisplayScale(render: SceneAssetRenderMeta | null | undefined): number
export function anchorPixel(input: SpriteSheetLayoutInput): { ax: number; ay: number }
export function frameBottomPixels(input: SpriteSheetLayoutInput): number
export function billboardPlacement(
	input: SpriteSheetLayoutInput,
	pitchCos: number,
	contentWidthPx: number,
): BillboardPlacement
export function depthLift(placement: BillboardPlacement, frameHeightPx: number, anchorY: number, centerY: number, pitchSin: number): number
export function computeFrameBounds(
	source: CanvasImageSource,
	widthPx: number,
	heightPx: number,
	frames: number,
	alphaThreshold?: number,
	alpha?: Uint8Array,
): PixelBounds[]
export function loadSpriteSheet(
	url: string,
	fetchImpl: typeof fetch,
	frames: number,
	alphaThreshold?: number,
): Promise<LoadedSpriteSheet>
export function disposeSpriteSheet(sheet: LoadedSpriteSheet): void
