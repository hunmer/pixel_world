extends SubViewportContainer

const BackdropScript = preload("res://scripts/battle/battle_backdrop.gd")
const CharacterSheet = preload("res://scripts/characters/free_character_sheet.gd")
const AttackEventScript = preload("res://scripts/systems/attack_event.gd")
const PixelFxLibrary = preload("res://scripts/studio/pixel_effect_library.gd")
const UIFactoryScript = preload("res://scripts/ui/ui_factory.gd")
const MAX_TEAM_SIZE := 5
## 网页工作台特效试玩参数（context/testbutton）：服务端把临时技能库快照写到磁盘后
## 以 --studio-effect-preview=<绝对路径> 启动本场景；识别成功即注入临时库。
const STUDIO_EFFECT_PREVIEW_ARG := "--studio-effect-preview="
## 快照自动开战等待视口/相机就绪的上限（毫秒）：超时放弃（不影响手动开战按钮）。
const STUDIO_AUTO_START_TIMEOUT_MSEC := 4000
@export var ally_character_id: StringName = &"hero"
@export var enemy_character_id: StringName = &"best_friend"
## 素材库路径覆盖（外部注入时优先于内置库）；空 = 内置战棋素材库（archive_paths）。
@export var effect_library_path: String = ""

@onready var stage: ImmersiveStage = $ImmersiveStage

var _controls: CanvasLayer
var _characters: Array[StringName] = []
var _slot_lists: Dictionary = {}
var _add_buttons: Dictionary = {}
var _scene_index := 0
var _preview_config: Dictionary = {}
var _preview_index := -1
var _scene_teams: Dictionary = {}
var _skill_selector: OptionButton
var _skill_library: Dictionary = {}
var _skill_cache: Dictionary = {}
var _skill_fx: Dictionary = {}
var _fx_player: Node:
	get: return stage._fx_player
var _fx_waiting: bool:
	get: return stage._fx_waiting
## 快照试玩链路状态：参数识别成功（快照文件存在）为真；自动开战只尝试一次。
var _studio_preview_requested := false
var _studio_auto_started := false

const NO_FX_LABEL := "无特效"


func _ready() -> void:
	_characters = CharacterSheet.character_ids()
	var toolbar := BackdropScript.add_debug_controls(self, _show_scene, _initialize_characters)
	_controls = toolbar.get_parent() as CanvasLayer
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--studio-stage-preview="):
			var path := arg.trim_prefix("--studio-stage-preview=")
			if FileAccess.file_exists(path):
				load_stage_snapshot(JSON.parse_string(FileAccess.get_file_as_string(path)))
	var start := Button.new()
	start.name = "StartPreviewBattle"
	start.text = "开始战斗"
	start.pressed.connect(_start_battle)
	toolbar.add_child(start)
	_read_studio_effect_preview_arg()
	toolbar.add_child(_build_skill_panel())
	_build_team_panel(&"player", "左侧 / 我方", Control.PRESET_TOP_LEFT)
	_build_team_panel(&"enemy", "右侧 / 敌方", Control.PRESET_TOP_RIGHT)
	_initialize_characters()
	# 静态站位也支持单独触发一次命中，完整演出由舞台驱动。
	stage.impact_presented.connect(func(impact: Dictionary):
		if not stage.is_presenting() and not _skill_fx.is_empty() and impact.get(&"hit", false):
			stage.play_pixel_fx(impact, _skill_fx.fx)
	)
	stage.size_changed.connect(_refresh_preview)
	# 快照试玩：面板技能已就绪，选中唯一技能并自动开战一次（普通启动零变化）。
	if _studio_preview_requested:
		_select_only_studio_skill()
		_auto_start_studio_preview()


func load_stage_snapshot(asset: Variant) -> void:
	if not asset is Dictionary or asset.get("kind") != "stage" or not asset.get("stage") is Dictionary:
		return
	stage.weapon_chapter["studio_asset_root"] = preload("res://scripts/core/cmd_args.gd").get_string("studio-assets-root", "")
	_preview_config = asset.stage
	_preview_index = BackdropScript.scene_index_for_id(str(_preview_config.get("preset", "")))
	_scene_index = _preview_index
	var selector := _controls.find_child("BattleSceneSelector", true, false) as OptionButton
	selector.select(_scene_index)
	selector.set_item_text(_scene_index, str(asset.get("name", "场景预览")))
	stage.set_backdrop_scene(_scene_index, _preview_config)


func set_characters(ally_id: StringName, enemy_id: StringName) -> void:
	ally_character_id = ally_id
	enemy_character_id = enemy_id
	if stage != null:
		_replace_characters({&"player": [ally_id], &"enemy": [enemy_id]})


func _initialize_characters() -> void:
	var defaults: Dictionary = BackdropScript.PREVIEW_TEAMS.get(BackdropScript.SCENES[_scene_index].id, {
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
	stage.set_backdrop_scene(index, _preview_config if index == _preview_index else {})
	if _scene_teams.has(index):
		_replace_characters(_scene_teams[index])
	else:
		_initialize_characters()


func _refresh_preview() -> void:
	if not stage.is_presenting():
		stage.preview_formation(_units_by_id(_team_units(&"player") + _team_units(&"enemy")))


## ————— 技能命中特效（预览专属表现，不动结算） —————


func _build_skill_panel() -> HBoxContainer:
	var box := HBoxContainer.new()
	box.name = "SkillEffectPanel"
	var label := Label.new()
	label.text = "命中特效"
	box.add_child(label)
	_skill_selector = UIFactoryScript.option_button()
	_skill_selector.name = "SkillEffectSelector"
	_skill_selector.item_selected.connect(_on_skill_selected)
	box.add_child(_skill_selector)
	var refresh: Button = UIFactoryScript.button("刷新技能", reload_skills)
	refresh.name = "ReloadSkillEffects"
	box.add_child(refresh)
	reload_skills()
	return box


## 重新读取素材库技能列表：网页工作台保存后点「刷新技能」即可热更新选项。
## 缺库/坏库不阻塞预览，仅保留「无特效」；重载后原选中技能仍在则恢复，否则复位。
func reload_skills() -> void:
	if _skill_selector == null:
		return
	var previous_id := String(_skill_fx.get("skill_id", ""))
	_skill_library = PixelFxLibrary.load_skills(effect_library_path)
	_skill_cache.clear()
	_skill_fx = {}
	_skill_selector.clear()
	_skill_selector.add_item(NO_FX_LABEL)
	if not bool(_skill_library.get("ok", false)):
		return
	var restore_index := 0
	for skill in _skill_library.get("skills", []):
		_skill_selector.add_item(String(skill.get("name", skill.get("id", ""))))
		var index := _skill_selector.item_count - 1
		_skill_selector.set_item_metadata(index, skill)
		if String(skill.get("id", "")) == previous_id:
			restore_index = index
	_skill_selector.select(restore_index)
	if restore_index > 0:
		_apply_skill_selection(restore_index)


func _on_skill_selected(index: int) -> void:
	_apply_skill_selection(index)


func _apply_skill_selection(index: int) -> void:
	if index <= 0 or _skill_selector == null or index >= _skill_selector.item_count:
		_skill_fx = {}
		return
	var skill: Dictionary = _skill_selector.get_item_metadata(index)
	var skill_id := String(skill.get("id", ""))
	var fx := _resolve_skill_fx(skill)
	if fx.is_empty():
		push_warning("[SkillFx] 技能 %s 无可用特效（草稿或素材无效），本次开战不播放命中动画" % skill_id)
		_skill_fx = {}
		return
	_skill_fx = {"skill_id": skill_id, "name": String(skill.get("name", skill_id)), "fx": fx}


## 技能 → 图集解析（带缓存，按 skill_id）：草稿/无效素材返回空字典，绝不抛错。
func _resolve_skill_fx(skill: Dictionary) -> Dictionary:
	var skill_id := String(skill.get("id", ""))
	if _skill_cache.has(skill_id):
		return _skill_cache[skill_id]
	var fx: Dictionary = {}
	var effect: Dictionary = PixelFxLibrary.resolve_effect(skill, _skill_library.get("effects", {}))
	if not effect.is_empty():
		var built: Dictionary = PixelFxLibrary.build_atlas(effect)
		if bool(built.get("ok", false)):
			fx = built
		else:
			push_warning("[SkillFx] 特效素材无效（%s）：%s" % [skill_id, String(built.get("error", ""))])
	_skill_cache[skill_id] = fx
	return fx


## 网页工作台特效试玩（context/testbutton）：服务端把临时技能库快照写到磁盘后以
## --studio-effect-preview=<绝对路径> 启动本场景（godot-preview.mjs）。在技能面板
## 构建前识别参数并注入 effect_library_path，面板走既有 reload_skills 流程加载临时
## 库；参数为空 / 快照缺失只警告并按普通启动继续，绝不自动开战。
func _read_studio_effect_preview_arg() -> void:
	for raw in OS.get_cmdline_user_args():
		var arg := String(raw)
		if not arg.begins_with(STUDIO_EFFECT_PREVIEW_ARG):
			continue
		var path := arg.substr(STUDIO_EFFECT_PREVIEW_ARG.length()).strip_edges()
		if path.is_empty():
			push_warning("[StudioEffectPreview] 参数未带路径，按普通启动继续。")
			return
		if not FileAccess.file_exists(path):
			push_warning("[StudioEffectPreview] 快照不存在：%s" % path)
			return
		effect_library_path = path
		_studio_preview_requested = true
		return


## 快照试玩链路：库有效且恰含 1 个技能时选中它；坏库 / 数量不为 1 只警告，
## 维持「无特效」，自动开战由 _skill_fx 为空自然拦下。
func _select_only_studio_skill() -> void:
	if not bool(_skill_library.get("ok", false)):
		return
	var skills: Array = _skill_library.get("skills", [])
	if skills.size() != 1:
		push_warning("[StudioEffectPreview] 快照技能数应为 1（实际 %d），跳过自动选中。" % skills.size())
		return
	_skill_selector.select(1)
	_apply_skill_selection(1)


## 快照试玩自动开战：等视口/相机就绪（锚点可解算）后调用一次 _start_battle；
## 失败 / 超时只放弃自动开战，手动「开始战斗」按钮不受影响。
func _auto_start_studio_preview() -> void:
	if _skill_fx.is_empty():
		return
	var deadline := Time.get_ticks_msec() + STUDIO_AUTO_START_TIMEOUT_MSEC
	while is_inside_tree() and stage.unit_anchor_screen(&"player_0").x < 0.0:
		if Time.get_ticks_msec() >= deadline:
			push_warning("[StudioEffectPreview] 视口未就绪，放弃自动开战。")
			return
		await get_tree().process_frame
	if not is_inside_tree() or _studio_auto_started or stage.is_presenting():
		return
	_studio_auto_started = true
	print("[StudioEffectPreview] 自动开战：技能=%s" % String(_skill_fx.get("skill_id", "")))
	_start_battle()


func _ensure_fx_player() -> Node:
	return stage._ensure_fx_player()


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
		&"pixel_fx": _skill_fx.get("fx", {}),
		&"attacker_id": allies[0].id,
		&"primary_target_id": enemies[0].id,
		&"impacts": impacts,
	}
	_controls.hide()
	# 重复开战先回收上一场残留，保证每场从干净画面开始。
	if _fx_player != null and is_instance_valid(_fx_player):
		_fx_player.clear()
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
	var cues: Array = _skill_fx.get("fx", {}).get("events", [])
	if not cues.is_empty() and cues[0].type == "heal":
		return AttackEventScript.make_impact(attacker, defender, true, 0, maxi(0, before - 4), before)
	if not cues.is_empty() and cues[0].type == "status":
		return AttackEventScript.make_impact(attacker, defender, true, 0, before, before, false, false, &"holy", [{"stat": "护盾", "value": 4}])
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
