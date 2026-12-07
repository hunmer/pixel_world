## 可滚动的 SRPG 对话框与左右立绘，推进和分支通过 action 回传。
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Assets = preload("res://ui/srpg/srpg_assets.gd")

var _stage: Control
var _left: TextureRect
var _right: TextureRect
var _title: Label
var _heading: Label
var _back: SrpgButton
var _text_scroll: PixelScroll
var _text: Label
var _choices: HFlowContainer
var _hint: Label
var _advance: SrpgButton
var _skip: SrpgButton


func _init() -> void:
	super._init()
	screen_id = "dialogue"
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	var margin := Ui.campaign_page_margin()
	margin.margin_bottom_v = 16
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(margin)
	var page := Ui.vbox(0)
	page.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_child(page)
	_stage = Control.new()
	_stage.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_stage.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(_stage)
	_left = Ui.portrait("", true)
	_left.name = "DialogueLeftPortrait"
	_left.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	_stage.add_child(_left)
	_right = Ui.portrait("", true, "right")
	_right.name = "DialogueRightPortrait"
	_right.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	_stage.add_child(_right)
	_stage.resized.connect(_layout_portraits)

	var frame := Ui.frame(ComponentThemeScript.SRPG_DIALOG_PANEL, ComponentThemeScript.SRPG_DIALOG_BG, 24)
	frame.name = "DialoguePanel"
	frame.custom_minimum_size.y = ComponentThemeScript.SRPG_DIALOG_HEIGHT
	frame.mouse_filter = Control.MOUSE_FILTER_PASS
	page.add_child(frame)
	var dialog := frame.get_content_slot()
	var header := Ui.hbox()
	dialog.add_child(header)
	var titles := Ui.vbox(2)
	titles.alignment = BoxContainer.ALIGNMENT_CENTER
	titles.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	header.add_child(titles)
	_title = Ui.label("", ComponentThemeScript.SRPG_GOLD)
	_title.add_theme_font_size_override("font_size", 13)
	_title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	titles.add_child(_title)
	_heading = Ui.label("")
	_heading.name = "DialogueHeading"
	_heading.add_theme_font_size_override("font_size", 18)
	_heading.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	titles.add_child(_heading)
	_back = Ui.button("返回", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	_back.custom_minimum_size.x = 76
	_back.pressed.connect(_request.bind("dialogue.back"))
	header.add_child(_back)

	_text_scroll = Ui.scroll()
	_text_scroll.name = "DialogueTextScroll"
	_text_scroll.custom_minimum_size.y = 80
	_text_scroll.focus_mode = Control.FOCUS_ALL
	_text_scroll.gui_input.connect(_on_text_input)
	dialog.add_child(_text_scroll)
	var body := Ui.vbox()
	body.mouse_filter = Control.MOUSE_FILTER_IGNORE
	body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_text_scroll.add_child(body)
	_text = Ui.label("", ComponentThemeScript.SRPG_TEXT, true)
	_text.name = "DialogueText"
	_text.add_theme_font_size_override("font_size", 14)
	body.add_child(_text)
	_choices = HFlowContainer.new()
	_choices.mouse_filter = Control.MOUSE_FILTER_IGNORE
	body.add_child(_choices)

	var controls := Ui.hbox()
	controls.name = "DialogueControls"
	dialog.add_child(controls)
	_hint = Ui.label("", ComponentThemeScript.SRPG_CAPTION, true)
	_hint.name = "DialogueHint"
	_hint.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_hint.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	controls.add_child(_hint)
	_advance = Ui.button("继续")
	_advance.name = "DialogueAdvance"
	_advance.custom_minimum_size.x = 120
	_advance.pressed.connect(_request.bind("dialogue.advance"))
	controls.add_child(_advance)
	_skip = Ui.button("跳过", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	_skip.custom_minimum_size.x = 76
	_skip.pressed.connect(_request.bind("dialogue.skip"))
	controls.add_child(_skip)


func _layout_portraits() -> void:
	var width := maxf(0.0, minf((_stage.size.x - ComponentThemeScript.SPACE_MD) * 0.5, ComponentThemeScript.SRPG_DIALOG_PORTRAIT_WIDTH))
	var height := minf(_stage.size.y, ComponentThemeScript.SRPG_BUST_HEIGHT)
	_left.size = Vector2(width, height)
	_right.size = _left.size
	_left.position = Vector2(0.0, _stage.size.y - height)
	_right.position = Vector2(_stage.size.x - width, _left.position.y)


func _rebuild() -> void:
	var left_value := str(model.get("left_portrait", ""))
	var right_value := str(model.get("right_portrait", ""))
	# 自定义立绘：left_texture/right_texture 直接给 Texture2D（工作室对话立绘）；
	# 未提供时回退内置立绘解析（left_portrait 为内置素材名）。
	var left_texture: Variant = model.get("left_texture")
	var right_texture: Variant = model.get("right_texture")
	var left_is_texture := left_texture is Texture2D
	var right_is_texture := right_texture is Texture2D
	_left.texture = left_texture if left_is_texture else Assets.portrait(left_value, true)
	_right.texture = right_texture if right_is_texture else Assets.portrait(right_value, true)
	_left.flip_h = bool(model.get("left_flip_h", false if left_is_texture else Assets.should_flip(left_value, "left")))
	_right.flip_h = bool(model.get("right_flip_h", false if right_is_texture else Assets.should_flip(right_value, "right")))
	var active := str(model.get("active_side", "left"))
	_left.modulate.a = 1.0 if active == "left" else 0.42
	_right.modulate.a = 1.0 if active == "right" else 0.42
	_title.text = str(model.get("chapter_title", "剧情"))
	var speaker := str(model.get("speaker", "未知"))
	var speaker_title := str(model.get("speaker_title", ""))
	_heading.text = speaker if speaker_title.is_empty() else "%s · %s" % [speaker, speaker_title]
	var color: Variant = model.get("speaker_color")
	if color is Color:
		_heading.add_theme_color_override("font_color", color)
	else:
		_heading.remove_theme_color_override("font_color")
	_back.visible = bool(model.get("show_back", true))
	_text.text = str(model.get("text", model.get("placeholder_notice", "对话数据未接入")))
	set_text_reveal(int(model.get("visible_characters", -1)))
	_text_scroll.scroll_vertical = 0
	_hint.text = str(model.get("hint", ""))
	_advance.text = str(model.get("advance_text", "继续"))
	_skip.visible = bool(model.get("show_skip", true))
	_skip.disabled = not bool(model.get("can_skip", false))
	var choices: Array = model.get("choices", [])
	_advance.disabled = not bool(model.get("can_advance", choices.is_empty()))
	Ui.clear_children(_choices)
	_choices.visible = not choices.is_empty()
	for value: Variant in choices:
		var choice: Dictionary = value if value is Dictionary else {"id": str(value), "label": str(value)}
		var choice_id := str(choice.get("id", ""))
		var button := Ui.button(str(choice.get("label", choice_id)))
		button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		button.disabled = not bool(choice.get("enabled", true))
		button.pressed.connect(func() -> void: emit_action("dialogue.choice", {"choice_id": choice_id}))
		_choices.add_child(button)


func set_text_reveal(count: int) -> void:
	_text.visible_characters = count


func set_hint(text: String) -> void:
	_hint.text = text


func _request(action: String) -> void:
	emit_action(action, {"chapter_id": str(model.get("chapter_id", ""))})


func _on_text_input(event: InputEvent) -> void:
	if not bool(model.get("advance_on_text_click", false)):
		return
	if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT and event.device != InputEvent.DEVICE_ID_EMULATION:
		_text_scroll.accept_event()
		_request("dialogue.advance")
