## tests/battle_turn_visibility_contract.gd — 行动结束、敌方阶段、第二轮存活可见性与顶部状态回归
extends SceneTree

var failures := 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	if condition:
		return
	failures += 1
	push_error(message)


func _tap_key(key: Key) -> void:
	var event := InputEventKey.new()
	event.keycode = key
	event.pressed = true
	root.push_input(event, true)
	event.pressed = false
	root.push_input(event, true)


func _expect_living_visible(battle: Node, stage: String) -> void:
	for id: StringName in battle._unit_sprites:
		var sprite: UnitSprite3D = battle._unit_sprites[id]
		if bool(sprite.unit[&"isDead"]):
			continue
		_expect(sprite.visible, "%s：存活单位 %s 被隐藏" % [stage, String(id)])
		_expect(is_equal_approx(sprite.portrait.modulate.a, 1.0),
			"%s：存活单位 %s 的立绘alpha不是1" % [stage, String(id)])
		_expect(sprite.portrait.alpha_cut == SpriteBase3D.ALPHA_CUT_DISCARD,
			"%s：测试未覆盖立绘的实际alpha裁剪模式" % stage)


func _run() -> void:
	var player := UnitFactory.create_random_unit(
		&"turn_player", "测试勇者", &"player", 1, Vector2i(0, 0),
		ProfessionData.get_profession(&"swordsman")
	)
	var enemy := UnitFactory.create_random_unit(
		&"turn_enemy", "测试守卫", &"enemy", 1, Vector2i(3, 3),
		ProfessionData.get_profession(&"swordsman")
	)
	var ally := UnitFactory.create_random_unit(
		&"turn_ally", "测试友军", &"player", 1, Vector2i(0, 1),
		ProfessionData.get_profession(&"swordsman")
	)
	# 隔离AI攻击：仍走完整TurnDirector阶段，只让敌人在远处原地完成行动。
	enemy.stats[&"mov"] = 0
	var rows: Array = []
	for y in range(4):
		var row: Array = []
		for x in range(4):
			row.append(&"plain")
		rows.append(row)
	var chapter := {
		"id": &"turn_visibility_contract", "name": "回合可见性契约", "width": 4, "height": 4,
		"map": rows, "playerUnits": [ally, player], "enemyUnits": [enemy],
	}
	root.get_node("SceneArgs").set("battle_args", {"chapter": chapter, "hosting": false})
	var battle = load("res://scenes/Battle.tscn").instantiate()
	root.add_child(battle)
	# 开场链（转场/对峙演出）结束后才进入首个玩家回合，固定等待会读到"遭遇战"临时文案。
	await battle.battle_ready
	await process_frame
	await process_frame
	_expect_living_visible(battle, "初始")
	_expect(battle.battle_ui.phase_label.text == "第 1 轮 · 我方行动", "初始轮数文案错误")
	var player_status: Label = battle.battle_ui._turn_status_labels[&"player"]
	var enemy_status: Label = battle.battle_ui._turn_status_labels[&"enemy"]
	var initial_hp: int = player.hp
	player.hp = maxi(1, initial_hp - 1)
	await process_frame
	await process_frame
	_expect(player_status.text.contains("测试勇者 未行动 HP%d/%d" % [player.hp, initial_hp]),
		"HP变化后顶部状态没有自动刷新：%s" % player_status.text)

	_tap_key(KEY_E)
	_expect(battle.selected_unit.get(&"id") == ally.id and battle.cursor_pos == ally.position,
		"无选中时 E 应选中第一位可移动友军")
	_tap_key(KEY_Q)
	_expect(battle.selected_unit.get(&"id") == player.id, "Q 应跨过敌军回绕到上一位可移动友军")
	_tap_key(KEY_E)
	_expect(battle.selected_unit.get(&"id") == ally.id, "E 应回绕到下一位可移动友军")
	var movement: int = player.stats.mov
	player.stats.mov = 0
	_tap_key(KEY_E)
	_expect(battle.selected_unit.get(&"id") == ally.id, "应跳过没有合法移动的友军")
	player.stats.mov = movement
	player.hasMoved = true
	_tap_key(KEY_Q)
	_expect(battle.selected_unit.get(&"id") == ally.id, "应跳过已经移动的友军")
	player.hasMoved = false

	# 先移动并从新版菜单撤销，再从原地打开新版菜单执行等待。
	battle._select_unit(player)
	battle._on_tile_click(1, 0)
	await create_timer(0.35).timeout
	var cancel_button := battle.battle_ui.menu_container.find_child("BattleActionCancel", true, false) as Button
	_expect(player.position == Vector2i(1, 0) and cancel_button != null and cancel_button.text == "撤销移动", "移动后应打开新版行动菜单")
	_tap_key(KEY_E)
	_expect(battle.selected_unit.get(&"id") == player.id and battle.battle_ui.has_open_menu(),
		"行动菜单打开时 E 应保留当前角色和待确认移动")
	if cancel_button != null:
		cancel_button.pressed.emit()
	_expect(player.position == Vector2i.ZERO and not player.hasMoved and not player.hasActed
		and battle.mode == battle.Mode.UNIT_SELECTED, "取消应送回出发格并保留选中态")
	battle._on_tile_click(player.position.x, player.position.y)
	var wait_button := battle.battle_ui.menu_container.find_child("BattleActionWait", true, false) as Button
	_expect(wait_button != null, "找不到等待按钮")
	for key: Key in [KEY_W, KEY_A, KEY_S, KEY_D, KEY_UP, KEY_LEFT, KEY_DOWN, KEY_RIGHT]:
		_expect(not battle.battle_ui.handle_action_menu_shortcut(key),
			"行动指令不应接管移动键 %s" % OS.get_keycode_string(key))
	_expect(not player.hasActed, "移动键不应让单位待命")
	await process_frame
	var back_button := battle.battle_ui.menu_container.find_child("BattleActionCancel", true, false) as Button
	back_button.grab_focus()
	_tap_key(KEY_W)
	_expect(root.gui_get_focus_owner() == wait_button, "W 应把焦点移到上一条行动")
	_tap_key(KEY_S)
	_expect(root.gui_get_focus_owner() == back_button, "S 应把焦点移到下一条行动")
	_tap_key(KEY_J)
	_expect(not battle.battle_ui.has_open_menu() and not player.hasActed, "J 应确认当前聚焦的返回按钮")
	battle._on_tile_click(player.position.x, player.position.y)
	_expect(battle.battle_ui.handle_action_menu_shortcut(KEY_4), "数字键 4 应触发待命")
	_expect(player.hasActed, "等待后我方未标记已行动")
	await create_timer(0.1).timeout
	_expect(battle.selected_unit.is_empty(), "行动态收尾后应短暂停顿再切换队友")
	await create_timer(battle.NEXT_UNIT_DELAY + battle.NEXT_UNIT_FOCUS_DURATION).timeout
	_expect(battle.turn.phase == &"player" and battle.mode == battle.Mode.UNIT_SELECTED
		and battle.selected_unit.get(&"id") == ally.id and battle.cursor_pos == ally.position,
		"队尾角色待命后应回绕选中尚未行动的友军，光标随选择移动")
	var ally_sprite: UnitSprite3D = battle._unit_sprites[ally.id]
	_expect(battle.board.camera.focus_position.is_equal_approx(ally_sprite.global_position),
		"独立战场应把相机焦点移到自动选中的队友")
	# 禁用悬停命中，确认箭头来自当前选中态。
	battle._panning = true
	await process_frame
	await process_frame
	_expect(ally_sprite._hover_marker != null and ally_sprite._hover_marker.visible,
		"当前队友的头顶箭头不依赖鼠标悬停")
	battle._panning = false
	_expect_living_visible(battle, "行动结束")
	await process_frame
	await process_frame
	_expect(player_status.text.contains("测试勇者 已行动 HP"), "行动结束后顶部仍显示未行动")
	battle._hud_wait(ally)
	_expect(ally.hasActed and battle.selected_unit.is_empty(), "最后一位友军待命后应清空选择")

	var enemy_seen := false
	var second_round_seen := false
	for i in range(140):
		await create_timer(0.05).timeout
		if battle.turn.phase == &"enemy" and not enemy_seen:
			enemy_seen = true
			_expect(battle.battle_ui.phase_label.text == "第 1 轮 · 敌方行动", "敌方阶段顶部轮数/阵营错误")
			_expect_living_visible(battle, "敌方阶段")
		if battle.turn.phase == &"player" and battle.turn.turn_number == 2:
			second_round_seen = true
			break
	_expect(enemy_seen, "未进入敌方阶段")
	_expect(second_round_seen, "未进入第二轮")
	if second_round_seen:
		_expect_living_visible(battle, "第二轮")
		_expect(not player.hasActed and enemy.hasActed, "第二轮行动状态复位错误")
		await process_frame
		await process_frame
		_expect(battle.battle_ui.phase_label.text == "第 2 轮 · 我方行动", "第二轮顶部轮数未刷新")
		_expect(player_status.text.contains("测试勇者 未行动 HP"), "第二轮我方行动状态未刷新")
		_expect(enemy_status.text.contains("测试守卫 已行动 HP"), "第二轮敌方上一阶段行动状态未保留")
		await _test_skill_map_target(battle, player, ally)

	battle.queue_free()
	await process_frame
	await process_frame
	if failures == 0:
		print("BATTLE_TURN_VISIBILITY_CONTRACT_OK")
	else:
		printerr("BATTLE_TURN_VISIBILITY_CONTRACT_FAILED: %d 处失败" % failures)
	quit(0 if failures == 0 else 1)


func _test_skill_map_target(battle: Node, caster: Dictionary, target: Dictionary) -> void:
	var ui = battle.battle_ui
	caster.skills = [&"haste"]
	caster.classId = &"mage"
	caster.weapon = WeaponData.WEAPONS[&"fire"].duplicate()
	caster.weaponBag = []
	WeaponData.add_weapon(caster, &"fire")
	caster.mp = 20
	battle._select_unit(caster)
	battle._hud_command("attack", String(caster.id))
	var skill := ui.menu_container.find_child("PlanSkill_haste", true, false) as Button
	skill.pressed.emit()
	ui.menu_container.find_child("PlanWeapon_fire", true, false).pressed.emit()
	_expect(ui.is_picking_skill_target() and caster.mp == 20, "唯一合法技能目标也应等待点选")
	var sprite: UnitSprite3D = battle._unit_sprites[target.id]
	var camera := sprite._active_camera()
	var target_pos := camera.unproject_position(sprite.global_position + Vector3.UP * sprite.get_head_y() * 0.5)
	var caster_sprite: UnitSprite3D = battle._unit_sprites[caster.id]
	var caster_pos := camera.unproject_position(caster_sprite.global_position + Vector3.UP * caster_sprite.get_head_y() * 0.5)
	battle._on_tile_click_at_screen(Vector2(-100, -100))
	battle._on_tile_click_at_screen(caster_pos)
	_expect(ui.is_picking_skill_target() and caster.mp == 20, "空地和非法角色不能提交技能目标")
	await process_frame
	var picker := ui.menu_container.find_child("BattleMenuList", true, false) as VBoxContainer
	_expect(picker.is_ancestor_of(root.gui_get_focus_owner()), "技能目标列表应自动聚焦")
	_tap_key(KEY_K)
	battle._on_tile_click_at_screen(target_pos)
	_expect(not ui.is_picking_skill_target() and caster.mp == 20, "取消后地图点击不能提交旧技能")
	_expect(ui.has_action_submenu() and ui.has_open_menu(), "K 应先从技能目标返回武器列表")
	_tap_key(KEY_K)
	_expect(ui.menu_container.find_child("WeaponPicker", true, false) == null, "武器列表返回战技列表")
	_tap_key(KEY_K)
	var skill_action := ui.menu_container.find_child("BattleActionAttack", true, false) as Button
	_expect(skill_action != null, "再按 K 应从技能列表返回行动菜单")
	if skill_action == null:
		return
	skill_action.pressed.emit()
	skill = ui.menu_container.find_child("PlanSkill_haste", true, false) as Button
	skill.pressed.emit()
	ui.menu_container.find_child("PlanWeapon_fire", true, false).pressed.emit()
	await process_frame
	_expect(battle._unit_sprite_at_screen(target_pos) == sprite, "目标点必须命中角色立绘")
	_expect(not ui.is_over_ui(target_pos), "测试目标立绘应位于可点击战场区域")
	battle._refresh_pointer_hover(target_pos)
	var hover_card: Control = ui.srpg_hud.get_node("BattleHoverUnit")
	var hover_name := hover_card.find_child("HoverUnitName", true, false) as Label
	_expect(hover_card.visible and hover_name.text == target.name, "悬停立绘应在左下角显示该角色信息")
	battle._refresh_pointer_hover(Vector2(1, 1))
	_expect(not hover_card.visible, "鼠标离开立绘后应收起角色信息")
	var click := InputEventMouseButton.new()
	click.button_index = MOUSE_BUTTON_LEFT
	click.position = target_pos
	click.pressed = true
	root.push_input(click, true)
	click.pressed = false
	root.push_input(click, true)
	_expect(not ui.is_picking_skill_target() and ui.get_srpg_forecast().get("kind") == "skill",
		"点击战场立绘应关闭选目标列表并显示技能预览")
	ui.menu_container.find_child("PlanConfirm", true, false).pressed.emit()
	await create_timer(1.2).timeout
	_expect(caster.mp == 20 - int(SkillData.get_skill(&"haste")[&"mpCost"]) and not target.buffs.is_empty(),
		"应消耗 MP 并对点中的角色施加加速")
