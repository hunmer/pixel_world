## srpg_view.gd — 八屏视图基类：统一主题、action 信号与入场过渡
class_name SrpgView
extends Control

signal action_requested(action: String, payload: Dictionary)

const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")

var screen_id: String = ""
var model: Dictionary = {}
var reduce_motion: bool = false
var _transition: Tween


func _init() -> void:
	theme = ComponentThemeScript.create()
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)


func set_model(value: Dictionary) -> void:
	model = value
	reduce_motion = bool(model.get("reduce_motion", false))
	_rebuild()


func _rebuild() -> void:
	pass


func emit_action(action: String, payload: Dictionary = {}) -> void:
	var event := payload.duplicate()
	event["screen_id"] = screen_id
	action_requested.emit(action, event)


func _exit_tree() -> void:
	if _transition != null:
		_transition.kill()
		_transition = null


func animate_in() -> void:
	finish_entry_transition()
	if reduce_motion:
		return
	modulate.a = 0.0
	_transition = create_tween()
	_transition.tween_property(self, "modulate:a", 1.0, ComponentThemeScript.SRPG_TRANSITION_SECONDS)


func finish_entry_transition() -> void:
	if _transition != null and _transition.is_valid():
		_transition.kill()
	modulate.a = 1.0


func focus_first() -> void:
	var target := _first_focusable(self)
	if target != null:
		target.call_deferred("grab_focus")


func _first_focusable(node: Node) -> Control:
	if node is Button and node.visible and not node.disabled:
		return node as Control
	for child: Node in node.get_children():
		var found := _first_focusable(child)
		if found != null:
			return found
	return null
