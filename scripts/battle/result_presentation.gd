## battle/result_presentation.gd — 战前胜负条件与胜负/章节末结算演出
##
## 纯表现层：只展示调用方传入的单位、loot/exp/gold，不生成或发放奖励。
## 结算时间轴可通过 Space/Enter/Escape/点击或 skip() 跳过；每次播放只发一次完成信号。
class_name BattleResultPresentation
extends Control

signal loot_shown(entry: Dictionary, index: int)
signal cheer_requested(unit: Dictionary)
signal collapse_requested(unit: Dictionary)
signal sound_requested(cue: StringName)
signal opening_finished(skipped: bool)
signal result_finished(result: StringName, skipped: bool)

const LOOT_INTERVAL := 0.20
const LOOT_FADE_DURATION := 0.12
const ROLL_DURATION := 0.65
const CHAPTER_HOLD_DURATION := 0.35
const DEFEAT_FADE_DURATION := 0.55

const RESULT_WIN := &"win"
const RESULT_LOSE := &"lose"

const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const UIFactoryScript = preload("res://scripts/ui/ui_factory.gd")
const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const PixelPanelScene = preload("res://ui/components/pixel_panel.tscn")
const PixelVBoxScript = preload("res://ui/components/pixel_v_box.gd")
const PixelHBoxScript = preload("res://ui/components/pixel_h_box.gd")
const PixelMarginScript = preload("res://ui/components/pixel_margin.gd")
const PixelCenterScript = preload("res://ui/components/pixel_center.gd")
const PixelScrollScript = preload("res://ui/components/pixel_scroll.gd")
const CampaignModal = preload("res://scripts/scenes/campaign_modal.gd")
const SrpgUiScript = preload("res://ui/srpg/srpg_ui.gd")
const CampaignFormatScript = preload("res://scripts/scenes/campaign_format.gd")

const _DEFEAT_SHADER_CODE := """
shader_type canvas_item;
uniform sampler2D screen_texture : hint_screen_texture, repeat_disable, filter_nearest;
uniform float fade_amount = 0.0;
void fragment() {
	vec4 source = texture(screen_texture, SCREEN_UV);
	float grey = dot(source.rgb, vec3(0.299, 0.587, 0.114));
	vec3 faded = mix(source.rgb, vec3(grey) * 0.55, fade_amount);
	COLOR = vec4(faded, fade_amount);
}
"""

var _generation := 0
var _active_kind: StringName = &""
var _stage: Control
var _skip_button: Button
var _tweens: Array[Tween] = []

var _opening_modal: CampaignModal

var _result_root: Control
var _result_data: Dictionary = {}
var _survivors: Array = []
var _defeated: Array = []
var _cheer_sent: Array[bool] = []
var _collapse_sent: Array[bool] = []
var _loot_entries: Array[Dictionary] = []
var _loot_rows: Array[PanelContainer] = []
var _loot_sent: Array[bool] = []
var _exp_value: Label
var _gold_value: Label
var _chapter_card: PanelContainer
var _fade_material: ShaderMaterial


func _ready() -> void:
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	_ensure_widgets()


func _ensure_widgets() -> void:
	if is_instance_valid(_stage):
		return
	_stage = Control.new()
	_stage.name = "Stage"
	_stage.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_stage.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_stage)
	_skip_button = UIFactoryScript.button("跳过演出 (Space)", skip)
	_skip_button.name = "SkipButton"
	_skip_button.set_anchors_preset(Control.PRESET_BOTTOM_RIGHT)
	_skip_button.offset_left = -186.0
	_skip_button.offset_top = -58.0
	_skip_button.offset_right = -18.0
	_skip_button.offset_bottom = -18.0
	add_child(_skip_button)
	_skip_button.hide()


func is_playing() -> bool:
	return _active_kind != &""


func _input(event: InputEvent) -> void:
	if not is_playing() or is_showing_objectives():
		return
	if event is InputEventKey:
		var key := event as InputEventKey
		if key.pressed and not key.echo and key.keycode in [KEY_SPACE, KEY_ENTER, KEY_KP_ENTER, KEY_ESCAPE]:
			get_viewport().set_input_as_handled()
			skip()
	elif event is InputEventMouseButton:
		var mouse := event as InputEventMouseButton
		if mouse.pressed and mouse.button_index == MOUSE_BUTTON_LEFT:
			get_viewport().set_input_as_handled()
			skip()


func is_showing_objectives() -> bool:
	return _active_kind == &"opening"


## 战前确认由按钮或键盘焦点处理，遮罩点击不结束开场。
func play_opening(victory: String, defeat: String, background: Node = null) -> void:
	_ensure_widgets()
	var run_id := _begin(&"opening")
	_skip_button.hide()
	var conditions := SrpgUiScript.vbox(12)
	_add_condition(conditions, "VictoryCondition", "胜利条件", victory, UIThemeScript.SRPG_DARK_GOLD)
	_add_condition(conditions, "DefeatCondition", "失败条件", defeat, UIThemeScript.ERROR)
	_opening_modal = CampaignModal.new()
	_opening_modal.srpg_style = true
	_opening_modal.build("战斗目标", "", [
		{ "id": "start", "text": "开始战斗", "semantic": 0, "focus": true },
	], background, false, "", "", false, [], "", { "body": conditions, "ornate": true })
	_stage.add_child(_opening_modal)
	_opening_modal.chosen.connect(func(action: String) -> void: _finish(run_id, action != "start"))
	_opening_modal.open()
	await opening_finished


func confirm_opening() -> void:
	if is_showing_objectives():
		_opening_modal.close("start")


func _add_condition(parent: Container, node_name: String, heading: String, text: String, color: Color) -> void:
	var card := SrpgUiScript.info_card(Color(color, 0.60), 3, 10)
	var row := SrpgUiScript.vbox(4)
	var caption := SrpgUiScript.label(heading, ComponentThemeScript.SRPG_GOLD)
	caption.add_theme_color_override("font_color", color)
	row.add_child(caption)
	var description := SrpgUiScript.label(text, ComponentThemeScript.SRPG_TEXT, true)
	description.name = node_name
	row.add_child(description)
	card.add_child(row)
	parent.add_child(card)


## result 接受现有战斗的 win/lose（也兼容 victory/defeat）。
## data: { loot:Array, exp:int, gold:int, chapter_end:bool, chapter_title:String,
##         title:String, return_hint:String, level_ups:Array }；仅读取，
## 不改写逻辑数据。loot/level_ups 空时对应分节整体省略，不渲染占位行。
func play_result(result: StringName, data: Dictionary = {}, survivors: Array = [], defeated: Array = []) -> void:
	_ensure_widgets()
	var normalized := _normalize_result(result)
	_result_data = data.duplicate(true)
	_survivors = survivors.duplicate()
	_defeated = defeated.duplicate()
	var run_id := _begin(normalized)
	_build_result(normalized)
	print("[result_presentation] result=%s exp=%d gold=%d chapter=%s" % [normalized, int(_result_data.get(&"exp", 0)), int(_result_data.get(&"gold", 0)), str(bool(_result_data.get(&"chapter_end", false)))])
	if normalized == RESULT_LOSE:
		await _play_defeat(run_id)
	else:
		await _play_victory(run_id)


## 章节末是胜利结算的附加标题卡，不另造一套奖励流程。
func play_chapter_result(data: Dictionary = {}, survivors: Array = []) -> void:
	var chapter_data := data.duplicate(true)
	chapter_data[&"chapter_end"] = true
	await play_result(RESULT_WIN, chapter_data, survivors)


## 立即落到当前演出的最终状态并发出唯一完成信号；重复调用安全。
func skip() -> void:
	if not is_playing():
		return
	if is_showing_objectives():
		_opening_modal.close("skip")
		return
	_finish(_generation, true)


func _normalize_result(result: StringName) -> StringName:
	if result in [&"win", &"victory"]:
		return RESULT_WIN
	if result in [&"lose", &"defeat"]:
		return RESULT_LOSE
	push_warning("未知战斗结果 '%s'，按 lose 演出处理" % result)
	return RESULT_LOSE


func _begin(kind: StringName) -> int:
	if is_playing():
		skip()
	_generation += 1
	_active_kind = kind
	_clear_stage()
	mouse_filter = Control.MOUSE_FILTER_STOP
	_skip_button.show()
	return _generation


func _is_current(run_id: int) -> bool:
	return is_playing() and run_id == _generation


func _finish(run_id: int, skipped: bool) -> void:
	if not _is_current(run_id):
		return
	var finished_kind := _active_kind
	_active_kind = &""
	_generation += 1
	_kill_tweens()
	_skip_button.hide()
	print("[result_presentation] finished kind=%s skipped=%s" % [finished_kind, str(skipped)])
	if finished_kind == &"opening":
		_opening_modal = null
		mouse_filter = Control.MOUSE_FILTER_IGNORE
		opening_finished.emit(skipped)
	else:
		_finalize_result(finished_kind)
		# 结果面板保留到场景退出；屏蔽棋盘点击，但不再响应跳过键。
		mouse_filter = Control.MOUSE_FILTER_STOP
		result_finished.emit(finished_kind, skipped)


func _clear_stage() -> void:
	for child in _stage.get_children():
		(child as Control).hide()
		# 立即脱离当前舞台，避免新演出同帧找到/显示上一轮的节点。
		_stage.remove_child(child)
		child.queue_free()


func _track(tween: Tween) -> void:
	_tweens.append(tween)


func _kill_tweens() -> void:
	for tween in _tweens:
		if tween != null and tween.is_valid():
			tween.kill()
	_tweens.clear()


# ============================================================
# 胜利 / 失败 / 章节末
# ============================================================
func _build_result(kind: StringName) -> void:
	_loot_entries.clear()
	_loot_rows.clear()
	_loot_sent.clear()
	_cheer_sent.clear()
	_collapse_sent.clear()
	_exp_value = null
	_gold_value = null
	_chapter_card = null
	_fade_material = null
	for _unit in _survivors:
		_cheer_sent.append(false)
	for _unit in _defeated:
		_collapse_sent.append(false)

	_result_root = Control.new()
	_result_root.name = "Result"
	_result_root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_result_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_stage.add_child(_result_root)

	var fade := ColorRect.new()
	fade.name = "DefeatFade" if kind == RESULT_LOSE else "VictoryDim"
	fade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	fade.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_result_root.add_child(fade)
	if kind == RESULT_LOSE:
		var back_buffer := BackBufferCopy.new()
		back_buffer.copy_mode = BackBufferCopy.COPY_MODE_VIEWPORT
		_result_root.add_child(back_buffer)
		_result_root.move_child(back_buffer, 0)
		var shader := Shader.new()
		shader.code = _DEFEAT_SHADER_CODE
		_fade_material = ShaderMaterial.new()
		_fade_material.shader = shader
		_fade_material.set_shader_parameter("fade_amount", 0.0)
		fade.material = _fade_material
	else:
		fade.color = Color(UIThemeScript.BG, 0.64)

	var margin := PixelMarginScript.new()
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_result_root.add_child(margin)
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var center := PixelCenterScript.new()
	center.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_child(center)
	var panel = PixelPanelScene.instantiate()
	panel.name = "ResultPanel"
	panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	center.add_child(panel)
	var box := PixelVBoxScript.new()
	box.gap = ComponentThemeScript.SPACE_SM
	panel.get_content_slot().add_child(box)

	var title := UIFactoryScript.label(
		String(_result_data.get(&"title", "胜利！" if kind == RESULT_WIN else "败北…")), ComponentThemeScript.FONT_DISPLAY,
		UIThemeScript.TOAST_COLOR if kind == RESULT_WIN else UIThemeScript.ERROR)
	title.name = "ResultTitle"
	title.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(title)

	if kind == RESULT_WIN:
		var scroll := PixelScrollScript.new()
		scroll.name = "ResultScroll"
		box.add_child(scroll)
		var rewards := PixelVBoxScript.new()
		rewards.name = "ResultRewards"
		rewards.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		rewards.gap = ComponentThemeScript.SPACE_SM
		scroll.add_child(rewards)
		_build_victory_widgets(rewards)
		_fit_result_layout(panel, scroll, rewards)
	else:
		var hint := UIFactoryScript.label(
			String(_result_data.get(&"return_hint", "战斗结束 · 返回战场…")), ComponentThemeScript.FONT_BODY, UIThemeScript.TEXT_MAIN)
		hint.name = "ReturnHint"
		hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		box.add_child(hint)
		_fit_result_layout(panel)


## 结果卡宽度随视口变化；奖励列表按内容取高，并将上限限制在视口内。
func _fit_result_layout(panel: Control, scroll: ScrollContainer = null, rewards: Control = null) -> void:
	var fit := func():
		if not is_instance_valid(panel) or not panel.is_inside_tree():
			return
		var viewport := get_viewport().get_visible_rect().size
		var width := minf(ComponentThemeScript.SPACE_LG * 22.0, viewport.x - ComponentThemeScript.SPACE_LG * 4.0)
		panel.custom_minimum_size.x = maxf(width, 0.0)
		if scroll != null:
			var available := maxf(ComponentThemeScript.SPACE_LG * 3.0, viewport.y - ComponentThemeScript.SPACE_LG * 10.0)
			scroll.custom_minimum_size = Vector2(maxf(width - ComponentThemeScript.CARD_MARGIN * 4.0, 0.0), minf(maxf(rewards.get_combined_minimum_size().y, ComponentThemeScript.SPACE_LG * 3.0), available))
	fit.call_deferred()
	get_viewport().size_changed.connect(fit)
	if rewards != null:
		rewards.minimum_size_changed.connect(fit)
	panel.tree_exiting.connect(func():
		if get_viewport().size_changed.is_connected(fit):
			get_viewport().size_changed.disconnect(fit)
	)


func _build_victory_widgets(box: VBoxContainer) -> void:
	# 掉落空则整节省略（标题+列表都不渲染，不显示「（无）」占位）。
	_loot_entries = _normalized_loot()
	if not _loot_entries.is_empty():
		var loot_title := UIFactoryScript.label("战利品", ComponentThemeScript.FONT_BODY, UIThemeScript.ACCENT)
		box.add_child(loot_title)
		var loot_list := PixelVBoxScript.new()
		loot_list.gap = ComponentThemeScript.SPACE_XS
		loot_list.name = "LootList"
		box.add_child(loot_list)
		for index in range(_loot_entries.size()):
			var row = PixelPanelScene.instantiate()
			row.name = "Loot%d" % index
			row.visible = false
			row.modulate.a = 0.0
			row.mouse_filter = Control.MOUSE_FILTER_IGNORE
			loot_list.add_child(row)
			var label := UIFactoryScript.label(_loot_text(_loot_entries[index]), ComponentThemeScript.FONT_BODY, UIThemeScript.TEXT_MAIN)
			label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
			row.get_content_slot().add_child(label)
			_loot_rows.append(row)
			_loot_sent.append(false)

	var stats := PixelHBoxScript.new()
	stats.alignment = BoxContainer.ALIGNMENT_CENTER
	stats.gap = ComponentThemeScript.SPACE_LG
	box.add_child(stats)
	_exp_value = _add_reward_counter(stats, "EXP", "ExpValue")
	_gold_value = _add_reward_counter(stats, "金币", "GoldValue")
	_exp_value.text = "0"
	_gold_value.text = "0"

	# 成长分节：level_ups 非空才渲染（真实 receipt 差分，非 campaign 为空数组
	# 不虚构）；行静态可见（不走掉落逐行 reveal 时间轴），文案复用
	# CampaignFormat.level_up_lines 与 Hub 收据一致。
	var growth_lines := CampaignFormatScript.level_up_lines(_result_data.get(&"level_ups", []))
	if not growth_lines.is_empty():
		var growth_title := UIFactoryScript.label("成长", ComponentThemeScript.FONT_BODY, UIThemeScript.ACCENT)
		growth_title.name = "GrowthTitle"
		box.add_child(growth_title)
		var growth_list := PixelVBoxScript.new()
		growth_list.gap = ComponentThemeScript.SPACE_XS
		growth_list.name = "GrowthList"
		box.add_child(growth_list)
		for index in range(growth_lines.size()):
			var grow_row = PixelPanelScene.instantiate()
			grow_row.name = "LevelUp_%d" % index
			grow_row.mouse_filter = Control.MOUSE_FILTER_IGNORE
			growth_list.add_child(grow_row)
			var grow_label := UIFactoryScript.label(String(growth_lines[index]), ComponentThemeScript.FONT_BODY, UIThemeScript.TEXT_MAIN)
			grow_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
			grow_row.get_content_slot().add_child(grow_label)

	_chapter_card = PixelPanelScene.instantiate()
	_chapter_card.name = "ChapterCard"
	_chapter_card.visible = false
	box.add_child(_chapter_card)
	var chapter_box := PixelVBoxScript.new()
	chapter_box.gap = ComponentThemeScript.SPACE_XS
	(_chapter_card.call("get_content_slot") as Container).add_child(chapter_box)
	var chapter_title := UIFactoryScript.label("章节完成", ComponentThemeScript.FONT_TITLE, UIThemeScript.TOAST_COLOR)
	chapter_title.name = "ChapterTitle"
	chapter_title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	chapter_box.add_child(chapter_title)
	var chapter_name := UIFactoryScript.label(
		String(_result_data.get(&"chapter_title", "")), ComponentThemeScript.FONT_BODY, UIThemeScript.TEXT_MAIN)
	chapter_name.name = "ChapterName"
	chapter_name.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	chapter_name.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	chapter_box.add_child(chapter_name)


func _add_reward_counter(parent: HBoxContainer, caption: String, value_name: String) -> Label:
	var pair := PixelHBoxScript.new()
	pair.gap = ComponentThemeScript.SPACE_SM
	parent.add_child(pair)
	var caption_label := UIFactoryScript.label(caption, ComponentThemeScript.FONT_BODY, UIThemeScript.TEXT_MAIN)
	pair.add_child(caption_label)
	var value := UIFactoryScript.label("", ComponentThemeScript.FONT_TITLE, UIThemeScript.TOAST_COLOR)
	value.name = value_name
	value.custom_minimum_size = Vector2(ComponentThemeScript.SPACE_LG * 3.0, 0)
	pair.add_child(value)
	return value


func _play_victory(run_id: int) -> void:
	sound_requested.emit(&"victory")
	if not _is_current(run_id):
		return
	for index in range(_survivors.size()):
		if not _is_current(run_id):
			return
		_emit_cheer(index)
	for index in range(_loot_rows.size()):
		if not _is_current(run_id):
			return
		_reveal_loot(index, true)
		await get_tree().create_timer(LOOT_INTERVAL).timeout
	if not _is_current(run_id):
		return
	_roll_rewards()
	await get_tree().create_timer(ROLL_DURATION).timeout
	if not _is_current(run_id):
		return
	_set_reward_values_final()
	if bool(_result_data.get(&"chapter_end", false)):
		_chapter_card.show()
		sound_requested.emit(&"chapter_end")
		await get_tree().create_timer(CHAPTER_HOLD_DURATION).timeout
	if _is_current(run_id):
		_finish(run_id, false)


func _play_defeat(run_id: int) -> void:
	sound_requested.emit(&"defeat")
	if not _is_current(run_id):
		return
	for index in range(_defeated.size()):
		if not _is_current(run_id):
			return
		_emit_collapse(index)
	var tween := create_tween()
	tween.tween_method(_set_defeat_fade, 0.0, 1.0, DEFEAT_FADE_DURATION)
	_track(tween)
	await get_tree().create_timer(DEFEAT_FADE_DURATION).timeout
	if _is_current(run_id):
		_set_defeat_fade(1.0)
		_finish(run_id, false)


func _emit_cheer(index: int) -> void:
	if index < 0 or index >= _survivors.size() or _cheer_sent[index]:
		return
	_cheer_sent[index] = true
	var unit: Dictionary = _survivors[index]
	cheer_requested.emit(unit)


func _emit_collapse(index: int) -> void:
	if index < 0 or index >= _defeated.size() or _collapse_sent[index]:
		return
	_collapse_sent[index] = true
	var unit: Dictionary = _defeated[index]
	collapse_requested.emit(unit)


func _reveal_loot(index: int, with_sound: bool) -> void:
	if index < 0 or index >= _loot_rows.size():
		return
	var row := _loot_rows[index]
	if _loot_sent[index]:
		if not with_sound:
			row.show()
			row.modulate.a = 1.0
			row.scale = Vector2.ONE
		return
	_loot_sent[index] = true
	row.show()
	if with_sound:
		row.modulate.a = 0.0
		row.scale = Vector2(0.96, 0.96)
		var tween := create_tween()
		tween.set_parallel(true)
		tween.tween_property(row, "modulate:a", 1.0, LOOT_FADE_DURATION)
		tween.tween_property(row, "scale", Vector2.ONE, LOOT_FADE_DURATION)
		_track(tween)
	else:
		row.modulate.a = 1.0
		row.scale = Vector2.ONE
	var run_id := _generation
	loot_shown.emit(_loot_entries[index], index)
	if with_sound and _is_current(run_id):
		sound_requested.emit(&"loot")


func _roll_rewards() -> void:
	_exp_value.text = "0"
	_gold_value.text = "0"
	var tween := create_tween()
	tween.set_parallel(true)
	tween.tween_method(_set_exp_display, 0.0, float(int(_result_data.get(&"exp", 0))), ROLL_DURATION).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	tween.tween_method(_set_gold_display, 0.0, float(int(_result_data.get(&"gold", 0))), ROLL_DURATION).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	_track(tween)


func _set_exp_display(value: float) -> void:
	if is_instance_valid(_exp_value):
		_exp_value.text = str(int(round(value)))


func _set_gold_display(value: float) -> void:
	if is_instance_valid(_gold_value):
		_gold_value.text = str(int(round(value)))


func _set_reward_values_final() -> void:
	if is_instance_valid(_exp_value):
		_exp_value.text = str(int(_result_data.get(&"exp", 0)))
	if is_instance_valid(_gold_value):
		_gold_value.text = str(int(_result_data.get(&"gold", 0)))


func _set_defeat_fade(value: float) -> void:
	if _fade_material != null:
		_fade_material.set_shader_parameter("fade_amount", clampf(value, 0.0, 1.0))


func _finalize_result(kind: StringName) -> void:
	if kind == RESULT_LOSE:
		for index in range(_defeated.size()):
			_emit_collapse(index)
		_set_defeat_fade(1.0)
		return
	for index in range(_survivors.size()):
		_emit_cheer(index)
	for index in range(_loot_rows.size()):
		_reveal_loot(index, false)
	_set_reward_values_final()
	if bool(_result_data.get(&"chapter_end", false)) and is_instance_valid(_chapter_card):
		_chapter_card.show()


func _normalized_loot() -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	var raw_loot: Variant = _result_data.get(&"loot", [])
	if not raw_loot is Array:
		return result
	for raw in raw_loot:
		if raw is Dictionary:
			result.append((raw as Dictionary).duplicate(true))
		else:
			result.append({&"name": String(raw), &"count": 1})
	return result


func _loot_text(entry: Dictionary) -> String:
	var item_name := String(entry.get(&"name", entry.get(&"item_name", entry.get(&"id", entry.get(&"item_id", "战利品")))))
	var count := int(entry.get(&"count", entry.get(&"quantity", entry.get(&"amount", 1))))
	return "%s ×%d" % [item_name, count]
