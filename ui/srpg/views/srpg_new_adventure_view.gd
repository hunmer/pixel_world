## 新冒险：选择难度并提交建档请求。
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")

var _cards: PixelHBox
var _create: SrpgButton
var _group := ButtonGroup.new()


func _init() -> void:
	super._init()
	screen_id = "new_adventure"
	var backdrop := Panel.new()
	backdrop.theme_type_variation = ComponentThemeScript.SRPG_PANEL_BG
	backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(Ui.full_rect(backdrop))
	var margin := Ui.campaign_page_margin()
	add_child(margin)
	var page := Ui.vbox(ComponentThemeScript.SPACE_LG)
	margin.add_child(page)
	var header := Ui.hbox()
	page.add_child(header)
	header.add_child(Ui.label("新的冒险", ComponentThemeScript.SRPG_DISPLAY))
	header.add_child(Ui.spacer(false))
	var back := Ui.button("返回", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	back.custom_minimum_size.x = 92
	back.pressed.connect(func() -> void: emit_action("new_adventure.back"))
	header.add_child(back)
	page.add_child(Ui.divider())
	_cards = Ui.hbox(ComponentThemeScript.SPACE_MD)
	_cards.name = "AdventureDifficultyCards"
	_cards.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(_cards)
	var footer := Ui.hbox()
	footer.alignment = BoxContainer.ALIGNMENT_END
	page.add_child(footer)
	_create = Ui.button("创建")
	_create.name = "CreateAdventureButton"
	_create.custom_minimum_size = Vector2(160, 52)
	_create.pressed.connect(_request_create)
	footer.add_child(_create)


func _rebuild() -> void:
	Ui.clear_children(_cards)
	_group = ButtonGroup.new()
	var default_id := str(model.get("default_difficulty", ""))
	var default_card: SrpgButton
	for option: Dictionary in model.get("difficulty_options", []):
		var id := str(option["id"])
		var caption := str(option["label"])
		var card := Ui.button("\n".join(caption.split("", false)), "", ComponentThemeScript.SRPG_DIFFICULTY_CARD)
		card.name = "Difficulty_" + id
		card.tooltip_text = caption
		card.set_meta("difficulty_id", id)
		card.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		card.toggle_mode = true
		card.button_group = _group
		_cards.add_child(card)
		if id == default_id or default_card == null:
			default_card = card
	if default_card != null:
		default_card.set_pressed_no_signal(true)
	_create.disabled = default_card == null or not bool(model.get("can_create", true))


func focus_first() -> void:
	var selected := _group.get_pressed_button()
	if selected != null:
		selected.call_deferred("grab_focus")
	else:
		super.focus_first()


func _request_create() -> void:
	var selected := _group.get_pressed_button()
	if selected != null and not _create.disabled:
		emit_action("new_adventure.create", {"difficulty": selected.get_meta("difficulty_id")})
