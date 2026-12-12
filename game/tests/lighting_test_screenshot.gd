extends SceneTree
## lighting_test_screenshot.gd — Headless 渲染 LightingTest 并保存截图用于视觉验收。

const OUTPUT_PATH := "res://../.tmp/lighting_test_headless.png"

func _initialize() -> void:
	call_deferred("_capture")


func _capture() -> void:
	var packed := load("res://scenes/LightingTest.tscn") as PackedScene
	if packed == null:
		push_error("lighting_test_screenshot: failed to load LightingTest.tscn")
		quit(1)
		return
	var scene := packed.instantiate()
	root.add_child(scene)
	await process_frame
	await process_frame
	RenderingServer.force_draw(false, 0.0)
	var image := root.get_texture().get_image()
	if image == null or image.is_empty():
		push_error("lighting_test_screenshot: viewport image unavailable")
		quit(2)
		return
	var output := ProjectSettings.globalize_path(OUTPUT_PATH)
	DirAccess.make_dir_recursive_absolute(output.get_base_dir())
	var err := image.save_png(output)
	if err != OK:
		push_error("lighting_test_screenshot: save_png failed: %s" % error_string(err))
		quit(3)
		return
	print("lighting_test_screenshot: saved %s (%dx%d)" % [output, image.get_width(), image.get_height()])
	quit(0)
