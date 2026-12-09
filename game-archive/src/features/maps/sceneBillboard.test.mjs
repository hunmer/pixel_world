// sceneBillboard.test.mjs — 植物 / 建筑 billboard 摆放契约测试（期望值对照 Godot 公式手算）。
import test from "node:test"
import assert from "node:assert/strict"
import {
	TILE_PIXELS,
	BUILDING_TARGET_WIDTH_STEP_PX,
	frameForDirection,
	buildingDisplayScale,
	plantDisplayScale,
	anchorPixel,
	frameBottomPixels,
	billboardPlacement,
	depthLift,
} from "./sceneBillboard.mjs"

const PITCH_COS = Math.cos(Math.PI / 6)
const PITCH_SIN = Math.sin(Math.PI / 6)

function closeTo(actual, expected, epsilon = 1e-3) {
	assert.ok(
		Math.abs(actual - expected) < epsilon,
		`expected ${actual} ≈ ${expected} (±${epsilon})`,
	)
}

test("建筑宽度以 Three.js 单位格的投影为准", () => {
	assert.equal(TILE_PIXELS, 32)
	closeTo(BUILDING_TARGET_WIDTH_STEP_PX, 32 / Math.sqrt(2))
})

test("frameForDirection：posmod(quadrant - rotation, 4)", () => {
	assert.equal(frameForDirection(3, 2), 1)
	assert.equal(frameForDirection(0, 3), 1)
	assert.equal(frameForDirection(1, 3), 2) // 负数取模
	assert.equal(frameForDirection(2, 2), 0)
	assert.equal(frameForDirection(5, 2), 3) // 象限轮换
	assert.equal(frameForDirection(0, 0), 0)
})

test("buildingDisplayScale：占地投影宽 / ground_width_px × scale", () => {
	const squareWidthPx = 4 * 32 / Math.sqrt(2)
	closeTo(buildingDisplayScale({ footprint: { w: 2, h: 2 }, groundWidthPx: 232.44 }, 0), squareWidthPx / 232.44)
	// ground 无效时回退内容宽
	closeTo(buildingDisplayScale({ footprint: { w: 2, h: 2 }, groundWidthPx: 0 }, 300), squareWidthPx / 300)
	closeTo(buildingDisplayScale({ footprint: { w: 2, h: 2 }, groundWidthPx: -1 }, 300), squareWidthPx / 300)
	// 完全无源宽：退回 scale 本身
	assert.equal(buildingDisplayScale({ footprint: { w: 2, h: 2 } }, 0), 1)
	assert.equal(buildingDisplayScale({ footprint: { w: 2, h: 2 }, scale: 2.5 }, 0), 2.5)
	// footprint 缺省 1×1
	closeTo(buildingDisplayScale({ groundWidthPx: 128 }, 0), Math.SQRT2 * 32 / 128)
	// scale 乘法
	closeTo(buildingDisplayScale({ footprint: { w: 1, h: 2 }, groundWidthPx: 200, scale: 1.5 }, 0), 3 * 32 / Math.sqrt(2) / 200 * 1.5)
})

test("plantDisplayScale：render.scale 缺省 1", () => {
	assert.equal(plantDisplayScale(null), 1)
	assert.equal(plantDisplayScale({}), 1)
	assert.equal(plantDisplayScale({ scale: 1.25 }), 1.25)
})

test("anchorPixel：content 空间按不透明包围盒分位", () => {
	const input = {
		widthPx: 512,
		heightPx: 1024,
		frames: 1,
		frameIndex: 0,
		frameBounds: [{ minX: 100, minY: 300, maxX: 412, maxY: 700 }],
		render: { pivot: { x: 0.5, y: 1 }, pivotSpace: "content" },
	}
	const { ax, ay } = anchorPixel(input)
	closeTo(ax, 100 + 0.5 * 312)
	closeTo(ay, 300 + 1 * 400) // py=1 → 内容底缘
})

test("anchorPixel：frame 空间按整帧分位（建筑描述符缺省语义）", () => {
	const input = {
		widthPx: 2048,
		heightPx: 512,
		frames: 4,
		frameIndex: 2,
		frameBounds: [{}, {}, {}, {}].map(() => ({ minX: 0, minY: 0, maxX: 512, maxY: 512 })),
		render: { pivot: { x: 0.5068, y: 0.8143 }, pivotSpace: "frame" },
	}
	const { ax, ay } = anchorPixel(input)
	closeTo(ax, 0.5068 * 512)
	closeTo(ay, 0.8143 * 512)
})

test("anchorPixel：缺省 pivot (0.5, 1) + content 包围盒退化回退 frame 分位", () => {
	const frameInput = {
		widthPx: 512,
		heightPx: 256,
		frames: 1,
		frameIndex: 0,
		frameBounds: [{ minX: 0, minY: 0, maxX: 0, maxY: 0 }], // 退化（无内容）
		render: null,
	}
	const fallback = anchorPixel(frameInput)
	closeTo(fallback.ax, 256)
	closeTo(fallback.ay, 256)
	const contentDegenerate = anchorPixel({
		...frameInput,
		render: { pivot: { x: 0.5, y: 1 }, pivotSpace: "content" },
	})
	closeTo(contentDegenerate.ax, 256)
	closeTo(contentDegenerate.ay, 256)
})

test("frameBottomPixels：不透明底缘相对帧中心；全透明帧回退帧底", () => {
	const hasContent = {
		widthPx: 2048,
		heightPx: 512,
		frames: 4,
		frameIndex: 0,
		frameBounds: [{ minX: 150, minY: 80, maxX: 400, maxY: 460 }, {}, {}, {}],
		render: null,
	}
	assert.equal(frameBottomPixels(hasContent), 460 - 256)
	const empty = {
		widthPx: 2048,
		heightPx: 512,
		frames: 4,
		frameIndex: 1,
		frameBounds: [{}, { minX: 0, minY: 0, maxX: 0, maxY: 0 }, {}, {}],
		render: null,
	}
	assert.equal(frameBottomPixels(empty), 512 / 2)
})

test("billboardPlacement：植物（content pivot=内容底缘 → 尺寸=像素/32）", () => {
	const placement = billboardPlacement(
		{
			widthPx: 512,
			heightPx: 1024,
			frames: 1,
			frameIndex: 0,
			frameBounds: [{ minX: 100, minY: 300, maxX: 412, maxY: 700 }],
			render: { pivot: { x: 0.5, y: 1 }, pivotSpace: "content" },
		},
		PITCH_COS,
		0,
	)
	assert.equal(placement.displayScale, 1)
	closeTo(placement.worldW, 512 / 32) // 16 格
	closeTo(placement.worldH, 1024 / 32) // 32 格
	closeTo(placement.rightDx, 0) // 水平居中
	closeTo(placement.upDy, (700 - 512) / 32 / PITCH_COS) // 中心抬到锚点上方
	assert.equal(placement.bottomPx, 188)
})

test("billboardPlacement：建筑（ground_width_px + frame pivot，种子 spacious_house 量级）", () => {
	const placement = billboardPlacement(
		{
			widthPx: 2048,
			heightPx: 512,
			frames: 4,
			frameIndex: 2,
			frameBounds: [
				{ minX: 0, minY: 0, maxX: 0, maxY: 0 },
				{ minX: 0, minY: 0, maxX: 0, maxY: 0 },
				{ minX: 150, minY: 80, maxX: 400, maxY: 460 },
				{ minX: 0, minY: 0, maxX: 0, maxY: 0 },
			],
			render: {
				pivot: { x: 0.5068, y: 0.8143 },
				pivotSpace: "frame",
				footprint: { w: 2, h: 2 },
				groundWidthPx: 232.44,
				scale: 1,
			},
		},
		PITCH_COS,
		0,
	)
	const ds = 4 * 32 / Math.sqrt(2) / 232.44
	closeTo(placement.displayScale, ds)
	closeTo(placement.worldW, 512 * ds / 32)
	closeTo(placement.worldH * PITCH_COS, placement.worldW)
	closeTo(placement.worldW * 232.44 / 512, 4 / Math.sqrt(2))
	closeTo(placement.rightDx, (256 - 0.5068 * 512) * ds / 32)
	closeTo(placement.upDy, (0.8143 * 512 - 256) * ds / 32 / PITCH_COS)
	assert.equal(placement.bottomPx, 204)
})

test("depthLift：沿视线移动后最低不透明像素刚好高于地面", () => {
	const placement = { bottomPx: 200, worldH: 4 }
	const anchorY = 1.0
	const centerY = 1.5
	const frameHeight = 512
	const lift = depthLift(placement, frameHeight, anchorY, centerY, PITCH_SIN)
	closeTo(centerY - 200 * 4 / 512 + lift * PITCH_SIN, anchorY + 0.001, 1e-6)
	closeTo(depthLift(placement, frameHeight, anchorY, 4, PITCH_SIN), 0.001 / PITCH_SIN, 1e-6)
})
