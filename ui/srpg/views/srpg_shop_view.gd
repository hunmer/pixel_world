## 营地商店的货架、商品详情与购买入口。
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Palette = preload("res://scripts/ui/ui_theme.gd")
const Assets = preload("res://ui/srpg/srpg_assets.gd")

var _catalog: PixelVBox
var _detail: PixelVBox
var _funds: Label
var _back: SrpgButton
var _buy: SrpgButton
var _availability: Label
var _feedback: Label
var _selected_id := ""
var _stock: Dictionary[String, Dictionary] = {}
var _row_buttons: Dictionary[String, SrpgButton] = {}


func _init() -> void:
	super._init()
	screen_id = "shop"
	var margin := Ui.campaign_page_margin()
	add_child(margin)
	var page := Ui.vbox(12)
	margin.add_child(page)
	var header := Ui.frame(ComponentThemeScript.SRPG_PREP_HEADER, ComponentThemeScript.SRPG_PANEL_BG, 16)
	header.custom_minimum_size.y = 78
	page.add_child(header)
	var heading := Ui.hbox(12)
	heading.size_flags_vertical = Control.SIZE_EXPAND_FILL
	header.get_content_slot().add_child(heading)
	heading.add_child(Ui.icon("icon_potion.png", Palette.SRPG_DARK_GOLD, 24))
	var title := Ui.label("营地商店", ComponentThemeScript.SRPG_TITLE)
	title.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	heading.add_child(title)
	heading.add_child(Ui.spacer(false))
	_funds = Ui.label("", ComponentThemeScript.SRPG_GOLD)
	_funds.name = "ShopFunds"
	_funds.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	heading.add_child(_funds)
	_back = Ui.button("返回", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	_back.custom_minimum_size.x = 120
	_back.pressed.connect(func() -> void: emit_action("shop.back"))
	heading.add_child(_back)

	var columns := Ui.hbox(16)
	columns.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(columns)
	var shelf := Ui.frame(ComponentThemeScript.SRPG_PREP_WORKBENCH, ComponentThemeScript.SRPG_PANEL_BG, 20)
	shelf.name = "ShopCatalog"
	shelf.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	columns.add_child(shelf)
	var shelf_content := shelf.get_content_slot()
	shelf_content.add_child(Ui.label("补给货架", ComponentThemeScript.SRPG_GOLD))
	shelf_content.add_child(Ui.divider("divider_02.png"))
	var catalog_scroll := Ui.scroll()
	shelf_content.add_child(catalog_scroll)
	_catalog = Ui.vbox()
	_catalog.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	catalog_scroll.add_child(_catalog)
	shelf_content.add_child(Ui.label("每新通关一关，限购额度刷新。", ComponentThemeScript.SRPG_CAPTION, true))

	var inspector := Ui.frame(ComponentThemeScript.SRPG_PREP_INSPECTOR, ComponentThemeScript.SRPG_PANEL_BG, 20)
	inspector.name = "ShopDetails"
	inspector.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	inspector.size_flags_stretch_ratio = 0.66
	columns.add_child(inspector)
	var inspector_content := inspector.get_content_slot()
	var detail_scroll := Ui.scroll()
	inspector_content.add_child(detail_scroll)
	_detail = Ui.vbox(12)
	_detail.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	detail_scroll.add_child(_detail)
	_availability = Ui.label("", ComponentThemeScript.SRPG_CAPTION, true)
	inspector_content.add_child(_availability)
	_feedback = Ui.label("", ComponentThemeScript.SRPG_TEXT, true)
	_feedback.name = "ShopFeedback"
	_feedback.hide()
	inspector_content.add_child(_feedback)
	_buy = Ui.button("购买")
	_buy.name = "ShopBuy"
	_buy.pressed.connect(func() -> void:
		if not _buy.disabled:
			emit_action("shop.buy", {"item_id": _selected_id})
	)
	inspector_content.add_child(_buy)


func _rebuild() -> void:
	var focused := get_viewport().gui_get_focus_owner() if is_inside_tree() else null
	var focused_id := str(focused.get_meta("shop_item_id", "")) if focused != null else ""
	_funds.text = "金币 %s" % str(model.get("gold", "—"))
	_back.text = str(model.get("back_text", "返回"))
	Ui.clear_children(_catalog)
	_stock.clear()
	_row_buttons.clear()
	var group := ButtonGroup.new()
	for entry: Dictionary in model.get("stock", []):
		var id := str(entry["id"])
		_stock[id] = entry
		var button := Ui.button("%s\n%d 金币 · %s" % [entry["name"], entry["price"], _stock_text(entry)], entry.get("icon"), ComponentThemeScript.SRPG_PICKER_ROW)
		button.name = "ShopItem_" + id
		button.set_meta("shop_item_id", id)
		button.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
		button.expand_icon = true
		button.icon_size = 36
		button.alignment = HORIZONTAL_ALIGNMENT_LEFT
		button.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		button.custom_minimum_size.y = 68
		button.toggle_mode = true
		button.button_group = group
		button.pressed.connect(_select.bind(id))
		_row_buttons[id] = button
		_catalog.add_child(button)
	if not _stock.has(_selected_id):
		_selected_id = str(_stock.keys().front()) if not _stock.is_empty() else ""
	if _stock.is_empty():
		var error := str(model.get("error", ""))
		_catalog.add_child(Ui.placeholder(error if not error.is_empty() else "货架为空"))
	else:
		_row_buttons[_selected_id].set_pressed_no_signal(true)
	_show_item()
	if _row_buttons.has(focused_id):
		_row_buttons[focused_id].grab_focus()


func _select(id: String) -> void:
	_selected_id = id
	_feedback.hide()
	_show_item()


func _show_item() -> void:
	Ui.clear_children(_detail)
	var entry: Dictionary = _stock.get(_selected_id, {})
	_buy.disabled = not bool(entry.get("can_buy", false))
	_availability.text = str(entry.get("reason", ""))
	_availability.visible = not _availability.text.is_empty()
	if entry.is_empty():
		_detail.add_child(Ui.placeholder("暂无商品详情"))
		return
	var art := Ui.icon("icon_potion.png", Palette.SRPG_DARK_GOLD, 80)
	art.name = "ShopItemIcon"
	if entry.get("icon") is Texture2D:
		art.texture = entry["icon"]
		art.self_modulate = Color.WHITE
		art.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	_detail.add_child(art)
	var heading := Ui.label(str(entry["name"]), ComponentThemeScript.SRPG_TITLE, true)
	heading.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_detail.add_child(heading)
	_detail.add_child(Ui.divider("divider_08.png"))
	_detail.add_child(Ui.label(str(entry.get("description", "")), ComponentThemeScript.SRPG_TEXT, true))
	var card := Ui.info_card(Color(Palette.SRPG_PARCHMENT, 0.20))
	_detail.add_child(card)
	var facts := Ui.vbox()
	card.add_child(facts)
	facts.add_child(Ui.label("售价 %d 金币" % int(entry["price"]), ComponentThemeScript.SRPG_GOLD))
	facts.add_child(Ui.label(_stock_text(entry)))
	facts.add_child(Ui.label("库存持有 %d" % int(entry.get("owned", 0)), ComponentThemeScript.SRPG_CAPTION))


func _stock_text(entry: Dictionary) -> String:
	var remaining := int(entry["remaining"])
	return "不限购" if remaining < 0 else "本周期剩 %d 件" % remaining


func show_feedback(message: String, success: bool) -> void:
	_feedback.text = message
	_feedback.theme_type_variation = ComponentThemeScript.SRPG_GREEN if success else ComponentThemeScript.SRPG_RED
	_feedback.show()
	if _buy.disabled and _row_buttons.has(_selected_id):
		_row_buttons[_selected_id].grab_focus()


func focus_first() -> void:
	_feedback.hide()
	var target: Button = _row_buttons.get(_selected_id, _back)
	if target.is_visible_in_tree():
		target.grab_focus()
