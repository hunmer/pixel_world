## 独立演示的 SRPG 对话布局、逐字推进、滚动与重播。
extends SceneTree

const STATE_TYPING := 0
const STATE_WAITING := 1
const STATE_ENDED := 2

var _fail_count := 0


func _initialize() -> void:
	call_deferred("_run")


func _check(condition: bool, message: String) -> void:
	if not condition:
		_fail_count += 1
		push_error(message)


func _confirm_key() -> InputEventKey:
	var event := InputEventKey.new()
	event.keycode = KEY_SPACE
	event.physical_keycode = KEY_SPACE
	event.pressed = true
	return event


func _mouse_button(index: MouseButton, position: Vector2, pressed := true) -> InputEventMouseButton:
	var event := InputEventMouseButton.new()
	event.button_index = index
	event.position = position
	event.pressed = pressed
	return event


func _check_layout(shell: Control, panel: Control, left: Control, right: Control, scroll: Control, advance: Control) -> void:
	var bounds := shell.get_global_rect().grow(0.5)
	var panel_rect := panel.get_global_rect()
	var left_rect := left.get_global_rect()
	var right_rect := right.get_global_rect()
	_check(bounds.encloses(panel_rect) and bounds.encloses(left_rect) and bounds.encloses(right_rect), "面板及立绘均在场景边界内")
	_check(left_rect.size.x > 0 and left_rect.size.y > 0 and not left_rect.intersects(right_rect), "左右立绘可见且互不重叠")
	_check(left_rect.end.y <= panel_rect.position.y and right_rect.end.y <= panel_rect.position.y, "立绘贴合对话框上沿")
	_check(panel_rect.encloses(scroll.get_global_rect()) and panel_rect.encloses(advance.get_global_rect()), "正文滚动区及继续按钮在对话框内")


func _run() -> void:
	var sfx := root.get_node_or_null("Sfx")
	var button_audio := Callable(sfx, "_on_node_added")
	var audio_connected := sfx != null and node_added.is_connected(button_audio)
	if audio_connected:
		node_added.disconnect(button_audio)
	var scene = load("res://scenes/DialogueDemo.tscn").instantiate()
	var shell := Control.new()
	shell.size = Vector2(1024, 640)
	root.add_child(shell)
	shell.add_child(scene)
	var panel := scene.find_child("DialoguePanel", true, false) as SrpgFrame
	var heading := scene.find_child("DialogueHeading", true, false) as Label
	var text := scene.find_child("DialogueText", true, false) as Label
	var hint := scene.find_child("DialogueHint", true, false) as Label
	var scroll := scene.find_child("DialogueTextScroll", true, false) as ScrollContainer
	var advance := scene.find_child("DialogueAdvance", true, false) as SrpgButton
	var left := scene.find_child("DialogueLeftPortrait", true, false) as TextureRect
	var right := scene.find_child("DialogueRightPortrait", true, false) as TextureRect
	_check(panel != null and heading != null and text != null and hint != null and scroll != null
		and advance != null and left != null and right != null, "演示使用完整的 SRPG 对话组件")
	if _fail_count > 0:
		if audio_connected:
			node_added.connect(button_audio)
		quit(1)
		return
	advance.click_sfx_enabled = false
	advance.hover_sfx_enabled = false
	_check(text.visible_characters == 0 and scene.debug_state()["state"] == STATE_TYPING, "首句从首字开始显示")
	_check(heading.text == "罗恩 · 见习骑士" and heading.get_theme_color("font_color") == Color("#66DBD8"), "发言名和角色色来自数据")
	_check(left.texture != null and right.texture != null and left.modulate.a > right.modulate.a, "原立绘已载入且首位角色高亮")
	for index in range(6):
		await process_frame
	var typed := float(scene.debug_state()["typed_chars"])
	_check(typed > 0.0 and typed < text.text.length(), "文本随帧推进逐字显示")
	_check_layout(shell, panel, left, right, scroll, advance)

	scene._unhandled_input(_confirm_key())
	_check(text.visible_characters == -1 and scene.debug_state()["line_index"] == 0
		and scene.debug_state()["state"] == STATE_WAITING and hint.text.contains("继续"), "空格补全本句")
	scene._unhandled_input(_confirm_key())
	_check(scene.debug_state()["line_index"] == 1 and text.visible_characters == 0, "再次按键转入下一句")
	_check(heading.text == "莉娅 · 精灵法师" and heading.get_theme_color("font_color") == Color("#FFB866")
		and right.modulate.a > left.modulate.a, "发言名、角色色与立绘高亮随台词切换")

	var text_point := scroll.get_global_rect().get_center()
	for _click in range(2):
		root.push_input(_mouse_button(MOUSE_BUTTON_LEFT, text_point), true)
		root.push_input(_mouse_button(MOUSE_BUTTON_LEFT, text_point, false), true)
	_check(scene.debug_state()["line_index"] == 2 and scene.debug_state()["state"] == STATE_TYPING,
		"点击正文两次分别补全和继续")
	var echo := _confirm_key()
	echo.echo = true
	scene._unhandled_input(echo)
	_check(scene.debug_state()["state"] == STATE_TYPING, "按键长按不跳句")

	var guard := 0
	while scene.debug_state()["state"] != STATE_ENDED and guard < 100:
		advance.pressed.emit()
		guard += 1
	_check(heading.text == "对话结束" and advance.text == "重播对话" and text.text.is_empty(), "末句后显示重播入口")
	advance.pressed.emit()
	_check(scene.debug_state()["line_index"] == 0 and text.visible_characters == 0 and advance.text == "继续", "重播回到首句")

	shell.size = Vector2(620, 420)
	scene._lines[0]["text"] = ("在窄窗口内检查长台词的换行和滚动。\n").repeat(15)
	scene._on_replay()
	advance.pressed.emit()
	await process_frame
	await process_frame
	_check_layout(shell, panel, left, right, scroll, advance)
	var last_button_rect := advance.get_global_rect()
	root.push_input(_mouse_button(MOUSE_BUTTON_WHEEL_DOWN, scroll.get_global_rect().get_center()), true)
	await process_frame
	_check(scroll.scroll_vertical > 0, "窄窗口长台词可用鼠标滚轮滚动")
	var scrollbar := scroll.get_v_scroll_bar()
	scroll.scroll_vertical = int(scrollbar.max_value)
	await process_frame
	_check(is_equal_approx(scrollbar.value, scrollbar.max_value - scrollbar.page), "可滚到台词末尾")
	_check(advance.get_global_rect() == last_button_rect, "滚动时继续按钮固定")
	advance.pressed.emit()
	_check(scroll.scroll_vertical == 0 and scene.debug_state()["line_index"] == 1, "下一句从顶部开始")

	shell.queue_free()
	await process_frame
	if audio_connected:
		node_added.connect(button_audio)
	if _fail_count == 0:
		print("DIALOGUE_DEMO_CONTRACT_OK")
	quit(0 if _fail_count == 0 else 1)
