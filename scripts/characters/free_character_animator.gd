## free_character_animator.gd — 网格移动 run/idle 与单次编号预览的独立时间状态
class_name FreeCharacterAnimator
extends RefCounted

signal preview_finished

const Sheet = preload("res://scripts/characters/free_character_sheet.gd")
const BattleSheet = preload("res://scripts/iso/character_sheet.gd")
const DIRECTION_EPSILON := 0.001

var _diagonal_clip := Vector3i.ZERO
var _directional_preview_row := -1
var _directional_preview_flip := false
var _diagonal_direction := Vector2.ZERO

var character_id: StringName = &"hero"
var mode: StringName = &"idle"
var direction: StringName = &"down"
var preview_id: StringName = &""
var frame_index: int = 0

var _preview_elapsed: float = 0.0
var _run_elapsed: float = 0.0


func _init(initial_character: StringName = &"hero") -> void:
	character_id = initial_character


func set_character(next_character: StringName) -> bool:
	if not Sheet.sheet_exists(next_character):
		return false
	character_id = next_character
	mode = &"idle"
	preview_id = &""
	_diagonal_clip = Vector3i.ZERO
	_diagonal_direction = Vector2.ZERO
	_directional_preview_row = -1
	frame_index = 0
	_preview_elapsed = 0.0
	_run_elapsed = 0.0
	return true


func is_preview_active() -> bool:
	return mode == &"preview"


func set_locomotion(moving: bool, screen_delta: Vector2, use_diagonals := false) -> void:
	if is_preview_active():
		return
	if screen_delta.length_squared() > DIRECTION_EPSILON * DIRECTION_EPSILON:
		var next_direction := StringName(Sheet.resolve_direction(screen_delta)[&"direction"])
		var diagonal := Vector2.ZERO
		if use_diagonals and BattleSheet.has_diagonal_atlas(character_id) \
				and absf(screen_delta.x) >= DIRECTION_EPSILON and absf(screen_delta.y) >= DIRECTION_EPSILON:
			diagonal = screen_delta.sign()
		if next_direction != direction or diagonal != _diagonal_direction:
			direction = next_direction
			_diagonal_direction = diagonal
			_run_elapsed = 0.0
			frame_index = 0
	mode = &"run" if moving else &"idle"
	_diagonal_clip = BattleSheet.diagonal_clip(mode, _diagonal_direction)
	if mode == &"idle" and _diagonal_clip.y == 0:
		frame_index = 0
	else:
		frame_index = _run_frame(_run_elapsed)


## 单次动作播放期间拒绝重入；编号仅对应原始图集行，不附加战斗语义。
func start_preview(next_preview: StringName) -> bool:
	if is_preview_active() or not Sheet.preview_ids().has(next_preview):
		return false
	var spec := Sheet.animation_spec(next_preview)
	if spec.is_empty() or bool(spec.get("loop", true)):
		return false
	mode = &"preview"
	_diagonal_clip = Vector3i.ZERO
	preview_id = next_preview
	frame_index = 0
	_preview_elapsed = 0.0
	return true


## 方向动画在测试台原地播放一轮，复用战棋图集切片与帧率。
func start_run_preview(screen_direction: Vector2) -> bool:
	if is_preview_active():
		return false
	var clip := BattleSheet.diagonal_clip(&"run", screen_direction)
	var spec := Sheet.resolve_direction(screen_direction)
	if clip.y > 0 and not BattleSheet.has_diagonal_atlas(character_id):
		return false
	mode = &"preview"
	_diagonal_clip = clip
	_directional_preview_row = int(spec["row"])
	_directional_preview_flip = screen_direction.x < 0.0 if clip.y > 0 else bool(spec["flip_h"])
	frame_index = 0
	_preview_elapsed = 0.0
	return true


func cancel_preview() -> bool:
	if not is_preview_active():
		return false
	mode = &"idle"
	preview_id = &""
	_diagonal_clip = Vector3i.ZERO
	_directional_preview_row = -1
	frame_index = 0
	_preview_elapsed = 0.0
	return true


## 返回可见状态是否变化。run 相位跨单格停顿时保留，持续按方向不会反复从 0 帧重启。
func advance(delta: float) -> bool:
	if delta <= 0.0:
		return false
	var previous_mode := mode
	var previous_frame := frame_index
	if mode == &"run" or (mode == &"idle" and _diagonal_clip.y > 0):
		_run_elapsed += delta
		frame_index = _run_frame(_run_elapsed)
	elif mode == &"preview":
		_preview_elapsed += delta
		var spec := Sheet.row_spec(current_row())
		var frames: Array = spec.get("valid_frames", [])
		var frame_count := _diagonal_clip.y if _diagonal_clip.y > 0 else frames.size()
		var fps := float(_diagonal_clip.z) if _diagonal_clip.y > 0 else float(spec.get("fps", 8.0))
		var next_frame := int(floor(_preview_elapsed * fps))
		if next_frame >= frame_count:
			cancel_preview()
			preview_finished.emit()
		else:
			frame_index = next_frame
	return previous_mode != mode or previous_frame != frame_index


func current_row() -> int:
	if _diagonal_clip.y > 0:
		@warning_ignore("integer_division")
		return BattleSheet.DIAGONAL_START_ROW + (_diagonal_clip.x + frame_index) / BattleSheet.DIAGONAL_COLUMNS
	if is_preview_active():
		if _directional_preview_row >= 0:
			return _directional_preview_row
		return int(Sheet.animation_spec(preview_id).get("row", Sheet.RUN_DOWN_ROW))
	var resolved := Sheet.direction_spec(direction)
	return int(resolved.get("row", Sheet.RUN_DOWN_ROW))


func current_texture() -> AtlasTexture:
	return Sheet.atlas_cell(character_id, current_row(), current_column())


func current_column() -> int:
	if _diagonal_clip.y > 0:
		return (_diagonal_clip.x + frame_index) % BattleSheet.DIAGONAL_COLUMNS
	return frame_index


func current_flip_h() -> bool:
	if is_preview_active():
		return _directional_preview_row >= 0 and _directional_preview_flip
	if _diagonal_clip.y > 0:
		return _diagonal_direction.x < 0.0
	return direction == &"right"


func _run_frame(elapsed: float) -> int:
	if _diagonal_clip.y > 0:
		return posmod(int(floor(elapsed * _diagonal_clip.z)), _diagonal_clip.y)
	var spec := Sheet.row_spec(current_row())
	var frames: Array = spec.get("valid_frames", [0, 1, 2, 3, 4, 5])
	if frames.is_empty():
		return 0
	var fps := float(spec.get("fps", 8.0))
	return posmod(int(floor(elapsed * fps)), frames.size())
