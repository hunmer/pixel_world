## tests/battle_3d_contract.gd — B1/B2 真实 Camera3D 战场集成契约
extends SceneTree

const WorldToChapter = preload("res://scripts/core/world_to_chapter.gd")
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
	var world = load("res://main.tscn").instantiate()
	if world.get_script() == null:
		_expect(false, "main.gd 编译失败，测试不能作为通过依据")
		world.queue_free()
		quit(1)
		return
	world.seed = 42
	root.add_child(world)
	await process_frame
	var chapter: Dictionary = WorldToChapter.world_to_chapter(
		world._terrain_sampler, world._player_cell, 4, 42
	)
	world._enter_battle_inline(chapter)
	var battle = world._battle_system
	await process_frame
	_expect(battle.mode == battle.Mode.ANIMATING, "B1 遭遇演出期间未锁定战斗输入")
	await battle.battle_ready
	_expect(battle.battle_ui != null, "BattleUI 初始化失败，开场链无效")
	if battle.battle_ui == null:
		world._exit_battle(&"contract")
		quit(1)
		return
	_expect(world._battle_active and world._battle_system != null, "B1 未能进入")
	_expect(world._cam is Camera3D and world._cam.current, "B1 未复用主世界 Camera3D")
	_expect(battle._b1_mode and battle.renderer == null, "B1 错误创建了 B2 地形")
	_expect(battle._sunlight == null, "B1 不应重复创建战斗太阳")
	_expect(_lighting_counts(world) == Vector2i(1, 1), "B1 主世界应有且只有一组太阳与环境节点")
	_expect(_lighting_counts(battle) == Vector2i.ZERO, "B1 战斗节点不应持有额外灯光或环境")
	_expect(not battle._unit_sprites.is_empty(), "B1 没有战棋单位")
	for sprite in battle._unit_sprites.values():
		_expect(sprite is Node3D, "B1 单位不是 Node3D")
		_expect(sprite.get("portrait") is Sprite3D, "B1 单位立绘不是 Sprite3D")
		_expect_profession_icon(sprite, world._cam)
		_expect(sprite.get_bar_y() < 0.1, "常驻血条应位于脚底")
		var original_hp: int = sprite.unit.hp
		sprite.unit.hp = EquipmentData.capacity_hp(sprite.unit)
		sprite.update_state()
		var full_bar: Image = sprite._hp_bar.texture.get_image()
		var faction_color: Color = sprite.FACTION_COLOR[sprite.unit.faction]
		_expect(full_bar.get_size() == Vector2i(24, 3), "血条应为 24×3 像素")
		_expect(_pixel_matches(full_bar.get_pixel(23, 1), faction_color), "满血应填满阵营色")
		sprite.unit.hp = 1
		sprite.update_state()
		var injured_bar: Image = sprite._hp_bar.texture.get_image()
		_expect(sprite._hp_bar.visible and _pixel_matches(injured_bar.get_pixel(0, 1), faction_color),
			"剩 1 HP 时仍应显示阵营色")
		_expect(_pixel_matches(injured_bar.get_pixel(23, 1), Color(0.07, 0.07, 0.07)),
			"损失的血量应显示为深色")
		sprite.unit.hp = original_hp
		sprite.update_state()
		sprite.set_hovered(true, true)
		_expect(sprite._hover_marker.visible and sprite._hover_marker.position.y > sprite.get_head_y(), "悬浮指针应出现在头顶")
		_expect(sprite._hover_marker.get_child(0).mesh != null, "指针必须使用有效模型")
		_expect(sprite._hover_material.albedo_color == sprite.FACTION_COLOR[&"enemy"], "攻击目标指针应为红色")
		var body_screen: Vector2 = world._cam.unproject_position(sprite.global_position + Vector3.UP * sprite.get_head_y() * 0.5)
		_expect(sprite.hit_test_screen(body_screen), "鼠标悬浮角色身体应命中")
		sprite.set_hovered(false)
		_expect(not sprite._hover_marker.visible, "移出角色应隐藏指针")
	var unit: Dictionary = battle.grid.units["u_enemy_0"]
	var unit_sprite: Node3D = battle._unit_sprites[unit.id]
	var unit_world_before: Vector3 = unit_sprite.global_position
	var unit_screen_before: Vector2 = world._cam.unproject_position(unit_world_before)
	world._cam.snap_to_angle(rad_to_deg(world._cam.yaw_radians) + 90.0)
	world._cam.advance(1.0)
	await process_frame
	_expect(unit_sprite.global_position.is_equal_approx(unit_world_before), "B1 旋转改变了单位逻辑世界位置")
	_expect(world._cam.unproject_position(unit_world_before).distance_to(unit_screen_before) > 1.0,
		"B1 旋转没有改变单位屏幕投影")
	var drag_start := InputEventMouseButton.new()
	drag_start.button_index = MOUSE_BUTTON_MIDDLE
	drag_start.pressed = true
	drag_start.ctrl_pressed = true
	drag_start.position = root.get_visible_rect().size * 0.5
	world._handle_battle_camera_input(drag_start)
	var drag_motion := InputEventMouseMotion.new()
	drag_motion.ctrl_pressed = true
	drag_motion.position = drag_start.position + Vector2(50, 0)
	var drag_yaw_before: float = world._cam.target_yaw_radians
	world._handle_battle_camera_input(drag_motion)
	_expect(absf(angle_difference(world._cam.target_yaw_radians, drag_yaw_before - 50.0 * 0.008)) < 0.001,
		"B1 Ctrl+中键拖转未驱动 Camera3D")
	var drag_end := InputEventMouseButton.new()
	drag_end.button_index = MOUSE_BUTTON_MIDDLE
	drag_end.pressed = false
	drag_end.position = drag_motion.position
	world._handle_battle_camera_input(drag_end)
	var world_cell: Vector2i = battle._world_origin + unit.position
	var picked: Vector2i = world.screen_to_cell(world._grid_to_screen(
		world_cell, float(world.cell_stand_level(world_cell))
	))
	_expect(picked == world_cell, "B1 Camera3D 单位格拾取失败")
	# 结算信号链：ResultPresentation.result_finished 之后才允许 main._exit_battle。
	for battle_unit in battle.grid.units.values():
		if battle_unit.faction == &"enemy":
			battle_unit.isDead = true
	battle._check_battle_end()
	await process_frame
	battle.battle_ui.skip_presentation()
	await process_frame
	await process_frame
	_expect(not world._battle_active and world._battle_system == null, "B1 结算后退出状态未恢复")
	_expect(world._player.visible == world._player_visible_backup, "B1 退出未恢复玩家可见性")

	world.queue_free()
	await process_frame
	await process_frame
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
	_expect(not b2._b1_mode, "B2 被误判为 B1")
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
	var first_sprite: Node3D = b2._unit_sprites[first_unit.id]
	var expected_world := IsoProjection.grid_to_world(
		first_unit.position, float(b2.renderer.visual_top_level(first_unit.position.x, first_unit.position.y))
	)
	_expect(first_sprite.global_position.distance_to(expected_world) < 0.001, "B2 单位未落在可视柱顶")
	var cell_screen: Vector2 = b2.renderer.top_center_for(first_unit.position.x, first_unit.position.y)
	_expect(b2.renderer.pick_cell(cell_screen, root.get_visible_rect().size) == first_unit.position,
		"B2 Camera3D 柱顶拾取失败")
	b2.range_overlay.highlight_range({"0,0": 1}, {}, {})
	await process_frame
	var marker: MeshInstance3D = b2.range_overlay._range_mesh
	_expect(marker != null and marker.get_world_3d() == first_sprite.get_world_3d(),
		"B2 范围遮罩应与单位使用同一个 3D 世界")
	var ground_mesh: Mesh = marker.mesh if marker != null else null
	var mesh_ids_before: Array = []
	for chunk in b2.renderer._terrain_3d._chunks.values():
		for child in chunk.get_children():
			mesh_ids_before.append(child.get_instance_id())
	var b2_target_before: float = b2.board.camera.target_yaw_radians
	var rotate_key := InputEventKey.new()
	rotate_key.keycode = KEY_E
	rotate_key.physical_keycode = KEY_E
	rotate_key.pressed = true
	root.push_input(rotate_key, true)
	_expect(absf(angle_difference(b2.board.camera.target_yaw_radians,
		wrapf(b2_target_before + PI * 0.5, 0.0, TAU))) < 0.001,
		"B2 E 键应顺时针旋转共享 Camera3D")
	_expect(b2.turn.phase == &"player" and not b2.turn_director.is_hosting(),
		"B2 E 键应保留玩家回合和托管状态")
	b2.board.camera.advance(1.0)
	await process_frame
	await process_frame
	_expect(first_sprite.global_position.is_equal_approx(expected_world), "B2 旋转改变了单位世界位置")
	_expect(marker != null and marker.mesh == ground_mesh, "B2 Camera3D 旋转不应重建范围网格")
	var mesh_ids_after: Array = []
	for chunk in b2.renderer._terrain_3d._chunks.values():
		for child in chunk.get_children():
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
