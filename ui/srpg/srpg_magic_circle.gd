## srpg_magic_circle.gd — 独立着色的旋转星盘装饰；不拦截输入
class_name SrpgMagicCircle
extends TextureRect

const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")

@export var seconds_per_turn: float = ComponentThemeScript.SRPG_ROTATION_SECONDS
@export var clockwise: bool = true
var reduce_motion: bool = false


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	set_process(true)


func _process(delta: float) -> void:
	if reduce_motion or not is_visible_in_tree() or seconds_per_turn <= 0.0:
		return
	rotation += delta * TAU / seconds_per_turn * (1.0 if clockwise else -1.0)
