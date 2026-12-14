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

const ACTION_MENU_WIDTH := 384.0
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
var _plan: Dictionary = {}
var _area: Dictionary = {}
var _area_hint: Label
var _active_list: VBoxContainer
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
	var usable_items := ItemData.usable_items(u)
	var has_items := not (u.get(&"items", []) as Array).is_empty()
	var trade_targets: Array = TradeSystemScript.adjacent_trade_targets(u, _ui.grid)
	var title := ("行动指令 · " if _ui.srpg_ui else "行动菜单 · ") + String(u.name)
	var summary := "HP %d/%d · MP %d/%d" % [int(u.hp), EquipmentData.capacity_hp(u),
		int(u.get(&"mp", 0)), EquipmentData.capacity_mp(u)]
	var list := _action_list(title, summary, u) if _ui.srpg_ui else _menu_list(title, summary + " · Esc 撤销 / 关闭", 5)

	_add_action(list, "Attack", "攻击", "icon_swords.png", KEY_1,
		"战技 / 魔法", true, _open_skill_picker.bind(u))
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
		trade.tooltip_text = "与相邻友军转移物品或武器（自由动作，不消耗行动）"
	_add_action(list, "Wait", "原地待命" if _ui.srpg_ui else "等待", "icon_shield.png", KEY_4,
		"", true, _wait.bind(u))
	if _ui.srpg_ui:
		var cancellation: Callable = _ui.on_cancel_move
		var moved := at_pos != _from_pos or bool(u.get(&"hasMoved", false))
		_add_action(list, "Cancel", "撤销移动" if moved else "返回", "icon_close.png", KEY_ESCAPE,
			"", cancellation.is_valid(), cancellation)
	_active_list = list
	_focus_first_enabled.call_deferred(list)


func _focus_first_enabled(list: Variant) -> void:
	if not is_instance_valid(list) or list != _active_list or not list.is_visible_in_tree():
		return
	var focused: Control = list.get_viewport().gui_get_focus_owner()
	if focused != null and list.is_ancestor_of(focused):
		return
	for child in list.get_children():
		if not child is Button:
			continue
		var button: Button = child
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
		button.autowrap_mode = TextServer.AUTOWRAP_OFF
		SrpgBattleHudScript.add_action_background(button)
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
	if submenu_open and is_instance_valid(_active_list) and key in [KEY_UP, KEY_DOWN, KEY_W, KEY_S, KEY_ENTER, KEY_KP_ENTER, KEY_J, KEY_Z]:
		var buttons := _active_list.get_children().filter(func(b): return b is Button and not b.disabled)
		if buttons.is_empty():
			return true
		var index := buttons.find(_active_list.get_viewport().gui_get_focus_owner())
		if key in [KEY_UP, KEY_DOWN, KEY_W, KEY_S]:
			var step := -1 if key in [KEY_UP, KEY_W] else 1
			buttons[wrapi(index + step, 0, buttons.size())].grab_focus()
		elif index >= 0:
			buttons[index].pressed.emit()
		return true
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
		var bottom := float(ComponentThemeScript.SRPG_TURN_BAR_HEIGHT + ComponentThemeScript.SPACE_SM)
		var available := maxf(0.0, host.size.y - top - margin - bottom)
		var desired := menu.get_combined_minimum_size().y + list.get_combined_minimum_size().y
		menu.position = Vector2(margin, maxf(top, (host.size.y - minf(desired, available)) * 0.5))
		menu.size = Vector2(clampf(host.size.x - margin * 2.0, 0.0, ACTION_MENU_WIDTH), minf(desired, available))
		_fit_attack_panels(host, menu)
	fit.call()
	host.resized.connect(fit)
	list.minimum_size_changed.connect(fit)
	menu.tree_exiting.connect(func() -> void: host.resized.disconnect(fit))
	return list


## 物理战技配物理武器，法术配魔法书，治疗和辅助也可配法杖。
static func _matches_weapon(skill: StringName, weapon: Dictionary) -> bool:
	var kind := StringName(weapon.get(&"type", &""))
	if kind == &"" or int(weapon.get(&"uses", 1)) <= 0:
		return false
	if skill == &"":
		return kind != &"staff"
	var sk := SkillData.get_skill(skill)
	if sk.is_empty():
		return false
	if sk.element == &"physical":
		return WeaponData.is_physical(kind)
	return kind in [&"anima", &"dark"] or (kind == &"staff" and sk.type in [&"heal", &"buff"])


## 选项绑定背包下标，同款武器可以各自消耗耐久。
static func weapon_options(u: Dictionary, skill: StringName) -> Array[int]:
	var options: Array[int] = []
	var bag: Array = u.get(&"weaponBag", [])
	var current := WeaponData.current_slot(u)
	for i in bag.size():
		var entry: Dictionary = bag[i]
		if entry.uses <= 0 or not _matches_weapon(skill, WeaponData.WEAPONS[entry.id]):
			continue
		if not WeaponData.owner_matches(u, entry) or not WeaponData.can_wield(u, entry.id):
			continue
		if i == current:
			options.push_front(i)
		else:
			options.append(i)
	return options


static func _with_weapon(u: Dictionary, slot: int) -> Dictionary:
	var actor := u.duplicate()
	actor.weaponSlot = slot
	var id: StringName = u.weaponBag[slot].id
	if id != WeaponData.unit_weapon(u).get(&"id"):
		if id == u.weapon.get(&"id"):
			EquipmentData.unequip(actor, &"weapon")
		else:
			EquipmentData.equip(actor, id)
	return actor


func _targets(u: Dictionary, skill: StringName) -> Array:
	if skill == &"":
		return _ui.attack_targets_for(u, u.position)
	if SkillData.get_skill(skill).get(&"areaRadius", 0) > 0:
		for covered in SkillSystem.area_options(u, skill, _ui.grid).values():
			if not covered.is_empty():
				return covered
		return []
	return SkillSystem.targets_for(u, skill, _ui.grid)


func _open_skill_picker(u: Dictionary, selected := &"") -> void:
	_ui.close_menu()
	_ui.cancel_action_preview()
	if _ui.srpg_ui:
		open_unit_menu(u, u.position, u.position)
	var skills := SkillData.owned_skills(u)
	skills.push_front({id = &"", name = "普通攻击", mpCost = 0, desc = "使用武器进行普通攻击"})
	var list := _picker_list("战技", "MP %d/%d · ↑↓ 选择 · Enter 确认" % [u.mp, EquipmentData.capacity_mp(u)],
		skills.size(), "icon_flame.png", Callable(), 1)
	for sk in skills:
		var id: StringName = sk.id
		var b := _picker_button()
		b.name = "PlanNormal" if id == &"" else "PlanSkill_" + String(id)
		b.text = String(sk.name) + (" · MP %d" % SkillData.mp_cost(u, sk) if id != &"" else "")
		b.tooltip_text = sk.desc
		if id != &"":
			b.icon = SkillData.skill_icon(id)
			b.expand_icon = true
			b.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
			b.mouse_entered.connect(_ui.show_support_range.bind(u, id))
			b.focus_entered.connect(_ui.show_support_range.bind(u, id))
		else:
			b.focus_entered.connect(_ui.clear_support_range)
			b.mouse_entered.connect(_ui.clear_support_range)
		var reason := ""
		var cd := int(u.get(&"skillCooldowns", {}).get(id, 0))
		if id != &"" and BuffSystem.silenced(u):
			reason = "沉默中"
		elif weapon_options(u, id).is_empty():
			reason = "缺少匹配武器"
			if id != &"" and sk.element != &"physical":
				reason = "缺少魔法书或法杖" if sk.type in [&"heal", &"buff"] else "缺少魔法书"
			if u.weaponBag.any(func(e): return not WeaponData.owner_matches(u, e) and _matches_weapon(id, WeaponData.WEAPONS[e.id])):
				reason = "他人专属武器"
			if u.weaponBag.any(func(e): return WeaponData.owner_matches(u, e) and e.uses == 0 and _matches_weapon(id, WeaponData.WEAPONS[e.id])):
				reason = "武器耐久耗尽"
		elif cd > 0:
			reason = "冷却 %d 回合" % cd
		elif u.mp < SkillData.mp_cost(u, sk):
			reason = "MP 不足"
		elif _targets(u, id).is_empty():
			reason = "无合法目标"
		if not reason.is_empty():
			b.disabled = true
			b.modulate = Color(0.58, 0.58, 0.58)
			b.text += " · " + reason
		b.pressed.connect(_open_weapons.bind(u, id))
		list.add_child(b)
		if id == selected and not b.disabled:
			b.grab_focus()


func _open_weapons(u: Dictionary, skill: StringName) -> void:
	var options := weapon_options(u, skill)
	if options.is_empty() or (skill != &"" and not SkillSystem.can_use(_with_weapon(u, options[0]), skill)):
		return
	_open_skill_picker(u, skill)
	var title := "普通攻击" if skill == &"" else SkillData.skill_name(skill)
	var chosen := _active_list.get_viewport().gui_get_focus_owner() as Button
	if chosen != null and _active_list.is_ancestor_of(chosen):
		chosen.text = "✓ " + chosen.text
	if not _ui.srpg_ui:
		_ui.close_menu()
	var list := _picker_list("武器 · " + title, WeaponData.mastery_text(u), options.size(), "icon_swords.png",
		_open_skill_picker.bind(u, skill), 2)
	for gear in options:
		var actor := _with_weapon(u, gear)
		var w := WeaponData.unit_weapon(actor)
		var b := _picker_button()
		b.name = "PlanWeapon_" + String(w.id)
		if list.has_node(NodePath(b.name)):
			b.name += "_%d" % gear
		b.text = ("魔法书 · " if w.type in [&"anima", &"dark"] else "") + String(w.name)
		b.text += "（当前）" if gear == WeaponData.current_slot(u) else ""
		b.text += " · 耐久 " + WeaponData.durability_text(u.weaponBag[gear]) + "\n"
		if skill == &"":
			b.text += "威力 %d · 命中 %d" % [w.might, w.hit]
		else:
			var stat := &"str" if WeaponData.is_physical(w.type) else &"mag"
			b.text += "%s %d · 技巧 %d" % ["力量" if stat == &"str" else "魔力",
				SkillSystem.effective_stat(actor, stat), SkillSystem.effective_stat(actor, &"skl")]
			if WeaponData.bonus(u.weaponBag[gear]) > 0:
				b.text += " · 武器加成 +%d" % WeaponData.bonus(u.weaponBag[gear])
		b.pressed.connect(_open_targets.bind(u, skill, gear))
		list.add_child(b)


func _open_targets(u: Dictionary, skill: StringName, gear: int) -> void:
	if not weapon_options(u, skill).has(gear):
		return
	var actor := _with_weapon(u, gear)
	if skill != &"" and SkillData.get_skill(skill).get(&"areaRadius", 0) > 0:
		_open_area_picker(u, skill, gear)
		return
	var targets := _targets(actor, skill)
	if targets.is_empty():
		return
	_ui.close_menu()
	if skill != &"" and SkillData.get_skill(skill).targetType == &"self":
		open_plan(u, u, skill, gear)
		return
	var title := "普通攻击" if skill == &"" else SkillData.skill_name(skill)
	var list := _picker_list(title + " · " + String(WeaponData.unit_weapon(actor).name), "选择目标", targets.size(),
		"icon_swords.png", _open_weapons.bind(u, skill))
	_skill_target_action = _select_target.bind(u, skill, gear)
	for t in targets:
		var b := _picker_button()
		b.name = "AttackTarget_%s" % t.id
		b.text = _target_text(t)
		b.set_meta("hover_target_id", t.id)
		if skill == &"":
			b.set_meta("hover_attack_target", true)
			b.mouse_entered.connect(preview_attack.bind(actor, t))
			b.mouse_exited.connect(func():
				if not has_plan():
					_ui.close_preview())
		b.pressed.connect(select_skill_target.bind(t.id))
		list.add_child(b)


func _open_area_picker(u: Dictionary, skill: StringName, gear: int) -> void:
	var options := SkillSystem.area_options(u, skill, _ui.grid)
	var best := Vector2i(-1, -1)
	var best_count := 0
	for center in options:
		if options[center].size() > best_count:
			best = center
			best_count = options[center].size()
	if best_count == 0:
		return
	_ui.close_menu()
	_ui.cancel_action_preview()
	_ui.on_set_mode.call(MODE_MENU)
	submenu_open = true
	_submenu_back = _open_weapons.bind(u, skill)
	_area = {unit = u, skill = skill, gear = gear, options = options}
	_area_hint = SrpgUiScript.label("", ComponentThemeScript.SRPG_GOLD)
	_area_hint.name = "AreaSkillHint"
	_area_hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_area_hint.add_theme_color_override("font_outline_color", Color.BLACK)
	_area_hint.add_theme_constant_override("outline_size", 6)
	_ui.menu_container.add_child(_area_hint)
	_area_hint.set_anchors_and_offsets_preset(Control.PRESET_TOP_WIDE)
	_area_hint.position.y = 76
	aim_area(best)


func is_picking_area() -> bool:
	return not _area.is_empty()


func aim_area(cell: Vector2i, confirm := false) -> void:
	if not is_picking_area() or not _ui.grid.in_bounds(cell.x, cell.y):
		return
	var u: Dictionary = _area.unit
	var skill: StringName = _area.skill
	var gear: int = _area.gear
	var valid: bool = _area.options.has(cell)
	var targets: Array = _area.options.get(cell, [])
	var title := SkillData.skill_name(skill)
	var status := "覆盖 %d 人" % targets.size() if valid else "超出射程"
	_area_hint.text = "%s · %s   蓝框选中心 · 橙色覆盖   点击 / 回车确认 · Esc 返回" % [title, status]
	_ui.on_area_preview.call(u, skill, cell, valid)
	if not confirm or targets.is_empty():
		return
	_ui.close_menu()
	var list := _picker_list("%s · 覆盖 %d 人" % [title, targets.size()], "", targets.size(),
		"icon_vortex.png", _open_targets.bind(u, skill, gear))
	# 逐人预测：用所选装备的副本，只读调用共享 preview，不改单位、费用或结算。
	var actor := _with_weapon(u, gear)
	for target in targets:
		var row := SrpgUiScript.label(_area_target_text(actor, target, skill), ComponentThemeScript.SRPG_CAPTION)
		row.name = "AreaTarget_" + String(target.id)
		row.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		row.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		list.add_child(row)
	_plan = {unit = u, target = targets[0], skill = skill, gear = gear, center = cell}
	_ui.on_area_preview.call(u, skill, cell, true)
	var commit := _picker_button()
	commit.name = "PlanConfirm"
	commit.text = "确认施放 · MP %d" % SkillData.mp_cost(u, SkillData.get_skill(skill))
	commit.pressed.connect(submit_plan)
	list.add_child(commit)


## 范围技能对单个目标的预测行：沿用 SkillSystem.preview 的共享描述（含抗性/免疫/层数）；
## 治疗把未封顶的「治疗 ~总量」换成实际 hp_delta，击退只展示预览格数、不承诺落点。
func _area_target_text(actor: Dictionary, target: Dictionary, skill: StringName) -> String:
	var prev := SkillSystem.preview(actor, target, skill, _ui.grid)
	var desc := String(prev.get(&"desc", ""))
	if StringName(String(prev.get(&"type", ""))) == &"heal":
		var parts := desc.split(" · ", false, 1)
		var suffix := (" · " + parts[1]) if parts.size() > 1 else ""
		desc = "治疗 +%d%s" % [int(prev.get(&"hp_delta", 0)), suffix]
	return "%s · HP %d/%d · %s" % [String(target.name), int(target.hp),
		EquipmentData.capacity_hp(target), desc]


func _select_target(id: StringName, u: Dictionary, skill: StringName, gear: int) -> void:
	for target in _targets(u, skill):
		if target.id == id:
			open_plan(u, target, skill, gear)
			return


func is_picking_skill_target() -> bool:
	return is_picking_area() or _skill_target_action.is_valid()


func select_skill_target(target_id: StringName) -> void:
	if _skill_target_action.is_valid() and not target_id.is_empty():
		_skill_target_action.call(target_id)


func clear_menu_state() -> void:
	if is_picking_area() or _plan.has("center"):
		_ui.on_area_preview.call({}, &"", Vector2i.ZERO, false)
	_area = {}
	_area_hint = null
	_active_list = null
	_plan = {}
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
	for owner in [u, ally]:
		for weapon in owner.get(&"weaponBag", []):
			entries.append({entry = weapon, owner = owner, weapon = true})
	if entries.is_empty():
		_reopen_unit_menu(u)
		return
	var vbox := _picker_list("背包交换", "%s ⇄ %s · 选择一件转移" % [String(u.name), String(ally.name)], entries.size() + 1, "icon_crystal.png", back)
	for rec in entries:
		var entry: Dictionary = rec[&"entry"]
		var owner: Dictionary = rec[&"owner"]
		var receiver: Dictionary = ally if owner == u else u
		var b := _picker_button()
		var weapon := bool(rec.get("weapon", false))
		var caption := WeaponData.display_name(entry) if weapon else ItemData.item_name(entry.id)
		var detail := WeaponData.durability_text(entry) if weapon else "×%d" % entry.uses
		if weapon and (not WeaponData.owner_matches(receiver, entry) or not WeaponData.can_wield(receiver, entry.id)):
			detail += " · 仅携带"
		b.text = "%s → %s\n%s %s" % [owner.name, receiver.name, caption, detail]
		b.pressed.connect(func():
			var result := TradeSystemScript.transfer_weapon(owner, receiver, entry) if weapon else TradeSystemScript.execute_trade(owner, receiver, entry)
			if not result.ok:
				return
			_ui.close_menu()
			_ui.update_unit_sprite(u)
			_ui.update_unit_sprite(ally)
			if _ui.on_record_action.is_valid():
				_ui.on_record_action.call("交换 %s → %s（%s）" % [
					String(owner.name), String(receiver.name),
					caption])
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


func preview_attack(attacker: Dictionary, defender: Dictionary) -> void:
	_ui.on_set_mode.call(MODE_MENU)
	var def_tile = _ui.grid.tile_at(defender.position.x, defender.position.y)
	# 尾参 allies 与 resolver.resolve_attack 同口径（grid.units.values()）：
	# 预览的 pincer 摘要与真实结算同判定同公式。
	var allies: Array = _ui.grid.units.values()
	var prev := CombatSystem.preview(attacker, defender, def_tile.avoid_bonus, def_tile.def_bonus, allies)
	_ui._show_preview_panel(attacker, defender, prev)


func open_plan(u: Dictionary, target: Dictionary, skill: StringName, gear: int) -> void:
	_ui.close_menu()
	if not weapon_options(u, skill).has(gear):
		return
	var actor := _with_weapon(u, gear)
	var title := "普通攻击" if skill == &"" else SkillData.skill_name(skill)
	var list := _picker_list(title + " · " + String(WeaponData.unit_weapon(actor).name), _target_text(target), 1,
		"icon_swords.png", _open_targets.bind(u, skill, gear) if target != u else _open_weapons.bind(u, skill))
	_plan = {unit = u, target = target, skill = skill, gear = gear}
	var commit := _picker_button()
	commit.name = "PlanConfirm"
	commit.text = "确认施放" if target.faction == u.faction else "发动进攻"
	commit.pressed.connect(submit_plan)
	list.add_child(commit)
	if skill == &"":
		preview_attack(actor, target)
	else:
		_ui._show_skill_preview(actor, target, skill)


func has_plan() -> bool:
	return not _plan.is_empty()


func submit_plan() -> void:
	if not has_plan() or not _ui.can_submit_plan.call():
		return
	var u: Dictionary = _plan.unit
	var target: Dictionary = _plan.target
	var skill: StringName = _plan.skill
	var gear: int = _plan.gear
	if u.hasActed or u.isDead or target.isDead or not is_same(_ui.grid.units.get(u.id), u) or not is_same(_ui.grid.units.get(target.id), target):
		return
	if not weapon_options(u, skill).has(gear):
		return
	var actor := _with_weapon(u, gear)
	var center: Vector2i = _plan.get("center", Vector2i(-1, -1))
	var targets := [target]
	if _plan.has("center"):
		if not u.skills.has(skill) or not SkillSystem.can_use(actor, skill):
			return
		targets = SkillSystem.targets_for(actor, skill, _ui.grid, center)
		if targets.is_empty():
			return
	elif skill == &"":
		if not _ui.attack_targets_for(actor, actor.position).has(target):
			return
	elif not u.skills.has(skill) or not SkillSystem.can_use(actor, skill) or not SkillSystem.targets_for(actor, skill, _ui.grid).has(target):
		return
	_ui.close_menu()
	_ui.cancel_action_preview()
	var previous: Variant = u.get(&"equipment")
	u.weaponSlot = gear
	u.equipment = actor.get(&"equipment", {})
	var finish := func() -> void:
		u.erase(&"weaponSlot")
		if previous == null:
			u.erase(&"equipment")
		else:
			u.equipment = previous
		_ui.on_finish_player_action.call(u, "攻击 " + String(target.name) if skill == &"" else "技能 " + SkillData.skill_name(skill))
	if skill == &"":
		_ui.on_resolve_combat.call(u, target, finish)
	else:
		if center.x >= 0:
			await _ui.on_resolve_skill.call(u, targets, skill, center)
		else:
			await _ui.on_resolve_skill.call(u, targets, skill)
		finish.call()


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


## 战技单独居中；选定战技后，两个面板按实际高度整体居中。
func _fit_attack_panels(host: Control, menu: Control) -> void:
	var upper := host.get_node_or_null("SrpgBattlePicker") as Control
	if upper == null:
		return
	var lower := host.get_node_or_null("WeaponPicker") as Control
	var margin := float(ComponentThemeScript.SRPG_SCREEN_MARGIN)
	var gap := float(ComponentThemeScript.SPACE_MD) if lower != null else 0.0
	var available := maxf(0.0, host.size.y - 2.0 * margin - ComponentThemeScript.SRPG_TURN_BAR_HEIGHT - ComponentThemeScript.SPACE_SM)
	var space := available - gap
	var first := float(upper.get_meta("desired_height"))
	var second := float(lower.get_meta("desired_height")) if lower != null else 0.0
	# 短列表保留自然高度，剩余空间交给长列表滚动。
	upper.size.y = minf(first, space - minf(second, space * 0.5))
	if lower != null:
		lower.size.y = minf(second, space - upper.size.y)
	var height := upper.size.y + gap + (lower.size.y if lower != null else 0.0)
	upper.position.y = clampf(menu.get_rect().get_center().y - height * 0.5, margin, maxf(margin, margin + available - height))
	if lower != null:
		lower.position.y = upper.get_rect().end.y + gap


func _picker_list(title: String, description: String, item_count: int, icon_file: String, back := Callable(), section := 0) -> VBoxContainer:
	submenu_open = true
	_submenu_back = back
	if not _ui.srpg_ui:
		var legacy_list := _menu_list(title, description, item_count)
		_active_list = legacy_list
		_focus_first_enabled.call_deferred(legacy_list)
		return legacy_list
	_ui.on_set_mode.call(MODE_MENU)
	var host: Control = _ui.menu_container
	var inset := ComponentThemeScript.SPACE_MD
	var panel := SrpgUiScript.frame(ComponentThemeScript.SRPG_PICKER_PANEL, ComponentThemeScript.SRPG_PANEL_BG, inset)
	panel.name = "WeaponPicker" if section == 2 else "SrpgBattlePicker"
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
		var left := minf(margin + ACTION_MENU_WIDTH + inset, host.size.x - width - margin)
		var header_height := content.get_combined_minimum_size().y + 2.0 * inset
		var rows_height := 60.0 * item_count
		var bottom := float(ComponentThemeScript.SRPG_TURN_BAR_HEIGHT + ComponentThemeScript.SPACE_SM)
		var available := host.size.y - top - margin - bottom
		if section != 0:
			width = minf(440.0, host.size.x - 2.0 * margin)
			left = minf(maxf(ACTION_MENU_WIDTH + margin + inset, (host.size.x - width) * 0.5), host.size.x - width - margin)
			panel.set_meta("desired_height", header_height + rows_height)
			panel.position.x = left
			panel.size.x = maxf(width, 0.0)
			_fit_attack_panels(host, host.get_node("SrpgBattleActionMenu"))
			return
		panel.position = Vector2(left, top)
		panel.size = Vector2(maxf(width, 0.0), maxf(0.0, minf(header_height + rows_height, available)))
	fit.call()
	host.resized.connect(fit)
	panel.tree_exiting.connect(func() -> void: host.resized.disconnect(fit))
	_active_list = list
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
