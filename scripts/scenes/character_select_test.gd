## 角色选择测试台：按登记表浏览立绘、职业路线与语音。
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Palette = preload("res://scripts/ui/ui_theme.gd")
const ART_PATH := "res://assets/character_art_registry.json"
const VOICE_LABELS := {
	"attack": "攻击", "hurt": "受击", "confused": "疑惑",
	"laugh": "笑声", "shy": "害羞", "cry": "哭泣", "panic": "惊慌",
}
const FRONT_REGION := Rect2(0.035, 0.0, 0.365, 1.0)
const HEAD_REGION := Rect2(0.135, 0.0, 0.155, 0.276)

var _characters := {}
var _artwork := {}
var _voices := {}
var _selected_id := ""
var _buttons := {}
var _group := ButtonGroup.new()
var _grid: PixelGrid
var _selected_name: Label
var _route: Label
var _asset_name: Label
var _asset_info: Label
var _portrait: TextureRect
var _full_sheet: Button
var _voice_options: OptionButton
var _voice_line: Label
var _play_voice: Button
var _audio: AudioStreamPlayer


func _ready() -> void:
	var registry := _read_registry(ART_PATH)
	_characters = _as_dict(registry.get("characters"))
	var companion := str(_as_dict(registry.get("meta")).get("companion", ""))
	_voices = _as_dict(_read_registry(companion).get("characters"))
	_build_page()
	for id: String in _characters:
		_add_character(id)
	if _buttons.is_empty():
		_selected_name.text = "暂无已登记角色"
		_asset_info.text = "请检查角色美术登记表。"
		_full_sheet.disabled = true
		_play_voice.disabled = true
		_voice_options.disabled = true
		return
	var first: String = _buttons.keys()[0]
	select_character(first)
	(_buttons[first] as Button).grab_focus.call_deferred()


func _build_page() -> void:
	var page := Ui.menu_page(self, "角色选择", "CHARACTER SELECT", Palette.SRPG_LEY_BLUE)
	var content := Ui.hbox(18)
	content.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(content)
	_build_roster(content)
	_build_figure(content)
	_build_details(content)
	var footer := Ui.hbox()
	page.add_child(footer)
	var back := Ui.button("返回主菜单", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	back.pressed.connect(_return_to_menu)
	footer.add_child(back)
	footer.add_child(Ui.spacer(false))
	footer.add_child(Ui.label("方向键切换角色  ·  Esc 返回", ComponentThemeScript.SRPG_CAPTION))
	_audio = AudioStreamPlayer.new()
	_audio.bus = &"Effects"
	add_child(_audio)


func _build_roster(content: Container) -> void:
	var panel := Ui.frame()
	panel.custom_minimum_size.x = 298
	content.add_child(panel)
	var body := panel.get_content_slot()
	var label := Ui.label("已登记角色  %d" % _characters.size(), ComponentThemeScript.SRPG_GOLD)
	label.name = "RegisteredCharacterCount"
	body.add_child(label)
	_selected_name = Ui.label("", ComponentThemeScript.SRPG_TITLE, true)
	_selected_name.name = "SelectedCharacterName"
	body.add_child(_selected_name)
	body.add_child(Ui.divider("divider_03.png"))
	var scroll := Ui.scroll()
	scroll.follow_focus = true
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	body.add_child(scroll)
	_grid = Ui.grid(4)
	_grid.name = "RegisteredCharacterGrid"
	_grid.h_gap = 5
	_grid.v_gap = 8
	scroll.add_child(_grid)


func _build_figure(content: Container) -> void:
	var panel := Ui.frame()
	panel.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	content.add_child(panel)
	var body := panel.get_content_slot()
	_portrait = Ui.icon("", Color.WHITE, 0)
	_portrait.name = "CharacterArtwork"
	_portrait.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_portrait.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
	body.add_child(_portrait)
	var footer := Ui.hbox()
	footer.alignment = BoxContainer.ALIGNMENT_CENTER
	body.add_child(footer)
	_full_sheet = Ui.button("查看三视图", "", ComponentThemeScript.SRPG_TAB)
	_full_sheet.name = "CharacterArtworkMode"
	_full_sheet.toggle_mode = true
	_full_sheet.toggled.connect(_update_figure)
	footer.add_child(_full_sheet)


func _build_details(content: Container) -> void:
	var panel := Ui.frame()
	panel.custom_minimum_size.x = 274
	content.add_child(panel)
	var scroll := Ui.scroll()
	scroll.follow_focus = true
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	panel.get_content_slot().add_child(scroll)
	var body := Ui.vbox(10)
	body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(body)
	var role := _section(body, "职业路线", "icon_helmet.png")
	_route = Ui.label("", ComponentThemeScript.SRPG_TITLE, true)
	role.add_child(_route)
	var art := _section(body, "美术登记", "icon_crystal.png")
	_asset_name = Ui.label("", ComponentThemeScript.SRPG_TEXT, true)
	_asset_name.name = "CharacterRegistryId"
	art.add_child(_asset_name)
	_asset_info = Ui.label("", ComponentThemeScript.SRPG_CAPTION, true)
	art.add_child(_asset_info)
	var voice := _section(body, "语音试听", "icon_swords.png")
	_voice_options = OptionButton.new()
	_voice_options.name = "CharacterVoiceOptions"
	_voice_options.item_selected.connect(_update_voice_line)
	voice.add_child(_voice_options)
	_voice_line = Ui.label("", ComponentThemeScript.SRPG_TEXT, true)
	voice.add_child(_voice_line)
	_play_voice = Ui.button("播放语音", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	_play_voice.name = "PlayCharacterVoice"
	_play_voice.pressed.connect(_play_selected_voice)
	voice.add_child(_play_voice)


func _section(parent: Container, title: String, icon: String) -> PixelVBox:
	var card := Ui.info_card(Color(Palette.SRPG_DARK_GOLD, 0.35), 2, 10)
	parent.add_child(card)
	var box := Ui.vbox(6)
	card.add_child(box)
	var header := Ui.hbox()
	box.add_child(header)
	header.add_child(Ui.icon(icon, Palette.SRPG_DARK_GOLD, 20))
	header.add_child(Ui.label(title, ComponentThemeScript.SRPG_GOLD))
	return box


func _add_character(id: String) -> void:
	var entry := _as_dict(_characters[id])
	var display_name := str(entry.get("name_cn", id))
	var texture := _load_artwork(str(entry.get("turnaround", "")))
	_artwork[id] = texture
	var card := Ui.button("", "", ComponentThemeScript.SRPG_ROSTER_ROW)
	card.name = "Character_" + id
	card.custom_minimum_size = Vector2(60, 82)
	card.clip_contents = true
	card.tooltip_text = display_name
	card.toggle_mode = true
	card.button_group = _group
	card.pressed.connect(select_character.bind(id))
	card.focus_entered.connect(select_character.bind(id))
	_grid.add_child(card)
	_buttons[id] = card
	var margin := PixelMargin.new()
	margin.set_margin_all(4)
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	card.add_child(Ui.full_rect(margin))
	var box := Ui.vbox(2)
	box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_child(box)
	var thumbnail := Ui.icon("icon_helmet.png", Palette.SRPG_PARCHMENT, 0)
	if texture != null:
		thumbnail.texture = _crop(texture, HEAD_REGION)
		thumbnail.self_modulate = Color.WHITE
	thumbnail.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
	thumbnail.size_flags_vertical = Control.SIZE_EXPAND_FILL
	box.add_child(thumbnail)
	var label := Ui.label(display_name, ComponentThemeScript.SRPG_CAPTION)
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	box.add_child(label)


func select_character(id: String) -> void:
	if not _buttons.has(id) or id == _selected_id:
		return
	_selected_id = id
	(_buttons[id] as Button).set_pressed_no_signal(true)
	var entry := _as_dict(_characters[id])
	var voice := _as_dict(_voices.get(id))
	_selected_name.text = str(entry.get("name_cn", id))
	var voice_name := str(voice.get("name_cn", ""))
	var route := voice_name.get_slice("（", 1).trim_suffix("）")
	_route.text = route if not route.is_empty() else "暂无职业路线"
	_asset_name.text = id
	var texture: Texture2D = _artwork[id]
	_asset_info.text = "%d × %d  ·  正面 / 侧面 / 背面" % [texture.get_width(), texture.get_height()] if texture != null else "立绘资源不可用"
	_full_sheet.disabled = texture == null
	_update_figure(_full_sheet.button_pressed)
	_set_voice_options(voice)


func _update_figure(full: bool) -> void:
	var texture: Texture2D = _artwork.get(_selected_id)
	_portrait.texture = _crop(texture, FRONT_REGION) if texture != null and not full else texture
	_full_sheet.text = "查看正面" if full else "查看三视图"


func _set_voice_options(voice: Dictionary) -> void:
	_audio.stop()
	_audio.stream = null
	_voice_options.clear()
	_add_voice("声线样本", {"path": voice.get("sample", "")})
	var clips := _as_dict(voice.get("voices"))
	for id: String in clips:
		_add_voice(str(VOICE_LABELS.get(id, id)), _as_dict(clips[id]))
	var available := _voice_options.item_count > 0
	_voice_options.disabled = not available
	_play_voice.disabled = not available
	if available:
		_voice_options.select(0)
		_update_voice_line(0)
	else:
		_voice_line.text = "暂无可播放语音"


func _add_voice(title: String, clip: Dictionary) -> void:
	var path := str(clip.get("path", ""))
	if not path.is_empty() and ResourceLoader.exists(path, "AudioStream"):
		_voice_options.add_item(title)
		_voice_options.set_item_metadata(_voice_options.item_count - 1, clip)


func _update_voice_line(index: int) -> void:
	var clip: Dictionary = _voice_options.get_item_metadata(index)
	_voice_line.text = str(clip.get("line_ja", "日语声线样本"))


func _play_selected_voice() -> void:
	if _voice_options.selected < 0:
		return
	var clip: Dictionary = _voice_options.get_selected_metadata()
	_audio.stream = load(str(clip["path"])) as AudioStream
	if _audio.stream != null:
		_audio.play()


func _return_to_menu() -> void:
	get_tree().change_scene_to_file("res://scenes/Campaign.tscn")


func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		_return_to_menu()


static func _read_registry(path: String) -> Dictionary:
	if path.is_empty() or not FileAccess.file_exists(path):
		return {}
	return _as_dict(JSON.parse_string(FileAccess.get_file_as_string(path)))


static func _as_dict(value: Variant) -> Dictionary:
	return value if value is Dictionary else {}


static func _load_artwork(path: String) -> Texture2D:
	if not path.is_empty() and ResourceLoader.exists(path, "Texture2D"):
		return load(path) as Texture2D
	return null


static func _crop(texture: Texture2D, normalized: Rect2) -> AtlasTexture:
	var atlas := AtlasTexture.new()
	atlas.atlas = texture
	atlas.region = Rect2(normalized.position * texture.get_size(), normalized.size * texture.get_size())
	atlas.filter_clip = true
	return atlas
