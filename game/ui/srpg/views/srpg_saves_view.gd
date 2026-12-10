## 存档读取页：浏览真实档案，档案操作由冒险入口处理。
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Palette = preload("res://scripts/ui/ui_theme.gd")
const VIOLET := Color("ba91ef")

var _list: PixelVBox
var _scroll: PixelScroll
var _summary: Label
var _read: Button
var _copy: Button
var _rename: Button
var _delete: Button
var _new: Button
var _back: Button
var _selected_id := ""
var _slots := {}
var _profiles := {}
var _group: ButtonGroup


func _init() -> void:
	super._init()
	screen_id = "saves"
	var page := Ui.menu_page(self, "战地编年史", "SELECT A SAVE FILE", Palette.SRPG_DARK_GOLD)
	_scroll = Ui.scroll()
	_scroll.name = "SaveSlotsScroll"
	_scroll.follow_focus = true
	_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(_scroll)
	_list = Ui.vbox(12)
	_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_scroll.add_child(_list)
	var strip := Ui.info_card(Color(VIOLET, 0.42), 3, 12)
	_summary = Ui.label("", ComponentThemeScript.SRPG_TEXT, true)
	strip.add_child(_summary)
	page.add_child(strip)
	var footer := Ui.hbox()
	page.add_child(footer)
	_back = _action(footer, "返回", "saves.back")
	_new = _action(footer, "新建冒险", "saves.new")
	_new.name = "NewSaveButton"
	footer.add_child(Ui.spacer(false))
	_rename = _action(footer, "重命名", "saves.rename")
	_copy = _action(footer, "复制", "saves.copy")
	_copy.name = "CopySaveButton"
	_delete = _action(footer, "删除", "saves.delete")
	_delete.name = "DeleteSaveButton"
	_read = _action(footer, "读取存档", "saves.load", ComponentThemeScript.SRPG_PLAQUE_BUTTON)
	_read.name = "LoadSaveButton"


func _action(row: Container, caption: String, action: String, skin := ComponentThemeScript.SRPG_PLAQUE_SECONDARY) -> Button:
	var button := Ui.button(caption, "", skin)
	button.pressed.connect(func() -> void: emit_action(action, {"profile_id": _selected_id}))
	row.add_child(button)
	return button


func _rebuild() -> void:
	Ui.clear_children(_list)
	_slots.clear()
	_profiles.clear()
	_group = ButtonGroup.new()
	var profiles: Array = []
	for profile: Dictionary in model.get("profiles", []):
		if bool(profile.get("is_recent", false)):
			profiles.push_front(profile)
		else:
			profiles.append(profile)
	for profile: Dictionary in profiles:
		var id := str(profile.get("id", ""))
		_profiles[id] = profile
		_slots[id] = _add_slot(profile)
	_new.disabled = not bool(model.get("can_create", false))
	if profiles.is_empty():
		_list.add_child(Ui.placeholder("暂无存档"))
	if not _slots.has(_selected_id):
		_selected_id = str(profiles[0].get("id", "")) if not profiles.is_empty() else ""
	select_profile(_selected_id)


func _add_slot(profile: Dictionary) -> Button:
	var id := str(profile["id"])
	var slot := Ui.button("", "", ComponentThemeScript.SRPG_ROSTER_ROW)
	slot.name = "SaveSlot_" + id
	slot.custom_minimum_size.y = 105
	slot.toggle_mode = true
	slot.button_group = _group
	slot.add_theme_stylebox_override("normal", Palette.flat_style(Color("272331"), Color("716451"), 1, 0, 0.0))
	slot.add_theme_stylebox_override("hover", Palette.flat_style(Color("363041"), VIOLET.darkened(0.3), 1, 0, 0.0))
	var selected := Palette.flat_style(Color("3c2c49"), VIOLET, 2, 0, 0.0)
	slot.add_theme_stylebox_override("pressed", selected)
	slot.add_theme_stylebox_override("hover_pressed", selected)
	slot.pressed.connect(select_profile.bind(id))
	slot.focus_entered.connect(select_profile.bind(id))
	slot.gui_input.connect(func(event: InputEvent) -> void:
		if event.is_action_pressed("ui_accept") or event.is_action_pressed("confirm") or (
			event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT and event.double_click
		):
			if bool(profile.get("loadable", false)):
				slot.accept_event()
				emit_action("saves.load", {"profile_id": id})
	)
	_list.add_child(slot)
	var margin := PixelMargin.new()
	margin.set_margin_all(14)
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	slot.add_child(Ui.full_rect(margin))
	var row := Ui.hbox(16)
	row.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_child(row)
	row.add_child(Ui.icon("icon_flags.png", Palette.SRPG_PARCHMENT, 43))
	var chapter := str(profile.get("chapter_name", ""))
	_slot_column(row, "最近游玩" if bool(profile.get("is_recent", false)) else "冒险存档",
		str(profile.get("name", "")), chapter if not chapter.is_empty() else "—")
	_slot_column(row, "进度", "通关 %s / %s" % [profile.get("completed_count", 0), profile.get("level_count", 0)],
		"金币 %s" % profile.get("gold", 0))
	_slot_column(row, "保存于", str(profile.get("saved_at_text", "—")), "")
	var readable := bool(profile.get("loadable", false))
	var tag := Ui.label(str(profile.get("difficulty_label", "")) if readable else "无法读取", ComponentThemeScript.SRPG_GOLD)
	tag.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	row.add_child(tag)
	return slot


func _slot_column(row: Container, caption: String, value: String, extra: String) -> void:
	var column := Ui.vbox(2)
	column.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(column)
	column.add_child(Ui.label(caption, ComponentThemeScript.SRPG_GOLD))
	var title := Ui.label(value)
	title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	column.add_child(title)
	if not extra.is_empty():
		var detail := Ui.label(extra, ComponentThemeScript.SRPG_MUTED)
		detail.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		column.add_child(detail)


func select_profile(id: String) -> void:
	_selected_id = id
	var profile: Dictionary = _profiles.get(id, {})
	var slot: Button = _slots.get(id)
	if slot != null:
		slot.set_pressed_no_signal(true)
	var readable := bool(profile.get("loadable", false))
	_read.disabled = not readable
	_copy.disabled = not readable
	_rename.disabled = not readable
	_delete.disabled = profile.is_empty()
	var notice := str(profile.get("notice", ""))
	if profile.is_empty():
		_summary.text = "新建冒险后，档案会出现在这里。"
	else:
		_summary.text = str(profile.get("name", "")) + ("   ·   " + notice if not notice.is_empty() else "   ·   ↑ / ↓ 选择   ·   Enter 读取")


func focus_first() -> void:
	var target: Button = _slots.get(_selected_id, _back if _new.disabled else _new)
	if is_visible_in_tree():
		target.grab_focus()
