## srpg_battle_hud.gd — 全幅无右侧栏战场 HUD：行动序、刀锋指令、缩略图与底部预测
class_name SrpgBattleHud
extends Control

signal action_requested(action: String, payload: Dictionary)

const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const Ui = preload("res://ui/srpg/srpg_ui.gd")
const RingScript = preload("res://ui/srpg/srpg_ring_avatar.gd")
const MinimapScript = preload("res://ui/srpg/srpg_minimap.gd")
const ForecastScript = preload("res://ui/srpg/srpg_combat_forecast.gd")

var model: Dictionary = {}
var forecast: SrpgCombatForecast
var _turn_order: PixelHBox
var _commands: PixelVBox
var _side: PixelVBox
var _minimap: SrpgMinimap
var _side_frame: SrpgFrame
var _turn_page: int = 0
var _turn_page_size: int = 1
var _turn_rebuild_queued: bool = false
var _last_turn_selected_id: String = ""


func _init() -> void:
	theme = ComponentThemeScript.create()
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	var top := Ui.frame(ComponentThemeScript.SRPG_HUD_PANEL, ComponentThemeScript.SRPG_DIALOG_BG, ComponentThemeScript.SPACE_SM)
	top.name = "BattleTopHud"
	top.set_anchors_and_offsets_preset(Control.PRESET_TOP_WIDE)
	top.offset_bottom = ComponentThemeScript.SRPG_TOP_HUD_HEIGHT
	top.mouse_filter = Control.MOUSE_FILTER_PASS
	add_child(top)
	_turn_order = Ui.hbox(ComponentThemeScript.SPACE_XS)
	_turn_order.name = "BattleTurnOrder"
	_turn_order.alignment = BoxContainer.ALIGNMENT_CENTER
	_turn_order.clip_contents = true
	_turn_order.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	top.get_content_slot().add_child(_turn_order)

	_commands = Ui.vbox(ComponentThemeScript.SPACE_XS)
	_commands.name = "BattleCommands"
	_commands.set_anchors_preset(Control.PRESET_TOP_LEFT)
	_commands.offset_left = ComponentThemeScript.SRPG_SCREEN_MARGIN
	_commands.offset_top = ComponentThemeScript.SRPG_TOP_HUD_HEIGHT + ComponentThemeScript.SRPG_SCREEN_MARGIN
	_commands.offset_right = ComponentThemeScript.SRPG_SCREEN_MARGIN + ComponentThemeScript.SRPG_ROSTER_WIDTH
	_commands.mouse_filter = Control.MOUSE_FILTER_PASS
	add_child(_commands)

	_side_frame = Ui.frame(ComponentThemeScript.SRPG_HUD_PANEL, ComponentThemeScript.SRPG_PANEL_BG, ComponentThemeScript.SPACE_MD)
	_side_frame.name = "BattleSide"
	_side_frame.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	_side_frame.offset_left = -ComponentThemeScript.SRPG_SIDEBAR_WIDTH - ComponentThemeScript.SRPG_SCREEN_MARGIN
	_side_frame.offset_right = -ComponentThemeScript.SRPG_SCREEN_MARGIN
	_side_frame.offset_top = ComponentThemeScript.SRPG_TOP_HUD_HEIGHT + ComponentThemeScript.SRPG_SCREEN_MARGIN
	_side_frame.offset_bottom = ComponentThemeScript.SRPG_TOP_HUD_HEIGHT + ComponentThemeScript.SRPG_SCREEN_MARGIN + ComponentThemeScript.SRPG_BATTLE_SIDE_HEIGHT
	_side_frame.mouse_filter = Control.MOUSE_FILTER_PASS
	add_child(_side_frame)
	var side_scroll := Ui.scroll()
	side_scroll.name = "BattleSideScroll"
	side_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_side_frame.get_content_slot().add_child(side_scroll)
	_side = Ui.vbox(ComponentThemeScript.SPACE_XS)
	_side.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	side_scroll.add_child(_side)
	_minimap = MinimapScript.new()
	_minimap.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	_side.add_child(_minimap)

	forecast = ForecastScript.new()
	forecast.name = "BattleForecast"
	forecast.action_requested.connect(func(action: String, payload: Dictionary) -> void: action_requested.emit(action, payload))
	add_child(forecast)


func set_model(value: Dictionary) -> void:
	model = value
	_rebuild()
	if model.has("forecast") and model.get("forecast") is Dictionary:
		set_forecast(model["forecast"])
	else:
		clear_forecast()


func set_forecast(value: Dictionary) -> void:
	forecast.show_forecast(value)
	_layout_side()


func clear_forecast() -> void:
	forecast.clear()
	_layout_side()


func _notification(what: int) -> void:
	if what == NOTIFICATION_RESIZED:
		_layout_side()
		if _turn_order != null and not _turn_rebuild_queued:
			_turn_rebuild_queued = true
			call_deferred("_rebuild_turn_order_deferred")


func _layout_side() -> void:
	if _side_frame == null or forecast == null or size.y <= 0.0:
		return
	var top_y := float(ComponentThemeScript.SRPG_TOP_HUD_HEIGHT + ComponentThemeScript.SRPG_SCREEN_MARGIN)
	var bottom_limit := size.y - ComponentThemeScript.SRPG_SCREEN_MARGIN
	if forecast.visible:
		bottom_limit -= ComponentThemeScript.SRPG_FORECAST_HEIGHT + ComponentThemeScript.SPACE_SM
	_side_frame.offset_bottom = top_y + maxf(0.0, minf(ComponentThemeScript.SRPG_BATTLE_SIDE_HEIGHT, bottom_limit - top_y))


func _rebuild_turn_order_deferred() -> void:
	_turn_rebuild_queued = false
	if is_instance_valid(_turn_order):
		_rebuild_turn_order()


func _rebuild() -> void:
	_rebuild_turn_order()
	Ui.clear_children(_commands)
	_commands.visible = not bool(model.get("action_menu_open", false))
	var selected_id := str(model.get("selected_unit_id", ""))
	var commands: Array = model.get("commands", [])
	if commands.is_empty():
		_commands.add_child(Ui.placeholder("选择单位后显示指令"))
	for value: Variant in commands:
		if not value is Dictionary:
			continue
		var command: Dictionary = value
		var command_id := str(command.get("id", ""))
		var button := Ui.button(str(command.get("label", command_id)), str(command.get("icon", "")), ComponentThemeScript.SRPG_BLADE_BUTTON)
		button.disabled = not bool(command.get("enabled", true)) or command_id.is_empty()
		button.pressed.connect(func() -> void:
			action_requested.emit("battle.command", {"screen_id": "battle", "command_id": command_id, "unit_id": selected_id})
		)
		_commands.add_child(button)

	_minimap.set_model(model.get("minimap", {}))
	# 缩略图之后的内容全部重建，避免重复信号与残留行。
	var preserved := _minimap
	_side.remove_child(preserved)
	Ui.clear_children(_side)
	_side.add_child(preserved)
	var phase := Ui.label("回合 %s · %s" % [str(model.get("turn", "—")), str(model.get("phase", "未接入"))], ComponentThemeScript.SRPG_GOLD, true)
	phase.name = "BattleSidePhase"
	_side.add_child(phase)
	var objective := Ui.label(str(model.get("objective", "胜利条件未接入")), ComponentThemeScript.SRPG_CAPTION, true)
	objective.name = "BattleSideObjective"
	_side.add_child(objective)
	var end_turn := Ui.button("结束回合", "icon_flags.png", ComponentThemeScript.SRPG_BLADE_BUTTON)
	end_turn.name = "EndTurnButton"
	end_turn.alignment = HORIZONTAL_ALIGNMENT_CENTER
	end_turn.disabled = not bool(model.get("can_end_turn", false))
	end_turn.pressed.connect(func() -> void: action_requested.emit("battle.end_turn", {"screen_id": "battle"}))
	_side.add_child(end_turn)
	var undo := Ui.button("行动回溯", "icon_hourglass.png", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	undo.disabled = not bool(model.get("can_undo", false))
	undo.pressed.connect(func() -> void: action_requested.emit("battle.undo", {"screen_id": "battle"}))
	_side.add_child(undo)
	var host := Ui.button("取消托管" if bool(model.get("hosting", false)) else "托管战斗", "icon_shield.png", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	host.disabled = not bool(model.get("can_host", false))
	host.pressed.connect(func() -> void: action_requested.emit("battle.host", {"screen_id": "battle", "enabled": not bool(model.get("hosting", false))}))
	_side.add_child(host)


func _rebuild_turn_order() -> void:
	Ui.clear_children(_turn_order)
	var units := _ordered_units()
	if units.is_empty():
		_turn_order.add_child(Ui.placeholder("行动顺序 · 等待战斗单位"))
		return
	# 无横向滚动：按可用宽度分页。仅外部选中变化时跳页，用户翻页浏览不被拉回。
	_turn_page_size = maxi(1, int(floor(maxf(1.0, _turn_order.size.x - 96.0) / float(ComponentThemeScript.SRPG_RING_HEAD_ACTIVE + ComponentThemeScript.SPACE_XS))))
	var max_page := maxi(0, int(ceil(float(units.size()) / _turn_page_size)) - 1)
	_turn_page = clampi(_turn_page, 0, max_page)
	var selected_id := str(model.get("selected_unit_id", ""))
	var selected_index := -1
	for index: int in range(units.size()):
		if str(units[index].get("id", "")) == selected_id:
			selected_index = index
			break
	if selected_id != _last_turn_selected_id:
		_last_turn_selected_id = selected_id
		if selected_index >= 0:
			_turn_page = selected_index / _turn_page_size
	var first := _turn_page * _turn_page_size
	var last := mini(units.size(), first + _turn_page_size)
	if units.size() > _turn_page_size:
		var previous := Ui.button("‹", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
		previous.name = "TurnOrderPrevious"
		previous.disabled = _turn_page == 0
		previous.tooltip_text = "上一页行动顺序"
		previous.pressed.connect(func() -> void:
			_turn_page = maxi(0, _turn_page - 1)
			_rebuild_turn_order()
		)
		_turn_order.add_child(previous)
	for index: int in range(first, last):
		var unit: Dictionary = units[index]
		var unit_id := str(unit.get("id", ""))
		var avatar: SrpgRingAvatar = RingScript.new()
		avatar.name = "TurnUnit_%s" % unit_id
		avatar.set_unit(unit, unit_id == selected_id)
		avatar.pressed.connect(func() -> void:
			action_requested.emit("battle.select_unit", {"screen_id": "battle", "unit_id": unit_id})
		)
		_turn_order.add_child(avatar)
	if units.size() > _turn_page_size:
		var next := Ui.button("›", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
		next.name = "TurnOrderNext"
		next.disabled = _turn_page == max_page
		next.tooltip_text = "下一页行动顺序（%d/%d）" % [_turn_page + 1, max_page + 1]
		next.pressed.connect(func() -> void:
			_turn_page = mini(max_page, _turn_page + 1)
			_rebuild_turn_order()
		)
		_turn_order.add_child(next)


func _ordered_units() -> Array:
	var units: Array = model.get("units", [])
	var order: Array = model.get("turn_order", [])
	if order.is_empty():
		return units
	var by_id: Dictionary = {}
	for value: Variant in units:
		if value is Dictionary:
			by_id[str(value.get("id", ""))] = value
	var result: Array = []
	for id_value: Variant in order:
		var id := str(id_value)
		if by_id.has(id):
			result.append(by_id[id])
	return result
