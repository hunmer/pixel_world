## tests/battle_unit_menu_contract.gd — 战斗单位菜单：范围技能逐人预测与可达性契约
## 覆盖：①六项自定义技能（独立 SkillData.set_context 夹具）战技菜单键盘可达末项、纵向滚动
## ②范围技能逐人预测显示在 BattleMenuScroll 内部（抗性/免疫/叠层上限/击退格数/治疗封顶）
## ③原地范围仅可选施法者所在中心、取消返回武器→战技菜单
## ④无合法目标技能按钮禁用并注明原因
## ⑤法杖限制：治疗/辅助可用，非 heal/buff 法术缺魔法书禁用；仅选择不消耗、不改单位状态
## 运行：godot --headless --path game --script res://tests/battle_unit_menu_contract.gd
extends SceneTree

const UnitScript = preload("res://scripts/core/unit.gd")

const SKILL_IDS: Array[StringName] = [
	&"fire_bolt", &"spring", &"bless", &"nova", &"far_bolt", &"curse",
]

const FIXTURE_SKILLS := {
	"skills": [
		{
			"id": "fire_bolt", "name": "火矢", "desc": "单体火伤并灼烧", "type": "damage",
			"element": "fire", "targetType": "enemy", "range": [1, 3], "mpCost": 1,
			"cooldown": 0, "power": 10, "hitBonus": 100,
			"condition": {"kind": "burn", "turns": 2, "amount": 2, "maxStacks": 2},
			"onHit": {"knockback": 1},
		},
		{
			"id": "spring", "name": "春泉", "desc": "群体治疗", "type": "heal",
			"element": "holy", "targetType": "aoe_ally", "range": [1, 3],
			"areaRadius": 1, "areaShape": "diamond", "mpCost": 2, "cooldown": 0, "power": 8,
		},
		{
			"id": "bless", "name": "祝福", "desc": "友军防御提升", "type": "buff",
			"element": "holy", "targetType": "ally", "range": [1, 3], "mpCost": 1,
			"cooldown": 0, "power": 0, "stat": "def", "buffValue": 2, "buffTurns": 2,
		},
		{
			"id": "nova", "name": "炎环", "desc": "原地炎爆", "type": "aoe", "element": "fire",
			"targetType": "aoe_enemy", "range": [0, 0], "areaRadius": 1, "areaShape": "diamond",
			"mpCost": 2, "cooldown": 0, "power": 6, "hitBonus": 100,
			"condition": {"kind": "burn", "turns": 2, "amount": 2, "maxStacks": 2},
			"onHit": {"knockback": 1},
		},
		{
			"id": "far_bolt", "name": "远火", "desc": "远距离火伤", "type": "damage",
			"element": "fire", "targetType": "enemy", "range": [4, 5], "mpCost": 1,
			"cooldown": 0, "power": 9, "hitBonus": 100,
		},
		{
			"id": "curse", "name": "诅咒", "desc": "敌方防御降低", "type": "debuff",
			"element": "dark", "targetType": "enemy", "range": [1, 3], "mpCost": 1,
			"cooldown": 0, "power": 0, "stat": "def", "buffValue": -3, "buffTurns": 2,
		},
	],
}

var failures := 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	if condition:
		return
	failures += 1
	push_error(message)


func _settle() -> void:
	for i in range(5):
		await process_frame


func _plain_rows(size: int) -> Array:
	var rows: Array = []
	for y in size:
		var row: Array = []
		for x in size:
			row.append(&"plain")
		rows.append(row)
	return rows


func _make_unit(id: String, name: String, faction: StringName, pos: Vector2i, class_id: StringName) -> Dictionary:
	var u: Dictionary = UnitScript.create_random_unit(
		StringName(id), name, faction, 3, pos, ProfessionData.get_profession(class_id))
	u[&"skills"] = SKILL_IDS.duplicate()
	u[&"stats"][&"hp"] = 200
	u[&"stats"][&"mp"] = 30
	u[&"stats"][&"mag"] = 10
	u[&"stats"][&"res"] = 5
	u[&"stats"][&"def"] = 5
	u[&"mp"] = 30
	u[&"hp"] = EquipmentData.capacity_hp(u)
	u[&"attackRange"] = [1, 1]
	return u


func _build_ui(grid: GridSystem, units: Array) -> Dictionary:
	var turn := TurnManager.new(units)
	root.add_child(turn)
	var ui: Node = load("res://scripts/battle/battle_ui.gd").new()
	ui.setup(null, grid, {}, turn)
	ui.chapter = {victory = {type = &"defend_turns", turns = 5}}
	ui.on_set_mode = func(_mode): pass
	ui.on_clear_pending_move_undo = func(): pass
	ui.on_cancel_move = func(): pass
	ui.on_area_preview = func(_u, _sk, _cell, _valid): pass
	ui.on_show_support_range = func(_u, _sk): pass
	ui.on_clear_support_range = func(): pass
	ui.on_finish_player_action = func(_u, _label): pass
	ui.on_select_unit = func(_id): pass
	root.add_child(ui)
	ui.build(func(): pass, func(): pass, func(): pass)
	await _settle()
	return {ui = ui, turn = turn}


func _free_ui(ctx: Dictionary) -> void:
	if ctx.get("ui") != null and is_instance_valid(ctx.ui):
		ctx.ui.queue_free()
	if ctx.get("turn") != null and is_instance_valid(ctx.turn):
		ctx.turn.queue_free()
	await _settle()


func _open_skill_picker(ui: Node, u: Dictionary) -> void:
	ui.open_unit_menu(u, u.position, u.position)
	await _settle()
	var attack := ui.menu_container.find_child("BattleActionAttack", true, false) as Button
	_expect(attack != null and not attack.disabled, "行动菜单应有可用的战技入口")
	if attack != null:
		attack.pressed.emit()
	await _settle()
	_expect(ui.menu_container.find_child("SrpgBattlePicker", true, false) != null, "应打开战技选择面板")


func _press(ui: Node, node_name: String) -> Button:
	var b := ui.menu_container.find_child(node_name, true, false) as Button
	_expect(b != null, "菜单缺少按钮 %s" % node_name)
	if b != null and not b.disabled:
		b.pressed.emit()
	await _settle()
	return b


func _skill_button(ui: Node, skill_id: StringName) -> Button:
	return ui.menu_container.find_child("PlanSkill_" + String(skill_id), true, false) as Button


func _snapshot(units: Array) -> String:
	var parts: Array = []
	for u in units:
		parts.append(str({
			id = u.id, hp = u.hp, mp = u.mp, position = u.position,
			weapon = u.get(&"weapon"), weaponBag = u.get(&"weaponBag"),
			weaponSlot = u.get(&"weaponSlot"), skills = u.get(&"skills"),
			skillCooldowns = u.get(&"skillCooldowns"), buffs = u.get(&"buffs"),
			hasActed = u.get(&"hasActed"), hasMoved = u.get(&"hasMoved"),
		}))
	return "|".join(parts)


func _area_row(ui: Node, scroll: ScrollContainer, target: Dictionary, skill_id: StringName, actor: Dictionary, grid: GridSystem) -> Label:
	var row := scroll.find_child("AreaTarget_" + String(target.id), true, false) as Label
	_expect(row != null, "范围技能应逐人显示预测行 %s" % String(target.id))
	if row == null:
		return null
	_expect(scroll.is_ancestor_of(row), "预测行 %s 必须在滚动列表内部" % String(target.id))
	_expect(row.text.contains("HP %d/%d" % [int(target.hp), EquipmentData.capacity_hp(target)]),
		"预测行应包含目标当前 HP：%s" % row.text)
	var prev: Dictionary = SkillSystem.preview(actor, target, skill_id, grid)
	var desc := String(prev.get(&"desc", ""))
	if skill_id == &"spring":
		_expect(not row.text.contains("治疗 ~"), "治疗预测必须显示实际封顶值，不得显示未封顶总量")
		_expect(row.text.contains("治疗 +%d" % int(prev.get(&"hp_delta", 0))),
			"治疗预测应等于共享 preview 的 hp_delta：%s" % row.text)
	else:
		_expect(row.text.ends_with(desc), "预测行描述应复用共享 preview：%s" % row.text)
	return row


func _run() -> void:
	var loaded: Dictionary = SkillData.set_context(FIXTURE_SKILLS)
	_expect(bool(loaded.get("ok", false)), "六项技能独立夹具应通过 SkillData 校验：%s" % str(loaded.get("errors", [])))
	if not bool(loaded.get("ok", false)):
		printerr("BATTLE_UNIT_MENU_CONTRACT_FAILED: 夹具无效")
		quit(1)
		return
	root.size = Vector2i(960, 540)
	await _test_mage_area_and_reachability()
	await _test_priest_weapon_limit()
	SkillData.clear_context()
	if failures == 0:
		print("BATTLE_UNIT_MENU_CONTRACT_OK")
	else:
		printerr("BATTLE_UNIT_MENU_CONTRACT_FAILED: %d 处失败" % failures)
	quit(0 if failures == 0 else 1)


## 法师场景：六项技能全部可用，范围逐人预测（抗性/免疫/叠层/击退/治疗封顶）。
func _test_mage_area_and_reachability() -> void:
	var grid := GridSystem.new(7, 7, _plain_rows(7))
	var mage := _make_unit("mage", "炎术师", &"player", Vector2i(2, 2), &"mage")
	var ally1 := _make_unit("ally1", "轻伤友军", &"player", Vector2i(2, 1), &"swordsman")
	var ally2 := _make_unit("ally2", "重伤友军", &"player", Vector2i(1, 1), &"swordsman")
	var blocker := _make_unit("blocker", "后排友军", &"player", Vector2i(4, 2), &"swordsman")
	var e_stack := _make_unit("e_stack", "抗性灼烧兵", &"enemy", Vector2i(1, 2), &"priest")
	var e_immune := _make_unit("e_immune", "免疫灼烧兵", &"enemy", Vector2i(3, 2), &"priest")
	var e_full := _make_unit("e_full", "满层灼烧兵", &"enemy", Vector2i(2, 3), &"priest")
	var e_far := _make_unit("e_far", "远端弓手", &"enemy", Vector2i(6, 2), &"archer")
	mage[&"hp"] = EquipmentData.capacity_hp(mage) - 1
	ally1[&"hp"] = EquipmentData.capacity_hp(ally1) - 3
	ally2[&"hp"] = EquipmentData.capacity_hp(ally2) - 20
	e_stack[&"resistances"] = {"fire": 50}
	e_stack[&"buffs"] = [{stat = &"burn", value = -2, turns = 2, label = "灼烧", stacks = 1}]
	e_immune[&"immunities"] = ["burn"]
	e_full[&"buffs"] = [{stat = &"burn", value = -4, turns = 2, label = "灼烧", stacks = 2}]
	for u in [mage, ally1, ally2, blocker, e_stack, e_immune, e_full, e_far]:
		grid.place_unit(u, u.position.x, u.position.y)
	var units: Array = [mage, ally1, ally2, blocker, e_stack, e_immune, e_full, e_far]
	var ctx: Dictionary = await _build_ui(grid, units)
	var ui: Node = ctx.ui
	var before := _snapshot(units)

	# ① 行动菜单 → 战技菜单；六项技能全部可用，键盘可达末项，列表可纵向滚动。
	await _open_skill_picker(ui, mage)
	var picker := ui.menu_container.find_child("SrpgBattlePicker", true, false) as Control
	_expect(picker != null, "战技选择面板应存在")
	for skill_id in SKILL_IDS:
		var sb := _skill_button(ui, skill_id)
		_expect(sb != null and not sb.disabled, "六项技能应全部可选：%s" % String(skill_id))
	var scroll := ui.menu_container.find_child("BattleMenuScroll", true, false) as ScrollContainer
	_expect(scroll != null and scroll.horizontal_scroll_mode == ScrollContainer.SCROLL_MODE_DISABLED,
		"战技列表应位于禁用横向滚动的纵向滚动区")
	# 长列表滚动：临时追加六项技能让列表溢出（其后恢复六项，键盘断言仍以六项末项为准）。
	mage[&"skills"] = SKILL_IDS + SKILL_IDS
	ui.close_menu()
	await _settle()
	await _open_skill_picker(ui, mage)
	var long_scroll := ui.menu_container.find_child("BattleMenuScroll", true, false) as ScrollContainer
	_expect(long_scroll != null, "长战技列表应有滚动区")
	if long_scroll != null:
		long_scroll.scroll_vertical = int(long_scroll.get_v_scroll_bar().max_value)
		await _settle()
		_expect(long_scroll.scroll_vertical > 0, "溢出窗口的战技列表应可纵向滚动")
	mage[&"skills"] = SKILL_IDS.duplicate()
	ui.close_menu()
	await _settle()
	await _open_skill_picker(ui, mage)
	for skill_id in SKILL_IDS:
		_expect(_skill_button(ui, skill_id) != null and not _skill_button(ui, skill_id).disabled,
			"恢复六项技能后应全部可选：%s" % String(skill_id))
	var focus_owner := root.gui_get_focus_owner()
	_expect(focus_owner != null and focus_owner.name == "PlanNormal", "战技菜单初始焦点应为普通攻击")
	for i in 6:
		ui.handle_action_menu_shortcut(KEY_DOWN)
		await _settle()
	focus_owner = root.gui_get_focus_owner()
	_expect(focus_owner != null and focus_owner.name == "PlanSkill_curse",
		"按下键六次应聚焦第六项技能（诅咒），实际 %s" % (focus_owner.name if focus_owner != null else "none"))
	# 回车打开武器面板（确认未执行，仅选择）；再返回战技菜单。
	ui.handle_action_menu_shortcut(KEY_ENTER)
	await _settle()
	var weapon := ui.menu_container.find_child("PlanWeapon_fire", true, false) as Button
	_expect(weapon != null, "选择诅咒应打开魔法书武器面板并列出火焰魔法书")
	_expect(ui.has_action_submenu(), "武器面板打开时应处于子菜单状态")
	var backed: bool = ui.go_back_in_action_menu()
	await _settle()
	_expect(backed and ui.menu_container.find_child("PlanWeapon_fire", true, false) == null
		and _skill_button(ui, &"curse") != null, "取消应从武器面板返回战技菜单")
	_expect(root.gui_get_focus_owner() != null and root.gui_get_focus_owner().name == "PlanSkill_curse",
		"取消返回后焦点应保留在已选技能上")

	# ② 原地范围技能：仅施法者所在中心，非中心不可确认。
	await _press(ui, "PlanSkill_nova")
	await _press(ui, "PlanWeapon_fire")
	_expect(ui.is_picking_area(), "选择范围技能武器后应进入范围选格")
	_expect(ui._menu._area.options.size() == 1 and ui._menu._area.options.has(mage.position),
		"原地范围技能的合法中心只能是施法者所在格")
	var hint := ui.menu_container.find_child("AreaSkillHint", true, false) as Label
	_expect(hint != null and hint.text.contains("覆盖 3 人") and hint.text.contains("炎环"),
		"选格提示应说明覆盖人数：%s" % (hint.text if hint != null else "缺失"))
	ui.aim_area(Vector2i(0, 0), true)
	await _settle()
	_expect(not ui._menu.has_plan(), "原地范围技能对非中心格不得生成确认方案")
	ui.aim_area(mage.position, true)
	await _settle()
	_expect(ui._menu.has_plan() and ui._menu._plan.get("center") == mage.position,
		"原地范围确认后方案中心应为施法者所在格")
	_expect(ui._menu._plan.get("target", {}).get("faction") == &"enemy", "原地范围方案目标应为敌人")
	var scroll2 := ui.menu_container.find_child("BattleMenuScroll", true, false) as ScrollContainer
	_expect(scroll2 != null and scroll2.horizontal_scroll_mode == ScrollContainer.SCROLL_MODE_DISABLED,
		"逐人预测应放在滚动列表内")
	if scroll2 != null:
		var row_stack := _area_row(ui, scroll2, e_stack, &"nova", mage, grid)
		var row_immune := _area_row(ui, scroll2, e_immune, &"nova", mage, grid)
		var row_full := _area_row(ui, scroll2, e_full, &"nova", mage, grid)
		_expect(row_stack != null and row_stack.text.contains("抗性50%")
			and row_stack.text.contains("灼烧×2") and row_stack.text.contains("每回合-4")
			and row_stack.text.contains("击退1格"), "抗性/叠层/击退预测不正确")
		_expect(row_immune != null and row_immune.text.contains("免疫灼烧")
			and not row_immune.text.contains("灼烧×") and not row_immune.text.contains("击退"),
			"免疫目标不应显示灼烧层数与击退：%s" % (row_immune.text if row_immune != null else "缺失"))
		_expect(row_full != null and row_full.text.contains("灼烧×2")
			and not row_full.text.contains("免疫") and not row_full.text.contains("抗性")
			and row_full.text.contains("击退1格"), "满层目标只显示封顶叠层与击退格数")
		_expect(not row_stack.text.contains("→") and not row_full.text.contains("→"),
			"击退预测只显示预览格数，不承诺落点")
		_expect(row_stack != null and row_immune != null and row_full != null
			and row_stack.text != row_immune.text and row_immune.text != row_full.text
			and row_stack.text != row_full.text, "三名多目标预测应各不相同")
		for ally in [mage, ally1, ally2, blocker]:
			_expect(scroll2.find_child("AreaTarget_" + String(ally.id), true, false) == null,
				"敌方范围技能不应把友军 %s 列入预测行" % String(ally.id))
		var confirm := ui.menu_container.find_child("PlanConfirm", true, false) as Button
		_expect(confirm != null and confirm.text.contains("MP 2"),
			"范围确认按钮应保留原技能 MP 费用")
	# 取消返回：确认方案 → 选格 → 武器/战技菜单。
	var back_ok: bool = ui.go_back_in_action_menu()
	await _settle()
	_expect(back_ok and ui.is_picking_area() and not ui._menu.has_plan(),
		"确认方案取消后应回到范围选格并保留覆盖提示")
	back_ok = ui.go_back_in_action_menu()
	await _settle()
	_expect(back_ok and not ui.is_picking_area()
		and ui.menu_container.find_child("PlanWeapon_fire", true, false) != null
		and _skill_button(ui, &"nova") != null, "再次取消应回到武器/战技菜单")

	# ③ 群体治疗逐人预测显示封顶值（目标血量缺口不同）。
	await _press(ui, "PlanSkill_spring")
	await _press(ui, "PlanWeapon_fire")
	_expect(ui.is_picking_area(), "群体治疗应进入范围选格")
	var heal_hint := ui.menu_container.find_child("AreaSkillHint", true, false) as Label
	_expect(heal_hint != null and heal_hint.text.contains("覆盖 3 人"),
		"群体治疗应覆盖 3 名受伤友军（含施法者）")
	var center: Vector2i = ui._menu._area.options.keys().reduce(
		func(best: Vector2i, cell: Vector2i) -> Vector2i:
			return cell if ui._menu._area.options[cell].size() > ui._menu._area.options[best].size() else best,
		ui._menu._area.options.keys()[0])
	ui.aim_area(center, true)
	await _settle()
	_expect(ui._menu.has_plan(), "群体治疗确认覆盖后应生成方案")
	var scroll3 := ui.menu_container.find_child("BattleMenuScroll", true, false) as ScrollContainer
	_expect(scroll3 != null, "治疗预测应在滚动列表内")
	if scroll3 != null:
		var p1: Dictionary = SkillSystem.preview(mage, ally1, &"spring", grid)
		var p2: Dictionary = SkillSystem.preview(mage, ally2, &"spring", grid)
		_expect(int(p1.get(&"hp_delta", 0)) == 3, "轻伤友军治疗应封顶为其血量缺口 3")
		_expect(int(p2.get(&"hp_delta", 0)) > 3, "重伤友军治疗不应封顶")
		var r1 := _area_row(ui, scroll3, ally1, &"spring", mage, grid)
		var r2 := _area_row(ui, scroll3, ally2, &"spring", mage, grid)
		_expect(r1 != null and r1.text.contains("治疗 +3"), "轻伤友军预测应显示封顶值 +3")
		_expect(r2 != null and r2.text.contains("治疗 +%d" % int(p2.get(&"hp_delta", 0))),
			"重伤友军预测应显示未封顶实际治疗量")
		_expect(r1 != null and r2 != null and r1.text != r2.text, "不同伤势的治疗预测应不同")
	ui.go_back_in_action_menu()
	await _settle()
	ui.go_back_in_action_menu()
	await _settle()
	ui.close_menu()
	await _settle()

	# 选择全程只读：不改原单位、装备、费用或状态。
	_expect(_snapshot(units) == before, "打开/确认预览/取消菜单不得改动任何单位状态与装备")

	# ④ 无合法目标禁用：远火（无 4–5 距敌人）与春泉（全员满血）。
	grid.place_unit(e_far, 3, 3)
	for u in [mage, ally1, ally2, blocker]:
		u[&"hp"] = EquipmentData.capacity_hp(u)
	before = _snapshot(units)
	await _open_skill_picker(ui, mage)
	var far_btn := _skill_button(ui, &"far_bolt")
	_expect(far_btn != null and far_btn.disabled and far_btn.text.contains("无合法目标"),
		"无合法目标时远火技能应禁用并注明原因")
	var spring_btn := _skill_button(ui, &"spring")
	_expect(spring_btn != null and spring_btn.disabled and spring_btn.text.contains("无合法目标"),
		"全员满血时群体治疗应禁用并注明原因")
	var bless_btn := _skill_button(ui, &"bless")
	_expect(bless_btn != null and not bless_btn.disabled, "仍有友军可被祝福时祝福应保持可用")
	var bolt_btn := _skill_button(ui, &"fire_bolt")
	_expect(bolt_btn != null and not bolt_btn.disabled, "范围内仍有敌人时火矢应保持可用")
	ui.close_menu()
	await _settle()

	_expect(_snapshot(units) == before, "打开无目标禁用菜单不得改动任何单位状态与装备")
	await _free_ui(ctx)


## 法杖场景：治疗/辅助可配法杖，其余法术缺少魔法书禁用；不改单位。
func _test_priest_weapon_limit() -> void:
	var grid := GridSystem.new(7, 7, _plain_rows(7))
	var priest := _make_unit("priest", "法杖测试", &"player", Vector2i(2, 2), &"priest")
	var ally := _make_unit("ally", "受伤友军", &"player", Vector2i(2, 1), &"swordsman")
	var enemy := _make_unit("enemy", "近身敌人", &"enemy", Vector2i(2, 3), &"swordsman")
	ally[&"hp"] = EquipmentData.capacity_hp(ally) - 3
	grid.place_unit(priest, 2, 2)
	grid.place_unit(ally, 2, 1)
	grid.place_unit(enemy, 2, 3)
	var units: Array = [priest, ally, enemy]
	var ctx: Dictionary = await _build_ui(grid, units)
	var ui: Node = ctx.ui
	var before := _snapshot(units)
	await _open_skill_picker(ui, priest)
	for skill_id in SKILL_IDS:
		_expect(_skill_button(ui, skill_id) != null, "法杖单位菜单应列出六项技能 %s" % String(skill_id))
	var normal := ui.menu_container.find_child("PlanNormal", true, false) as Button
	_expect(normal != null and normal.disabled and normal.text.contains("缺少匹配武器"),
		"法杖不能普通攻击，应禁用并注明缺少匹配武器")
	for skill_id in [&"fire_bolt", &"nova", &"far_bolt", &"curse"]:
		var sb := _skill_button(ui, skill_id)
		_expect(sb != null and sb.disabled and sb.text.contains("缺少魔法书"),
			"法杖不能施放 %s，应禁用并注明缺少魔法书" % String(skill_id))
	for skill_id in [&"spring", &"bless"]:
		var sb := _skill_button(ui, skill_id)
		_expect(sb != null and not sb.disabled, "法杖应可施放治疗/辅助技能 %s" % String(skill_id))
	# 治疗技能可选法杖，不出现魔法书；可进入范围选格并返回。
	await _press(ui, "PlanSkill_spring")
	var staff_btn := ui.menu_container.find_child("PlanWeapon_heal", true, false) as Button
	_expect(staff_btn != null and not staff_btn.disabled, "春泉武器面板应列出可用的治疗法杖")
	_expect(ui.menu_container.find_child("PlanWeapon_fire", true, false) == null,
		"法杖单位武器面板不应列出魔法书")
	if staff_btn != null and not staff_btn.disabled:
		staff_btn.pressed.emit()
		await _settle()
		_expect(ui.is_picking_area(), "法杖治疗进入范围选格")
		_expect(ui.go_back_in_action_menu(), "法杖治疗选格应可取消返回")
		await _settle()
		_expect(ui.menu_container.find_child("PlanWeapon_heal", true, false) != null,
			"取消后返回工具/技能面板")
	ui.close_menu()
	await _settle()
	_expect(_snapshot(units) == before, "法杖菜单选择不得改动单位状态与装备")
	await _free_ui(ctx)
