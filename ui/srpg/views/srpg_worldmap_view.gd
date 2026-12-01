## srpg_worldmap_view.gd — 章节地图与右侧权威简报；不在 UI 判断解锁或发奖
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const TopologyScript = preload("res://ui/srpg/views/srpg_map_topology.gd")

var _topology: SrpgMapTopology
var _briefing: PixelVBox
var _funds: Label


func _init() -> void:
	super._init()
	screen_id = "worldmap"
	var margin := PixelMargin.new()
	margin.set_margin_all(ComponentThemeScript.SRPG_SCREEN_MARGIN)
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(margin)
	var page := Ui.vbox(ComponentThemeScript.SPACE_SM)
	margin.add_child(page)
	var header := Ui.hbox()
	page.add_child(header)
	header.add_child(Ui.label("世界地图", ComponentThemeScript.SRPG_TITLE))
	header.add_child(Ui.spacer(false))
	_funds = Ui.label("", ComponentThemeScript.SRPG_GOLD)
	header.add_child(_funds)
	var back := Ui.button("返回", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	back.pressed.connect(func() -> void: emit_action("map.back"))
	header.add_child(back)
	page.add_child(Ui.divider())
	var content := Ui.hbox(ComponentThemeScript.SPACE_MD)
	content.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(content)
	var map_frame := Ui.frame(ComponentThemeScript.SRPG_PANEL, ComponentThemeScript.SRPG_CLEAR_BG)
	map_frame.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	map_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(map_frame)
	_topology = TopologyScript.new()
	_topology.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_topology.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_topology.chapter_selected.connect(_on_chapter_selected)
	map_frame.get_content_slot().add_child(_topology)
	var side_frame := Ui.frame()
	side_frame.name = "ChapterDetail"
	side_frame.custom_minimum_size.x = ComponentThemeScript.SRPG_SIDEBAR_WIDTH
	side_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(side_frame)
	var scroll := Ui.scroll()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	side_frame.get_content_slot().add_child(scroll)
	_briefing = Ui.vbox()
	_briefing.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(_briefing)


func _rebuild() -> void:
	_funds.text = "资金 %s" % str(model.get("funds", "—"))
	_topology.set_model(model)
	_rebuild_briefing()


func _selected_chapter() -> Dictionary:
	if str(model.get("selected_chapter_id", "")).is_empty() and model.get("current_chapter") is Dictionary:
		return model["current_chapter"]
	var selected_id := str(model.get("selected_chapter_id", model.get("current_chapter_id", "")))
	for value: Variant in model.get("chapters", []):
		if value is Dictionary and str(value.get("id", "")) == selected_id:
			return value
	return {}


func _on_chapter_selected(chapter_id: String) -> void:
	model["selected_chapter_id"] = chapter_id
	_rebuild_briefing()
	emit_action("map.select", {"chapter_id": chapter_id})


func _rebuild_briefing() -> void:
	Ui.clear_children(_briefing)
	var chapter := _selected_chapter()
	if chapter.is_empty():
		_briefing.add_child(Ui.placeholder("选择已解锁章节\n未提供的章节不会伪造解锁"))
		return
	var chapter_id := str(chapter.get("id", ""))
	_briefing.add_child(Ui.label(str(chapter.get("region", "区域未命名")), ComponentThemeScript.SRPG_GOLD))
	_briefing.add_child(Ui.label(str(chapter.get("name", chapter_id)), ComponentThemeScript.SRPG_TITLE, true))
	_briefing.add_child(Ui.label("状态 · %s" % str(chapter.get("status", "未知")), ComponentThemeScript.SRPG_CAPTION))
	_briefing.add_child(Ui.divider())
	_briefing.add_child(Ui.label(str(chapter.get("summary", "暂无简报")), ComponentThemeScript.SRPG_TEXT, true))
	_briefing.add_child(Ui.label("胜利条件\n%s" % str(chapter.get("victory", "未接入")), ComponentThemeScript.SRPG_TEXT, true))
	_briefing.add_child(Ui.label("失败条件\n%s" % str(chapter.get("defeat", "未接入")), ComponentThemeScript.SRPG_MUTED, true))
	_briefing.add_child(Ui.label("敌方统帅 · %s" % str(chapter.get("boss", "未接入")), ComponentThemeScript.SRPG_RED, true))
	_briefing.add_child(Ui.label("地形 · %s" % str(chapter.get("terrain_note", "未接入")), ComponentThemeScript.SRPG_CAPTION, true))
	_briefing.add_child(Ui.spacer())
	var enter := Ui.button("进入章节", "icon_flags.png", ComponentThemeScript.SRPG_BLADE_BUTTON)
	enter.name = "EnterChapterButton"
	enter.disabled = not bool(chapter.get("unlocked", str(chapter.get("status", "locked")) != "locked"))
	enter.pressed.connect(func() -> void: emit_action("map.enter", {"chapter_id": chapter_id}))
	_briefing.add_child(enter)
