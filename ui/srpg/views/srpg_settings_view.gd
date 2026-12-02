## 系统设置：页签、左右调值、选中项说明与恢复默认。
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Palette = preload("res://scripts/ui/ui_theme.gd")
const TABS := {"sound": "音效", "game": "游戏", "general": "通用"}

var _active_tab := "sound"
var _tabs := {}
var _rows: PixelVBox
var _description: Label
var _reset: Button
var _focused_control := ""


func _init() -> void:
	super._init()
	screen_id = "settings"
	var page := Ui.menu_page(self, "系统设置", "OPTIONS", Palette.SRPG_DARK_GOLD)
	var tabs := Ui.hbox(12)
	tabs.alignment = BoxContainer.ALIGNMENT_CENTER
	page.add_child(tabs)
	var group := ButtonGroup.new()
	for id: String in TABS:
		var tab := Ui.button("◇  " + TABS[id], "", ComponentThemeScript.SRPG_TAB)
		tab.name = "SettingsTab_" + id
		tab.custom_minimum_size.x = 150
		tab.toggle_mode = true
		tab.button_group = group
		tab.pressed.connect(_select_tab.bind(id))
		tab.gui_input.connect(func(event: InputEvent) -> void:
			var direction := _horizontal_direction(event)
			if direction == 0:
				return
			var keys := TABS.keys()
			var next: String = keys[wrapi(keys.find(id) + direction, 0, keys.size())]
			tab.accept_event()
			_select_tab(next)
			(_tabs[next] as Button).grab_focus()
		)
		tabs.add_child(tab)
		_tabs[id] = tab
	var board := Ui.frame()
	board.name = "SettingsBoard"
	board.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(board)
	var scroll := Ui.scroll()
	scroll.follow_focus = true
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	board.get_content_slot().add_child(scroll)
	_rows = Ui.vbox(8)
	_rows.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(_rows)

	var footer := Ui.hbox()
	page.add_child(footer)
	var description_box := Ui.info_card(Color(Palette.SRPG_DARK_GOLD, 0.5), 3, 12)
	description_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_description = Ui.label("", ComponentThemeScript.SRPG_TEXT, true)
	description_box.add_child(_description)
	footer.add_child(description_box)
	_reset = Ui.button("恢复默认", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	_reset.name = "ResetSettingsButton"
	_reset.pressed.connect(func() -> void: emit_action("settings.reset"))
	footer.add_child(_reset)
	var back := Ui.button("返回", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	back.pressed.connect(func() -> void: emit_action("settings.back"))
	footer.add_child(back)


func _rebuild() -> void:
	_reset.disabled = not bool(model.get("can_change", false))
	_select_tab(_active_tab)


func _select_tab(id: String) -> void:
	if id != _active_tab:
		_focused_control = ""
	_active_tab = id
	for key: String in _tabs:
		var tab: Button = _tabs[key]
		tab.set_pressed_no_signal(key == id)
		tab.text = ("◆  " if key == id else "◇  ") + TABS[key]
	Ui.clear_children(_rows)
	_description.text = ""
	for entry: Dictionary in model.get("settings", []):
		if entry.get("tab") == id:
			_add_row(entry)
	if _rows.get_child_count() == 0:
		_description.text = "当前无法读取设置。"


func _add_row(entry: Dictionary) -> void:
	var id := str(entry["id"])
	var options: Array = entry["options"]
	var index := options.find_custom(func(option: Dictionary) -> bool: return option["id"] == entry["value"])
	index = maxi(0, index)
	var description := str(entry["description"])
	var panel := Ui.info_card(Color(Palette.SRPG_DARK_GOLD, 0.28), 1, 10)
	_rows.add_child(panel)
	var row := Ui.hbox(8)
	row.mouse_filter = Control.MOUSE_FILTER_PASS
	panel.add_child(row)
	var label := Ui.label(entry["label"], ComponentThemeScript.SRPG_TITLE)
	label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	row.add_child(label)
	var value := Ui.label(options[index]["label"], ComponentThemeScript.SRPG_GOLD)
	value.custom_minimum_size.x = 136
	value.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	value.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_add_arrow(row, "◂", id + "_previous", description, entry, index, -1)
	row.add_child(value)
	_add_arrow(row, "▸", id + "_next", description, entry, index, 1)
	panel.mouse_entered.connect(func() -> void: _description.text = description)
	if _description.text.is_empty():
		_description.text = description


func _add_arrow(row: Container, glyph: String, control_id: String, description: String, entry: Dictionary, index: int, step: int) -> void:
	var arrow := Ui.button(glyph, "", ComponentThemeScript.SRPG_TAB)
	arrow.name = "Setting_" + control_id
	arrow.custom_minimum_size.x = 52
	arrow.disabled = not bool(model.get("can_change", false))
	arrow.tooltip_text = description
	arrow.focus_entered.connect(func() -> void:
		_focused_control = arrow.name
		_description.text = description
	)
	arrow.mouse_entered.connect(func() -> void: _description.text = description)
	arrow.pressed.connect(_change_option.bind(arrow, entry, index, step))
	arrow.gui_input.connect(func(event: InputEvent) -> void:
		var direction := _horizontal_direction(event)
		if direction != 0 and not arrow.disabled:
			arrow.accept_event()
			_change_option(arrow, entry, index, direction)
	)
	row.add_child(arrow)


func _change_option(arrow: Button, entry: Dictionary, index: int, direction: int) -> void:
	var options: Array = entry["options"]
	var next := index + direction
	if entry["kind"] == "volume":
		next = clampi(next, 0, options.size() - 1)
	else:
		next = wrapi(next, 0, options.size())
	if next != index:
		_focused_control = arrow.name
		emit_action("settings.change", {"setting_id": entry["id"], "value": options[next]["id"]})


func _horizontal_direction(event: InputEvent) -> int:
	return int(event.is_action_pressed("ui_right", true)) - int(event.is_action_pressed("ui_left", true))


func focus_first() -> void:
	if not is_visible_in_tree():
		return
	var last := _rows.find_child(_focused_control, true, false) as Button if not _focused_control.is_empty() else null
	if last != null and not last.disabled:
		last.grab_focus()
	else:
		(_tabs[_active_tab] as Button).grab_focus()
