## battle/battle_ui_hud.gd — 战场情报弹窗与兼容侧栏
##
## 职责：
##   - 情报容器：标题行 + TabContainer + 底部提示行
##     —— Tab = 回合（阶段标签/阵营状态/结束回合）· 情报（悬停信息）· 托管（托管/偏好）
##     · 战场设置（沉浸演出开关）· 日志（接管 Panku native_logger，浮层不再挂页面左侧）
##   - 阵营状态行：按签名检测增量刷新（战斗/技能/物品/AI 改 HP 都会被下一帧捕捉）
##   - 悬停单位/地形情报文本（show_info_at 的内容主体）
##   - process_tick()：由 battle_ui._process 每帧驱动（状态刷新 + 挂起日志落盘）
##
## 设计：RefCounted 能力模块（battle_ui 拆分件）。不持有 battle.gd 引用；
## 宿主 BattleUI（CanvasLayer）经 setup() 注入为 _ui：控件挂载（_ui.add_child）、
## Panku 接入（_ui.get_node_or_null）与数据引用（_ui.grid / _ui.turn）都经宿主
## duck-typed 动态访问（与拆分前 battle_ui 访问 self 等价；refs 在 battle_ui.setup 后不变）。
## 本模块持有的控件实例（phase_label / end_turn_btn / info_label / immersive_toggle /
## turn_status_labels / host_tab）同时以别名变量暴露在 battle_ui 上 —— 契约测试
## 直戳 battle_ui.phase_label / _turn_status_labels 等，两者必须始终是同一实例。
##
## 公开 API（battle_ui 装配层调用）：
##   setup(ui)
##   build(end_turn_cb, toggle_hosting_cb, open_pref_cb, host_btn_cb, immersive_toggled_cb)
##   refresh_turn_status()
##   show_info_at(x, y)
##   process_tick()
class_name BattleUiHud
extends RefCounted

const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const UIFactoryScript = preload("res://scripts/ui/ui_factory.gd")
const Widgets = preload("res://scripts/battle/battle_ui_status_widgets.gd")
const Tokens = preload("res://ui/theme/component_theme.gd")
const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Assets = preload("res://ui/srpg/srpg_assets.gd")
const PixelTabsScript = preload("res://ui/components/pixel_tabs.gd")
const PixelCheckButtonScript = preload("res://ui/components/pixel_check_button.gd")
const SRPG_TAB_ICONS := {
	"swords": "icon_swords.png", "info": "icon_scroll.png", "gears": "icon_vortex.png",
	"settings": "icon_settings.png", "file_terminal": "icon_mail.png", "arrow_counterclockwise": "icon_hourglass.png",
}
var _force_bars: Dictionary = {}
var _force_counters: Dictionary = {}
var _objective_label: Label

## 宿主 BattleUI（CanvasLayer；duck-typed 动态访问 add_child/get_node_or_null/grid/turn）
var _ui = null

# ---- 本模块持有的控件（battle_ui 侧别名的本体） ----
var sidebar: Control = null
var modal_close_button: SrpgButton = null
var _forecast_summary: Label
## 【托管】Tab 内容盒（battle_ui.set_exit_callback 按需往里追加「退出战斗」按钮）
var host_tab: VBoxContainer = null
var phase_label: Label = null
var end_turn_btn: Button = null
var info_label: Label = null
var immersive_toggle: CheckButton = null
## 阵营 → 状态行 Label（battle_ui._turn_status_labels 别名指向同一 Dictionary 实例）
var turn_status_labels: Dictionary = {}
var _turn_status_signature := ""
# ---- 【日志】Tab ----
var log_label: RichTextLabel = null
var _pending_log_bbcode := ""
var _log_update_pending := false
## PankuModuleNativeLogger 实例（duck-typed；Panku 不在时保持 null）
var _logger_module = null
# ---- 【记录】Tab（玩家行动记录与回退；数据由 battle.gd 推送） ----
var history_list: VBoxContainer = null

# ---- 配色常量（统一取自 ui_theme.gd，与 battle_ui 原侧栏样式一致） ----
const TEXT_MAIN := UIThemeScript.TEXT_MAIN
const TEXT_DIM := UIThemeScript.TEXT_DIM
const ACCENT := UIThemeScript.ACCENT
# 阵营 → 显示名 / 颜色（与 unit_sprite.gd 保持一致；状态行配色用）
const FACTION_NAME := {
	player = "我方",
	enemy = "敌方",
	ally = "友军",
	other = "中立",
}
const FACTION_COLOR := {
	player = Color(0.376, 0.647, 0.980),
	enemy = Color(0.973, 0.443, 0.443),
	ally = Color(0.290, 0.867, 0.502),
	other = Color(0.984, 0.749, 0.141),
}


func setup(p_ui) -> void:
	_ui = p_ui


## host_btn_cb / immersive_toggled_cb 由 battle_ui 在 build 时传入当前回调
## （battle.gd 的 set_host_btn_callback / battle_ui 自身的沉浸开关处理）。
func build(end_turn_cb: Callable, toggle_hosting_cb: Callable, open_pref_cb: Callable,
		host_btn_cb: Callable, immersive_toggled_cb: Callable) -> void:
	var sv := _build_shell()
	var tabs: TabContainer
	if _ui.srpg_ui:
		tabs = TabContainer.new()
		tabs.theme_type_variation = Tokens.SRPG_INTEL_TABS
	else:
		tabs = PixelTabsScript.new()
	tabs.name = "InfoTabs"
	tabs.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	tabs.size_flags_vertical = Control.SIZE_EXPAND_FILL
	tabs.use_hidden_tabs_for_min_size = false
	sv.add_child(tabs)

	var turn_tab := _add_tab(tabs, "回合", "swords")
	var hud := _card(turn_tab, "战场态势", "BattleHudCard")
	phase_label = _label("第 1 轮 · 我方行动")
	phase_label.name = "BattleHudPhase"
	hud.add_child(phase_label)
	_objective_label = _label("", false, ACCENT)
	_objective_label.name = "BattleHudObjective"
	hud.add_child(_objective_label)
	_add_turn_status_rows(hud)
	end_turn_btn = _button("结束回合" if _ui.srpg_ui else "结束回合 (E)", end_turn_cb, true)
	turn_tab.add_child(end_turn_btn)
	turn_tab.add_child(_label("全部行动后自动结束回合。", true, TEXT_DIM))

	var info_tab := _add_tab(tabs, "情报", "info")
	var info := _card(info_tab, "单位与地形", "BattleInfoCard")
	var info_hint := "显示打开面板前指向的单位或地形。" if _ui.srpg_ui else "鼠标悬停单位或地形查看详情。"
	info_label = _label(info_hint, false, TEXT_DIM)
	info.add_child(info_label)
	if _ui.srpg_ui:
		_forecast_summary = _label("", false)
		_forecast_summary.name = "BattleIntelForecast"
		_forecast_summary.hide()
		info_tab.add_child(_forecast_summary)
	else:
		info_tab.add_child(_label("右键单位打开完整详情；方向键移动光标同样刷新。", true, TEXT_DIM))

	host_tab = _add_tab(tabs, "托管", "gears")
	var host_btn := _button("", toggle_hosting_cb)
	host_tab.add_child(host_btn)
	if host_btn_cb.is_valid():
		host_btn_cb.call(host_btn)
	var open_preferences := func() -> void:
		if open_pref_cb.is_valid():
			if _ui.srpg_ui:
				_ui.set_sidebar_visible(false)
			open_pref_cb.call()
	host_tab.add_child(_button("托管偏好", open_preferences))
	host_tab.add_child(_label("托管自动代打本场战斗；偏好按单位配置目标与策略。", true, TEXT_DIM))

	var settings_tab := _add_tab(tabs, "设置", "settings")
	var settings := _card(settings_tab, "交战镜头", "BattleSettingsCard")
	immersive_toggle = PixelCheckButtonScript.new()
	immersive_toggle.name = "ImmersivePresentationToggle"
	immersive_toggle.text = "沉浸式演出"
	immersive_toggle.button_pressed = Settings.battle_immersive_presentation
	immersive_toggle.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	immersive_toggle.tooltip_text = "关闭会在当前完整动作结束后恢复战术镜头。"
	if _ui.srpg_ui:
		immersive_toggle.custom_minimum_size.y = Tokens.SRPG_PLAQUE_HEIGHT
		for state: StringName in [&"normal", &"hover", &"pressed", &"hover_pressed", &"disabled", &"focus"]:
			immersive_toggle.add_theme_stylebox_override(state, immersive_toggle.theme.get_stylebox(state, Tokens.SRPG_PICKER_ROW))
		for color: StringName in [&"font_color", &"font_hover_color", &"font_pressed_color", &"font_focus_color", &"font_disabled_color"]:
			immersive_toggle.add_theme_color_override(color, immersive_toggle.theme.get_color(color, Tokens.SRPG_PICKER_ROW))
	settings.add_child(immersive_toggle)
	if immersive_toggled_cb.is_valid():
		immersive_toggle.toggled.connect(immersive_toggled_cb)
	settings.add_child(_label("开启后，攻击与技能使用近平视交战镜头；反击、多段与范围目标完整演出后恢复原视角。", true, TEXT_DIM))

	var log_tab := _add_tab(tabs, "日志", "file_terminal")
	var toolbar := Widgets.Row.new()
	toolbar.gap = Tokens.SPACE_SM
	log_tab.add_child(toolbar)
	toolbar.add_child(_button("清空", _clear_log))
	toolbar.add_child(_label("引擎日志", true, TEXT_DIM))
	log_label = UIFactoryScript.log_label()
	log_label.add_theme_font_size_override("normal_font_size", Tokens.FONT_CAPTION)
	log_label.scroll_active = true
	log_label.context_menu_enabled = true
	log_label.shortcut_keys_enabled = true
	log_label.size_flags_vertical = Control.SIZE_EXPAND_FILL
	log_label.custom_minimum_size.y = Tokens.SPACE_LG * 8
	if _ui.srpg_ui:
		log_label.add_theme_color_override("default_color", UIThemeScript.SRPG_PARCHMENT)
		log_label.custom_minimum_size.y = Tokens.SPACE_LG * 14
	log_tab.add_child(log_label)
	_attach_panku_logger()

	var history_tab := _add_tab(tabs, "记录", "arrow_counterclockwise")
	history_tab.add_child(_label("本次战斗行动记录", false, ACCENT))
	history_list = Widgets.Column.new()
	history_list.name = "ActionHistoryList"
	history_list.gap = Tokens.SPACE_SM
	history_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	history_tab.add_child(history_list)
	history_list.add_child(_label("暂无已结算行动。", true, TEXT_DIM))
	var cancel_hint := "Esc / I 关闭" if _ui.srpg_ui else "Esc 撤回"
	sv.add_child(_label("Q/X 旋转 · R 复位 · 中键平移 · " + cancel_hint, true, TEXT_DIM))
	sv.add_child(_label("T 固定当前敌人范围 · G 全体危险范围", true, TEXT_DIM))
	sv.add_child(_label("蓝 移动 · 红 攻击 · 绿 辅助 · 紫 危险\n连线：红 普通 · 黄 高必杀/克制", true, TEXT_DIM))


func _build_shell() -> VBoxContainer:
	if not _ui.srpg_ui:
		var panel := PanelContainer.new()
		panel.name = "BattleSidePanel"
		panel.theme = Tokens.create()
		panel.theme_type_variation = Tokens.PANEL_VARIATION
		panel.set_anchors_preset(Control.PRESET_RIGHT_WIDE)
		panel.offset_left = -_ui.SIDEBAR_WIDTH
		panel.mouse_filter = Control.MOUSE_FILTER_STOP
		sidebar = panel
		_ui.add_child(panel)
		var column := Ui.vbox()
		column.name = "SideVBox"
		panel.add_child(column)
		column.add_child(_label("战场情报", false, ACCENT))
		return column

	var scrim := ColorRect.new()
	scrim.name = "BattleIntelModal"
	scrim.color = Color(UIThemeScript.SRPG_DEEP_INK, 0.74)
	scrim.mouse_filter = Control.MOUSE_FILTER_STOP
	scrim.mouse_force_pass_scroll_events = false
	scrim.hide()
	sidebar = scrim
	_ui.add_child(Ui.full_rect(scrim))
	var frame := Ui.frame(Tokens.SRPG_PICKER_PANEL, Tokens.SRPG_PANEL_BG, Tokens.SPACE_LG)
	frame.name = "BattleIntelPanel"
	scrim.add_child(frame)
	var fit := func() -> void:
		var available := scrim.size - Vector2.ONE * (2 * Tokens.SRPG_SCREEN_MARGIN)
		frame.size = available.clamp(Vector2.ZERO, Vector2(760, 620))
		frame.position = (scrim.size - frame.size) * 0.5
	scrim.resized.connect(fit)
	fit.call()
	var column := frame.get_content_slot()
	var header := Ui.hbox()
	column.add_child(header)
	header.add_child(Ui.icon("icon_scroll.png"))
	var title := Ui.label("战场情报", Tokens.SRPG_TITLE)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	header.add_child(title)
	modal_close_button = Ui.button("", "icon_close.png", Tokens.SRPG_ICON_BUTTON)
	modal_close_button.name = "BattleIntelClose"
	modal_close_button.tooltip_text = "关闭战场情报"
	modal_close_button.hover_sfx_enabled = false
	modal_close_button.click_sfx_enabled = false
	modal_close_button.custom_minimum_size.x = Tokens.SRPG_PLAQUE_HEIGHT
	modal_close_button.pressed.connect(func() -> void: _ui.set_sidebar_visible(false))
	header.add_child(modal_close_button)
	column.add_child(Ui.divider())
	return column


func _label(text: String, caption := false, color := TEXT_MAIN) -> Label:
	if not _ui.srpg_ui:
		return Widgets.label(text, caption, color)
	var variation := Tokens.SRPG_TEXT
	if color == ACCENT:
		variation = Tokens.SRPG_GOLD
	elif caption or color == TEXT_DIM:
		variation = Tokens.SRPG_CAPTION
	var label := Ui.label(text, variation, true)
	label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return label


func _card(parent: VBoxContainer, title: String, node_name: String) -> VBoxContainer:
	if not _ui.srpg_ui:
		return Widgets.card(parent, title, node_name)
	var card := Ui.info_card(Color(UIThemeScript.SRPG_PARCHMENT, 0.18))
	card.name = node_name
	parent.add_child(card)
	var body := Ui.vbox()
	card.add_child(body)
	body.add_child(Ui.label(title, Tokens.SRPG_GOLD, true))
	return body


func _button(text: String, callback: Callable, primary := false) -> Button:
	if not _ui.srpg_ui:
		return Widgets.button(text, callback, primary)
	var button := Ui.button(text, "", Tokens.SRPG_PLAQUE_BUTTON if primary else Tokens.SRPG_PLAQUE_SECONDARY)
	button.hover_sfx_enabled = false
	button.click_sfx_enabled = false
	button.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	if callback.is_valid():
		button.pressed.connect(callback)
	return button


## 各页只纵向滚动。
func _add_tab(tabs: TabContainer, title: String, icon_name: String) -> VBoxContainer:
	var scroll := Widgets.Scroll.new()
	scroll.name = title + "Scroll"
	tabs.add_child(scroll)
	tabs.set_tab_title(tabs.get_tab_count() - 1, title)
	var icon := Assets.ui_texture(SRPG_TAB_ICONS[icon_name]) if _ui.srpg_ui else UIThemeScript.icon(icon_name)
	tabs.set_tab_icon(tabs.get_tab_count() - 1, icon)
	var column := Widgets.Column.new()
	column.name = title + "Tab"
	column.gap = Tokens.SPACE_SM
	column.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(column)
	return column


## 【记录】Tab 重渲染：battle.gd 在行动记录变化时推送 labels。
## 点第 i 条 → _ui.on_rewind_action.call(i)（battle.gd 恢复到该行动之前）。
func refresh_action_history(labels: Array, remaining := -1) -> void:
	if history_list == null:
		return
	for c in history_list.get_children():
		# 立即摘除再延迟释放：同帧 get_children 必须只看到新节点（回退后马上数按钮的契约/测试依赖）。
		history_list.remove_child(c)
		c.queue_free()
	if remaining >= 0:
		history_list.add_child(_label("悔棋次数已用尽" if remaining == 0 else "本关剩余悔棋次数  %d" % remaining, true, TEXT_DIM))
	if labels.is_empty():
		history_list.add_child(_label("暂无已结算行动。", true, TEXT_DIM))
		return
	for i in labels.size():
		var idx := i
		var row := _button("↩ %d. %s" % [i + 1, String(labels[i])],
			func():
				if _ui.on_rewind_action.is_valid():
					_ui.on_rewind_action.call(idx))
		row.disabled = remaining == 0
		history_list.add_child(row)
	if remaining != 0:
		history_list.add_child(_label("点击记录回退到该行动之前（敌方回合中暂不可用）。", true, TEXT_DIM))


func set_forecast_summary(forecast: Dictionary) -> void:
	if _forecast_summary == null:
		return
	_forecast_summary.visible = not forecast.is_empty()
	if forecast.is_empty():
		_forecast_summary.text = ""
		return
	var attacker: Dictionary = forecast.get("attacker", {})
	var defender: Dictionary = forecast.get("defender", {})
	var lines := PackedStringArray(["交锋预测 · %s → %s" % [str(attacker.get("name", "")), str(defender.get("name", ""))]])
	if forecast.get("kind") == "combat":
		lines.append("攻方预计伤害 %d · 命中 %d%% · 必杀 %d%%" % [int(attacker.get("damage", 0)), int(attacker.get("hit", 0)), int(attacker.get("crit", 0))])
		var triangle: Dictionary = forecast.get("triangle", {})
		var hit := int(triangle.get(&"hit", 0))
		var damage := int(triangle.get(&"damage", 0))
		if hit != 0 or damage != 0:
			lines.append("武器克制 · 命中 %+d%% / 伤害 %+d" % [hit, damage])
		var followup := int(forecast.get("pincer_damage", 0))
		if followup > 0:
			lines.append("夹击追击伤害 %d" % followup)
	for key: String in ["advantage_text", "counter_text"]:
		var note := str(forecast.get(key, ""))
		if not note.is_empty():
			lines.append(note)
	_forecast_summary.text = "\n".join(lines)


## battle_ui._process 每帧驱动：状态刷新 + 挂起日志落盘（顺序与拆分前一致）。
func process_tick() -> void:
	# 战斗、技能、物品和AI都可能改HP/行动状态；以签名检测统一刷新，避免遗漏调用链。
	refresh_turn_status()
	# 日志镜像：拖选期间挂起，选区清除后再落盘（同 side_panel.gd）。
	if _log_update_pending and not _log_selection_active():
		if is_instance_valid(log_label):
			log_label.text = _pending_log_bbcode
		_log_update_pending = false


## 阵营状态行（挂侧栏【回合】Tab）：按阵营存在性建「我方/敌方」两行 Label。
## turn 未注入（headless 契约测试直接 build）时不建行，refresh_turn_status 自然跳过。
func _add_turn_status_rows(parent: VBoxContainer) -> void:
	if _ui.turn == null:
		return
	for faction: StringName in [&"player", &"enemy", &"ally", &"other"]:
		var slot := _card(parent, String(FACTION_NAME[faction]), "Force_" + String(faction))
		var counter := _label("", true, TEXT_DIM)
		slot.add_child(counter)
		_force_counters[faction] = counter
		var bar: ProgressBar
		if _ui.srpg_ui:
			var gauge := Ui.vbox(Tokens.SPACE_XS)
			slot.add_child(gauge)
			gauge.add_child(_label("阵营生命", true))
			var skin := Tokens.SRPG_ENEMY_GAUGE if faction == &"enemy" else Tokens.SRPG_ALLY_GAUGE
			bar = Ui.progress(0.0, 0.0, skin)
			bar.name = "ForceHp_" + String(faction)
			gauge.add_child(bar)
		else:
			bar = Widgets.bar(slot, "ForceHp_" + String(faction), "HP", 0, 0)
		_force_bars[faction] = bar
		var label := _label("", true)
		label.name = "PlayerStatus" if faction == &"player" else "EnemyStatus" if faction == &"enemy" else String(faction) + "Status"
		slot.add_child(label)
		turn_status_labels[faction] = label
	refresh_turn_status()


## 顶部精简状态：阵营、存活角色、行动状态与实时HP；死亡角色不再占行。
func refresh_turn_status() -> void:
	if _ui.turn == null or turn_status_labels.is_empty():
		return
	_refresh_objective()
	var signature := "%d:%s" % [_ui.turn.turn_number, String(_ui.turn.phase)]
	for u: Dictionary in _ui.turn.units:
		signature += "|%s:%s:%s:%d:%d:%s:%s" % [
			String(u.get(&"id", &"")), String(u.get(&"name", "")),
			String(u.get(&"faction", &"")), int(u.get(&"hp", 0)),
			EquipmentData.capacity_hp(u),
			str(bool(u.get(&"hasActed", false))), str(bool(u.get(&"isDead", false)))
		]
	if signature == _turn_status_signature:
		return
	_turn_status_signature = signature
	for faction: StringName in turn_status_labels:
		var parts := PackedStringArray()
		var total := 0
		var alive := 0
		var hp := 0
		var max_hp := 0
		for u: Dictionary in _ui.turn.units:
			if StringName(u.get(&"faction", &"")) != faction:
				continue
			total += 1
			if bool(u.get(&"isDead", false)):
				continue
			alive += 1
			hp += int(u.get(&"hp", 0))
			var cap_hp := EquipmentData.capacity_hp(u)
			max_hp += cap_hp
			parts.append("%s %s HP%d/%d" % [
				String(u.get(&"name", "")), "已行动" if bool(u.get(&"hasActed", false)) else "未行动",
				int(u.get(&"hp", 0)), cap_hp
			])
		var label: Label = turn_status_labels[faction]
		label.text = "%s｜%s" % [FACTION_NAME[faction], "；".join(parts)]
		label.visible = not parts.is_empty()
		var counter: Label = _force_counters[faction]
		counter.text = "存活 %d/%d · HP %d/%d" % [alive, total, hp, max_hp]
		var bar: ProgressBar = _force_bars[faction]
		bar.max_value = maxi(max_hp, 1)
		bar.value = hp
		bar.get_parent().get_child(0).text = "阵营生命"
		# 保留阵营全灭后的计数；未出现的阵营不占侧栏。
		counter.get_parent().get_parent().get_parent().visible = total > 0


## 目标只取真实 chapter 胜利条件；不引入画廊中的解救任务等占位机制。
func _refresh_objective() -> void:
	if _objective_label == null:
		return
	var victory: Dictionary = _ui.chapter.get("victory", {"type": "rout"})
	match String(victory.get("type", "rout")):
		"defend_turns":
			_objective_label.text = "目标 · 坚守 %d 回合（当前第 %d 轮）" % [int(victory.get("turns", 1)), int(_ui.turn.turn_number)]
		"seize":
			var cell: Vector2i = victory.get("cell", Vector2i.ZERO)
			_objective_label.text = "目标 · 占领 (%d, %d)" % [cell.x, cell.y]
		_:
			_objective_label.text = "目标 · 歼灭全部敌军"


## 悬停单位/地形情报文本（写入【情报】Tab 的 info_label）。
func show_info_at(x: int, y: int) -> void:
	var u = _ui.grid.unit_at(x, y)
	if u.is_empty():
		var t = _ui.grid.tile_at(x, y)
		if not t.is_empty():
			info_label.text = "(%d,%d) %s\n防御+%d 回避+%d" % [x, y, String(t.type), t.def_bonus, t.avoid_bonus]
		else:
			info_label.text = "(%d,%d)" % [x, y]
	else:
		var s: Dictionary = u.stats
		var lines := PackedStringArray()
		lines.append("%s [%s] Lv%d" % [u.name, ProfessionData.profession_name(u.classId), u.level])
		lines.append("HP %d/%d  MP %d/%d" % [u.hp, s.hp, int(u.get(&"mp", 0)), int(s.get(&"mp", 0))])
		lines.append("力%d 速%d 防%d 魔防%d 射程%s" % [
			s.get(&"str", 0) + s.get(&"mag", 0), s.spd, s.def, s.res,
			str(ProfessionData.unit_attack_range(u)),
		])
		# 技能列表（含冷却）
		var skill_parts: Array = []
		var cd: Dictionary = u.get(&"skillCooldowns", {})
		for sid in u.get(&"skills", []):
			var sn := SkillData.skill_name(sid)
			var c: int = int(cd.get(sid, 0))
			if c > 0:
				skill_parts.append("%s(冷却%d)" % [sn, c])
			else:
				skill_parts.append(sn)
		if not skill_parts.is_empty():
			lines.append("技能: " + ", ".join(skill_parts))
		# 背包（含 uses）
		var item_parts: Array = []
		for ie in u.get(&"items", []):
			var iname := ItemData.item_name(ie.get(&"id", &""))
			item_parts.append("%s×%d" % [iname, int(ie.get(&"uses", 0))])
		if not item_parts.is_empty():
			lines.append("背包: " + ", ".join(item_parts))
		# buff 状态
		var buff_parts: Array = []
		for b in u.get(&"buffs", []):
			buff_parts.append("%s%+d(%d回合)" % [String(b.get(&"stat", &"")), int(b.get(&"value", 0)), int(b.get(&"turns", 0))])
		if not buff_parts.is_empty():
			lines.append("状态: " + ", ".join(buff_parts))
		info_label.text = "\n".join(lines)


## 接管 Panku native_logger（照搬 side_panel.gd._attach_panku）：
## 把原生屏幕浮层切成 NeverShow（B2 从 Game.tscn 进来没人关它，会挂在页面左侧），
## 并镜像 logger_view 的完整 bbcode 到【日志】Tab。B1 下世界 side_panel 可能已接管过，
## 再切一次幂等；content_updated 多消费者并存，各自维护自己的文本。
func _attach_panku_logger() -> void:
	var panku = _ui.get_node_or_null("/root/Panku")
	if panku == null:
		if is_instance_valid(log_label):
			log_label.text = "（Panku 未加载，无日志源）"
		return
	var module_manager = panku.get("module_manager")
	if module_manager == null or not module_manager.has_method("get_module"):
		return
	if not module_manager.has_module("native_logger"):
		return
	_logger_module = module_manager.get_module("native_logger")
	# 1) 屏幕浮层关闭（仅本会话；不写回 panku 持久化配置）
	_logger_module.set_overlay_display_mode(
		PankuModuleNativeLogger.ScreenOverlayDisplayMode.NeverShow
	)
	# 2) 镜像 logger_view 的完整 bbcode（自带去重 / 条数上限 / 时间戳着色）
	var logger_ui: Node = _logger_module.logger_ui
	logger_ui.content_updated.connect(_on_log_content_updated)


func _log_selection_active() -> bool:
	if not is_instance_valid(log_label):
		return false
	return not log_label.get_selected_text().is_empty() \
		or (log_label.has_focus() and Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT))


func _on_log_content_updated(bbcode: String) -> void:
	if _log_selection_active():
		_pending_log_bbcode = bbcode
		_log_update_pending = true
		return
	if is_instance_valid(log_label):
		log_label.text = bbcode


func _clear_log() -> void:
	if not is_instance_valid(log_label):
		return
	log_label.deselect()
	if _logger_module != null and is_instance_valid(_logger_module):
		# content_updated 会回传空文本并同步本面板
		_logger_module.logger_ui.clear_all()
	else:
		log_label.text = ""
