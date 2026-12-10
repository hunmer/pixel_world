## tests/hint_bar_contract.gd — 可复用操作提示条（hint_bar.gd）契约
##
## 跑法：godot --headless --path . --script res://tests/hint_bar_contract.gd
## 覆盖：
##   1. 组件本体：_init 自建 HelpFlow；set_title/add_hint 构建
##      HelpTitle + Hint%d(Keycap/Key/Action)；全树 MOUSE_FILTER_IGNORE。
##   2. game_hud 复用组件（静态源检查——本机 --script 模式下 Settings
##      autoload 编不过 game_hud.gd，HUD 运行态断言由 Godot MCP
##      dbg_launch + runtime_assert_* 覆盖，见 AGENTS.md）。

extends SceneTree

const HintBarScript = preload("res://scripts/hint_bar.gd")

var failures: Array[String] = []


func _expect(condition: bool, message: String) -> void:
	if not condition:
		failures.append(message)


func _initialize() -> void:
	call_deferred("_run")


func _assert_ignore_tree(node: Node) -> void:
	if node is Control:
		_expect(
			(node as Control).mouse_filter == Control.MOUSE_FILTER_IGNORE,
			"提示条拦截了输入: " + str(node.get_path())
		)
	for child in node.get_children():
		_assert_ignore_tree(child)


func _run() -> void:
	# ---- 1. 组件本体 ----
	var bar := HintBarScript.new()
	bar.name = "HelpPanel"
	root.add_child(bar)
	await process_frame
	var flow := bar.get_node_or_null("HelpFlow") as HFlowContainer
	_expect(flow != null, "组件内建 HelpFlow（HFlowContainer）")
	if flow != null:
		bar.set_title("操作")
		for i in 10:
			bar.add_hint("K%d" % i, "动作%d" % i)
		_expect(flow.get_child_count() == 11,
			"标题 + 10 条 = 11 个子节点（实际 %d）" % flow.get_child_count())
		var has_keycap := false
		for child in flow.get_children():
			var key_label := child.get_node_or_null("Keycap/Key")
			var action_label := child.get_node_or_null("Action")
			if key_label != null and action_label != null \
					and key_label.text == "K3" and action_label.text == "动作3":
				has_keycap = true
		_expect(has_keycap, "Keycap/Key/Action 节点结构保持（game_hud_contract 依赖）")
		_assert_ignore_tree(bar)
	bar.queue_free()
	await process_frame

	# ---- 2. game_hud 复用组件 ----
	var src := FileAccess.open("res://scripts/game_hud.gd", FileAccess.READ)
	if src != null:
		var text := src.get_as_text()
		src.close()
		_expect(text.contains("res://scripts/hint_bar.gd"),
			"game_hud.gd 引用 hint_bar 组件（真复用非复制）")
		_expect(not text.contains("func _add_hint("),
			"game_hud.gd 不再自建 hint 节点（已抽离到组件）")
	else:
		_expect(false, "game_hud.gd 可读")

	_finish()


func _finish() -> void:
	if failures.is_empty():
		print("HINT_BAR_CONTRACT_OK")
		quit(0)
	else:
		for failure in failures:
			push_error(failure)
		quit(1)
