## 独立对话演示，负责台词顺序、逐字推进与重播。
extends Control

const DialogueView = preload("res://ui/srpg/views/srpg_dialogue_view.gd")
const Palette = preload("res://scripts/ui/ui_theme.gd")
const Ui = preload("res://ui/srpg/srpg_ui.gd")
const DATA_PATH := "res://data/dialogue/demo_intro.json"
const TYPE_SPEED := 26.0

enum State { TYPING, WAITING, ENDED }

var _speakers: Dictionary = {}
var _lines: Array = []
var _dialogue_title := ""
var _portraits: Dictionary = {}
var _line_index := -1
var _state := State.ENDED
var _typed_chars := 0.0
var _line_text := ""
var _speaker_name := ""
var _view: DialogueView


func _ready() -> void:
	Ui.full_rect(self)
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	_load_data()
	var backdrop := ColorRect.new()
	backdrop.color = Palette.SRPG_DEEP_INK
	backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(Ui.full_rect(backdrop))
	_view = DialogueView.new()
	_view.name = "SrpgDialogue"
	_view.action_requested.connect(_on_dialogue_action)
	add_child(_view)
	_start_dialogue()


func _load_data() -> void:
	var file := FileAccess.open(DATA_PATH, FileAccess.READ)
	if file == null:
		push_error("dialogue_demo: 无法打开对话数据 " + DATA_PATH)
		return
	var parsed: Variant = JSON.parse_string(file.get_as_text())
	if not parsed is Dictionary:
		push_error("dialogue_demo: 对话数据不是合法 JSON 对象")
		return
	_dialogue_title = str(parsed.get("title", "对话演示"))
	_speakers = parsed.get("speakers", {})
	_lines = parsed.get("lines", [])
	for speaker: Dictionary in _speakers.values():
		_portraits[str(speaker.get("side", ""))] = str(speaker.get("portrait", ""))


func _process(delta: float) -> void:
	if _state != State.TYPING:
		return
	_typed_chars = minf(_typed_chars + delta * TYPE_SPEED, float(_line_text.length()))
	_view.set_text_reveal(int(_typed_chars))
	if _typed_chars >= float(_line_text.length()):
		_complete_line()


func _unhandled_input(event: InputEvent) -> void:
	if event.is_echo() or _state == State.ENDED:
		return
	var mouse_click: bool = event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT
	var touch: bool = event is InputEventScreenTouch and event.pressed
	if event.is_action_pressed("ui_accept") or touch or (mouse_click and event.device != InputEvent.DEVICE_ID_EMULATION):
		_confirm_line()
		get_viewport().set_input_as_handled()


func _on_dialogue_action(action: String, _payload: Dictionary) -> void:
	if action != "dialogue.advance":
		return
	if _state == State.ENDED:
		_on_replay()
	else:
		_confirm_line()


func _confirm_line() -> void:
	if _state == State.TYPING:
		_complete_line()
	elif _state == State.WAITING:
		_advance()


func _start_dialogue() -> void:
	_line_index = -1
	_advance()


func _advance() -> void:
	_line_index += 1
	if _line_index >= _lines.size():
		_finish_dialogue()
		return
	var line: Dictionary = _lines[_line_index]
	var speaker: Dictionary = _speakers.get(str(line.get("speaker", "")), {})
	_speaker_name = str(speaker.get("name", "???"))
	_line_text = str(line.get("text", ""))
	_typed_chars = 0.0
	_state = State.TYPING
	_show_dialogue(speaker)


func _show_dialogue(speaker: Dictionary) -> void:
	var ended := _state == State.ENDED
	_view.set_model({
		"chapter_title": _dialogue_title,
		"speaker": "对话结束" if ended else _speaker_name,
		"speaker_title": str(speaker.get("title", "")),
		"speaker_color": Color.from_string(str(speaker.get("color", "")), Palette.SRPG_BONE),
		"left_portrait": _portraits.get("left", ""), "right_portrait": _portraits.get("right", ""),
		"left_flip_h": false, "right_flip_h": false,
		"active_side": str(speaker.get("side", "")),
		"text": _line_text, "visible_characters": -1 if ended else 0,
		"hint": "" if ended else "点击正文或按空格补全本句",
		"show_back": false, "show_skip": false,
		"advance_text": "重播对话" if ended else "继续",
		"advance_on_text_click": not ended,
	})


func _complete_line() -> void:
	_typed_chars = float(_line_text.length())
	_view.set_text_reveal(-1)
	_view.set_hint("点击正文或按空格继续")
	_state = State.WAITING


func _finish_dialogue() -> void:
	_state = State.ENDED
	_speaker_name = ""
	_line_text = ""
	_typed_chars = 0.0
	_show_dialogue({})
	_view.focus_first()


func _on_replay() -> void:
	_start_dialogue()


func debug_set_window_size(width: int, height: int) -> void:
	get_window().size = Vector2i(width, height)


func debug_state() -> Dictionary:
	return {
		"state": _state,
		"line_index": _line_index,
		"typed_chars": _typed_chars,
		"full_len": _line_text.length(),
		"name": _speaker_name,
	}
