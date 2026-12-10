## srpg_map_topology.gd — 归一化世界章节拓扑；仅自绘连线，节点仍为可聚焦按钮
class_name SrpgMapTopology
extends Control

signal chapter_selected(chapter_id: String)

const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const Ui = preload("res://ui/srpg/srpg_ui.gd")

var chapters: Array = []
var links: Array = []
var current_chapter_id: String = ""
var _nodes: Dictionary = {}


func _init() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	clip_contents = true
	resized.connect(_layout_nodes)


func set_model(value: Dictionary) -> void:
	chapters = value.get("chapters", [])
	links = value.get("links", [])
	current_chapter_id = str(value.get("current_chapter_id", ""))
	for child: Node in get_children():
		remove_child(child)
		child.queue_free()
	_nodes.clear()
	for value_chapter: Variant in chapters:
		if not value_chapter is Dictionary:
			continue
		var chapter: Dictionary = value_chapter
		var chapter_id := str(chapter.get("id", ""))
		if chapter_id.is_empty():
			continue
		var button := Ui.button(str(chapter.get("number", chapter_id)), str(chapter.get("icon", "")), ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
		button.text = "%s\n%s" % [str(chapter.get("number", "")), str(chapter.get("name", chapter_id))]
		button.custom_minimum_size = Vector2(ComponentThemeScript.SRPG_MAP_NODE_WIDTH, ComponentThemeScript.SRPG_MAP_NODE_HEIGHT)
		button.disabled = not bool(chapter.get("unlocked", str(chapter.get("status", "locked")) != "locked"))
		button.tooltip_text = str(chapter.get("summary", ""))
		button.pressed.connect(func() -> void: chapter_selected.emit(chapter_id))
		if chapter_id == current_chapter_id:
			button.skin = ComponentThemeScript.SRPG_PLAQUE_BUTTON
		add_child(button)
		_nodes[chapter_id] = {"button": button, "chapter": chapter}
	_layout_nodes()
	queue_redraw()


func _chapter_position(chapter: Dictionary) -> Vector2:
	var position: Vector2 = chapter.get("position", Vector2(0.5, 0.5))
	return Vector2(clampf(position.x, 0.0, 1.0), clampf(position.y, 0.0, 1.0))


func _layout_nodes() -> void:
	for entry: Dictionary in _nodes.values():
		var button: SrpgButton = entry["button"]
		var point := _chapter_position(entry["chapter"]) * size
		button.position = point - Vector2(ComponentThemeScript.SRPG_MAP_NODE_WIDTH, ComponentThemeScript.SRPG_MAP_NODE_HEIGHT) * 0.5
		button.size = Vector2(ComponentThemeScript.SRPG_MAP_NODE_WIDTH, ComponentThemeScript.SRPG_MAP_NODE_HEIGHT)
	queue_redraw()


func _draw() -> void:
	for value: Variant in links:
		if not value is Dictionary:
			continue
		var from_id := str(value.get("from", ""))
		var to_id := str(value.get("to", ""))
		if not _nodes.has(from_id) or not _nodes.has(to_id):
			continue
		var from_point := _chapter_position(_nodes[from_id]["chapter"]) * size
		var to_point := _chapter_position(_nodes[to_id]["chapter"]) * size
		draw_dashed_line(from_point, to_point, Color(UIThemeScript.SRPG_DARK_GOLD, 0.68), 2.0, ComponentThemeScript.SPACE_SM, true, true)
