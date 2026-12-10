## 五角星进度条，填色从底部向上推进。
extends Control

const Palette = preload("res://scripts/ui/ui_theme.gd")

var progress := -1.0:
	set(value):
		progress = value
		queue_redraw()


func _draw() -> void:
	var center := size * 0.5
	var outer_radius := minf(size.x, size.y) * 0.5 - 2.0
	if outer_radius <= 0.0:
		return
	var star := PackedVector2Array()
	for index in range(10):
		var angle := -PI * 0.5 + index * PI / 5.0
		var radius := outer_radius if index % 2 == 0 else outer_radius * 0.44
		star.append(center + Vector2.from_angle(angle) * radius)

	draw_colored_polygon(star, Palette.SRPG_IRON_GRAY)
	if progress < 0.0 or progress >= 1.0:
		draw_colored_polygon(star, Palette.SRPG_DARK_GOLD)
	elif progress > 0.0:
		var bottom := center.y + outer_radius * cos(PI / 5.0)
		var fill_top := lerpf(bottom, center.y - outer_radius, progress)
		var clip := PackedVector2Array([
			Vector2(0, fill_top), Vector2(size.x, fill_top), size, Vector2(0, size.y),
		])
		for area: PackedVector2Array in Geometry2D.intersect_polygons(star, clip):
			draw_colored_polygon(area, Palette.SRPG_DARK_GOLD)

	star.append(star[0])
	draw_polyline(star, Palette.SRPG_PARCHMENT, 1.5, true)
