## battle/battle_ui_unit_menu.gd — 单位行动菜单与目标选择器（从 battle_ui.gd 拆出）
##
## 职责：
##   - 单位行动菜单 open_unit_menu（攻击/技能/物品/交换/等待）+ 等待收尾链
##   - 各级目标选择 picker：技能选择/技能目标、物品选择/物品目标、
##     交换友军/交换物品、攻击目标
##   - 技能/战斗的预览→执行流（预览面板本体在 battle_ui：_show_skill_preview/
##     _show_preview_panel 挂 preview_container，与飘字/详情共用容器）
##   - update_unit_sprite 的本体（battle_ui 对外委托到这里再回委托，见下）
##
## 设计：RefCounted 能力模块（battle_ui 拆分件）。不持有 battle.gd 引用；
## 宿主 BattleUI（CanvasLayer）经 setup() 注入为 _ui：Callable 注入面
## （on_resolve_combat / on_resolve_skill / on_resolve_item / on_finish_player_action /
## on_clear_selection / on_clear_pending_move_undo / on_set_mode）、
## 数据引用（grid / unit_sprites / turn / board / level_fn / cell_screen_fn / menu_container）
## 与共用面板入口（close_menu / close_preview / _show_preview_panel / _show_skill_preview /
## update_unit_sprite）全部经 _ui 在调用时动态读取（duck-typed，与拆分前
## battle_ui 内访问 self 完全等价 —— battle.gd 在 build 前注入的 Callable 永远读到最新值）。
##
## 公开 API（battle_ui 装配层调用）：
##   setup(ui)
##   open_unit_menu(u, at_pos, _from_pos)
class_name BattleUiUnitMenu
extends RefCounted

const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const UIFactoryScript = preload("res://scripts/ui/ui_factory.gd")
const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const SrpgUiScript = preload("res://ui/srpg/srpg_ui.gd")
const SrpgBattleHudScript = preload("res://ui/srpg/srpg_battle_hud.gd")
const SrpgBattleAdapterScript = preload("res://scripts/battle/srpg_battle_adapter.gd")
const PixelPanelScene = preload("res://ui/components/pixel_panel.tscn")
const PixelButtonScript = preload("res://ui/components/pixel_button.gd")
const PixelVBoxScript = preload("res://ui/components/pixel_v_box.gd")
const PixelMarginScript = preload("res://ui/components/pixel_margin.gd")
const PixelCenterScript = preload("res://ui/components/pixel_center.gd")
const PixelScrollScript = preload("res://ui/components/pixel_scroll.gd")
# 用预加载脚本作类型，避免干净 headless 尚未生成 global class cache 时无法解析。
const TradeSystemScript = preload("res://scripts/systems/trade_system.gd")

## 宿主 BattleUI（CanvasLayer；duck-typed 动态访问注入面与共用面板入口）
var _ui = null
var _skill_target_action: Callable
var _submenu_back: Callable
var submenu_open := false

# battle.gd 的 Mode 枚举镜像（on_set_mode 传 int；与 battle.gd enum Mode 保持一致）
const MODE_IDLE := 0
const MODE_MENU := 3


func setup(p_ui) -> void:
	_ui = p_ui


func open_unit_menu(u: Dictionary, at_pos: Vector2i, _from_pos: Vector2i) -> void:
	_ui.clear_support_range()
	_ui.on_set_mode.call(MODE_MENU)
	# 只在顶层行动菜单撤销移动，出发点由 battle.gd 维护。
	var targets: Array = _ui.attack_targets_for(u, at_pos)
	var usable_skills := SkillData.usable_skills(u)
	var usable_items := ItemData.usable_items(u)
	var has_skills := not SkillData.owned_skills(u).is_empty()
	var has_items := not (u.get(&"items", []) as Array).is_empty()
	var trade_targets: Array = TradeSystemScript.adjacent_trade_targets(u, _ui.grid)
	var title := ("行动指令 · " if _ui.srpg_ui else "行动菜单 · ") + String(u.name)
	var summary := "HP %d/%d · MP %d/%d" % [int(u.hp), EquipmentData.capacity_hp(u),
		int(u.get(&"mp", 0)), EquipmentData.capacity_mp(u)]
	var list := _action_list(title, summary, u) if _ui.srpg_ui else _menu_list(title, summary + " · Esc 撤销 / 关闭", 5)

	if _ui.srpg_ui or not targets.is_empty():
		_add_action(list, "Attack", "攻击交锋", "icon_swords.png", KEY_1,
			"%d 目标" % targets.size(), not targets.is_empty(), func() -> void:
				_ui.close_menu()
				_open_attack_target_picker(u, targets))
	if _ui.srpg_ui or has_skills:
		_add_action(list, "Skill", "战技 / 魔法", "icon_flame.png", KEY_2,
			"%d 可用" % usable_skills.size(), has_skills, func() -> void:
				_ui.close_menu()
				_open_skill_picker(u))
	if _ui.srpg_ui or has_items:
		_add_action(list, "Item", "随身物品", "icon_potion.png", KEY_3,
			"%d 可用" % usable_items.size(), has_items, func() -> void:
				_ui.close_menu()
				_open_item_picker(u))
	if not trade_targets.is_empty():
		var trade := _add_action(list, "Trade", "交换", "icon_crystal.png", KEY_NONE,
			"%d 友军" % trade_targets.size(), true, func() -> void:
				_ui.close_menu()
				_open_trade_picker(u, trade_targets))
		trade.tooltip_text = "与相邻友军转移物品（自由动作，不消耗行动）"
	_add_action(list, "Wait", "原地待命" if _ui.srpg_ui else "等待", "icon_shield.png", KEY_4,
		"", true, _wait.bind(u))
	if _ui.srpg_ui:
		var cancellation: Callable = _ui.on_cancel_move
		var moved := at_pos != _from_pos or bool(u.get(&"hasMoved", false))
		_add_action(list, "Cancel", "撤销移动" if moved else "返回", "icon_close.png", KEY_ESCAPE,
			"", cancellation.is_valid(), cancellation)
	_focus_first_enabled.call_deferred(list)


func _focus_first_enabled(list: VBoxContainer) -> void:
	if not is_instance_valid(list) or not list.is_visible_in_tree():
		return
	var focused: Control = list.get_viewport().gui_get_focus_owner()
	if focused != null and list.is_ancestor_of(focused):
		return
	for button: Button in list.get_children():
		if not button.disabled and button.is_visible_in_tree():
			button.grab_focus()
			return


func _wait(u: Dictionary) -> void:
	_ui.close_menu()
	_ui.on_clear_pending_move_undo.call()
	u.hasActed = true
	_ui.update_unit_sprite(u)
	_ui.on_finish_player_action.call(u, "等待 " + String(u.name))


func _add_action(list: VBoxContainer, id: String, caption: String, icon: String, shortcut: Key,
		note: String, enabled: bool, handler: Callable) -> Button:
	var button := _button(ComponentThemeScript.SRPG_BLADE_BUTTON if _ui.srpg_ui else &"")
	button.name = "BattleAction" + id
	button.text = caption
	button.disabled = not enabled
	if _ui.srpg_ui:
		button.icon = SrpgUiScript.Assets.ui_texture(icon)
		button.set_meta("battle_action_key", shortcut)
		var key_text := OS.get_keycode_string(shortcut) if shortcut != KEY_NONE else ""
		if shortcut == KEY_ESCAPE:
			key_text = "Esc"
		var hint := SrpgUiScript.label("   ".join(PackedStringArray([note, key_text])).strip_edges(),
			ComponentThemeScript.SRPG_CAPTION)
		hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		hint.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
		hint.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		hint.offset_right = -38
		button.add_child(hint)
		if not enabled:
			hint.modulate.a = 0.45
	else:
		match id:
			"Attack":
				button.text = "★ 攻击（%s）" % note
				button.set("semantic", 0)
			"Skill":
				button.text = "技能（%s）" % note
			"Item":
				button.text = "背包（%s）" % note
			"Trade":
				button.text = "交换（%s）" % note
	if handler.is_valid():
		button.pressed.connect(handler)
	list.add_child(button)
	return button


func handle_action_shortcut(key: Key) -> bool:
	if _ui.menu_container == null:
		return false
	var menu: Control = _ui.menu_container.get_node_or_null("SrpgBattleActionMenu")
	if menu == null:
		return false
	for button: Button in menu.get_node("BattleActionScroll/BattleMenuList").get_children():
		if button.get_meta("battle_action_key", KEY_NONE) == key:
			if not button.disabled:
				button.pressed.emit()
			return true
	return false


func _action_list(title: String, description: String, unit: Dictionary) -> VBoxContainer:
	var host: Control = _ui.menu_container
	var menu := SrpgUiScript.vbox(ComponentThemeScript.SPACE_XS)
	menu.name = "SrpgBattleActionMenu"
	menu.theme = ComponentThemeScript.create()
	menu.mouse_filter = Control.MOUSE_FILTER_IGNORE
	host.add_child(menu)
	var portrait := SrpgBattleAdapterScript.portrait_for(unit)
	menu.add_child(SrpgBattleHudScript.action_heading(title, portrait["portrait"]))
	menu.add_child(SrpgUiScript.label(description, ComponentThemeScript.SRPG_CAPTION))
	var scroll := SrpgUiScript.scroll()
	scroll.name = "BattleActionScroll"
	scroll.mouse_filter = Control.MOUSE_FILTER_PASS
	menu.add_child(scroll)
	var list := SrpgUiScript.vbox(ComponentThemeScript.SPACE_XS)
	list.name = "BattleMenuList"
	list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(list)
	var fit := func() -> void:
		var margin := float(ComponentThemeScript.SRPG_SCREEN_MARGIN)
		var top := margin
		var bottom := float(ComponentThemeScript.SRPG_TURN_BAR_HEIGHT + ComponentThemeScript.SPACE_SM) + SrpgBattleHudScript.HOVER_CARD_RESERVE
		var available := maxf(0.0, host.size.y - top - margin - bottom)
		var desired := menu.get_combined_minimum_size().y + list.get_combined_minimum_size().y
		menu.position = Vector2(margin, top)
		menu.size = Vector2(clampf(host.size.x - margin * 2.0, 0.0, 344.0), minf(desired, available))
	fit.call()
	host.resized.connect(fit)
	list.minimum_size_changed.connect(fit)
	menu.tree_exiting.connect(func() -> void: host.resized.disconnect(fit))
	return list


## 技能选择菜单：列出单位可用技能（含 MP/冷却/描述），选中后按 targetType 分发。
func _open_skill_picker(u: Dictionary) -> void:
	_ui.clear_support_range()
	var usable := SkillData.owned_skills(u)
	if usable.is_empty():
		return
	var vbox := _picker_list("技能 · " + String(u.name),
		"MP %d/%d · %d 项可用 / %d 项已学" % [int(u.get(&"mp", 0)), EquipmentData.capacity_mp(u), SkillData.usable_skills(u).size(), usable.size()],
		usable.size(), "icon_flame.png")
	for sk in usable:
		var targets := SkillSystem.targets_for(u, sk[&"id"], _ui.grid)
		var cooldown := int((u.get(&"skillCooldowns", {}) as Dictionary).get(sk[&"id"], 0))
		var reason := ""
		if cooldown > 0:
			reason = "冷却 %d 回合" % cooldown
		elif int(sk[&"mpCost"]) > int(u.get(&"mp", 0)):
			reason = "MP 不足"
		elif targets.is_empty():
			# 含 self 型治疗：自己满血时 targets_for 返回空（禁止对满血个体释放治疗）
			reason = "无合法目标"
		var info := "%s · MP %d · 射程 %d–%d" % [String(sk[&"name"]), int(sk[&"mpCost"]), sk[&"range"][0], sk[&"range"][1]]
		info += "\n" + (reason if not reason.is_empty() else ("自身" if sk[&"targetType"] == &"self" else "%d 个目标" % targets.size()))
		var b := _picker_button()
		b.text = info
		b.icon = SkillData.skill_icon(sk[&"id"])
		b.expand_icon = true
		b.set("icon_size", ComponentThemeScript.SPACE_LG + ComponentThemeScript.SPACE_SM)
		b.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
		b.disabled = not reason.is_empty()
		b.tooltip_text = String(sk[&"desc"])
		b.mouse_entered.connect(func(): _ui.show_support_range(u, sk[&"id"]))
		b.focus_entered.connect(func(): _ui.show_support_range(u, sk[&"id"]))
		b.pressed.connect(func():
			_ui.close_menu()
			_on_skill_selected(u, sk[&"id"])
		)
		vbox.add_child(b)


## 技能选中后：self 类型直接执行；其它类型列目标。
func _on_skill_selected(u: Dictionary, skill_id: StringName) -> void:
	var sk := SkillData.get_skill(skill_id)
	_ui.show_support_range(u, skill_id)
	var targets := SkillSystem.targets_for(u, skill_id, _ui.grid)
	if targets.is_empty():
		# 没有合法目标（含 self 型治疗自己已满血），回退到等待
		u.hasActed = true
		_ui.on_clear_selection.call()
		_ui.on_set_mode.call(MODE_IDLE)
		return
	if sk[&"targetType"] == &"self":
		await _ui.on_resolve_skill.call(u, targets, skill_id)
		_ui.on_finish_player_action.call(u, "技能 " + SkillData.skill_name(skill_id))
		return
	_open_skill_target_picker(u, targets, skill_id)


## 地图点选与列表按钮通过同一技能目标入口。
func _open_skill_target_picker(u: Dictionary, targets: Array, skill_id: StringName) -> void:
	var vbox := _picker_list("技能目标 · " + SkillData.skill_name(skill_id), "点击战场角色或从列表选择", targets.size(), "icon_flame.png",
		_open_skill_picker.bind(u))
	_skill_target_action = _preview_skill_target.bind(u, skill_id)
	for t in targets:
		var b := _picker_button()
		b.text = _target_text(t)
		b.set_meta("hover_target_id", t.id)
		b.pressed.connect(select_skill_target.bind(t.id))
		vbox.add_child(b)


func is_picking_skill_target() -> bool:
	return _skill_target_action.is_valid()


func select_skill_target(target_id: StringName) -> void:
	if is_picking_skill_target() and not target_id.is_empty():
		_skill_target_action.call(target_id)


func clear_menu_state() -> void:
	_skill_target_action = Callable()
	_submenu_back = Callable()
	submenu_open = false


func go_back() -> bool:
	if not _submenu_back.is_valid():
		return false
	var back := _submenu_back
	_ui.cancel_action_preview()
	_ui.close_menu()
	back.call()
	return true


func _preview_skill_target(target_id: StringName, caster: Dictionary, skill_id: StringName) -> void:
	if caster.isDead or caster.hasActed or not SkillSystem.can_use(caster, skill_id):
		return
	for target: Dictionary in SkillSystem.targets_for(caster, skill_id, _ui.grid):
		if target.id == target_id:
			_ui.close_menu()
			_preview_and_use_skill(caster, [target], skill_id)
			return


## 技能预览面板 + 执行。
func _preview_and_use_skill(caster: Dictionary, targets: Array, skill_id: StringName) -> void:
	var revision: int = _ui.action_preview_revision
	_ui.on_set_mode.call(MODE_MENU)
	# 显示技能预览面板（针对第一个目标）
	if not targets.is_empty():
		_ui._show_skill_preview(caster, targets[0], skill_id)
	await _ui.get_tree().create_timer(1.0).timeout
	if revision != _ui.action_preview_revision:
		return
	_ui.close_preview()
	await _ui.on_resolve_skill.call(caster, targets, skill_id)
	_ui.on_finish_player_action.call(caster, "技能 " + SkillData.skill_name(skill_id))


## 物品选择菜单。
func _open_item_picker(u: Dictionary) -> void:
	var usable: Array = []
	for entry in u.get(&"items", []):
		usable.append({&"entry": entry, &"def": ItemData.get_item(entry.get(&"id", &""))})
	if usable.is_empty():
		return
	var vbox := _picker_list("物品 · " + String(u.name), "%d 件物品 · %d 项可使用" % [usable.size(), ItemData.usable_items(u).size()], usable.size(), "icon_potion.png")
	for ie in usable:
		var entry: Dictionary = ie[&"entry"]
		var idef: Dictionary = ie[&"def"]
		var b := _picker_button()
		var reason := ""
		if int(entry.get(&"uses", 0)) <= 0:
			reason = "已耗尽"
		elif idef[&"type"] == &"equip":
			reason = "装备 · 不可在战斗中使用"
		elif ItemSystem.targets_for(u, idef[&"id"], _ui.grid).is_empty():
			# 含 self 型恢复品：自己满血/满 MP 时 targets_for 返回空（禁止对满值个体恢复）
			reason = "无合法目标"
		b.text = "%s ×%d\n%s" % [String(idef[&"name"]), int(entry.get(&"uses", 0)), String(idef[&"desc"]) if reason.is_empty() else reason]
		b.icon = ItemData.item_icon(idef[&"id"])
		b.expand_icon = true
		b.set("icon_size", ComponentThemeScript.SPACE_LG + ComponentThemeScript.SPACE_SM)
		b.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
		b.disabled = not reason.is_empty()
		b.tooltip_text = String(idef[&"desc"])
		b.pressed.connect(func():
			_ui.close_menu()
			_on_item_selected(u, idef[&"id"], entry)
		)
		vbox.add_child(b)


## 物品选中后列出合法目标，等待玩家确认。
func _on_item_selected(u: Dictionary, item_id: StringName, entry: Dictionary) -> void:
	var targets := ItemSystem.targets_for(u, item_id, _ui.grid)
	if targets.is_empty():
		# 没有合法目标（含 self 型恢复品自己已满血/满 MP），回退到等待
		u.hasActed = true
		_ui.on_clear_selection.call()
		_ui.on_set_mode.call(MODE_IDLE)
		return
	_open_item_target_picker(u, targets, item_id, entry)


## 物品目标选择。
func _open_item_target_picker(u: Dictionary, targets: Array, item_id: StringName, entry: Dictionary) -> void:
	var item_name := ItemData.item_name(item_id)
	var vbox := _picker_list("物品目标 · " + item_name, "%d 个合法目标" % targets.size(), targets.size(), "icon_potion.png",
		_open_item_picker.bind(u))
	for t in targets:
		var b := _picker_button()
		b.text = _target_text(t)
		b.set_meta("hover_target_id", t.id)
		b.pressed.connect(func():
			_ui.close_menu()
			await _ui.on_resolve_item.call(u, [t], entry)
			_ui.on_finish_player_action.call(u, "物品 " + item_name)
		)
		vbox.add_child(b)


## 交换友军选择菜单（C1：仅相邻 1 格带物品友军）。选完进入物品选择。
func _open_trade_picker(u: Dictionary, targets: Array) -> void:
	if targets.is_empty():
		return
	if targets.size() == 1:
		_open_trade_item_picker(u, targets[0])
		return
	var vbox := _picker_list("交换对象", "%d 位相邻友军 · 自由动作" % targets.size(), targets.size(), "icon_crystal.png")
	for t in targets:
		var b := _picker_button()
		b.text = "⇄ " + _target_text(t)
		b.set_meta("hover_target_id", t.id)
		b.pressed.connect(func():
			_ui.close_menu()
			_open_trade_item_picker(u, t, _open_trade_picker.bind(u, targets))
		)
		vbox.add_child(b)


## 交换物品选择菜单：列出双方背包条目，点选即单向转移（自由动作，不置 hasActed）。
## 转移完成后重开行动菜单，来回点两次即为交换。
func _open_trade_item_picker(u: Dictionary, ally: Dictionary, back := Callable()) -> void:
	# 双方背包条目合并列出：owner 标记物品当前归属，转移方向 = 归属方 → 另一方
	var entries: Array = []
	for ie in u.get(&"items", []):
		entries.append({ entry = ie, owner = u })
	for ie in ally.get(&"items", []):
		entries.append({ entry = ie, owner = ally })
	if entries.is_empty():
		_reopen_unit_menu(u)
		return
	var vbox := _picker_list("物品交换", "%s ⇄ %s · 选择物品转移给对方" % [String(u.name), String(ally.name)], entries.size() + 1, "icon_crystal.png", back)
	for rec in entries:
		var entry: Dictionary = rec[&"entry"]
		var owner: Dictionary = rec[&"owner"]
		var receiver: Dictionary = ally if owner == u else u
		var b := _picker_button()
		b.text = "%s → %s\n%s ×%d" % [String(owner.name), String(receiver.name), ItemData.item_name(entry.get(&"id", &"")), int(entry.get(&"uses", 0))]
		b.pressed.connect(func():
			_ui.close_menu()
			TradeSystemScript.execute_trade(owner, receiver, entry)
			_ui.update_unit_sprite(u)
			_ui.update_unit_sprite(ally)
			if _ui.on_record_action.is_valid():
				_ui.on_record_action.call("交换 %s → %s（%s）" % [
					String(owner.name), String(receiver.name),
					ItemData.item_name(entry.get(&"id", &""))])
			_reopen_unit_menu(u)
		)
		vbox.add_child(b)
	var bclose := _picker_button()
	bclose.text = "返回"
	bclose.pressed.connect(func():
		if not go_back():
			_ui.close_menu()
			_reopen_unit_menu(u)
	)
	vbox.add_child(bclose)


## 自由动作收尾：不置 hasActed，回到行动菜单继续选择（攻击/技能/物品/等待）。
func _reopen_unit_menu(u: Dictionary) -> void:
	open_unit_menu(u, u.position, u.position)


func _open_attack_target_picker(u: Dictionary, targets: Array) -> void:
	var vbox := _picker_list("攻击目标", "%d 个目标 · 悬浮查看战斗预测" % targets.size(), targets.size(), "icon_swords.png")
	for t in targets:
		var b := _picker_button()
		b.text = _target_text(t)
		b.set_meta("hover_target_id", t.id)
		# 攻击目标专属：hover 时显示战斗预测与背击/追击战场标记。
		b.name = "AttackTarget_%s" % t.id
		b.set_meta("hover_attack_target", true)
		b.mouse_entered.connect(func(): preview_attack(u, t))
		b.mouse_exited.connect(func():
			if is_instance_valid(_ui):
				_ui.close_preview()
		)
		b.pressed.connect(func(): _ui.on_attack_target_selected.call(u, t))
		vbox.add_child(b)


func preview_attack(attacker: Dictionary, defender: Dictionary) -> void:
	_ui.on_set_mode.call(MODE_MENU)
	var def_tile = _ui.grid.tile_at(defender.position.x, defender.position.y)
	# 尾参 allies 与 resolver.resolve_attack 同口径（grid.units.values()）：
	# 预览的 pincer 摘要与真实结算同判定同公式。
	var allies: Array = _ui.grid.units.values()
	var prev := CombatSystem.preview(attacker, defender, def_tile.avoid_bonus, def_tile.def_bonus, allies)
	_ui._show_preview_panel(attacker, defender, prev)


## 玩家明确确认预览后执行攻击。
func confirm_attack(attacker: Dictionary, defender: Dictionary) -> void:
	_ui.on_resolve_combat.call(attacker, defender, func():
		_ui.on_finish_player_action.call(attacker, "攻击 " + String(defender.name))
	)


## 自适应菜单：卡片内容由容器排布，长列表只纵向滚动，不按条目数撑出屏幕。
func _menu_list(title: String, description: String, item_count: int) -> VBoxContainer:
	_ui.on_set_mode.call(MODE_MENU)
	var margin := PixelMarginScript.new()
	margin.name = "BattleMenuShell"
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_ui.menu_container.add_child(margin)
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var center := PixelCenterScript.new()
	center.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_child(center)
	var card = PixelPanelScene.instantiate()
	card.name = "BattleMenuCard"
	card.title = title
	card.description = description
	center.add_child(card)
	var scroll := PixelScrollScript.new()
	scroll.name = "BattleMenuScroll"
	card.get_content_slot().add_child(scroll)
	var list := PixelVBoxScript.new()
	list.name = "BattleMenuList"
	list.gap = ComponentThemeScript.SPACE_SM
	list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(list)
	# viewport 改变时重算可用空间，尺寸只决定滚动窗口，条目最小高度交给主题。
	var fit := func():
		var viewport: Vector2 = _ui.get_viewport().get_visible_rect().size
		var width := minf(ComponentThemeScript.SPACE_LG * 18.0, viewport.x - ComponentThemeScript.SPACE_LG * 4.0)
		var row_height := ComponentThemeScript.FONT_BODY * 2.0 + ComponentThemeScript.BUTTON_MARGIN_Y * 2.0 + ComponentThemeScript.SPACE_SM
		var max_height := maxf(row_height, viewport.y - ComponentThemeScript.SPACE_LG * 10.0)
		scroll.custom_minimum_size = Vector2(maxf(width, 0.0), minf(row_height * maxi(item_count, 1), max_height))
	fit.call()
	# 绑定节点方法，菜单释放后自动解除视口信号，避免回调触碰已释放控件。
	var resize_callback := fit.bind()
	_ui.get_viewport().size_changed.connect(resize_callback)
	margin.tree_exiting.connect(func():
		if _ui.get_viewport().size_changed.is_connected(resize_callback):
			_ui.get_viewport().size_changed.disconnect(resize_callback)
	)
	return list


func _picker_list(title: String, description: String, item_count: int, icon_file: String, back := Callable()) -> VBoxContainer:
	submenu_open = true
	_submenu_back = back
	if not _ui.srpg_ui:
		var legacy_list := _menu_list(title, description, item_count)
		_focus_first_enabled.call_deferred(legacy_list)
		return legacy_list
	_ui.on_set_mode.call(MODE_MENU)
	var host: Control = _ui.menu_container
	var inset := ComponentThemeScript.SPACE_MD
	var panel := SrpgUiScript.frame(ComponentThemeScript.SRPG_PICKER_PANEL, ComponentThemeScript.SRPG_PANEL_BG, inset)
	panel.name = "SrpgBattlePicker"
	host.add_child(panel)
	var content := panel.get_content_slot()
	var header := SrpgUiScript.hbox()
	content.add_child(header)
	header.add_child(SrpgUiScript.icon(icon_file))
	var heading := SrpgUiScript.label(title, ComponentThemeScript.SRPG_GOLD)
	heading.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	heading.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	header.add_child(heading)
	content.add_child(SrpgUiScript.label(description, ComponentThemeScript.SRPG_CAPTION))
	content.add_child(SrpgUiScript.divider())
	var scroll := SrpgUiScript.scroll()
	scroll.name = "BattleMenuScroll"
	content.add_child(scroll)
	var list := SrpgUiScript.vbox()
	list.name = "BattleMenuList"
	list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(list)
	var fit := func() -> void:
		var margin := float(ComponentThemeScript.SRPG_SCREEN_MARGIN)
		var top := margin
		var width := minf(360.0, host.size.x - 2.0 * margin)
		var left := minf(margin + ComponentThemeScript.SRPG_ROSTER_WIDTH + inset, host.size.x - width - margin)
		var header_height := content.get_combined_minimum_size().y + 2.0 * inset
		var rows_height := 60.0 * item_count
		var bottom := float(ComponentThemeScript.SRPG_TURN_BAR_HEIGHT + ComponentThemeScript.SPACE_SM)
		panel.position = Vector2(left, top)
		panel.size = Vector2(maxf(width, 0.0), maxf(0.0, minf(header_height + rows_height, host.size.y - top - margin - bottom)))
	fit.call()
	host.resized.connect(fit)
	panel.tree_exiting.connect(func() -> void: host.resized.disconnect(fit))
	_focus_first_enabled.call_deferred(list)
	return list


func _picker_button() -> Button:
	return _button(ComponentThemeScript.SRPG_PICKER_ROW if _ui.srpg_ui else &"")


func _button(skin: StringName = &"") -> Button:
	var button: PixelButton
	if skin.is_empty():
		button = PixelButtonScript.new()
		button.semantic = ComponentThemeScript.ButtonSemantic.SECONDARY
	else:
		button = SrpgUiScript.button("", "", skin)
	button.hover_sfx_enabled = false
	button.click_sfx_enabled = false
	button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	button.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	button.alignment = HORIZONTAL_ALIGNMENT_LEFT
	return button


func _target_text(target: Dictionary) -> String:
	return "%s · HP %d/%d" % [String(target.name), int(target.hp), EquipmentData.capacity_hp(target)]
