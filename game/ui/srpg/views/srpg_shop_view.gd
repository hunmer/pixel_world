## 原型商店：店主、分类货架和横向商品详情。交易经 CampaignSession。
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Palette = preload("res://scripts/ui/ui_theme.gd")
const INK := Color("1a1a24")
const PARCHMENT := Color("f2ede0")
const CATEGORIES := {
	"items": ["道具", "ITEMS", "哦，你好呀。", "进来看看吧，旅人。药剂刚补过货。"],
	"weapons": ["武器", "WEAPONS", "哦，想找件趁手的兵器？", "想找件趁手的兵器？试试右边那几件。"],
	"repairs": ["维修", "REPAIR", "哪件武器需要维修？", "按缺损耐久收费，编号对应单位背包格。"],
	"forge": ["强化", "FORGE", "想强化哪一件？", "最高 +3。损坏武器请先维修。"],
	"relics": ["圣物", "RELICS", "圣物都是老物件了，价钱可谈。", "圣物都是老物件了，价钱可谈。"],
}

var _active_category := "items"
var _selected_id := ""
var _stock: Dictionary[String, Dictionary] = {}
var _rows: Dictionary[String, Button] = {}
var _tabs: Dictionary[String, Button] = {}
var _catalog: PixelVBox
var _scroll: PixelScroll
var _board_title: Label
var _funds: Label
var _bubble: Label
var _footer: Label
var _detail: HBoxContainer
var _buy: Button
var _sell: Button
var _back: Button
var _notice_timer: Timer
var _astrolabe: SrpgMagicCircle


func _init() -> void:
	super._init()
	screen_id = "shop"
	_build_backdrop()
	var margin := Ui.campaign_page_margin()
	margin.set_margin_all(40)
	margin.margin_top_v = 18
	margin.margin_bottom_v = 14
	add_child(margin)
	var page := Ui.vbox(12)
	margin.add_child(page)
	_build_header(page)
	var body := Ui.hbox(18)
	body.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(body)
	_build_keeper(body)
	_build_board(body)
	var inspector := Ui.frame(ComponentThemeScript.SRPG_SHOP_FRAME, ComponentThemeScript.SRPG_PANEL_BG, 12)
	inspector.name = "ShopDetails"
	inspector.custom_minimum_size.y = 112
	page.add_child(inspector)
	_detail = Ui.hbox(16)
	_detail.size_flags_vertical = Control.SIZE_EXPAND_FILL
	inspector.get_content_slot().add_child(_detail)
	var footer := Ui.hbox(10)
	page.add_child(footer)
	_footer = Ui.label("", ComponentThemeScript.SRPG_CAPTION, true)
	_footer.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	footer.add_child(_footer)
	for hint in [["↑↓", "选择"], ["←→", "分类"], ["A", "确认"], ["X", "卖出"], ["B", "返回"]]:
		_add_hint(footer, hint[0], hint[1])
	_notice_timer = Timer.new()
	_notice_timer.one_shot = true
	_notice_timer.wait_time = 1.8
	_notice_timer.timeout.connect(_update_greeting)
	add_child(_notice_timer)


func _build_backdrop() -> void:
	var gradient := Gradient.new()
	gradient.colors = PackedColorArray([Color("353039"), Color("20202c"), INK])
	gradient.offsets = PackedFloat32Array([0.0, 0.60, 1.0])
	var texture := GradientTexture2D.new()
	texture.gradient = gradient
	texture.fill = GradientTexture2D.FILL_RADIAL
	texture.fill_from = Vector2(0.28, 0.58)
	texture.fill_to = Vector2(0.95, 0.95)
	var background := TextureRect.new()
	background.texture = texture
	background.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	background.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(Ui.full_rect(background))
	_astrolabe = Ui.magic_circle("magic_circle_05.png", Color(Palette.SRPG_DARK_GOLD, 0.10), 620)
	_astrolabe.seconds_per_turn = 110.0
	add_child(_astrolabe)
	_astrolabe.set_anchors_and_offsets_preset(Control.PRESET_CENTER, Control.PRESET_MODE_KEEP_SIZE)
	_astrolabe.position -= _astrolabe.size / 2.0
	for edge in ["tl", "tr", "bl", "br"]:
		Ui.corner(self, edge, Palette.SRPG_DARK_GOLD, "corner_02.png")


func _build_header(page: Container) -> void:
	var header := Ui.hbox(14)
	page.add_child(header)
	header.add_child(Ui.label("杂货铺", ComponentThemeScript.SRPG_DISPLAY))
	var english := Ui.label("SHOP", ComponentThemeScript.SRPG_GOLD)
	english.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	header.add_child(english)
	header.add_child(Ui.spacer(false))
	var funds_panel := _parchment_panel(Palette.SRPG_PARCHMENT, 12)
	funds_panel.custom_minimum_size.x = 250
	funds_panel.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	header.add_child(funds_panel)
	var bar := Ui.hbox(12)
	funds_panel.add_child(bar)
	bar.add_child(Ui.icon("icon_trophy.png", Color("8d7138"), 22))
	var caption := Ui.label("资金  FUNDS", ComponentThemeScript.SRPG_CAPTION)
	caption.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	caption.add_theme_color_override("font_color", INK)
	bar.add_child(caption)
	bar.add_child(Ui.spacer(false))
	_funds = Ui.label("", ComponentThemeScript.SRPG_TITLE)
	_funds.name = "ShopFunds"
	_funds.add_theme_color_override("font_color", INK)
	bar.add_child(_funds)


func _build_keeper(body: Container) -> void:
	var column := Ui.vbox(4)
	column.custom_minimum_size.x = 258
	column.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	column.size_flags_stretch_ratio = 0.56
	body.add_child(column)
	var bubble := _parchment_panel(PARCHMENT, 12)
	bubble.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	bubble.custom_minimum_size = Vector2(228, 48)
	_bubble = Ui.label("", ComponentThemeScript.SRPG_TEXT, true)
	_bubble.name = "ShopFeedback"
	_bubble.add_theme_color_override("font_color", INK)
	bubble.add_child(_bubble)
	var tail := Polygon2D.new()
	tail.polygon = PackedVector2Array([Vector2.ZERO, Vector2(20, 0), Vector2(3, 12)])
	tail.color = PARCHMENT
	bubble.add_child(tail)
	bubble.resized.connect(func() -> void: tail.position = Vector2(38, bubble.size.y - 1))
	var figure := Control.new()
	figure.size_flags_vertical = Control.SIZE_EXPAND_FILL
	figure.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.add_child(figure)
	var keeper := Ui.portrait("hilde", true)
	keeper.name = "ShopKeeper"
	keeper.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	figure.add_child(Ui.full_rect(keeper))
	keeper.offset_top = -8
	keeper.offset_bottom = 24
	column.add_child(bubble)
	column.move_child(bubble, 0)
	bubble.z_index = 1
	var commands := Ui.vbox(4)
	commands.name = "ShopCommands"
	commands.custom_minimum_size.x = 226
	commands.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	column.add_child(commands)
	_buy = _command(commands, "ShopBuy", "购买  BUY", "icon_check.png", "shop.buy")
	_sell = _command(commands, "ShopSell", "卖出  SELL", "icon_crystal.png", "shop.sell")
	_back = _command(commands, "ShopBack", "离开  EXIT", "icon_close.png", "shop.back")


func _build_board(body: Container) -> void:
	var shelf := Ui.frame(ComponentThemeScript.SRPG_SHOP_FRAME, ComponentThemeScript.SRPG_PANEL_BG, 18)
	shelf.name = "ShopCatalog"
	shelf.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	shelf.size_flags_stretch_ratio = 1.44
	body.add_child(shelf)
	var content := shelf.get_content_slot()
	var header := Ui.hbox(10)
	content.add_child(header)
	header.add_child(Ui.icon("icon_mail.png", Palette.SRPG_DARK_GOLD, 26))
	_board_title = Ui.label("", ComponentThemeScript.SRPG_TITLE)
	header.add_child(_board_title)
	header.add_child(Ui.spacer(false))
	var owned := Ui.label("持有  OWNED", ComponentThemeScript.SRPG_CAPTION)
	owned.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	header.add_child(owned)
	content.add_child(Ui.divider("divider_02.png"))
	var tabs := Ui.hbox(8)
	tabs.name = "ShopTabs"
	content.add_child(tabs)
	var group := ButtonGroup.new()
	for category: String in CATEGORIES:
		var spec: Array = CATEGORIES[category]
		var tab := Ui.button(str(spec[0]), "", ComponentThemeScript.SRPG_TAB)
		tab.name = "ShopTab_" + category
		tab.custom_minimum_size.x = 78
		tab.toggle_mode = true
		tab.button_group = group
		tab.pressed.connect(_change_category.bind(category, false))
		tab.gui_input.connect(_on_navigation.bind(tab, false))
		tabs.add_child(tab)
		_tabs[category] = tab
	_scroll = Ui.scroll()
	_scroll.name = "ShopShelfScroll"
	content.add_child(_scroll)
	_catalog = Ui.vbox(4)
	_catalog.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_scroll.add_child(_catalog)


func _command(parent: Container, node_name: String, caption: String, icon: String, action: String) -> Button:
	var button := Ui.button(caption, icon, ComponentThemeScript.SRPG_BLADE_BUTTON)
	button.name = node_name
	button.custom_minimum_size.y = 39
	button.pressed.connect(_request.bind(action))
	button.gui_input.connect(_on_navigation.bind(button, false))
	parent.add_child(button)
	return button


func _parchment_panel(fill: Color, padding: int) -> PanelContainer:
	var panel := PanelContainer.new()
	panel.add_theme_stylebox_override("panel", Palette.flat_style(fill, Color("a68b53"), 1, 2, padding))
	return panel


func _add_hint(parent: Container, key: String, caption: String) -> void:
	var cap := PanelContainer.new()
	cap.custom_minimum_size = Vector2(24, 24)
	cap.add_theme_stylebox_override("panel", Palette.flat_style(PARCHMENT, PARCHMENT, 0, 12, 0))
	parent.add_child(cap)
	var glyph := Ui.label(key, ComponentThemeScript.SRPG_CAPTION)
	glyph.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	glyph.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	glyph.add_theme_color_override("font_color", INK)
	cap.add_child(glyph)
	var label := Ui.label(caption, ComponentThemeScript.SRPG_CAPTION)
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	parent.add_child(label)


func _rebuild() -> void:
	var focused := get_viewport().gui_get_focus_owner() if is_inside_tree() else null
	var focused_id := str(focused.get_meta("shop_item_id", "")) if focused != null else ""
	_funds.text = "%s G" % str(model.get("gold", "—"))
	_back.tooltip_text = str(model.get("back_text", "返回"))
	_astrolabe.reduce_motion = reduce_motion
	_stock.clear()
	for entry: Dictionary in model.get("stock", []):
		_stock[str(entry["id"])] = entry
	_rebuild_rows()
	if _rows.has(focused_id):
		_rows[focused_id].grab_focus()


func _rebuild_rows() -> void:
	var saved_scroll := _scroll.scroll_vertical
	Ui.clear_children(_catalog)
	_rows.clear()
	var group := ButtonGroup.new()
	for id: String in _stock:
		var entry := _stock[id]
		if str(entry.get("category", "items")) != _active_category:
			continue
		var row := _make_row(entry)
		row.toggle_mode = true
		row.button_group = group
		_catalog.add_child(row)
		_rows[id] = row
	if not _rows.has(_selected_id):
		_selected_id = str(_rows.keys().front()) if not _rows.is_empty() else ""
	if _rows.is_empty():
		_catalog.add_child(Ui.placeholder(str(model.get("error", {"repairs": "所有武器耐久已满", "forge": "暂无可强化武器"}.get(_active_category, "此分类暂无商品")))))
	_board_title.text = "货架 · %s" % CATEGORIES[_active_category][1]
	_tabs[_active_category].set_pressed_no_signal(true)
	var category: Array = CATEGORIES[_active_category]
	_footer.text = "%s暂未到货。" % category[0] if _rows.is_empty() and _active_category not in ["repairs", "forge"] else str(category[3])
	if _notice_timer.is_stopped():
		_update_greeting()
	_update_selection()
	_scroll.set_deferred("scroll_vertical", saved_scroll)


func _make_row(entry: Dictionary) -> Button:
	var id := str(entry["id"])
	var button := Ui.button("", "", ComponentThemeScript.SRPG_PICKER_ROW)
	button.name = "ShopItem_" + id
	button.set_meta("shop_item_id", id)
	button.tooltip_text = str(entry["name"]) + "\n" + str(entry.get("description", ""))
	button.custom_minimum_size.y = 48
	button.pressed.connect(_select.bind(id))
	button.focus_entered.connect(_select.bind(id))
	button.mouse_entered.connect(_select.bind(id))
	button.gui_input.connect(_on_navigation.bind(button, true))
	var margin := PixelMargin.new()
	margin.set_margin_all(8)
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	button.add_child(Ui.full_rect(margin))
	var line := Ui.hbox(10)
	line.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_child(line)
	var art := _item_icon(entry, 30)
	art.name = "ShopStockIcon"
	line.add_child(art)
	var title := _row_label(str(entry["name"]))
	title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	line.add_child(title)
	var dots := _row_label("····························", ComponentThemeScript.SRPG_MUTED)
	dots.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	dots.visible = _active_category not in ["weapons", "repairs", "forge"]
	dots.text_overrun_behavior = TextServer.OVERRUN_TRIM_CHAR
	line.add_child(dots)
	var sold_out := int(entry.get("remaining", -1)) == 0
	var price := _row_label("售罄" if sold_out else "%d G" % entry["price"], ComponentThemeScript.SRPG_MUTED if sold_out else ComponentThemeScript.SRPG_GOLD)
	price.custom_minimum_size.x = 70
	price.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	line.add_child(price)
	var owned := _row_label("持有  %d" % entry.get("owned", 0), ComponentThemeScript.SRPG_CAPTION)
	owned.custom_minimum_size.x = 68
	owned.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	line.add_child(owned)
	return button


func _row_label(caption: String, variation := ComponentThemeScript.SRPG_TEXT) -> Label:
	var label := Ui.label(caption, variation)
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	return label


func _item_icon(entry: Dictionary, extent: int) -> TextureRect:
	var art := Ui.icon("icon_potion.png", Palette.SRPG_DARK_GOLD, extent)
	if entry.get("icon") is Texture2D:
		art.texture = entry["icon"]
		art.self_modulate = Color.WHITE
		art.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	return art


func restore_trade_selection(id: String) -> void:
	if _rows.has(id):
		_select(id)
		_rows[id].grab_focus()


func _select(id: String) -> void:
	if id == _selected_id or not _rows.has(id):
		return
	_selected_id = id
	_update_selection()


func _update_selection() -> void:
	Ui.clear_children(_detail)
	var entry: Dictionary = _stock.get(_selected_id, {})
	_buy.text = {"repairs": "维修  REPAIR", "forge": "强化  FORGE"}.get(_active_category, "购买  BUY")
	_sell.visible = _active_category not in ["weapons", "repairs", "forge"]
	_buy.disabled = not bool(entry.get("can_buy", false))
	_sell.disabled = not bool(entry.get("can_sell", false))
	if entry.is_empty():
		_detail.add_child(Ui.placeholder("暂无商品详情"))
		return
	_rows[_selected_id].set_pressed_no_signal(true)
	var icon := _item_icon(entry, 52)
	icon.name = "ShopItemIcon"
	icon.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_detail.add_child(icon)
	var info := Ui.vbox(2)
	info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	info.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_detail.add_child(info)
	info.add_child(Ui.label(str(entry["name"]), ComponentThemeScript.SRPG_TITLE))
	var description := Ui.label(str(entry.get("description", "")), ComponentThemeScript.SRPG_MUTED, true)
	description.max_lines_visible = 2
	description.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	description.tooltip_text = description.text
	info.add_child(description)
	var limit := int(entry.get("remaining", -1))
	var status := str(entry.get("reason", ""))
	if limit > 0:
		status = ("本周期剩 %d 件" % limit) + (" · " + status if not status.is_empty() else "")
	if not status.is_empty():
		info.add_child(Ui.label(status, ComponentThemeScript.SRPG_CAPTION))
	_add_number({"repairs": "维修", "forge": "强化"}.get(_active_category, "买入"), "%d G" % entry["price"] if limit != 0 else "—")
	if _sell.visible:
		_add_number("卖出", "%d G" % entry.get("sell_price", 0) if bool(entry.get("can_sell", false)) else "—")
	_add_number("持有", str(entry.get("owned", 0)))


func _add_number(caption: String, value: String) -> void:
	var box := Ui.vbox(2)
	box.custom_minimum_size.x = 66
	box.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_detail.add_child(box)
	var number := Ui.label(value, ComponentThemeScript.SRPG_GOLD)
	number.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	box.add_child(number)
	var label := Ui.label(caption, ComponentThemeScript.SRPG_CAPTION)
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	box.add_child(label)


func _change_category(category: String, focus_rows: bool) -> void:
	if category == _active_category:
		return
	_active_category = category
	_selected_id = ""
	_scroll.scroll_vertical = 0
	_notice_timer.stop()
	_rebuild_rows()
	if focus_rows:
		focus_first()


func _on_navigation(event: InputEvent, source: Control, shelf_row: bool) -> void:
	var horizontal := int(event.is_action_pressed("ui_right", true)) - int(event.is_action_pressed("ui_left", true))
	var vertical := int(event.is_action_pressed("ui_down", true)) - int(event.is_action_pressed("ui_up", true))
	if horizontal != 0:
		source.accept_event()
		var categories := CATEGORIES.keys()
		_change_category(categories[wrapi(categories.find(_active_category) + horizontal, 0, categories.size())], true)
	elif vertical != 0 and not _rows.is_empty():
		source.accept_event()
		var ids := _rows.keys()
		var id: String = ids[wrapi(ids.find(_selected_id) + vertical, 0, ids.size())]
		_rows[id].grab_focus()
	elif shelf_row and (event.is_action_pressed("confirm") or event.is_action_pressed("ui_accept")):
		source.accept_event()
		_request("shop.buy")


func _unhandled_input(event: InputEvent) -> void:
	if not is_visible_in_tree():
		return
	var focus := get_viewport().gui_get_focus_owner()
	if focus != null and not is_ancestor_of(focus):
		return
	if event is InputEventJoypadButton and event.pressed and event.button_index == JOY_BUTTON_X:
		get_viewport().set_input_as_handled()
		_request("shop.sell")
	elif event is InputEventKey and event.pressed and not event.echo:
		match event.keycode:
			KEY_A:
				_request("shop.buy")
			KEY_X:
				_request("shop.sell")
			KEY_B:
				_request("shop.back")
			_:
				return
		get_viewport().set_input_as_handled()


func _request(action: String) -> void:
	if action == "shop.sell" and not _sell.visible:
		return
	emit_action(action, {"item_id": _selected_id})


func _update_greeting() -> void:
	_bubble.text = str(CATEGORIES[_active_category][2])
	_bubble.add_theme_color_override("font_color", INK)


func show_feedback(message: String, success: bool) -> void:
	_bubble.text = message
	_bubble.add_theme_color_override("font_color", INK if success else Color("872f36"))
	_notice_timer.start()
	if _buy.disabled and _rows.has(_selected_id):
		_rows[_selected_id].grab_focus()


func focus_first() -> void:
	var target: Button = _rows.get(_selected_id, _tabs[_active_category])
	if target.is_visible_in_tree():
		target.grab_focus()
