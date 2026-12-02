## battle_ui_components_contract.gd — 真实战斗组件的数据、交互和窗口布局契约。
extends SceneTree

var BattleUIScript: GDScript
const UnitScript = preload("res://scripts/core/unit.gd")
var failures := 0

func _initialize() -> void:
	call_deferred("_run")

func _expect(value: bool, message: String) -> void:
	if not value:
		failures += 1
		push_error(message)

func _buttons(node: Node) -> Array[Button]:
	var found: Array[Button] = []
	if node is Button:
		found.append(node)
	for child in node.get_children():
		found.append_array(_buttons(child))
	return found

func _text(node: Node) -> String:
	var value := ""
	if node is Label or node is Button:
		value += node.text + "\n"
	for child in node.get_children():
		value += _text(child)
	return value

func _settle() -> void:
	for i in range(5):
		await process_frame

func _run() -> void:
	var sfx := root.get_node_or_null("Sfx")
	var button_audio := Callable(sfx, "_on_node_added")
	var audio_connected := sfx != null and node_added.is_connected(button_audio)
	if audio_connected:
		node_added.disconnect(button_audio)
	BattleUIScript = load("res://scripts/battle/battle_ui.gd")
	var swordsman := ProfessionData.get_profession(&"swordsman")
	var player := UnitScript.create_random_unit(&"ui_player", "组件测试我方", &"player", 3, Vector2i(1, 1), swordsman)
	var enemy := UnitScript.create_random_unit(&"ui_enemy", "组件测试敌方", &"enemy", 3, Vector2i(2, 1), swordsman)
	player.skills = [&"fireball", &"smite"]
	player.skillCooldowns = {&"smite": 2}
	player.mp = 0
	player.items = [{id = &"hpPotion", uses = 2}, {id = &"hpPotion", uses = 0}]
	var grid := GridSystem.new(4, 4, [[&"plain", &"plain", &"plain", &"plain"], [&"plain", &"plain", &"plain", &"plain"], [&"plain", &"plain", &"plain", &"plain"], [&"plain", &"plain", &"plain", &"plain"]])
	grid.units = {player.id: player, enemy.id: enemy}
	var turn := TurnManager.new([player, enemy])
	root.add_child(turn)
	var ui: Node = BattleUIScript.new()
	# 新全幅布局默认不弹旧详情卡（底部预测条为主读数，详情卡可展开）；本契约验证的是
	# 详情卡内容（HP 条/命中/技能 MP），故显式展开详情卡，新预测条由 srpg_ui_integration_contract 覆盖。
	ui.set("srpg_preview_detail", true)
	ui.setup(null, grid, {}, turn)
	ui.chapter = {victory = {type = &"defend_turns", turns = 5}}
	ui.on_set_mode = func(_mode): pass
	ui.on_clear_pending_move_undo = func(): pass
	root.add_child(ui)
	var clicked := [0]
	ui.build(func(): clicked[0] += 1, func(): pass, func(): pass)
	await _settle()
	ui.end_turn_btn.pressed.emit()
	_expect(clicked[0] == 1, "结束回合按钮必须连接真实回调")
	_expect(ui.immersive_toggle is CheckButton, "设置保持真实沉浸演出开关")
	_expect(_text(ui).contains("坚守 5 回合"), "HUD读取真实战场目标")
	var force_hp: ProgressBar = ui.find_child("ForceHp_player", true, false)
	_expect(force_hp != null and force_hp.value == player.hp, "阵营生命读取当前单位HP")
	player.hp -= 1
	await _settle()
	_expect(force_hp != null and force_hp.value == player.hp, "受伤后HUD自动刷新")
	ui.open_unit_menu(player, player.position, player.position)
	await _settle()
	var menu: Node = ui.menu_container.find_child("SrpgBattleActionMenu", true, false)
	_expect(menu != null and ui.menu_container.find_child("BattleMenuCard", true, false) == null, "行动菜单使用原型刀锋指令")
	_expect(_text(ui.menu_container).contains(player.name), "行动菜单显示真实单位")
	for button in _buttons(ui.menu_container):
		_expect(button.theme_type_variation == &"SrpgBladeButton" and button.icon != null, "行动指令用刀锋样式和图标")
	_expect(ui.handle_action_menu_shortcut(KEY_S), "菜单内 S 应打开技能列表")
	await _settle()
	_expect(ui.menu_container.find_child("SrpgBattlePicker", true, false) is SrpgFrame, "技能使用 SRPG 金边选择器")
	var skill_buttons := _buttons(ui.menu_container)
	_expect(skill_buttons.size() == 2, "技能列表必须保留所有已学技能")
	for index in skill_buttons.size():
		var button: Button = skill_buttons[index]
		_expect(button.theme_type_variation == &"SrpgPickerRow", "技能条目使用 SRPG 列表样式")
		_expect(button.disabled, "MP 不足或冷却技能必须禁用")
		_expect(button.icon != null and button.icon == SkillData.skill_icon(player.skills[index]), "技能按钮必须显示对应技能图标")
		_expect(button.texture_filter == CanvasItem.TEXTURE_FILTER_NEAREST, "技能图标保持最近邻采样")
	_expect(_text(ui.menu_container).contains("冷却 2 回合"), "冷却原因必须来自单位状态")
	ui.close_menu()
	ui.open_item_picker(player)
	await _settle()
	_expect(ui.menu_container.find_child("SrpgBattlePicker", true, false) is SrpgFrame, "物品使用 SRPG 金边选择器")
	var item_buttons := _buttons(ui.menu_container)
	_expect(item_buttons.size() == 2, "背包保留可用和耗尽物品")
	if item_buttons.size() == 2:
		_expect(not item_buttons[0].disabled and item_buttons[1].disabled, "背包根据实际剩余次数禁用")
		for button in item_buttons:
			_expect(button.theme_type_variation == &"SrpgPickerRow", "物品条目使用 SRPG 列表样式")
			_expect(button.icon != null and button.icon == ItemData.item_icon(&"hpPotion"), "物品按钮必须显示对应物品图标")
			_expect(button.texture_filter == CanvasItem.TEXTURE_FILTER_NEAREST, "物品图标保持最近邻采样")
	ui.close_menu()
	var other_enemy := UnitScript.create_random_unit(&"ui_enemy_2", "另一个目标", &"enemy", 3, Vector2i(1, 2), swordsman)
	grid.units[other_enemy.id] = other_enemy
	player.mp = 10
	var original_items: Array = player.items
	player.items = [{id = &"shuriken", uses = 4}]
	for use_skill: bool in [true, false]:
		if use_skill:
			ui.open_skill_picker(player)
		else:
			ui.open_item_picker(player)
		await _settle()
		var entries := _buttons(ui.menu_container)
		_expect(not entries.is_empty() and not entries[0].disabled, "技能或物品的合法条目可选")
		if not entries.is_empty() and not entries[0].disabled:
			entries[0].pressed.emit()
			await _settle()
			_expect(ui.menu_container.find_child("SrpgBattlePicker", true, false) is SrpgFrame, "多目标列表使用 SRPG 选择器")
			var targets := _buttons(ui.menu_container)
			_expect(targets.size() == 2, "保留实际合法目标清单")
			for target in targets:
				_expect(target.has_meta("hover_target_id") and target.theme_type_variation == &"SrpgPickerRow",
					"目标保留悬浮定位及 SRPG 样式")
		ui.close_menu()
	ui.open_unit_menu(player, player.position, player.position)
	_expect(ui.handle_action_menu_shortcut(KEY_A), "菜单内 A 应打开攻击选择")
	await _settle()
	_expect(ui.menu_container.find_child("SrpgBattlePicker", true, false) is SrpgFrame, "攻击目标使用 SRPG 金边选择器")
	for target in _buttons(ui.menu_container):
		_expect(target.has_meta("hover_attack_target") and target.theme_type_variation == &"SrpgPickerRow",
			"攻击目标保留战场预览标记和新版样式")
	ui.close_menu()
	grid.units.erase(other_enemy.id)
	player.mp = 0
	player.items = original_items
	var before := [player.hp, enemy.hp, player.mp]
	var prediction := CombatSystem.preview(player, enemy, 0, 0)
	ui._show_preview_panel(player, enemy, prediction)
	await _settle()
	var hp := ui.preview_container.find_child("BattlePreviewAttackerHp", true, false) as ProgressBar
	_expect(hp != null and hp.value == player.hp, "预测血条读取真实HP")
	_expect(_text(ui.preview_container).contains("命中 %d%%" % prediction.atkHit), "预测命中率与结算内核一致")
	ui._show_skill_preview(player, enemy, &"fireball")
	await _settle()
	_expect(ui.preview_container.get_child_count() == 1, "同帧替换预测不能残留旧卡片")
	_expect(_text(ui.preview_container).contains("MP 6"), "技能预测读取真实MP消耗")
	var skill_preview: PanelContainer = ui.preview_container.find_child("BattleSkillPreviewCard", true, false)
	_expect(skill_preview != null and skill_preview.get("icon") == SkillData.skill_icon(&"fireball"), "技能预测显示当前技能图标")
	_expect(before == [player.hp, enemy.hp, player.mp], "预测不得改动战斗数值")
	ui.close_preview()
	var long_loot: Array = []
	for index in range(30):
		long_loot.append({name = "战利品 %d · 用于检验长奖励列表的完整展示" % index, count = index + 1})
	for viewport in [Vector2i(960, 540), Vector2i(1280, 720), Vector2i(1640, 800)]:
		root.content_scale_size = viewport
		root.size = viewport
		ui.toggle_sidebar()
		await _settle()
		var intel := ui.get_sidebar() as Control
		var intel_panel := intel.get_node_or_null("BattleIntelPanel") as Control
		_expect(intel_panel != null and Rect2(Vector2.ZERO, Vector2(viewport)).encloses(intel_panel.get_global_rect()),
			"情报弹窗留在视口内 %s" % viewport)
		var intel_tabs := intel.find_child("InfoTabs", true, false) as TabContainer
		if intel_tabs != null:
			var active_skin := intel_tabs.get_tab_bar().get_theme_stylebox("tab_selected") as StyleBoxFlat
			_expect(active_skin != null and active_skin.border_width_bottom == 2
				and active_skin.border_color.is_equal_approx(Color("c9a227")), "情报页签使用金色高亮底边")
			intel_tabs.current_tab = 5
			ui.refresh_action_history(long_loot.map(func(entry: Dictionary) -> String: return entry.name))
			await _settle()
			var history_scroll := intel_tabs.get_tab_control(5) as ScrollContainer
			history_scroll.scroll_vertical = int(history_scroll.get_v_scroll_bar().max_value)
			await _settle()
			_expect(history_scroll.scroll_vertical > 0, "情报弹窗长记录可纵向滚动")
		ui.toggle_sidebar()
		ui.open_unit_menu(player, player.position, player.position)
		await _settle()
		menu = ui.menu_container.find_child("SrpgBattleActionMenu", true, false)
		_expect(menu != null, "不同分辨率都应使用新版行动菜单")
		if menu != null:
			var rect: Rect2 = menu.get_global_rect()
			_expect(rect.position.x >= 0 and rect.position.y >= 0 and rect.end.x <= viewport.x + 1 and rect.end.y <= viewport.y + 1, "行动菜单越出视口 %s：%s" % [viewport, rect])
		ui.close_menu()
		ui._show_preview_panel(player, enemy, prediction)
		await _settle()
		var preview_card: Control = ui.preview_container.find_child("BattlePreviewCard", true, false)
		if preview_card != null:
			var rect: Rect2 = preview_card.get_global_rect()
			# 新全幅布局（srpg_ui，默认）：无常驻侧栏，预测卡片靠右全幅取景，只需不越出视口、
			# 不压住顶部行动序 HUD 与底部预测条；旧布局（srpg_ui=false）仍须避让右侧栏。
			var theme: GDScript = load("res://ui/theme/component_theme.gd")
			if bool(ui.get("srpg_ui")):
				var ok_layout: bool = rect.position.x >= 0 and rect.position.y >= theme.SRPG_TOP_HUD_HEIGHT \
					and rect.end.x <= viewport.x + 1 and rect.end.y <= viewport.y - theme.SRPG_FORECAST_HEIGHT + 1
				_expect(ok_layout, "预测卡片越界或压住顶部HUD/底部预测条 %s：%s" % [viewport, rect])
			else:
				_expect(rect.position.x >= 0 and rect.end.x <= viewport.x - ui.SIDEBAR_WIDTH + 1 and rect.end.y <= viewport.y + 1, "预测卡片越界或遮住侧栏 %s：%s" % [viewport, rect])
		ui.close_preview()
		ui.open_unit_detail(player)
		await _settle()
		var detail: Control = ui.preview_container.find_child("UnitDetailCard", true, false)
		if detail != null:
			var rect: Rect2 = detail.get_global_rect()
			_expect(rect.position.x >= 0 and rect.position.y >= 0 and rect.end.x <= viewport.x + 1 and rect.end.y <= viewport.y + 1, "单位详情越界 %s：%s" % [viewport, rect])
		var detail_hp: ProgressBar = ui.preview_container.find_child("UnitDetailHp", true, false)
		_expect(detail_hp != null and detail_hp.value == player.hp, "详情读取真实HP")
		for sid: StringName in player.skills:
			var skill_card: PanelContainer = ui.preview_container.find_child("Skill_" + String(sid), true, false)
			_expect(skill_card != null and skill_card.get("icon") == SkillData.skill_icon(sid), "单位详情显示技能图标 %s" % sid)
		_expect(_text(ui.preview_container).contains("剩余 0/"), "详情显示耗尽物品")
		ui.close_unit_detail()
		await _settle()
		ui.result_presentation.play_result(&"win", {loot = long_loot, exp = 90, gold = 30})
		ui.result_presentation.skip()
		await _settle()
		var result_card: Control = ui.result_presentation.find_child("ResultPanel", true, false)
		if result_card != null:
			var rect: Rect2 = result_card.get_global_rect()
			_expect(rect.position.x >= 0 and rect.position.y >= 0 and rect.end.x <= viewport.x + 1 and rect.end.y <= viewport.y + 1, "长奖励结算卡越界 %s：%s" % [viewport, rect])
		var result_scroll: ScrollContainer = ui.result_presentation.find_child("ResultScroll", true, false)
		_expect(result_scroll != null and result_scroll.horizontal_scroll_mode == ScrollContainer.SCROLL_MODE_DISABLED, "长奖励列表必须只纵向滚动")
	ui.queue_free()
	turn.queue_free()
	await process_frame
	if audio_connected:
		node_added.connect(button_audio)
	if failures == 0:
		print("BATTLE_UI_COMPONENTS_CONTRACT_OK")
	quit(0 if failures == 0 else 1)
