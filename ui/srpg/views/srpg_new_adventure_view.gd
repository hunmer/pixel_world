## 原型难度选择：悬停预览、五档选中态、自定义覆盖和锁定确认。
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Palette = preload("res://scripts/ui/ui_theme.gd")
const Difficulty = preload("res://scripts/campaign/campaign_difficulty.gd")
const INK := Color("1a1a24")
const KEYCAP := Color("f2e9d6")
const RIBBON_HEIGHT := 38
const DETAIL_MIN_HEIGHT := 188
const DETAIL_FRAME_SCALE := 3
const DETAIL_FRAME_PATCH := 28

var _detail_frame_texture: Texture2D
var _cards: HBoxContainer
var _detail: HBoxContainer
var _detail_panel: PanelContainer
var _confirm: Button
var _custom: Button
var _card_nodes := {}
var _options := {}
var _order: Array[String] = []
var _group: ButtonGroup
var _selected_id := ""
var _preview_id := ""
var _overrides := {}
var _circles: Array[SrpgMagicCircle] = []


func _init() -> void:
	super._init()
	screen_id = "new_adventure"
	_add_backdrop()
	var margin := Ui.campaign_page_margin()
	margin.set_margin_all(40)
	margin.margin_top_v = 20
	margin.margin_bottom_v = 16
	add_child(margin)
	var page := Ui.vbox(12)
	margin.add_child(page)
	var title := Ui.hbox(18)
	title.add_child(Ui.label("难度选择", ComponentThemeScript.SRPG_DISPLAY))
	var english := Ui.label("DIFFICULTY", ComponentThemeScript.SRPG_GOLD)
	english.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	title.add_child(english)
	page.add_child(title)
	page.add_child(Ui.divider("divider_04.png"))
	page.add_child(Ui.label("选择你的征战强度 · Select your challenge.", ComponentThemeScript.SRPG_MUTED))
	_cards = Ui.hbox(14)
	_cards.name = "AdventureDifficultyCards"
	_cards.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_cards.size_flags_stretch_ratio = 2.4
	_cards.mouse_exited.connect(_preview_selected)
	page.add_child(_cards)
	_detail_panel = PanelContainer.new()
	_detail_panel.name = "DifficultyDetails"
	_detail_panel.custom_minimum_size.y = DETAIL_MIN_HEIGHT
	_detail_panel.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(_detail_panel)
	_detail = Ui.hbox(24)
	_detail_panel.add_child(_detail)
	var footer := Ui.hbox(12)
	page.add_child(footer)
	footer.add_child(Ui.label("◀  ▶   切换难度", ComponentThemeScript.SRPG_CAPTION))
	footer.add_child(Ui.spacer(false))
	_confirm = _footer_button(footer, "A", "确认", _request_confirmation)
	_confirm.name = "CreateAdventureButton"
	_custom = _footer_button(footer, "X", "自定义规则", _request_customization)
	_custom.name = "CustomDifficultyButton"
	_footer_button(footer, "B", "返回", func() -> void: emit_action("new_adventure.back"))


func _add_backdrop() -> void:
	var solid := ColorRect.new()
	solid.color = INK
	solid.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(Ui.full_rect(solid))
	var gradient := Gradient.new()
	gradient.colors = PackedColorArray([Color("373034"), Color("20202c"), INK])
	gradient.offsets = PackedFloat32Array([0.0, 0.6, 1.0])
	var texture := GradientTexture2D.new()
	texture.gradient = gradient
	texture.fill = GradientTexture2D.FILL_RADIAL
	texture.fill_from = Vector2(0.5, 0.26)
	texture.fill_to = Vector2(1.0, 0.72)
	var glow := TextureRect.new()
	glow.texture = texture
	glow.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	glow.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(Ui.full_rect(glow))
	_add_wheel("magic_circle_05.png", Color(Color("c9a227"), 0.16), 670, 110.0, true)
	_add_wheel("magic_circle_02.png", Color(Color("5fb6e8"), 0.12), 460, 70.0, false)
	for edge in ["tl", "tr", "bl", "br"]:
		Ui.corner(self, edge, Palette.SRPG_DARK_GOLD, "corner_02.png")


func _add_wheel(file_name: String, tint: Color, diameter: int, seconds: float, clockwise: bool) -> void:
	var wheel := Ui.magic_circle(file_name, tint, diameter, clockwise)
	wheel.seconds_per_turn = seconds
	add_child(wheel)
	wheel.set_anchors_and_offsets_preset(Control.PRESET_CENTER, Control.PRESET_MODE_KEEP_SIZE)
	wheel.position -= wheel.size / 2.0
	_circles.append(wheel)


func _footer_button(parent: Container, key_text: String, caption: String, handler: Callable) -> Button:
	var button := Ui.button("", "", ComponentThemeScript.SRPG_TAB)
	button.custom_minimum_size = Vector2(102 if caption.length() <= 2 else 146, 36)
	button.tooltip_text = caption
	button.pressed.connect(handler)
	parent.add_child(button)
	var content := Ui.hbox(7)
	content.alignment = BoxContainer.ALIGNMENT_CENTER
	content.mouse_filter = Control.MOUSE_FILTER_IGNORE
	button.add_child(Ui.full_rect(content))
	var key_container := CenterContainer.new()
	key_container.mouse_filter = Control.MOUSE_FILTER_IGNORE
	content.add_child(key_container)
	var cap := PanelContainer.new()
	cap.custom_minimum_size = Vector2(22, 22)
	cap.mouse_filter = Control.MOUSE_FILTER_IGNORE
	cap.add_theme_stylebox_override("panel", Palette.flat_style(KEYCAP, KEYCAP, 0, 11, 0.0))
	key_container.add_child(cap)
	var glyph := Ui.label(key_text, ComponentThemeScript.SRPG_CAPTION)
	glyph.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	glyph.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	glyph.add_theme_color_override("font_color", INK)
	cap.add_child(glyph)
	var text := Ui.label(caption)
	text.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	content.add_child(text)
	return button


func _rebuild() -> void:
	Ui.clear_children(_cards)
	_card_nodes.clear()
	_options.clear()
	_order.clear()
	_group = ButtonGroup.new()
	_overrides.clear()
	_preview_id = ""
	for entry: Dictionary in model.get("difficulty_options", []):
		var id := str(entry["id"])
		_options[id] = entry
		_order.append(id)
		_add_card(entry)
	_selected_id = str(model.get("default_difficulty", ""))
	if not _options.has(_selected_id) and not _order.is_empty():
		_selected_id = _order[0]
	var enabled := _options.has(_selected_id) and bool(model.get("can_create", true))
	_confirm.disabled = not enabled
	_custom.disabled = not enabled
	if _options.has(_selected_id):
		_sync_cards()
		_show_detail(_selected_id)
	else:
		Ui.clear_children(_detail)
	for circle: SrpgMagicCircle in _circles:
		circle.reduce_motion = reduce_motion


func _add_card(entry: Dictionary) -> void:
	var id := str(entry["id"])
	var accent := Color(str(entry["accent"]))
	var slot := Control.new()
	slot.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	slot.custom_minimum_size.y = 215
	slot.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_cards.add_child(slot)
	var card := Ui.button("", "", ComponentThemeScript.SRPG_ROSTER_ROW)
	card.name = "Difficulty_" + id
	card.tooltip_text = "%s · %s" % [entry["name"], entry["en"]]
	card.toggle_mode = true
	card.button_group = _group
	slot.add_child(Ui.full_rect(card))
	card.add_theme_stylebox_override("normal", Palette.flat_style(Color(INK, 0.94), Color(KEYCAP, 0.18), 1, 0, 0.0))
	card.add_theme_stylebox_override("hover", Palette.flat_style(Color("232330"), Color(KEYCAP, 0.4), 1, 0, 0.0))
	var selected_style := Palette.flat_style(Color("22212d"), accent, 2, 0, 0.0)
	selected_style.shadow_color = Color(accent, 0.15)
	selected_style.shadow_size = 8
	card.add_theme_stylebox_override("pressed", selected_style)
	card.add_theme_stylebox_override("hover_pressed", selected_style)

	var content := Ui.vbox(3)
	content.mouse_filter = Control.MOUSE_FILTER_IGNORE
	card.add_child(Ui.full_rect(content))
	content.offset_bottom = -12
	var banner := PanelContainer.new()
	banner.mouse_filter = Control.MOUSE_FILTER_IGNORE
	banner.custom_minimum_size.y = RIBBON_HEIGHT
	banner.add_theme_stylebox_override("panel", Palette.flat_style(accent, accent, 0, 0, 0.0))
	content.add_child(banner)
	var ribbon := _centered_label("", ComponentThemeScript.SRPG_CAPTION)
	ribbon.add_theme_color_override("font_color", INK)
	ribbon.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	banner.add_child(ribbon)
	var star := Panel.new()
	star.mouse_filter = Control.MOUSE_FILTER_IGNORE
	star.add_theme_stylebox_override("panel", Palette.flat_style(INK, accent, 1, 13, 0.0))
	card.add_child(star)
	_anchor_rect(star, Rect2(0.5, 0.0, 0.0, 0.0))
	star.offset_left = -13
	star.offset_right = 13
	star.offset_top = -13
	star.offset_bottom = 13
	_emblem_layer(star, "sparkle_02.png", 0.15).self_modulate = accent
	var gap := Control.new()
	gap.mouse_filter = Control.MOUSE_FILTER_IGNORE
	gap.custom_minimum_size.y = 10
	content.add_child(gap)
	content.add_child(_centered_label(str(entry["name"]), ComponentThemeScript.SRPG_TITLE))
	var subtitle := _centered_label(str(entry["en"]), ComponentThemeScript.SRPG_GOLD)
	content.add_child(subtitle)
	var line := ColorRect.new()
	line.custom_minimum_size = Vector2(38, 2)
	line.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	line.mouse_filter = Control.MOUSE_FILTER_IGNORE
	content.add_child(line)

	var emblem := AspectRatioContainer.new()
	emblem.size_flags_vertical = Control.SIZE_EXPAND_FILL
	emblem.mouse_filter = Control.MOUSE_FILTER_IGNORE
	content.add_child(emblem)
	var artwork := Control.new()
	artwork.mouse_filter = Control.MOUSE_FILTER_IGNORE
	emblem.add_child(artwork)
	var ring := _emblem_layer(artwork, str(entry["ring"]), 0.05)
	var circle := Ui.magic_circle(str(entry["circle"]), KEYCAP, 0, false)
	circle.seconds_per_turn = 46.0
	circle.reduce_motion = reduce_motion
	artwork.add_child(circle)
	_anchor_rect(circle, Rect2(0.15, 0.15, 0.70, 0.70))
	circle.resized.connect(func() -> void: circle.pivot_offset = circle.size / 2.0)
	var icon := _emblem_layer(artwork, str(entry["icon"]), 0.30)
	_card_nodes[id] = {"card": card, "banner": banner, "ribbon": ribbon, "star": star,
		"subtitle": subtitle, "line": line, "ring": ring, "circle": circle, "icon": icon}
	card.toggled.connect(func(active: bool) -> void:
		if active:
			_select(id)
	)
	card.focus_entered.connect(_select.bind(id))
	card.gui_input.connect(_on_card_input.bind(card))
	card.mouse_entered.connect(_show_detail.bind(id))
	card.mouse_exited.connect(_preview_selected)


func _emblem_layer(parent: Control, file_name: String, inset: float) -> TextureRect:
	var layer := Ui.icon(file_name, KEYCAP, 0)
	parent.add_child(layer)
	_anchor_rect(layer, Rect2(inset, inset, 1.0 - 2.0 * inset, 1.0 - 2.0 * inset))
	return layer


func _anchor_rect(control: Control, box: Rect2) -> void:
	control.anchor_left = box.position.x
	control.anchor_top = box.position.y
	control.anchor_right = box.end.x
	control.anchor_bottom = box.end.y
	for side: Side in [SIDE_LEFT, SIDE_TOP, SIDE_RIGHT, SIDE_BOTTOM]:
		control.set_offset(side, 0)


func _centered_label(caption: String, variation: StringName) -> Label:
	var label := Ui.label(caption, variation)
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	return label


func _select(id: String) -> void:
	if id == _selected_id:
		return
	_selected_id = id
	_sync_cards()
	_show_detail(id)


func _sync_cards() -> void:
	for id: String in _order:
		var nodes: Dictionary = _card_nodes[id]
		var active := id == _selected_id
		var entry: Dictionary = _options[id]
		var accent := Color(str(entry["accent"]))
		nodes.card.set_pressed_no_signal(active)
		nodes.card.offset_top = 12 if active else 12 + RIBBON_HEIGHT
		nodes.banner.visible = active
		nodes.star.visible = active
		nodes.ribbon.text = "自定义 · CUSTOM" if not _overrides.is_empty() else (
			"推荐 · RECOMMENDED" if bool(entry["recommended"]) else "已选择 · SELECTED")
		var name_color := accent if active else Palette.SRPG_DARK_GOLD
		nodes.subtitle.add_theme_color_override("font_color", name_color)
		nodes.line.color = name_color
		nodes.ring.self_modulate = accent if active else KEYCAP
		nodes.icon.self_modulate = accent if active else KEYCAP
		nodes.circle.self_modulate = Color(accent, 0.56) if active else Color(KEYCAP, 0.42)


func _preview_selected() -> void:
	_show_detail(_selected_id)


func _show_detail(id: String, force := false) -> void:
	if not _options.has(id) or (id == _preview_id and not force):
		return
	_preview_id = id
	var entry: Dictionary = _options[id]
	var accent := Color(str(entry["accent"]))
	_detail_panel.add_theme_stylebox_override("panel", _detail_style(accent))
	Ui.clear_children(_detail)
	var meters := Ui.vbox(10)
	meters.custom_minimum_size.x = 288
	meters.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_detail.add_child(meters)
	var catalog := Difficulty.catalog()
	for axis: Dictionary in catalog["axes"]:
		_add_meter(meters, axis, int(entry["meters"][axis["key"]]), catalog["levels"], accent)
	var description := Ui.vbox(5)
	description.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	description.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_detail.add_child(description)
	var header := Ui.hbox(9)
	header.add_child(Ui.icon(str(entry["icon"]), accent, 26))
	header.add_child(Ui.label(str(entry["name"]), ComponentThemeScript.SRPG_TITLE))
	var english := Ui.label(str(entry["en"]), ComponentThemeScript.SRPG_GOLD)
	english.add_theme_color_override("font_color", accent)
	header.add_child(english)
	if not _overrides.is_empty() or bool(entry["recommended"]):
		var badge := Ui.label("已自定义" if not _overrides.is_empty() else "推荐", ComponentThemeScript.SRPG_CAPTION)
		badge.add_theme_color_override("font_color", accent)
		header.add_child(badge)
	description.add_child(header)
	description.add_child(Ui.label(str(entry["tagline"]), ComponentThemeScript.SRPG_TEXT, true))
	description.add_child(Ui.label(str(entry["desc"]), ComponentThemeScript.SRPG_MUTED, true))
	description.add_child(_rule_summary(entry, _overrides, true))
	if not reduce_motion and description.is_inside_tree():
		description.modulate.a = 0.35
		description.create_tween().tween_property(description, "modulate:a", 1.0, 0.20)


func _detail_style(accent: Color) -> StyleBox:
	if _detail_frame_texture == null:
		var source := Ui.Assets.ui_texture("frame_07.png")
		if source != null:
			var image := source.get_image()
			# 缩小素材后再做九宫格，边角和线宽等比收细，四边仍可独立拉伸。
			var target := Vector2i((source.get_size() / float(DETAIL_FRAME_SCALE)).round())
			image.resize(target.x, target.y, Image.INTERPOLATE_LANCZOS)
			_detail_frame_texture = ImageTexture.create_from_image(image)
	var frame := StyleBoxTexture.new()
	frame.texture = _detail_frame_texture
	frame.modulate_color = Color(accent, 0.74)
	for side: Side in [SIDE_LEFT, SIDE_TOP, SIDE_RIGHT, SIDE_BOTTOM]:
		frame.set_texture_margin(side, DETAIL_FRAME_PATCH)
		frame.set_content_margin(side, 24 if side == SIDE_LEFT or side == SIDE_RIGHT else 18)
	return frame


func _add_meter(parent: Container, axis: Dictionary, value: int, levels: Array, accent: Color) -> void:
	var meter := Ui.vbox(5)
	parent.add_child(meter)
	var labels := Ui.hbox(8)
	meter.add_child(labels)
	labels.add_child(Ui.label(str(axis["label"]), ComponentThemeScript.SRPG_TEXT))
	labels.add_child(Ui.label(str(axis["en"]), ComponentThemeScript.SRPG_CAPTION))
	labels.add_child(Ui.spacer(false))
	var strength := Ui.label("(%s)" % levels[value - 1], ComponentThemeScript.SRPG_CAPTION)
	strength.add_theme_color_override("font_color", accent)
	labels.add_child(strength)
	var segments := Ui.hbox(8)
	meter.add_child(segments)
	for i in 4:
		var segment := Panel.new()
		segment.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		segment.custom_minimum_size.y = 7
		segment.mouse_filter = Control.MOUSE_FILTER_IGNORE
		segment.add_theme_stylebox_override("panel", Palette.flat_style(
			accent if i < value else Color(INK, 0.7), accent if i < value else Color(KEYCAP, 0.35), 1, 0, 0.0))
		segments.add_child(segment)


func _rule_summary(entry: Dictionary, overrides: Dictionary, wrap: bool) -> Container:
	var summary: Container = HFlowContainer.new() if wrap else Ui.vbox(7)
	var rules := Difficulty.effective_rules(entry, overrides)
	var options: Dictionary = Difficulty.catalog()["options"]
	var accent := Color(str(entry["accent"]))
	for key: String in Difficulty.RULES:
		var rule := Ui.hbox(6)
		rule.add_child(Ui.icon("icon_check.png", accent, 15))
		rule.add_child(Ui.label(str(Difficulty.RULES[key]), ComponentThemeScript.SRPG_CAPTION))
		rule.add_child(Ui.label(str(options[key][int(rules[key])]), ComponentThemeScript.SRPG_TEXT))
		summary.add_child(rule)
	return summary


func make_confirmation(entry: Dictionary, overrides: Dictionary) -> Control:
	var body := Ui.vbox(10)
	body.add_child(Ui.label(str(entry["tagline"]), ComponentThemeScript.SRPG_TEXT, true))
	body.add_child(_rule_summary(entry, overrides, false))
	return body


func make_rule_editor() -> Control:
	var editor := Ui.vbox(12)
	editor.custom_minimum_size.x = 660
	var entry: Dictionary = _options[_selected_id]
	var effective := Difficulty.effective_rules(entry, _overrides)
	var choices: Dictionary = Difficulty.catalog()["options"]
	var buttons := {}
	for key: String in Difficulty.RULES:
		editor.add_child(Ui.label(Difficulty.RULES[key], ComponentThemeScript.SRPG_GOLD))
		var row := HFlowContainer.new()
		editor.add_child(row)
		var group := ButtonGroup.new()
		var controls: Array[Button] = []
		for index in choices[key].size():
			var button := Ui.button(str(choices[key][index]), "", ComponentThemeScript.SRPG_TAB)
			button.name = "Rule_%s_%d" % [key, index]
			button.add_theme_font_size_override("font_size", 15)
			button.toggle_mode = true
			button.button_group = group
			row.add_child(button)
			button.set_pressed_no_signal(int(effective[key]) == index)
			button.pressed.connect(_set_override.bind(key, index))
			controls.append(button)
		buttons[key] = controls
	editor.set_meta("rule_buttons", buttons)
	return editor


func reset_rule_editor(editor: Control) -> void:
	_overrides.clear()
	var defaults: Dictionary = _options[_selected_id]["rules"]
	var groups: Dictionary = editor.get_meta("rule_buttons")
	for key: String in groups:
		(groups[key][int(defaults[key])] as Button).set_pressed_no_signal(true)
	_sync_cards()
	_show_detail(_selected_id, true)


func _set_override(key: String, value: int) -> void:
	if value == int(_options[_selected_id]["rules"][key]):
		_overrides.erase(key)
	else:
		_overrides[key] = value
	_sync_cards()
	_show_detail(_selected_id, true)


func focus_first() -> void:
	if _card_nodes.has(_selected_id) and is_visible_in_tree():
		(_card_nodes[_selected_id].card as Button).grab_focus()
	else:
		super.focus_first()


func _request_confirmation() -> void:
	if not _confirm.disabled:
		emit_action("new_adventure.confirm", {"difficulty": _selected_id, "overrides": _overrides.duplicate()})


func _request_customization() -> void:
	if not _custom.disabled:
		emit_action("new_adventure.customize", {"difficulty": _selected_id})


func _on_card_input(event: InputEvent, card: Button) -> void:
	var direction := int(event.is_action_pressed("ui_right", true)) - int(event.is_action_pressed("ui_left", true))
	if direction != 0:
		card.accept_event()
		var idx := wrapi(_order.find(_selected_id) + direction, 0, _order.size())
		(_card_nodes[_order[idx]].card as Button).grab_focus()
	elif event.is_action_pressed("confirm") or event.is_action_pressed("ui_accept"):
		card.accept_event()
		_request_confirmation()
