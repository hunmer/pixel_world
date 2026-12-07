## srpg_combat_forecast.gd — 全幅底部对称战斗预测；纯展示，不计算命中/伤害/反击
class_name SrpgCombatForecast
extends Control

signal action_requested(action: String, payload: Dictionary)

const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const Assets = preload("res://ui/srpg/srpg_assets.gd")
const Ui = preload("res://ui/srpg/srpg_ui.gd")
const GaugeScript = preload("res://ui/srpg/srpg_forecast_gauge.gd")

var model: Dictionary = {}
var reduce_motion: bool = false
var _left_circle: SrpgMagicCircle
var _right_circle: SrpgMagicCircle
var _left_portrait: TextureRect
var _right_portrait: TextureRect
var _left_wing: PixelVBox
var _center: PixelVBox
var _right_wing: PixelVBox
var _content: PixelMargin
var _enter_tween: Tween


func _init() -> void:
	theme = ComponentThemeScript.create()
	set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
	offset_top = -ComponentThemeScript.SRPG_FORECAST_HEIGHT
	offset_bottom = 0
	custom_minimum_size.y = ComponentThemeScript.SRPG_FORECAST_HEIGHT
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	var backdrop := Panel.new()
	backdrop.theme_type_variation = ComponentThemeScript.SRPG_DIALOG_BG
	backdrop.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(backdrop)
	_left_circle = Ui.magic_circle("magic_circle_02.png", UIThemeScript.SRPG_LEY_BLUE, ComponentThemeScript.SRPG_FORECAST_CIRCLE, true)
	_left_circle.set_anchors_preset(Control.PRESET_BOTTOM_LEFT)
	_left_circle.offset_left = 0
	_left_circle.offset_right = ComponentThemeScript.SRPG_FORECAST_CIRCLE
	_left_circle.offset_top = -ComponentThemeScript.SRPG_FORECAST_CIRCLE
	_left_circle.offset_bottom = 0
	add_child(_left_circle)
	_right_circle = Ui.magic_circle("magic_circle_01.png", UIThemeScript.SRPG_BLOOD_RED, ComponentThemeScript.SRPG_FORECAST_CIRCLE, false)
	_right_circle.set_anchors_preset(Control.PRESET_BOTTOM_RIGHT)
	_right_circle.offset_left = -ComponentThemeScript.SRPG_FORECAST_CIRCLE
	_right_circle.offset_right = 0
	_right_circle.offset_top = -ComponentThemeScript.SRPG_FORECAST_CIRCLE
	_right_circle.offset_bottom = 0
	add_child(_right_circle)
	_left_portrait = Ui.portrait("", true, "left", false, Vector2(ComponentThemeScript.SRPG_FORECAST_BUST_WIDTH, ComponentThemeScript.SRPG_FORECAST_BUST))
	_left_portrait.name = "ForecastPortraitLeft"
	_left_portrait.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	_left_portrait.set_anchors_preset(Control.PRESET_BOTTOM_LEFT)
	_left_portrait.offset_left = 0
	_left_portrait.offset_right = ComponentThemeScript.SRPG_FORECAST_BUST_WIDTH
	_left_portrait.offset_top = -ComponentThemeScript.SRPG_FORECAST_BUST
	_left_portrait.offset_bottom = 0
	add_child(_left_portrait)
	_right_portrait = Ui.portrait("", true, "right", false, Vector2(ComponentThemeScript.SRPG_FORECAST_BUST_WIDTH, ComponentThemeScript.SRPG_FORECAST_BUST))
	_right_portrait.name = "ForecastPortraitRight"
	_right_portrait.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	_right_portrait.set_anchors_preset(Control.PRESET_BOTTOM_RIGHT)
	_right_portrait.offset_left = -ComponentThemeScript.SRPG_FORECAST_BUST_WIDTH
	_right_portrait.offset_right = 0
	_right_portrait.offset_top = -ComponentThemeScript.SRPG_FORECAST_BUST
	_right_portrait.offset_bottom = 0
	add_child(_right_portrait)
	_content = PixelMargin.new()
	_content.name = "ForecastContent"
	_content.set_margin_all(ComponentThemeScript.SPACE_MD)
	_content.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_content.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_content)
	var row := Ui.hbox(ComponentThemeScript.SPACE_LG)
	row.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_content.add_child(row)
	_left_wing = Ui.vbox(ComponentThemeScript.SPACE_XS)
	_left_wing.custom_minimum_size.x = ComponentThemeScript.SRPG_ROSTER_WIDTH
	_left_wing.size_flags_vertical = Control.SIZE_SHRINK_END
	row.add_child(_left_wing)
	_center = Ui.vbox(ComponentThemeScript.SPACE_XS)
	_center.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_center.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	row.add_child(_center)
	_right_wing = Ui.vbox(ComponentThemeScript.SPACE_XS)
	_right_wing.custom_minimum_size.x = ComponentThemeScript.SRPG_ROSTER_WIDTH
	_right_wing.size_flags_vertical = Control.SIZE_SHRINK_END
	row.add_child(_right_wing)
	visible = false


func show_forecast(value: Dictionary) -> void:
	model = value
	reduce_motion = bool(model.get("reduce_motion", false))
	_left_circle.reduce_motion = reduce_motion
	_right_circle.reduce_motion = reduce_motion
	visible = not model.is_empty()
	if not visible:
		return
	var attacker: Dictionary = model.get("attacker", {})
	var defender: Dictionary = model.get("defender", {})
	var left_color := _team_color(attacker, "ally")
	var right_color := _team_color(defender, "enemy")
	_left_circle.self_modulate = left_color
	_right_circle.self_modulate = right_color
	_update_portrait(_left_portrait, attacker, "left")
	_update_portrait(_right_portrait, defender, "right")
	_rebuild_wing(_left_wing, attacker, true, left_color)
	_rebuild_wing(_right_wing, defender, false, right_color)
	_rebuild_center(attacker, defender, left_color, right_color)
	call_deferred("_play_enter")


func clear() -> void:
	model.clear()
	visible = false


func _update_portrait(rect: TextureRect, unit: Dictionary, side: String) -> void:
	var value := str(unit.get("portrait", unit.get("id", "")))
	rect.texture = Assets.portrait(value, true)
	rect.flip_h = Assets.should_flip(value, side)
	Ui.clear_children(rect)
	if rect.texture == null or bool(unit.get("portrait_placeholder", false)):
		var placeholder := Ui.label(str(unit.get("portrait_notice", "立绘未接入")), ComponentThemeScript.SRPG_CAPTION, true)
		placeholder.name = "PortraitPlaceholder"
		placeholder.set_anchors_and_offsets_preset(Control.PRESET_CENTER_BOTTOM)
		placeholder.offset_left = -ComponentThemeScript.SRPG_FORECAST_BUST_WIDTH / 2
		placeholder.offset_right = ComponentThemeScript.SRPG_FORECAST_BUST_WIDTH / 2
		placeholder.offset_top = -ComponentThemeScript.SPACE_LG * 2
		placeholder.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		placeholder.mouse_filter = Control.MOUSE_FILTER_IGNORE
		rect.add_child(placeholder)


func _team_color(unit: Dictionary, fallback_team: String) -> Color:
	return UIThemeScript.SRPG_BLOOD_RED if unit.get("team", fallback_team) == "enemy" else UIThemeScript.SRPG_LEY_BLUE


func _rebuild_wing(box: PixelVBox, unit: Dictionary, attacker: bool, team_color: Color) -> void:
	Ui.clear_children(box)
	var heading := Ui.hbox(ComponentThemeScript.SPACE_SM)
	box.add_child(heading)
	var role := Ui.label("先攻" if attacker else "后攻", ComponentThemeScript.SRPG_BLUE)
	role.add_theme_color_override("font_color", team_color)
	heading.add_child(role)
	heading.add_child(Ui.label(str(unit.get("name", "暂无单位")), ComponentThemeScript.SRPG_FORECAST_NAME))
	var class_text := "%s · Lv.%s" % [str(unit.get("class_name", "未接入职业")), str(unit.get("level", "—"))]
	if unit.has("mp") and unit.has("max_mp"):
		class_text += " · MP %s/%s" % [unit.get("mp"), unit.get("max_mp")]
	box.add_child(Ui.label(class_text, ComponentThemeScript.SRPG_CAPTION))
	var weapon := Ui.button(str(unit.get("weapon", "武器未接入")), "icon_swords.png", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	weapon.disabled = not attacker or not bool(model.get("can_change_weapon", false))
	weapon.tooltip_text = "武器数据由战斗系统提供" if weapon.disabled else "切换武器"
	if not weapon.disabled:
		weapon.pressed.connect(func() -> void:
			action_requested.emit("battle.weapon", {"screen_id": "battle", "unit_id": str(unit.get("id", ""))})
		)
	box.add_child(weapon)
	var terrain: Dictionary = unit.get("terrain", {}) if unit.get("terrain", {}) is Dictionary else {}
	var terrain_text := str(unit.get("terrain", "地形未接入")) if not unit.get("terrain", {}) is Dictionary else str(terrain.get("name", "地形未接入"))
	if not terrain.is_empty():
		terrain_text += " · 防%s 避%s%%" % [str(terrain.get("def", "—")), str(terrain.get("avoid", "—"))]
	box.add_child(Ui.label(terrain_text, ComponentThemeScript.SRPG_CAPTION, true))
	_rebuild_skills(box, unit, attacker)


func _rebuild_skills(box: PixelVBox, unit: Dictionary, attacker: bool) -> void:
	var side := "attacker" if attacker else "defender"
	var scroll := Ui.scroll()
	scroll.name = "ForecastSkills_%s" % side
	scroll.custom_minimum_size.y = ComponentThemeScript.SRPG_FORECAST_SKILLS_HEIGHT
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	box.add_child(scroll)
	var list := Ui.vbox(ComponentThemeScript.SPACE_XS)
	list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(list)
	var skills: Array = unit.get("skills", [])
	if skills.is_empty():
		var empty := Ui.label(str(unit.get("skills_empty_text", "战技待接入")), ComponentThemeScript.SRPG_MUTED)
		empty.name = "ForecastSkillsEmpty_%s" % side
		list.add_child(empty)
		return
	for value: Variant in skills:
		if not value is Dictionary:
			continue
		var skill: Dictionary = value
		var skill_id := str(skill.get("id", ""))
		var icon: Variant = skill.get("icon_texture", skill.get("icon", ""))
		var slot := Ui.button(str(skill.get("name", "未命名战技")), icon, ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
		slot.name = "ForecastSkill_%s_%s" % [side, skill_id]
		var usable := bool(skill.get("usable", true))
		var selectable := bool(skill.get("selectable", false))
		slot.disabled = not usable or not selectable or skill_id.is_empty()
		var disabled_reason := str(skill.get("disabled_reason", ""))
		var select_hint := str(skill.get("select_hint", "确认预览阶段不可切换战技：请取消后经左侧战技菜单选择"))
		slot.tooltip_text = disabled_reason if not usable and not disabled_reason.is_empty() else select_hint
		if not slot.disabled:
			slot.tooltip_text = str(skill.get("desc", "选择战技"))
			slot.pressed.connect(func() -> void:
				action_requested.emit("battle.select_skill", {"screen_id": "battle", "unit_id": str(unit.get("id", "")), "skill_id": skill_id})
			)
		list.add_child(slot)


func _rebuild_center(attacker: Dictionary, defender: Dictionary, left_color: Color, right_color: Color) -> void:
	Ui.clear_children(_center)
	if model.get("kind", "") == "skill":
		var skill_title := Ui.label(str(model.get("skill_title", "")), ComponentThemeScript.SRPG_GOLD)
		skill_title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		_center.add_child(skill_title)
	var hp_row := Ui.hbox(ComponentThemeScript.SPACE_SM)
	hp_row.alignment = BoxContainer.ALIGNMENT_CENTER
	_center.add_child(hp_row)
	hp_row.add_child(Ui.label(str(attacker.get("hp", "—")), ComponentThemeScript.SRPG_FORECAST_HP))
	hp_row.add_child(Ui.label("HP", ComponentThemeScript.SRPG_GOLD))
	hp_row.add_child(Ui.label(str(defender.get("hp", "—")), ComponentThemeScript.SRPG_FORECAST_HP))
	var stats := Ui.grid(3)
	stats.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_center.add_child(stats)
	stats.add_child(Ui.label("必杀 %s%%" % str(attacker.get("crit", "—")), ComponentThemeScript.SRPG_CAPTION))
	stats.add_child(Ui.label(str(model.get("advantage_text", "战斗预测")), ComponentThemeScript.SRPG_GOLD))
	stats.add_child(Ui.label("必杀 %s%%" % str(defender.get("crit", "—")), ComponentThemeScript.SRPG_CAPTION))
	stats.add_child(Ui.label("命中 %s%%" % str(attacker.get("hit", "—")), ComponentThemeScript.SRPG_TEXT))
	stats.add_child(Ui.label("伤害 %s" % str(attacker.get("damage", "—")), ComponentThemeScript.SRPG_RED))
	stats.add_child(Ui.label("命中 %s%%" % str(defender.get("hit", "—")), ComponentThemeScript.SRPG_TEXT))
	var gauges := Ui.hbox(ComponentThemeScript.SPACE_MD)
	_center.add_child(gauges)
	var left_gauge: SrpgForecastGauge = GaugeScript.new()
	left_gauge.name = "ForecastHpLeft"
	left_gauge.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	left_gauge.set_values(float(attacker.get("hp", 0)), float(attacker.get("remaining_hp", attacker.get("hp", 0))), float(attacker.get("max_hp", 1)), "left", left_color)
	gauges.add_child(left_gauge)
	var remaining := Ui.label("%s  ↔  %s" % [str(attacker.get("remaining_hp", attacker.get("hp", "—"))), str(defender.get("remaining_hp", defender.get("hp", "—")))], ComponentThemeScript.SRPG_TITLE)
	gauges.add_child(remaining)
	var right_gauge: SrpgForecastGauge = GaugeScript.new()
	right_gauge.name = "ForecastHpRight"
	right_gauge.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	right_gauge.set_values(float(defender.get("hp", 0)), float(defender.get("remaining_hp", defender.get("hp", 0))), float(defender.get("max_hp", 1)), "right", right_color)
	gauges.add_child(right_gauge)
	_center.add_child(Ui.label(str(model.get("counter_text", "反击数据由战斗系统提供")), ComponentThemeScript.SRPG_CAPTION))


func _exit_tree() -> void:
	if _enter_tween != null:
		_enter_tween.kill()
		_enter_tween = null


func _play_enter() -> void:
	if _enter_tween != null and _enter_tween.is_valid():
		_enter_tween.kill()
	if reduce_motion:
		_content.modulate.a = 1.0
		return
	_content.modulate.a = 0.0
	_enter_tween = create_tween()
	_enter_tween.tween_property(_content, "modulate:a", 1.0, ComponentThemeScript.SRPG_TRANSITION_SECONDS)
