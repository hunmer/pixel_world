## 单一舞台渲染器。项目纹理按哈希加载，着色器只取本地预设。
extends Control

const Visual := preload("res://scripts/studio/studio_unit_visual.gd")
const Resolver := preload("res://scripts/studio/seed_content_resolver.gd")
const FLOWER := preload("res://shaders/flower_meadow_wind.gdshader")
const FOREST := preload("res://shaders/forest_stage_wind.gdshader")
const BG := "res://assets/bg/"

var ally_cells: Array[Vector2i] = []
var enemy_cells: Array[Vector2i] = []
var align_side_facing: bool
var use_stage_floor: bool
var camera_yaw_degrees: float
var camera_elevation_degrees: float
var camera_focus_height: float


func configure(preset: Dictionary, config: Dictionary, chapter: Dictionary = {}) -> void:
	name = String(preset.id).to_pascal_case() + "BattleStage"
	use_stage_floor = preset.useStageFloor
	align_side_facing = config.get("align", preset.align)
	camera_yaw_degrees = config.get("yaw", preset.yaw)
	camera_elevation_degrees = config.get("elevation", preset.elevation)
	camera_focus_height = config.get("focus", preset.focus)
	ally_cells = _cells(config.get("allyCells", preset.allyCells))
	enemy_cells = _cells(config.get("enemyCells", preset.enemyCells))
	if use_stage_floor:
		return
	var background := $Background as TextureRect
	var textures: Dictionary = config.get("textures", {})
	if textures.has("background"):
		background.texture = _texture(chapter, textures.background)
	else:
		background.texture = Resolver.load_texture(BG + preset.image)
	if config.get("static", false):
		return
	var wind := ShaderMaterial.new()
	background.material = wind
	if preset.id == "flower_meadow":
		wind.shader = FLOWER
		wind.set_shader_parameter("foreground_grass", preload("res://tiles/plants/grass_tuft_lush.png"))
	else:
		wind.shader = FOREST
		for key in ["foreground_grass_mask", "canopy_mask"]:
			var texture: Texture2D
			if textures.has(key):
				texture = _texture(chapter, textures[key])
			elif not textures.has("background") and preset.has(key):
				texture = Resolver.load_texture(BG + preset[key])
			if texture != null:
				wind.set_shader_parameter(key, texture)
			if key == "canopy_mask":
				wind.set_shader_parameter("use_canopy_mask", texture != null)
	for key in preset.wind:
		if key == "use_canopy_mask":
			continue
		var value: Variant = preset.wind[key]
		if value is Array:
			value = Vector2(value[0], value[1]) if value.size() == 2 else Vector3(value[0], value[1], value[2])
		wind.set_shader_parameter(key, value)
	var overrides: Dictionary = config.get("wind", {})
	for key in ["cloud_drift", "flower_sway", "grass_wind", "canopy_sway", "foreground_sway", "sunlight", "mote_strength"]:
		if overrides.has(key):
			wind.set_shader_parameter(key, float(overrides[key]))


static func _texture(chapter: Dictionary, sha: String) -> Texture2D:
	var result := Visual.load_blob_texture(chapter.get("studio_asset_root", ""), sha, chapter.get("studio_blob_root", ""))
	if not result.ok:
		push_error("场景纹理加载失败：" + result.error)
	return result.get("texture")


static func _cells(pairs: Array) -> Array[Vector2i]:
	var result: Array[Vector2i] = []
	for pair in pairs:
		result.append(Vector2i(pair[0], pair[1]))
	return result
