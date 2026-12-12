extends Node3D
## scenes/lighting_test.gd — 单建筑、四向火把、日夜循环的最小 3D 光照验收场景。

const SunlightScript = preload("res://scripts/sunlight_system.gd")
const TorchBlockScript = preload("res://scripts/iso/torch_block.gd")
const BUILDING_SHEET := "res://assets/buildings/medieval_watchtower/sheet.png"
const NORMAL_SHEET := "res://assets/buildings/medieval_watchtower/normal.png"

var _sunlight: Node3D
var _time := 0.35

func _ready() -> void:
	var camera := Camera3D.new()
	camera.position = Vector3(0.0, 5.5, 15.0)
	camera.current = true
	add_child(camera)
	camera.look_at(Vector3.ZERO)

	_sunlight = SunlightScript.new()
	add_child(_sunlight)
	_sunlight.apply_time(_time, 0.0)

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
	_time = fposmod(_time + delta * 0.012, 1.0)
	var night := 1.0 if _time < 0.18 or _time > 0.82 else 0.0
	_sunlight.apply_time(_time, night)

func _add_building() -> void:
	var source := Image.load_from_file(ProjectSettings.globalize_path(BUILDING_SHEET))
	var normal := Image.load_from_file(ProjectSettings.globalize_path(NORMAL_SHEET))
	if source == null or normal == null:
		push_error("LightingTest: building or normal texture missing")
		return
	var frame_size := source.get_height()
	var direction := 0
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
	material.shading_mode = BaseMaterial3D.SHADING_MODE_PER_PIXEL
	material.roughness = 1.0
	material.metallic_specular = 0.0
	var quad := MeshInstance3D.new()
	var mesh := QuadMesh.new()
	mesh.size = Vector2(8.0, 8.0)
	mesh.material = material
	quad.mesh = mesh
	quad.position = Vector3.ZERO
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
	TorchBlockScript.make_light(self, Vector3(3.2, 0.0, 0.0), 2.2, 6.0)
