## srpg_uikit_view.gd — 设置与 137 张原型素材/十色预览；设置只发 change，不写配置
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Assets = preload("res://ui/srpg/srpg_assets.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")

var _settings: PixelVBox
var _gallery: PixelGrid
var _filters: PixelHBox
var _filter: String = "all"


func _init() -> void:
	super._init()
	screen_id = "uikit"
	var margin := PixelMargin.new()
	margin.set_margin_all(ComponentThemeScript.SRPG_SCREEN_MARGIN)
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(margin)
	var page := Ui.vbox(ComponentThemeScript.SPACE_SM)
	margin.add_child(page)
	var header := Ui.hbox()
	page.add_child(header)
	header.add_child(Ui.label("SRPG UI Kit", ComponentThemeScript.SRPG_TITLE))
	header.add_child(Ui.spacer(false))
	var back := Ui.button("返回", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	back.pressed.connect(func() -> void: emit_action(str(model.get("back_action", "uikit.back"))))
	header.add_child(back)
	page.add_child(Ui.divider())
	var content := Ui.hbox(ComponentThemeScript.SPACE_MD)
	content.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(content)
	var settings_frame := Ui.frame()
	settings_frame.custom_minimum_size.x = ComponentThemeScript.SRPG_SIDEBAR_WIDTH
	settings_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(settings_frame)
	var settings_scroll := Ui.scroll()
	settings_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	settings_frame.get_content_slot().add_child(settings_scroll)
	_settings = Ui.vbox()
	_settings.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	settings_scroll.add_child(_settings)
	var gallery_frame := Ui.frame()
	gallery_frame.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	gallery_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(gallery_frame)
	_filters = Ui.hbox(ComponentThemeScript.SPACE_XS)
	gallery_frame.get_content_slot().add_child(_filters)
	var scroll := Ui.scroll()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	gallery_frame.get_content_slot().add_child(scroll)
	_gallery = Ui.grid(5)
	_gallery.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(_gallery)


func _rebuild() -> void:
	_rebuild_settings()
	_rebuild_filters()
	_rebuild_gallery()


func _rebuild_settings() -> void:
	Ui.clear_children(_settings)
	_settings.add_child(Ui.label("设置", ComponentThemeScript.SRPG_GOLD))
	var settings: Array = model.get("settings", [])
	if settings.is_empty():
		_settings.add_child(Ui.placeholder(str(model.get("placeholder_notice", "设置项由会话系统提供"))))
	for value: Variant in settings:
		if not value is Dictionary:
			continue
		var entry: Dictionary = value
		var setting_id := str(entry.get("id", ""))
		var kind := str(entry.get("kind", entry.get("type", "bool")))
		var enabled := bool(model.get("can_change", false)) and bool(entry.get("enabled", true))
		if kind == "bool":
			var check := PixelCheckButton.new()
			check.text = str(entry.get("label", setting_id))
			check.button_pressed = bool(entry.get("value", false))
			check.disabled = not enabled
			check.toggled.connect(func(pressed: bool) -> void: emit_action("settings.change", {"setting_id": setting_id, "value": pressed}))
			_settings.add_child(check)
		elif kind == "option":
			_settings.add_child(Ui.label(str(entry.get("label", setting_id)), ComponentThemeScript.SRPG_TEXT))
			var option := PixelOptionButton.new()
			option.disabled = not enabled
			var options: Array = entry.get("options", [])
			var ids: Array = []
			var selected := 0
			for index: int in options.size():
				var item: Dictionary = options[index] if options[index] is Dictionary else {"id": str(options[index]), "label": str(options[index])}
				ids.append(item.get("id", ""))
				option.add_item(str(item.get("label", item.get("id", ""))), index)
				if item.get("id") == entry.get("value"):
					selected = index
			if not options.is_empty():
				option.select(selected)
			option.item_selected.connect(func(index: int) -> void:
				if index >= 0 and index < ids.size():
					emit_action("settings.change", {"setting_id": setting_id, "value": ids[index]})
			)
			_settings.add_child(option)
		else:
			_settings.add_child(Ui.label(str(entry.get("label", setting_id)), ComponentThemeScript.SRPG_TEXT))
			var slider := PixelSlider.new()
			slider.min_value = float(entry.get("min", 0.0))
			slider.max_value = float(entry.get("max", 1.0))
			slider.step = float(entry.get("step", 0.01))
			slider.value = float(entry.get("value", 0.0))
			slider.editable = enabled
			slider.value_changed.connect(func(number: float) -> void: emit_action("settings.change", {"setting_id": setting_id, "value": number}))
			_settings.add_child(slider)
	_settings.add_child(Ui.divider())
	_settings.add_child(Ui.label("哥特十色", ComponentThemeScript.SRPG_GOLD))
	var palette := Ui.grid(2)
	_settings.add_child(palette)
	var colors: Dictionary = {
		"铁灰": UIThemeScript.SRPG_IRON_GRAY, "深墨": UIThemeScript.SRPG_DEEP_INK,
		"暗金": UIThemeScript.SRPG_DARK_GOLD, "魔导蓝": UIThemeScript.SRPG_LEY_BLUE,
		"血红": UIThemeScript.SRPG_BLOOD_RED, "秘法紫": UIThemeScript.SRPG_VIOLET,
		"翡翠": UIThemeScript.SRPG_EMERALD, "余烬橙": UIThemeScript.SRPG_EMBER,
		"羊皮纸": UIThemeScript.SRPG_PARCHMENT, "骨白": UIThemeScript.SRPG_BONE,
	}
	for color_name: String in colors:
		palette.add_child(Ui.label(color_name, ComponentThemeScript.SRPG_CAPTION))
		var swatch := ColorRect.new()
		swatch.color = colors[color_name]
		swatch.custom_minimum_size = Vector2(ComponentThemeScript.SRPG_ICON_LARGE, ComponentThemeScript.SRPG_ICON_SIZE)
		palette.add_child(swatch)


func _rebuild_filters() -> void:
	Ui.clear_children(_filters)
	for entry: Dictionary in [{"id": "all", "label": "全部"}, {"id": "frame", "label": "框架"}, {"id": "button", "label": "按钮"}, {"id": "icon", "label": "图标"}, {"id": "ring", "label": "环"}, {"id": "portrait", "label": "立绘"}]:
		var id := str(entry["id"])
		var button := Ui.button(str(entry["label"]), "", ComponentThemeScript.SRPG_PLAQUE_BUTTON if id == _filter else ComponentThemeScript.SRPG_TAB)
		button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		button.pressed.connect(func() -> void:
			_filter = id
			_rebuild_filters()
			_rebuild_gallery()
		)
		_filters.add_child(button)


func _rebuild_gallery() -> void:
	Ui.clear_children(_gallery)
	var files: Array = []
	if _filter == "portrait":
		files = model.get("portraits", _portrait_names())
	else:
		var all_assets: Array = model.get("assets", Assets.list_ui_assets())
		for value: Variant in all_assets:
			var file_name := str(value).get_file()
			if _filter == "all" or file_name.begins_with(_filter + "_"):
				files.append(file_name)
	if files.is_empty():
		_gallery.add_child(Ui.placeholder("暂无素材"))
	for value: Variant in files:
		var file_name := str(value).get_file()
		var tile := Ui.vbox(ComponentThemeScript.SPACE_XS)
		tile.custom_minimum_size = Vector2.ONE * ComponentThemeScript.SRPG_ASSET_TILE
		_gallery.add_child(tile)
		var texture: Texture2D
		if _filter == "portrait":
			texture = Assets.portrait(file_name, false)
		else:
			texture = Assets.ui_texture(file_name)
		var preview := TextureRect.new()
		preview.texture = texture
		preview.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		preview.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		preview.custom_minimum_size = Vector2.ONE * (ComponentThemeScript.SRPG_ASSET_TILE - ComponentThemeScript.SPACE_MD)
		preview.self_modulate = UIThemeScript.SRPG_BONE if _filter != "portrait" else Color.WHITE
		preview.mouse_filter = Control.MOUSE_FILTER_IGNORE
		tile.add_child(preview)
		var caption := Ui.label(file_name, ComponentThemeScript.SRPG_CAPTION, true)
		caption.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		tile.add_child(caption)


func _portrait_names() -> Array[String]:
	var names: Array[String] = []
	for file_name: String in DirAccess.get_files_at(Assets.PORTRAIT_DIR):
		if file_name.ends_with("_head.png"):
			names.append(file_name)
	names.sort()
	return names
