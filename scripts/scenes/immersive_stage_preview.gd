extends SubViewportContainer

const BackdropScript = preload("res://scripts/battle/battle_backdrop.gd")
const CharacterSheet = preload("res://scripts/characters/free_character_sheet.gd")
const AttackEventScript = preload("res://scripts/systems/attack_event.gd")
const MAX_TEAM_SIZE := 5

@export var ally_character_id: StringName = &"hero"
@export var enemy_character_id: StringName = &"best_friend"

@onready var stage: ImmersiveStage = $ImmersiveStage

var _controls: CanvasLayer
var _characters: Array[StringName] = []
var _slot_lists: Dictionary = {}
var _add_buttons: Dictionary = {}
var _scene_index := 0
var _scene_teams: Dictionary = {}


func _ready() -> void:
	_characters = CharacterSheet.character_ids()
	var toolbar := BackdropScript.add_debug_controls(self, _show_scene, _initialize_characters)
	_controls = toolbar.get_parent() as CanvasLayer
	var start := Button.new()
	start.name = "StartPreviewBattle"
	start.text = "开始战斗"
	start.pressed.connect(_start_battle)
	toolbar.add_child(start)
	_build_team_panel(&"player", "左侧 / 我方", Control.PRESET_TOP_LEFT)
	_build_team_panel(&"enemy", "右侧 / 敌方", Control.PRESET_TOP_RIGHT)
	_initialize_characters()
	stage.size_changed.connect(_refresh_preview)


func set_characters(ally_id: StringName, enemy_id: StringName) -> void:
	ally_character_id = ally_id
	enemy_character_id = enemy_id
	if stage != null:
		_replace_characters({&"player": [ally_id], &"enemy": [enemy_id]})


func _initialize_characters() -> void:
	var defaults: Dictionary = BackdropScript.SCENES[_scene_index].get("preview_teams", {
		&"player": [ally_character_id], &"enemy": [enemy_character_id],
	})
	_replace_characters(defaults)


func _replace_characters(teams: Dictionary) -> void:
	for side: StringName in _slot_lists:
		var slots: VBoxContainer = _slot_lists[side]
		for child in slots.get_children():
			slots.remove_child(child)
			child.queue_free()
		for character_id: StringName in teams[side]:
			_add_character(side, character_id)
	_refresh_preview()


func _build_team_panel(side: StringName, title: String, corner: Control.LayoutPreset) -> void:
	var panel := PanelContainer.new()
	_controls.add_child(panel)
	panel.set_anchors_and_offsets_preset(corner, Control.PRESET_MODE_MINSIZE, 20)
	panel.offset_top = 62.0
	panel.grow_horizontal = Control.GROW_DIRECTION_END if side == &"player" else Control.GROW_DIRECTION_BEGIN
	var column := VBoxContainer.new()
	panel.add_child(column)
	var label := Label.new()
	label.text = title
	column.add_child(label)
	var slots := VBoxContainer.new()
	_slot_lists[side] = slots
	column.add_child(slots)
	var add := Button.new()
	add.name = "AddAllyCharacter" if side == &"player" else "AddEnemyCharacter"
	add.text = "添加角色"
	add.pressed.connect(func() -> void:
		_add_character(side)
		_refresh_preview()
	)
	_add_buttons[side] = add
	column.add_child(add)


func _add_character(side: StringName, character_id: StringName = &"") -> void:
	var slots: VBoxContainer = _slot_lists[side]
	var index := slots.get_child_count()
	if index >= MAX_TEAM_SIZE or _characters.is_empty():
		return
	var selector := OptionButton.new()
	selector.name = "%sCharacter%d" % ["Ally" if side == &"player" else "Enemy", index]
	for id in _characters:
		var entry := CharacterSheet.character_entry(id)
		selector.add_item(String(entry.get("name_cn", id)))
	var selected := _characters.find(character_id)
	selector.select(selected if selected >= 0 else index % _characters.size())
	selector.item_selected.connect(func(_index: int) -> void: _refresh_preview())
	slots.add_child(selector)
	var add: Button = _add_buttons[side]
	add.disabled = slots.get_child_count() >= MAX_TEAM_SIZE


func _show_scene(index: int) -> void:
	if index == _scene_index:
		return
	var teams: Dictionary = {}
	for side: StringName in _slot_lists:
		var character_ids: Array[StringName] = []
		var slots: VBoxContainer = _slot_lists[side]
		for selector: OptionButton in slots.get_children():
			character_ids.append(_characters[selector.selected])
		teams[side] = character_ids
	_scene_teams[_scene_index] = teams
	_scene_index = index
	stage.set_backdrop_scene(index)
	if _scene_teams.has(index):
		_replace_characters(_scene_teams[index])
	else:
		_initialize_characters()


func _refresh_preview() -> void:
	if not stage.is_presenting():
		stage.preview_formation(_units_by_id(_team_units(&"player") + _team_units(&"enemy")))


func _start_battle() -> void:
	if stage.is_presenting():
		return
	var allies := _team_units(&"player")
	var enemies := _team_units(&"enemy")
	if allies.is_empty() or enemies.is_empty():
		return
	var hp := {}
	var impacts: Array = []
	for i in range(maxi(allies.size(), enemies.size())):
		if i < allies.size():
			impacts.append(_preview_hit(allies[i], enemies[i % enemies.size()], hp))
		if i < enemies.size():
			impacts.append(_preview_hit(enemies[i], allies[i % allies.size()], hp))
	var event := {
		&"kind": &"preview",
		&"attacker_id": allies[0].id,
		&"primary_target_id": enemies[0].id,
		&"impacts": impacts,
	}
	_controls.hide()
	await stage.present_units(event, _units_by_id(allies + enemies))
	if is_inside_tree():
		_controls.show()
		_refresh_preview()


func _team_units(side: StringName) -> Array[Dictionary]:
	var slots: VBoxContainer = _slot_lists[side]
	var units: Array[Dictionary] = []
	for child in slots.get_children():
		var selector := child as OptionButton
		units.append(_unit_for(_characters[selector.selected], side, units.size()))
	return units


func _units_by_id(units: Array[Dictionary]) -> Dictionary:
	var indexed := {}
	for unit in units:
		indexed[unit.id] = unit
	return indexed


func _preview_hit(attacker: Dictionary, defender: Dictionary, hp: Dictionary) -> Dictionary:
	# 调试演出让每位角色各出手一次，保留存活的代理以便反复对照站位。
	var before := int(hp.get(defender.id, defender.hp))
	var damage := clampi(before - 1, 0, 4)
	hp[defender.id] = before - damage
	return AttackEventScript.make_impact(attacker, defender, true, damage, before, before - damage)


func _unit_for(character_id: StringName, faction: StringName, index: int) -> Dictionary:
	var entry := CharacterSheet.character_entry(character_id)
	var profession := ProfessionData.get_profession(StringName(entry.get("class_id", "")))
	var id := StringName("%s_%d" % [faction, index])
	var cell := Vector2i(0 if faction == &"player" else 1, index)
	var unit := UnitFactory.create_random_unit(id, String(entry.get("name_cn", character_id)), faction, 1, cell, profession)
	unit[&"characterId"] = character_id
	return unit
