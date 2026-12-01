## srpg_frame.gd — 深底 + 原型九宫格边框 + PixelMargin/PixelVBox 内容槽
class_name SrpgFrame
extends Control

const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")

var panel_variation: StringName = ComponentThemeScript.SRPG_PANEL
var background_variation: StringName = ComponentThemeScript.SRPG_PANEL_BG
var content_margin: int = ComponentThemeScript.SPACE_MD
var _background: Panel
var _frame: Panel
var _margin: PixelMargin
var _content: PixelVBox


func _init() -> void:
	theme = ComponentThemeScript.create()
	_background = Panel.new()
	_background.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_background.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(_background)
	_frame = Panel.new()
	_frame.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_frame.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(_frame)
	_margin = PixelMargin.new()
	_margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_margin.mouse_filter = Control.MOUSE_FILTER_PASS
	add_child(_margin)
	_content = PixelVBox.new()
	_content.gap = ComponentThemeScript.SPACE_SM
	_content.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_content.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_margin.add_child(_content)
	refresh_skin()


func refresh_skin() -> void:
	if _background == null:
		return
	_background.theme_type_variation = background_variation
	_frame.theme_type_variation = panel_variation
	_margin.set_margin_all(content_margin)


func get_content_slot() -> PixelVBox:
	return _content


func set_background_color(color: Color) -> void:
	# 只用于自绘素材预览底；普通皮肤仍由 Theme Type Variation 决定。
	_background.self_modulate = color
