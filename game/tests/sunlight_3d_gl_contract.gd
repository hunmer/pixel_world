extends SceneTree
## sunlight_3d_gl_contract.gd — 真实 GL 下高柱向低顶面投影的像素读回契约。
## 运行：godot --path . --rendering-method gl_compatibility --script res://tests/sunlight_3d_gl_contract.gd

const IsoProjection = preload("res://scripts/iso/iso_projection_3d.gd")
const TerrainScript = preload("res://scripts/iso/isometric_terrain_3d.gd")
const CameraScript = preload("res://scripts/iso/isometric_camera_3d.gd")
const SunlightScript = preload("res://scripts/sunlight_system.gd")

var failures: Array[String] = []


func _expect(condition: bool, message: String) -> void:
	if not condition:
		failures.append(message)


func _l1(message: String) -> void:
	var bridge := root.get_node_or_null("BreakpointRuntimeBridge")
	if bridge != null:
		bridge.push_log("info", "[L1][SunlightGL] " + message)


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	if DisplayServer.get_name() == "headless":
		push_error("SUNLIGHT_GL_CONTRACT 需要非 headless 的 gl_compatibility 运行")
		quit(2)
		return
	root.size = Vector2i(640, 400)
	print("SUNLIGHT_GL_ADAPTER ", RenderingServer.get_video_adapter_name())
	print("SUNLIGHT_GL_API ", RenderingServer.get_video_adapter_api_version())

	var scene := Node3D.new()
	root.add_child(scene)
	var sunlight = SunlightScript.new()
	scene.add_child(sunlight)
	sunlight.set_process(false)
	sunlight.apply_time(0.35, 0.0)
	var terrain = TerrainScript.new()
	scene.add_child(terrain)
	var image := Image.create(32, 32, false, Image.FORMAT_RGBA8)
	image.fill(Color.WHITE)
	var texture := ImageTexture.create_from_image(image)
	var high_blocks: Array = []
	for level in range(1, 7):
		high_blocks.append({
			"level": level, "texture": texture, "modulate": Color.WHITE,
			"render_offset": Vector2.ZERO, "occluder_class": &"terrain",
		})
	terrain.set_cell(Vector2i.ZERO, high_blocks, 6.0)

	# 从高柱顶中心沿光线求低顶面交点，采样点必定位于真实投影内部。
	var progress := 0.35
	var high_top := IsoProjection.grid_to_world(Vector2i.ZERO, 6.0)
	var low_level := 1.0
	var ground_to_sun: Vector3 = sunlight.sun_direction(progress)
	var height := high_top.y - low_level * IsoProjection.LEVEL_HEIGHT
	var shadow_point := Vector3(
		high_top.x - ground_to_sun.x * height / ground_to_sun.y,
		low_level * IsoProjection.LEVEL_HEIGHT,
		high_top.z - ground_to_sun.z * height / ground_to_sun.y
	)
	var low_cell := IsoProjection.world_to_grid(shadow_point)
	terrain.set_cell(low_cell, [{
		"level": 1, "texture": texture, "modulate": Color.WHITE,
		"render_offset": Vector2.ZERO, "occluder_class": &"terrain",
	}], low_level)
	terrain.flush()
	print("SUNLIGHT_GL_GEOMETRY low_cell=", low_cell, " shadow_point=", shadow_point,
		" build_ms=", snappedf(terrain._last_build_ms, 0.001))

	var camera = CameraScript.new()
	camera.zoom = 2.0
	camera.focus_position = shadow_point
	scene.add_child(camera)
	camera.set_viewport_size(root.get_visible_rect().size)
	print("SUNLIGHT_GL_VIEWPORT root=", root.size, " visible=", root.get_visible_rect(),
		" camera=", camera._viewport_size)
	for _frame in 3:
		await RenderingServer.frame_post_draw

	var day_lit_luma := 0.0
	for yaw in [135.0, 225.0, 315.0, 45.0]:
		camera.snap_to_angle(yaw)
		sunlight.sun.shadow_enabled = false
		await RenderingServer.frame_post_draw
		await RenderingServer.frame_post_draw
		var lit := root.get_texture().get_image()
		var sample := _image_pixel(camera.unproject_position(shadow_point), lit)
		var lit_luma := _sample_luma(lit, sample)
		sunlight.sun.shadow_enabled = true
		await RenderingServer.frame_post_draw
		await RenderingServer.frame_post_draw
		var shaded := root.get_texture().get_image()
		var shaded_luma := _sample_luma(shaded, sample)
		var contrast := lit_luma - shaded_luma
		print("SUNLIGHT_GL_YAW yaw=", yaw, " pixel=", sample,
			" lit=", snappedf(lit_luma, 0.0001), " shadow=", snappedf(shaded_luma, 0.0001),
			" contrast=", snappedf(contrast, 0.0001))
		_expect(contrast > 0.06, "真实 GL 在 yaw=%.0f 没有高柱→低格阴影（差值 %.4f）" % [yaw, contrast])
		if is_equal_approx(yaw, 225.0):
			day_lit_luma = lit_luma
			DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path("user://sunlight_3d_gl"))
			lit.save_png("user://sunlight_3d_gl/shadow_off.png")
			shaded.save_png("user://sunlight_3d_gl/shadow_on.png")

	# 人工夜晚的参数与 --time night 相同；直射消失且环境光真实变暗。
	sunlight.sun.shadow_enabled = false
	sunlight.apply_time(progress, 1.0)
	await RenderingServer.frame_post_draw
	await RenderingServer.frame_post_draw
	var night := root.get_texture().get_image()
	var night_luma := _sample_luma(night, _image_pixel(camera.unproject_position(shadow_point), night))
	print("SUNLIGHT_GL_NIGHT day=", snappedf(day_lit_luma, 0.0001),
		" night=", snappedf(night_luma, 0.0001))
	_expect(night_luma < day_lit_luma - 0.04, "真实 GL 夜晚画面没有变暗")
	_expect(sunlight.sun.light_energy == 0.0, "真实 GL 夜晚仍有直射光")
	night.save_png("user://sunlight_3d_gl/night.png")

	# 远离高柱的浅色平地，检查斜射日光下是否误采样为阴影。
	var flat_cell := Vector2i(4, 4)
	for z in range(2, 7):
		for x in range(2, 7):
			terrain.set_cell(Vector2i(x, z), [{
				"level": 1, "texture": texture, "modulate": Color(0.65, 0.65, 0.65),
				"render_offset": Vector2.ZERO, "occluder_class": &"terrain",
			}], 1.0)
	terrain.flush()
	var flat_center := IsoProjection.grid_to_world(flat_cell, 1.0)
	camera.focus_position = flat_center
	camera.zoom = 1.0
	camera.set_viewport_size(root.get_visible_rect().size)
	camera.snap_to_angle(225.0)
	for progress_sample in [0.285, 0.32, 0.35, 0.4, 0.45, 0.5]:
		sunlight.apply_time(progress_sample, 0.0)
		sunlight.sun.shadow_enabled = false
		await RenderingServer.frame_post_draw
		await RenderingServer.frame_post_draw
		var flat_lit := root.get_texture().get_image()
		sunlight.sun.shadow_enabled = true
		await RenderingServer.frame_post_draw
		await RenderingServer.frame_post_draw
		var flat_shadow := root.get_texture().get_image()
		var largest_drop := 0.0
		var center := Vector2i(_image_pixel(camera.unproject_position(flat_center), flat_lit).round())
		_expect(_luma(flat_lit.get_pixelv(center)) > 0.4, "平地采样点应落在受光顶面内")
		for y in range(center.y - 12, center.y + 13):
			for x in range(center.x - 24, center.x + 25):
				var drop := _luma(flat_lit.get_pixel(x, y)) - _luma(flat_shadow.get_pixel(x, y))
				largest_drop = maxf(largest_drop, drop)
		print("SUNLIGHT_GL_FLAT time=", progress_sample, " max_drop=", snappedf(largest_drop, 0.0001))
		_expect(largest_drop < 0.01, "平坦顶面出现自阴影（时刻 %.3f，亮度差 %.4f）" % [progress_sample, largest_drop])

	# 恢复高柱夹具的构图，记录 90 帧稳态开销。
	camera.zoom = 2.0
	camera.focus_position = shadow_point
	camera.snap_to_angle(45.0)
	sunlight.apply_time(progress, 0.0)
	sunlight.sun.shadow_enabled = true
	var started := Time.get_ticks_usec()
	for _frame in 90:
		await process_frame
	var wall_ms := float(Time.get_ticks_usec() - started) / 1000.0
	print("SUNLIGHT_GL_PERF frames=90 avg_wall_ms=", snappedf(wall_ms / 90.0, 0.001),
		" draw_calls=", int(Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME)),
		" chunks=", terrain.chunk_count(), " mesh_instances=", terrain.mesh_instance_count())
	_l1("real-GL cross-height shadow/day-night/performance checks completed; failures=%d" % failures.size())
	scene.queue_free()
	await process_frame
	if failures.is_empty():
		print("SUNLIGHT_3D_GL_CONTRACT_OK")
		quit(0)
	else:
		for failure in failures:
			push_error(failure)
			if OS.has_feature("l3"):
				breakpoint
		quit(1)


func _image_pixel(viewport_point: Vector2, image: Image) -> Vector2:
	var viewport_size := root.get_visible_rect().size
	return Vector2(
		viewport_point.x * image.get_width() / viewport_size.x,
		viewport_point.y * image.get_height() / viewport_size.y
	)


func _sample_luma(image: Image, point: Vector2) -> float:
	var total := 0.0
	var count := 0
	var center := Vector2i(point.round())
	for y in range(center.y - 1, center.y + 2):
		for x in range(center.x - 1, center.x + 2):
			if x < 0 or y < 0 or x >= image.get_width() or y >= image.get_height():
				continue
			total += _luma(image.get_pixel(x, y))
			count += 1
	return total / maxi(count, 1)


func _luma(color: Color) -> float:
	return color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722
