extends Node3D
## scenes/lighting_test.gd — 单建筑、四向火把、日夜循环的最小 3D 光照验收场景。

const SunlightScript = preload("res://scripts/sunlight_system.gd")
const CelestialDisplayScript = preload("res://scripts/scenes/celestial_display.gd")
const TorchBlockScript = preload("res://scripts/iso/torch_block.gd")
const IsometricCameraScript = preload("res://scripts/iso/isometric_camera_3d.gd")
const SeedResolver = preload("res://scripts/studio/seed_content_resolver.gd")
## 建筑位图实体已迁种子内容（旧 res://assets 副本删除）：持种子身份路径，
## 经 SeedResolver 解析为实际可读路径，对齐 builtin_building_assets.gd。
const BUILDING_SHEET := "res://game-archive/server/seed/content/buildings/medieval_watchtower/sheet.png"
const NORMAL_SHEET := "res://assets/buildings/medieval_watchtower/normal.png"

@export_group("火把光源")
@export_range(0.0, 8.0, 0.05, "or_greater") var torch_light_energy: float = 2.2:
	set(value):
		torch_light_energy = value
		_update_torch_light()
@export_color_no_alpha var torch_light_color: Color = TorchBlockScript.DEFAULT_LIGHT_COLOR:
	set(value):
		torch_light_color = value
		_update_torch_light()
@export_range(0.1, 16.0, 0.1, "or_greater") var torch_light_range: float = 6.0:
	set(value):
		torch_light_range = value
		_update_torch_light()

var _torch_light: OmniLight3D
var _sunlight: Node3D
var _celestial: CanvasLayer
var _time := 0.35

func _ready() -> void:
	var camera = IsometricCameraScript.new()
	camera.zoom = 2.0
	camera.focus_position = Vector3.ZERO
	camera.presentation_distance = 24.0
	camera.reset_rotation(false)
	add_child(camera)

	_sunlight = SunlightScript.new()
	add_child(_sunlight)
	_celestial = CelestialDisplayScript.new()
	_celestial.name = "CelestialDisplay"
	add_child(_celestial)
	set_cycle_progress(_time)

	var environment := MeshInstance3D.new()
	var ground := PlaneMesh.new()
	ground.size = Vector2(20.0, 20.0)
	var ground_material := StandardMaterial3D.new()
	ground_material.albedo_color = Color(0.22, 0.30, 0.24)
	ground_material.roughness = 1.0
	environment.material_override = ground_material
	environment.mesh = ground
	environment.position.y = -0.05
	add_child(environment)

	_add_building()
	_add_torch()

func _process(delta: float) -> void:
	set_cycle_progress(_time + delta * 0.012)


func set_cycle_progress(progress: float) -> void:
	_time = fposmod(progress, 1.0)
	var night := SunlightScript.night_amount_for_progress(_time)
	_sunlight.apply_time(_time, night)
	_celestial.apply_time(_time, night)

func _add_building() -> void:
	var source: Image = null
	var sheet_path := SeedResolver.resolve(BUILDING_SHEET)
	if sheet_path != "":
		source = Image.load_from_file(sheet_path)
	var normal := Image.load_from_file(ProjectSettings.globalize_path(NORMAL_SHEET))
	if source == null or normal == null:
		push_error("LightingTest: building or normal texture missing")
		return
	var frame_size := source.get_height()
	var direction := 0
	# 与 builtin_building_assets.gd 的瞭望塔标定一致：2×2 占地按 16px/格，
	# 底座地面宽 232.44px，换算 display_scale = 64 / ground_width。
	var display_scale := 64.0 / 232.44195804706033
	var quad_extent := float(frame_size) * display_scale / 32.0
	var albedo := ImageTexture.create_from_image(source.get_region(Rect2i(direction * frame_size, 0, frame_size, frame_size)))
	var normal_tex := ImageTexture.create_from_image(normal.get_region(Rect2i(direction * normal.get_height(), 0, normal.get_height(), normal.get_height())))
	var material := StandardMaterial3D.new()
	material.albedo_texture = albedo
	material.normal_enabled = true
	material.normal_texture = normal_tex
	material.texture_filter = BaseMaterial3D.TEXTURE_FILTER_NEAREST
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR
	material.alpha_scissor_threshold = 0.1
	material.cull_mode = BaseMaterial3D.CULL_DISABLED
	material.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	material.shading_mode = BaseMaterial3D.SHADING_MODE_PER_PIXEL
	material.roughness = 1.0
	material.metallic_specular = 0.0
	var quad := MeshInstance3D.new()
	var mesh := QuadMesh.new()
	mesh.size = Vector2.ONE * quad_extent
	mesh.material = material
	quad.mesh = mesh
	# billboard 中心上移半个帧高，让透明帧底缘落在地面锚点上。
	quad.position = Vector3(0.0, quad_extent * 0.5, 0.0)
	add_child(quad)

func _add_torch() -> void:
	var image := Image.load_from_file(ProjectSettings.globalize_path(TorchBlockScript.TORCH_SHEET))
	if image != null and image.get_width() == image.get_height() * 4:
		var frame := ImageTexture.create_from_image(image.get_region(Rect2i(0, 0, image.get_height(), image.get_height())))
		var material := StandardMaterial3D.new()
		material.albedo_texture = frame
		material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR
		material.alpha_scissor_threshold = 0.1
		material.cull_mode = BaseMaterial3D.CULL_DISABLED
		material.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
		material.emission_enabled = true
		material.emission = Color(1.0, 0.28, 0.06)
		material.emission_energy_multiplier = 1.5
		var torch := MeshInstance3D.new()
		var mesh := QuadMesh.new()
		mesh.size = Vector2(1.0, 1.0)
		mesh.material = material
		torch.mesh = mesh
		torch.position = Vector3(3.2, 0.75, 0.0)
		add_child(torch)
	_torch_light = TorchBlockScript.make_light(self, Vector3(3.2, 0.0, 0.0),
		torch_light_energy, torch_light_range, torch_light_color)


func _update_torch_light() -> void:
	if is_instance_valid(_torch_light):
		TorchBlockScript.apply_light_settings(_torch_light,
			torch_light_energy, torch_light_range, torch_light_color)
