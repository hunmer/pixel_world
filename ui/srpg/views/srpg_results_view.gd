## srpg_results_view.gd — 胜利/失败权威结果展示；UI 不生成奖励、成长或持久化状态
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")

var _content: PixelVBox
var _frame: SrpgFrame


func _init() -> void:
	super._init()
	screen_id = "results"
	var margin := PixelMargin.new()
	margin.set_margin_all(ComponentThemeScript.SRPG_SCREEN_MARGIN)
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(margin)
	var center := Ui.hbox()
	margin.add_child(center)
	center.add_child(Ui.spacer(false))
	_frame = Ui.frame()
	_frame.name = "ResultsPanel"
	_frame.custom_minimum_size = Vector2(ComponentThemeScript.SRPG_RESULTS_WIDTH, ComponentThemeScript.SRPG_BUST_HEIGHT)
	_frame.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	center.add_child(_frame)
	center.add_child(Ui.spacer(false))
	var scroll := Ui.scroll()
	scroll.name = "ResultsScroll"
	_frame.get_content_slot().add_child(scroll)
	_content = Ui.vbox(ComponentThemeScript.SPACE_SM)
	_content.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(_content)


func _rebuild() -> void:
	Ui.clear_children(_content)
	var outcome := str(model.get("outcome", "unknown"))
	var defeat := outcome in ["defeat", "lose", "failure"]
	_frame.panel_variation = ComponentThemeScript.SRPG_PANEL_RED if defeat else ComponentThemeScript.SRPG_PANEL
	_frame.refresh_skin()
	_content.add_child(Ui.label(str(model.get("title", "战斗结束")), ComponentThemeScript.SRPG_RESULT_TITLE))
	_content.add_child(Ui.label(str(model.get("summary", model.get("placeholder_notice", "等待战斗结算结果"))), ComponentThemeScript.SRPG_TEXT, true))
	_content.add_child(Ui.label("结果状态 · %s · %s" % [outcome, "已持久化" if bool(model.get("persisted", false)) else "未确认持久化"], ComponentThemeScript.SRPG_CAPTION))
	_content.add_child(Ui.divider())
	_content.add_child(Ui.label("奖励", ComponentThemeScript.SRPG_GOLD))
	var rewards: Array = model.get("rewards", [])
	if rewards.is_empty():
		_content.add_child(Ui.placeholder("无奖励数据"))
	for value: Variant in rewards:
		if value is Dictionary:
			var label := str(value.get("label", value.get("name", value.get("kind", "奖励"))))
			if value.has("amount"):
				label += " ×%s" % str(value["amount"])
			elif value.has("count"):
				label += " ×%s" % str(value["count"])
			_content.add_child(Ui.label(label, ComponentThemeScript.SRPG_TEXT))
		else:
			_content.add_child(Ui.label(str(value), ComponentThemeScript.SRPG_TEXT))
	_content.add_child(Ui.divider("divider_07.png"))
	_content.add_child(Ui.label("单位成长", ComponentThemeScript.SRPG_GOLD))
	var gains: Array = model.get("unit_gains", [])
	if gains.is_empty():
		_content.add_child(Ui.placeholder("无成长数据"))
	for value: Variant in gains:
		if not value is Dictionary:
			continue
		var gain: Dictionary = value
		var line := "%s · Lv.%s → Lv.%s" % [str(gain.get("name", gain.get("id", "单位"))), str(gain.get("level_before", "—")), str(gain.get("level_after", "—"))]
		_content.add_child(Ui.label(line, ComponentThemeScript.SRPG_BLUE if bool(gain.get("level_up", false)) else ComponentThemeScript.SRPG_TEXT))
		_content.add_child(Ui.label(str(gain.get("stat_deltas_text", gain.get("stat_deltas", ""))), ComponentThemeScript.SRPG_CAPTION, true))
	var controls := Ui.hbox()
	controls.name = "ResultsControls"
	_content.add_child(controls)
	var retry := Ui.button("重新挑战", "icon_hourglass.png", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	retry.disabled = not bool(model.get("can_retry", false))
	retry.pressed.connect(func() -> void: emit_action("results.retry", {"level_id": str(model.get("level_id", ""))}))
	controls.add_child(retry)
	controls.add_child(Ui.spacer(false))
	var continue_button := Ui.button("继续征程", "icon_flags.png", ComponentThemeScript.SRPG_BLADE_BUTTON)
	continue_button.disabled = not bool(model.get("can_continue", false))
	continue_button.pressed.connect(func() -> void: emit_action("results.continue", {"level_id": str(model.get("level_id", ""))}))
	controls.add_child(continue_button)
