## battle_sprite_flow.gd — 单位 sprite 流水线（battle.gd _ready 拆分件）：
## 生成（含 P3 自定义立绘帧解析）、开场朝向、逻辑朝向同步、状态刷新与 L1
## 对齐调试打印。纯表现层装配 glue：不碰结算内核；_unit_sprites 字典由 battle.gd
## 持有并按引用共享（本模块的增删对 battle.gd 立即可见，契约直戳不受影响）。
extends RefCounted

const IsoProjection = preload("res://scripts/iso/iso_projection_3d.gd")
const FacingRules = preload("res://scripts/systems/facing_rules.gd")

var _board: Node = null
var _renderer: Node = null
var _grid: GridSystem = null
var _chapter: Dictionary = {}
var _sunlight: Node = null
var _unit_sprites: Dictionary = {}
var _damage_camera_fn: Callable = Callable()


func setup(board: Node, renderer: Node, grid: GridSystem, chapter: Dictionary, sunlight: Node, unit_sprites: Dictionary, damage_camera_fn: Callable) -> void:
	_board = board
	_renderer = renderer
	_grid = grid
	_chapter = chapter
	_sunlight = sunlight
	_unit_sprites = unit_sprites
	_damage_camera_fn = damage_camera_fn


func spawn(u: Dictionary) -> void:
	var us := UnitSprite3D.new()
	us.equipment = UnitSprite3D.WeaponVisual.resolve(u, _chapter)
	us.portrait_receives_battle_light = true
	us.battle_sun = _sunlight.sun
	us.show_profession_icon = true
	# P3 自定义角色素材：单位带 assetId 且版本快照能解析出 character 帧 → 注入自定义立绘；
	# 解析失败/缺失 → 不注入，安全走内置图集（新出场与增援共用此路径，读档单位由
	# 存档 codec 保留的 assetId 字段同样走到这里）。
	var studio_frame := studio_frame_for(u)
	if not studio_frame.is_empty():
		us.set_studio_frame(studio_frame)
	_board.add_child(us)
	us.setup(u, _board, Callable(_renderer, "visual_top_level"))
	_unit_sprites[u.id] = us


## 解析单位的自定义角色立绘帧（P3）：unit.assetId → 版本快照/本地素材库 →
## StudioUnitVisual.resolve_frame。发布战场用 chapter.studio_asset_root + user_assets
## 快照；编辑器战场无 asset_root 时退回本地素材库 user://custom_assets（同一 blob
## 布局）。任何失败返回空字典（调用方不注入 → 内置立绘）。
func studio_frame_for(u: Dictionary) -> Dictionary:
	var asset_id := String(u.get(&"assetId", ""))
	if asset_id.is_empty():
		return {}
	var snapshot: Dictionary = _chapter.get("user_assets", {}) if _chapter.get("user_assets", {}) is Dictionary else {}
	if not snapshot.has(asset_id):
		return {}
	var descriptor: Dictionary = snapshot[asset_id] if snapshot[asset_id] is Dictionary else {}
	if descriptor.is_empty():
		return {}
	var asset_root := String(_chapter.get("studio_asset_root", ""))
	if asset_root.is_empty():
		asset_root = "user://custom_assets"
	var blob_root := String(_chapter.get("studio_blob_root", ""))
	var frame := StudioUnitVisual.resolve_frame(asset_root, descriptor, blob_root)
	return frame if bool(frame.get("ok", false)) else {}


## 开场时让每个单位面向最近的敌对单位；单位移动后仍由 UnitSprite3D.face_movement() 接管朝向。
## 第一行同步初始化「逻辑朝向」（unit.facing，网格空间）：背击规则的判定依据，
## 与下方表现层 sprite 朝向同语义（最近敌）；移动后的逻辑朝向由 GridSystem.place_unit 统一维护。
## 已有逻辑朝向的单位（读档恢复）优先按逻辑朝向同步 sprite，不再按最近敌重转 —— 视觉与判定一致。
func orient_to_opponents() -> void:
	FacingRules.initialize_facings(_grid.units.values())
	for raw_unit in _grid.units.values():
		var unit: Dictionary = raw_unit
		if bool(unit.get(&"isDead", false)):
			continue
		var sprite: UnitSprite3D = _unit_sprites.get(unit.get(&"id", &""))
		if sprite == null or not is_instance_valid(sprite):
			continue
		if FacingRules.get_facing(unit) != FacingRules.NO_FACING:
			sync_facing(unit)
			continue
		var nearest_sprite: UnitSprite3D = null
		var nearest_distance := INF
		for raw_opponent in _grid.units.values():
			var opponent: Dictionary = raw_opponent
			if bool(opponent.get(&"isDead", false)) or opponent.get(&"faction", &"") == unit.get(&"faction", &""):
				continue
			var opponent_sprite: UnitSprite3D = _unit_sprites.get(opponent.get(&"id", &""))
			if opponent_sprite == null or not is_instance_valid(opponent_sprite):
				continue
			var distance := sprite.global_position.distance_squared_to(opponent_sprite.global_position)
			if distance < nearest_distance:
				nearest_distance = distance
				nearest_sprite = opponent_sprite
		if nearest_sprite != null:
			var facing := nearest_sprite.global_position - sprite.global_position
			facing.y = 0.0
			if facing.length_squared() > 0.0:
				sprite.set_pose(CharacterSheet.POSE_IDLE, facing.normalized())


## 把逻辑朝向 unit.facing（网格空间）同步到 sprite 世界朝向。
## 开场、移动撤销和攻击演出复用；旧档没有朝向时保留 sprite 原朝向。
func sync_facing(unit: Dictionary) -> void:
	var sprite: UnitSprite3D = _unit_sprites.get(unit.get(&"id", &""))
	if sprite == null or not is_instance_valid(sprite):
		return
	var facing := FacingRules.get_facing(unit)
	if facing == FacingRules.NO_FACING:
		return
	var pos: Vector2i = unit.get(&"position", Vector2i.ZERO)
	var world_delta := IsoProjection.grid_to_world(pos + facing, 0.0) - IsoProjection.grid_to_world(pos, 0.0)
	world_delta.y = 0.0
	if world_delta.length_squared() > 0.0:
		sprite.set_pose(CharacterSheet.POSE_IDLE, world_delta.normalized())


func debug_print_alignment() -> void:
	# 2D 版简化：只打印 cell 与单位屏幕坐标
	for u in _grid.units.values():
		var us: UnitSprite3D = _unit_sprites.get(u.id)
		if us == null:
			continue
		var pos: Vector2i = u.position

		var lvl := 0
		if _renderer != null:
			lvl = _renderer.visual_top_level(pos.x, pos.y)
		var projection_camera: Camera3D = _damage_camera_fn.call()
		if projection_camera == null:
			continue
		var screen := IsoProjection.world_to_screen(projection_camera, IsoProjection.grid_to_world(pos, float(lvl)))
		print("[DEBUG-unit-align] id=%s name=%s cell=%s screen=%s actual=%s" % [
			str(u.id), str(u.name), str(pos), str(screen), str(us.global_position)
		])


func refresh_all() -> void:
	for us in _unit_sprites.values():
		us.update_state()
