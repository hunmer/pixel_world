## srpg_skilltree_view.gd — 技能星盘与节点详情；解锁/重置只发送系统请求
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const GraphScript = preload("res://ui/srpg/views/srpg_skill_graph.gd")

var _points: Label
var _unit: Label
var _graph: SrpgSkillGraph
var _details: PixelVBox


func _init() -> void:
	super._init()
	screen_id = "skilltree"
	var margin := PixelMargin.new()
	margin.set_margin_all(ComponentThemeScript.SRPG_SCREEN_MARGIN)
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(margin)
	var page := Ui.vbox(ComponentThemeScript.SPACE_SM)
	margin.add_child(page)
	var header := Ui.hbox()
	page.add_child(header)
	var titles := Ui.vbox(ComponentThemeScript.SPACE_XS)
	header.add_child(titles)
	titles.add_child(Ui.label("技能星盘", ComponentThemeScript.SRPG_TITLE))
	_unit = Ui.label("", ComponentThemeScript.SRPG_CAPTION)
	titles.add_child(_unit)
	header.add_child(Ui.spacer(false))
	_points = Ui.label("", ComponentThemeScript.SRPG_GOLD)
	header.add_child(_points)
	var back := Ui.button("返回", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	back.pressed.connect(func() -> void: emit_action("skilltree.back", {"unit_id": str(model.get("unit_id", ""))}))
	header.add_child(back)
	page.add_child(Ui.divider())
	var content := Ui.hbox(ComponentThemeScript.SPACE_MD)
	content.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(content)
	var graph_frame := Ui.frame(ComponentThemeScript.SRPG_PANEL, ComponentThemeScript.SRPG_CLEAR_BG)
	graph_frame.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	graph_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(graph_frame)
	_graph = GraphScript.new()
	_graph.name = "SkillGraph"
	_graph.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_graph.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_graph.node_selected.connect(_on_node_selected)
	graph_frame.get_content_slot().add_child(_graph)
	var details_frame := Ui.frame()
	details_frame.custom_minimum_size.x = ComponentThemeScript.SRPG_SIDEBAR_WIDTH
	details_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(details_frame)
	_details = details_frame.get_content_slot()


func _rebuild() -> void:
	_points.text = "可用技能点 %s" % str(model.get("points", "—"))
	_unit.text = "单位 · %s" % str(model.get("unit_name", model.get("unit_id", "未选择")))
	_graph.set_model(model)
	_rebuild_details()


func _selected_node() -> Dictionary:
	var selected_id := str(model.get("selected_node_id", ""))
	for value: Variant in model.get("nodes", []):
		if value is Dictionary and str(value.get("id", "")) == selected_id:
			return value
	return {}


func _on_node_selected(node_id: String) -> void:
	model["selected_node_id"] = node_id
	emit_action("skilltree.select", {"node_id": node_id, "unit_id": str(model.get("unit_id", ""))})
	_graph.set_model(model)
	_rebuild_details()


func _rebuild_details() -> void:
	Ui.clear_children(_details)
	var node := _selected_node()
	if node.is_empty():
		_details.add_child(Ui.placeholder(str(model.get("placeholder_notice", "选择星盘节点\n三态由成长系统提供"))))
		return
	var node_id := str(node.get("id", ""))
	_details.add_child(Ui.label(str(node.get("name", node_id)), ComponentThemeScript.SRPG_TITLE, true))
	_details.add_child(Ui.label("状态 · %s" % str(node.get("state", "locked")), ComponentThemeScript.SRPG_BLUE))
	_details.add_child(Ui.label("消耗 · %s 技能点" % str(node.get("cost", "—")), ComponentThemeScript.SRPG_GOLD))
	_details.add_child(Ui.divider())
	_details.add_child(Ui.label(str(node.get("description", "暂无节点说明")), ComponentThemeScript.SRPG_TEXT, true))
	_details.add_child(Ui.spacer())
	var unlock := Ui.button("解锁节点", "icon_crystal.png", ComponentThemeScript.SRPG_BLADE_BUTTON)
	unlock.disabled = not bool(model.get("can_unlock", false)) or str(node.get("state", "locked")) != "available"
	unlock.tooltip_text = "由成长系统校验前置、技能点与持久化" if unlock.disabled else "请求解锁"
	unlock.pressed.connect(func() -> void: emit_action("skilltree.unlock", {"node_id": node_id, "unit_id": str(model.get("unit_id", ""))}))
	_details.add_child(unlock)
	var reset := Ui.button("重置星盘", "icon_hourglass.png", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	reset.disabled = not bool(model.get("can_reset", false))
	reset.pressed.connect(func() -> void: emit_action("skilltree.reset", {"unit_id": str(model.get("unit_id", ""))}))
	_details.add_child(reset)
