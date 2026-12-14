## 章回流程播放器，支持工作台独立预览与战役开场。
extends Control

const FlowData := preload("res://scripts/story/story_flow_preview_data.gd")
const Overlay := preload("res://scripts/battle/story_captions_overlay.gd")
const DialogueView := preload("res://ui/srpg/views/srpg_dialogue_view.gd")
const Ui := preload("res://ui/srpg/srpg_ui.gd")
const Palette := preload("res://scripts/ui/ui_theme.gd")
const ThemeTokens := preload("res://ui/theme/component_theme.gd")

signal completed(success: bool)
signal first_group_finished

var embedded := false
var state := "idle"
var current_step := ""
var destination_map := ""
var chapter_name := ""
var _payload: Dictionary
var _groups := {}
var _group_options: Array[Dictionary] = []
var _visited := {}
var _flow: FlowData
var _panel: DialogueView
var _dialogue: Overlay
var _video: VideoStreamPlayer
var _video_frame: AspectRatioContainer
var _video_toolbar: Control
var _allowed_choices: Dictionary = {}
var _dialogue_choice := ""


func _ready() -> void:
	var backdrop := ColorRect.new()
	backdrop.color = Palette.SRPG_DEEP_INK
	backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(Ui.full_rect(backdrop))
	_video_frame = AspectRatioContainer.new()
	_video_frame.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(Ui.full_rect(_video_frame))
	_video = VideoStreamPlayer.new()
	_video.name = "PreviewVideo"
	_video.expand = true
	_video.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_video.finished.connect(_complete_step)
	_video_frame.add_child(_video)
	_video_frame.hide()
	var margin := Ui.campaign_page_margin()
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(margin)
	_video_toolbar = margin
	var skip := Ui.button("跳过视频", "", ThemeTokens.SRPG_PLAQUE_SECONDARY)
	skip.size_flags_horizontal = Control.SIZE_SHRINK_END
	skip.size_flags_vertical = Control.SIZE_SHRINK_END
	skip.pressed.connect(_complete_step)
	margin.add_child(skip)
	_video_toolbar.hide()
	_panel = DialogueView.new()
	_panel.name = "PreviewStatus"
	_panel.action_requested.connect(_on_panel_action)
	add_child(_panel)
	if embedded:
		return
	var input_path := CmdArgs.get_string("story-flow-preview", "")
	if input_path.is_empty():
		_show_panel("章回流程预览", "请从游戏档案工作台启动预览。")
		return
	var input := FileAccess.open(input_path, FileAccess.READ)
	if input == null:
		_fail("无法打开预览文件。")
		return
	var payload: Variant = JSON.parse_string(input.get_as_text())
	if not payload is Dictionary:
		_fail("预览文件不是合法的 JSON 对象。")
		return
	start_preview(payload)


func start_preview(payload: Dictionary) -> void:
	if state != "idle":
		return
	_payload = payload.duplicate()
	if embedded:
		for group: Dictionary in payload.get("nextFlows", []):
			_groups[group.id] = group
	_start_group(payload.get("flow", {}), payload.get("skipFirst", false))


func _start_group(group: Dictionary, skip := false) -> void:
	_panel.hide()
	_payload.flow = group
	_group_options.clear()
	chapter_name = str(group.get("name", ""))
	if embedded:
		var id := str(group.get("id", ""))
		if _visited.has(id):
			_fail("章节连线形成循环：%s" % chapter_name)
			return
		_visited[id] = true
		var playable := false
		for node: Dictionary in group.get("nodes", []):
			if node.kind in FlowData.PLAYABLE:
				playable = true
			elif node.kind == "map" and destination_map.is_empty():
				destination_map = str(node.refId)
		if destination_map.is_empty():
			for edge: Dictionary in group.get("transitions", []):
				var next: Dictionary = _groups.get(edge.to, {})
				_group_options.append({"id": edge.to, "label": edge.get("label", next.get("name", edge.to))})
		if skip or not playable:
			state = "transition"
			_finish_group.call_deferred()
			return
	_flow = FlowData.new(_payload)
	if not embedded:
		get_window().title = "章回流程预览 · %s" % _flow.title
	# The project's default looping BGM is an autoload. Keep it out of cinematic audio;
	# a caption scene can still override it through the normal overlay and Music bus.
	var bgm := get_tree().root.get_node_or_null("Bgm") as AudioStreamPlayer
	if bgm != null and not embedded:
		bgm.stop()
	if not _flow.error.is_empty():
		_fail(_flow.error)
	elif _flow.starts.size() == 1:
		_play(_flow.starts[0])
	else:
		var choices: Array[Dictionary] = []
		for id: String in _flow.starts:
			choices.append({"id": id, "label": _flow.label_for(id)})
		_show_picker("选择起点", "请选择要播放的起点。", choices)


func _play(id: String) -> void:
	_panel.hide()
	current_step = id
	var step: Dictionary = _flow.steps[id]
	var ref_id := str(step.get("refId", ""))
	if step["kind"] == "video":
		_play_video(ref_id)
		return
	var result := _flow.dialogue(ref_id)
	if not result.get("ok", false):
		_fail(str(result.get("error")))
		return
	state = "dialogue"
	_dialogue_choice = ""
	_dialogue = Overlay.new()
	_dialogue.name = "PreviewDialogue"
	add_child(_dialogue)
	_dialogue.finished.connect(_complete_step)
	_dialogue.choice_selected.connect(_on_dialogue_choice)
	var captions: Dictionary = result["captions"]
	var options := _flow.next_for(id)
	_dialogue.play(captions, captions["scenes"][0], "结束" if options.is_empty() and _group_options.is_empty() else "继续", {
		"choices": options if options.size() > 1 else [],
	})


func _play_video(ref_id: String) -> void:
	var path: Variant = _flow.videos.get(ref_id)
	# Only the server-resolved absolute paths in the launch payload can be opened.
	if not path is String or not path.is_absolute_path() or path.contains("://") \
			or (not embedded and path.get_extension().to_lower() != "ogv") or not FileAccess.file_exists(path):
		_fail("找不到可播放的 Ogg Theora 视频：%s" % ref_id)
		return
	var stream := VideoStreamTheora.new()
	stream.file = path
	_video.stream = stream
	# Theora reads the stream headers on assignment. `is_playing()` alone can still
	# be true for a corrupt container with no decoded video stream.
	var texture := _video.get_video_texture()
	if texture == null or texture.get_height() <= 0 or texture.get_width() <= 0:
		_fail("无法解码 Ogg Theora 视频：%s" % ref_id)
		return
	_video_frame.ratio = float(texture.get_width()) / float(texture.get_height())
	state = "video"
	_video_frame.show()
	_video_toolbar.show()
	_video.play()
	if not _video.is_playing():
		_fail("无法播放 Ogg Theora 视频：%s" % ref_id)


func _complete_step() -> void:
	if state not in ["video", "dialogue"]:
		return
	state = "transition"
	_dialogue = null
	# Let the player exit its native finished callback before releasing its stream.
	# The same defer prevents the closing input from activating the next step.
	_follow_route.call_deferred()


func _follow_route() -> void:
	if state != "transition":
		return
	_clear_video()
	var options := _flow.next_for(current_step)
	if not _dialogue_choice.is_empty():
		var choice := _dialogue_choice
		_dialogue_choice = ""
		_play(choice)
	elif options.is_empty():
		state = "finished"
		if embedded:
			_finish_group()
			return
		_show_panel("预览结束", "已到达预览路线的末尾。" if not _flow.insertion_order else "没有步骤连线，已按添加顺序播放完毕。")
	elif options.size() == 1:
		_play(options[0]["id"])
	else:
		_show_picker("选择下一步", "请选择要继续的路线。", options)


func _finish_group() -> void:
	if _visited.size() == 1 and not _group_options.is_empty() and not _payload.get("skipFirst", false):
		first_group_finished.emit()
	if _group_options.is_empty():
		state = "finished"
		completed.emit(true)
	elif _group_options.size() == 1:
		_next_group(_group_options[0].id)
	else:
		_show_picker("选择章节", "请选择要进入的章节。", _group_options)
		state = "chapter_choice"


func _next_group(id: String) -> void:
	if not _groups.has(id):
		_fail("当前版本缺少后续章节 %s，请更新档案。" % id)
		return
	_start_group(_groups[id])


func _on_dialogue_choice(id: String) -> void:
	_dialogue_choice = id


func _show_picker(heading: String, description: String, choices: Array[Dictionary]) -> void:
	state = "choice"
	_allowed_choices.clear()
	for choice: Dictionary in choices:
		_allowed_choices[choice["id"]] = true
	_show_panel(heading, description, choices)


func _show_panel(heading: String, description: String, choices: Array = []) -> void:
	_panel.show()
	_panel.set_model({
		"chapter_title": _flow.title if _flow != null else "章回流程预览",
		"speaker": heading,
		"text": description,
		"choices": choices,
		"hint": "Esc 关闭预览" if not embedded and not choices.is_empty() else "",
		"show_back": false,
		"show_skip": false,
		"advance_text": "继续" if embedded else "关闭预览",
	})
	_panel.focus_first()


func _on_panel_action(action: String, payload: Dictionary) -> void:
	if not _panel.visible:
		return
	if state in ["choice", "chapter_choice"] and action == "dialogue.choice":
		var id := str(payload.get("choice_id", ""))
		if _allowed_choices.has(id):
			if state == "chapter_choice":
				_next_group(id)
			else:
				_play(id)
	elif action == "dialogue.back" or (action == "dialogue.advance" and state not in ["choice", "chapter_choice"]):
		_exit_preview()


func _fail(message: String) -> void:
	state = "error"
	_clear_video()
	printerr("[story-flow-preview] ", message)
	_show_panel("开场播放失败" if embedded else "无法完成预览", message)


func _clear_video() -> void:
	_video_frame.hide()
	_video_toolbar.hide()
	if _video.stream != null:
		_video.stop()
		_video.stream = null


func _exit_preview() -> void:
	var exit_code := 1 if state == "error" else 0
	state = "closed"
	_clear_video()
	if is_instance_valid(_dialogue):
		_dialogue.stop()
	if embedded:
		completed.emit(false)
	else:
		get_tree().quit(exit_code)


func _unhandled_input(event: InputEvent) -> void:
	if not embedded and event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		_exit_preview()
