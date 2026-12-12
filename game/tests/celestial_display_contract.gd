extends SceneTree
## celestial_display_contract.gd — 验证光照样例里日月节点按时刻切换，非画面验收。

func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	var scene := (load("res://scenes/LightingTest.tscn") as PackedScene).instantiate()
	root.add_child(scene)
	scene.set_process(false)
	var sun_sprite := scene.get_node("CelestialDisplay/SunSprite") as Sprite2D
	var moon_sprite := scene.get_node("CelestialDisplay/MoonSprite") as Sprite2D
	scene.set_cycle_progress(0.5)
	var ok := sun_sprite.visible and not moon_sprite.visible
	ok = ok and sun_sprite.texture.get_size() == Vector2(48, 48)
	var noon_position := sun_sprite.position
	scene.set_cycle_progress(0.35)
	ok = ok and sun_sprite.visible and sun_sprite.position.x < noon_position.x
	scene.set_cycle_progress(0.0)
	ok = ok and moon_sprite.visible and not sun_sprite.visible
	ok = ok and moon_sprite.texture.get_size() == Vector2(48, 48)
	scene.set_cycle_progress(0.75)
	ok = ok and not sun_sprite.visible and not moon_sprite.visible
	if not ok:
		printerr("celestial_display_contract: FAIL")
	else:
		print("celestial_display_contract: PASS")
	scene.free()
	quit(0 if ok else 1)
