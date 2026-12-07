## character_movement_test.gd — 继承真实生态世界的独立人物网格移动与逐行动作测试
extends "res://main.gd"

const Sheet = preload("res://scripts/characters/free_character_sheet.gd")
const Animator = preload("res://scripts/characters/free_character_animator.gd")
const Terrain3DScript = preload("res://scripts/scenes/character_movement_terrain_3d.gd")
const TestFaunaStreamerScript = preload("res://scripts/scenes/character_movement_fauna_streamer.gd")
const PixelMarginScript = preload("res://ui/components/pixel_margin.gd")
const PixelButtonScript = preload("res://ui/components/pixel_button.gd")
const PixelScrollScript = preload("res://ui/components/pixel_scroll.gd")
const PixelVBoxScript = preload("res://ui/components/pixel_v_box.gd")
const PixelPanelScene = preload("res://ui/components/pixel_panel.tscn")

const ACTION_LEFT := &"character_test_left"
const ACTION_RIGHT := &"character_test_right"
const ACTION_UP := &"character_test_up"
const ACTION_DOWN := &"character_test_down"
const TEST_ACTIONS: Array[StringName] = [ACTION_LEFT, ACTION_RIGHT, ACTION_UP, ACTION_DOWN]
const ACTION_KEYS := {
	ACTION_LEFT: [KEY_A, KEY_LEFT],
	ACTION_RIGHT: [KEY_D, KEY_RIGHT],
	ACTION_UP: [KEY_W, KEY_UP],
	ACTION_DOWN: [KEY_S, KEY_DOWN],
}
const RUN_DIRECTIONS := {
	Vector2.DOWN: "下", Vector2(1, 1): "右下", Vector2.RIGHT: "右", Vector2(1, -1): "右上",
	Vector2.UP: "上", Vector2(-1, -1): "左上", Vector2.LEFT: "左", Vector2(-1, 1): "左下",
}
const INPUT_DEADZONE := 0.2
const DIGITAL_MOVE_THRESHOLD := 0.5
const STREAM_CELL_BUDGET_PER_FRAME := 12
const FAUNA_BUCKET_BUDGET_PER_FRAME := 24

@export var initial_character: StringName = &"hero"

var _animator := Animator.new()
var _character_index: int = 0
var _window_focus_lost: bool = false
var _registered_actions: Array[StringName] = []
var _registered_events: Dictionary = {}
var _test_key_handlers: Dictionary = {}
var _test_entry_key_handlers: Dictionary = {}
var _status_label: Label
var _preview_label: Label
var _preview_name := ""
var _diagonal_buttons: Array[Button] = []
var _blocked_entry_attempts: int = 0
var _continue_run_pose: bool = false
var _has_stream_center: bool = false
var _last_stream_center: Vector2i = Vector2i.ZERO
var _pending_stream_cells: Dictionary = {}
var _stream_cell_order: Array[Vector2i] = []
var _stream_cell_cursor: int = 0
var _fauna_refresh_pending: bool = false


func _ready() -> void:
	_register_test_actions()
	_character_index = maxi(0, Sheet.character_ids().find(initial_character))
	_animator.set_character(initial_character)
	_animator.preview_finished.connect(_finish_preview)
	super._ready()
	var test_terrain := _terrain as Terrain3DScript
	if test_terrain != null:
		test_terrain.set_incremental_flush(true)
	_setup_test_ui()
	_refresh_player_visual()
	_update_status()


func _exit_tree() -> void:
	_release_test_actions()
	for action_name: StringName in _registered_events:
		for event: InputEvent in _registered_events[action_name]:
			InputMap.action_erase_event(action_name, event)
	for action_name: StringName in _registered_actions:
		InputMap.erase_action(action_name)
	_registered_events.clear()
	_registered_actions.clear()


func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_WINDOW_FOCUS_OUT:
		_window_focus_lost = true
		_release_test_actions()
	elif what == NOTIFICATION_WM_WINDOW_FOCUS_IN:
		_window_focus_lost = false
	elif what == NOTIFICATION_PAUSED:
		_release_test_actions()


func _register_test_actions() -> void:
	for action_name: StringName in TEST_ACTIONS:
		if not InputMap.has_action(action_name):
			InputMap.add_action(action_name, INPUT_DEADZONE)
			_registered_actions.append(action_name)
		var added_events: Array[InputEvent] = []
		for keycode: int in ACTION_KEYS[action_name]:
			var event := InputEventKey.new()
			event.physical_keycode = keycode
			event.keycode = keycode
			if not InputMap.action_has_event(action_name, event):
				InputMap.action_add_event(action_name, event)
				added_events.append(event)
		if not added_events.is_empty():
			_registered_events[action_name] = added_events


func _release_test_actions() -> void:
	for action_name: StringName in _registered_events:
		Input.action_release(action_name)
	if _world_camera_navigation != null:
		_world_camera_navigation.cancel_drag()


func _configure_generation_services() -> void:
	_fauna = TestFaunaStreamerScript.new()
	super._configure_generation_services()


func _setup_terrain() -> void:
	_terrain = Terrain3DScript.new()
	_terrain.name = "IsometricTerrain3D"
	add_child(_terrain)


func _regenerate(new_seed: int) -> void:
	_has_stream_center = false
	_reset_stream_queue()
	var test_terrain := _terrain as Terrain3DScript
	if test_terrain != null:
		test_terrain.set_incremental_flush(false)
	var test_fauna := _fauna as TestFaunaStreamerScript
	if test_fauna != null:
		test_fauna.set_incremental_enabled(false)
	super._regenerate(new_seed)
	if test_fauna != null:
		test_fauna.set_incremental_enabled(true)
	if test_terrain != null:
		test_terrain.set_incremental_flush(true)


## 单格行走只替换流式窗口的一至两条边，远边新格分帧生成；初次生成与跳转仍走父完整流程。
## 玩家可到达的下一格本来就在旧窗口内，因此排队不改变 _try_move/阻挡或内容种子。
func _update_streaming() -> void:
	var delta := _stream_center - _last_stream_center
	if not _has_stream_center or delta == Vector2i.ZERO or absi(delta.x) > 1 or absi(delta.y) > 1:
		_reset_stream_queue()
		var test_fauna := _fauna as TestFaunaStreamerScript
		if test_fauna != null:
			test_fauna.set_incremental_enabled(false)
		super._update_streaming()
		if test_fauna != null:
			test_fauna.set_incremental_enabled(true)
		_last_stream_center = _stream_center
		_has_stream_center = true
		return
	_world_query.clear_caches()
	_flora.clear_caches()
	if delta.x != 0:
		var leaving_x := _last_stream_center.x - delta.x * stream_extent
		for y in range(_last_stream_center.y - stream_extent, _last_stream_center.y + stream_extent + 1):
			_remove_stream_cell(Vector2i(leaving_x, y))
		var entering_x := _stream_center.x + delta.x * stream_extent
		for y in range(_stream_center.y - stream_extent, _stream_center.y + stream_extent + 1):
			_queue_stream_cell(Vector2i(entering_x, y))
	if delta.y != 0:
		# 与 X 边共用一角，Y 边只处理新旧窗口重叠的 X 范围。
		var x_min := maxi(_last_stream_center.x, _stream_center.x) - stream_extent
		var x_max := mini(_last_stream_center.x, _stream_center.x) + stream_extent
		var leaving_y := _last_stream_center.y - delta.y * stream_extent
		for x in range(x_min, x_max + 1):
			_remove_stream_cell(Vector2i(x, leaving_y))
		var entering_y := _stream_center.y + delta.y * stream_extent
		for x in range(x_min, x_max + 1):
			_queue_stream_cell(Vector2i(x, entering_y))
	_cleanup_streamed_animals()
	_fauna_refresh_pending = true
	_ensure_sort_origin(_player_cell)
	_last_stream_center = _stream_center


func _reset_stream_queue() -> void:
	_pending_stream_cells.clear()
	_stream_cell_order.clear()
	_stream_cell_cursor = 0
	_fauna_refresh_pending = false


func _remove_stream_cell(cell: Vector2i) -> void:
	_pending_stream_cells.erase(cell)
	if _cells.has(cell):
		_free_cell(cell)


func _queue_stream_cell(cell: Vector2i) -> void:
	if _cells.has(cell) or _pending_stream_cells.has(cell):
		return
	_pending_stream_cells[cell] = true
	_stream_cell_order.append(cell)


func _drain_stream_queue() -> void:
	var spawned := 0
	while _stream_cell_cursor < _stream_cell_order.size() and spawned < STREAM_CELL_BUDGET_PER_FRAME:
		var cell := _stream_cell_order[_stream_cell_cursor]
		_stream_cell_cursor += 1
		if not _pending_stream_cells.has(cell):
			continue
		_pending_stream_cells.erase(cell)
		if not _in_stream(cell, _stream_center) or _cells.has(cell):
			continue
		_spawn_cell(cell)
		spawned += 1
	if _stream_cell_cursor >= _stream_cell_order.size():
		_stream_cell_order.clear()
		_stream_cell_cursor = 0
	_terrain.flush()
	if _pending_stream_cells.is_empty() and _fauna_refresh_pending:
		_spawn_fauna_for_stream()
		_cleanup_streamed_animals()
		_ambient_registry.refresh_all()
		_fauna_refresh_pending = false
	_advance_fauna_stream()


func _advance_fauna_stream() -> void:
	if not _pending_stream_cells.is_empty():
		return
	var test_fauna := _fauna as TestFaunaStreamerScript
	if test_fauna != null:
		test_fauna.advance(
			_stream_center,
			stream_extent,
			_player_cell,
			FAUNA_BUCKET_BUDGET_PER_FRAME
		)


func _setup_player() -> void:
	super._setup_player()
	_apply_animator()


func _set_player_render_position(visual_position: Vector2, sort_y: float) -> void:
	super._set_player_render_position(visual_position, sort_y)
	if _player != null:
		_player.offset = Sheet.foot_offset()
		_player.pixel_size = Sheet.pixel_size()


func _set_player_pose(pose: StringName) -> void:
	# 父流程在每一格结束先报 idle、下一帧才读取持续输入；按住方向时跳过这个
	# 单帧 idle，保留 run 的相位。真正松键或撞墙仍走父 idle 语义。
	if pose == &"idle" and _continue_run_pose:
		return
	super._set_player_pose(pose)


func _try_move(direction: Vector2i) -> void:
	var previous_cell := _player_cell
	# 斜向一步不能从阻挡物的角上穿过。目标格仍由父流程校验。
	var can_step := true
	if direction.x != 0 and direction.y != 0:
		for offset: Vector2i in [Vector2i(direction.x, 0), Vector2i(0, direction.y)]:
			var state = _cell_states.get(_player_cell + offset)
			if state != null and state.blocks_movement():
				can_step = false
				break
	if can_step:
		super._try_move(direction)
	if _player_cell == previous_cell and _continue_run_pose:
		_continue_run_pose = false
		super._set_player_pose(&"idle")


func _refresh_player_visual() -> void:
	if _player == null:
		return
	if _cam != null and not _animator.is_preview_active():
		var screen_delta := Sheet.facing_screen_delta(
			_cam, _player.global_position, _player_facing
		)
		_animator.set_locomotion(_move_t < 1.0, screen_delta, true)
	_apply_animator()


func _apply_animator() -> void:
	if _player == null:
		return
	# 完整图集 + Sprite3D 原生区域只保留一层帧坐标映射，避免区域纹理与帧状态叠加。
	_player.texture = Sheet.sheet_texture(_animator.character_id)
	_player.hframes = 1
	_player.vframes = 1
	_player.frame = 0
	_player.region_rect = Sheet.frame_region(_animator.current_row(), _animator.current_column())
	_player.region_enabled = true
	_player.flip_h = _animator.current_flip_h()
	_player.pixel_size = Sheet.pixel_size()
	_player.offset = Sheet.foot_offset()


func _process(delta: float) -> void:
	_continue_run_pose = _input_dir() != Vector2i.ZERO
	var previous_mode := _animator.mode
	super._process(delta)
	_drain_stream_queue()
	if _player == null:
		return
	if _animator.advance(delta):
		_apply_animator()
	if previous_mode != _animator.mode:
		_update_status()


## 双轴同时按下时走一个斜向网格步。
func _input_dir() -> Vector2i:
	if not _movement_input_allowed():
		return Vector2i.ZERO
	var value := Input.get_vector(ACTION_LEFT, ACTION_RIGHT, ACTION_UP, ACTION_DOWN, INPUT_DEADZONE)
	return resolve_grid_direction(value)


static func resolve_grid_direction(value: Vector2) -> Vector2i:
	if value.length() < DIGITAL_MOVE_THRESHOLD:
		return Vector2i.ZERO
	return Vector2i(value.sign())


func _movement_input_allowed() -> bool:
	return not _animator.is_preview_active() and _test_action_allowed()


func _test_action_allowed() -> bool:
	if _window_focus_lost:
		return false
	var tree := get_tree()
	if tree != null and tree.paused:
		return false
	if is_world_map_open():
		return false
	var viewport := get_viewport()
	if viewport == null:
		return true
	return viewport.gui_get_focus_owner() == null


func _key_route() -> Dictionary:
	if _test_key_handlers.is_empty():
		_test_key_handlers = super._key_route().duplicate()
		for keycode: int in [KEY_LEFT, KEY_RIGHT, KEY_P, KEY_O, KEY_E]:
			_test_key_handlers.erase(keycode)
		_test_key_handlers[KEY_K] = Callable(self, "_key_previous_character")
		_test_key_handlers[KEY_L] = Callable(self, "_key_next_character")
	return _test_key_handlers


func _entry_key_route() -> Dictionary:
	if _test_entry_key_handlers.is_empty():
		_test_entry_key_handlers = super._entry_key_route().duplicate()
		for keycode: int in [KEY_P, KEY_O, KEY_E]:
			_test_entry_key_handlers.erase(keycode)
		_test_entry_key_handlers[KEY_K] = Callable(self, "_key_previous_character")
		_test_entry_key_handlers[KEY_L] = Callable(self, "_key_next_character")
	return _test_entry_key_handlers



func _key_previous_character(_event: InputEvent) -> void:
	cycle_character(-1)


func _key_next_character(_event: InputEvent) -> void:
	cycle_character(1)


func cycle_character(step: int) -> bool:
	if not _test_action_allowed():
		return false
	var ids := Sheet.character_ids()
	if ids.is_empty():
		return false
	_character_index = posmod(_character_index + step, ids.size())
	if not _animator.set_character(ids[_character_index]):
		return false
	_finish_preview()
	_update_action_list()
	return true


func play_preview(id: StringName, run_direction := Vector2.ZERO) -> bool:
	if not _test_action_allowed() or _move_t < 1.0 or _input_dir() != Vector2i.ZERO:
		return false
	if run_direction == Vector2.ZERO:
		if not _animator.start_preview(id):
			return false
		_preview_name = _numbered_preview_title(id)
	else:
		if not RUN_DIRECTIONS.has(run_direction) or not _animator.start_run_preview(run_direction):
			return false
		_preview_name = "跑步 · %s" % RUN_DIRECTIONS[run_direction]
	_refresh_player_visual()
	_update_status()
	return true


func _stop_preview() -> void:
	if _test_action_allowed() and _animator.cancel_preview():
		_finish_preview()


func _finish_preview() -> void:
	_preview_name = ""
	_refresh_player_visual()
	_update_status()


func _update_status() -> void:
	if _status_label == null or _preview_label == null:
		return
	var mode_text := "移动" if _animator.mode == &"run" else "待机"
	if _animator.is_preview_active():
		mode_text = "播放中"
	_status_label.text = "角色 %s · %s" % [_animator.character_id, mode_text]
	_preview_label.text = "正在播放 %s" % _preview_name if _animator.is_preview_active() else "停稳后点击动作预览"


func _setup_test_ui() -> void:
	# 复用已有 HUD 的右侧保留区，地图与设置仍走原世界的布局。
	var hud_root := _hud.get_node("HUDRoot") as Control
	var side_panel := hud_root.get_node("SidePanel") as Control
	side_panel.hide()
	(hud_root.get_node("BottomArea") as Control).hide()
	(hud_root.get_node("LeftRail/LeftBar/BattlefieldBtn") as Control).hide()
	var margin := PixelMarginScript.new()
	margin.name = "CharacterActions"
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.set_anchors_preset(Control.PRESET_RIGHT_WIDE)
	margin.offset_left = -GameHudScript.SIDE_PANEL_WIDTH
	margin.offset_right = 0
	margin.offset_top = 0
	margin.offset_bottom = 0
	hud_root.add_child(margin)
	var panel := PixelPanelScene.instantiate() as PixelPanel
	panel.title = "动作预览"
	margin.add_child(panel)
	var content := panel.get_content_slot() as VBoxContainer
	content.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_theme_constant_override("separation", ComponentTheme.SPACE_SM)
	content.add_child(_make_label(
		"WASD / 方向键：八向移动\nQ / X：旋转 · Space：抓取平移\nK / L：切换角色 · M：世界地图"
	))
	_status_label = _make_label("")
	_preview_label = _make_label("")
	content.add_child(_status_label)
	content.add_child(_preview_label)
	var stop := _make_action_button("停止预览", _stop_preview)
	stop.name = "StopPreview"
	content.add_child(stop)

	var scroll := PixelScrollScript.new()
	scroll.name = "ActionScroll"
	scroll.mouse_force_pass_scroll_events = false
	content.add_child(scroll)
	var list := PixelVBoxScript.new()
	list.name = "ActionList"
	list.gap = ComponentTheme.SPACE_XS
	list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(list)
	list.add_child(_make_label("移动动画"))
	for direction: Vector2 in RUN_DIRECTIONS:
		var button := _make_action_button("跑步 · %s" % RUN_DIRECTIONS[direction], play_preview.bind(&"", direction))
		button.name = "Run_%d_%d" % [direction.x, direction.y]
		list.add_child(button)
		if direction.x != 0.0 and direction.y != 0.0:
			_diagonal_buttons.append(button)
	list.add_child(_make_label("图集动作"))
	for id: StringName in Sheet.preview_ids():
		var button := _make_action_button(_numbered_preview_title(id), play_preview.bind(id))
		button.name = String(id)
		list.add_child(button)
	_update_action_list()


func _update_action_list() -> void:
	var has_diagonals := CharacterSheet.has_diagonal_atlas(_animator.character_id)
	for button in _diagonal_buttons:
		button.visible = has_diagonals


static func _numbered_preview_title(id: StringName) -> String:
	return "动作 %02d" % int(Sheet.animation_spec(id).get("row", 0))


func _make_action_button(title: String, callback: Callable) -> Button:
	var button := PixelButtonScript.new()
	button.text = title
	# Space 和方向键属于世界操作，列表按钮仅接受指针点击。
	button.focus_mode = Control.FOCUS_NONE
	button.pressed.connect(callback)
	return button


func _make_label(text: String) -> Label:
	var label := Label.new()
	label.text = text
	label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	label.add_theme_color_override("font_color", UITheme.TEXT_MAIN)
	label.add_theme_font_size_override("font_size", ComponentTheme.FONT_CAPTION)
	return label


## 测试场景不提供战斗、JSON 战场或编辑器入口，HUD 与直接函数调用也同样隔离。
func _enter_battle() -> void:
	_blocked_entry_attempts += 1


func _enter_battlefield(_path: String) -> void:
	_blocked_entry_attempts += 1


func _on_battlefield_picked(path: String) -> void:
	_enter_battlefield(path)


func _open_map_editor() -> void:
	_blocked_entry_attempts += 1


func _key_enter_battle(_event: InputEventKey) -> void:
	pass


func _key_battlefield_panel(_event: InputEventKey) -> void:
	pass


func _key_editor_or_rotate(_event: InputEventKey) -> void:
	pass
