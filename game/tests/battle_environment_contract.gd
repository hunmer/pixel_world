extends SceneTree

const Field = preload("res://scripts/iso/battle_environment.gd")
var failures := 0


func check(ok: bool, label: String) -> void:
	if not ok:
		failures += 1
		push_error(label)


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	check(Field.choose_landscape({&"sand": 4}, 12, "") == "desert", "沙海阈值")
	check(Field.choose_landscape({&"snow": 6, &"sand": 4}, 12, "") == "alpine", "雪地优先")
	check(Field.choose_landscape({&"wall": 1, &"village": 1}, 10, "") == "town", "城镇地形合计")
	check(Field.choose_landscape({&"sand": 10}, 10, "forest") == "forest", "地图指定远景")
	check(Field.choose_landscape({}, 0, "invalid") == "forest", "空地图回退")
	var field := Field.new()
	root.add_child(field)
	field.advance(0.0)
	var first := field.wind
	field.advance(1.0)
	check(field.wind.length() > first.length() and first.normalized().is_equal_approx(field.direction), "阵风")
	field.strength = 0
	field.advance(0.5)
	check(field.wind.is_zero_approx(), "静风")
	var renderer := preload("res://scripts/iso/battlefield_renderer.gd").new()
	var camera := preload("res://scripts/iso/isometric_camera_3d.gd").new()
	root.add_child(camera)
	camera.make_current()
	root.add_child(renderer)
	renderer.enable_environment()
	renderer.setup(GridSystem.new(3, 2, [[&"forest", &"plain", &"water"], [&"forest", &"grass", &"fort"]]))
	var cliffs: MultiMesh = renderer.atmosphere.layers.Cliffs.multimesh
	check(cliffs.instance_count == 10, "3×2 地图只生成十段外壁")
	# headless 虚拟渲染器对 MultiMesh 读回恒为单位变换，直接校验写入的变换。
	for side in [Vector2i.UP, Vector2i.RIGHT, Vector2i.DOWN, Vector2i.LEFT]:
		var base := Field.Iso.grid_to_world(Vector2i(3, 4), -1)
		var edge := Field.cliff_transform(base, side)
		var outward := Vector3(side.x, 0, side.y)
		check(edge.basis.z == outward and edge.basis.determinant() > 0.99, "岩壁法线向外")
		check((edge * Vector3(0, 2, 0)).is_equal_approx(base + outward * Field.Iso.GRID_STEP * 0.5), "岩壁上沿贴合地基")
	var shadow_batches := 0
	for node in renderer._terrain_3d.find_children("*", "MultiMeshInstance3D", true, false):
		if node.cast_shadow == GeometryInstance3D.SHADOW_CASTING_SETTING_ON:
			shadow_batches += 1
	check(shadow_batches == 2, "两类树投影，石头不额外投影")
	var trees: Dictionary = renderer.atmosphere.canopies
	check(trees.size() == 2, "森林树冠材质不应用于石头")
	renderer.rebuild_all()
	check(trees.size() == 2, "重建复用树材质")
	check(renderer.atmosphere.get_node("Grass").multimesh.instance_count == 8, "草地密度及重建")
	check(renderer.atmosphere.layers.Leaves.multimesh.instance_count == 2, "树冠落叶")
	check(renderer.atmosphere.layers.Dust.multimesh.instance_count == 1, "微尘采样")
	check(not renderer.atmosphere.grounds.is_empty(), "不透明柱体云影")
	for surface in [&"grass", &"sparse_grass", &"rock"]:
		var mat: ShaderMaterial = renderer.atmosphere.ground(renderer._surface_texture(surface, &"top"))
		check((mat.get_shader_parameter("meadow") == true) == (surface != &"rock"), "草地材质隔离 " + String(surface))
	renderer.set_torch_blocks([{"x": 1, "y": 0}])
	renderer.set_torch_night_amount(1.0)
	var torch: OmniLight3D = renderer._torch_lights[0]
	check(torch.light_energy > 0.0 and torch.has_node("Glow"), "火把局部光晕")
	check(torch.get_node("Glow").material_override.get_shader_parameter("energy") == torch.light_energy, "光晕随火光亮度")
	var found_brazier := false
	for node in renderer._terrain_3d.find_children("*", "MultiMeshInstance3D", true, false):
		if node.multimesh.mesh is QuadMesh and node.multimesh.mesh.material == renderer.atmosphere.brazier:
			found_brazier = true
	check(found_brazier, "火把批次使用动态火盆")
	renderer.atmosphere.set_night(1.0)
	check(renderer.atmosphere.brazier.get_shader_parameter("night") == 1.0, "夜间火盆明暗")
	check(not renderer.atmosphere.layers.Rays.visible and renderer.atmosphere.layers.Glints.visible, "午夜关闭日光束，保留月光")
	check(renderer.atmosphere.layers.Fireflies.visible, "夜间萤火")
	renderer.atmosphere.set_night(0.0)
	check(not renderer.atmosphere.layers.Fireflies.visible, "白天隐藏萤火")
	check(renderer.atmosphere.layers.Rays.visible, "日出恢复光束")
	for weather in ["rain", "snow"]:
		renderer.atmosphere.set_weather(weather)
		check(renderer.atmosphere.strength > 1.0 and renderer.atmosphere.layers.Weather.multimesh.instance_count == 6, weather)
	renderer.atmosphere.set_weather("clear")
	check(not renderer.atmosphere.layers.has("Weather") and renderer.atmosphere.layers.Rays.visible, "放晴")
	var walker := Node3D.new()
	root.add_child(walker)
	renderer.atmosphere.units = {"walker": walker}
	renderer.atmosphere.advance(0.1)
	walker.position = Vector3(1,0,2)
	renderer.atmosphere.advance(0.1)
	check(renderer.atmosphere.foot == Vector3(1,2,1), "脚下拨草")
	renderer.atmosphere.advance(0.4)
	check(renderer.atmosphere.foot.z == 0.0, "离开后草丛回弹")
	renderer.atmosphere.impact({"target_id":"walker", "damage":5, "hit":false})
	check(renderer.atmosphere.pulse.is_zero_approx(), "闪避不影响风场")
	renderer.atmosphere.impact({"target_id":"walker", "damage":5})
	check(renderer.atmosphere.pulse == Vector3(1,2,1), "命中产生冲击")
	renderer.atmosphere.advance(0.8)
	check(renderer.atmosphere.pulse.z == 0.0, "冲击消散")
	walker.free()
	var sky := Environment.new()
	field.use_sky(sky)
	field.update_haze(camera)
	check(sky.fog_enabled and sky.fog_depth_begin > camera.presentation_distance, "远景雾在焦点后开始")
	check(sky.background_mode == Environment.BG_CANVAS and sky.background_canvas_max_layer == -2, "远景仅位于三维战场之后")
	field.set_night(1.0)
	field.set_weather("rain")
	check(field.valley.get_shader_parameter("night") == 1.0 and field.valley.get_shader_parameter("overcast") > 0.5, "雨夜远景")
	var wide: float = field.focus_material.get_shader_parameter("max_blur_lod")
	camera.presentation_distance = 7
	field.update_haze(camera)
	check(field.valley.get_shader_parameter("view_offset").y > 0.0, "交战时降低远景地平线")
	check(field.focus_material.get_shader_parameter("max_blur_lod") > wide, "近景加深移轴虚化")
	check(renderer.atmosphere.layers.Rays.multimesh.instance_count == 1, "林间斜光")
	check(renderer.atmosphere.layers.Glints.multimesh.instance_count == 1, "仅水面生成波光")
	camera.presentation_distance = 64.0
	var rig := preload("res://scripts/battle/immersive_camera.gd").new()
	root.add_child(rig)
	rig.setup(camera)
	var original_fov := camera.fov
	var sprites := {&"a": Node3D.new(), &"b": Node3D.new()}
	root.add_child(sprites.a)
	root.add_child(sprites.b)
	sprites.b.position = Vector3.RIGHT
	await rig.begin({&"attacker_id": &"a", &"primary_target_id": &"b", &"impacts": []}, sprites, 4.0)
	check(camera.projection == Camera3D.PROJECTION_PERSPECTIVE and is_equal_approx(camera.fov, 28.0), "透视取景")
	await rig.end()
	check(camera.projection == Camera3D.PROJECTION_ORTHOGONAL and camera.fov == original_fov, "恢复战术相机")
	for sprite in sprites.values():
		sprite.free()
	rig.queue_free()
	await process_frame
	check(renderer.atmosphere.layers.Fireflies.multimesh.instance_count == 2, "夜林萤火")
	renderer.free()
	camera.free()
	field.free()
	var demo: Node = load("res://tests/LuminaGlade.tscn").instantiate()
	root.add_child(demo)
	await process_frame
	check(demo.ready_for_capture, "测试地图加载和战场接入")
	var board_camera: Camera3D = demo.battle.board.camera
	var terrain: Node = demo.battle.renderer
	var cell := Vector2i(7, 6)
	var pos := Field.Iso.grid_to_world(cell, terrain.visual_top_level(cell.x, cell.y))
	var screen := board_camera.unproject_position(pos)
	check(terrain.pick_cell(screen, root.get_visible_rect().size) == cell, "测试图投影拾取")
	check(terrain.atmosphere.layers.Cliffs.multimesh.instance_count == 56, "林间渡口完整外缘")
	var original_grass: Node = terrain.atmosphere.layers.Grass
	board_camera.rotate_step(1, false)
	demo.battle._sync_building_view()
	check(terrain.atmosphere.layers.Grass == original_grass, "转向只更新建筑，不重建草丛")
	check(terrain.pick_cell(board_camera.unproject_position(pos), root.get_visible_rect().size) == cell, "转向后选格")
	for theme in ["desert", "alpine", "town"]:
		demo.show_variant(theme)
		if theme == "alpine":
			check(not terrain.atmosphere.layers.has("Leaves"), "覆雪松树无彩色落叶")
		if theme in ["alpine", "desert"]:
			var surface := &"snow" if theme == "alpine" else &"sand"
			var material: ShaderMaterial = terrain.atmosphere.ground(terrain._surface_texture(surface, &"top"))
			check(material.get_shader_parameter("drift") == (2 if theme == 'alpine' else 1), "沙雪表层")
		check(terrain.atmosphere.landscape == theme, "预览地形自动匹配 " + theme)
		var expected := Field.LANDSCAPES.find(theme)
		check(terrain.atmosphere.valley.get_shader_parameter("landscape") == expected, "背景主题同步")
		check(terrain.atmosphere.layers.Cliffs.material_override.get_shader_parameter("landscape") == expected, "岩壁主题同步")
	demo.queue_free()
	await process_frame
	print("battle_environment failures=", failures)
	quit(1 if failures else 0)
