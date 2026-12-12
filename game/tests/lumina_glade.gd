extends Node
## 在编辑器中运行此场景。使用 Battle 的预览分支，不创建战旗记录，不推进回合。
const Loader = preload("res://scripts/core/battlefield_loader.gd")
const Iso = preload("res://scripts/iso/iso_projection_3d.gd")
var ready_for_capture := false
var battle: Node
var output := ProjectSettings.globalize_path("res://").path_join("../docs/lumina").simplify_path()


func _ready() -> void:
	var result := Loader.load_battlefield("res://tests/fixtures/battlefields/lumina_glade.json")
	if not result.ok:
		push_error(result.error)
		return
	battle = load("res://scenes/Battle.tscn").instantiate()
	battle.setup_battle(result.chapter)
	battle._studio_map_preview = true
	add_child(battle)
	var board: Node = battle.board
	var camera: Camera3D = board.camera
	var viewport_size := get_viewport().get_visible_rect().size
	board._target_zoom = clampf(minf(viewport_size.x / 480.0, viewport_size.y / 332.0), 0.5, 4.0)
	board._apply_zoom()
	camera.focus_position = Iso.visual_to_world(Vector2(7.5, 5.5), 2.05)
	var field: Node = battle.renderer.atmosphere
	var units: Dictionary = battle._unit_sprites
	ready_for_capture = battle.renderer.column_count() == 192 and units.size() == 2 and battle.renderer._torch_lights.size() == 2
	for label in ["Grass", "Dust", "Rays", "Leaves", "Glints", "Fireflies", "Spindrift"]:
		ready_for_capture = ready_for_capture and field.layers.has(label)
	if not ready_for_capture:
		push_error("林间渡口缺少预期的地形、单位或特效")
		return
	if DisplayServer.get_name() == "headless":
		return
	DirAccess.make_dir_recursive_absolute(output)
	battle.set_lighting_cycle_progress(0.39)
	await capture("day")
	await capture("wind")
	var ids := units.keys()
	var rig := preload("res://scripts/battle/immersive_camera.gd").new()
	add_child(rig)
	rig.setup(camera)
	rig.setup_occlusion(battle.renderer._terrain_3d)
	await rig.begin({"attacker_id": ids[0], "primary_target_id": ids[1], "impacts": []}, units)
	await capture("close")
	field.impact({"target_id": ids[1], "damage": 5})
	await capture("impact", 0.18)
	await rig.end()
	await capture("restored")
	var original := camera.global_transform
	camera.yaw_radians += PI * 0.5
	camera.target_yaw_radians = camera.yaw_radians
	camera._apply_view()
	await capture("rotated")
	camera.yaw_radians -= PI * 0.5
	camera.target_yaw_radians = camera.yaw_radians
	camera.global_transform = original
	for mode in ["rain", "snow"]:
		field.set_weather(mode)
		await capture(mode)
	field.set_weather("clear")
	battle.set_lighting_cycle_progress(0.0)
	await capture("night")
	print("LuminaGlade ", output)
	get_tree().quit()


func capture(label: String, delay := 0.72) -> void:
	await get_tree().create_timer(delay).timeout
	await RenderingServer.frame_post_draw
	var frame := get_viewport().get_texture().get_image()
	if frame == null or frame.is_empty() or frame.save_png(output.path_join(label + ".png")) != OK:
		push_error("截图失败 " + label)
		get_tree().quit(1)
