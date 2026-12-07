## tests/battle_movement_contract.gd — 跨高度移动、移动后镜头与敌方威胁箭头回归
extends SceneTree

const WorldToChapter = preload("res://scripts/core/world_to_chapter.gd")
const BlockLayout = preload("res://scripts/core/block_layout.gd")
const IsoProjection = preload("res://scripts/iso/iso_projection_3d.gd")

var failures := 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	if condition:
		return
	failures += 1
	push_error(message)


## 移动结束后站姿应与最后一步朝向一致。
func _expect_unit_facing_matches_last_step(sprite: UnitSprite3D, label: String) -> void:
	var cam: Camera3D = sprite._active_camera()
	var delta := CharacterSheet.facing_screen_delta(cam, sprite.global_position, sprite._facing_world)
	var clip := CharacterSheet.diagonal_clip(CharacterSheet.POSE_IDLE, delta)
	var frames: Array[AtlasTexture] = []
	for i in clip.y:
		frames.append(CharacterSheet.diagonal_frame(sprite._character_id, clip.x + i))
	_expect(sprite.portrait.texture != null and frames.has(sprite.portrait.texture),
		"%s 移动后斜向站立帧错误" % label)
	_expect(sprite.portrait.flip_h == (delta.x < 0.0), "%s 移动后镜像错误" % label)


func _run() -> void:
	_test_move_overlay()
	await _run_b2()
	await _run_b1()
	if failures == 0:
		print("BATTLE_MOVEMENT_CONTRACT_OK")
	else:
		printerr("BATTLE_MOVEMENT_CONTRACT_FAILED: %d 处失败" % failures)
	quit(0 if failures == 0 else 1)


func _test_move_overlay() -> void:
	var row := [&"plain", &"plain", &"plain"]
	var grid := GridSystem.new(3, 3, [row, row, row])
	var player := {&"id": &"player", &"position": Vector2i.ZERO, &"faction": &"player"}
	var ally := {&"id": &"ally", &"position": Vector2i(1, 0), &"faction": &"player"}
	var enemy := {&"id": &"enemy", &"position": Vector2i(1, 1), &"faction": &"enemy"}
	grid.place_unit(player, 0, 0)
	grid.place_unit(ally, 1, 0)
	grid.place_unit(enemy, 1, 1)
	var parent := Node2D.new()
	var overlay := RangeOverlay.new()
	parent.add_child(overlay)
	var origin := Vector2i(8, -5)
	overlay.setup_world(parent, grid, [], IsoCoords.to_screen, Callable(), func(_x, _y): return 2, origin)
	var moves := grid.compute_move_range(0, 0, &"foot", 8, &"player")
	overlay.highlight_range(moves, {}, player)
	var ground := overlay._range_mesh
	_expect(ground != null and ground.mesh != null, "移动范围应生成共享 3D 深度的地面网格")
	if ground == null or ground.mesh == null:
		parent.free()
		return
	var material := ground.mesh.surface_get_material(0) as StandardMaterial3D
	_expect(not material.no_depth_test and material.depth_draw_mode == BaseMaterial3D.DEPTH_DRAW_DISABLED,
		"地面遮罩应接受深度遮挡，且不写入深度")
	var arrays := ground.mesh.surface_get_arrays(0)
	var vertices: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
	var colors: PackedColorArray = arrays[Mesh.ARRAY_COLOR]
	var filled: Dictionary = {}
	var edges: Dictionary = {}
	var directions := [Vector2i.UP, Vector2i.RIGHT, Vector2i.DOWN, Vector2i.LEFT]
	for i in range(0, vertices.size(), 6):
		var center := (vertices[i] + vertices[i + 2]) * 0.5
		var world_cell := IsoProjection.world_to_grid(center)
		var cell := world_cell - origin
		if colors[i].a < 1.0:
			filled[cell] = true
		else:
			var boundary_mid := (vertices[i] + vertices[i + 1]) * 0.5
			var delta := IsoProjection.world_to_grid_position(boundary_mid) - Vector2(world_cell)
			var edge := directions.find(Vector2i((delta * 2.0).round()))
			_expect(edge >= 0, "描边应贴在格子外沿")
			if edge >= 0:
				edges[cell] = int(edges.get(cell, 0)) | (1 << edge)
	_expect(absf(vertices[0].y - 2.0 * IsoProjection.LEVEL_HEIGHT) < 0.01, "地面遮罩应贴合实际顶面高度")
	_expect(moves.has("1,0") and filled.size() == 6 and not filled.has(Vector2i.ZERO)
		and not filled.has(Vector2i(1, 0)) and not filled.has(Vector2i(1, 1)),
		"角色占用格不应铺移动色块，友军格仍允许经过")
	_expect(edges == {
		Vector2i(0, 0): 0b1001, Vector2i(1, 0): 0b0001, Vector2i(2, 0): 0b0011,
		Vector2i(0, 1): 0b1000, Vector2i(2, 1): 0b0010,
		Vector2i(0, 2): 0b1100, Vector2i(1, 2): 0b0100, Vector2i(2, 2): 0b0110,
	}, "只应描绘移动范围的外沿，范围内的共用边与孔洞不描边")
	overlay.clear_range_highlight()
	_expect(not is_instance_valid(ground), "清除移动高亮时应同时移除色块和描边")
	parent.free()


func _run_b2() -> void:
	var player := UnitFactory.create_random_unit(
		&"move_player", "移动测试", &"player", 1, Vector2i(0, 0),
		ProfessionData.get_profession(&"swordsman")
	)
	var enemy := UnitFactory.create_random_unit(
		&"move_enemy", "弓手", &"enemy", 1, Vector2i(3, 1),
		ProfessionData.get_profession(&"archer")
	)
	var second_enemy := UnitFactory.create_random_unit(
		&"move_enemy_2", "弓手二", &"enemy", 1, Vector2i(2, 2),
		ProfessionData.get_profession(&"archer")
	)
	var rows: Array = []
	for y in range(3):
		var row: Array = []
		for x in range(4):
			row.append(&"mountain" if Vector2i(x, y) == Vector2i(1, 0) else &"plain")
		rows.append(row)
	var chapter := {
		"id": &"movement_contract", "name": "移动契约", "width": 4, "height": 3,
		"map": rows, "playerUnits": [player], "enemyUnits": [enemy, second_enemy],
	}
	root.get_node("SceneArgs").set("battle_args", {"chapter": chapter, "hosting": false})
	var battle = load("res://scenes/Battle.tscn").instantiate()
	root.add_child(battle)
	# 开场链（转场/对峙演出）结束后才进入首个玩家回合，固定等待会读到"遭遇战"临时文案。
	await battle.battle_ready
	await process_frame
	await process_frame
	_expect(battle.battle_ui.phase_label.text == "第 1 轮 · 我方行动", "B2 顶部未显示中文当前轮数")
	var player_status: Label = battle.battle_ui._turn_status_labels[&"player"]
	var enemy_status: Label = battle.battle_ui._turn_status_labels[&"enemy"]
	_expect(player_status.text.contains("移动测试 未行动 HP")
		and enemy_status.text.contains("弓手 未行动 HP"), "B2 顶部阵营角色/行动/HP状态不完整")
	var target := Vector2i(1, 0)
	var start_screen: Vector2 = battle._b2_cell_to_screen(0, 0)
	var selection_play_times: Dictionary = root.get_node("Sfx").get("_last_play_at")
	selection_play_times.erase(&"ui_select")
	battle._on_tile_click(0, 0)
	_expect(selection_play_times.has(&"ui_select"), "点选我方单位应播放选中音效")
	selection_play_times.erase(&"ui_select")
	battle._hud_select_unit(String(player.id))
	_expect(not selection_play_times.has(&"ui_select"), "重复点选当前单位不应重播选中音效")
	_expect(battle.current_move_range.has("1,0"), "B2 高差目标不在移动指示范围")
	battle._last_path_update_msec = -100
	battle._update_hover_path(target)
	_expect(battle.range_overlay.has_method("threat_arrow_count")
		and battle.range_overlay.threat_arrow_count() == 2,
		"悬停受两名弓手威胁的可达格时应各有一条敌方红色抛物线")
	_expect(battle.range_overlay._path_marker != null
		and battle.range_overlay._path_marker.segments.size() > 0,
		"威胁抛物线不应清掉蓝色移动路径")
	battle._last_path_update_msec = -100
	battle._update_hover_path(Vector2i(3, 1))
	_expect(battle.range_overlay.threat_arrow_count() == 0,
		"从受威胁落点切换到敌方攻击路径时应清除旧威胁抛物线")
	battle._last_path_update_msec = -100
	battle._update_hover_path(target)
	battle._last_path_update_msec = -100
	battle._update_hover_path(Vector2i(0, 1))
	_expect(battle.range_overlay.threat_arrow_count() == 2,
		"非当前站位的边缘格超出敌人原位射程，但移动后可攻击时必须显示连线")
	battle._last_path_update_msec = -100
	battle._update_hover_path(Vector2i.ZERO)
	_expect(battle.range_overlay.threat_arrow_count() == 2,
		"敌人原位射程外、但下回合移动后可攻击的边缘落点也必须显示连线")
	var first_mov: int = enemy.stats.mov
	var second_mov: int = second_enemy.stats.mov
	enemy.stats.mov = 0
	second_enemy.stats.mov = 0
	battle._last_path_update_msec = -100
	battle._update_hover_path(Vector2i.ZERO)
	_expect(battle.range_overlay.threat_arrow_count() == 0,
		"敌人无法移动且原位打不到落点时应清除连线")
	enemy.stats.mov = first_mov
	second_enemy.stats.mov = second_mov
	battle._last_path_update_msec = -100
	battle._update_hover_path(target)
	var target_screen: Vector2 = battle._b2_cell_to_screen(target.x, target.y)
	battle._on_tile_click_at_screen(target_screen)
	await create_timer(0.5).timeout
	_expect(player.position == target and battle.grid.unit_at(target.x, target.y).get("id", &"") == player.id,
		"B2 点击不同 z 的移动格后单位未到目标（position=%s）" % str(player.position))
	_expect(battle.mode == battle.Mode.MENU and battle.battle_ui.has_open_menu(),
		"B2 跨高度移动完成后行动菜单未打开")
	_expect(battle.range_overlay.threat_arrow_count() == 2,
		"进入移动后行动菜单时应继续显示落点威胁")
	var sprite: UnitSprite3D = battle._unit_sprites[player.id]
	_expect_unit_facing_matches_last_step(sprite, "B2")
	# 临时扩大契约单位的普攻射程，直接验证移动后落点的敌人闪烁集合与清理。
	var original_attack_range: Array = player.attackRange
	player.attackRange = [1, 3]
	battle._update_attack_preview_targets(target)
	var enemy_sprite: UnitSprite3D = battle._unit_sprites[enemy.id]
	var second_enemy_sprite: UnitSprite3D = battle._unit_sprites[second_enemy.id]
	_expect(enemy_sprite.is_attack_preview_active() and second_enemy_sprite.is_attack_preview_active(),
		"移动后落点进入武器射程的敌人应启用闪烁预览")
	battle._clear_attack_preview_targets()
	_expect(not enemy_sprite.is_attack_preview_active() and not second_enemy_sprite.is_attack_preview_active(),
		"落点预览清除后敌人闪烁状态必须清空")
	player.attackRange = original_attack_range
	# 技能菜单先返回，顶层菜单才撤销移动。
	var skill_button := battle.battle_ui.menu_container.find_child("BattleActionSkill", true, false) as Button
	if skill_button != null and not skill_button.disabled:
		skill_button.pressed.emit()
	_expect(skill_button != null and not skill_button.disabled and battle.battle_ui.has_open_menu(),
		"应通过真实技能按钮打开技能面板")
	battle._show_support_range(player, &"heal")
	_expect(not battle.range_overlay._support_markers.is_empty(), "选择治疗指令应显示绿色辅助范围")
	battle._show_support_range(player, &"smite")
	_expect(battle.range_overlay._support_markers.is_empty(), "切换攻击指令应清除辅助范围")
	var cancel := InputEventKey.new()
	cancel.keycode = KEY_ESCAPE
	cancel.pressed = true
	battle._input(cancel)
	_expect(player.position == target and player.hasMoved and not battle._pending_move_undo.is_empty(),
		"技能菜单第一次 Esc 应保留移动和撤销记录")
	_expect(battle.battle_ui.menu_container.find_child("BattleActionSkill", true, false) != null
		and not battle.battle_ui.has_action_submenu(), "技能菜单第一次 Esc 应返回行动菜单")
	_expect(battle.grid.unit_at(target.x, target.y).get(&"id", &"") == player.id
		and sprite.global_position.is_equal_approx(sprite._b2_cell_world(target)), "返回菜单时应保留网格占位及立绘位置")
	battle._input(cancel)
	_expect(player.position == Vector2i.ZERO and not player.hasMoved, "行动菜单 Esc 应恢复初始位置与移动状态")
	_expect(battle.grid.unit_at(0, 0).get(&"id", &"") == player.id
		and battle.grid.unit_at(target.x, target.y).is_empty(), "Esc 后网格占位错误")
	_expect(sprite.global_position.is_equal_approx(sprite._b2_cell_world(Vector2i.ZERO)), "Esc 后立绘未回原位")
	_expect(battle.mode == battle.Mode.UNIT_SELECTED and battle._pending_move_undo.is_empty(), "Esc 后应回到选中态")
	battle._perform_move(player, target)
	await create_timer(0.5).timeout
	# 预览保持到明确确认或取消，超过旧的自动出手延时也不能结算。
	var enemy_hp: int = enemy.hp
	battle.battle_ui.close_menu()
	battle.battle_ui.preview_attack(player, enemy)
	await create_timer(1.3).timeout
	_expect(enemy.hp == enemy_hp and not player.hasActed and not battle.battle_ui.preview_engagement_pair().is_empty(),
		"等待时应保留预览，目标和行动状态不应变化")
	battle._input(cancel)
	_expect(battle.battle_ui.preview_engagement_pair().is_empty(), "取消后应清空攻击预览")
	_expect(player.position == target and not battle.battle_ui.has_action_submenu(),
		"预览第一次 Esc 应回到行动菜单并保留移动")
	battle._input(cancel)
	_expect(player.position == Vector2i.ZERO, "行动菜单 Esc 应撤回初始位置")
	# 悬停 / 固定 / 全体危险层可以与玩家移动范围共存。
	battle._hovered_enemy = enemy
	battle._refresh_enemy_danger()
	_expect(not battle.range_overlay._danger_markers.is_empty(), "悬停敌人未显示危险范围")
	battle._toggle_enemy_danger()
	battle._hovered_enemy = {}
	battle._refresh_enemy_danger()
	_expect(not battle.range_overlay._danger_markers.is_empty(), "固定敌人范围在离开光标后消失")
	battle._pinned_enemy_ids.clear()
	battle._toggle_all_enemy_danger()
	_expect(not battle.range_overlay._danger_markers.is_empty(), "全体敌人危险范围未显示")
	battle._toggle_all_enemy_danger()
	_expect(battle.range_overlay._danger_markers.is_empty(), "关闭全体危险范围后未清理")
	battle._perform_move(player, target)
	await create_timer(0.5).timeout
	player.hasActed = true
	battle.battle_ui.update_unit_sprite(player)
	await process_frame
	await process_frame
	_expect(sprite.visible and is_equal_approx(sprite.portrait.modulate.a, 1.0),
		"B2 行动结束后存活单位被半透明裁剪/隐藏")
	_expect(player_status.text.contains("移动测试 已行动 HP"), "B2 行动结束后顶部状态未实时刷新")
	var focus_before: Vector3 = battle.board.camera.focus_position
	var press := InputEventMouseButton.new()
	press.button_index = MOUSE_BUTTON_MIDDLE
	press.pressed = true
	press.position = Vector2(900, 600)
	battle._unhandled_input(press)
	var drag := InputEventMouseMotion.new()
	drag.position = Vector2(950, 630)
	drag.relative = Vector2(50, 30)
	battle._unhandled_input(drag)
	_expect(not battle.board.camera.focus_position.is_equal_approx(focus_before),
		"B2 移动完成后中键拖拽不能平移镜头")
	press.pressed = false
	press.position = drag.position
	battle._unhandled_input(press)
	# 地图点选射程内敌人也进入目标菜单，悬停预览、点选出手。
	battle.battle_ui.close_menu()
	player.hasActed = false
	battle.grid.place_unit(enemy, 2, 0)
	var attacks := [0]
	battle.battle_ui.on_resolve_combat = func(attacker: Dictionary, defender: Dictionary, _done: Callable) -> void:
		if attacker.id == player.id and defender.id == enemy.id:
			attacks[0] += 1
	battle._select_unit(player)
	battle._on_tile_click(player.position.x, player.position.y)
	var attack_command := battle.battle_ui.menu_container.find_child("BattleActionAttack", true, false) as Button
	_expect(attack_command != null and not attack_command.disabled, "单个目标时攻击指令应可用")
	if attack_command != null and not attack_command.disabled:
		attack_command.pressed.emit()
		var targets: Array[Node] = battle.battle_ui.menu_container.find_children("AttackTarget_*", "Button", true, false)
		_expect(targets.size() == 1 and battle.battle_ui.get_srpg_forecast().is_empty(),
			"攻击指令应打开单目标菜单，并等待悬停才显示预测")
		battle._input(cancel)
		_expect(battle.battle_ui.has_open_menu() and not battle.battle_ui.has_action_submenu(),
			"取消目标菜单应返回行动菜单")
	battle.battle_ui.close_menu()
	battle._select_unit(player)
	battle._on_tile_click(2, 0)
	var attack := battle.battle_ui.menu_container.find_child("AttackTarget_%s" % enemy.id, true, false) as Button
	_expect(battle.battle_ui.has_action_submenu() and attack != null,
		"地图在射程内点选单个敌人也应打开目标菜单")
	if attack != null:
		attack.mouse_entered.emit()
		var forecast: Dictionary = battle.battle_ui.get_srpg_forecast()
		_expect(attacks[0] == 0 and forecast.get("defender", {}).get("id") == String(enemy.id),
			"悬停目标应展示底部预测且不提交攻击")
		attack.mouse_exited.emit()
		_expect(battle.battle_ui.get_srpg_forecast().is_empty(), "移开目标后应清空预测")
		attack.mouse_entered.emit()
		attack.pressed.emit()
	_expect(attacks[0] == 1 and battle.battle_ui.get_srpg_forecast().is_empty()
		and not battle.battle_ui.has_open_menu(), "点选目标后应提交一次攻击并关闭菜单、预测")
	battle.queue_free()
	await process_frame
	await process_frame


func _run_b1() -> void:
	var world = load("res://main.tscn").instantiate()
	world.seed = 42
	root.add_child(world)
	await process_frame
	var chapter: Dictionary = WorldToChapter.world_to_chapter(
		world._terrain_sampler, world._player_cell, 4, 42
	)
	world._enter_battle_inline(chapter)
	var battle = world._battle_system
	# B1 同样有开场链：等 BattleReady 再断言顶部轮数，固定等待会读到"遭遇战"。
	await battle.battle_ready
	await process_frame
	await process_frame
	var player: Dictionary = chapter.playerUnits[0]
	_expect(battle.battle_ui.phase_label.text == "第 1 轮 · 我方行动", "B1 顶部未显示中文当前轮数")
	var player_status: Label = battle.battle_ui._turn_status_labels[&"player"]
	_expect(player_status.text.contains(String(player[&"name"]))
		and player_status.text.contains("未行动 HP"), "B1 顶部我方角色/行动/HP状态不完整")
	battle._select_unit(player)
	var start: Vector2i = player.position
	var start_screen: Vector2 = battle._b1_cell_to_screen(start.x, start.y)
	var start_level: int = battle._b1_cell_level(start.x, start.y)
	var target := Vector2i(-1, -1)
	for key in battle.current_move_range.keys():
		var parts := (key as String).split(",")
		var candidate := Vector2i(parts[0].to_int(), parts[1].to_int())
		if candidate != start and battle.grid.unit_at(candidate.x, candidate.y).is_empty() \
				and battle._b1_cell_level(candidate.x, candidate.y) != start_level:
			target = candidate
			break
	_expect(target.x >= 0, "B1 契约场景未找到可达异高度格")
	if target.x >= 0:
		var target_screen: Vector2 = battle._b1_cell_to_screen(target.x, target.y)
		battle._on_tile_click_at_screen(target_screen)
		await create_timer(1.5).timeout
		_expect(player.position == target,
			"B1 点击不同 z 的移动格后单位未到目标（target=%s position=%s）" % [str(target), str(player.position)])
		_expect(battle.mode == battle.Mode.MENU and battle.battle_ui.has_open_menu(),
			"B1 跨高度移动完成后行动菜单未打开")
		var sprite: UnitSprite3D = battle._unit_sprites[player.id]
		_expect_unit_facing_matches_last_step(sprite, "B1")
		player.hasActed = true
		battle.battle_ui.update_unit_sprite(player)
		await process_frame
		await process_frame
		_expect(sprite.visible and is_equal_approx(sprite.portrait.modulate.a, 1.0),
			"B1 行动结束后存活单位被半透明裁剪/隐藏")
		_expect(player_status.text.contains("已行动 HP"), "B1 行动结束后顶部状态未实时刷新")
		var focus_before: Vector3 = world._cam.focus_position
		var press := InputEventMouseButton.new()
		press.button_index = MOUSE_BUTTON_MIDDLE
		press.pressed = true
		press.position = Vector2(900, 600)
		world._handle_battle_camera_input(press)
		var drag := InputEventMouseMotion.new()
		drag.position = Vector2(950, 630)
		drag.relative = Vector2(50, 30)
		world._handle_battle_camera_input(drag)
		# process_frame 在节点 _process 前发出；第二帧前已至少完成一次相机应用。
		await process_frame
		await process_frame
		_expect(not world._cam.focus_position.is_equal_approx(focus_before),
			"B1 移动完成后中键拖拽不能平移镜头（offset=%s active=%s before=%s after=%s）" % [
				str(world._battle_cam_offset), str(world._battle_pan_active), str(focus_before), str(world._cam.focus_position)
			])
		press.pressed = false
		press.position = drag.position
		world._handle_battle_camera_input(press)
	world._exit_battle(&"contract")
	world.queue_free()
	await process_frame
	await process_frame
