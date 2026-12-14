extends "res://ui/srpg/views/srpg_dialogue_view.gd"

signal chosen(choice: String)


func present(title: String, speaker: String, text: String, trade_label: String) -> void:
	name = "TownDialogue"
	mouse_filter = Control.MOUSE_FILTER_STOP
	var choices := []
	if not trade_label.is_empty():
		choices.append({"id": "shop", "label": trade_label})
	set_model({
		"chapter_title": title, "speaker": speaker, "text": text,
		"show_back": false, "show_skip": false, "choices": choices,
		"can_advance": true, "advance_text": "告辞", "advance_on_text_click": true,
	})
	action_requested.connect(_on_dialogue_action)
	_first_focusable(self).grab_focus()


func _on_dialogue_action(action: String, payload: Dictionary) -> void:
	if action == "dialogue.choice":
		close(payload.choice_id)
	elif action == "dialogue.advance":
		close("cancel")


func _input(event: InputEvent) -> void:
	if event.is_action_pressed("ui_cancel") or (event is InputEventKey and event.pressed and not event.echo and event.keycode == KEY_E):
		get_viewport().set_input_as_handled()
		close("cancel")


func close(choice: String) -> void:
	get_parent().remove_child(self)
	queue_free()
	chosen.emit(choice)
