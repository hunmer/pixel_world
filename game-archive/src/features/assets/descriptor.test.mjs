// descriptor.test.mjs — 素材描述符纯函数测试（node --test）。
// 覆盖：校验规则镜像服务端（server/assets.mjs）、默认描述符、预览几何
// （建筑四向帧 / 角色帧格 / 占地旋转）、上传合并与预检。
import test from "node:test"
import assert from "node:assert/strict"

import {
	ASSET_KINDS,
	CREATABLE_ASSET_KINDS,
	bgmMediaPath,
	KIND_LABELS,
	AUDIO_TYPES,
	TEXT_CATEGORIES,
	buildingFrameStyle,
	characterFrameStyle,
	defaultDescriptor,
	effectiveRender,
	footprintAfterRotation,
	formatBytes,
	frameGrid,
	dialoguesFromForm,
	dialoguesToForm,
	isTextFile,
	mergeAfterUpload,
	mergeProfileAfterUpload,
	parseProfileSlotId,
	precheckProfileUpload,
	precheckUpload,
	profileEntryOf,
	profileSlotId,
	spritePosition,
	slugifyAssetId,
	textContentType,
	unwrapPixelEffectImport,
	validateAssetDescriptor,
	validateAssetId,
	validateProfile,
	validateProfileDialogues,
} from "./descriptor.mjs"
import { GENERATION_KINDS } from "./generationsClient.mjs"
import { builtinMediaFileUrl } from "./mediaApi.mjs"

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

test("validateAssetDescriptor 接受可新建类型的最小合法描述符", () => {
	for (const kind of CREATABLE_ASSET_KINDS) {
		const descriptor = defaultDescriptor({ id: `${kind}-01`, kind, name: KIND_LABELS[kind], image: `${kind}-01.png` })
		assert.equal(validateAssetDescriptor(descriptor), null, kind)
	}
	// 文本素材可省略 image：描述符只是元数据，字节在「内容」tab 上传
	assert.equal(validateAssetDescriptor(defaultDescriptor({ id: "script-01", kind: "text", name: "剧本" })), null)
})

test("内置 BGM 可筛选、试听和修改名称标签，不开放创建、生成或替换", () => {
	const track = {
		id: "bgm_menu_title", kind: "bgm", name: "标题音乐", tags: ["菜单"],
		image: "res://assets/audio/bgm/bgm_menu_title.mp3", sha256: A, bytes: 123456, width: 0, height: 0,
	}
	assert.ok(ASSET_KINDS.includes("bgm"))
	assert.ok(!CREATABLE_ASSET_KINDS.includes("bgm"))
	assert.ok(!GENERATION_KINDS.includes("bgm"))
	assert.equal(validateAssetDescriptor(track), null)
	assert.equal(bgmMediaPath(track), "audio/bgm/bgm_menu_title.mp3")
	assert.equal(builtinMediaFileUrl("demo", bgmMediaPath(track), track.sha256),
		"/api/v1/projects/demo/media/file/audio%2Fbgm%2Fbgm_menu_title.mp3?v=aaaaaaaaaaaa")
	assert.equal(bgmMediaPath({ ...track, id: "other" }), null)
	assert.equal(bgmMediaPath({ ...track, kind: "plant" }), null)
	assert.equal(precheckUpload({ descriptor: track, file: { type: "image/png", size: 100 }, width: 1, height: 1 }).path, "kind")
	for (const [key, value] of Object.entries({
		image: "res://assets/audio/bgm/other.mp3", sha256: "", bytes: 0, width: 1, height: undefined,
		render: {}, animation: {}, profile: {}, normal_map: {}, category: "script", weapon: {},
	})) {
		assert.equal(validateAssetDescriptor({ ...track, [key]: value })?.path, key)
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

test("text 校验 category 必填与 image 可空，禁止渲染字段", () => {
	const script = (overrides = {}) => ({
		id: "script-01",
		kind: "text",
		name: "开场剧本",
		category: "script",
		...overrides,
	})
	assert.equal(validateAssetDescriptor(script()), null)
	assert.equal(validateAssetDescriptor(script({ category: "setting" })), null)
	assert.equal(validateAssetDescriptor(script({ category: "intro" })).path, "category")
	assert.equal(validateAssetDescriptor(script({ category: undefined })).path, "category")
	assert.equal(validateAssetDescriptor(script({ image: undefined })), null) // 缺省与空串等价
	assert.equal(validateAssetDescriptor(script({ image: "" })), null)
	assert.equal(validateAssetDescriptor(script({ image: "script-01.md" })), null)
	assert.equal(validateAssetDescriptor(script({ image: 42 })).path, "image")
	// 文本无渲染语义：render / animation / profile 禁止，尺寸必须未知
	assert.equal(validateAssetDescriptor(script({ render: { scale: 2 } })).path, "render")
	assert.equal(validateAssetDescriptor(script({ animation: { frame_width: 64, frame_height: 64 } })).path, "animation")
	assert.equal(validateAssetDescriptor(script({ profile: {} })).path, "profile")
	assert.equal(validateAssetDescriptor(script({ width: 64, height: 64 })).path, "width")
	// 字节上限：text 1 MiB（其余 kind 32 MiB）——边界值镜像服务端
	assert.equal(validateAssetDescriptor(script({ bytes: 1024 * 1024 })), null)
	assert.equal(validateAssetDescriptor(script({ bytes: 1024 * 1024 + 1 })).path, "bytes")
	// 非 text 素材携带 category 报错
	assert.equal(validateAssetDescriptor({ ...baseAsset(), category: "script" }).path, "category")
})

test("textContentType 与 isTextFile 判定 MIME 与扩展名", () => {
	assert.equal(textContentType({ type: "text/plain", name: "a" }), "text/plain")
	assert.equal(textContentType({ type: "text/markdown" }), "text/markdown")
	assert.equal(textContentType({ type: "", name: "b.md" }), "text/markdown")
	assert.equal(textContentType({ type: "", name: "b.MARKDOWN" }), "text/markdown")
	assert.equal(textContentType({ type: "", name: "c.txt" }), "text/plain")
	assert.equal(textContentType({ type: "", name: "d.docx" }), null)
	assert.equal(textContentType({ type: "image/png", name: "e.png" }), null)
	assert.equal(isTextFile({ type: "text/plain" }), true)
	assert.equal(isTextFile({ type: "image/png" }), false)
	assert.equal(isTextFile({ type: "", name: "f.md" }), true)
	assert.deepEqual(TEXT_CATEGORIES, ["script", "setting"])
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

	// 文本素材：category 预置 script，未提供 image 时不写入键
	const script = defaultDescriptor({ id: "script-01", kind: "text", name: "剧本" })
	assert.equal(script.category, "script")
	assert.equal("image" in script, false)
	assert.equal(script.render, undefined)
	assert.equal(defaultDescriptor({ id: "doc-01", kind: "text", name: "设定", category: "setting" }).category, "setting")
	assert.equal(defaultDescriptor({ id: "doc-02", kind: "text", name: "设定", category: "bad" }).category, "script") // 非法回退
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

test("mergeAfterUpload 对 text 素材尺寸归零", () => {
	const form = { id: "script-01", kind: "text", name: "改名中", category: "script", tags: ["新"] }
	const serverAsset = {
		id: "script-01",
		kind: "text",
		name: "旧名",
		category: "script",
		sha256: A,
		bytes: 2048,
		width: 0,
		height: 0,
		image: "",
	}
	const merged = mergeAfterUpload(form, serverAsset)
	assert.equal(merged.name, "改名中")
	assert.deepEqual(merged.tags, ["新"])
	assert.equal(merged.sha256, A)
	assert.equal(merged.bytes, 2048)
	assert.equal(merged.width, 0)
	assert.equal(merged.height, 0)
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

test("precheckUpload 对 text 走文本分支：类型/大小检查，跳过尺寸与帧格", () => {
	const script = { id: "script-01", kind: "text", name: "剧本", category: "script" }
	const textFile = (overrides = {}) => ({ type: "text/plain", size: 512, ...overrides })
	assert.equal(precheckUpload({ file: textFile(), width: 0, height: 0, descriptor: script }), null)
	assert.equal(precheckUpload({ file: textFile({ type: "", name: "script.md" }), width: 0, height: 0, descriptor: script }), null) // 扩展名兜底
	assert.equal(precheckUpload({ file: textFile({ type: "image/png" }), width: 0, height: 0, descriptor: script }).path, "file.type")
	assert.equal(precheckUpload({ file: textFile({ type: "", name: "script.docx" }), width: 0, height: 0, descriptor: script }).path, "file.type")
	assert.equal(precheckUpload({ file: textFile({ size: 0 }), width: 0, height: 0, descriptor: script }).path, "file.size")
	assert.equal(precheckUpload({ file: textFile({ size: 1024 * 1024 }), width: 0, height: 0, descriptor: script }), null) // 1 MiB 边界合法
	assert.equal(precheckUpload({ file: textFile({ size: 1024 * 1024 + 1 }), width: 0, height: 0, descriptor: script }).path, "file.size")
	// 非文本素材传文本文件：仍按图片分支报类型错误
	assert.equal(precheckUpload({ file: textFile({ type: "text/plain", name: "a.txt" }), width: 64, height: 64, descriptor: baseAsset() }).path, "file.type")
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

// ---- 角色档案（profile：头像 / 表情集 / 语音集） ------------------------------

function baseCharacter(overrides = {}) {
	return baseAsset({
		id: "hero-01",
		kind: "character",
		animation: { frame_width: 32, frame_height: 32 },
		...overrides,
	})
}

test("validateProfile 接受完整档案并拒绝可定位的错误", () => {
	const ok = baseCharacter({
		profile: {
			avatar: { sha256: A, bytes: 12, width: 96, height: 96, label: "头像" },
			turnaround: { sha256: A, bytes: 40, width: 1024, height: 576, label: "三视图" },
			expressions: { smile: { sha256: A, bytes: 8, width: 64, height: 64, label: "微笑" } },
			voices: { hello: { sha256: A, bytes: 20, mime: "audio/mpeg", label: "问候" } },
		},
	})
	assert.equal(validateProfile(ok), null)
	assert.equal(validateAssetDescriptor(ok), null)

	const cases = [
		[baseCharacter({ profile: { avatar: [] } }), "profile.avatar"],
		[baseCharacter({ profile: { avatar: { sha256: "ABC" } } }), "profile.avatar.sha256"],
		[baseCharacter({ profile: { avatar: { sha256: A, bytes: 20, width: 64 } } }), "profile.avatar.width"],
		[baseCharacter({ profile: { avatar: { sha256: A, width: 64, height: 64, label: "标".repeat(65) } } }), "profile.avatar.label"],
		[baseCharacter({ profile: { expressions: { "Bad-Key": { sha256: A } } } }), "profile.expressions.Bad-Key"],
		[baseCharacter({ profile: { voices: { hi: { sha256: A, mime: "audio/flac" } } } }), "profile.voices.hi.mime"],
		[baseCharacter({ profile: { voices: { hi: { sha256: A, mime: "text/html" } } } }), "profile.voices.hi.mime"],
		[baseCharacter({ profile: { avatar: { sha256: A, mime: "audio/mpeg" } } }), "profile.avatar.mime"],
		[baseCharacter({ profile: { turnaround: [] } }), "profile.turnaround"],
		[baseCharacter({ profile: { turnaround: { sha256: "ABC" } } }), "profile.turnaround.sha256"],
		[baseCharacter({ profile: { turnaround: { sha256: A, bytes: 40, width: 1024 } } }), "profile.turnaround.width"],
		[baseCharacter({ profile: { turnaround: { sha256: A, mime: "audio/mpeg" } } }), "profile.turnaround.mime"],
		[baseCharacter({ profile: { voices: { hi: { sha256: A, width: 32, height: 32 } } } }), "profile.voices.hi.width"],
	]
	for (const [descriptor, path] of cases) {
		const error = validateAssetDescriptor(descriptor)
		assert.ok(error, path)
		assert.equal(error.path, path)
	}

	// 空 sha256 = 待上传占位，合法
	assert.equal(
		validateProfile(baseCharacter({ profile: { expressions: { pending: { sha256: "", bytes: 0 } } } })),
		null,
	)
	// 非 character 不校验 profile（kind 门在 validateAssetDescriptor）
	assert.equal(validateAssetDescriptor(baseAsset({ profile: { avatar: [] } })), null)
})

test("档案条目数上限：expressions / voices 各 64 条", () => {
	const expressions = {}
	for (let index = 0; index < 64; index += 1) expressions[`pose${index}`] = { sha256: A, bytes: 1 }
	assert.equal(validateProfile(baseCharacter({ profile: { expressions } })), null)
	expressions.extra = { sha256: A, bytes: 1 }
	assert.equal(validateProfile(baseCharacter({ profile: { expressions } }))?.path, "profile.expressions")
})

test("precheckProfileUpload：图片分支与音频分支", () => {
	const image = { type: "image/png", size: 1024 }
	assert.equal(precheckProfileUpload({ file: image, width: 96, height: 96 }), null)
	// 无建筑四向与帧格整除约束：任意尺寸通过
	assert.equal(precheckProfileUpload({ file: image, width: 100, height: 37 }), null)
	assert.equal(precheckProfileUpload({ file: { type: "image/png", size: 1024 } }).path, "file")
	assert.equal(precheckProfileUpload({ file: { type: "image/bmp", size: 1024 }, width: 4, height: 4 }).path, "file.type")
	assert.equal(precheckProfileUpload({ file: image, width: 8193, height: 64 }).path, "width")

	const audio = { type: "audio/mpeg", size: 2048 }
	assert.equal(precheckProfileUpload({ file: audio, audio: true }), null)
	assert.equal(precheckProfileUpload({ file: { type: "audio/flac", size: 2048 }, audio: true }).path, "file.type")
	assert.equal(precheckProfileUpload({ file: { type: "audio/ogg", size: AUDIO_TYPES.length }, audio: true }), null)
	assert.equal(precheckProfileUpload({ file: { type: "audio/mpeg", size: 0 }, audio: true }).path, "file.size")
})

test("档案槽位序列化：profileSlotId 与 parseProfileSlotId 互逆", () => {
	assert.equal(profileSlotId("avatar"), "avatar")
	assert.equal(profileSlotId("turnaround"), "turnaround")
	assert.equal(profileSlotId("expression", "smile"), "expression/smile")
	assert.equal(profileSlotId("voice", "hello"), "voice/hello")
	assert.equal(profileSlotId("other"), null)
	assert.deepEqual(parseProfileSlotId("avatar"), { slotKind: "avatar", key: null })
	assert.deepEqual(parseProfileSlotId("turnaround"), { slotKind: "turnaround", key: null })
	assert.deepEqual(parseProfileSlotId("expression/smile"), { slotKind: "expression", key: "smile" })
	assert.deepEqual(parseProfileSlotId("voice/hello"), { slotKind: "voice", key: "hello" })
	assert.equal(parseProfileSlotId("avatar/blob"), null)
	assert.equal(parseProfileSlotId("expressions/smile"), null)
	assert.equal(parseProfileSlotId("expression/"), null)
	assert.equal(parseProfileSlotId("smile"), null)
	assert.equal(parseProfileSlotId(""), null)

	for (const slotId of ["avatar", "turnaround", "expression/smile", "voice/hello"]) {
		const parsed = parseProfileSlotId(slotId)
		assert.equal(profileSlotId(parsed.slotKind, parsed.key), slotId)
	}
})

test("mergeProfileAfterUpload 保留表单编辑，采纳服务端字节元数据", () => {
	const form = baseCharacter({
		profile: {
			avatar: { label: "本地改过", image: "a.png" },
			expressions: { smile: { label: "微笑" }, think: { label: "思考" } },
		},
	})
	const serverAsset = baseCharacter({
		profile: {
			avatar: { sha256: "b".repeat(64), bytes: 99, width: 128, height: 128 },
			expressions: { smile: { sha256: "c".repeat(64), bytes: 7, width: 64, height: 64, label: "服务端旧值" } },
		},
	})
	const merged = mergeProfileAfterUpload(form, serverAsset, "avatar", null)
	assert.equal(merged.profile.avatar.label, "本地改过")
	assert.equal(merged.profile.avatar.image, "a.png")
	assert.equal(merged.profile.avatar.sha256, "b".repeat(64))
	assert.equal(merged.profile.avatar.width, 128)

	const mergedExpression = mergeProfileAfterUpload(merged, serverAsset, "expression", "smile")
	assert.equal(mergedExpression.profile.expressions.smile.label, "微笑")
	assert.equal(mergedExpression.profile.expressions.smile.sha256, "c".repeat(64))
	assert.equal(mergedExpression.profile.expressions.think.label, "思考")
	assert.ok(!("think" in serverAsset.profile.expressions))
	assert.equal(mergedExpression.profile.expressions.smile.label, "微笑")

	const voiceForm = baseCharacter({ profile: { voices: { hello: { label: "问候" } } } })
	const voiceServer = baseCharacter({ profile: { voices: { hello: { sha256: "d".repeat(64), bytes: 5, mime: "audio/wav" } } } })
	const mergedVoice = mergeProfileAfterUpload(voiceForm, voiceServer, "voice", "hello")
	assert.equal(mergedVoice.profile.voices.hello.mime, "audio/wav")
	assert.equal(mergedVoice.profile.voices.hello.label, "问候")
	assert.ok(!("width" in mergedVoice.profile.voices.hello))

	// 服务端无该条目 → 原样返回
	assert.equal(mergeProfileAfterUpload(form, baseCharacter(), "voice", "absent"), form)
})

test("profileEntryOf 按槽位读取条目", () => {
	const descriptor = baseCharacter({
		profile: {
			avatar: { sha256: A },
			expressions: { smile: { sha256: A } },
			voices: { hello: { sha256: A } },
		},
	})
	assert.equal(profileEntryOf(descriptor, "avatar", null).sha256, A)
	assert.equal(profileEntryOf(descriptor, "expression", "smile").sha256, A)
	assert.equal(profileEntryOf(descriptor, "voice", "hello").sha256, A)
	assert.equal(profileEntryOf(descriptor, "expression", "absent"), undefined)
	assert.equal(profileEntryOf(baseCharacter(), "avatar", null), undefined)
})

// ---- 角色档案对话组（profile.dialogues：NPC 气泡对话） --------------------------

const guardDialogues = [
	{
		id: "welcome",
		name: "招呼",
		conditions: [
			{ type: "level", value: "ch01" },
			{ type: "map", value: "test_town" },
		],
		messages: [
			{ senderId: "", text: "早安，商人！" },
			{ senderId: "merchant", text: "早安，守卫！" },
		],
	},
	{ id: "idle", name: "闲谈", conditions: [], messages: [{ senderId: "", text: "今天天气不错。" }] },
]

test("validateProfileDialogues 接受守卫两组对话并拦截非法数据", () => {
	assert.equal(validateAssetDescriptor(baseCharacter({ profile: { dialogues: guardDialogues } })), null)
	// 旧档案（无 dialogues / 空 profile / 无 profile）均无损。
	assert.equal(validateAssetDescriptor(baseCharacter({ profile: {} })), null)
	assert.equal(validateAssetDescriptor(baseCharacter()), null)
	assert.equal(validateProfileDialogues(undefined), null)
	assert.equal(validateProfileDialogues(null), null)

	assert.equal(validateProfileDialogues("x")?.path, "profile.dialogues")
	assert.equal(
		validateProfileDialogues([guardDialogues[0], { ...guardDialogues[1], id: "welcome" }])?.path,
		"profile.dialogues[1].id",
	)
	assert.equal(validateProfileDialogues([{ ...guardDialogues[0], id: 42 }])?.path, "profile.dialogues[0].id")
	assert.equal(validateProfileDialogues([{ ...guardDialogues[0], name: "  " }])?.path, "profile.dialogues[0].name")
	assert.equal(
		validateProfileDialogues([{ ...guardDialogues[0], conditions: "warm" }])?.path,
		"profile.dialogues[0].conditions",
	)
	assert.equal(
		validateProfileDialogues([{ ...guardDialogues[0], conditions: [{ type: "mood", value: "happy" }] }])?.path,
		"profile.dialogues[0].conditions[0].type",
	)
	assert.equal(
		validateProfileDialogues([{ ...guardDialogues[0], conditions: [{ type: "level", value: "  " }] }])?.path,
		"profile.dialogues[0].conditions[0].value",
	)
	assert.equal(
		validateProfileDialogues([{ ...guardDialogues[0], messages: [{ senderId: "", text: "  " }] }])?.path,
		"profile.dialogues[0].messages[0].text",
	)
	assert.equal(
		validateProfileDialogues([{ ...guardDialogues[0], messages: [{ senderId: "Bad Key", text: "早" }] }])?.path,
		"profile.dialogues[0].messages[0].senderId",
	)
	assert.equal(validateProfileDialogues([{ ...guardDialogues[0], messages: [] }])?.path, "profile.dialogues[0].messages")
})

test("对话组表单往返：toForm 防御归一、fromForm 校验与空数组删键", () => {
	const form = dialoguesToForm(guardDialogues)
	assert.deepEqual(form, guardDialogues)
	const roundtrip = dialoguesFromForm(form)
	assert.equal(roundtrip.error, undefined)
	assert.deepEqual(roundtrip.dialogues, guardDialogues)

	// 空数组 → dialogues undefined（编辑器删最后一组时省略该键）。
	const emptied = dialoguesFromForm([])
	assert.equal(emptied.error, undefined)
	assert.equal(emptied.dialogues, undefined)

	// 非法表单：fromForm 带错误与 path 返回（保存拦截与 validateProfileDialogues 同规则）。
	const invalid = dialoguesFromForm([
		{ id: "welcome", name: "招呼", conditions: [], messages: [{ senderId: "", text: "" }] },
	])
	assert.equal(invalid.error !== undefined, true)
	assert.equal(invalid.path, "profile.dialogues[0].messages[0].text")

	// 缺字段防御归一：senderId 缺省 ""（本人）、conditions 缺省 []、未知 type 回落 level。
	assert.deepEqual(dialoguesToForm([{ id: "welcome", messages: [{ text: "早" }] }]), [
		{ id: "welcome", name: "", conditions: [], messages: [{ senderId: "", text: "早" }] },
	])
	assert.deepEqual(dialoguesToForm([{ id: "welcome", name: "x", messages: [{ text: "早" }], conditions: [{ type: "mood", value: "y" }] }]), [
		{
			id: "welcome",
			name: "x",
			conditions: [{ type: "level", value: "y" }],
			messages: [{ senderId: "", text: "早" }],
		},
	])
})

// ---- 特效 / 技能（纯描述符素材）----------------------------------------------

/** 最小 PNG：签名 + IHDR（宽高正确，CRC 置零 —— shared 校验只探测头部）。 */
function pngHeaderBytes(width, height) {
	const bytes = new Uint8Array(33)
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
	const view = new DataView(bytes.buffer)
	view.setUint32(8, 13)
	bytes.set([0x49, 0x48, 0x44, 0x52], 12) // "IHDR"
	view.setUint32(16, width)
	view.setUint32(20, height)
	bytes[24] = 8 // bit depth
	bytes[25] = 6 // color type RGBA
	return bytes
}

/** 最小 GIF：GIF89a 签名 + 逻辑屏幕宽高（小端）。 */
function gifHeaderBytes(width, height) {
	const bytes = new Uint8Array(10)
	bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0)
	bytes[6] = width & 0xff
	bytes[7] = (width >> 8) & 0xff
	bytes[8] = height & 0xff
	bytes[9] = (height >> 8) & 0xff
	return bytes
}

const toBase64 = (bytes) => Buffer.from(bytes).toString("base64")

function validEffectPayload() {
	return {
		version: 1,
		frameWidth: 4,
		frameHeight: 4,
		columns: 2,
		frameCount: 4,
		fps: 12,
		pivotX: 2,
		pivotY: 4,
		pngBase64: toBase64(pngHeaderBytes(8, 8)),
		gifBase64: toBase64(gifHeaderBytes(8, 8)),
		source: "fx/slash",
	}
}

test("素材分类收录特效与技能（可新建 + 可筛选）", () => {
	assert.equal(CREATABLE_ASSET_KINDS.includes("effect"), true)
	assert.equal(CREATABLE_ASSET_KINDS.includes("skill"), true)
	assert.equal(ASSET_KINDS.includes("effect"), true)
	assert.equal(ASSET_KINDS.includes("skill"), true)
	assert.equal(KIND_LABELS.effect, "特效")
	assert.equal(KIND_LABELS.skill, "技能")
})

test("特效描述符：完整载荷与草稿（省略 effect）均合法", () => {
	assert.equal(validateAssetDescriptor({ id: "fx-slash", kind: "effect", name: "挥砍", effect: validEffectPayload() }), null)
	assert.equal(validateAssetDescriptor({ id: "fx-slash", kind: "effect", name: "挥砍" }), null)
})

test("特效描述符：载荷字段错误经 shared 校验回报（path=effect）", () => {
	const payload = { ...validEffectPayload(), fps: 0 }
	const error = validateAssetDescriptor({ id: "fx-slash", kind: "effect", name: "挥砍", effect: payload })
	assert.equal(error?.path, "effect")
	assert.equal(error?.error.includes("fps"), true)
})

test("特效描述符：atlas 实际尺寸与布局不一致被拒", () => {
	const payload = { ...validEffectPayload(), pngBase64: toBase64(pngHeaderBytes(16, 4)) }
	const error = validateAssetDescriptor({ id: "fx-slash", kind: "effect", name: "挥砍", effect: payload })
	assert.equal(error?.path, "effect")
	assert.equal(error?.error.includes("不一致"), true)
})

test("特效描述符：纯描述符拒收 image / render / 尺寸 / sha256 / bytes", () => {
	const cases = [
		[{ image: "a.png" }, "image"],
		[{ render: { pivot: { x: 0.5, y: 1 } } }, "render"],
		[{ animation: { frame_width: 8 } }, "animation"],
		[{ weapon: {} }, "weapon"],
		[{ width: 8, height: 4 }, "width"],
		[{ sha256: A }, "sha256"],
		[{ bytes: 12 }, "bytes"],
	]
	for (const [extra, path] of cases) {
		const error = validateAssetDescriptor({ id: "fx-slash", kind: "effect", name: "挥砍", ...extra })
		assert.equal(error?.path, path, `字段 ${path} 应被拒收`)
	}
})

test("技能描述符：effectId 形状合法 / 可省略 / 非法被拒", () => {
	assert.equal(validateAssetDescriptor({ id: "demo-slash", kind: "skill", name: "演示挥砍", effectId: "fx-slash" }), null)
	assert.equal(validateAssetDescriptor({ id: "demo-slash", kind: "skill", name: "演示挥砍" }), null)
	assert.equal(validateAssetDescriptor({ id: "demo-slash", kind: "skill", name: "演示挥砍", effectId: "" }), null)
	const error = validateAssetDescriptor({ id: "demo-slash", kind: "skill", name: "演示挥砍", effectId: "BAD!" })
	assert.equal(error?.path, "effectId")
	assert.equal(validateAssetDescriptor({ id: "demo-slash", kind: "skill", name: "演示挥砍", render: {} })?.path, "render")
})

test("技能描述符：纯描述符同样拒收 image / sha256 / bytes / 尺寸", () => {
	assert.equal(validateAssetDescriptor({ id: "demo-slash", kind: "skill", name: "演示挥砍", image: "a.png" })?.path, "image")
	assert.equal(validateAssetDescriptor({ id: "demo-slash", kind: "skill", name: "演示挥砍", sha256: A })?.path, "sha256")
	assert.equal(validateAssetDescriptor({ id: "demo-slash", kind: "skill", name: "演示挥砍", bytes: 9 })?.path, "bytes")
	assert.equal(validateAssetDescriptor({ id: "demo-slash", kind: "skill", name: "演示挥砍", width: 4, height: 4 })?.path, "width")
})

test("defaultDescriptor：特效 / 技能基础档案不带 image / render（草稿态）", () => {
	const effect = defaultDescriptor({ id: "fx-slash", kind: "effect", name: "挥砍", image: "" })
	assert.equal(effect.kind, "effect")
	assert.equal("image" in effect, false)
	assert.equal("render" in effect, false)
	const skill = defaultDescriptor({ id: "demo-slash", kind: "skill", name: "演示挥砍", image: "" })
	assert.equal(skill.kind, "skill")
	assert.equal("image" in skill, false)
})

test("特效载荷 JSON 往返：内嵌 base64 字段无损保持合法", () => {
	const descriptor = { id: "fx-slash", kind: "effect", name: "挥砍", effect: validEffectPayload() }
	const roundTrip = JSON.parse(JSON.stringify(descriptor))
	assert.equal(validateAssetDescriptor(roundTrip), null)
	assert.equal(JSON.stringify(roundTrip.effect) === JSON.stringify(descriptor.effect), true)
})

test("技能清除引用：effectId=undefined 序列化后键消失（PUT 干净载荷）", () => {
	const form = { id: "demo-slash", kind: "skill", name: "演示挥砍", effectId: "fx-slash", effectIdCleared: undefined }
	const cleared = { ...form, effectId: undefined }
	assert.equal("effectId" in JSON.parse(JSON.stringify(cleared)), false)
})

test("unwrapPixelEffectImport：裸载荷 / {effect:…} 包裹 / 非对象原样返回", () => {
	const payload = validEffectPayload()
	assert.equal(unwrapPixelEffectImport(payload) === payload, true)
	assert.equal(unwrapPixelEffectImport({ effect: payload }) === payload, true)
	assert.equal(unwrapPixelEffectImport({ kind: "effect", effect: payload, id: "x" }) === payload, true)
	assert.equal(unwrapPixelEffectImport(42), 42)
	assert.equal(unwrapPixelEffectImport(null), null)
})

test("技能头像仅接受官方图标编号，可省略", () => {
	const skill = { id: "test", kind: "skill", name: "测试" }
	for (const iconId of [undefined, "01", "31", "53"]) assert.equal(validateAssetDescriptor({ ...skill, iconId }), null)
	for (const iconId of ["00", "54", "1", 1, "../a.png", "__proto__"]) {
		assert.equal(validateAssetDescriptor({ ...skill, iconId })?.path, "iconId")
	}
})
