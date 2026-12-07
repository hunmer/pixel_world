## srpg_ring_avatar.gd — 行动序列用圆形头像、描边环与 HP 薄条
class_name SrpgRingAvatar
extends SrpgButton

const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const Assets = preload("res://ui/srpg/srpg_assets.gd")
const Ui = preload("res://ui/srpg/srpg_ui.gd")
const HP_HEIGHT := ComponentThemeScript.SPACE_SM
const HP_INSET := ComponentThemeScript.SPACE_SM
const ART_INSET := ComponentThemeScript.SPACE_XS
const ART_BOTTOM := HP_HEIGHT + HP_INSET + ART_INSET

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
	_portrait.offset_left = ART_INSET
	_portrait.offset_top = ART_INSET * 2
	_portrait.offset_right = -ART_INSET
	_portrait.offset_bottom = -(ART_BOTTOM + ART_INSET)
	add_child(_portrait)
	_ring = Ui.icon("ring_02.png", UIThemeScript.SRPG_LEY_BLUE, 0)
	_ring.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_ring.offset_top = ART_INSET
	_ring.offset_bottom = -ART_BOTTOM
	add_child(_ring)
	_hp = Ui.progress(0.0, 1.0, ComponentThemeScript.SRPG_HP_BAR, HP_HEIGHT)
	_hp.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
	_hp.offset_left = HP_INSET
	_hp.offset_right = -HP_INSET
	_hp.offset_top = -(HP_INSET + HP_HEIGHT)
	_hp.offset_bottom = -HP_INSET
	add_child(_hp)


func set_unit(unit: Dictionary, active: bool = false) -> void:
	unit_id = str(unit.get("id", unit.get("uid", "")))
	var portrait_value := str(unit.get("portrait", unit_id))
	_portrait.texture = Assets.portrait(portrait_value, false)
	_portrait.flip_h = Assets.should_flip(portrait_value, "left")
	var diameter := ComponentThemeScript.SRPG_RING_HEAD_ACTIVE if active else ComponentThemeScript.SRPG_RING_HEAD
	custom_minimum_size = Vector2(diameter, diameter + ART_BOTTOM + ART_INSET)
	var team := str(unit.get("team", "ally"))
	_ring.visible = active or team != "enemy"
	_ring.self_modulate = UIThemeScript.SRPG_BONE if active else UIThemeScript.SRPG_LEY_BLUE
	_hp.max_value = maxf(1.0, float(unit.get("max_hp", 1)))
	_hp.value = clampf(float(unit.get("hp", 0)), 0.0, _hp.max_value)
	disabled = unit_id.is_empty() or float(unit.get("hp", 0)) <= 0.0
	tooltip_text = "%s · HP %d/%d" % [str(unit.get("name", "未命名单位")), int(_hp.value), int(_hp.max_value)]
