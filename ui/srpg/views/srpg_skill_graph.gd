## srpg_skill_graph.gd — 底部圆心半圆弧星盘；三态节点与 arc/line 连线
class_name SrpgSkillGraph
extends Control

signal node_selected(node_id: String)

const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const Ui = preload("res://ui/srpg/srpg_ui.gd")

var nodes: Array = []
var links: Array = []
var selected_node_id: String = ""
var _entries: Dictionary = {}


func _init() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	resized.connect(_layout_nodes)


func set_model(value: Dictionary) -> void:
	nodes = value.get("nodes", [])
	links = value.get("links", [])
	selected_node_id = str(value.get("selected_node_id", ""))
	Ui.clear_children(self)
	_entries.clear()
	for value_node: Variant in nodes:
		if not value_node is Dictionary:
			continue
		var node: Dictionary = value_node
		var node_id := str(node.get("id", ""))
		if node_id.is_empty():
			continue
		var state := str(node.get("state", "locked"))
		var skin := ComponentThemeScript.SRPG_NODE_LOCKED
		match state:
			"unlocked":
				skin = ComponentThemeScript.SRPG_NODE_UNLOCKED
			"available":
				skin = ComponentThemeScript.SRPG_NODE_AVAILABLE
		var button := Ui.button("", str(node.get("icon", "")), skin)
		button.custom_minimum_size = Vector2.ONE * ComponentThemeScript.SRPG_NODE_SIZE
		button.tooltip_text = "%s\n%s" % [str(node.get("name", node_id)), str(node.get("description", ""))]
		button.pressed.connect(func() -> void: node_selected.emit(node_id))
		add_child(button)
		if state == "available":
			var double_ring := Ui.icon("ring_01.png", UIThemeScript.SRPG_LEY_BLUE, ComponentThemeScript.SRPG_NODE_SIZE)
			double_ring.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
			button.add_child(double_ring)
		if node_id == selected_node_id:
			var selected_ring := Ui.icon("ring_03.png", UIThemeScript.SRPG_DARK_GOLD, ComponentThemeScript.SRPG_NODE_SIZE)
			selected_ring.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
			button.add_child(selected_ring)
		_entries[node_id] = {"button": button, "node": node}
	_layout_nodes()


func _center_pixel() -> Vector2:
	return Vector2(size.x * 0.5, size.y * 0.92)


func _normalized_to_pixel(point: Vector2) -> Vector2:
	# 非方形区域只在底部居中的正方形内等比缩放，圆不会被拉成椭圆。
	var side := minf(size.x, size.y)
	return Vector2(
		size.x * 0.5 + (point.x - 0.5) * side,
		size.y * 0.92 - (0.92 - point.y) * side
	)


func _node_position(node: Dictionary) -> Vector2:
	var point := Vector2(0.5, 0.42)
	if node.get("position") is Vector2:
		point = node["position"]
	else:
		var radius := clampf(float(node.get("r", 0.5)), 0.0, 1.0)
		var angle := deg_to_rad(float(node.get("deg", 90.0)))
		point = Vector2(0.5 + 0.5 * radius * cos(angle), 0.92 - 0.5 * radius * sin(angle))
	return _normalized_to_pixel(point)


func get_node_center(node_id: String) -> Vector2:
	if not _entries.has(node_id):
		return Vector2.INF
	return _node_position(_entries[node_id]["node"])


func _layout_nodes() -> void:
	for entry: Dictionary in _entries.values():
		var button: SrpgButton = entry["button"]
		button.position = _node_position(entry["node"]) - Vector2.ONE * ComponentThemeScript.SRPG_NODE_SIZE * 0.5
		button.size = Vector2.ONE * ComponentThemeScript.SRPG_NODE_SIZE
	queue_redraw()


func get_link_endpoints(link: Dictionary) -> PackedVector2Array:
	var from_id := str(link.get("from", ""))
	var to_id := str(link.get("to", ""))
	if not _entries.has(from_id) or not _entries.has(to_id):
		return PackedVector2Array()
	return PackedVector2Array([get_node_center(from_id), get_node_center(to_id)])


func _draw() -> void:
	var center := _center_pixel()
	for value: Variant in links:
		if not value is Dictionary:
			continue
		var endpoints := get_link_endpoints(value)
		if endpoints.size() != 2:
			continue
		var from_point := endpoints[0]
		var to_point := endpoints[1]
		var color := Color(UIThemeScript.SRPG_PARCHMENT, 0.38)
		var to_node: Dictionary = _entries[str(value.get("to", ""))]["node"]
		if str(to_node.get("state", "locked")) == "unlocked":
			color = UIThemeScript.SRPG_BONE
		elif str(to_node.get("state", "locked")) == "available":
			color = UIThemeScript.SRPG_LEY_BLUE
		if str(value.get("kind", "line")) == "arc":
			var radius := center.distance_to(from_point)
			var start := (from_point - center).angle()
			var end := (to_point - center).angle()
			while end - start > PI:
				end -= TAU
			while end - start < -PI:
				end += TAU
			if radius > 1.0:
				draw_arc(center, radius, start, end, 32, color, 2.0, true)
		else:
			draw_line(from_point, to_point, color, 2.0, true)
