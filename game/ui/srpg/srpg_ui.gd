## srpg_ui.gd — SRPG 视图共享的 Pixel* 装配工厂；不在业务层创建样式
class_name SrpgUi
extends RefCounted

const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const Assets = preload("res://ui/srpg/srpg_assets.gd")
const ButtonScript = preload("res://ui/srpg/srpg_button.gd")
const ProgressScript = preload("res://ui/srpg/srpg_progress_bar.gd")
const FrameScript = preload("res://ui/srpg/srpg_frame.gd")
const CircleScript = preload("res://ui/srpg/srpg_magic_circle.gd")
const PortraitShader = preload("res://ui/srpg/srpg_portrait.gdshader")

static func campaign_page_margin() -> PixelMargin:
	var margin := PixelMargin.new()
	var font := SystemFont.new()
	font.font_names = ["Noto Serif SC", "Songti SC", "STSong", "SimSun"]
	margin.theme = Theme.new()
	margin.theme.default_font = font
	margin.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
	full_rect(margin)
	return margin


static func menu_page(parent: Control, title: String, subtitle: String, tint: Color) -> PixelVBox:
	var backdrop := Panel.new()
	backdrop.theme_type_variation = ComponentThemeScript.SRPG_DIALOG_BG
	backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(full_rect(backdrop))
	var astrolabe := icon("magic_circle_05.png", Color(tint, 0.10), 0)
	parent.add_child(full_rect(astrolabe))
	for edge in ["tl", "tr", "bl", "br"]:
		corner(parent, edge, tint)
	var margin := campaign_page_margin()
	margin.set_margin_all(ComponentThemeScript.SRPG_SCREEN_MARGIN)
	parent.add_child(margin)
	var page := vbox(ComponentThemeScript.SPACE_MD)
	margin.add_child(page)
	var header := hbox()
	header.add_child(label(title, ComponentThemeScript.SRPG_DISPLAY))
	header.add_child(label(subtitle, ComponentThemeScript.SRPG_GOLD))
	page.add_child(header)
	page.add_child(divider("divider_04.png", tint))
	return page


static func full_rect(control: Control) -> Control:
	control.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	return control


static func vbox(gap: int = ComponentThemeScript.SPACE_SM) -> PixelVBox:
	var box := PixelVBox.new()
	box.gap = gap
	return box


static func hbox(gap: int = ComponentThemeScript.SPACE_SM) -> PixelHBox:
	var box := PixelHBox.new()
	box.gap = gap
	return box


static func grid(columns: int = 2) -> PixelGrid:
	var grid := PixelGrid.new()
	grid.columns = maxi(1, columns)
	grid.h_gap = ComponentThemeScript.SPACE_SM
	grid.v_gap = ComponentThemeScript.SPACE_SM
	return grid


static func scroll() -> PixelScroll:
	return PixelScroll.new()


static func info_card(border: Color, accent_width: int = 1, padding: int = 8) -> PanelContainer:
	var card := PanelContainer.new()
	var style := UIThemeScript.flat_style(Color(UIThemeScript.SRPG_DEEP_INK, 0.72), border, 1, 0, float(padding))
	style.border_width_left = accent_width
	card.add_theme_stylebox_override("panel", style)
	return card


static func label(
	text_value: String, variation: StringName = ComponentThemeScript.SRPG_TEXT, wrap: bool = false
) -> Label:
	var label := Label.new()
	label.text = text_value
	label.theme_type_variation = variation
	label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	if wrap:
		label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	return label


static func button(
	text_value: String, icon_file: Variant = "", skin: StringName = ComponentThemeScript.SRPG_PLAQUE_BUTTON
) -> SrpgButton:
	var button: SrpgButton = ButtonScript.new()
	button.text = text_value
	button.skin = skin
	button.theme_type_variation = skin
	button.custom_minimum_size.y = (
		ComponentThemeScript.SRPG_BLADE_HEIGHT if skin == ComponentThemeScript.SRPG_BLADE_BUTTON
		else ComponentThemeScript.SRPG_PLAQUE_HEIGHT
	)
	button.alignment = HORIZONTAL_ALIGNMENT_LEFT if skin == ComponentThemeScript.SRPG_BLADE_BUTTON else HORIZONTAL_ALIGNMENT_CENTER
	if icon_file is Texture2D:
		button.icon = icon_file
	elif icon_file is String and not icon_file.is_empty():
		button.icon = Assets.ui_texture(icon_file)
	return button


static func icon(
	file_or_path: String, tint: Color = UIThemeScript.SRPG_DARK_GOLD,
	icon_size: int = ComponentThemeScript.SRPG_ICON_SIZE
) -> TextureRect:
	var rect := TextureRect.new()
	rect.texture = Assets.ui_texture(file_or_path)
	rect.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	rect.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	rect.custom_minimum_size = Vector2(icon_size, icon_size)
	rect.self_modulate = tint
	rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return rect


static func divider(file_name: String = "divider_01.png", tint: Color = UIThemeScript.SRPG_DARK_GOLD) -> TextureRect:
	var rect := icon(file_name, tint, ComponentThemeScript.SRPG_DIVIDER_HEIGHT)
	rect.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	rect.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	return rect


static func progress(
	current: float, maximum: float, skin: StringName = ComponentThemeScript.SRPG_HP_BAR,
	height: int = ComponentThemeScript.SPACE_SM
) -> SrpgProgressBar:
	var bar: SrpgProgressBar = ProgressScript.new()
	bar.skin = skin
	bar.theme_type_variation = skin
	bar.max_value = maxf(maximum, 1.0)
	bar.value = clampf(current, 0.0, bar.max_value)
	bar.show_percentage = false
	bar.custom_minimum_size.y = height
	bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return bar


static func frame(
	variation: StringName = ComponentThemeScript.SRPG_PANEL,
	background: StringName = ComponentThemeScript.SRPG_PANEL_BG,
	margin: int = ComponentThemeScript.SPACE_MD
) -> SrpgFrame:
	var frame: SrpgFrame = FrameScript.new()
	frame.panel_variation = variation
	frame.background_variation = background
	frame.content_margin = margin
	frame.refresh_skin()
	return frame


static func portrait(
	value: String, bust: bool, side: String = "left", circular: bool = false,
	portrait_size: Vector2 = Vector2.ZERO
) -> TextureRect:
	var rect := TextureRect.new()
	rect.texture = Assets.portrait(value, bust)
	rect.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	rect.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED if not bust else TextureRect.STRETCH_KEEP_ASPECT_COVERED
	rect.flip_h = Assets.should_flip(value, side)
	rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	if portrait_size != Vector2.ZERO:
		rect.custom_minimum_size = portrait_size
		rect.size = portrait_size
	if circular:
		var material := ShaderMaterial.new()
		material.shader = PortraitShader
		rect.material = material
	return rect


static func magic_circle(
	file_name: String, tint: Color, diameter: int, clockwise: bool = true
) -> SrpgMagicCircle:
	var circle: SrpgMagicCircle = CircleScript.new()
	circle.texture = Assets.ui_texture(file_name)
	circle.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	circle.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	circle.custom_minimum_size = Vector2(diameter, diameter)
	circle.size = Vector2(diameter, diameter)
	circle.pivot_offset = Vector2(diameter, diameter) * 0.5
	circle.self_modulate = tint
	circle.clockwise = clockwise
	return circle


static func corner(
	parent: Control, corner_name: String, tint: Color = UIThemeScript.SRPG_DARK_GOLD, file_name := "corner_04.png"
) -> void:
	var rect := icon(file_name, tint, ComponentThemeScript.SRPG_CORNER_SIZE)
	parent.add_child(rect)
	rect.size = Vector2(ComponentThemeScript.SRPG_CORNER_SIZE, ComponentThemeScript.SRPG_CORNER_SIZE)
	match corner_name:
		"tr":
			rect.set_anchors_and_offsets_preset(Control.PRESET_TOP_RIGHT)
			rect.position.x -= ComponentThemeScript.SRPG_CORNER_SIZE
			rect.flip_h = true
			rect.flip_v = true
		"bl":
			rect.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_LEFT)
			rect.position.y -= ComponentThemeScript.SRPG_CORNER_SIZE
		"br":
			rect.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_RIGHT)
			rect.position -= Vector2(ComponentThemeScript.SRPG_CORNER_SIZE, ComponentThemeScript.SRPG_CORNER_SIZE)
			rect.flip_h = true
		_:
			rect.set_anchors_and_offsets_preset(Control.PRESET_TOP_LEFT)
			rect.flip_v = true


static func clear_children(node: Node) -> void:
	for child: Node in node.get_children():
		node.remove_child(child)
		child.queue_free()


static func spacer(vertical: bool = true) -> Control:
	var control := Control.new()
	control.mouse_filter = Control.MOUSE_FILTER_IGNORE
	if vertical:
		control.size_flags_vertical = Control.SIZE_EXPAND_FILL
	else:
		control.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return control


static func placeholder(text_value: String = "暂无数据 · 等待系统接入") -> Label:
	var label := label(text_value, ComponentThemeScript.SRPG_MUTED, true)
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return label
