## srpg_worldmap_view.gd — 章节地图与右侧权威简报；不在 UI 判断解锁或发奖
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const TopologyScript = preload("res://ui/srpg/views/srpg_map_topology.gd")
const Palette = preload("res://scripts/ui/ui_theme.gd")

var _topology: SrpgMapTopology
var _briefing: PixelVBox
var _funds: Label


func _init() -> void:
	super._init()
	screen_id = "worldmap"
	var margin := Ui.campaign_page_margin()
	margin.margin_top_v = 20
	margin.margin_bottom_v = 20
	add_child(margin)
	var content := Ui.hbox(22)
	margin.add_child(content)
	var map_frame := Ui.frame(ComponentThemeScript.SRPG_MAP_BOARD)
	map_frame.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	content.add_child(map_frame)
	var header := Ui.hbox(12)
	map_frame.get_content_slot().add_child(header)
	header.add_child(Ui.icon("icon_flags.png"))
	var map_title := Ui.label("世界地图 · 战略沙盘", ComponentThemeScript.SRPG_GOLD, true)
	map_title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	header.add_child(map_title)
	_funds = Ui.label("", ComponentThemeScript.SRPG_GOLD)
	header.add_child(_funds)
	var studio := Ui.button("工作室项目", "icon_flags.png", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	studio.name = "MapStudioProjectsButton"
	studio.pressed.connect(func() -> void: emit_action("studio.projects"))
	header.add_child(studio)
	var settings := Ui.button("设置", "icon_settings.png", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	settings.name = "MapSettingsButton"
	settings.pressed.connect(func() -> void: emit_action("map.settings"))
	header.add_child(settings)
	var back := Ui.button("返回", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	back.pressed.connect(func() -> void: emit_action("map.back"))
	header.add_child(back)
	map_frame.get_content_slot().add_child(Ui.divider("divider_03.png"))
	_topology = TopologyScript.new()
	_topology.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_topology.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_topology.chapter_selected.connect(_on_chapter_selected)
	map_frame.get_content_slot().add_child(_topology)
	var side_frame := Ui.frame(ComponentThemeScript.SRPG_PANEL, ComponentThemeScript.SRPG_PANEL_BG, 24)
	side_frame.name = "ChapterDetail"
	side_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(side_frame)
	content.resized.connect(func() -> void:
		side_frame.custom_minimum_size.x = minf((content.size.x - content.gap) / 2.62, 460.0)
	)
	var scroll := Ui.scroll()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	side_frame.get_content_slot().add_child(scroll)
	_briefing = Ui.vbox(12)
	_briefing.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_briefing.size_flags_vertical = Control.SIZE_EXPAND_FILL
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
		_briefing.add_child(Ui.placeholder("选择章节查看简报"))
		return
	var chapter_id := str(chapter.get("id", ""))
	var status := str(chapter.get("status", "locked"))
	var unlocked := bool(chapter.get("unlocked", status != "locked"))
	var heading := Ui.hbox(12)
	_briefing.add_child(heading)
	var banner := Ui.icon("banner_04.png", Palette.SRPG_DARK_GOLD, 42)
	banner.custom_minimum_size.y = 58
	heading.add_child(banner)
	var titles := Ui.vbox(4)
	titles.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	titles.alignment = BoxContainer.ALIGNMENT_CENTER
	heading.add_child(titles)
	var region := str(chapter.get("region", ""))
	if chapter.has("number"):
		region = "第 %s 章 · %s" % [str(chapter["number"]), region]
	titles.add_child(Ui.label(region, ComponentThemeScript.SRPG_GOLD, true))
	titles.add_child(Ui.label(str(chapter.get("name", chapter_id)), ComponentThemeScript.SRPG_TITLE, true))
	_briefing.add_child(Ui.divider("divider_05.png"))
	_briefing.add_child(Ui.label(str(chapter.get("summary", "暂无简报")), ComponentThemeScript.SRPG_TEXT, true))
	var facts := Ui.grid(2)
	facts.name = "ChapterFacts"
	_briefing.add_child(facts)
	var status_text := "已通关" if status == "completed" else "可出击" if unlocked else "未解锁"
	_add_fact(facts, "章节状态", status_text, Palette.SRPG_DARK_GOLD)
	var enemy_levels := str(chapter.get("enemy_levels", ""))
	var map_size := str(chapter.get("size", "—"))
	_add_fact(facts, "敌军等级 / 规模", map_size if enemy_levels.is_empty() else "%s · %s" % [enemy_levels, map_size], Palette.SRPG_DARK_GOLD)
	_add_fact(facts, "胜利条件", str(chapter.get("victory", "—")), Palette.SRPG_EMERALD)
	_add_fact(facts, "败北条件", str(chapter.get("defeat", "—")), Palette.SRPG_BLOOD_RED)
	var intel := Ui.info_card(Color(Palette.SRPG_PARCHMENT, 0.12))
	_briefing.add_child(intel)
	var intel_body := Ui.vbox(6)
	intel.add_child(intel_body)
	var boss := Ui.hbox()
	intel_body.add_child(boss)
	boss.add_child(Ui.icon("icon_skull_emblem.png", Palette.SRPG_BLOOD_RED, 16))
	var boss_name := Ui.label("守关统帅 · %s" % str(chapter.get("boss", "—")), ComponentThemeScript.SRPG_GOLD, true)
	boss_name.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	boss.add_child(boss_name)
	intel_body.add_child(Ui.label("地形情报 · %s" % str(chapter.get("terrain_note", "—")), ComponentThemeScript.SRPG_CAPTION, true))
	_briefing.add_child(Ui.spacer())
	var enter := Ui.button("前往战前整备 ▸" if unlocked else "需先攻克前置章节", "icon_helmet.png" if unlocked else "icon_lock.png")
	enter.name = "EnterChapterButton"
	enter.disabled = not unlocked
	enter.pressed.connect(func() -> void: emit_action("map.enter", {"chapter_id": chapter_id}))
	_briefing.add_child(enter)


func _add_fact(grid: PixelGrid, caption: String, value: String, tint: Color) -> void:
	var card := Ui.info_card(tint, 2)
	var style := card.get_theme_stylebox("panel") as StyleBoxFlat
	style.set_border_width_all(0)
	style.border_width_left = 2
	card.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	grid.add_child(card)
	var labels := Ui.vbox(2)
	card.add_child(labels)
	labels.add_child(Ui.label(caption, ComponentThemeScript.SRPG_CAPTION, true))
	labels.add_child(Ui.label(value, ComponentThemeScript.SRPG_TEXT, true))
