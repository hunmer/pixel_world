extends SceneTree

const Visual = preload("res://scripts/iso/weapon_visual.gd")
const Sheet = preload("res://scripts/characters/free_character_sheet.gd")
var failures := 0


func _initialize() -> void:
	call_deferred("_run")


func _check(ok: bool, message: String) -> void:
	if not ok:
		failures += 1
		push_error(message)


func _run() -> void:
	var paths = preload("res://scripts/studio/archive_paths.gd")
	var sync = preload("res://scripts/studio/studio_local_sync.gd").new(paths.source_path("game_data"))
	var loaded: Dictionary = sync.load_project(paths.BUILTIN_PROJECT_ID, "live")
	_check(loaded.ok, loaded.get("error", "Live campaign unavailable"))
	if not loaded.ok:
		quit(1)
		return
	var result: Dictionary = sync.load_level(loaded, "campaign/levels/1.json")
	_check(result.ok, result.get("error", "Live level unavailable"))
	if not result.ok:
		quit(1)
		return
	var chapter: Dictionary = result.chapter
	var camera := Camera3D.new()
	root.add_child(camera)
	camera.position.z = 5
	var board := IsoBoard.new()
	root.add_child(board)
	for prof: Dictionary in ProfessionData.PROFESSION_LIST:
		var unit := UnitFactory.create_random_unit(&"test", "Test", &"player", 1, Vector2i.ZERO, prof)
		var map_sprite := UnitSprite3D.new()
		board.add_child(map_sprite)
		map_sprite.setup(unit, board)
		for pose in [&"idle", &"run", &"attack", &"idle"]:
			map_sprite.set_pose(pose)
			_check(not map_sprite.portrait.has_node("HeldWeapon"), "%s map %s" % [prof.id, pose])
		var sprite := UnitSprite3D.new()
		root.add_child(sprite)
		var id := Visual.weapon_id(unit)
		var spec: Dictionary = chapter.user_assets.get("weapon_" + id, {}).get("weapon", {})
		_check(not spec.is_empty(), "%s implicit weapon dependency" % prof.id)
		sprite.copy_battle_visual(map_sprite)
		sprite.setup_stage(unit, camera, Vector3.RIGHT, chapter)
		var actor := sprite.portrait
		var layer := actor.get_node_or_null("HeldWeapon") as Sprite3D
		_check(layer != null and layer.texture != null, "%s idle weapon" % prof.id)
		if layer == null:
			sprite.free()
			map_sprite.free()
			continue
		_check(sprite._held.equipment.get("action") == spec.get("action"), "Live action for " + id)
		var original := actor.pixel_size
		sprite.set_pose(&"attack")
		for i in 16:
			sprite.set_attack_frame(i)
			var region := (actor.texture as AtlasTexture).region
			_check(region == Rect2(Sheet.frame_region(22 + i / 6, i % 6)), "%s frame %d" % [prof.id, i])
			_check(not actor.flip_h and not layer.flip_h, "right-facing attack")
			_check(layer.visible and layer.texture.get_image().get_used_rect().has_area(), "%s weapon %d" % [prof.id, i])
		sprite._stage_visual_facing = Vector3.LEFT
		sprite.set_attack_frame(6)
		_check(actor.flip_h and layer.flip_h, "left-facing attack")
		sprite.set_pose(&"idle")
		_check(is_equal_approx(actor.pixel_size, original) and actor.offset == Vector2.ZERO, "reset attack pose")
		sprite.free()
		_check(not map_sprite.portrait.has_node("HeldWeapon"), "%s after stage" % prof.id)
		map_sprite.free()
	board.free()
	camera.free()
	print("weapon_equip checks failed: ", failures)
	quit(1 if failures else 0)
