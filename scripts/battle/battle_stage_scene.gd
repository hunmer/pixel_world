## battle_stage_scene.gd — 战斗舞台场景基脚本
## 站位/相机等表现参数经 @export 由场景声明；背景与风场遮罩实体已迁入
## 种子内容域，场景持旧身份路径，_ready 时经 seed_content_resolver 装配纹理
## （tscn 不再持有 Texture2D ext_resource，避免对已移出仓库实体的静态依赖）。
extends Control

const Resolver := preload("res://scripts/studio/seed_content_resolver.gd")

@export_group("人物站位")
## 舞台格坐标。每组由主站位开始，依序分配给同阵营的参战者。
## 人数超过配置时，从主站位继续排布。
@export var ally_cells: Array[Vector2i] = []
@export var enemy_cells: Array[Vector2i] = []
## 同阵营角色统一使用双方主站位连线的朝向。
@export var align_side_facing := false

@export_group("舞台外观")
@export var use_stage_floor := false

@export_group("背景实体（旧身份路径，种子内容域运行时加载）")
## Background TextureRect 主背景图；为空或未命中时保持场景现有纹理（可为空）。
@export var background_path := ""
## forest_stage_wind 的 foreground_grass_mask（前景草摆动遮罩）。
@export var foreground_grass_mask_path := ""
## forest_stage_wind 的 canopy_mask（树冠摆动遮罩，PineClearing 用）。
@export var canopy_mask_path := ""
## flower_meadow_wind 的 foreground_grass（前景草贴图，保留域路径也可填）。
@export var foreground_grass_path := ""

@export_group("演出相机")
@export_range(-180.0, 180.0, 1.0) var camera_yaw_degrees := 45.0
@export_range(0.0, 80.0, 1.0) var camera_elevation_degrees := 24.0
## 提高相机焦点可让角色的脚点落在画面较低的位置。
@export var camera_focus_height := 0.0


func _notification(what: int) -> void:
	if what == NOTIFICATION_SCENE_INSTANTIATED or what == NOTIFICATION_READY:
		# 双触发点：PackedScene.instantiate() 即装配（契约/预览不进树也能取到纹理），
		# 进树 _ready 再补一次；_apply_seed_textures 幂等（texture 非空跳过）。
		_apply_seed_textures()


## 把种子域实体装配到 Background 节点与其 ShaderMaterial；找不到节点/材质时静默
## （基场景 ForestBattleStage 无材质，mask 导出留空即可）。
func _apply_seed_textures() -> void:
	var background := get_node_or_null(^"Background") as TextureRect
	if background == null:
		return
	if background.texture == null and not background_path.is_empty():
		background.texture = Resolver.load_texture(background_path)
	var material := background.material as ShaderMaterial
	if material == null:
		return
	if not foreground_grass_mask_path.is_empty():
		_set_shader_texture(material, "foreground_grass_mask", foreground_grass_mask_path)
	if not canopy_mask_path.is_empty():
		_set_shader_texture(material, "canopy_mask", canopy_mask_path)
	if not foreground_grass_path.is_empty():
		_set_shader_texture(material, "foreground_grass", foreground_grass_path)


## 幂等装配：该参数已有纹理时跳过（SCENE_INSTANTIATED 与 READY 双触发）。
static func _set_shader_texture(material: ShaderMaterial, param: String, path: String) -> void:
	if material.get_shader_parameter(param) != null:
		return
	var tex := Resolver.load_texture(path)
	if tex != null:
		material.set_shader_parameter(param, tex)
