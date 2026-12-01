## srpg_forecast_gauge.gd — 对称 HP 预演槽；只绘制输入的当前/剩余值，不计算伤害
class_name SrpgForecastGauge
extends Control

const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")

var current_hp: float = 0.0
var remaining_hp: float = 0.0
var maximum_hp: float = 1.0
var side: String = "left"


func _init() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	custom_minimum_size.y = ComponentThemeScript.SRPG_DIVIDER_HEIGHT


func set_values(current: float, remaining: float, maximum: float, side_id: String) -> void:
	current_hp = maxf(0.0, current)
	remaining_hp = clampf(remaining, 0.0, current_hp)
	maximum_hp = maxf(1.0, maximum)
	side = side_id
	queue_redraw()


func _draw() -> void:
	var track := Rect2(Vector2.ZERO, size)
	draw_rect(track, Color(UIThemeScript.SRPG_DEEP_INK, 0.94), true)
	var current_width := size.x * clampf(current_hp / maximum_hp, 0.0, 1.0)
	var remaining_width := size.x * clampf(remaining_hp / maximum_hp, 0.0, 1.0)
	var loss_width := maxf(0.0, current_width - remaining_width)
	var fill_color := UIThemeScript.SRPG_LEY_BLUE if side == "left" else UIThemeScript.SRPG_BLOOD_RED
	var fill_x := 0.0 if side == "left" else size.x - remaining_width
	var loss_x := remaining_width if side == "left" else size.x - current_width
	draw_rect(Rect2(Vector2(loss_x, 0), Vector2(loss_width, size.y)), Color(UIThemeScript.SRPG_BONE, 0.68), true)
	draw_rect(Rect2(Vector2(fill_x, 0), Vector2(remaining_width, size.y)), fill_color, true)
	draw_rect(track, Color(UIThemeScript.SRPG_PARCHMENT, 0.48), false, 1.0)
	for index: int in range(1, 10):
		var x := size.x * float(index) / 10.0
		draw_line(Vector2(x, 0), Vector2(x, size.y), Color(UIThemeScript.SRPG_DEEP_INK, 0.65), 1.0)
