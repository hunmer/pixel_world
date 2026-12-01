## srpg_button.gd — 保留 PixelButton 行为并切换为 SRPG Theme Type Variation
class_name SrpgButton
extends PixelButton

@export var skin: StringName = ComponentThemeScript.SRPG_PLAQUE_BUTTON:
	set(value):
		skin = value
		if is_inside_tree():
			theme_type_variation = skin


func _ready() -> void:
	super._ready()
	theme_type_variation = skin
