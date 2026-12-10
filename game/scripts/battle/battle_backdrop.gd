extends CanvasLayer

const BattleStageSceneScript = preload("res://scripts/battle/battle_stage_scene.gd")
const BACKDROP_LAYER := -10
const SCENES := [
	{"id": "flower_meadow", "label": "花海", "path": "res://scenes/FlowerMeadowBattleStage.tscn"},
	{"id": "original", "label": "原版舞台", "path": "res://scenes/OriginalBattleStage.tscn"},
	{
		"id": "pine_clearing", "label": "松林空地", "path": "res://scenes/PineClearingBattleStage.tscn",
		"preview_teams": {&"player": [&"hero", &"mercenary"], &"enemy": [&"thief", &"ash_berserker"]},
	},
	{
		"id": "broadleaf_path", "label": "阔叶林小径", "path": "res://scenes/BroadleafPathBattleStage.tscn",
		"preview_teams": {&"player": [&"knight_officer", &"priest"], &"enemy": [&"best_friend", &"mercenary"]},
	},
	{
		"id": "ancient_grove", "label": "巨木古林", "path": "res://scenes/AncientGroveBattleStage.tscn",
		"preview_teams": {&"player": [&"elf_companion", &"veteran_shieldbearer"], &"enemy": [&"hierarch", &"young_crusader"]},
	},
]

var _environment: Environment
var _backdrop: BattleStageSceneScript
var _selected_index := -1


## 按 ID 取舞台索引（工具链 backdrop 白名单闭环；空串/未知 ID 回退默认花海=0）。
static func scene_index_for_id(scene_id: String) -> int:
	for index in SCENES.size():
		var entry: Dictionary = SCENES[index]
		if String(entry.get("id", "")) == scene_id:
			return index
	return 0


func setup(environment: Environment) -> void:
	layer = BACKDROP_LAYER
	_environment = environment
	_environment.background_canvas_max_layer = BACKDROP_LAYER


static func add_debug_controls(
		parent: Node, on_scene_selected: Callable, on_initialize_units: Callable,
		dock_bottom := false
) -> HBoxContainer:
	var debug_layer := CanvasLayer.new()
	debug_layer.layer = 102
	parent.add_child(debug_layer)

	var row := HBoxContainer.new()
	row.mouse_filter = Control.MOUSE_FILTER_IGNORE
	debug_layer.add_child(row)
	var preset := Control.PRESET_CENTER_BOTTOM if dock_bottom else Control.PRESET_CENTER_TOP
	row.set_anchors_and_offsets_preset(preset, Control.PRESET_MODE_MINSIZE, 12)
	row.grow_horizontal = Control.GROW_DIRECTION_BOTH
	if dock_bottom:
		row.grow_vertical = Control.GROW_DIRECTION_BEGIN

	var label := Label.new()
	label.text = "演出场景"
	row.add_child(label)
	var selector := OptionButton.new()
	selector.name = "BattleSceneSelector"
	for scene in SCENES:
		selector.add_item(scene.label)
	selector.select(0)
	selector.item_selected.connect(on_scene_selected)
	row.add_child(selector)

	var initialize := Button.new()
	initialize.name = "InitializeBattleUnits"
	initialize.text = "初始化人物"
	initialize.pressed.connect(on_initialize_units)
	row.add_child(initialize)
	return row


func apply_scene(index: int) -> BattleStageSceneScript:
	if index == _selected_index:
		return _backdrop
	var path: String = SCENES[index].path
	var scene := load(path) as PackedScene
	var next_backdrop := scene.instantiate() if scene != null else null

	if is_instance_valid(_backdrop):
		remove_child(_backdrop)
		_backdrop.queue_free()
	_backdrop = next_backdrop as BattleStageSceneScript
	var show_floor := true
	_selected_index = index
	if _backdrop != null:
		add_child(_backdrop)
		show_floor = _backdrop.use_stage_floor
	elif next_backdrop != null:
		next_backdrop.free()
	_environment.background_mode = Environment.BG_CLEAR_COLOR if show_floor else Environment.BG_CANVAS
	return _backdrop
