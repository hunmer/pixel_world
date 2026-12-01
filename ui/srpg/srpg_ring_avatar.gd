## srpg_ring_avatar.gd — 行动序列用圆形头像、描边环与 HP 薄条
class_name SrpgRingAvatar
extends SrpgButton

const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const Assets = preload("res://ui/srpg/srpg_assets.gd")
const Ui = preload("res://ui/srpg/srpg_ui.gd")

var unit_id: String = ""
var _portrait: TextureRect
var _ring: TextureRect
var _hp: SrpgProgressBar


func _init() -> void:
	skin = ComponentThemeScript.SRPG_ICON_BUTTON
	text = ""
	tooltip_text = "选择单位"
	_portrait = Ui.portrait("", false, "left", true)
	_portrait.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_portrait.offset_left = ComponentThemeScript.SPACE_XS
	_portrait.offset_top = ComponentThemeScript.SPACE_XS
	_portrait.offset_right = -ComponentThemeScript.SPACE_XS
	_portrait.offset_bottom = -ComponentThemeScript.SPACE_XS
	add_child(_portrait)
	_ring = Ui.icon("ring_02.png", UIThemeScript.SRPG_LEY_BLUE, ComponentThemeScript.SRPG_RING_HEAD_ACTIVE)
	_ring.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(_ring)
	_hp = Ui.progress(0.0, 1.0, ComponentThemeScript.SRPG_HP_BAR, ComponentThemeScript.SPACE_XS)
	_hp.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
	_hp.offset_left = ComponentThemeScript.SPACE_SM
	_hp.offset_right = -ComponentThemeScript.SPACE_SM
	_hp.offset_top = -ComponentThemeScript.SPACE_SM
	_hp.offset_bottom = 0
	add_child(_hp)


func set_unit(unit: Dictionary, active: bool = false) -> void:
	unit_id = str(unit.get("id", unit.get("uid", "")))
	var portrait_value := str(unit.get("portrait", unit_id))
	_portrait.texture = Assets.portrait(portrait_value, false)
	_portrait.flip_h = Assets.should_flip(portrait_value, "left")
	var diameter := ComponentThemeScript.SRPG_RING_HEAD_ACTIVE if active else ComponentThemeScript.SRPG_RING_HEAD
	custom_minimum_size = Vector2(diameter, diameter + ComponentThemeScript.SPACE_SM)
	var team := str(unit.get("team", "ally"))
	_ring.self_modulate = (
		UIThemeScript.SRPG_BONE if active
		else UIThemeScript.SRPG_BLOOD_RED if team == "enemy"
		else UIThemeScript.SRPG_LEY_BLUE
	)
	_hp.max_value = maxf(1.0, float(unit.get("max_hp", 1)))
	_hp.value = clampf(float(unit.get("hp", 0)), 0.0, _hp.max_value)
	disabled = unit_id.is_empty() or float(unit.get("hp", 0)) <= 0.0
	tooltip_text = "%s · HP %d/%d" % [str(unit.get("name", "未命名单位")), int(_hp.value), int(_hp.max_value)]
