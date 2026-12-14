## tests/battle_movement_contract.gd — 跨高度移动、移动后镜头与敌方威胁箭头回归
extends SceneTree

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
	_test_path_around_obstacles()
	_test_move_overlay()
	await _run_b2()
	if failures == 0:
		print("BATTLE_MOVEMENT_CONTRACT_OK")
	else:
		printerr("BATTLE_MOVEMENT_CONTRACT_FAILED: %d 处失败" % failures)
	quit(0 if failures == 0 else 1)


func _test_path_around_obstacles() -> void:
	var row: Array = [&"plain", &"plain", &"plain", &"plain"]
	var grid := GridSystem.new(4, 3, [row, row, row])
	var start := Vector2i(0, 1)
	var goal := Vector2i(3, 1)
	var ally_cell := Vector2i(1, 1)
	var enemy_cell := Vector2i(1, 0)
	var building_cell := Vector2i(2, 1)
	grid.apply_buildings([{"asset_id": "wall", "instance_id": "wall_a", "x": 2, "y": 1}], {})
	grid.place_unit({&"id": &"mover", &"position": start, &"faction": &"player"}, start.x, start.y)
	grid.place_unit({&"id": &"ally", &"position": ally_cell, &"faction": &"player"}, ally_cell.x, ally_cell.y)
	grid.place_unit({&"id": &"enemy", &"position": enemy_cell, &"faction": &"enemy"}, enemy_cell.x, enemy_cell.y)
	var path: Array = grid.find_path(start, goal, &"foot", 5)
	_expect(path == [start, Vector2i(0, 2), Vector2i(1, 2), Vector2i(2, 2), Vector2i(3, 2), goal],
		"路线应逐格绕开友军、敌军和建筑")
	var moves: Dictionary = grid.compute_move_range(start.x, start.y, &"foot", 5, &"player")
	_expect(moves.get("3,1") == 5 and not moves.has("1,1") and not moves.has("1,0") and not moves.has("2,1"),
		"可达范围应排除占用格，并计算实际绕行成本")
	for blocked: Vector2i in [ally_cell, enemy_cell, building_cell]:
		_expect(grid.find_path(start, blocked, &"foot", 5).is_empty(), "不能移动到占用格 %s" % blocked)
	_expect(grid.find_path(start, goal, &"foot", 4).is_empty()
		and not grid.compute_move_range(start.x, start.y, &"foot", 4, &"player").has("3,1"),
		"绕行成本超出移动力时应视为不可达")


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
	_expect(not moves.has("1,0") and filled.size() == 6 and not filled.has(Vector2i.ZERO)
		and not filled.has(Vector2i(1, 0)) and not filled.has(Vector2i(1, 1)),
		"友军和敌军占用格均不在移动范围内，也不应铺移动色块")
	_expect(edges == {
		Vector2i(0, 0): 0b1011, Vector2i(2, 0): 0b1011,
		Vector2i(0, 1): 0b1010, Vector2i(2, 1): 0b1010,
		Vector2i(0, 2): 0b1100, Vector2i(1, 2): 0b0101, Vector2i(2, 2): 0b0110,
	}, "描边应沿可达区域外沿，避开与外围相连的占用格")
	overlay.clear_range_highlight()
	_expect(not is_instance_valid(ground), "清除移动高亮时应同时移除色块和描边")
	parent.free()


func _menu_key(key: Key) -> void:
	var event := InputEventKey.new()
	event.keycode = key
	event.pressed = true
	root.push_input(event, true)
	event.pressed = false
	root.push_input(event, true)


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
	battle._perform_move(player, enemy.position)
	_expect(player.position == Vector2i.ZERO and not player.hasMoved
		and battle.mode == battle.Mode.UNIT_SELECTED and battle._pending_move_undo.is_empty()
		and not battle.battle_ui.has_open_menu(), "目标被占用时应保留选中状态和原位")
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
	var skill_button := battle.battle_ui.menu_container.find_child("BattleActionAttack", true, false) as Button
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
	_expect(battle.battle_ui.menu_container.find_child("BattleActionAttack", true, false) != null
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
	# 地图点选射程内敌人也进入目标菜单，悬停预览、点选后配置进攻。
	battle.battle_ui.close_menu()
	player.hasActed = false
	battle.grid.place_unit(enemy, 2, 0)
	player.skills = [&"smite"]
	WeaponData.add_weapon(player, &"steelSword", 2)
	WeaponData.add_weapon(player, &"steelSword", 7)
	player.mp = 10
	var attacks := [0]
	battle.battle_ui.on_resolve_combat = func(attacker: Dictionary, defender: Dictionary, _done: Callable) -> void:
		if attacker.id == player.id and defender.id == enemy.id:
			attacks[0] += 1
	battle._select_unit(player)
	battle._on_tile_click(player.position.x, player.position.y)
	var ui = battle.battle_ui
	var menu: Control = ui.menu_container
	var attack_command := menu.find_child("BattleActionAttack", true, false) as Button
	_expect(attack_command != null and not attack_command.disabled and menu.find_child("BattleActionSkill", true, false) == null, "行动菜单应合并攻击和战技")
	attack_command.pressed.emit()
	await process_frame
	_expect(menu.find_child("PlanNormal", true, false) != null and menu.find_child("WeaponPicker", true, false) == null, "先展示战技列表")
	var solo := (menu.get_node("SrpgBattlePicker") as Control).get_rect()
	var center := (menu.get_node("SrpgBattleActionMenu") as Control).get_rect().get_center().y
	_expect(absf(solo.get_center().y - center) <= 1.0, "单独战技面板与左侧菜单中心对齐")
	_menu_key(KEY_DOWN)
	_expect(root.gui_get_focus_owner().name == "PlanSkill_smite", "下键选中重击")
	_menu_key(KEY_ENTER)
	await process_frame
	var upper := menu.find_child("SrpgBattlePicker", true, false) as Control
	var lower := menu.find_child("WeaponPicker", true, false) as Control
	_expect(upper != null and lower != null and upper.get_global_rect().end.y <= lower.global_position.y, "战技在上，武器在下")
	var combined := upper.get_rect().merge(lower.get_rect())
	_expect(combined.position.y < solo.position.y and combined.end.y > solo.end.y, "武器出现后整体向上下展开")
	_expect(absf(combined.get_center().y - center) <= 1.0 or combined.end.y >= menu.size.y - 120.0, "双面板整体居中，底部空间不足时向上避让")
	_menu_key(KEY_DOWN)
	_expect(root.gui_get_focus_owner().name == "PlanWeapon_steelSword", "下键选中钢剑")
	_menu_key(KEY_ENTER)
	var target_name := "AttackTarget_%s" % enemy.id
	menu.find_child(target_name, true, false).pressed.emit()
	var armed: Dictionary = ui.get_srpg_forecast()
	_expect(armed.kind == "skill" and armed.attacker.weapon == "钢剑" and armed.defender.damage > -SkillSystem.preview(player, enemy, &"smite").hp_delta, "钢剑应增强重击预测")
	_expect(not player.has("equipment") and player.mp == 10 and not player.hasActed, "试装不能修改单位")
	battle._input(cancel)
	_expect(not ui.has_attack_plan() and player.mp == 10 and attacks[0] == 0 and player.weaponBag[1].uses == 2, "取消进攻不能扣费")
	menu.find_child(target_name, true, false).pressed.emit()
	var finished := [0]
	var finish_action: Callable = ui.on_finish_player_action
	ui.on_finish_player_action = func(_unit, _label): finished[0] += 1
	ui.on_resolve_skill = func(caster, targets, id):
		_expect(WeaponData.unit_weapon(caster).id == &"steelSword" and id == &"smite", "结算应采用钢剑和重击")
		SkillSystem.execute(caster, [targets[0].duplicate(true)], id)
	var strike := menu.find_child("PlanConfirm", true, false) as Button
	strike.pressed.emit()
	strike.pressed.emit()
	_expect(finished[0] == 1 and player.mp == 6 and not player.has("equipment"), "战技仅扣费一次并恢复装备")
	_expect(player.weaponBag[1].uses == 1 and player.weaponBag[2].uses == 7 and player.weaponBag[0].uses == 46, "仅消耗所选背包格的耐久")
	ui.on_finish_player_action = finish_action
	battle._select_unit(player)
	battle._on_tile_click(2, 0)
	menu.find_child("PlanNormal", true, false).pressed.emit()
	menu.find_child("PlanWeapon_ironSword", true, false).pressed.emit()
	var attack := menu.find_child(target_name, true, false) as Button
	attack.mouse_entered.emit()
	_expect(attacks[0] == 0 and ui.get_srpg_forecast().defender.id == String(enemy.id), "悬停仅显示预测")
	attack.mouse_exited.emit()
	_expect(ui.get_srpg_forecast().is_empty(), "移开目标清空预测")
	attack.pressed.emit()
	menu.find_child("PlanConfirm", true, false).pressed.emit()
	_expect(attacks[0] == 1 and ui.get_srpg_forecast().is_empty() and not ui.has_open_menu(), "确认后应提交一次攻击并关闭菜单、预测")
	# 敌人占据 (2,0)，从 (1,0) 到 (3,0) 必须向下绕行，最后向上落位。
	player.hasMoved = false
	player.stats.mov = 4
	battle._select_unit(player)
	selection_play_times.erase(&"step_plain")
	battle._on_tile_click(3, 0)
	_expect(not selection_play_times.has(&"step_plain"), "开始移动时应等待落脚再播放脚步")
	await create_timer(0.35).timeout
	var first_step_at := float(selection_play_times.get(&"step_plain", -1.0))
	_expect(first_step_at >= 0.0 and battle.mode == battle.Mode.ANIMATING,
		"绕行的第一格应在移动动画期间播放脚步")
	await create_timer(0.65).timeout
	_expect(float(selection_play_times.get(&"step_plain", -1.0)) > first_step_at,
		"绕行后续格应继续播放脚步")
	var detour_goal := Vector2i(3, 0)
	_expect(player.position == detour_goal and FacingRules.get_facing(player) == Vector2i.UP
		and sprite.global_position.is_equal_approx(sprite._b2_cell_world(detour_goal))
		and battle.grid.unit_at(2, 0).get(&"id") == enemy.id and battle.battle_ui.has_open_menu(),
		"点击敌人后方的空格应沿绕行路线落位，再打开行动菜单")
	battle.queue_free()
	await process_frame
	await process_frame
