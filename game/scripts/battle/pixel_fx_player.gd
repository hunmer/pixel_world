## pixel_fx_player.gd — 战棋与沉浸舞台共用的像素图集命中特效播放器（纯表现）。
## 职责：把 PixelEffectLibrary.build_atlas 的图集参数实例化为一帧帧 SpriteFrames，
## 以 pivot 像素对齐舞台视口锚点在目标处播放一次，播完自回收；
## 跳过 / 演出结束 / 场景退出由 clear() / 随树释放兜底。零结算耦合、零 IO。
extends Node

const IsoProjection := preload("res://scripts/iso/iso_projection_3d.gd")

signal fx_spawned(sprite: Node)
signal cue_reached(sprite: Node, kind: String, ordinal: int)
signal fx_finished(sprite: Node)

## 高于 ActionAnim 模板特效层（layer 2）、低于舞台浮字层（layer 10）。
const FX_LAYER := 9
const REF_HEIGHT := 64.0
const FX_ANIMATION := &"hit"
const SPARK_LIFETIME := 0.38

var _layer: CanvasLayer = null
var _root: Control = null
var _active: Array = []
var _units: Dictionary
var _camera: Camera3D
var _on_board := false


func setup(units: Dictionary, camera: Camera3D, on_board := false) -> void:
	_on_board = on_board
	_units = units
	_camera = camera


func _ready() -> void:
	_layer = CanvasLayer.new()
	_layer.name = "PixelFxLayer"
	_layer.layer = FX_LAYER
	add_child(_layer)
	_root = Control.new()
	_root.name = "PixelFxRoot"
	_root.set_anchors_preset(Control.PRESET_FULL_RECT)
	_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_layer.add_child(_root)


static func projected_height(unit: UnitSprite3D, camera: Camera3D) -> float:
	if not is_instance_valid(unit) or not is_instance_valid(camera):
		return -1.0
	var feet := unit.global_position
	var head := feet + Vector3.UP * unit.visible_body_height()
	if camera.is_position_behind(feet) or camera.is_position_behind(head):
		return -1.0
	return absf(camera.unproject_position(feet).y - camera.unproject_position(head).y)


## 直接投影立绘脚点，包含战棋地形高差、受击位移与镜头缩放。
func _anchor(unit: UnitSprite3D) -> Vector2:
	if not is_instance_valid(unit) or not is_instance_valid(_camera) or _camera.is_position_behind(unit.global_position):
		return Vector2(-1, -1)
	return _camera.unproject_position(unit.global_position)


## 格点主轴：与 SkillSystem.area_contains 同规则，平局优先横向，原地无方向。
static func main_axis(from_cell: Vector2i, to_cell: Vector2i) -> Vector2i:
	var aim := to_cell - from_cell
	if aim == Vector2i.ZERO:
		return Vector2i.ZERO
	if absi(aim.x) >= absi(aim.y):
		return Vector2i(signi(aim.x), 0)
	return Vector2i(0, signi(aim.y))


## 源图默认朝右；把施法格到目标格（或选格中心）的主轴投影到屏幕，
## 屏幕水平分量向左时水平镜像。缺格点/镜头时保持原样，不影响旧调用。
func facing_flip(from_cell, to_cell) -> bool:
	if not (from_cell is Vector2i) or not (to_cell is Vector2i) or not is_instance_valid(_camera):
		return false
	var axis := main_axis(from_cell, to_cell)
	if axis == Vector2i.ZERO:
		return false
	var origin_world := IsoProjection.grid_to_world(from_cell)
	var axis_world := IsoProjection.grid_to_world(from_cell + axis)
	if _camera.is_position_behind(origin_world) or _camera.is_position_behind(axis_world):
		return false
	var dx := _camera.unproject_position(axis_world).x - _camera.unproject_position(origin_world).x
	return dx < -0.0001


## 沉浸舞台的实际演员站位不是战棋格，直接用两个代理的屏幕投影判定左右。
func _facing_flip_between_units(source_id: StringName, target_id: StringName) -> bool:
	var source: UnitSprite3D = _units.get(source_id)
	var target: UnitSprite3D = _units.get(target_id)
	if not is_instance_valid(_camera) or not is_instance_valid(source) or not is_instance_valid(target):
		return false
	if _camera.is_position_behind(source.global_position) or _camera.is_position_behind(target.global_position):
		return false
	var dx := _camera.unproject_position(target.global_position).x - _camera.unproject_position(source.global_position).x
	return dx < -0.0001


func _process(_delta: float) -> void:
	for sprite in _active:
		var unit: UnitSprite3D = _units.get(sprite.get_meta(&"target_id"))
		var anchor := _camera.unproject_position(sprite.get_meta(&"area_world")) if sprite.has_meta(&"area_world") else _anchor(unit)
		if anchor.x < 0.0:
			continue
		sprite.position = anchor
		var height := projected_height(unit, _camera)
		if height > 0.0:
			sprite.scale = Vector2.ONE * (height / REF_HEIGHT) * float(sprite.get_meta(&"scale_factor"))


## 返回 true 时由图集帧负责飘字。每次命中只拆分显示值，不重复结算。
func play_impact(impact: Dictionary, atlas: Dictionary, show_text: Callable, play_audio := true) -> bool:
	if not impact.get(&"hit", true):
		return false
	var target_id := StringName(impact.get(&"target_id", &""))
	var unit: UnitSprite3D = _units.get(target_id)
	var anchor := _anchor(unit)
	if anchor.x < 0.0 or anchor.y < 0.0:
		return false
	var height := projected_height(unit, _camera)
	var scale := Vector2.ONE * (height / REF_HEIGHT) if height > 0.0 else Vector2.ONE
	var on_cue := _text_cue(impact, atlas, show_text)
	var fx := atlas if play_audio else atlas.merged({"audio": null}, true)
	var flip := false
	if bool(atlas.get("directional", false)):
		if _on_board:
			flip = facing_flip(impact.get(&"source_cell"), impact.get(&"target_cell"))
		else:
			flip = _facing_flip_between_units(StringName(impact.get(&"source_id", &"")), target_id)
	var sprite := play_at(anchor, fx, target_id, scale, on_cue, flip)
	if sprite != null and atlas.get("audio") != null and show_text.is_valid():
		impact[&"has_pixel_audio"] = true
	return sprite != null and on_cue.is_valid()


## 一次区域施法只生成一个精灵。用施法者身高确定缩放，中心始终跟随地块投影。
func play_area(event: Dictionary, impacts: Array, show_text: Callable) -> bool:
	var world: Vector3 = event.area_world
	if not is_instance_valid(_camera) or _camera.is_position_behind(world):
		return false
	var atlas: Dictionary = event.pixel_fx
	var caster := StringName(event.attacker_id)
	var height := projected_height(_units.get(caster), _camera)
	var scale := Vector2.ONE * (height / REF_HEIGHT) if height > 0.0 else Vector2.ONE
	var callbacks: Array[Callable] = []
	for impact in impacts:
		if impact.get(&"pincer", false):
			continue
		var callback := _text_cue(impact, atlas, show_text)
		if callback.is_valid():
			callbacks.append(callback)
			impact[&"area_text"] = true
		if atlas.get("audio") != null:
			impact[&"has_pixel_audio"] = true
	var notify := func(kind: String, ordinal: int):
		for callback in callbacks:
			callback.call(kind, ordinal)
	var fx := atlas.merged({&"area_world": world}, true)
	var flip := bool(atlas.get("directional", false)) \
		and facing_flip(event.get(&"attacker_cell"), event.get(&"area_cell"))
	return play_at(_camera.unproject_position(world), fx, caster, scale, notify, flip) != null


func _text_cue(impact: Dictionary, atlas: Dictionary, show_text: Callable) -> Callable:
	var kind := "heal" if impact.get(&"healing", 0) > 0 else "damage" if impact.get(&"damage", 0) > 0 else "status"
	if not impact.get(&"hit", true) or impact.get("resisted", false):
		kind = "damage"
	var field := &"healing" if kind == "heal" else &"damage"
	var amount := int(impact.get(field, 0))
	var count := 0
	for cue in atlas.get("events", []):
		if cue.type == kind:
			count += 1
	if count == 0:
		return Callable()
	return func(event_type: String, ordinal: int):
		if event_type != kind or not show_text.is_valid():
			return
		if kind == "status" or amount == 0 or not impact.get(&"hit", true):
			if ordinal == 1:
				show_text.call(impact)
			return
		var portion := amount / count + (1 if ordinal <= amount % count else 0)
		if portion > 0:
			var part := impact.merged({field: portion}, true)
			if ordinal > 1:
				part.erase("condition_label")
			if ordinal > 1 and kind == "damage":
				part.erase("drain")
				part.erase("pushed")
				part.erase("on_hit_status")
			show_text.call(part)


## 在 anchor 处播放一次图集动画（fx 为 PixelEffectLibrary.build_atlas 的成功结果；
## anchor.x < 0 表示无效锚点，直接忽略）。target_id 只作断言/调试标注。
## scale 为可选等比缩放（默认 1）：在加入场景并发出 fx_spawned 之前生效，
## 观察者首帧即见最终尺寸；offset=-pivot 在缩放后仍使 pivot 像素锚在 anchor。
## 旧调用（不含 scale）行为不变。flip 围绕节点原点（pivot 已对齐到原点）水平镜像，
## 不改变 sprite.scale，脚点锚与等比缩放保持原样。返回生成的 AnimatedSprite2D；参数无效返回 null。
func play_at(anchor: Vector2, fx: Dictionary, target_id: StringName = &"", scale := Vector2.ONE, on_cue := Callable(), flip := false) -> Node:
	if anchor.x < 0.0 or anchor.y < 0.0 or fx.is_empty() or not is_inside_tree():
		return null
	var atlas_texture: Texture2D = fx.get("texture")
	if atlas_texture == null:
		return null
	var frame_width := int(fx.get("frame_width", 0))
	var frame_height := int(fx.get("frame_height", 0))
	var columns := int(fx.get("columns", 0))
	var frame_count := int(fx.get("frame_count", 0))
	if frame_width <= 0 or frame_height <= 0 or columns <= 0 or frame_count <= 0:
		return null
	var fps := float(fx.get("fps", 12.0))

	var frames := SpriteFrames.new()
	frames.add_animation(FX_ANIMATION)
	frames.set_animation_speed(FX_ANIMATION, fps)
	frames.set_animation_loop(FX_ANIMATION, false)
	for i in frame_count:
		var cell := AtlasTexture.new()
		cell.atlas = atlas_texture
		cell.region = Rect2(
			(i % columns) * frame_width, (i / columns) * frame_height, frame_width, frame_height
		)
		frames.add_frame(FX_ANIMATION, cell)

	var sprite := AnimatedSprite2D.new()
	sprite.name = "PixelFxHit"
	sprite.sprite_frames = frames
	sprite.animation = FX_ANIMATION
	sprite.centered = false
	var pivot: Vector2i = fx.get("pivot", Vector2i.ZERO)
	# centered=false 时 flip_h 只在绘制矩形内镜像：非居中 pivot 需平移矩形，
	# 使 pivot 像素仍落在节点原点（锚点）上。
	if flip:
		sprite.offset = Vector2(float(pivot.x - frame_width), -float(pivot.y))
	else:
		sprite.offset = -Vector2(pivot)
	sprite.position = anchor
	# 倍率跟随每个实例保存，镜头变化时始终基于当前投影重新计算。
	var factor := float(fx.get("board_scale", 1.0)) if _on_board else 1.0
	sprite.set_meta(&"scale_factor", factor)
	sprite.scale = scale * factor
	sprite.set_meta(&"facing_flip", flip)
	sprite.flip_h = flip
	sprite.self_modulate = fx.get("color", Color.WHITE)
	if fx.has(&"area_world"):
		sprite.set_meta(&"area_world", fx.area_world)
	sprite.set_meta(&"target_id", target_id)
	sprite.set_meta(&"frame_count", frame_count)
	_root.add_child(sprite)
	sprite.play()
	_active.append(sprite)
	sprite.animation_finished.connect(_atlas_finished.bind(sprite))
	fx_spawned.emit(sprite)
	var cursor := {"frame": -1, "counts": {}}
	var advance := _advance.bind(sprite, fx, cursor, on_cue)
	sprite.frame_changed.connect(advance)
	advance.call()
	# 兜底自回收：动画回调被阻断（暂停/极端帧率）时由定时器兜住，避免永驻。
	get_tree().create_timer(float(frame_count) / maxf(fps, 0.1) + SPARK_LIFETIME + 0.5, false).timeout.connect(
		_finish.bind(sprite)
	)
	return sprite


## 立即回收所有仍在播放的特效（跳过 / 演出结束 / 重复开战前调用）。
func clear() -> void:
	for raw in _active:
		var sprite: Node = raw
		if is_instance_valid(sprite):
			sprite.queue_free()
	_active.clear()


## 仍在台上的特效节点数。
func active_count() -> int:
	var live := 0
	for raw in _active:
		if is_instance_valid(raw):
			live += 1
	return live


## 仍在台上的特效节点列表（浅拷贝）。
func active_sprites() -> Array:
	var live: Array = []
	for raw in _active:
		if is_instance_valid(raw):
			live.append(raw)
	return live


## 图集结束只隐藏自身，子粒子继续显示。最后一簇消散后才允许下一次出手。
func _atlas_finished(sprite: AnimatedSprite2D) -> void:
	sprite.self_modulate.a = 0.0
	for child in sprite.get_children():
		if child is AudioStreamPlayer:
			child.stop()
		elif child is CPUParticles2D and not child.is_queued_for_deletion():
			# _burst 已先连接 queue_free，检查时可忽略刚结束的粒子。
			child.finished.connect(_finish_if_drained.bind(sprite))
	_finish_if_drained(sprite)


func _finish_if_drained(sprite: AnimatedSprite2D) -> void:
	for child in sprite.get_children():
		if child is CPUParticles2D and not child.is_queued_for_deletion():
			return
	_finish(sprite)


## 参数保持无类型：兜底定时器可能晚于精灵释放触发，带类型参数会在调用点
## 转换失败（freed Object → Node）；此处先验存活再使用。
func _finish(sprite) -> void:
	if not is_instance_valid(sprite):
		return
	if not _active.has(sprite):
		return
	_active.erase(sprite)
	sprite.queue_free()
	fx_finished.emit(sprite)

## 每个实例独立推进，首帧和低帧率跨越的事件都只触发一次。
func _advance(sprite: AnimatedSprite2D, fx: Dictionary, cursor: Dictionary, on_cue: Callable) -> void:
	if not _active.has(sprite) or sprite.frame <= cursor.frame:
		return
	var start := int(fx.get("audio_frame", -1))
	if cursor.frame < start and start <= sprite.frame and fx.get("audio") != null:
		var sound := AudioStreamPlayer.new()
		sound.bus = &"Effects"
		sound.stream = fx.audio
		sprite.add_child(sound)
		sound.play(float(sprite.frame - start) / fx.fps)
	for cue in fx.get("events", []):
		if cursor.frame < cue.frame and cue.frame <= sprite.frame:
			var kind: String = cue.type
			var ordinal := int(cursor.counts.get(kind, 0)) + 1
			cursor.counts[kind] = ordinal
			if fx.get("density", 0) > 0:
				_burst(sprite, fx.density)
			cue_reached.emit(sprite, kind, ordinal)
			if on_cue.is_valid():
				on_cue.call(kind, ordinal)
	cursor.frame = sprite.frame


func _burst(sprite: AnimatedSprite2D, density: int) -> void:
	var sparks := CPUParticles2D.new()
	sparks.emitting = false
	sparks.amount = density
	sparks.position = Vector2(0, -32)
	sparks.one_shot = true
	sparks.explosiveness = 1.0
	sparks.lifetime = SPARK_LIFETIME
	sparks.direction = Vector2.UP
	sparks.spread = 125
	sparks.gravity = Vector2(0, 135)
	sparks.initial_velocity_min = 38
	sparks.initial_velocity_max = 105
	sparks.scale_amount_max = 3
	sparks.color = sprite.self_modulate
	sprite.add_child(sparks)
	sparks.finished.connect(sparks.queue_free)
	sparks.emitting = true
