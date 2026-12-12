## tests/battle_3d_contract.gd — 固定战场 真实 Camera3D 战场集成契约
extends SceneTree

const Loader = preload("res://scripts/core/battlefield_loader.gd")
const IsoProjection = preload("res://scripts/iso/iso_projection_3d.gd")

var failures := 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	if not condition:
		failures += 1
		push_error(message)
		assert(condition, message)


## x=DirectionalLight3D 数量，y=WorldEnvironment 数量；递归覆盖场景内真实节点。
func _lighting_counts(node: Node) -> Vector2i:
	var counts := Vector2i.ZERO
	if node is DirectionalLight3D:
		counts.x += 1
	if node is WorldEnvironment:
		counts.y += 1
	for child in node.get_children():
		counts += _lighting_counts(child)
	return counts


func _expect_profession_icon(sprite: UnitSprite3D, camera: Camera3D) -> void:
	var badge := sprite.get_node_or_null("StatusBadges/ProfessionIcon") as Sprite3D
	_expect(badge != null and badge.is_visible_in_tree() and badge.texture != null,
		"存活战场单位应显示职业图标")
	if badge == null:
		return
	_expect(badge.texture == ProfessionVisual.profession_icon(sprite.unit[&"classId"]),
		"职业图标应与单位的职业 ID 对应")
	var head := sprite.global_position + Vector3.UP * sprite.get_head_y()
	_expect(camera.unproject_position(badge.global_position).y < camera.unproject_position(head).y,
		"职业图标应投影在人物头顶上方")


func _pixel_matches(pixel: Color, expected: Color) -> bool:
	var tolerance := 1.0 / 255.0 + 0.00001
	return absf(pixel.r - expected.r) <= tolerance and absf(pixel.g - expected.g) <= tolerance \
		and absf(pixel.b - expected.b) <= tolerance


func _run() -> void:
	var loaded := Loader.load_battlefield("res://tests/fixtures/battlefields/building_demo.json")
	if not loaded.get("ok", false):
		push_error("固定战场加载失败")
		quit(1)
		return
	var chapter: Dictionary = loaded.chapter
	root.get_node("SceneArgs").set("battle_args", {"chapter": chapter, "hosting": false})
	var b2 = load("res://scenes/Battle.tscn").instantiate()
	if b2.get_script() == null:
		_expect(false, "battle.gd 编译失败，测试不能作为通过依据")
		b2.queue_free()
		quit(1)
		return
	root.add_child(b2)
	await process_frame
	_expect(b2.mode == b2.Mode.ANIMATING, "B2 遭遇演出期间未锁定战斗输入")
	await b2.battle_ready
	_expect(b2.board.camera is Camera3D and b2.board.camera.current, "B2 未启用 Camera3D")
	_expect(b2.renderer._terrain_3d != null, "B2 未创建共享真实 3D 地形")
	_expect(b2._sunlight != null, "B2 未创建静态白昼 SunlightSystem")
	_expect(_lighting_counts(b2) == Vector2i(1, 1), "B2 应有且只有一个方向光和一个环境节点")
	var b2_sun: DirectionalLight3D = b2._sunlight.sun
	_expect(b2_sun != null and b2_sun.light_energy > 0.0, "B2 静态白昼没有有效直射光")
	_expect(b2_sun.global_basis.z.y > 0.0, "B2 太阳位于地平线以下")
	_expect(b2_sun.shadow_enabled, "B2 地形太阳未启用真实阴影")
	var b2_environment: Environment = b2._sunlight.world_environment.environment
	_expect(b2_environment != null and b2_environment.ambient_light_energy > 0.0, "B2 缺少有效环境光")
	_expect(b2_environment.background_mode == Environment.BG_CLEAR_COLOR
		and b2.find_child("FlowerMeadowBattleStage", true, false) == null,
		"独立战场的战术地图应保持原背景")
	_expect(b2.find_child("BattleSceneSelector", true, false) == null, "常规 B2 不应显示调试场景选择")
	_expect(b2._sunlight._clock == null, "B2 静态白昼不应绑定主世界时钟")
	_expect(not b2._unit_sprites.is_empty(), "B2 没有战棋单位")
	for sprite in b2._unit_sprites.values():
		_expect_profession_icon(sprite, b2.board.camera)
	var first_unit: Dictionary = b2.grid.units.values()[0]
	var first_sprite: UnitSprite3D = b2._unit_sprites[first_unit.id]
	var lighting_progress: float = b2._lighting_progress
	b2.set_lighting_cycle_progress(0.5)
	first_sprite.update_state()
	var day_brightness := first_sprite.portrait.modulate.r
	b2.set_lighting_cycle_progress(0.0)
	first_sprite.update_state()
	_expect(day_brightness < first_sprite.portrait.modulate.r and first_sprite.portrait.shaded,
		"B2 角色应在有太阳直射时压低亮度，并保留光照")
	b2.set_lighting_cycle_progress(lighting_progress)
	first_sprite.update_state()
	var expected_world := IsoProjection.grid_to_world(
		first_unit.position, float(b2.renderer.visual_top_level(first_unit.position.x, first_unit.position.y))
	)
	_expect(first_sprite.global_position.distance_to(expected_world) < 0.001, "B2 单位未落在可视柱顶")
	var foot_shadow := first_sprite.get_node_or_null("FootShadow") as Sprite3D
	_expect(foot_shadow != null and foot_shadow.is_visible_in_tree(), "B2 单位应有可见脚底阴影")
	var shadow_y := foot_shadow.global_position.y
	_expect(shadow_y > expected_world.y and shadow_y - expected_world.y < 0.02,
		"B2 脚底阴影应贴在柱顶")
	first_sprite.global_position.y += IsoProjection.LEVEL_HEIGHT * 0.5
	await process_frame
	await process_frame
	_expect(is_equal_approx(foot_shadow.global_position.y, shadow_y),
		"B2 角色高度插值时阴影应留在地表")
	first_sprite.update_state()
	var cell_screen: Vector2 = b2.renderer.top_center_for(first_unit.position.x, first_unit.position.y)
	_expect(b2.renderer.pick_cell(cell_screen, root.get_visible_rect().size) == first_unit.position,
		"B2 Camera3D 柱顶拾取失败")
	b2.range_overlay.highlight_range({"0,0": 1}, {}, {})
	await process_frame
	var marker: MeshInstance3D = b2.range_overlay._range_mesh
	_expect(marker != null and marker.get_world_3d() == first_sprite.get_world_3d(),
		"B2 范围遮罩应与单位使用同一个 3D 世界")
	var ground_mesh: Mesh = marker.mesh if marker != null else null
	# building_demo 的 four_directions 建筑在旋转时按视角换向，所在 chunk（CHUNK_SIZE=2）
	# 会整块重建（含其中的地形 mesh）属预期；断言只约束非建筑 chunk 的地形 mesh 稳定性。
	var building_chunks := {}
	var ua: Dictionary = b2.chapter.get("user_assets", {})
	for raw_b in (b2.chapter.get("buildings", []) as Array):
		var bd: Dictionary = raw_b
		var fp: Dictionary = ((ua.get(String(bd.get("asset_id", "")), {}) as Dictionary)
			.get("render", {}) as Dictionary).get("footprint", {})
		for dy in int(fp.get("h", 1)):
			for dx in int(fp.get("w", 1)):
				building_chunks[Vector2i(floori(float(int(bd.get("x", 0)) + dx) / 2),
					floori(float(int(bd.get("y", 0)) + dy) / 2))] = true
	var mesh_ids_before: Array = []
	for chunk_key in b2.renderer._terrain_3d._chunks:
		if building_chunks.has(chunk_key):
			continue
		for child in (b2.renderer._terrain_3d._chunks[chunk_key] as Node).get_children():
			if child is MeshInstance3D:
				mesh_ids_before.append(child.get_instance_id())
	var b2_target_before: float = b2.board.camera.target_yaw_radians
	var rotate_key := InputEventKey.new()
	rotate_key.keycode = KEY_X
	rotate_key.physical_keycode = KEY_X
	rotate_key.pressed = true
	root.push_input(rotate_key, true)
	_expect(absf(angle_difference(b2.board.camera.target_yaw_radians,
		wrapf(b2_target_before + PI * 0.5, 0.0, TAU))) < 0.001,
		"B2 X 键应顺时针旋转共享 Camera3D")
	_expect(b2.turn.phase == &"player" and not b2.turn_director.is_hosting(),
		"B2 X 键应保留玩家回合和托管状态")
	b2.board.camera.advance(1.0)
	await process_frame
	await process_frame
	_expect(first_sprite.global_position.is_equal_approx(expected_world), "B2 旋转改变了单位世界位置")
	_expect(marker != null and marker.mesh == ground_mesh, "B2 Camera3D 旋转不应重建范围网格")
	var mesh_ids_after: Array = []
	for chunk_key in b2.renderer._terrain_3d._chunks:
		if building_chunks.has(chunk_key):
			continue
		for child in (b2.renderer._terrain_3d._chunks[chunk_key] as Node).get_children():
			if child is MeshInstance3D:
				mesh_ids_after.append(child.get_instance_id())
	_expect(mesh_ids_after == mesh_ids_before, "B2 旋转重建了地形 mesh")
	b2.queue_free()
	await process_frame
	await _test_standalone_debug()
	if failures == 0:
		print("BATTLE_3D_CONTRACT_OK")
	quit(0 if failures == 0 else 1)


func _test_standalone_debug() -> void:
	var scene_args := root.get_node("SceneArgs")
	scene_args.set("battle_args", {})
	var battle = load("res://scenes/Battle.tscn").instantiate()
	root.add_child(battle)
	await battle.battle_ready

	var selector := battle.find_child("BattleSceneSelector", true, false) as OptionButton
	_expect(selector != null and selector.item_count >= 2 and selector.selected == 0,
		"单独运行战场应显示调试场景选择并默认选中花海")
	var stage = battle._immersive_stage
	_expect(stage.is_enabled() and battle.battle_ui.immersive_toggle.button_pressed
		and scene_args.get("battle_args").is_empty(),
		"单独运行应启用沉浸式演出且不写入全局战斗参数")
	var attacker: Dictionary = battle.chapter.playerUnits[0]
	var defender: Dictionary = battle.chapter.enemyUnits[0]
	var stage_positions: Array[Array] = []
	stage.presentation_finished.connect(func(_event, _skipped) -> void:
		var positions: Array = []
		for unit in [attacker, defender]:
			var sprite: Node3D = stage._sprites[unit.id]
			positions.append(IsoProjection.world_to_grid(sprite.global_position))
		stage_positions.append(positions)
	)
	battle.turn_director.set_pref(attacker.id, &"anim_speed", 8.0)
	battle.turn_director.set_pref(attacker.id, &"skip_anim", false)
	selector.select(1)
	selector.item_selected.emit(1)
	await _play_debug_attack(battle, attacker, defender)
	var stage_environment: Environment = stage.find_world_3d().environment
	_expect(stage_environment != null and stage_environment.background_mode == Environment.BG_CLEAR_COLOR
		and stage.get_node_or_null("StageBackdrop/OriginalBattleStage") != null
		and stage.get_node_or_null("StageBackdrop/FlowerMeadowBattleStage") == null,
		"切换至原版舞台后，下一次沉浸式演出应使用原背景")
	selector.select(0)
	selector.item_selected.emit(0)
	await _play_debug_attack(battle, attacker, defender)
	_expect(stage_environment != null and stage_environment.background_mode == Environment.BG_CANVAS
		and stage.get_node_or_null("StageBackdrop/FlowerMeadowBattleStage/Background") is TextureRect,
		"切回花海后，下一次沉浸式演出应使用花海背景")
	_expect(stage_positions == [
		[Vector2i(0, 5), Vector2i(0, -5)],
		[Vector2i(-4, 0), Vector2i(4, 0)],
	], "角色应实际站到两份场景各自定义的格位")
	_expect(battle._sunlight.world_environment.environment.background_mode == Environment.BG_CLEAR_COLOR,
		"切换演出背景应保留战术地图的背景")
	battle.queue_free()
	await process_frame


func _play_debug_attack(battle: Node, attacker: Dictionary, defender: Dictionary) -> void:
	attacker.hp = 999
	attacker.hasActed = false
	defender.hp = 999
	await battle._resolve_combat(attacker, defender, Callable())
