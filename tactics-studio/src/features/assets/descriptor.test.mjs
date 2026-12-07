// descriptor.test.mjs — 素材描述符纯函数测试（node --test）。
// 覆盖：校验规则镜像服务端（server/assets.mjs）、默认描述符、预览几何
// （建筑四向帧 / 角色帧格 / 占地旋转）、上传合并与预检。
import test from "node:test"
import assert from "node:assert/strict"

import {
	ASSET_KINDS,
	KIND_LABELS,
	buildingFrameStyle,
	characterFrameStyle,
	defaultDescriptor,
	effectiveRender,
	footprintAfterRotation,
	formatBytes,
	frameGrid,
	mergeAfterUpload,
	precheckUpload,
	spritePosition,
	slugifyAssetId,
	validateAssetDescriptor,
	validateAssetId,
} from "./descriptor.mjs"

const A = "a".repeat(64)

function baseAsset(overrides = {}) {
	return {
		id: "grass-01",
		kind: "terrain",
		name: "草地",
		image: "grass-01.png",
		...overrides,
	}
}

// ---- 稳定 ID ----------------------------------------------------------------

test("validateAssetId 接受合法 ID 并拒绝非法 ID", () => {
	assert.equal(validateAssetId("grass-01"), null)
	assert.equal(validateAssetId("a"), null)
	assert.equal(validateAssetId("a.b_c-d"), null)
	assert.notEqual(validateAssetId(""), null)
	assert.notEqual(validateAssetId("Grass"), null) // 大写
	assert.notEqual(validateAssetId("1grass"), null) // 数字开头
	assert.notEqual(validateAssetId("草"), null) // 非 ASCII
	assert.notEqual(validateAssetId("a".repeat(65)), null) // 超长
	assert.notEqual(validateAssetId(42), null) // 非字符串
})

test("slugifyAssetId 生成合法建议并在无法转写时回退 asset", () => {
	assert.equal(slugifyAssetId("My Cool Asset!"), "my_cool_asset")
	assert.equal(slugifyAssetId("  --Tower  02-- "), "tower_02")
	assert.equal(slugifyAssetId("草原"), "asset")
	assert.equal(slugifyAssetId("x".repeat(100)).length, 48)
	for (const name of ["My Cool Asset!", "tower 02", "x".repeat(100)]) {
		assert.equal(validateAssetId(slugifyAssetId(name)), null)
	}
})

// ---- 描述符校验 --------------------------------------------------------------

test("validateAssetDescriptor 接受四类最小合法描述符", () => {
	for (const kind of ASSET_KINDS) {
		const descriptor = defaultDescriptor({ id: `${kind}-01`, kind, name: KIND_LABELS[kind], image: `${kind}-01.png` })
		assert.equal(validateAssetDescriptor(descriptor), null, kind)
	}
})

test("validateAssetDescriptor 拒绝基础字段错误并定位 path", () => {
	assert.deepEqual(validateAssetDescriptor({ ...baseAsset(), id: "BAD" }), {
		error: validateAssetId("BAD"),
		path: "id",
	})
	assert.deepEqual(validateAssetDescriptor({ ...baseAsset(), kind: "audio" }).path, "kind")
	assert.deepEqual(validateAssetDescriptor({ ...baseAsset(), name: "  " }).path, "name")
	assert.deepEqual(validateAssetDescriptor({ ...baseAsset(), image: "" }).path, "image")
	assert.deepEqual(validateAssetDescriptor({ ...baseAsset(), tags: ["ok", 3] }).path, "tags")
	assert.deepEqual(validateAssetDescriptor("nope").path, "")
})

test("validateAssetDescriptor 校验字节与尺寸记录", () => {
	assert.deepEqual(validateAssetDescriptor({ ...baseAsset(), sha256: "XYZ" }).path, "sha256")
	assert.equal(validateAssetDescriptor({ ...baseAsset(), sha256: A }), null) // 空串或 64 位小写 hex
	assert.deepEqual(validateAssetDescriptor({ ...baseAsset(), bytes: -1 }).path, "bytes")
	assert.deepEqual(validateAssetDescriptor({ ...baseAsset(), width: 64, height: 0 }).path, "width")
	assert.deepEqual(validateAssetDescriptor({ ...baseAsset(), width: 8193, height: 8193 }).path, "width")
	assert.equal(validateAssetDescriptor({ ...baseAsset(), width: 64, height: 64 }), null)
})

test("validateAssetDescriptor 校验 render 参数范围", () => {
	const at = (render) => validateAssetDescriptor({ ...baseAsset(), render })?.path ?? null
	assert.equal(at({ pivot: { x: 0.5, y: 1 } }), null)
	assert.equal(at({ pivot: { x: 1.5, y: 1 } }), "render.pivot.x")
	assert.equal(at({ scale: 0 }), "render.scale")
	assert.equal(at({ scale: 17 }), "render.scale")
	assert.equal(at({ scale: 2 }), null)
	assert.equal(at({ footprint: { w: 0, h: 1 } }), "render.footprint.w")
	assert.equal(at({ footprint: { w: 9, h: 1 } }), "render.footprint.w")
	assert.equal(at({ ground_width_px: -1 }), "render.ground_width_px")
	assert.equal(at({ pivot_space: "world" }), "render.pivot_space")
	assert.equal(at({ mode: "stretch" }), "render.mode")
	assert.equal(at({ interior: [] }), "render.interior")
	assert.equal(at({ interior: { floor: "x" } }), null)
})

test("validateAssetDescriptor 校验 crop 规则", () => {
	assert.equal(validateAssetDescriptor({ ...baseAsset(), render: { mode: "full", crop: { x: 0, y: 0, w: 4, h: 4 } } }).path, "render.crop")
	assert.equal(validateAssetDescriptor({ ...baseAsset(), render: { mode: "crop" } }).path, "render.crop")
	assert.equal(validateAssetDescriptor({ ...baseAsset(), render: { mode: "crop", crop: { x: 0, y: 0, w: 0, h: 4 } } }).path, "render.crop")
	assert.equal(validateAssetDescriptor({ ...baseAsset(), render: { mode: "crop", crop: { x: -1, y: 0, w: 4, h: 4 } } }).path, "render.crop")
	assert.equal(validateAssetDescriptor({ ...baseAsset(), render: { mode: "crop", crop: { x: 1, y: 2, w: 4, h: 4 } } }), null)
	// 尺寸已知时 crop 不得越界（镜像服务端 validateCrop）
	assert.equal(
		validateAssetDescriptor({ ...baseAsset(), width: 64, height: 64, render: { mode: "crop", crop: { x: 60, y: 0, w: 8, h: 8 } } })?.path,
		"render.crop",
	)
	assert.equal(validateAssetDescriptor({ ...baseAsset(), width: 64, height: 64, render: { mode: "crop", crop: { x: 56, y: 56, w: 8, h: 8 } } }), null)
})

test("building 强制 4:1 精灵图与 four_directions，禁止背景字段", () => {
	const tower = (width, height) => ({
		id: "tower-01",
		kind: "building",
		name: "瞭望塔",
		image: "tower-01.png",
		width,
		height,
		render: { direction_mode: "four_directions", footprint: { w: 1, h: 1 } },
	})
	assert.equal(validateAssetDescriptor(tower(256, 64)), null)
	assert.equal(validateAssetDescriptor(tower(0, 0)), null) // 尺寸未知时跳过比例检查
	assert.equal(validateAssetDescriptor(tower(200, 64)).path, "width")
	assert.equal(validateAssetDescriptor({ ...tower(256, 64), back_mode: "none" }).path, "back_mode")
	assert.equal(validateAssetDescriptor({ ...tower(256, 64), back_asset_id: "x" }).path, "back_mode")
	assert.equal(validateAssetDescriptor({ ...tower(256, 64), render: { direction_mode: "eight", footprint: { w: 1, h: 1 } } }).path, "render.direction_mode")
})

test("character 校验 animation 帧格整除", () => {
	const hero = (width, height, animation) => ({
		id: "hero-01",
		kind: "character",
		name: "勇者",
		image: "hero-01.png",
		width,
		height,
		animation,
	})
	assert.equal(validateAssetDescriptor(hero(256, 128, { frame_width: 64, frame_height: 64 })), null)
	assert.equal(validateAssetDescriptor(hero(200, 128, { frame_width: 64, frame_height: 64 })).path, "animation.frame_width")
	assert.equal(validateAssetDescriptor(hero(256, 100, { frame_width: 64, frame_height: 64 })).path, "animation.frame_height")
	assert.equal(validateAssetDescriptor(hero(256, 128, { frame_width: 0, frame_height: 64 })).path, "animation.frame_width")
	assert.equal(validateAssetDescriptor(hero(0, 0, { frame_width: 64, frame_height: 64 })), null) // 尺寸未知时跳过整除
})

// ---- 默认值与归一化 ----------------------------------------------------------

test("defaultDescriptor 按类型预置渲染默认值", () => {
	const building = defaultDescriptor({ id: "tower-01", kind: "building", name: "塔", image: "a.png" })
	assert.equal(building.render.direction_mode, "four_directions")
	assert.deepEqual(building.render.footprint, { w: 1, h: 1 })
	assert.deepEqual(building.render.pivot, { x: 0.5, y: 1 })

	const hero = defaultDescriptor({ id: "hero-01", kind: "character", name: "勇者", image: "a.png" })
	assert.deepEqual(hero.animation, { frame_width: 64, frame_height: 64 })

	const plant = defaultDescriptor({ id: "tree-01", kind: "plant", name: "树", image: "a.png" })
	assert.equal(plant.render, undefined)
})

test("effectiveRender 归一化默认值且不改原对象", () => {
	const descriptor = baseAsset()
	const view = effectiveRender(descriptor)
	assert.equal(view.mode, "full")
	assert.equal(view.pivotSpace, "content")
	assert.deepEqual(view.pivot, { x: 0.5, y: 1 })
	assert.equal(view.scale, 1)
	assert.equal(view.groundWidthPx, null)
	assert.deepEqual(view.footprint, { w: 1, h: 1 })
	assert.equal(view.interior, null)
	assert.equal(view.crop, undefined)
	assert.equal(descriptor.render, undefined) // 未被写入

	const custom = effectiveRender({
		...baseAsset(),
		render: { pivot_space: "frame", scale: 3, ground_width_px: 96, footprint: { w: 2, h: 3 }, crop: { x: 1, y: 1, w: 8, h: 8 }, mode: "crop" },
	})
	assert.equal(custom.pivotSpace, "frame")
	assert.equal(custom.scale, 3)
	assert.equal(custom.groundWidthPx, 96)
	assert.deepEqual(custom.footprint, { w: 2, h: 3 })
	assert.deepEqual(custom.crop, { x: 1, y: 1, w: 8, h: 8 })
})

// ---- 预览几何 ----------------------------------------------------------------

test("spritePosition 百分比定位：单帧固定 0%，越界收敛", () => {
	assert.equal(spritePosition(0, 1), "0%")
	assert.equal(spritePosition(0, 4), "0%")
	assert.equal(spritePosition(3, 4), "100%")
	assert.equal(spritePosition(5, 4), "100%") // 收敛到最后一帧
	assert.equal(spritePosition(1, 4), `${(1 / 3) * 100}%`)
	assert.equal(spritePosition(-1, 4), "0%")
})

test("buildingFrameStyle 输出四向雪碧图样式", () => {
	const zero = buildingFrameStyle(0)
	assert.equal(zero.backgroundSize, "400% 100%")
	assert.equal(zero.backgroundPosition, "0% 0%")
	assert.equal(zero.backgroundRepeat, "no-repeat")
	assert.equal(buildingFrameStyle(9).backgroundPosition, "100% 0%") // 方向收敛到 3
	assert.equal(buildingFrameStyle(2).backgroundPosition, `${(2 / 3) * 100}% 0%`)
})

test("frameGrid 计算角色帧格，未知或不整除返回 null", () => {
	const sheet = { width: 256, height: 128, animation: { frame_width: 64, frame_height: 64 } }
	assert.deepEqual(frameGrid(sheet), { cols: 4, rows: 2, frameWidth: 64, frameHeight: 64 })
	assert.equal(frameGrid({ width: 200, height: 128, animation: { frame_width: 64, frame_height: 64 } }), null)
	assert.equal(frameGrid({ width: 256, height: 128 }), null) // 无 animation
	assert.equal(frameGrid({ width: 0, height: 0, animation: { frame_width: 64, frame_height: 64 } }), null)
})

test("characterFrameStyle 单帧定位，无帧格时退化为整图", () => {
	const sheet = { width: 256, height: 128, animation: { frame_width: 64, frame_height: 64 } }
	const frame = characterFrameStyle(sheet, 1, 1)
	assert.equal(frame.backgroundSize, "400% 200%")
	assert.equal(frame.backgroundPosition, `${(1 / 3) * 100}% 100%`)
	const fallback = characterFrameStyle({ width: 0, height: 0 }, 0, 0)
	assert.equal(fallback.backgroundSize, "100% 100%")
	assert.equal(fallback.backgroundPosition, "0% 0%")
})

test("footprintAfterRotation 奇数旋转交换宽高", () => {
	const footprint = { w: 3, h: 1 }
	assert.deepEqual(footprintAfterRotation(footprint, 0), { w: 3, h: 1 })
	assert.deepEqual(footprintAfterRotation(footprint, 2), { w: 3, h: 1 })
	assert.deepEqual(footprintAfterRotation(footprint, 1), { w: 1, h: 3 })
	assert.deepEqual(footprintAfterRotation(footprint, 3), { w: 1, h: 3 })
	assert.deepEqual(footprintAfterRotation(footprint, 5), { w: 1, h: 3 }) // 5 % 4 = 1
})

// ---- 上传合并与预检 ----------------------------------------------------------

test("mergeAfterUpload 保留表单编辑，采纳服务端字节元数据", () => {
	const form = { ...baseAsset(), name: "改名中", tags: ["新"], render: { scale: 2 } }
	const serverAsset = {
		...baseAsset(),
		name: "旧名", // 服务端旧基线不应覆盖表单编辑
		sha256: A,
		bytes: 1024,
		width: 256,
		height: 64,
	}
	const merged = mergeAfterUpload(form, serverAsset)
	assert.equal(merged.name, "改名中")
	assert.deepEqual(merged.tags, ["新"])
	assert.equal(merged.render.scale, 2)
	assert.equal(merged.sha256, A)
	assert.equal(merged.bytes, 1024)
	assert.equal(merged.width, 256)
	assert.equal(merged.height, 64)
})

test("formatBytes 人类可读输出", () => {
	assert.equal(formatBytes(1023), "1023 B")
	assert.equal(formatBytes(2048), "2.0 KB")
	assert.equal(formatBytes(1024 * 1024 + 512 * 1024), "1.50 MB")
	assert.equal(formatBytes(-1), "")
})

function fakeFile({ type = "image/png", size = 100 } = {}) {
	return { type, size }
}

test("precheckUpload 拦截类型/大小/尺寸问题", () => {
	const ok = { file: fakeFile(), width: 64, height: 64, descriptor: baseAsset() }
	assert.equal(precheckUpload(ok), null)

	assert.equal(precheckUpload({ ...ok, file: fakeFile({ type: "image/bmp" }) }).path, "file.type")
	assert.equal(precheckUpload({ ...ok, file: fakeFile({ type: "" }) }).path, "file.type")
	assert.equal(precheckUpload({ ...ok, file: fakeFile({ size: 0 }) }).path, "file.size")
	assert.equal(precheckUpload({ ...ok, file: fakeFile({ size: 33 * 1024 * 1024 }) }).path, "file.size")
	assert.equal(precheckUpload({ ...ok, width: 0, height: 64 }).path, "file")
	assert.equal(precheckUpload({ ...ok, width: 8193, height: 64 }).path, "width")
})

test("precheckUpload 对 building 检查 4:1，对 character 检查帧格整除", () => {
	const tower = { id: "tower-01", kind: "building", name: "塔", image: "a.png" }
	assert.equal(precheckUpload({ file: fakeFile(), width: 256, height: 64, descriptor: tower }), null)
	assert.equal(precheckUpload({ file: fakeFile(), width: 100, height: 64, descriptor: tower }).path, "width")

	const hero = { id: "hero-01", kind: "character", name: "勇者", image: "a.png", animation: { frame_width: 64, frame_height: 64 } }
	assert.equal(precheckUpload({ file: fakeFile(), width: 256, height: 128, descriptor: hero }), null)
	assert.equal(precheckUpload({ file: fakeFile(), width: 200, height: 128, descriptor: hero }).path, "animation.frame_width")
	assert.equal(precheckUpload({ file: fakeFile(), width: 256, height: 100, descriptor: hero }).path, "animation.frame_height")
})

// ---- 动作帧（animation.actions）----

import {
	ACTION_FPS_DEFAULT,
	ACTION_FPS_MAX,
	ACTION_FPS_MIN,
	ACTION_POSE_LABELS,
	UNIT_ACTION_POSES,
	animationActionsFromForm,
	animationActionsToForm,
	normalizeAnimationActions,
	parseActionFrames,
	validateAnimationActions,
} from "./descriptor.mjs"

const VALID_ANIMATION = {
	frame_width: 64,
	frame_height: 64,
	actions: {
		idle: { frames: [0, 1, 2, 3], fps: 6 },
		attack: { frames: [8, 9, 10, 11] },
	},
}

test("validateAnimationActions 接受合法声明、跳过缺省与空", () => {
	assert.equal(validateAnimationActions(VALID_ANIMATION, 16), null)
	assert.equal(validateAnimationActions(undefined, 16), null)
	assert.equal(validateAnimationActions({ frame_width: 64 }, 16), null)
	assert.equal(validateAnimationActions({ actions: null }, 16), null)
	assert.equal(validateAnimationActions({ actions: {} }, 16), null)
})

test("validateAnimationActions 拒绝未知动作、坏结构与非法帧索引", () => {
	assert.equal(validateAnimationActions({ actions: { jump: { frames: [0] } } }, 4).path, "animation.actions.jump")
	assert.equal(validateAnimationActions({ actions: "x" }, 4).error, "animation.actions 必须是对象")
	assert.equal(validateAnimationActions({ actions: { idle: "x" } }, 4).path, "animation.actions.idle")
	assert.equal(validateAnimationActions({ actions: { idle: { frames: [] } } }, 4).path, "animation.actions.idle.frames")
	assert.equal(validateAnimationActions({ actions: { idle: { frames: [0, 4] } } }, 4).path, "animation.actions.idle.frames")
	assert.equal(validateAnimationActions({ actions: { idle: { frames: [0.5] } } }, 4).path, "animation.actions.idle.frames")
	assert.equal(validateAnimationActions({ actions: { idle: { frames: [1, 1] } } }, 4).path, "animation.actions.idle.frames")
})

test("validateAnimationActions 校验 fps 范围（边界值合法）", () => {
	assert.equal(validateAnimationActions({ actions: { idle: { frames: [0], fps: ACTION_FPS_MIN } } }, 4), null)
	assert.equal(validateAnimationActions({ actions: { idle: { frames: [0], fps: ACTION_FPS_MAX } } }, 4), null)
	const low = validateAnimationActions({ actions: { idle: { frames: [0], fps: ACTION_FPS_MIN - 0.1 } } }, 4)
	assert.equal(low.path, "animation.actions.idle.fps")
	const high = validateAnimationActions({ actions: { idle: { frames: [0], fps: ACTION_FPS_MAX + 1 } } }, 4)
	assert.equal(high.path, "animation.actions.idle.fps")
	const nan = validateAnimationActions({ actions: { idle: { frames: [0], fps: Number.NaN } } }, 4)
	assert.equal(nan.path, "animation.actions.idle.fps")
})

test("validateAnimationActions 支持帧数未知时仅查结构（Infinity）", () => {
	assert.equal(validateAnimationActions({ actions: { idle: { frames: [999999] } } }, Infinity), null)
	assert.equal(validateAnimationActions({ actions: { idle: { frames: [1, 1] } } }, Infinity).path, "animation.actions.idle.frames")
})

test("parseActionFrames 解析逗号/中文逗号/空格分隔，空白视为无声明", () => {
	assert.deepEqual(parseActionFrames("  "), { frames: null })
	assert.deepEqual(parseActionFrames("0,1,2"), { frames: [0, 1, 2] })
	assert.deepEqual(parseActionFrames("0，1 2"), { frames: [0, 1, 2] })
	assert.ok(parseActionFrames("0,x").error.includes("无法解析"))
	assert.ok(parseActionFrames("-1").error.includes("无法解析"))
})

test("animationActionsToForm 五动作全量回填，未声明动作给空文本与缺省 fps", () => {
	const form = animationActionsToForm(VALID_ANIMATION)
	assert.deepEqual(Object.keys(form).sort(), [...UNIT_ACTION_POSES].sort())
	assert.equal(form.idle.framesText, "0,1,2,3")
	assert.equal(form.idle.fps, 6)
	assert.equal(form.attack.framesText, "8,9,10,11")
	// attack 未声明 fps → 读回缺省 8（对齐 Godot 端默认值）
	assert.equal(form.attack.fps, ACTION_FPS_DEFAULT)
	assert.equal(form.run.framesText, "")
	assert.equal(form.run.fps, ACTION_FPS_DEFAULT)
	assert.equal(animationActionsToForm(undefined).idle.framesText, "")
})

test("animationActionsFromForm 往返保留声明并补全缺省 fps；全空删除 actions 键", () => {
	const form = animationActionsToForm(VALID_ANIMATION)
	const result = animationActionsFromForm(form, 16)
	assert.deepEqual(result.actions, {
		idle: { frames: [0, 1, 2, 3], fps: 6 },
		attack: { frames: [8, 9, 10, 11], fps: ACTION_FPS_DEFAULT },
	})

	const empty = animationActionsToForm(undefined)
	assert.equal(animationActionsFromForm(empty, 16).actions, undefined)
	// JSON 序列化省略 undefined → 描述符不携带 actions 键
	assert.equal(JSON.stringify({ animation: { frame_width: 64, actions: animationActionsFromForm(empty, 16).actions } }), JSON.stringify({ animation: { frame_width: 64 } }))
})

test("animationActionsFromForm 报告越界、重复与 fps 越界并带 path", () => {
	const base = animationActionsToForm(VALID_ANIMATION)
	const outOfRange = { ...base, idle: { framesText: "0,16", fps: 6 } }
	assert.equal(animationActionsFromForm(outOfRange, 16).path, "animation.actions.idle.frames")
	const dup = { ...base, idle: { framesText: "0,0", fps: 6 } }
	assert.equal(animationActionsFromForm(dup, 16).path, "animation.actions.idle.frames")
	const badFps = { ...base, idle: { framesText: "0", fps: 99 } }
	assert.equal(animationActionsFromForm(badFps, 16).path, "animation.actions.idle.fps")
	const garbage = { ...base, idle: { framesText: "0,,x", fps: 6 } }
	assert.equal(animationActionsFromForm(garbage, 16).path, "animation.actions.idle.frames")
})

test("normalizeAnimationActions 宽松消费：非法组丢弃、未知 pose 忽略、fps 钳制", () => {
	const out = normalizeAnimationActions(
		{
			actions: {
				idle: { frames: [0, 1], fps: 99 },
				run: { frames: [0, 0] },
				attack: { frames: [0, 99] },
				hurt: { frames: [] },
				downed: { frames: [3] },
				jump: { frames: [0] },
				bad: "x",
			},
		},
		4,
	)
	assert.deepEqual(Object.keys(out).sort(), ["downed", "idle"])
	assert.equal(out.idle.fps, ACTION_FPS_MAX)
	assert.deepEqual(normalizeAnimationActions(undefined, 4), {})
	assert.equal(normalizeAnimationActions({ actions: { idle: { frames: [0], fps: "x" } } }, 4).idle.fps, ACTION_FPS_DEFAULT)
})

test("validateAnimationActions 与 normalizeAnimationActions 对同一声明达成一致（发布=输入）", () => {
	// 创作端校验通过 → 宽松端原样保留（缺省 fps 双端都补 8）
	const strictOk = validateAnimationActions(VALID_ANIMATION, 16) === null
	const loose = normalizeAnimationActions(VALID_ANIMATION, 16)
	assert.ok(strictOk)
	assert.deepEqual(loose, {
		idle: { frames: [0, 1, 2, 3], fps: 6 },
		attack: { frames: [8, 9, 10, 11], fps: ACTION_FPS_DEFAULT },
	})
	assert.equal(ACTION_POSE_LABELS.idle, "待机")
})
