## srpg_dialogue_view.gd — 无框贴边对话与对视立绘；分支/推进只发请求
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")

var _left: TextureRect
var _right: TextureRect
var _dialog: PixelVBox


func _init() -> void:
	super._init()
	screen_id = "dialogue"
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	_left = Ui.portrait("", true, "left", false, Vector2(ComponentThemeScript.SRPG_DIALOG_PORTRAIT_WIDTH, ComponentThemeScript.SRPG_BUST_HEIGHT))
	_left.name = "DialogueLeftPortrait"
	_left.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_LEFT)
	_left.offset_left = ComponentThemeScript.SRPG_SCREEN_MARGIN
	_left.offset_right = ComponentThemeScript.SRPG_SCREEN_MARGIN + ComponentThemeScript.SRPG_DIALOG_PORTRAIT_WIDTH
	_left.offset_top = -ComponentThemeScript.SRPG_BUST_HEIGHT
	add_child(_left)
	_right = Ui.portrait("", true, "right", false, Vector2(ComponentThemeScript.SRPG_DIALOG_PORTRAIT_WIDTH, ComponentThemeScript.SRPG_BUST_HEIGHT))
	_right.name = "DialogueRightPortrait"
	_right.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_RIGHT)
	_right.offset_left = -ComponentThemeScript.SRPG_DIALOG_PORTRAIT_WIDTH - ComponentThemeScript.SRPG_SCREEN_MARGIN
	_right.offset_right = -ComponentThemeScript.SRPG_SCREEN_MARGIN
	_right.offset_top = -ComponentThemeScript.SRPG_BUST_HEIGHT
	add_child(_right)
	var margin := Ui.campaign_page_margin()
	margin.margin_bottom_v = 16
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(margin)
	var frame := Ui.frame(ComponentThemeScript.SRPG_DIALOG_PANEL, ComponentThemeScript.SRPG_DIALOG_BG, 24)
	frame.name = "DialoguePanel"
	frame.custom_minimum_size.y = ComponentThemeScript.SRPG_DIALOG_HEIGHT
	frame.size_flags_vertical = Control.SIZE_SHRINK_END
	frame.mouse_filter = Control.MOUSE_FILTER_PASS
	margin.add_child(frame)
	_dialog = frame.get_content_slot()


func _rebuild() -> void:
	var Assets = preload("res://ui/srpg/srpg_assets.gd")
	var left_value := str(model.get("left_portrait", ""))
	var right_value := str(model.get("right_portrait", ""))
	_left.texture = Assets.portrait(left_value, true)
	_right.texture = Assets.portrait(right_value, true)
	_left.flip_h = Assets.should_flip(left_value, "left")
	_right.flip_h = Assets.should_flip(right_value, "right")
	var active := str(model.get("active_side", "left"))
	_left.modulate.a = 1.0 if active == "left" else 0.42
	_right.modulate.a = 1.0 if active == "right" else 0.42
	Ui.clear_children(_dialog)
	var header := Ui.hbox()
	_dialog.add_child(header)
	var titles := Ui.vbox(2)
	titles.alignment = BoxContainer.ALIGNMENT_CENTER
	titles.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	header.add_child(titles)
	var chapter_title := Ui.label(str(model.get("chapter_title", "剧情")), ComponentThemeScript.SRPG_GOLD)
	chapter_title.add_theme_font_size_override("font_size", 13)
	chapter_title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	titles.add_child(chapter_title)
	var speaker := str(model.get("speaker", "未知"))
	var speaker_title := str(model.get("speaker_title", ""))
	if not speaker_title.is_empty():
		speaker += " · " + speaker_title
	var heading := Ui.label(speaker)
	heading.name = "DialogueHeading"
	heading.add_theme_font_size_override("font_size", 18)
	heading.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	titles.add_child(heading)
	var back := Ui.button("返回", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	back.custom_minimum_size.x = 76
	back.pressed.connect(func() -> void: emit_action("dialogue.back", {"chapter_id": str(model.get("chapter_id", ""))}))
	header.add_child(back)
	var text_scroll := Ui.scroll()
	text_scroll.name = "DialogueTextScroll"
	text_scroll.custom_minimum_size.y = 80
	text_scroll.focus_mode = Control.FOCUS_ALL
	_dialog.add_child(text_scroll)
	var body := Ui.vbox()
	body.mouse_filter = Control.MOUSE_FILTER_IGNORE
	body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	text_scroll.add_child(body)
	var text := Ui.label(str(model.get("text", model.get("placeholder_notice", "对话数据未接入"))), ComponentThemeScript.SRPG_TEXT, true)
	text.name = "DialogueText"
	text.add_theme_font_size_override("font_size", 14)
	body.add_child(text)
	var choices: Array = model.get("choices", [])
	if not choices.is_empty():
		var choice_row := HFlowContainer.new()
		body.add_child(choice_row)
		for value: Variant in choices:
			var choice: Dictionary = value if value is Dictionary else {"id": str(value), "label": str(value)}
			var choice_id := str(choice.get("id", ""))
			var button := Ui.button(str(choice.get("label", choice_id)), "", ComponentThemeScript.SRPG_PLAQUE_BUTTON)
			button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			button.disabled = not bool(choice.get("enabled", true))
			button.pressed.connect(func() -> void: emit_action("dialogue.choice", {"choice_id": choice_id}))
			choice_row.add_child(button)
	var controls := Ui.hbox()
	controls.name = "DialogueControls"
	_dialog.add_child(controls)
	controls.add_child(Ui.spacer(false))
	var advance := Ui.button("继续")
	advance.name = "DialogueAdvance"
	advance.custom_minimum_size.x = 120
	advance.disabled = not bool(model.get("can_advance", choices.is_empty()))
	advance.pressed.connect(func() -> void: emit_action("dialogue.advance", {"chapter_id": str(model.get("chapter_id", ""))}))
	controls.add_child(advance)
	var skip := Ui.button("跳过", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	skip.custom_minimum_size.x = 76
	skip.disabled = not bool(model.get("can_skip", false))
	skip.pressed.connect(func() -> void: emit_action("dialogue.skip", {"chapter_id": str(model.get("chapter_id", ""))}))
	controls.add_child(skip)
