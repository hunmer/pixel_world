## component_theme.gd — 组件库集中 Theme 工厂：设计 token / 按钮语义变体 / TabContainer / 卡片面
##
## 设计 token（SPACE_*/CORNER_*/FONT_*/…_MARGIN_*）是 ui/ 组件库与容器组件的
## 唯一取值来源，详见根目录 DESIGN.md；复用 scripts/ui/ui_theme.gd 的配色常量
## 与 flat_style 口径，不修改旧主题与旧工厂：
##   - PixelButtonPrimary / PixelButtonSecondary / PixelButtonDanger：Button 三种语义变体
##   - PixelTabs：TabContainer 变体，并给内部 TabBar 提供同口径主题项
##   - PixelPanel：PanelContainer 卡片面（深底 + 细边 + 圆角 + 阴影）
## create() 每次返回全新 Theme 实例，调用方之间主题实例隔离。
class_name ComponentTheme
extends RefCounted

const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")

## 按钮语义枚举；语义 -> Theme Type Variation 由 variation_for_semantic() 决定。
enum ButtonSemantic {
	PRIMARY,
	SECONDARY,
	DANGER,
}

const BUTTON_PRIMARY: StringName = &"PixelButtonPrimary"
const BUTTON_SECONDARY: StringName = &"PixelButtonSecondary"
const BUTTON_DANGER: StringName = &"PixelButtonDanger"
const TABS_VARIATION: StringName = &"PixelTabs"
const PANEL_VARIATION: StringName = &"PixelPanel"
const LINE_EDIT_VARIATION: StringName = &"PixelLineEdit"
const OPTION_BUTTON_VARIATION: StringName = &"PixelOptionButton"
const CHECK_BUTTON_VARIATION: StringName = &"PixelCheckButton"
const SLIDER_VARIATION: StringName = &"PixelSlider"
const SPIN_BOX_VARIATION: StringName = &"PixelSpinBox"
const PROGRESS_BAR_VARIATION: StringName = &"PixelProgressBar"
const IMAGE_VARIATION: StringName = &"PixelImage"
const TEXT_AREA_VARIATION: StringName = &"PixelTextArea"
const DROPDOWN_VARIATION: StringName = &"PixelDropdown"
const POPUP_VARIATION: StringName = &"PixelPopup"

## SRPG 哥特皮肤：所有九宫格、颜色、字体与关键尺寸均在这里集中定义。
const SRPG_PANEL: StringName = &"SrpgPanel"
const SRPG_DIALOG_PANEL: StringName = &"SrpgDialogPanel"
const SRPG_HUD_PANEL: StringName = &"SrpgHudPanel"
const SRPG_PANEL_RED: StringName = &"SrpgPanelRed"
const SRPG_MAP_BOARD: StringName = &"SrpgMapBoard"
const SRPG_PREP_HEADER: StringName = &"SrpgPrepHeader"
const SRPG_PREP_ROSTER: StringName = &"SrpgPrepRoster"
const SRPG_PREP_WORKBENCH: StringName = &"SrpgPrepWorkbench"
const SRPG_PREP_INSPECTOR: StringName = &"SrpgPrepInspector"
const SRPG_SHOP_FRAME: StringName = &"SrpgShopFrame"
const SRPG_PICKER_PANEL: StringName = &"SrpgPickerPanel"
const SRPG_PANEL_BG: StringName = &"SrpgPanelBg"
const SRPG_DIALOG_BG: StringName = &"SrpgDialogBg"
const SRPG_CLEAR_BG: StringName = &"SrpgClearBg"
const SRPG_BLADE_BUTTON: StringName = &"SrpgBladeButton"
const SRPG_PLAQUE_BUTTON: StringName = &"SrpgPlaqueButton"
const SRPG_PLAQUE_SECONDARY: StringName = &"SrpgPlaqueSecondary"
const SRPG_PLAQUE_DANGER: StringName = &"SrpgPlaqueDanger"
const SRPG_TAB: StringName = &"SrpgTab"
const SRPG_TAB_ACTIVE: StringName = &"SrpgTabActive"
const SRPG_INTEL_TABS: StringName = &"SrpgIntelTabs"
const SRPG_DIFFICULTY_CARD: StringName = &"SrpgDifficultyCard"
const SRPG_ROSTER_ROW: StringName = &"SrpgRosterRow"
const SRPG_ROSTER_SELECTED: StringName = &"SrpgRosterSelected"
const SRPG_PICKER_ROW: StringName = &"SrpgPickerRow"
const SRPG_ICON_BUTTON: StringName = &"SrpgIconButton"
const SRPG_NODE_UNLOCKED: StringName = &"SrpgNodeUnlocked"
const SRPG_NODE_AVAILABLE: StringName = &"SrpgNodeAvailable"
const SRPG_NODE_LOCKED: StringName = &"SrpgNodeLocked"
const SRPG_TEXT: StringName = &"SrpgText"
const SRPG_MUTED: StringName = &"SrpgMuted"
const SRPG_CAPTION: StringName = &"SrpgCaption"
const SRPG_TITLE: StringName = &"SrpgTitle"
const SRPG_DISPLAY: StringName = &"SrpgDisplay"
const SRPG_GOLD: StringName = &"SrpgGold"
const SRPG_BLUE: StringName = &"SrpgBlue"
const SRPG_RED: StringName = &"SrpgRed"
const SRPG_GREEN: StringName = &"SrpgGreen"
const SRPG_FORECAST_NAME: StringName = &"SrpgForecastName"
const SRPG_FORECAST_HP: StringName = &"SrpgForecastHp"
const SRPG_RESULT_TITLE: StringName = &"SrpgResultTitle"
const SRPG_HP_BAR: StringName = &"SrpgHpBar"
const SRPG_MP_BAR: StringName = &"SrpgMpBar"
const SRPG_EXP_BAR: StringName = &"SrpgExpBar"
const SRPG_ALLY_GAUGE: StringName = &"SrpgAllyGauge"
const SRPG_ENEMY_GAUGE: StringName = &"SrpgEnemyGauge"

const SRPG_ASSET_DIR: String = "res://srpg-ui-prototype/assets/ui/"
const SRPG_BLADE_HEIGHT: int = 44
const SRPG_PLAQUE_HEIGHT: int = 44
const SRPG_TOP_HUD_HEIGHT: int = 82
const SRPG_FORECAST_HEIGHT: int = 222
const SRPG_FORECAST_SKILLS_HEIGHT: int = 48
const SRPG_DIALOG_HEIGHT: int = 248
const SRPG_BUST_HEIGHT: int = 415
const SRPG_FORECAST_BUST: int = 268
const SRPG_ICON_SIZE: int = 20
const SRPG_ICON_LARGE: int = 32
const SRPG_NODE_SIZE: int = 56
const SRPG_RING_HEAD: int = 54
const SRPG_RING_HEAD_ACTIVE: int = 64
const SRPG_CORNER_SIZE: int = 64
const SRPG_MINIMAP_CELL: int = 16
const SRPG_SIDEBAR_WIDTH: int = 280
const SRPG_ROSTER_WIDTH: int = 240
const SRPG_TITLE_MENU_WIDTH: int = 340
const SRPG_ASSET_TILE: int = 104
const SRPG_TITLE_CIRCLE: int = 560
const SRPG_FORECAST_CIRCLE: int = 360
const SRPG_BUST_WIDTH: int = 510
const SRPG_FORECAST_BUST_WIDTH: int = 430
const SRPG_DIALOG_PORTRAIT_WIDTH: int = 380
const SRPG_DIVIDER_HEIGHT: int = 12
const SRPG_MAP_NODE_WIDTH: int = 96
const SRPG_MAP_NODE_HEIGHT: int = 80
const SRPG_RESULTS_WIDTH: int = 720
const SRPG_BATTLE_SIDE_HEIGHT: int = 360
const SRPG_FRAME_PATCH: int = 115
const SRPG_BLADE_PATCH_TOP: int = 24
const SRPG_BLADE_PATCH_RIGHT: int = 95
const SRPG_BLADE_PATCH_BOTTOM: int = 24
const SRPG_BLADE_PATCH_LEFT: int = 20
const SRPG_PLAQUE_PATCH_VERTICAL: int = 24
const SRPG_PLAQUE_PATCH_HORIZONTAL: int = 85
const SRPG_TAB_PATCH_VERTICAL: int = 24
const SRPG_TAB_PATCH_HORIZONTAL: int = 54
const SRPG_RING_PATCH: int = 64
const SRPG_SCREEN_MARGIN: int = 24
const SRPG_TRANSITION_SECONDS: float = 0.18
const SRPG_ROTATION_SECONDS: float = 24.0
static var _scaled_skin_textures: Dictionary[String, Texture2D] = {}

## 按钮图标默认最大宽度（像素）；PixelButton 可用 icon_size 覆盖。
const DEFAULT_ICON_SIZE: int = 18

## ---- 设计 token（DESIGN.md 的唯一实现来源；组件与容器统一从这里取值）----
## 间距体系（8/16/24）：XS 4 紧凑半步 / SM 8 行内控件 / MD 16 分组纵向节奏 / LG 24 页面外边距。
const SPACE_XS: int = 4
const SPACE_SM: int = 8
const SPACE_MD: int = 16
const SPACE_LG: int = 24
## 圆角体系：Tab 4 / 输入类控件 6 / 按钮 8 / 卡片 8。
const CORNER_TAB: int = 4
const CORNER_CONTROL: int = 6
const CORNER_BUTTON: int = 8
const CORNER_CARD: int = 8
## 字体层级：辅助 12 / 正文 16 / 页签 16 / 标题 28 / 展示 36
## （标题层级 28–36、正文 16–18、辅助 12–14；正文/控件文字用 FONT_BODY，辅助文字用 FONT_CAPTION）。
const FONT_CAPTION: int = 12
const FONT_BODY: int = 16
const FONT_TAB: int = 16
const FONT_TITLE: int = 28
const FONT_DISPLAY: int = 36
## 内容边距：按钮左右 20 / 上下 12；卡片 12；输入类 8。
const BUTTON_MARGIN_X: int = 20
const BUTTON_MARGIN_Y: int = 12
const CARD_MARGIN: int = 12
const CONTROL_MARGIN: int = 8
## 旧字号常量改为 token 别名（既有调用零改动）。
const DEFAULT_FONT_SIZE: int = FONT_BODY
const TAB_FONT_SIZE: int = FONT_TAB


## 每次调用返回独立 Theme 实例（主题实例隔离；组装逻辑只读不共享可变状态）。
static func create() -> Theme:
	var theme := Theme.new()
	_define_button_variations(theme)
	_define_tabs(theme)
	_define_panel(theme)
	_define_controls(theme)
	_define_media_controls(theme)
	_define_srpg(theme)
	return theme


## 语义 -> Theme Type Variation 名；未知值回退主操作。
static func variation_for_semantic(semantic: int) -> StringName:
	match semantic:
		ButtonSemantic.SECONDARY:
			return BUTTON_SECONDARY
		ButtonSemantic.DANGER:
			return BUTTON_DANGER
		_:
			return BUTTON_PRIMARY


## 三种按钮语义：主操作对齐 UITheme.style_button 观感，次操作更低调，危险操作红系。
static func _define_button_variations(theme: Theme) -> void:
	_define_button(
		theme,
		BUTTON_PRIMARY,
		UIThemeScript.BTN_BG,
		UIThemeScript.BTN_BG_HOVER,
		UIThemeScript.BTN_BG_PRESSED,
		UIThemeScript.PANEL_BORDER,
		UIThemeScript.ACCENT,
		UIThemeScript.TEXT_MAIN,
		UIThemeScript.ACCENT,
		UIThemeScript.TEXT_MAIN
	)
	_define_button(
		theme,
		BUTTON_SECONDARY,
		Color(0.05, 0.07, 0.09, 0.62),
		UIThemeScript.BTN_BG_HOVER,
		Color(0.10, 0.16, 0.15, 1.0),
		UIThemeScript.BORDER,
		UIThemeScript.ACCENT,
		UIThemeScript.TEXT_DIM,
		UIThemeScript.TEXT_MAIN,
		UIThemeScript.TEXT_DIM
	)
	_define_button(
		theme,
		BUTTON_DANGER,
		Color(0.16, 0.06, 0.06, 0.95),
		Color(0.24, 0.09, 0.09, 0.98),
		Color(0.30, 0.06, 0.06, 1.0),
		Color(1.0, 0.45, 0.42, 0.55),
		UIThemeScript.ERROR,
		Color(1.0, 0.78, 0.75),
		Color.WHITE,
		Color(1.0, 0.62, 0.58)
	)


## 按钮状态 StyleBox：统一圆角 token（8）与内容边距 token（左右 20 / 上下 12）。
static func _button_stylebox(bg: Color, border: Color) -> StyleBoxFlat:
	var sb := UIThemeScript.flat_style(bg, border, 1, CORNER_BUTTON, -1.0)
	sb.content_margin_left = BUTTON_MARGIN_X
	sb.content_margin_right = BUTTON_MARGIN_X
	sb.content_margin_top = BUTTON_MARGIN_Y
	sb.content_margin_bottom = BUTTON_MARGIN_Y
	return sb


## 单个按钮变体：normal/hover/pressed/hover_pressed/focus/disabled 与图标尺寸。
## 内容边距全部走 token：文字与图标在四个主要状态间不跳动；focus 为覆盖描边不占布局。
static func _define_button(
	theme: Theme,
	variation: StringName,
	normal_bg: Color,
	hover_bg: Color,
	pressed_bg: Color,
	border: Color,
	pressed_border: Color,
	font_color: Color,
	pressed_font_color: Color,
	icon_color: Color
) -> void:
	theme.set_type_variation(variation, &"Button")
	theme.set_stylebox("normal", variation, _button_stylebox(normal_bg, border))
	theme.set_stylebox("hover", variation, _button_stylebox(hover_bg, border))
	theme.set_stylebox("pressed", variation, _button_stylebox(pressed_bg, pressed_border))
	theme.set_stylebox("hover_pressed", variation, _button_stylebox(pressed_bg, pressed_border))
	theme.set_stylebox(
		"focus", variation,
		UIThemeScript.flat_style(Color(0, 0, 0, 0), UIThemeScript.ACCENT, 1, CORNER_BUTTON, -1.0)
	)
	theme.set_stylebox(
		"disabled", variation,
		_button_stylebox(Color(0.07, 0.09, 0.11, 0.8), Color(0.2, 0.25, 0.28, 0.5))
	)
	theme.set_color("font_color", variation, font_color)
	theme.set_color("font_hover_color", variation, font_color)
	theme.set_color("font_pressed_color", variation, pressed_font_color)
	theme.set_color("font_hover_pressed_color", variation, pressed_font_color)
	theme.set_color("font_focus_color", variation, UIThemeScript.ACCENT)
	theme.set_color("font_disabled_color", variation, Color(0.5, 0.55, 0.58, 0.5))
	theme.set_color("font_outline_color", variation, Color.BLACK)
	theme.set_color("icon_normal_color", variation, icon_color)
	theme.set_color("icon_hover_color", variation, icon_color)
	theme.set_color("icon_pressed_color", variation, pressed_font_color)
	theme.set_color("icon_hover_pressed_color", variation, pressed_font_color)
	theme.set_color("icon_focus_color", variation, UIThemeScript.ACCENT)
	theme.set_color("icon_disabled_color", variation, Color(0.5, 0.55, 0.58, 0.5))
	theme.set_constant("icon_max_width", variation, DEFAULT_ICON_SIZE)
	theme.set_constant("h_separation", variation, 6)
	theme.set_font_size("font_size", variation, DEFAULT_FONT_SIZE)


## TabContainer 变体 + 内部 TabBar：原生页面结构不动，只补主题项。
static func _define_tabs(theme: Theme) -> void:
	var selected := _tab_stylebox(Color(0.08, 0.12, 0.15), UIThemeScript.ACCENT, 2)
	var hovered := _tab_stylebox(
		Color(0.06, 0.08, 0.10), UIThemeScript.PANEL_BORDER, 1
	)
	var unselected := _tab_stylebox(Color(0, 0, 0, 0), Color(0, 0, 0, 0), 1)
	var disabled := _tab_stylebox(
		Color(0.06, 0.08, 0.10, 0.5), Color(0.2, 0.25, 0.28, 0.4), 1
	)
	var focus := _tab_stylebox(Color(0, 0, 0, 0), UIThemeScript.ACCENT, 1)
	var tabbar_bg := UIThemeScript.flat_style(
		Color(0.02, 0.03, 0.045, 0.55), Color(0, 0, 0, 0), 0, CORNER_TAB, -1.0
	)

	theme.set_type_variation(TABS_VARIATION, &"TabContainer")
	for type_name: StringName in [&"TabContainer", &"TabBar", TABS_VARIATION]:
		_apply_tabs_type(
			theme, type_name, selected, hovered, unselected, disabled, focus, tabbar_bg
		)


## 同一套 Tab 主题项写入指定类型（TabContainer 与内部 TabBar 共用口径）。
static func _apply_tabs_type(
	theme: Theme,
	type_name: StringName,
	selected: StyleBox,
	hovered: StyleBox,
	unselected: StyleBox,
	disabled: StyleBox,
	focus: StyleBox,
	tabbar_bg: StyleBox
) -> void:
	theme.set_stylebox("panel", type_name, UIThemeScript.tab_panel_style())
	theme.set_stylebox("tabbar_background", type_name, tabbar_bg)
	theme.set_stylebox("tab_selected", type_name, selected)
	theme.set_stylebox("tab_hovered", type_name, hovered)
	theme.set_stylebox("tab_unselected", type_name, unselected)
	theme.set_stylebox("tab_disabled", type_name, disabled)
	theme.set_stylebox("tab_focus", type_name, focus)
	theme.set_color("font_selected_color", type_name, UIThemeScript.TEXT_MAIN)
	theme.set_color("font_unselected_color", type_name, UIThemeScript.TEXT_DIM)
	theme.set_color("font_hovered_color", type_name, UIThemeScript.TEXT_MAIN)
	theme.set_color("font_disabled_color", type_name, Color(0.5, 0.55, 0.58, 0.5))
	theme.set_color("font_outline_color", type_name, Color.BLACK)
	theme.set_color("icon_selected_color", type_name, UIThemeScript.TEXT_MAIN)
	theme.set_color("icon_unselected_color", type_name, UIThemeScript.TEXT_DIM)
	theme.set_color("icon_hovered_color", type_name, UIThemeScript.TEXT_MAIN)
	theme.set_color("icon_disabled_color", type_name, Color(0.5, 0.55, 0.58, 0.5))
	theme.set_constant("side_margin", type_name, 8)
	theme.set_constant("tab_separation", type_name, 4)
	theme.set_constant("icon_separation", type_name, 6)
	theme.set_constant("icon_max_width", type_name, DEFAULT_ICON_SIZE)
	theme.set_constant("outline_size", type_name, 0)
	theme.set_font_size("font_size", type_name, TAB_FONT_SIZE)


## Tab 三态 StyleBox：选中下缘加宽，未选中透明但保留 1px 占位避免跳变。
static func _tab_stylebox(bg: Color, border: Color, bottom_width: int) -> StyleBoxFlat:
	var sb := UIThemeScript.flat_style(bg, border, 1, CORNER_TAB, -1.0)
	sb.set_border_width(SIDE_BOTTOM, bottom_width)
	sb.content_margin_left = 10
	sb.content_margin_right = 10
	sb.content_margin_top = 4
	sb.content_margin_bottom = 4
	return sb


## 卡片面：深底细边 + 圆角 + 阴影；内容边距由 StyleBox 统一给（token：卡片 12）。
static func _define_panel(theme: Theme) -> void:
	theme.set_type_variation(PANEL_VARIATION, &"PanelContainer")
	var sb := UIThemeScript.flat_style(
		UIThemeScript.HELP_BG, UIThemeScript.BORDER, 1, CORNER_CARD, float(CARD_MARGIN)
	)
	sb.shadow_color = Color(0, 0, 0, 0.35)
	sb.shadow_size = 8
	theme.set_stylebox("panel", PANEL_VARIATION, sb)


## 六个薄控件变体：输入框 / 下拉 / 开关 / 滑块 / 数值 / 进度条。
## 只覆盖与观感直接相关的键，原生输入、信号、范围与禁用行为全部保留。
static func _define_controls(theme: Theme) -> void:
	_define_line_edit(theme)
	_define_option_button(theme)
	_define_check_button(theme)
	_define_slider(theme)
	_define_spin_box(theme)
	_define_progress_bar(theme)


## 输入框：深底细边，焦点用 ACCENT 描边；占位符弱化。
static func _define_line_edit(theme: Theme) -> void:
	theme.set_type_variation(LINE_EDIT_VARIATION, &"LineEdit")
	theme.set_stylebox(
		"normal", LINE_EDIT_VARIATION,
		UIThemeScript.flat_style(
			UIThemeScript.BTN_BG, UIThemeScript.BORDER, 1, CORNER_CONTROL, float(CONTROL_MARGIN)
		)
	)
	theme.set_stylebox(
		"focus", LINE_EDIT_VARIATION,
		UIThemeScript.flat_style(
			Color(0.07, 0.10, 0.12, 1.0), UIThemeScript.ACCENT, 1, CORNER_CONTROL, float(CONTROL_MARGIN)
		)
	)
	theme.set_stylebox(
		"read_only", LINE_EDIT_VARIATION,
		UIThemeScript.flat_style(
			Color(0.06, 0.08, 0.10, 0.9), Color(0.2, 0.25, 0.28, 0.5), 1, CORNER_CONTROL, float(CONTROL_MARGIN)
		)
	)
	theme.set_color("font_color", LINE_EDIT_VARIATION, UIThemeScript.TEXT_MAIN)
	theme.set_color("font_placeholder_color", LINE_EDIT_VARIATION, UIThemeScript.TEXT_DIM)
	theme.set_color("font_selected_color", LINE_EDIT_VARIATION, UIThemeScript.TEXT_MAIN)
	theme.set_color("caret_color", LINE_EDIT_VARIATION, UIThemeScript.ACCENT)
	theme.set_color("selection_color", LINE_EDIT_VARIATION, Color(0.4, 0.86, 0.76, 0.28))
	theme.set_font_size("font_size", LINE_EDIT_VARIATION, DEFAULT_FONT_SIZE)


## 下拉：复用按钮三态结构，比主按钮更扁平。
static func _define_option_button(theme: Theme) -> void:
	theme.set_type_variation(OPTION_BUTTON_VARIATION, &"OptionButton")
	theme.set_stylebox(
		"normal", OPTION_BUTTON_VARIATION,
		UIThemeScript.flat_style(UIThemeScript.BTN_BG, UIThemeScript.BORDER, 1, CORNER_CONTROL, 6.0)
	)
	theme.set_stylebox(
		"hover", OPTION_BUTTON_VARIATION,
		UIThemeScript.flat_style(UIThemeScript.BTN_BG_HOVER, UIThemeScript.PANEL_BORDER, 1, CORNER_CONTROL, 6.0)
	)
	theme.set_stylebox(
		"pressed", OPTION_BUTTON_VARIATION,
		UIThemeScript.flat_style(UIThemeScript.BTN_BG_PRESSED, UIThemeScript.ACCENT, 1, CORNER_CONTROL, 6.0)
	)
	theme.set_stylebox(
		"hover_pressed", OPTION_BUTTON_VARIATION,
		UIThemeScript.flat_style(UIThemeScript.BTN_BG_PRESSED, UIThemeScript.ACCENT, 1, CORNER_CONTROL, 6.0)
	)
	theme.set_stylebox(
		"focus", OPTION_BUTTON_VARIATION,
		UIThemeScript.flat_style(Color(0, 0, 0, 0), UIThemeScript.ACCENT, 1, CORNER_CONTROL, 6.0)
	)
	theme.set_stylebox(
		"disabled", OPTION_BUTTON_VARIATION,
		UIThemeScript.flat_style(
			Color(0.07, 0.09, 0.11, 0.8), Color(0.2, 0.25, 0.28, 0.5), 1, CORNER_CONTROL, 6.0
		)
	)
	theme.set_color("font_color", OPTION_BUTTON_VARIATION, UIThemeScript.TEXT_MAIN)
	theme.set_color("font_hover_color", OPTION_BUTTON_VARIATION, UIThemeScript.TEXT_MAIN)
	theme.set_color("font_pressed_color", OPTION_BUTTON_VARIATION, UIThemeScript.ACCENT)
	theme.set_color("font_focus_color", OPTION_BUTTON_VARIATION, UIThemeScript.ACCENT)
	theme.set_color("font_disabled_color", OPTION_BUTTON_VARIATION, Color(0.5, 0.55, 0.58, 0.5))
	theme.set_constant("h_separation", OPTION_BUTTON_VARIATION, 6)
	theme.set_font_size("font_size", OPTION_BUTTON_VARIATION, DEFAULT_FONT_SIZE)


## 开关：透明底 + 悬停微亮；勾选图标沿用原生 CheckButton 图标。
static func _define_check_button(theme: Theme) -> void:
	theme.set_type_variation(CHECK_BUTTON_VARIATION, &"CheckButton")
	theme.set_stylebox(
		"normal", CHECK_BUTTON_VARIATION,
		UIThemeScript.flat_style(Color(0, 0, 0, 0), Color(0, 0, 0, 0), 0, 4, 2.0)
	)
	theme.set_stylebox(
		"hover", CHECK_BUTTON_VARIATION,
		UIThemeScript.flat_style(Color(0.10, 0.16, 0.15, 0.5), Color(0, 0, 0, 0), 0, 4, 2.0)
	)
	theme.set_stylebox(
		"pressed", CHECK_BUTTON_VARIATION,
		UIThemeScript.flat_style(Color(0.10, 0.16, 0.15, 0.7), Color(0, 0, 0, 0), 0, 4, 2.0)
	)
	theme.set_stylebox(
		"focus", CHECK_BUTTON_VARIATION,
		UIThemeScript.flat_style(Color(0, 0, 0, 0), UIThemeScript.ACCENT, 1, 4, 2.0)
	)
	theme.set_stylebox(
		"disabled", CHECK_BUTTON_VARIATION,
		UIThemeScript.flat_style(Color(0, 0, 0, 0), Color(0, 0, 0, 0), 0, 4, 2.0)
	)
	theme.set_color("font_color", CHECK_BUTTON_VARIATION, UIThemeScript.TEXT_MAIN)
	theme.set_color("font_hover_color", CHECK_BUTTON_VARIATION, UIThemeScript.TEXT_MAIN)
	theme.set_color("font_pressed_color", CHECK_BUTTON_VARIATION, UIThemeScript.ACCENT)
	theme.set_color("font_disabled_color", CHECK_BUTTON_VARIATION, Color(0.5, 0.55, 0.58, 0.5))
	theme.set_constant("h_separation", CHECK_BUTTON_VARIATION, 6)
	theme.set_font_size("font_size", CHECK_BUTTON_VARIATION, DEFAULT_FONT_SIZE)


## 滑块：深色槽 + ACCENT 已填充区；抓取图标沿用原生。
static func _define_slider(theme: Theme) -> void:
	theme.set_type_variation(SLIDER_VARIATION, &"HSlider")
	theme.set_stylebox(
		"slider", SLIDER_VARIATION,
		UIThemeScript.flat_style(Color(0.06, 0.08, 0.10, 1.0), UIThemeScript.BORDER, 1, 3, 3.0)
	)
	theme.set_stylebox(
		"grabber_area", SLIDER_VARIATION,
		UIThemeScript.flat_style(Color(0.40, 0.86, 0.76, 0.55), Color(0, 0, 0, 0), 0, 3, 3.0)
	)
	theme.set_stylebox(
		"grabber_area_highlight", SLIDER_VARIATION,
		UIThemeScript.flat_style(Color(0.40, 0.86, 0.76, 0.75), Color(0, 0, 0, 0), 0, 3, 3.0)
	)


## 数值框：自身只注册变体；输入区外观由 PixelSpinBox 指向 LineEdit 变体。
static func _define_spin_box(theme: Theme) -> void:
	theme.set_type_variation(SPIN_BOX_VARIATION, &"SpinBox")


## 进度条：深底槽 + ACCENT 填充。
static func _define_progress_bar(theme: Theme) -> void:
	theme.set_type_variation(PROGRESS_BAR_VARIATION, &"ProgressBar")
	theme.set_stylebox(
		"background", PROGRESS_BAR_VARIATION,
		UIThemeScript.flat_style(UIThemeScript.BTN_BG, UIThemeScript.BORDER, 1, 6, 4.0)
	)
	theme.set_stylebox(
		"fill", PROGRESS_BAR_VARIATION,
		UIThemeScript.flat_style(Color(0.40, 0.86, 0.76, 0.85), Color(0, 0, 0, 0), 0, 6, 4.0)
	)
	theme.set_font_size("font_size", PROGRESS_BAR_VARIATION, DEFAULT_FONT_SIZE)
	theme.set_color("font_color", PROGRESS_BAR_VARIATION, UIThemeScript.TEXT_MAIN)


## 媒体与菜单类变体：图片容器 / 多行文本 / 动作菜单 / 弹层。
## 播放器容器直接复用 PANEL_VARIATION，不额外造变体。
static func _define_media_controls(theme: Theme) -> void:
	_define_image(theme)
	_define_text_area(theme)
	_define_dropdown(theme)
	_define_popup(theme)


## 图片容器：卡片面但内容边距为 0，让纹理贴边；圆角由 StyleBox 裁出观感。
static func _define_image(theme: Theme) -> void:
	theme.set_type_variation(IMAGE_VARIATION, &"PanelContainer")
	theme.set_stylebox(
		"panel", IMAGE_VARIATION,
		UIThemeScript.flat_style(UIThemeScript.HELP_BG, UIThemeScript.BORDER, 1, CORNER_CARD, 0.0)
	)


## 多行文本：与输入框同口径，补只读态与选区色。
static func _define_text_area(theme: Theme) -> void:
	theme.set_type_variation(TEXT_AREA_VARIATION, &"TextEdit")
	theme.set_stylebox(
		"normal", TEXT_AREA_VARIATION,
		UIThemeScript.flat_style(
			UIThemeScript.BTN_BG, UIThemeScript.BORDER, 1, CORNER_CONTROL, float(CONTROL_MARGIN)
		)
	)
	theme.set_stylebox(
		"focus", TEXT_AREA_VARIATION,
		UIThemeScript.flat_style(
			Color(0.07, 0.10, 0.12, 1.0), UIThemeScript.ACCENT, 1, CORNER_CONTROL, float(CONTROL_MARGIN)
		)
	)
	theme.set_stylebox(
		"read_only", TEXT_AREA_VARIATION,
		UIThemeScript.flat_style(
			Color(0.06, 0.08, 0.10, 0.9), Color(0.2, 0.25, 0.28, 0.5), 1, CORNER_CONTROL, float(CONTROL_MARGIN)
		)
	)
	theme.set_color("font_color", TEXT_AREA_VARIATION, UIThemeScript.TEXT_MAIN)
	theme.set_color("font_readonly_color", TEXT_AREA_VARIATION, UIThemeScript.TEXT_DIM)
	theme.set_color("font_selected_color", TEXT_AREA_VARIATION, UIThemeScript.TEXT_MAIN)
	theme.set_color("caret_color", TEXT_AREA_VARIATION, UIThemeScript.ACCENT)
	theme.set_color("selection_color", TEXT_AREA_VARIATION, Color(0.4, 0.86, 0.76, 0.28))
	theme.set_font_size("font_size", TEXT_AREA_VARIATION, DEFAULT_FONT_SIZE)


## 动作菜单：沿用按钮六态观感，与 OptionButton 的下拉外观区分（MenuButton 基类）。
static func _define_dropdown(theme: Theme) -> void:
	theme.set_type_variation(DROPDOWN_VARIATION, &"MenuButton")
	theme.set_stylebox(
		"normal", DROPDOWN_VARIATION,
		UIThemeScript.flat_style(UIThemeScript.BTN_BG, UIThemeScript.BORDER, 1, CORNER_CONTROL, 6.0)
	)
	theme.set_stylebox(
		"hover", DROPDOWN_VARIATION,
		UIThemeScript.flat_style(UIThemeScript.BTN_BG_HOVER, UIThemeScript.PANEL_BORDER, 1, CORNER_CONTROL, 6.0)
	)
	theme.set_stylebox(
		"pressed", DROPDOWN_VARIATION,
		UIThemeScript.flat_style(UIThemeScript.BTN_BG_PRESSED, UIThemeScript.ACCENT, 1, CORNER_CONTROL, 6.0)
	)
	theme.set_stylebox(
		"hover_pressed", DROPDOWN_VARIATION,
		UIThemeScript.flat_style(UIThemeScript.BTN_BG_PRESSED, UIThemeScript.ACCENT, 1, CORNER_CONTROL, 6.0)
	)
	theme.set_stylebox(
		"focus", DROPDOWN_VARIATION,
		UIThemeScript.flat_style(Color(0, 0, 0, 0), UIThemeScript.ACCENT, 1, CORNER_CONTROL, 6.0)
	)
	theme.set_stylebox(
		"disabled", DROPDOWN_VARIATION,
		UIThemeScript.flat_style(
			Color(0.07, 0.09, 0.11, 0.8), Color(0.2, 0.25, 0.28, 0.5), 1, CORNER_CONTROL, 6.0
		)
	)
	theme.set_color("font_color", DROPDOWN_VARIATION, UIThemeScript.TEXT_MAIN)
	theme.set_color("font_hover_color", DROPDOWN_VARIATION, UIThemeScript.TEXT_MAIN)
	theme.set_color("font_pressed_color", DROPDOWN_VARIATION, UIThemeScript.ACCENT)
	theme.set_color("font_focus_color", DROPDOWN_VARIATION, UIThemeScript.ACCENT)
	theme.set_color("font_disabled_color", DROPDOWN_VARIATION, Color(0.5, 0.55, 0.58, 0.5))
	theme.set_constant("h_separation", DROPDOWN_VARIATION, 6)
	theme.set_font_size("font_size", DROPDOWN_VARIATION, DEFAULT_FONT_SIZE)


## 弹层：与卡片同口径的深底面，独立窗口内容直接落在这个面板上。
static func _define_popup(theme: Theme) -> void:
	theme.set_type_variation(POPUP_VARIATION, &"PopupPanel")
	var sb := UIThemeScript.flat_style(
		UIThemeScript.HELP_BG, UIThemeScript.BORDER, 1, CORNER_CARD, float(CARD_MARGIN)
	)
	sb.shadow_color = Color(0, 0, 0, 0.35)
	sb.shadow_size = 8
	theme.set_stylebox("panel", POPUP_VARIATION, sb)


## SRPG 九宫格与文字变体。PNG 为纯白前景 + 透明通道，颜色只写在 StyleBox / Theme 中。
static func _define_srpg(theme: Theme) -> void:
	var gold: Color = UIThemeScript.SRPG_DARK_GOLD
	var blue: Color = UIThemeScript.SRPG_LEY_BLUE
	var red: Color = UIThemeScript.SRPG_BLOOD_RED
	var parchment: Color = UIThemeScript.SRPG_PARCHMENT
	var bone: Color = UIThemeScript.SRPG_BONE
	var ink: Color = UIThemeScript.SRPG_DEEP_INK
	theme.set_type_variation(SRPG_INTEL_TABS, &"TabContainer")
	_apply_tabs_type(theme, SRPG_INTEL_TABS,
		_tab_stylebox(UIThemeScript.SRPG_IRON_GRAY, gold, 2),
		_tab_stylebox(UIThemeScript.SRPG_IRON_GRAY, Color(gold, 0.55), 1),
		_tab_stylebox(Color.TRANSPARENT, Color.TRANSPARENT, 1),
		_tab_stylebox(Color.TRANSPARENT, Color(parchment, 0.18), 1),
		_tab_stylebox(Color.TRANSPARENT, bone, 1),
		UIThemeScript.flat_style(ink, Color(parchment, 0.18), 1, 0))
	theme.set_stylebox("panel", SRPG_INTEL_TABS, UIThemeScript.flat_style(Color(ink, 0.8), Color(parchment, 0.18), 1, 0, SPACE_SM))
	theme.set_color("font_selected_color", SRPG_INTEL_TABS, gold)
	theme.set_color("font_unselected_color", SRPG_INTEL_TABS, parchment)
	theme.set_color("font_hovered_color", SRPG_INTEL_TABS, bone)
	theme.set_color("icon_selected_color", SRPG_INTEL_TABS, gold)
	theme.set_color("icon_unselected_color", SRPG_INTEL_TABS, parchment)
	theme.set_color("icon_hovered_color", SRPG_INTEL_TABS, bone)

	var frames: Dictionary = {
		SRPG_PANEL: ["frame_01.png", SRPG_FRAME_PATCH, 30, gold],
		SRPG_DIALOG_PANEL: ["frame_01.png", SRPG_FRAME_PATCH, 30, gold],
		SRPG_HUD_PANEL: ["frame_01.png", SRPG_FRAME_PATCH, 30, gold],
		SRPG_PANEL_RED: ["frame_01.png", SRPG_FRAME_PATCH, 30, red],
		SRPG_MAP_BOARD: ["frame_04.png", 85, 20, gold],
		SRPG_PREP_HEADER: ["frame_07.png", 85, 20, gold],
		SRPG_PREP_ROSTER: ["frame_04.png", 85, 20, parchment],
		SRPG_PREP_WORKBENCH: ["frame_02.png", 90, 22, gold],
		SRPG_PREP_INSPECTOR: ["frame_08.png", 85, 20, gold],
		SRPG_PICKER_PANEL: ["frame_02.png", 90, 22, gold],
		SRPG_SHOP_FRAME: ["frame_05.png", 85, 20, gold],
	}
	for variation: StringName in frames:
		var spec: Array = frames[variation]
		var slice: int = spec[1]
		var border: int = spec[2]
		theme.set_type_variation(variation, &"Panel")
		theme.set_stylebox("panel", variation, _srpg_texture_style(
			spec[0], spec[3], slice, slice, slice, slice, SPACE_LG,
			Vector2.ONE * float(border) / float(slice)
		))
	for variation: StringName in [SRPG_PANEL_BG, SRPG_DIALOG_BG, SRPG_CLEAR_BG]:
		theme.set_type_variation(variation, &"Panel")
		var bg: Color = Color(ink, 0.0 if variation == SRPG_CLEAR_BG else 0.94)
		var style: StyleBox = UIThemeScript.flat_style(bg, Color.TRANSPARENT, 0, 0, -1.0)
		if variation == SRPG_PANEL_BG:
			var gradient := Gradient.new()
			gradient.colors = [Color(UIThemeScript.SRPG_IRON_GRAY, 0.94), Color(ink, 0.95)]
			var texture := GradientTexture2D.new()
			texture.gradient = gradient
			texture.fill_to = Vector2(0, 1)
			texture.width = 1
			texture.height = 128
			var gradient_style := StyleBoxTexture.new()
			gradient_style.texture = texture
			style = gradient_style
		theme.set_stylebox("panel", variation, style)

	_define_srpg_texture_button(
		theme, SRPG_BLADE_BUTTON, "button_02.png",
		SRPG_BLADE_PATCH_LEFT, SRPG_BLADE_PATCH_TOP, SRPG_BLADE_PATCH_RIGHT, SRPG_BLADE_PATCH_BOTTOM,
		gold, bone, blue, bone, Vector2(0.52, 0.5)
	)
	_define_srpg_texture_button(
		theme, SRPG_PLAQUE_BUTTON, "button_09.png",
		SRPG_PLAQUE_PATCH_HORIZONTAL, SRPG_PLAQUE_PATCH_VERTICAL,
		SRPG_PLAQUE_PATCH_HORIZONTAL, SRPG_PLAQUE_PATCH_VERTICAL,
		gold, bone, blue, bone, Vector2(40.0 / 85.0, 0.5)
	)
	_define_srpg_texture_button(
		theme, SRPG_PLAQUE_SECONDARY, "button_13.png",
		55, 24, 55, 24,
		Color(parchment, 0.72), gold, parchment, parchment, Vector2(24.0 / 55.0, 0.5)
	)
	_define_srpg_texture_button(
		theme, SRPG_PLAQUE_DANGER, "button_09.png",
		SRPG_PLAQUE_PATCH_HORIZONTAL, SRPG_PLAQUE_PATCH_VERTICAL,
		SRPG_PLAQUE_PATCH_HORIZONTAL, SRPG_PLAQUE_PATCH_VERTICAL,
		red, bone, red, bone, Vector2(40.0 / 85.0, 0.5)
	)
	_define_srpg_texture_button(
		theme, SRPG_TAB, "button_20.png", 52, 24, 52, 24,
		Color(parchment, 0.42), gold, gold, parchment, Vector2(24.0 / 52.0, 11.0 / 24.0)
	)
	_define_srpg_texture_button(
		theme, SRPG_TAB_ACTIVE, "button_20.png", 52, 24, 52, 24,
		gold, gold, gold, bone, Vector2(24.0 / 52.0, 11.0 / 24.0)
	)
	_define_srpg_texture_button(
		theme, SRPG_ICON_BUTTON, "button_18.png",
		SRPG_TAB_PATCH_HORIZONTAL, SRPG_TAB_PATCH_VERTICAL,
		SRPG_TAB_PATCH_HORIZONTAL, SRPG_TAB_PATCH_VERTICAL,
		Color(parchment, 0.72), bone, blue, parchment, Vector2(24.0 / 54.0, 0.5)
	)
	_define_srpg_texture_button(
		theme, SRPG_DIFFICULTY_CARD, "frame_04.png", 85, 85, 85, 85,
		Color(parchment, 0.45), Color(gold, 0.72), gold, bone, Vector2.ONE * (24.0 / 85.0)
	)
	theme.set_font_size("font_size", SRPG_DIFFICULTY_CARD, 52)
	theme.set_color("font_pressed_color", SRPG_DIFFICULTY_CARD, gold)
	theme.set_color("font_hover_pressed_color", SRPG_DIFFICULTY_CARD, gold)
	for variation: StringName in [SRPG_ROSTER_ROW, SRPG_ROSTER_SELECTED]:
		theme.set_type_variation(variation, &"Button")
		for state: String in ["normal", "hover", "pressed"]:
			var selected := variation == SRPG_ROSTER_SELECTED
			var edge := gold if selected else Color(parchment, 0.12)
			var fill := Color(UIThemeScript.SRPG_IRON_GRAY if selected or state != "normal" else ink, 0.92)
			var style := UIThemeScript.flat_style(fill, edge, 1, 0, -1.0)
			style.border_width_left = 3 if selected else 1
			theme.set_stylebox(state, variation, style)
		theme.set_stylebox("focus", variation, UIThemeScript.flat_style(Color.TRANSPARENT, bone, 2, 0, -1.0))

	theme.set_type_variation(SRPG_PICKER_ROW, &"Button")
	for state: StringName in [&"normal", &"hover", &"pressed", &"hover_pressed", &"disabled"]:
		var interactive := state != &"normal" and state != &"disabled"
		var edge := gold if interactive else Color(parchment, 0.12)
		var fill := UIThemeScript.SRPG_IRON_GRAY if interactive else ink
		theme.set_stylebox(state, SRPG_PICKER_ROW, UIThemeScript.flat_style(Color(fill, 0.88), edge, 1, 0, SPACE_SM))
	theme.set_stylebox("focus", SRPG_PICKER_ROW, UIThemeScript.flat_style(Color.TRANSPARENT, gold, 2, 0, -1.0))
	for color_key: StringName in [&"font_color", &"font_hover_color", &"font_pressed_color", &"font_hover_pressed_color", &"font_focus_color"]:
		theme.set_color(color_key, SRPG_PICKER_ROW, bone)
	theme.set_color("font_disabled_color", SRPG_PICKER_ROW, Color(parchment, 0.56))
	theme.set_color("icon_disabled_color", SRPG_PICKER_ROW, Color(1, 1, 1, 0.42))
	theme.set_font_size("font_size", SRPG_PICKER_ROW, FONT_BODY)
	theme.set_constant("h_separation", SRPG_PICKER_ROW, SPACE_SM)

	_define_srpg_node(theme, SRPG_NODE_UNLOCKED, bone, bone, ink)
	_define_srpg_node(theme, SRPG_NODE_AVAILABLE, Color(ink, 0.96), blue, bone)
	_define_srpg_node(theme, SRPG_NODE_LOCKED, Color(ink, 0.96), Color(parchment, 0.28), Color(parchment, 0.42))

	var labels: Dictionary = {
		SRPG_TEXT: [FONT_BODY, parchment],
		SRPG_MUTED: [FONT_BODY, Color(parchment, 0.64)],
		SRPG_CAPTION: [FONT_CAPTION, Color(parchment, 0.72)],
		SRPG_TITLE: [FONT_TITLE, bone],
		SRPG_DISPLAY: [FONT_DISPLAY, bone],
		SRPG_GOLD: [FONT_BODY, gold],
		SRPG_BLUE: [FONT_BODY, blue],
		SRPG_RED: [FONT_BODY, red],
		SRPG_GREEN: [FONT_BODY, UIThemeScript.SRPG_EMERALD],
		SRPG_FORECAST_NAME: [30, bone],
		SRPG_FORECAST_HP: [FONT_DISPLAY, bone],
		SRPG_RESULT_TITLE: [44, bone],
	}
	for variation: StringName in labels:
		theme.set_type_variation(variation, &"Label")
		theme.set_font_size("font_size", variation, labels[variation][0])
		theme.set_color("font_color", variation, labels[variation][1])
		theme.set_color("font_outline_color", variation, ink)
		theme.set_constant("outline_size", variation, 2 if variation in [SRPG_TITLE, SRPG_DISPLAY, SRPG_FORECAST_NAME, SRPG_FORECAST_HP, SRPG_RESULT_TITLE] else 0)

	_define_srpg_progress(theme, SRPG_HP_BAR, UIThemeScript.SRPG_BLOOD_RED)
	_define_srpg_progress(theme, SRPG_MP_BAR, UIThemeScript.SRPG_LEY_BLUE)
	_define_srpg_progress(theme, SRPG_EXP_BAR, UIThemeScript.SRPG_EMERALD)
	_define_srpg_progress(theme, SRPG_ALLY_GAUGE, UIThemeScript.SRPG_LEY_BLUE)
	_define_srpg_progress(theme, SRPG_ENEMY_GAUGE, UIThemeScript.SRPG_BLOOD_RED)


static func _srpg_texture_style(
	file_name: String, tint: Color,
	left: int, top: int, right: int, bottom: int, content_margin: int, skin_scale: Vector2
) -> StyleBoxTexture:
	var style := StyleBoxTexture.new()
	var cache_key := "%s:%s" % [file_name, skin_scale]
	if not _scaled_skin_textures.has(cache_key):
		# StyleBoxTexture uses the same pixel widths for source slices and destination borders.
		var source := load(SRPG_ASSET_DIR + file_name) as Texture2D
		var image := source.get_image()
		if image.is_compressed():
			image.decompress()
		var target := Vector2i((Vector2(image.get_size()) * skin_scale).round())
		image.resize(target.x, target.y, Image.INTERPOLATE_LANCZOS)
		_scaled_skin_textures[cache_key] = ImageTexture.create_from_image(image)
	style.texture = _scaled_skin_textures[cache_key]
	style.texture_margin_left = roundi(left * skin_scale.x)
	style.texture_margin_top = roundi(top * skin_scale.y)
	style.texture_margin_right = roundi(right * skin_scale.x)
	style.texture_margin_bottom = roundi(bottom * skin_scale.y)
	style.content_margin_left = content_margin
	style.content_margin_right = content_margin
	style.content_margin_top = content_margin
	style.content_margin_bottom = content_margin
	style.modulate_color = tint
	style.draw_center = false
	return style


static func _define_srpg_texture_button(
	theme: Theme, variation: StringName, file_name: String,
	left: int, top: int, right: int, bottom: int,
	normal_tint: Color, hover_tint: Color, pressed_tint: Color, font_color: Color, skin_scale: Vector2
) -> void:
	theme.set_type_variation(variation, &"Button")
	for state: String in ["normal", "hover", "pressed", "hover_pressed", "disabled"]:
		var tint: Color = normal_tint
		if state == "hover":
			tint = hover_tint
		elif state in ["pressed", "hover_pressed"]:
			tint = pressed_tint
		elif state == "disabled":
			tint = Color(UIThemeScript.SRPG_PARCHMENT, 0.22)
		theme.set_stylebox(state, variation, _srpg_texture_style(
			file_name, tint, left, top, right, bottom, SPACE_SM, skin_scale
		))
	theme.set_stylebox("focus", variation, UIThemeScript.flat_style(
		Color(0, 0, 0, 0), UIThemeScript.SRPG_BONE, 2, CORNER_TAB, -1.0
	))
	for color_key: String in ["font_color", "font_hover_color", "font_pressed_color", "font_hover_pressed_color", "font_focus_color"]:
		theme.set_color(color_key, variation, font_color)
	theme.set_color("font_disabled_color", variation, Color(UIThemeScript.SRPG_PARCHMENT, 0.36))
	theme.set_color("font_outline_color", variation, UIThemeScript.SRPG_DEEP_INK)
	for icon_key: String in ["icon_normal_color", "icon_hover_color", "icon_pressed_color", "icon_hover_pressed_color", "icon_focus_color"]:
		theme.set_color(icon_key, variation, font_color)
	theme.set_color("icon_disabled_color", variation, Color(UIThemeScript.SRPG_PARCHMENT, 0.36))
	theme.set_constant("icon_max_width", variation, SRPG_ICON_SIZE)
	theme.set_constant("h_separation", variation, SPACE_SM)
	theme.set_constant("outline_size", variation, 1)
	theme.set_font_size("font_size", variation, FONT_BODY)


static func _define_srpg_node(
	theme: Theme, variation: StringName, bg: Color, border: Color, font_color: Color
) -> void:
	theme.set_type_variation(variation, &"Button")
	for state: String in ["normal", "hover", "pressed", "hover_pressed", "disabled"]:
		var style := UIThemeScript.flat_style(bg, border, 2, SRPG_NODE_SIZE, 0.0)
		if state in ["hover", "pressed", "hover_pressed"]:
			style.border_color = UIThemeScript.SRPG_BONE
		theme.set_stylebox(state, variation, style)
	theme.set_stylebox("focus", variation, UIThemeScript.flat_style(
		Color(0, 0, 0, 0), UIThemeScript.SRPG_DARK_GOLD, 2, SRPG_NODE_SIZE, -1.0
	))
	for color_key: String in ["font_color", "font_hover_color", "font_pressed_color", "font_hover_pressed_color", "font_focus_color", "icon_normal_color", "icon_hover_color", "icon_pressed_color", "icon_hover_pressed_color", "icon_focus_color"]:
		theme.set_color(color_key, variation, font_color)
	theme.set_color("font_disabled_color", variation, Color(font_color, 0.45))
	theme.set_color("icon_disabled_color", variation, Color(font_color, 0.45))
	theme.set_constant("icon_max_width", variation, SRPG_ICON_LARGE)
	theme.set_font_size("font_size", variation, FONT_CAPTION)


static func _define_srpg_progress(theme: Theme, variation: StringName, fill: Color) -> void:
	theme.set_type_variation(variation, &"ProgressBar")
	theme.set_stylebox("background", variation, UIThemeScript.flat_style(
		Color(UIThemeScript.SRPG_DEEP_INK, 0.94), Color(UIThemeScript.SRPG_PARCHMENT, 0.30), 1, 2, 0.0
	))
	theme.set_stylebox("fill", variation, UIThemeScript.flat_style(fill, Color(0, 0, 0, 0), 0, 2, 0.0))
	theme.set_font_size("font_size", variation, FONT_CAPTION)
	theme.set_color("font_color", variation, UIThemeScript.SRPG_BONE)
	theme.set_constant("outline_size", variation, 0)
