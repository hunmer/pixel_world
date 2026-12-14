// Godot 和工作台共用内置背景、风场预设及默认站位。
import presets from "../../game/data/battle_stages.json" with { type: "json" }
export const STAGE_BACKDROPS = presets

export function stageFromPreset({ id, allyCells, enemyCells, yaw, elevation, focus, align }) {
  return { preset: id, allyCells, enemyCells, yaw, elevation, focus, align }
}

export const STAGE_TEXTURES = ["background", "foreground_grass_mask", "canopy_mask"]

// 键、显示名、最大值、步长、着色器默认值。预设参数优先。
const forest = [
  ["canopy_sway", "树冠摆幅", 0.025, 0.001, 0.008],
  ["foreground_sway", "前景草摆幅", 0.025, 0.001, 0.004],
  ["sunlight", "阳光强度", 0.3, 0.01, 0.12],
  ["mote_strength", "浮尘亮度", 1, 0.01, 0.55],
]
const meadow = [
  ["cloud_drift", "云层漂移", 0.018, 0.0005, 0.006],
  ["flower_sway", "花朵摆幅", 0.005, 0.0005, 0.002],
  ["grass_wind", "草叶摆幅", 0.006, 0.0001, 0.0013],
]

export function windFields(preset) {
  if (preset.useStageFloor) return []
  return (preset.id === "flower_meadow" ? meadow : forest).map(([key, label, max, step, fallback]) =>
    ({ key, label, max, step, initial: preset.wind[key] ?? fallback }))
}

export function validateStage(stage) {
  if (!isStageBackdropId(stage?.preset)) return "请选择有效的背景预设"
  const preset = findStageBackdrop(stage.preset)
  if (stage.static !== undefined && typeof stage.static !== "boolean") return "静态背景开关无效"
  for (const key of ["wind", "textures"]) {
    if (stage[key] !== undefined && (!stage[key] || typeof stage[key] !== "object" || Array.isArray(stage[key]))) {
      return `${key} 必须是对象`
    }
  }
  const fields = windFields(preset)
  for (const [key, value] of Object.entries(stage.wind ?? {})) {
    const field = fields.find(item => item.key === key)
    if (!field || !Number.isFinite(value) || value < 0 || value > field.max) return `风场参数 ${key} 无效`
  }
  for (const [key, sha] of Object.entries(stage.textures ?? {})) {
    if (!STAGE_TEXTURES.includes(key) || typeof sha !== "string" || !/^[0-9a-f]{64}$/.test(sha)) return "场景纹理无效"
  }
  if (typeof stage.align !== "boolean") return "请指定阵营朝向"
  for (const [key, min, max] of [["yaw", -180, 180], ["elevation", 0, 80], ["focus", -10, 10]]) {
    if (!Number.isFinite(stage[key]) || stage[key] < min || stage[key] > max) return `${key} 必须在 ${min} 到 ${max} 之间`
  }
  for (const cells of [stage.allyCells, stage.enemyCells]) {
    if (!Array.isArray(cells) || cells.length < 1 || cells.length > 5 ||
        !cells.every(pair => Array.isArray(pair) && pair.length === 2 &&
          pair.every(n => Number.isInteger(n) && Math.abs(n) <= 32))) return "每方需 1–5 个整数坐标，范围 -32 到 32"
  }
  return null
}

const ids = STAGE_BACKDROPS.map(stage => stage.id)
if (new Set(ids).size !== ids.length) {
	throw new Error("stages.mjs: 演出背景 ID 存在重复，无法加载")
}
const STAGE_BACKDROP_ID_SET = new Set(ids)

export const STAGE_BACKDROP_IDS = Object.freeze([...ids])

export function isStageBackdropId(value) {
	return typeof value === "string" && STAGE_BACKDROP_ID_SET.has(value)
}

/** 按 ID 查目录项（供服务端图片路由做文件映射）；未知返回 null。 */
export function findStageBackdrop(id) {
	return STAGE_BACKDROPS.find(stage => stage.id === id) ?? null
}
