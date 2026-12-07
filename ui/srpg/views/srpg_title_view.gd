## srpg_title_view.gd — 标题屏：左侧刀锋菜单与右侧双层旋转星盘
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")

var _menu: PixelVBox
var _circles: Array[SrpgMagicCircle] = []


func _init() -> void:
	super._init()
	screen_id = "title"
	var backdrop := Panel.new()
	backdrop.theme_type_variation = ComponentThemeScript.SRPG_DIALOG_BG
	backdrop.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(backdrop)
	var circle := Ui.magic_circle("magic_circle_01.png", Color(UIThemeScript.SRPG_DARK_GOLD, 0.48), ComponentThemeScript.SRPG_TITLE_CIRCLE, true)
	_add_title_circle(circle)
	var inner := Ui.magic_circle("magic_circle_02.png", Color(UIThemeScript.SRPG_LEY_BLUE, 0.36), ComponentThemeScript.SRPG_TITLE_CIRCLE, false)
	_add_title_circle(inner)
	var margin := PixelMargin.new()
	margin.set_margin_all(ComponentThemeScript.SRPG_SCREEN_MARGIN)
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(margin)
	var layout := Ui.hbox(ComponentThemeScript.SPACE_LG)
	margin.add_child(layout)
	_menu = Ui.vbox(ComponentThemeScript.SPACE_SM)
	_menu.name = "TitleMenu"
	_menu.custom_minimum_size.x = ComponentThemeScript.SRPG_TITLE_MENU_WIDTH
	_menu.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	layout.add_child(_menu)
	layout.add_child(Ui.spacer(false))


func _add_title_circle(circle: SrpgMagicCircle) -> void:
	add_child(circle)
	circle.set_anchors_preset(Control.PRESET_CENTER_RIGHT)
	circle.offset_left = -ComponentThemeScript.SRPG_TITLE_CIRCLE
	circle.offset_right = 0
	circle.offset_top = -ComponentThemeScript.SRPG_TITLE_CIRCLE / 2
	circle.offset_bottom = ComponentThemeScript.SRPG_TITLE_CIRCLE / 2
	_circles.append(circle)


func _rebuild() -> void:
	Ui.clear_children(_menu)
	for circle: SrpgMagicCircle in _circles:
		circle.reduce_motion = reduce_motion
	_menu.add_child(Ui.label(str(model.get("eyebrow", "A GOTHIC TACTICAL RPG")), ComponentThemeScript.SRPG_GOLD))
	_menu.add_child(Ui.label(str(model.get("title", "SRPG")), ComponentThemeScript.SRPG_DISPLAY, true))
	var subtitle := str(model.get("subtitle", "等待战役数据接入"))
	var profile: Dictionary = model.get("profile_summary", {})
	if not profile.is_empty():
		subtitle = "%s · 资金 %s · 完成 %s/%s" % [str(profile.get("name", "档案")), str(profile.get("gold", "—")), str(profile.get("completed_count", "—")), str(profile.get("level_count", "—"))]
	_menu.add_child(Ui.label(subtitle, ComponentThemeScript.SRPG_MUTED, true))
	_menu.add_child(Ui.divider())
	var start := Ui.button(str(model.get("start_text", "开始征程")), "icon_swords.png", ComponentThemeScript.SRPG_BLADE_BUTTON)
	start.name = "StartButton"
	start.disabled = not bool(model.get("can_start", true))
	start.pressed.connect(func() -> void: emit_action("title.start"))
	_menu.add_child(start)
	var continue_button := Ui.button(str(model.get("continue_text", "继续征程")), "icon_shield.png", ComponentThemeScript.SRPG_BLADE_BUTTON)
	var continue_level: Dictionary = model.get("continue_level", {})
	continue_button.name = "ContinueButton"
	continue_button.disabled = not bool(model.get("can_continue", continue_level.get("available", false)))
	continue_button.tooltip_text = "没有可继续的档案" if continue_button.disabled else "继续最近档案"
	continue_button.pressed.connect(func() -> void: emit_action("title.continue", {"save_id": str(model.get("save_id", ""))}))
	_menu.add_child(continue_button)
	var saves := Ui.button("读取存档", "icon_flags.png", ComponentThemeScript.SRPG_BLADE_BUTTON)
	saves.name = "TitleSavesButton"
	saves.pressed.connect(func() -> void: emit_action("title.saves"))
	_menu.add_child(saves)
	var studio := Ui.button("工作室项目", "icon_flags.png", ComponentThemeScript.SRPG_BLADE_BUTTON)
	studio.name = "TitleStudioProjectsButton"
	studio.pressed.connect(func() -> void: emit_action("studio.projects"))
	_menu.add_child(studio)
	var characters := Ui.button("角色图鉴", "icon_helmet.png", ComponentThemeScript.SRPG_BLADE_BUTTON)
	characters.name = "TitleCharactersButton"
	characters.pressed.connect(func() -> void: emit_action("title.characters"))
	_menu.add_child(characters)
	var settings := Ui.button("设置", "icon_settings.png", ComponentThemeScript.SRPG_BLADE_BUTTON)
	settings.name = "TitleSettingsButton"
	settings.pressed.connect(func() -> void: emit_action("title.settings"))
	_menu.add_child(settings)
	_menu.add_child(Ui.label(str(model.get("status_text", "存档与章节由会话系统提供")), ComponentThemeScript.SRPG_CAPTION, true))
