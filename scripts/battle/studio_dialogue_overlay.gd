## studio_dialogue_overlay.gd — 复用 SRPG 对话视图播放战前分支。
extends CanvasLayer

signal finished

const DialogueView = preload("res://ui/srpg/views/srpg_dialogue_view.gd")

var _view: SrpgView
var _nodes: Dictionary
var _current: String
var _title: String


func start(graph: Dictionary, title: String) -> void:
	layer = 40
	_nodes = graph["nodes"]
	_title = title
	_view = DialogueView.new()
	add_child(_view)
	_view.action_requested.connect(_on_action)
	_show_node(graph["first"])


func _show_node(id: String) -> void:
	_current = id
	if id.is_empty():
		_view.hide()
		finished.emit()
		queue_free()
		return
	var node: Dictionary = _nodes[id]
	var options: Array = []
	var choices: Array = node.get("choices", [])
	for index in range(choices.size()):
		options.append({"id": str(index), "label": choices[index]["text"]})
	_view.set_model({
		"chapter_title": _title, "speaker": node["speaker"], "text": node["text"],
		"choices": options, "show_back": false, "can_skip": true,
		"advance_text": "开始战斗" if not node.has("next") else "继续",
	})
	_view.focus_first()


func _on_action(action: String, payload: Dictionary) -> void:
	if _current.is_empty():
		return
	var node: Dictionary = _nodes[_current]
	var choices: Array = node.get("choices", [])
	match action:
		"dialogue.skip":
			_show_node("")
		"dialogue.advance":
			if choices.is_empty():
				_show_node(node.get("next", ""))
		"dialogue.choice":
			var option := str(payload.get("choice_id", ""))
			if option.is_valid_int() and int(option) >= 0 and int(option) < choices.size():
				_show_node(choices[int(option)]["to"])
