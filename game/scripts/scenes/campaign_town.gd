## 场景只装配棋盘和角色，不启动战斗回合、敌方 AI 或结算。
extends "res://scripts/scenes/battle.gd"

signal facility_requested(action: String)

const Torch = preload("res://scripts/iso/torch_block.gd")
const Residents = preload("res://scripts/scenes/town_residents.gd")
const TownBubblesScript = preload("res://scripts/scenes/town_bubbles.gd")
const ADJACENT := [Vector2i.UP, Vector2i.DOWN, Vector2i.LEFT, Vector2i.RIGHT]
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

var studio_preview := false
var dialogue_mount: Callable
var input_blocked: Callable
var _follow_actor := true
var _homes := {}
var _portrait_origins := {}
var _waits := {}
var _target_npc := {}
var _talking := false
var _greeting := AudioStreamPlayer.new()
var _wander_rng := RandomNumberGenerator.new()
var hero: Dictionary
var actor: UnitSprite3D
var _lantern: OmniLight3D
var _lantern_energy := Torch.DEFAULT_LIGHT_ENERGY
var moving := false
var _route: Array = []
var nearby := {}
var _facilities: Array[Dictionary] = []
var _hint := Label.new()
var _track_index := -1
var _bubbles: Node


func set_lighting_cycle_progress(progress: float) -> void:
	super.set_lighting_cycle_progress(progress)
	if is_instance_valid(_lantern):
		_sync_lantern()


func _sync_lantern() -> void:
	var night := SunlightSystemScript.night_amount_for_progress(_lighting_progress)
	_lantern.light_energy = _lantern_energy * night
	_lantern.visible = _lantern.light_energy > 0.0


func _ready() -> void:
	set_process_unhandled_input(studio_preview)
	visibility_changed.connect(_reset_pan)
	hero = chapter.playerUnits[0]
	chapter.playerUnits = [hero]
	_configure_battle_grid()
	_setup_b2_render()
	range_overlay.create_cursor_particles()
	_sprites.spawn(hero)
	actor = _unit_sprites[hero.id]
	_lantern = Torch.make_light(actor, Vector3.ZERO)
	_sync_lantern()
	actor.set_pose(&"idle")
	actor.show_profession_icon = false
	actor.update_state()
	actor.set_persistent_bar_visible(false)
	for npc: Dictionary in chapter.get("npcUnits", []):
		if bool(npc.get(&"isDead", false)):
			continue
		_homes[npc.id] = npc.position
		_waits[npc.id] = _wander_rng.randf_range(1.5, 6.0)
		grid.place_unit(npc, npc.position.x, npc.position.y)
		_sprites.spawn(npc)
		var npc_sprite := _unit_sprites.get(npc.get(&"id", &"")) as UnitSprite3D
		if npc_sprite != null:
			npc_sprite.strolling = true
			npc_sprite.show_profession_icon = false
			npc_sprite.update_state()
			npc_sprite.set_persistent_bar_visible(false)
	for sprite: UnitSprite3D in _unit_sprites.values():
		if sprite.portrait != null:
			# 避让建筑的立绘沿视线前移，不能再从该平面向地面投第二道影子。
			sprite.portrait.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			_portrait_origins[sprite] = sprite.portrait.position
	_greeting.bus = &"Effects"
	add_child(_greeting)
	board.camera.focus_position = actor.global_position
	# 自由漫步对白气泡：时序由 poll_movement 统一驱动（campaign 主界面轮询 /
	# 预览 _process），不另挂计时器避免双计时；交谈互斥见 _talk 的 interrupt。
	_bubbles = TownBubblesScript.new()
	_bubbles.name = "TownBubbles"
	_bubbles.setup(self)
	add_child(_bubbles)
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
	_setup_environment_controls()
	if not studio_preview:
		_setup_shortcuts()


func _setup_environment_controls() -> void:
	var panel := PanelContainer.new()
	panel.name = "EnvironmentControls"
	panel.mouse_filter = Control.MOUSE_FILTER_STOP
	var style := StyleBoxFlat.new()
	style.bg_color = Color("#132036ed")
	style.border_color = Color("#b29560")
	style.set_border_width_all(1)
	style.set_corner_radius_all(9)
	style.set_content_margin_all(10)
	panel.add_theme_stylebox_override("panel", style)
	add_child(panel)
	var rows := VBoxContainer.new()
	rows.name = "Rows"
	panel.add_child(rows)
	var row := HBoxContainer.new()
	row.name = "Row"
	row.add_theme_constant_override("separation", 10)
	rows.add_child(row)
	var group := ButtonGroup.new()
	var selected := StyleBoxFlat.new()
	selected.bg_color = Color("#ffe3a0")
	selected.set_corner_radius_all(5)
	var choices := {"clear": "晴天", "rain": "雨天", "snow": "雪天"}
	for mode: String in choices:
		var button := Button.new()
		button.name = mode
		button.text = choices[mode]
		button.focus_mode = Control.FOCUS_NONE
		button.custom_minimum_size = Vector2(62, 34)
		button.toggle_mode = true
		button.button_group = group
		button.button_pressed = renderer.atmosphere.weather == mode
		button.add_theme_stylebox_override("pressed", selected)
		button.add_theme_stylebox_override("hover_pressed", selected)
		button.add_theme_color_override("font_pressed_color", Color("#132036"))
		button.add_theme_color_override("font_hover_pressed_color", Color("#132036"))
		button.pressed.connect(renderer.atmosphere.set_weather.bind(mode))
		row.add_child(button)
	row.add_child(VSeparator.new())
	var clock := Label.new()
	clock.name = "Clock"
	clock.add_theme_color_override("font_color", Color("#ffe3a0"))
	clock.custom_minimum_size.x = 90
	row.add_child(clock)
	var slider := HSlider.new()
	slider.name = "Time"
	slider.focus_mode = Control.FOCUS_NONE
	slider.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	slider.custom_minimum_size.x = 220
	slider.max_value = 1439
	slider.value = roundi(_lighting_progress * 1440.0)
	slider.tick_count = 5
	row.add_child(slider)
	row.add_child(VSeparator.new())
	var fade := CheckButton.new()
	fade.name = "BuildingFade"
	fade.text = "建筑半透明"
	fade.tooltip_text = "建筑遮挡主角时自动淡化。关闭后可贴近观察灯光。"
	fade.focus_mode = Control.FOCUS_NONE
	fade.button_pressed = renderer.building_fade_enabled
	fade.toggled.connect(func(enabled: bool): renderer.building_fade_enabled = enabled)
	row.add_child(fade)
	var update_clock := func(minutes: float) -> void:
		clock.text = "时间  %02d:%02d" % [floori(minutes / 60.0), int(minutes) % 60]
		set_lighting_cycle_progress(minutes / 1440.0)
	slider.value_changed.connect(update_clock)
	update_clock.call(slider.value)
	rows.add_child(HSeparator.new())
	_add_lantern_controls(rows)
	var layout := func() -> void:
		var viewport_size := get_viewport_rect().size
		panel.position = Vector2((viewport_size.x - panel.size.x) * 0.5, viewport_size.y - panel.size.y - 18).round()
	panel.resized.connect(layout)
	get_viewport().size_changed.connect(layout)
	panel.reset_size()
	layout.call()


func _add_lantern_controls(rows: VBoxContainer) -> void:
	var row := HBoxContainer.new()
	row.name = "Lantern"
	row.add_theme_constant_override("separation", 10)
	rows.add_child(row)
	var title := Label.new()
	title.text = "夜间随身灯"
	title.add_theme_color_override("font_color", Color("#ffe3a0"))
	row.add_child(title)
	var color := ColorPickerButton.new()
	color.name = "Color"
	color.tooltip_text = "灯光颜色"
	color.edit_alpha = false
	color.color = _lantern.light_color
	color.focus_mode = Control.FOCUS_NONE
	color.custom_minimum_size = Vector2(36, 28)
	color.color_changed.connect(func(value: Color): _lantern.light_color = value)
	row.add_child(color)
	var energy := _light_slider(row, "Energy", "亮度", 0.0, 6.0, _lantern_energy)
	energy.value_changed.connect(func(value: float):
		_lantern_energy = value
		_sync_lantern())
	var radius := _light_slider(row, "Range", "范围", 0.5, 12.0, _lantern.omni_range)
	radius.value_changed.connect(func(value: float): _lantern.omni_range = value)
	var reset := Button.new()
	reset.name = "Reset"
	reset.text = "重置"
	reset.tooltip_text = "恢复随身灯默认参数"
	reset.focus_mode = Control.FOCUS_NONE
	reset.pressed.connect(func():
		energy.value = Torch.DEFAULT_LIGHT_ENERGY
		radius.value = Torch.DEFAULT_LIGHT_RANGE
		color.color = Torch.DEFAULT_LIGHT_COLOR
		_lantern.light_color = color.color)
	row.add_child(reset)


func _light_slider(row: HBoxContainer, key: String, caption: String, minimum: float, maximum: float, initial: float) -> HSlider:
	var label := Label.new()
	label.custom_minimum_size.x = 72
	row.add_child(label)
	var slider := HSlider.new()
	slider.name = key
	slider.focus_mode = Control.FOCUS_NONE
	slider.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	slider.custom_minimum_size.x = 90
	slider.min_value = minimum
	slider.max_value = maximum
	slider.step = 0.1
	slider.value = initial
	var update := func(value: float): label.text = "%s %.1f" % [caption, value]
	slider.value_changed.connect(update)
	update.call(initial)
	row.add_child(slider)
	return slider


func _reset_pan() -> void:
	_space_pan_active = false
	_panning = false


func _notification(what: int) -> void:
	if what == NOTIFICATION_APPLICATION_FOCUS_OUT:
		_reset_pan()


func _input(event: InputEvent) -> void:
	if not is_visible_in_tree() or _talking or (input_blocked.is_valid() and input_blocked.call()):
		_reset_pan()
		return
	# 在 GUI 前截获，避免空格触发有焦点的快捷按钮，左键触发寻路。
	if event is InputEventKey and event.keycode == KEY_SPACE:
		_space_pan_active = event.pressed
		if not event.pressed:
			_panning = false
	elif _space_pan_active and event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT:
		_panning = event.pressed
	elif _panning and event is InputEventMouseMotion:
		_follow_actor = false
		board.pan(event.relative.x, event.relative.y)
	else:
		return
	get_viewport().set_input_as_handled()


func _unhandled_input(event: InputEvent) -> void:
	if _talking:
		return
	if event is InputEventKey and event.pressed and not event.echo:
		if event.keycode == KEY_ESCAPE:
			get_tree().quit()
		elif event.keycode in [KEY_E, KEY_ENTER]:
			interact()
		elif CURSOR_KEY_DIRECTIONS.has(event.keycode):
			step(CURSOR_KEY_DIRECTIONS[event.keycode], event.shift_pressed)
	elif event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		walk_to_screen(event.position)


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
	for facility in ([] if studio_preview else _facilities):
		for cell: Vector2i in facility.cells:
			var delta_cell: Vector2i = (cell - hero.position).abs()
			var distance := delta_cell.x + delta_cell.y
			if distance < best:
				best = distance
				nearby = facility
	for direction: Vector2i in ADJACENT:
		var cell: Vector2i = hero.position + direction
		var npc := grid.unit_at(cell.x, cell.y)
		if npc.get("id") in _homes:
			var trade := " · 商店" if str(npc.get("assetId", "")) in Residents.VENDORS else ""
			nearby = {"npc": npc, "label": "交谈 · %s%s" % [npc.name, trade]}
			break
	var prompt := "点击居民或在身旁按 E 交谈" if nearby.is_empty() else "E  " + str(nearby.label)
	_hint.text = "  %s    ·    点击 / WASD 移动  ·  Shift 奔跑    ·    空格 + 左键拖拽    ·    Esc %s  \n  %s  " % [chapter.name, "退出" if studio_preview else "菜单", prompt]


func _wander(delta: float) -> void:
	for id in _homes:
		_waits[id] -= delta
		if _waits[id] > 0:
			continue
		_waits[id] = _wander_rng.randf_range(3.0, 7.0)
		var npc: Dictionary = grid.units[id]
		if id == _target_npc.get("id") or GridSystem.distance(npc.position, hero.position) <= 1:
			continue
		var options: Array[Vector2i] = []
		for direction: Vector2i in ADJACENT:
			var cell: Vector2i = npc.position + direction
			if GridSystem.distance(cell, _homes[id]) > 2 or cell in _route:
				continue
			if GridSystem.distance(cell, hero.position) <= 1 or not _free_cell(cell) or not _can_cross(npc.position, cell):
				continue
			options.append(cell)
		if options.is_empty():
			continue
		var next := options[_wander_rng.randi_range(0, options.size() - 1)]
		grid.place_unit(npc, next.x, next.y)
		var sprite: UnitSprite3D = _unit_sprites[id]
		sprite.move_along_path([next], func(): pass)


func _free_cell(cell: Vector2i) -> bool:
	return grid.can_stand(cell.x, cell.y) and chapter.map[cell.y][cell.x] != &"water" \
		and grid.unit_at(cell.x, cell.y).is_empty()


## 每步最多升降一层，按角色脚下的实际顶面计算。
func _can_cross(origin: Vector2i, target: Vector2i) -> bool:
	return absi(renderer.visual_top_level(origin.x, origin.y) - renderer.visual_top_level(target.x, target.y)) <= 1


func _walking_path(goal: Vector2i) -> Array:
	return grid.find_path(hero.position, goal, &"foot", grid.width * grid.height, true, _can_cross)


func _approach(npc: Dictionary) -> void:
	if GridSystem.distance(hero.position, npc.position) == 1:
		if moving:
			_target_npc = npc
		else:
			_talk(npc)
		return
	for direction: Vector2i in ADJACENT:
		var cell: Vector2i = npc.position + direction
		if not _free_cell(cell):
			continue
		var path := _walking_path(cell)
		if not path.is_empty() and (_route.is_empty() or path.size() < _route.size()):
			_route = path
	if _route.is_empty():
		_hint.text += "  ·  无法靠近"
		return
	_target_npc = npc
	range_overlay.show_path(_route, Color("#78dfff"))


func _talk(npc: Dictionary) -> void:
	if moving or _talking or GridSystem.distance(hero.position, npc.position) != 1:
		return
	cancel_route()
	_talking = true
	_bubbles.interrupt()
	var asset_id := str(npc.get("assetId", ""))
	var trade_label := ""
	if asset_id in Residents.VENDORS:
		trade_label = "查看货架" if studio_preview else "买卖物品"
	var text := str(Residents.GREETINGS.get(asset_id, "队长，路上小心。"))
	_greeting.stream = Residents.greeting_audio(chapter, asset_id)
	if _greeting.stream != null:
		_greeting.play()
	var dialog = _conversation(npc.name, text, trade_label)
	var choice: String = await dialog.chosen
	_greeting.stop()
	if choice == "shop" and studio_preview:
		await _conversation("营地商店", Residents.preview_stock()).chosen
	_talking = false
	if choice == "shop" and not studio_preview:
		facility_requested.emit("shop")


func _conversation(speaker: String, text: String, trade_label := ""):
	var dialog := preload("res://scripts/scenes/town_dialogue.gd").new()
	if dialogue_mount.is_valid():
		dialogue_mount.call(dialog)
	else:
		var layer := CanvasLayer.new()
		add_child(layer)
		layer.add_child(dialog)
		dialog.chosen.connect(func(_choice): layer.queue_free())
	dialog.present(chapter.name, speaker, text, trade_label)
	return dialog


func cancel_route() -> void:
	_target_npc = {}
	_route.clear()
	range_overlay.clear_path()
	range_overlay.update_cursor_particles(0, 0, false)


func walk_to_screen(screen_pos: Vector2) -> void:
	if _talking:
		return
	var goal := _pick_battle_cell(screen_pos)
	if not grid.in_bounds(goal.x, goal.y):
		return
	cancel_route()
	_update_hint()
	if goal == hero.position:
		return
	var npc := grid.unit_at(goal.x, goal.y)
	if npc.get("id") in _homes:
		_approach(npc)
		return
	# 移动中逻辑位置已是本步落点，从这里改道，不打断当前动画。
	if grid.can_stand(goal.x, goal.y) and chapter.map[goal.y][goal.x] != &"water":
		_route = _walking_path(goal)
	if _route.is_empty():
		_hint.text += "  ·  这里无法到达"
		return
	range_overlay.update_cursor_particles(goal.x, goal.y, true)
	range_overlay.show_path(_route, Color("#78dfff"))


func step(direction: Vector2i, sprint := false) -> bool:
	if not _route.is_empty():
		cancel_route()
	return _start_step(direction, sprint)


func _start_step(direction: Vector2i, sprint := false) -> bool:
	if _talking or moving or direction not in CURSOR_KEY_DIRECTIONS.values():
		return false
	var target: Vector2i = hero.position + direction
	if not _free_cell(target) or not _can_cross(hero.position, target):
		return false
	_follow_actor = true
	moving = true
	grid.place_unit(hero, target.x, target.y)
	actor.move_along_path([target], func() -> void:
		moving = false
		if _route.size() <= 1:
			var target_npc := _target_npc
			cancel_route()
			if not target_npc.is_empty():
				_talk(target_npc)
		elif not _route.is_empty():
			range_overlay.show_path(_route, Color("#78dfff"))
		_update_hint()
	, _play_step, true, 2.0 if sprint else 1.0)
	return true


func _play_step(cell: Vector2i) -> void:
	Sfx.play_step(StringName(grid.tile_at(cell.x, cell.y).get(&"type", &"plain")))


func interact() -> void:
	if moving or _talking:
		return
	_update_hint()
	if nearby.has("npc"):
		_talk(nearby.npc)
	elif nearby.has("action"):
		_use_shortcut(nearby.action)


func _process(_delta: float) -> void:
	# 正式场景由冒险主界面轮询，独立测试自行处理长按和寻路。
	if studio_preview:
		poll_movement(_delta)
	if not moving and actor.get_pose() == &"run":
		actor.set_pose(&"idle")
	if _follow_actor:
		board.camera.focus_position = actor.global_position
	renderer.align_town_portraits(_portrait_origins)


func poll_movement(delta := 0.0) -> void:
	if _talking:
		return
	_wander(delta)
	_bubbles.tick(delta)
	if _space_pan_active:
		return
	for key in [KEY_W, KEY_S, KEY_A, KEY_D, KEY_UP, KEY_DOWN, KEY_LEFT, KEY_RIGHT]:
		if Input.is_key_pressed(key):
			step(CURSOR_KEY_DIRECTIONS[key], Input.is_key_pressed(KEY_SHIFT))
			return
	if not moving and _route.size() >= 2:
		if _start_step(_route[1] - hero.position):
			_route.pop_front()
		else:
			cancel_route()
