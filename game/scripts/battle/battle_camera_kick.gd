## battle/battle_camera_kick.gd — 行动演出镜头踢击（ActionAnim 相位驱动的附加位移）
## 由 ActionAnim 的 strike/return 相位驱动，并在演出结束时清零。
class_name BattleCameraKick
extends Node

var unit_sprites: Dictionary
var immersive_camera: Node = null
var camera_fn: Callable
## strike 相位出手音（battle.gd 注入 BattleSfx.play_strike；在沉浸门控之后调用）。
var strike_sound_fn: Callable

var _tween: Tween = null
var _offset := Vector3.ZERO
var _active := false


func setup(
	p_unit_sprites: Dictionary,
	p_immersive_camera: Node,
	p_camera_fn: Callable,
	p_strike_sound_fn: Callable
) -> void:
	unit_sprites = p_unit_sprites
	immersive_camera = p_immersive_camera
	camera_fn = p_camera_fn
	strike_sound_fn = p_strike_sound_fn


## ActionAnim 仍负责缩放；位置推近走 战场相机的附加位移，避免被每帧取景覆盖。
func _process(_delta: float) -> void:
	if _active:
		_apply()


func on_phase_started(phase: StringName, event: Dictionary) -> void:
	if is_instance_valid(immersive_camera) and immersive_camera.is_engaged():
		return
	if phase != &"strike" and phase != &"return":
		return
	var target_offset := Vector3.ZERO
	if phase == &"strike":
		strike_sound_fn.call(event)
		var camera := get_viewport().get_camera_3d()
		if camera == null:
			return
		var attacker_id := StringName(event.get(&"attacker_id", &""))
		var target_id := StringName(event.get(&"target_id", &""))
		var impacts: Array = event.get(&"impacts", [])
		if target_id == &"" and not impacts.is_empty():
			target_id = StringName((impacts[0] as Dictionary).get(&"target_id", &""))
		var attacker: UnitSprite3D = unit_sprites.get(attacker_id)
		var target: UnitSprite3D = unit_sprites.get(target_id)
		var focus := Vector3.ZERO
		if attacker != null and target != null:
			focus = (attacker.global_position + target.global_position) * 0.5
		elif attacker != null:
			focus = attacker.global_position
		elif target != null:
			focus = target.global_position
		else:
			return
		target_offset = (focus - camera.global_position) * 0.08
	if _tween != null and _tween.is_valid():
		_tween.kill()
	_active = true
	_tween = create_tween()
	_tween.tween_property(
		self, "_offset", target_offset, 0.16 if phase == &"strike" else 0.14
	)


## finished 信号带 (event, skipped) 两参（与 battle.gd 的 _on_action_anim_finished 并列订阅）。
func on_anim_finished(_event: Dictionary, _skipped: bool) -> void:
	_reset()


func _apply() -> void:
	if is_instance_valid(immersive_camera) and immersive_camera.is_engaged():
		return
	var camera: Camera3D = camera_fn.call()
	if camera != null:
		camera.presentation_offset = _offset


## 清零偏移并停更（演出结束 / 场景退出）。
func _reset() -> void:
	if _tween != null and _tween.is_valid():
		_tween.kill()
	_offset = Vector3.ZERO
	_apply()
	_active = false


func _exit_tree() -> void:
	_reset()
