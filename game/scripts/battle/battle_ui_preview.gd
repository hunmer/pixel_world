## battle/battle_ui_preview.gd — 使用组件库呈现真实攻守双方与技能预测。
extends RefCounted

const Tokens = preload("res://ui/theme/component_theme.gd")
const Palette = preload("res://scripts/ui/ui_theme.gd")
const Factory = preload("res://scripts/ui/ui_factory.gd")
const FacingRules = preload("res://scripts/systems/facing_rules.gd")
const Card = preload("res://ui/components/pixel_panel.tscn")
const VBox = preload("res://ui/components/pixel_v_box.gd")
const HBox = preload("res://ui/components/pixel_h_box.gd")
const Margin = preload("res://ui/components/pixel_margin.gd")
const Bar = preload("res://ui/components/pixel_progress_bar.gd")

var _ui: CanvasLayer
var _align_begin: bool = false   # srpg 全幅布局：卡片靠左、停在底部行动序行/预测条之上
var _shrink_end: bool = false

func setup(ui: CanvasLayer) -> void:
	_ui = ui

func show_combat(attacker: Dictionary, defender: Dictionary, prev: Dictionary) -> void:
	var slot: Container = _shell("战斗预测", "BattlePreviewCard")
	var row: HBoxContainer = HBox.new()
	row.name = "BattlePreviewGrid"
	slot.add_child(row)
	var attack_column: VBoxContainer = _combatant(attacker, "攻方", "BattlePreviewAttacker")
	row.add_child(attack_column)
	_line(attack_column, "命中 %d%%" % int(prev.atkHit))
	_line(attack_column, "伤害 %d%s" % [int(prev.atkDmg), " ×2" if prev.doubleAttack else ""])
	if bool(prev.get(&"atkBackstab", false)):
		_line(attack_column, "背击 · 伤害 ×%s" % String.num(FacingRules.BACKSTAB_DAMAGE_MULTIPLIER, 2), Palette.ACCENT)
	_line(attack_column, "必杀 %d%%" % int(prev.atkCrit))
	# 夹击追击（CombatSystem.preview 尾参 allies 时的权威预览结果）：
	# 物理攻击 + 对侧有同阵营存活友军才激活；伤害与结算同公式（pincer_damage）。
	var pincer_info: Dictionary = prev.get(&"pincer", {})
	var pincer_active := bool(pincer_info.get(&"active", false))
	var pincer_damage := int(pincer_info.get(&"damage", 0))
	if pincer_active:
		_line(attack_column, "追击 · %s" % [_partner_display_name(pincer_info)], Palette.ACCENT)
		_line(attack_column, "追击伤害 %d" % pincer_damage, Palette.ACCENT)
	var defend_column: VBoxContainer = _combatant(defender, "守方", "BattlePreviewDefender")
	row.add_child(defend_column)
	# 使用结算内核同一判定（守方自身射程 + 非法杖）；法杖/射程不及不造成反击伤害。
	var can_counter: bool = CombatSystem.can_counter(attacker, defender)
	if can_counter:
		_line(defend_column, "反击命中 %d%%" % int(prev.defHit))
		_line(defend_column, "反击伤害 %d" % int(prev.defDmg))
	else:
		_line(defend_column, "无法反击", Palette.TEXT_DIM)
	var triangle: Dictionary = WeaponData.triangle_modifier(attacker.weapon.type, defender.weapon.type)
	if int(triangle.get(&"hit", 0)) != 0 or int(triangle.get(&"damage", 0)) != 0:
		_line(slot, "武器克制 · 命中 %+d%% / 伤害 %+d" % [int(triangle.hit), int(triangle.damage)], Palette.ACCENT)
	if int(prev.atkDmg) >= int(defender.hp):
		_line(slot, "命中可击倒目标", Palette.ACCENT)
	elif bool(prev.doubleAttack) and int(prev.atkDmg) * 2 >= int(defender.hp):
		_line(slot, "两次命中可击倒目标", Palette.ACCENT)
	elif pincer_active:
		var swings: int = 2 if bool(prev.doubleAttack) else 1
		if int(prev.atkDmg) * swings + pincer_damage >= int(defender.hp):
			_line(slot, "含追击可击倒目标", Palette.ACCENT)
	if can_counter and int(prev.defDmg) >= int(attacker.hp):
		_line(slot, "⚠ 反击命中可能使攻方倒下", Palette.ERROR)

func show_skill(caster: Dictionary, target: Dictionary, skill_id: StringName) -> void:
	var skill: Dictionary = SkillData.get_skill(skill_id)
	var preview: Dictionary = SkillSystem.preview(caster, target, skill_id, _ui.grid)
	var slot: Container = _shell("技能预测", "BattleSkillPreviewCard", SkillData.skill_icon(skill_id))
	_line(slot, "%s → %s" % [String(caster.name), String(target.name)])
	_line(slot, "%s · MP %d" % [String(skill.get(&"name", skill_id)), SkillData.mp_cost(caster, skill)], Palette.ACCENT)
	var row: HBoxContainer = HBox.new()
	slot.add_child(row)
	row.add_child(_combatant(caster, "施放者", "SkillPreviewCaster"))
	row.add_child(_combatant(target, "目标", "SkillPreviewTarget"))
	if preview.has(&"desc"):
		_line(slot, String(preview[&"desc"]))
	if preview.has(&"hit"):
		_line(slot, "命中 %d%%" % int(preview[&"hit"]))

func _shell(title: String, node_name: String, icon: Texture2D = null) -> Container:
	_ui.close_preview()
	_align_begin = false
	_shrink_end = false
	var margin: MarginContainer = Margin.new()
	margin.name = "BattlePreviewLayout"
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	margin.call("set_margin_all", Tokens.SPACE_MD)
	if bool(_ui.get("srpg_ui")):
		# 全幅布局：无常驻侧栏；详情/预测卡停在左侧——顶部留白、底部预测条之上，
		# 并为底部行动序行（与小地图同一行）让位，作为预测条的详细读数（克制 / 夹击 /
		# 击倒判定等）。选中态打开详情时 HUD 指令表由 battle.gd 置空（见 _build_hud_model），
		# 避免与左上指令表重叠；右侧留给缩略图栏。
		margin.set("margin_left_v", Tokens.SPACE_MD)
		margin.set("margin_right_v", Tokens.SRPG_SIDEBAR_WIDTH + Tokens.SRPG_SCREEN_MARGIN * 2)
		margin.set("margin_top_v", Tokens.SPACE_MD)
		margin.set("margin_bottom_v", Tokens.SRPG_SCREEN_MARGIN + Tokens.SRPG_FORECAST_HEIGHT + Tokens.SPACE_SM + Tokens.SRPG_TURN_BAR_HEIGHT + Tokens.SPACE_SM)
		_align_begin = true
		_shrink_end = true
	else:
		margin.set("margin_right_v", int(_ui.SIDEBAR_WIDTH) + Tokens.SPACE_MD)
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_ui.preview_container.add_child(margin)
	var row: HBoxContainer = HBox.new()
	row.alignment = BoxContainer.ALIGNMENT_BEGIN if _align_begin else BoxContainer.ALIGNMENT_END
	if _shrink_end:
		row.size_flags_vertical = Control.SIZE_SHRINK_END
	row.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_child(row)
	var card: PanelContainer = Card.instantiate()
	card.name = node_name
	card.set("title", title)
	card.set("icon", icon)
	card.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	card.custom_minimum_size.x = Tokens.SPACE_MD * 20
	card.size_flags_vertical = Control.SIZE_SHRINK_BEGIN
	row.add_child(card)
	return card.call("get_content_slot") as Container

func _combatant(unit: Dictionary, role: String, node_name: String) -> VBoxContainer:
	var column: VBoxContainer = VBox.new()
	column.name = node_name
	column.set("gap", Tokens.SPACE_XS)
	column.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	column.custom_minimum_size.x = Tokens.SPACE_MD * 8
	_line(column, role, Palette.TEXT_DIM)
	_line(column, String(unit.name))
	var bar: ProgressBar = Bar.new()
	bar.name = node_name + "Hp"
	var cap_hp := maxi(1, EquipmentData.capacity_hp(unit))
	bar.max_value = cap_hp
	bar.value = int(unit.hp)
	bar.show_percentage = false
	column.add_child(bar)
	_line(column, "HP %d/%d" % [int(unit.hp), cap_hp])
	_line(column, String(WeaponData.unit_weapon(unit).get(&"name", "")), Palette.TEXT_DIM)
	return column

func _line(parent: Node, text: String, color: Color = Palette.TEXT_MAIN) -> Label:
	var label: Label = Factory.label(text, Tokens.FONT_BODY, color)
	label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	parent.add_child(label)
	return label


## 追击友军显示名：预览结果只带 partner_id，这里从战场单位池取显示名
##（纯表现 enrich，不参与判定/结算）；查无此单位时退化为「友军」。
func _partner_display_name(pincer_info: Dictionary) -> String:
	var uid := StringName(pincer_info.get(&"partner_id", &""))
	if uid != &"" and _ui.grid != null and _ui.grid.units.has(uid):
		return String((_ui.grid.units[uid] as Dictionary).get(&"name", "友军"))
	return "友军"
