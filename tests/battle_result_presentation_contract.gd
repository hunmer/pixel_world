## tests/battle_result_presentation_contract.gd — 开战/胜负/章节末演出 UI 契约
## 运行：godot --headless --path . --script res://tests/battle_result_presentation_contract.gd
## 覆盖：战前条件弹窗与确认、结算自然完成与立即跳过、奖励只读与最终值、失败褪色/倒地钩子、
##       键盘跳过、BattleUI 公开包装、完成信号幂等。
extends SceneTree

const PresentationScript = preload("res://scripts/battle/result_presentation.gd")
# BattleUI 依赖 Settings autoload，须等 SceneTree 启动后再加载。
const BATTLE_UI_PATH := "res://scripts/battle/battle_ui.gd"
const ResultStageScript = preload("res://scripts/battle/battle_result_stage.gd")
const UnitSpriteScript = preload("res://scripts/iso/unit_sprite.gd")

var failures: Array[String] = []


func _expect(condition: bool, message: String) -> void:
	if not condition:
		failures.append(message)


func _initialize() -> void:
	call_deferred("_run")


func _noop() -> void:
	pass


func _label(presentation: Node, node_name: String) -> Label:
	return presentation.find_child(node_name, true, false) as Label


func _flush_frames() -> void:
	await process_frame
	await process_frame


func _run() -> void:
	root.size = Vector2i(1280, 720)
	var presentation := PresentationScript.new()
	_expect(presentation != null, "ResultPresentation 可实例化")
	if presentation == null:
		_finish(presentation)
		return
	root.add_child(presentation)
	await _flush_frames()
	_expect(not presentation.is_playing(), "初始无活动演出")

	await _test_opening(presentation)
	await _test_victory_natural(presentation)
	await _test_chapter_skip(presentation)
	await _test_defeat_key_skip(presentation)
	await _test_battle_ui_wrapper()
	await _test_restore_after_release()

	_finish(presentation)


func _test_opening(presentation: PresentationScript) -> void:
	var finished: Array[bool] = []
	var record := func(skipped: bool): finished.append(skipped)
	presentation.opening_finished.connect(record)
	presentation.play_opening("击败首领「影刃」", "我方全军阵亡")
	await _flush_frames()
	_expect(presentation.is_showing_objectives(), "胜负条件弹窗等待确认")
	_expect(_label(presentation, "VictoryCondition").text == "击败首领「影刃」", "展示传入的胜利条件")
	_expect(_label(presentation, "DefeatCondition").text == "我方全军阵亡", "展示传入的失败条件")
	var border := presentation.find_child("OrnateBorder", true, false) as Panel
	var panel := presentation.find_child("SrpgModalPanel", true, false) as PanelContainer
	_expect(border != null and border.get_theme_stylebox("panel") is StyleBoxTexture,
		"弹窗使用战棋九宫格边框")
	_expect(border != null and border.get_global_rect().is_equal_approx(panel.get_global_rect()),
		"装饰边框覆盖整个面板")
	var backdrop_click := InputEventMouseButton.new()
	backdrop_click.button_index = MOUSE_BUTTON_LEFT
	backdrop_click.pressed = true
	presentation._input(backdrop_click)
	_expect(finished.is_empty() and presentation.is_showing_objectives(), "点击遮罩不跳过战前确认")
	var confirm := presentation.find_child("Action_start", true, false) as Button
	_expect(confirm.has_focus(), "开始战斗按钮取得焦点")
	confirm.pressed.emit()
	presentation.confirm_opening()
	_expect(finished == [false], "确认只触发一次开场完成")
	_expect(not presentation.is_playing() and presentation.find_child("CampaignModal", true, false) == null,
		"确认后关闭弹窗并解除活动态")
	_expect(presentation.mouse_filter == Control.MOUSE_FILTER_IGNORE, "确认后恢复战场输入")
	presentation.opening_finished.disconnect(record)
	await _flush_frames()


func _test_victory_natural(presentation: PresentationScript) -> void:
	var loot: Array[String] = []
	var cheers: Array[String] = []
	var finished: Array = []
	presentation.loot_shown.connect(func(entry: Dictionary, _index: int): loot.append(String(entry.name)))
	presentation.cheer_requested.connect(func(unit: Dictionary): cheers.append(String(unit.id)))
	presentation.result_finished.connect(func(result: StringName, skipped: bool): finished.append([result, skipped]))
	var data := {
		&"loot": [{&"name": "铁剑", &"count": 1}, {&"name": "回复药", &"count": 2}],
		&"exp": 90,
		&"gold": 30,
	}
	presentation.play_result(&"win", data, [{&"id": &"p1"}, {&"id": &"p2"}])
	_expect(cheers == ["p1", "p2"], "胜利为每个存活单位发欢呼钩子")
	_expect(presentation._loot_rows.size() == 2, "按已有战利品创建两行")
	_expect(presentation._loot_rows[0].visible and not presentation._loot_rows[1].visible, "战利品逐条弹出")
	await create_timer(1.35).timeout
	_expect(loot == ["铁剑", "回复药"], "自然结算按顺序展示全部战利品")
	_expect(finished == [[&"win", false]], "胜利自然完成信号一次")
	_expect(_label(presentation, "ExpValue") != null and _label(presentation, "ExpValue").text == "90", "EXP 滚动结束落最终值")
	_expect(_label(presentation, "GoldValue") != null and _label(presentation, "GoldValue").text == "30", "金币滚动结束落最终值")
	_expect(not presentation.is_playing(), "胜利自然完成后无活动协程")
	_expect(presentation._result_root.visible and presentation.mouse_filter == Control.MOUSE_FILTER_STOP, "结果保留并屏蔽棋盘点击")
	for connection in presentation.loot_shown.get_connections():
		presentation.loot_shown.disconnect(connection.callable)
	for connection in presentation.cheer_requested.get_connections():
		presentation.cheer_requested.disconnect(connection.callable)
	for connection in presentation.result_finished.get_connections():
		presentation.result_finished.disconnect(connection.callable)
	await _flush_frames()


func _test_chapter_skip(presentation: PresentationScript) -> void:
	var loot_count := [0]
	var finished: Array = []
	presentation.loot_shown.connect(func(_entry: Dictionary, _index: int): loot_count[0] += 1)
	presentation.result_finished.connect(func(result: StringName, skipped: bool): finished.append([result, skipped]))
	var data := {
		&"loot": [{&"item_id": &"iron_sword", &"quantity": 2}, {&"item_name": "水晶", &"amount": 1}],
		&"exp": 120,
		&"gold": 45,
		&"chapter_title": "第二章 · 风止之谷",
	}
	var before := data.duplicate(true)
	presentation.play_chapter_result(data, [{&"id": &"p1"}])
	presentation.skip()
	_expect(data == before, "演出不修改调用方奖励数据")
	_expect(loot_count[0] == 2, "章节跳过补齐逐条战利品事件")
	_expect(finished == [[&"win", true]], "章节结果复用 win 且 skipped=true")
	_expect(_label(presentation, "ExpValue").text == "120" and _label(presentation, "GoldValue").text == "45", "跳过滚动直接落 EXP/金币最终值")
	for row in presentation._loot_rows:
		_expect(row.visible and is_equal_approx(row.modulate.a, 1.0), "跳过战利品落最终可见状态")
	_expect(presentation._chapter_card.visible, "章节末标题卡跳过也显示")
	_expect(_label(presentation, "ChapterName").text == "第二章 · 风止之谷", "章节标题卡使用传入章节名")
	_expect(not presentation.get_node("SkipButton").visible, "完成后隐藏跳过按钮")
	presentation.skip()
	await create_timer(0.90).timeout
	_expect(finished.size() == 1 and loot_count[0] == 2, "章节旧协程不会二次完成或发奖事件")
	for connection in presentation.loot_shown.get_connections():
		presentation.loot_shown.disconnect(connection.callable)
	for connection in presentation.result_finished.get_connections():
		presentation.result_finished.disconnect(connection.callable)
	await _flush_frames()


func _test_defeat_key_skip(presentation: PresentationScript) -> void:
	var collapsed: Array[String] = []
	var finished: Array = []
	presentation.collapse_requested.connect(func(unit: Dictionary): collapsed.append(String(unit.id)))
	presentation.result_finished.connect(func(result: StringName, skipped: bool): finished.append([result, skipped]))
	presentation.play_result(&"lose", {&"return_hint": "返回世界地图"}, [], [{&"id": &"p1"}, {&"id": &"p2"}])
	var event := InputEventKey.new()
	event.keycode = KEY_SPACE
	event.pressed = true
	presentation._input(event)
	_expect(collapsed == ["p1", "p2"], "失败为每个指定单位发倒地钩子")
	_expect(finished == [[&"lose", true]], "Space 可跳过失败且只完成一次")
	_expect(is_equal_approx(float(presentation._fade_material.get_shader_parameter("fade_amount")), 1.0), "失败跳过直接落完全褪色")
	_expect(_label(presentation, "ReturnHint").text == "返回世界地图", "失败显示传入返回提示")
	await create_timer(0.70).timeout
	_expect(finished.size() == 1, "失败褪色旧协程不重复完成")
	for connection in presentation.collapse_requested.get_connections():
		presentation.collapse_requested.disconnect(connection.callable)
	for connection in presentation.result_finished.get_connections():
		presentation.result_finished.disconnect(connection.callable)
	await _flush_frames()


func _test_battle_ui_wrapper() -> void:
	var ui: Node = load(BATTLE_UI_PATH).new()
	root.add_child(ui)
	ui.build(Callable(self, "_noop"), Callable(self, "_noop"), Callable(self, "_noop"))
	await _flush_frames()
	_expect(ui.result_presentation != null, "BattleUI.build 初始化 ResultPresentation")
	var finished: Array = []
	ui.presentation_finished.connect(func(kind: StringName, skipped: bool): finished.append([kind, skipped]))
	ui.play_chapter_result({&"chapter_title": "终章", &"exp": 7, &"gold": 3})
	ui.skip_presentation()
	_expect(finished == [[&"win", true]], "BattleUI 转发通用完成信号")
	_expect(not ui.is_presentation_active(), "BattleUI 活动态查询与跳过一致")
	_expect(ui.phase_label.text == "章节完成 · 结算", "BattleUI 章节末更新回合标题")
	_expect(ui.end_turn_btn.disabled, "结算禁用结束回合")
	await _flush_frames()
	ui.queue_free()
	await _flush_frames()


## 定向回归：败北/退出链路里场景拆除可能先 free 捕获时记录的 sprite 或其
## 子节点，restore 必须跳过已释放对象并继续恢复其余单位（原实现对 freed
## 对象执行 as 窄化抛 "Trying to cast a freed object"，错误中断 restore：
## 存活单位不再恢复且 states 不清空——正是发行验收日志中
## battle_result_stage.gd restore 的败北崩溃）。两条子用例分别覆盖
## children 条目先释放与 sprite 本体先释放。
func _test_restore_after_release() -> void:
	var stage: Node = ResultStageScript.new()
	root.add_child(stage)
	var sprites: Dictionary = {}
	for unit_id: StringName in [&"ra_a", &"ra_b"]:
		var sprite: Node = UnitSpriteScript.new()
		sprite.unit = {&"id": unit_id}
		sprite.portrait = Sprite3D.new()
		sprite.add_child(sprite.portrait)
		# 捕获面需要的可恢复子节点：状态图标/回合数字的等价物。
		sprite.add_child(Sprite3D.new() if unit_id == &"ra_a" else Label3D.new())
		root.add_child(sprite)
		sprites[unit_id] = sprite
	await _flush_frames()
	stage.setup(sprites)
	# 演出改写姿态：A 欢呼（位置上抛 tween）、B 倒地（立绘 rotation:z tween）。
	stage.cheer({&"id": &"ra_a"})
	stage.collapse({&"id": &"ra_b"})
	_expect(stage.states.has(&"ra_a") and stage.states.has(&"ra_b"), "欢呼/倒地捕获两单位姿态")
	var captured_position: Vector3 = sprites[&"ra_b"].global_position
	await _flush_frames()

	# 用例 1：A 的一个已捕获子节点在 restore 前被释放（场景拆除语义）。
	var freed_child: Node = sprites[&"ra_a"].get_child(sprites[&"ra_a"].get_child_count() - 1)
	freed_child.free()
	stage.restore()
	_expect(stage.states.is_empty(), "child 先释放后 restore 走完全程并清空 states")
	_expect(
		sprites[&"ra_b"].global_position.is_equal_approx(captured_position)
			and is_zero_approx(sprites[&"ra_b"].portrait.rotation.z),
		"child 先释放不影响存活单位恢复位置与立绘角度",
	)

	# 用例 2：重新捕获后，A 的 sprite 本体（含全部子节点）在 restore 前被释放。
	stage.cheer({&"id": &"ra_a"})
	stage.collapse({&"id": &"ra_b"})
	_expect(stage.states.has(&"ra_a") and stage.states.has(&"ra_b"), "重演再次捕获两单位姿态")
	sprites[&"ra_b"].global_position = captured_position + Vector3(0.3, 0.0, 0.0)
	sprites[&"ra_a"].free()
	stage.restore()
	_expect(stage.states.is_empty(), "sprite 先释放后 restore 走完全程并清空 states")
	_expect(
		sprites[&"ra_b"].global_position.is_equal_approx(captured_position),
		"sprite 先释放不影响存活单位恢复位置",
	)
	for sprite in sprites.values():
		if is_instance_valid(sprite):
			sprite.queue_free()
	stage.queue_free()
	await _flush_frames()


func _finish(presentation: Node) -> void:
	if is_instance_valid(presentation):
		presentation.queue_free()
		await process_frame
	if failures.is_empty():
		print("BATTLE_RESULT_PRESENTATION_CONTRACT_OK")
		quit(0)
	else:
		for failure in failures:
			push_error(failure)
		quit(1)
