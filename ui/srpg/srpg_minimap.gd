## srpg_minimap.gd — 只读战场缩略图；地形格与单位点由注入 model 驱动
class_name SrpgMinimap
extends Control

const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")

var columns: int = 8
var rows: int = 7
var cells: Array = []


func _init() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	custom_minimum_size = Vector2(columns, rows) * ComponentThemeScript.SRPG_MINIMAP_CELL


func set_model(value: Dictionary) -> void:
	columns = maxi(1, int(value.get("columns", 8)))
	rows = maxi(1, int(value.get("rows", 7)))
	cells = value.get("cells", [])
	queue_redraw()


func fit_to_edge(edge: float) -> void:
	var cell_size := minf(ComponentThemeScript.SRPG_MINIMAP_CELL, edge / maxi(columns, rows))
	custom_minimum_size = Vector2(columns, rows) * cell_size


func _draw() -> void:
	if size.x <= 0.0 or size.y <= 0.0:
		return
	var cell_size := size / Vector2(columns, rows)
	draw_rect(Rect2(Vector2.ZERO, size), Color(UIThemeScript.SRPG_DEEP_INK, 0.94), true)
	for row: int in rows:
		for column: int in columns:
			var rect := Rect2(Vector2(column, row) * cell_size, cell_size)
			draw_rect(rect, Color(UIThemeScript.SRPG_PARCHMENT, 0.16), false, 1.0)
	for value: Variant in cells:
		if not value is Dictionary:
			continue
		var cell: Dictionary = value
		var column := int(cell.get("col", cell.get("x", 0)))
		var row := int(cell.get("row", cell.get("y", 0)))
		if column < 0 or row < 0 or column >= columns or row >= rows:
			continue
		var center := (Vector2(column, row) + Vector2.ONE * 0.5) * cell_size
		var terrain := str(cell.get("terrain", ""))
		if not terrain.is_empty():
			var terrain_color := UIThemeScript.SRPG_IRON_GRAY
			if terrain in ["W", "water", "水"]:
				terrain_color = UIThemeScript.SRPG_LEY_BLUE
			elif terrain in ["F", "forest", "林"]:
				terrain_color = UIThemeScript.SRPG_EMERALD
			elif terrain in ["M", "mountain", "山"]:
				terrain_color = UIThemeScript.SRPG_PARCHMENT
			draw_rect(Rect2(Vector2(column, row) * cell_size, cell_size), Color(terrain_color, 0.34), true)
		var team := str(cell.get("team", cell.get("unit_team", "")))
		if not team.is_empty():
			var dot_color := UIThemeScript.SRPG_BLOOD_RED if team == "enemy" else UIThemeScript.SRPG_LEY_BLUE
			draw_circle(center, minf(cell_size.x, cell_size.y) * 0.28, dot_color)
			if bool(cell.get("selected", false)):
				draw_arc(center, minf(cell_size.x, cell_size.y) * 0.40, 0.0, TAU, 20, UIThemeScript.SRPG_BONE, 1.5, true)
