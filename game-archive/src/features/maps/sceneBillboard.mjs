// sceneBillboard.mjs — 3D 场景里植物 / 建筑用真实素材贴图的 billboard 摆放契约。
//
// 复用 Godot 素材的锚点与方向约定，建筑尺寸按 Three.js 正交投影换算：
// - 帧选择：posmod(camera_quadrant - rotation, 4)（scripts/iso/battlefield_renderer.gd）
// - 建筑面片抵消俯角造成的垂直压缩，保留底座原始投影比例。
// - 锚定：render_offset = right × (dx / 32) + UP × (-dy / (32 × cos(pitch)))（_screen_offset_world）
// - 深度抬升：不透明底缘低于地面锚点时沿视线方向平移（_building_depth_offset，屏幕投影不变）
//
// 纯换算不依赖 three.js，node --test 直接验证；浏览器加载器（fetch → Image →
// canvas 扫不透明包围盒）放在文件后半段，node 下只要不调用就不会触碰 DOM API。

/** TILE_PIXELS：1 格 = 32 贴图像素（Godot iso_projection_3d.gd 同值）。 */
export const TILE_PIXELS = 32
/** Three.js 单位格在 45° 正交视角下每条边的水平投影，以名义像素计。 */
export const BUILDING_TARGET_WIDTH_STEP_PX = TILE_PIXELS * Math.SQRT1_2
/** 默认 alpha 阈值：像素 alpha 高于它才计入不透明包围盒（过滤 PNG 边缘噪声）。 */
export const DEFAULT_ALPHA_THRESHOLD = 8

/** 视角象限 → 建筑 sprite 帧序号（Godot posmod(quadrant - rotation, 4)）。 */
export function frameForDirection(quadrant, rotation) {
	return (((quadrant - rotation) % 4) + 4) % 4
}

/** 建筑 display_scale：占地菱形的投影宽 / 素材底座宽 × 自定义缩放。 */
export function buildingDisplayScale(render, contentWidthPx) {
	const footprintW = render?.footprint?.w ?? 1
	const footprintH = render?.footprint?.h ?? 1
	const scale = render?.scale ?? 1
	const targetPx = BUILDING_TARGET_WIDTH_STEP_PX * (footprintW + footprintH)
	const groundPx = render?.groundWidthPx && render.groundWidthPx > 0 ? render.groundWidthPx : contentWidthPx
	if (groundPx <= 0) return scale
	return (targetPx / groundPx) * scale
}

/** 植物 display_scale：descriptor render.scale（缺省 1）。 */
export function plantDisplayScale(render) {
	return render?.scale ?? 1
}

/** 锚点在当前帧内的像素坐标（帧左上为原点；pivot 分位换算，content 空间基于不透明包围盒）。 */
export function anchorPixel(input) {
	const frameW = input.widthPx / Math.max(1, input.frames)
	const frameH = input.heightPx
	const px = input.render?.pivot?.x ?? 0.5
	const py = input.render?.pivot?.y ?? 1
	if (input.render?.pivotSpace === "content") {
		const bounds = input.frameBounds[input.frameIndex]
		if (bounds && bounds.maxX > bounds.minX && bounds.maxY > bounds.minY) {
			return {
				ax: bounds.minX + px * (bounds.maxX - bounds.minX),
				ay: bounds.minY + py * (bounds.maxY - bounds.minY),
			}
		}
	}
	return { ax: px * frameW, ay: py * frameH }
}

/** 帧内不透明底缘相对帧中心的像素数（向下为正；无内容时回退到帧底）。 */
export function frameBottomPixels(input) {
	const frameH = input.heightPx
	const bounds = input.frameBounds[input.frameIndex]
	const bottomEdge = bounds && bounds.maxY > bounds.minY ? bounds.maxY : frameH
	return bottomEdge - frameH / 2
}

/** 完整摆放换算：面片尺寸 + 中心相对锚点的位移 + 深度抬升所需的 bottomPx。 */
export function billboardPlacement(input, pitchCos, contentWidthPx) {
	const isBuilding = input.frames > 1
	const displayScale = isBuilding
		? buildingDisplayScale(input.render, contentWidthPx)
		: plantDisplayScale(input.render)
	const { ax, ay } = anchorPixel(input)
	const frameW = input.widthPx / Math.max(1, input.frames)
	const pxPerTile = displayScale / TILE_PIXELS
	const safePitchCos = pitchCos > 0 ? pitchCos : 1
	return {
		worldW: frameW * pxPerTile,
		worldH: input.heightPx * pxPerTile / (isBuilding ? safePitchCos : 1),
		rightDx: (0.5 * frameW - ax) * pxPerTile,
		upDy: (ay - 0.5 * input.heightPx) * pxPerTile / safePitchCos,
		bottomPx: frameBottomPixels(input),
		displayScale,
	}
}

/** 将建筑底缘沿视线移到地面上方，保留屏幕位置和遮挡测试。 */
export function depthLift(placement, frameHeightPx, anchorY, centerY, pitchSin) {
	const lowestY = centerY - placement.bottomPx * placement.worldH / frameHeightPx
	return (Math.max(0, anchorY - lowestY) + 0.001) / pitchSin
}

// ---------------------------------------------------------------------------
// 浏览器侧加载器（node 环境不调用即不触碰 DOM API）
// ---------------------------------------------------------------------------

/** 逐帧扫描不透明像素包围盒（alpha > threshold；全透明帧回退整帧）。 */
export function computeFrameBounds(source, widthPx, heightPx, frames, alphaThreshold = DEFAULT_ALPHA_THRESHOLD, alpha) {
	const canvas = document.createElement("canvas")
	canvas.width = widthPx
	canvas.height = heightPx
	const ctx = canvas.getContext("2d", { willReadFrequently: true })
	if (!ctx) throw new Error("canvas 2d context unavailable")
	ctx.clearRect(0, 0, widthPx, heightPx)
	ctx.drawImage(source, 0, 0)
	const frameW = widthPx / Math.max(1, frames)
	const bounds = []
	for (let frame = 0; frame < frames; frame += 1) {
		const startX = Math.floor(frame * frameW)
		const endX = Math.min(widthPx, Math.floor((frame + 1) * frameW))
		const spanX = endX - startX
		const data = ctx.getImageData(startX, 0, spanX, heightPx).data
		let minX = Infinity
		let minY = Infinity
		let maxX = -Infinity
		let maxY = -Infinity
		for (let y = 0; y < heightPx; y += 1) {
			for (let x = 0; x < spanX; x += 1) {
				const opacity = data[(y * spanX + x) * 4 + 3]
				if (alpha) alpha[y * widthPx + startX + x] = opacity
				if (opacity > alphaThreshold) {
					if (x < minX) minX = x
					if (x > maxX) maxX = x
					if (y < minY) minY = y
					if (y > maxY) maxY = y
				}
			}
		}
		if (maxX < minX || maxY < minY) {
			bounds.push({ minX: 0, minY: 0, maxX: frameW, maxY: heightPx })
		} else {
			bounds.push({ minX, minY, maxX: maxX + 1, maxY: maxY + 1 })
		}
	}
	return bounds
}

/** 拉取鉴权贴图并解码 + 扫描不透明包围盒；失败抛错（调用方回退色块）。 */
export async function loadSpriteSheet(url, fetchImpl, frames, alphaThreshold = DEFAULT_ALPHA_THRESHOLD) {
	const response = await fetchImpl(url, { redirect: "error" })
	if (!response.ok) throw new Error(`sprite fetch ${response.status}`)
	const blob = await response.blob()
	const objectUrl = URL.createObjectURL(blob)
	const image = await new Promise((resolve, reject) => {
		const element = new Image()
		element.onload = () => resolve(element)
		element.onerror = () => {
			URL.revokeObjectURL(objectUrl)
			reject(new Error("sprite decode failed"))
		}
		element.src = objectUrl
	})
	const alpha = new Uint8Array(image.naturalWidth * image.naturalHeight)
	return {
		image,
		objectUrl,
		widthPx: image.naturalWidth,
		heightPx: image.naturalHeight,
		frames,
		alpha,
		frameBounds: computeFrameBounds(image, image.naturalWidth, image.naturalHeight, frames, alphaThreshold, alpha),
	}
}

/** 释放加载器占用的资源（objectURL；纹理与材质由调用方 dispose）。 */
export function disposeSpriteSheet(sheet) {
	URL.revokeObjectURL(sheet.objectUrl)
}
