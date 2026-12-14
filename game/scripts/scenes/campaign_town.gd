## 场景只装配棋盘和角色，不启动战斗回合、敌方 AI 或结算。
extends "res://scripts/scenes/battle.gd"

signal facility_requested(action: String)

const Layout = preload("res://scripts/core/building_layout.gd")
const FACILITIES := {
	"command": ["出城 · 选择战场", "exit"], "tower": ["出城 · 选择战场", "exit"],
	"gate": ["出城 · 选择战场", "exit"], "palisade": ["营门 · 出城", "exit"],
	"shop": ["旅行商店", "shop"], "forge": ["装备铺 · 装备管理", "inventory"],
	"tent": ["兵营 · 队伍整备", "deploy"], "drill": ["训练场 · 星盘", "skilltree"],
	"medic": ["医务帐 · 队员状态", "units"], "fire": ["营火 · 队伍", "units"],
	"handcart": ["辎重车 · 背包", "inventory"], "stores": ["补给 · 背包", "inventory"],
	"crates": ["物资箱 · 背包", "inventory"],
}

const SHORTCUTS := {
	"units": ["队员", "heart"], "deploy": ["整备", "helmet"], "skilltree": ["星盘", "crystal"],
	"shop": ["商店", "potion"], "inventory": ["背包", "scroll"], "exit": ["出城", "flags"],
}
const TRACKS := {
	"bgm_prep_camp": "营地", "bgm_story_bond": "羁绊", "bgm_menu_chapter_select": "旅途",
	"": "地图原曲",
}

var hero: Dictionary
var actor: UnitSprite3D
var moving := false
var _route: Array = []
var nearby := {}
var _facilities: Array[Dictionary] = []
var _hint := Label.new()
var _track_index := -1


func _ready() -> void:
	set_process_input(false)
	set_process_unhandled_input(false)
	hero = chapter.playerUnits[0]
	chapter.playerUnits = [hero]
	_configure_battle_grid()
	_setup_b2_render()
	range_overlay.create_cursor_particles()
	_sprites.spawn(hero)
	actor = _unit_sprites[hero.id]
	actor.show_profession_icon = false
	actor.update_state()
	actor.set_persistent_bar_visible(false)
	for npc: Dictionary in chapter.get("enemyUnits", []):
		if bool(npc.get(&"isDead", false)):
			continue
		_sprites.spawn(npc)
		var npc_sprite := _unit_sprites.get(npc.get(&"id", &"")) as UnitSprite3D
		if npc_sprite != null:
			npc_sprite.show_profession_icon = false
			npc_sprite.update_state()
			npc_sprite.set_persistent_bar_visible(false)
	board.camera.focus_position = actor.global_position
	var assets: Dictionary = chapter.get("user_assets", {})
	for entry: Dictionary in chapter.get("buildings", []):
		var descriptor: Dictionary = assets.get(entry.asset_id, {})
		for tag in descriptor.get("tags", []):
			if FACILITIES.has(tag):
				var service: Array = FACILITIES[tag]
				_facilities.append({"cells": Layout.occupied_cells(entry, assets), "label": service[0], "action": service[1]})
				break
	var panel := PanelContainer.new()
	panel.position = Vector2(20, 18)
	add_child(panel)
	panel.add_child(_hint)
	_hint.add_theme_font_size_override("font_size", 18)
	_hint.add_theme_color_override("font_color", Color("#ffe3a0"))
	_update_hint()
	_setup_shortcuts()


func _setup_shortcuts() -> void:
	var available := {}
	for facility in _facilities:
		available[facility.action] = facility.label
	for right in [false, true]:
		var column := VBoxContainer.new()
		column.name = "RightShortcuts" if right else "LeftShortcuts"
		column.mouse_filter = Control.MOUSE_FILTER_IGNORE
		column.alignment = BoxContainer.ALIGNMENT_CENTER
		column.add_theme_constant_override("separation", 10)
		add_child(column)
		for action in SHORTCUTS:
			if not available.has(action) or right != (action in ["shop", "inventory", "exit"]):
				continue
			var info: Array = SHORTCUTS[action]
			var icon := SrpgAssets.ui_texture("icon_%s.png" % info[1])
			var button := _shortcut_button(action, info[0], icon)
			button.tooltip_text = available[action]
			button.pressed.connect(_use_shortcut.bind(action))
			column.add_child(button)
		if right:
			var music := _shortcut_button("music", "切换音乐", preload("res://addons/at-icons/control/note_double.svg"))
			music.tooltip_text = "点击切换背景音乐"
			music.pressed.connect(_cycle_music.bind(music))
			column.add_child(music)
	_layout_shortcuts()
	get_viewport().size_changed.connect(_layout_shortcuts)


func _layout_shortcuts() -> void:
	# Town 是 Node2D，子控件的锚点没有可用的父控件尺寸。
	var viewport_size := get_viewport_rect().size
	$LeftShortcuts.size = Vector2(84, viewport_size.y)
	$RightShortcuts.size = $LeftShortcuts.size
	$LeftShortcuts.position.x = 20
	$RightShortcuts.position.x = viewport_size.x - 104


func _shortcut_button(id: String, label: String, icon: Texture2D) -> Button:
	var button := Button.new()
	button.name = id
	button.text = label
	button.icon = icon
	button.expand_icon = true
	button.icon_alignment = HORIZONTAL_ALIGNMENT_CENTER
	button.vertical_icon_alignment = VERTICAL_ALIGNMENT_TOP
	button.custom_minimum_size = Vector2(84, 76)
	button.focus_mode = Control.FOCUS_NONE
	button.mouse_filter = Control.MOUSE_FILTER_STOP
	button.add_theme_constant_override("icon_max_width", 36)
	button.add_theme_font_size_override("font_size", 16)
	button.add_theme_color_override("font_color", Color("#ffe3a0"))
	for state in ["normal", "hover", "pressed"]:
		var style := StyleBoxFlat.new()
		style.bg_color = {"normal": Color("#132036ed"), "hover": Color("#304662"), "pressed": Color("#473524")}[state]
		style.border_color = Color("#b29560") if state == "normal" else Color("#ffe3a0")
		style.set_border_width_all(1)
		style.set_corner_radius_all(9)
		style.set_content_margin_all(6)
		button.add_theme_stylebox_override(state, style)
	return button


func _use_shortcut(action: String) -> void:
	cancel_route()
	facility_requested.emit(action)


func _cycle_music(button: Button) -> void:
	var tracks := TRACKS.keys()
	var original := String(chapter.get("bgm", ""))
	tracks.erase(original if not original.is_empty() else "bgm_menu_main")
	_track_index = (_track_index + 1) % tracks.size()
	var track: String = tracks[_track_index]
	if track.is_empty() and original.is_empty():
		_restore_battle_bgm()
	elif not _apply_battle_bgm(original if track.is_empty() else track):
		button.tooltip_text = "曲目不可用，点击切换下一首"
		return
	button.text = TRACKS[track]
	button.tooltip_text = "正在播放：%s · 点击切换下一首" % button.text


func _update_hint() -> void:
	nearby = {}
	var best := 4
	for facility in _facilities:
		for cell: Vector2i in facility.cells:
			var delta_cell: Vector2i = (cell - hero.position).abs()
			var distance := delta_cell.x + delta_cell.y
			if distance < best:
				best = distance
				nearby = facility
	var prompt := "靠近设施按 E 互动  ·  主帐或营门出城" if nearby.is_empty() else "E  " + str(nearby.label)
	_hint.text = "  %s    ·    点击地块 / WASD 移动    ·    Esc 菜单  \n  %s  " % [chapter.name, prompt]


func cancel_route() -> void:
	_route.clear()
	range_overlay.clear_path()
	range_overlay.update_cursor_particles(0, 0, false)


func walk_to_screen(screen_pos: Vector2) -> void:
	var goal := _pick_battle_cell(screen_pos)
	if not grid.in_bounds(goal.x, goal.y):
		return
	cancel_route()
	_update_hint()
	if goal == hero.position:
		return
	# 移动中逻辑位置已是本步落点，从这里改道，不打断当前动画。
	if grid.can_stand(goal.x, goal.y) and chapter.map[goal.y][goal.x] != &"water":
		_route = grid.find_path(hero.position, goal, &"foot", grid.width * grid.height * 3)
	if _route.is_empty():
		_hint.text += "  ·  这里无法到达"
		return
	range_overlay.update_cursor_particles(goal.x, goal.y, true)
	range_overlay.show_path(_route, Color("#78dfff"))


func step(direction: Vector2i) -> bool:
	if not _route.is_empty():
		cancel_route()
	return _start_step(direction)


func _start_step(direction: Vector2i) -> bool:
	if moving or direction not in CURSOR_KEY_DIRECTIONS.values():
		return false
	var target: Vector2i = hero.position + direction
	if not grid.can_stand(target.x, target.y) or chapter.map[target.y][target.x] == &"water":
		return false
	moving = true
	grid.place_unit(hero, target.x, target.y)
	actor.move_along_path([target], func() -> void:
		moving = false
		if _route.size() == 1:
			cancel_route()
		elif not _route.is_empty():
			range_overlay.show_path(_route, Color("#78dfff"))
		_update_hint()
	, _play_step, true)
	return true


func _play_step(cell: Vector2i) -> void:
	Sfx.play_step(StringName(grid.tile_at(cell.x, cell.y).get(&"type", &"plain")))


func interact() -> void:
	if not moving and not nearby.is_empty():
		facility_requested.emit(nearby.action)


func _process(_delta: float) -> void:
	# 父节点已轮询按键；没有接续到下一格时才结束整段移动。
	if not moving and actor.get_pose() == &"run":
		actor.set_pose(&"idle")
	board.camera.focus_position = actor.global_position


func poll_movement() -> void:
	for key in [KEY_W, KEY_S, KEY_A, KEY_D, KEY_UP, KEY_DOWN, KEY_LEFT, KEY_RIGHT]:
		if Input.is_key_pressed(key):
			step(CURSOR_KEY_DIRECTIONS[key])
			return
	if not moving and _route.size() >= 2:
		if _start_step(_route[1] - hero.position):
			_route.pop_front()
		else:
			cancel_route()
