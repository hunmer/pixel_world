// stages.mjs — 关卡演出背景目录与校验单源。
//
// 与 Godot 端 scripts/battle/battle_backdrop.gd 的 SCENES 白名单对齐（顺序即索引，
// 2026-12-07 手工核对五场景 .tscn 的 ally_cells/enemy_cells/use_stage_floor 与背景贴图）。
// 修改任何一侧必须同步另一侧并跑双端专项测试；稳定 ID 一经发布不可重排。
//
// 背景/站位数据仅供网页选择与预览渲染；Godot 以自身 SCENES 为准加载。

export const STAGE_BACKDROPS = [
	{
		id: "flower_meadow",
		label: "花海",
		image: "battle_flower_meadow.png",
		allyCells: [[-4, 0], [-6, -4], [-6, 4], [-8, -5], [-8, 5]],
		enemyCells: [[4, 0], [6, -4], [6, 4], [8, -5], [8, 5]],
		useStageFloor: false,
	},
	{
		id: "original",
		label: "原版舞台",
		image: null,
		allyCells: [[0, 5], [-1, 6], [1, 4]],
		enemyCells: [[0, -5], [-1, -4], [1, -6]],
		useStageFloor: true,
	},
	{
		id: "pine_clearing",
		label: "松林空地",
		image: "battle_pine_clearing.webp",
		allyCells: [[-3, 0], [-5, -2], [-4, 2], [-7, -1], [-6, 2]],
		enemyCells: [[3, 0], [5, -2], [4, 2], [7, -1], [6, 2]],
		useStageFloor: false,
	},
	{
		id: "broadleaf_path",
		label: "阔叶林小径",
		image: "battle_broadleaf_path.webp",
		allyCells: [[-3, 0], [-5, 1], [-4, -2], [-7, -1], [-6, -2]],
		enemyCells: [[3, 0], [5, 1], [4, -2], [7, -1], [6, -2]],
		useStageFloor: false,
	},
	{
		id: "ancient_grove",
		label: "巨木古林",
		image: "battle_ancient_grove.webp",
		allyCells: [[-3, 0], [-6, -2], [-9, 1], [-5, 3], [-8, -2]],
		enemyCells: [[3, 0], [6, -2], [9, 1], [5, 3], [8, -2]],
		useStageFloor: false,
	},
]

const ids = STAGE_BACKDROPS.map(stage => stage.id)
if (new Set(ids).size !== ids.length) {
	throw new Error("stages.mjs: 演出背景 ID 存在重复，无法加载")
}
const STAGE_BACKDROP_ID_SET = new Set(ids)

export const STAGE_BACKDROP_IDS = Object.freeze([...ids])

export function isStageBackdropId(value) {
	return typeof value === "string" && STAGE_BACKDROP_ID_SET.has(value)
}

/**
 * 校验关卡文档的 backdrop 字段（undefined = 不配置，走默认舞台）。
 * 只接受枚举白名单中的稳定 ID——任意路径、自造 ID 一律拒绝。
 * 返回 null（通过）或 { error, path }。
 */
export function validateStageBackdrop(value, path = "backdrop") {
	if (value === undefined || value === null) return null
	if (typeof value !== "string") {
		return { error: "演出背景必须是内置舞台 ID 字符串。", path }
	}
	if (!STAGE_BACKDROP_ID_SET.has(value)) {
		return { error: "未知的演出背景 ID；只允许内置舞台白名单。", path }
	}
	return null
}

/** 按 ID 查目录项（供服务端图片路由做文件映射）；未知返回 null。 */
export function findStageBackdrop(id) {
	return STAGE_BACKDROPS.find(stage => stage.id === id) ?? null
}
