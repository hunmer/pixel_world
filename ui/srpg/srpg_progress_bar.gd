## srpg_progress_bar.gd — PixelProgressBar 的 SRPG 色彩变体薄包装
class_name SrpgProgressBar
extends PixelProgressBar

@export var skin: StringName = ComponentThemeScript.SRPG_HP_BAR:
	set(value):
		skin = value
		if is_inside_tree():
			theme_type_variation = skin


func _ready() -> void:
	super._ready()
	theme_type_variation = skin
