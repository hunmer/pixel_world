## 剧情角色的 64px 图集、立绘和朝向读取。
class_name FreeCharacterSheet
extends RefCounted

## 内置 registry 与图集几何 manifest（客户端静态能力）随游戏分发；图集 PNG 实体
## 由战棋工作室服务端种子内容持有（game-archive/server/seed/content），此处
## 仅经 FileAccess 原位读取，不在 Godot 素材目录持有副本（见 docs/asset_entity_migration.md）。
const PACK_PATH := "res://assets/characters/story_cast/"
const SeedPack := preload("res://scripts/studio/seed_content_pack.gd")
const Resolver := preload("res://scripts/studio/seed_content_resolver.gd")
const MANIFEST_PATH := PACK_PATH + "manifest.json"
const REGISTRY_PATH := "res://assets/character_art_registry.json"
const SHEET_DIR_KEY := "characters/story_cast"
const FRAME_WIDTH := 64
const FRAME_HEIGHT := 64
const RUN_DOWN_ROW := 7
const RUN_UP_ROW := 8
const RUN_LEFT_ROW := 9
const IDLE_FRONT_ROW := 10

static var _manifest_cache: Dictionary = {}
static var _registry_cache: Dictionary = {}
static var _sheet_cache: Dictionary = {}
static var _frame_cache: Dictionary = {}
static var _idle_cache: Dictionary = {}

# =====================================================================
# 项目上下文注入（P4 计划 §6.3；由 GameContentContext 统一驱动，勿手工散调）
# =====================================================================

## 注入态：registry 来自项目快照，sheet 图集从 pack_dir（user:// 或绝对路径）解析。
static var _context_active := false
static var _context_id := ""
static var _pack_dir := ""
## 上下文代数：每次注入/清除 +1，纹理缓存键前缀，杜绝跨上下文串图。
static var _generation := 0


## 注入一份项目角色 registry（schema 同 assets/character_art_registry.json 的子集：
## { characters: {id -> {name_cn, class_id, file, ...}}, class_defaults: {class_id -> id} }）。
## file 相对 pack_dir 解析（也允许 res:// 绝对引用内置图集）。
## 先整体校验（validate_registry），通过后深拷贝持有并清空纹理缓存。
## 返回 {ok: bool, errors: Array[String]}。
static func set_registry(reg: Dictionary, pack_dir: String = "", context_id: String = "") -> Dictionary:
	var check := validate_registry(reg, pack_dir)
	if not bool(check.get("ok", false)):
		return check
	_context_active = true
	_context_id = context_id
	_pack_dir = pack_dir
	_registry_cache = reg.duplicate(true)
	_bump_generation()
	return { ok = true, errors = [] }


## 退出注入态：清空 registry 与全部纹理缓存，下次访问重读内置 registry/图集。
static func clear_context() -> void:
	_context_active = false
	_context_id = ""
	_pack_dir = ""
	_registry_cache = {}
	_bump_generation()


static func has_context() -> bool:
	return _context_active


## 注入状态摘要（调试 / 契约断言用）。
static func context_status() -> Dictionary:
	_load_registry()
	var characters: Dictionary = _registry_cache.get("characters", {})
	return {
		active = _context_active,
		context_id = _context_id,
		pack_dir = _pack_dir,
		generation = _generation,
		count = characters.size(),
	}


static func _bump_generation() -> void:
	_generation += 1
	_sheet_cache = {}
	_frame_cache = {}
	_idle_cache = {}


const KNOWN_SHEET_EXTS := [".png", ".webp", ".jpg", ".jpeg"]


## 校验一份角色 registry 快照（结构 + 引用闭环），零副作用。
## 校验锚：内置 res://assets/character_art_registry.json 必须恒通过（契约锁定，
## pack_dir 参数取 "" 时内置 registry 的 file 均为相对名，此锚只在 pack_dir 非空
## 校验时放宽——见 pack_dir 检查）。
static func validate_registry(reg: Dictionary, pack_dir: String = "") -> Dictionary:
	var errors: Array = []
	var characters: Variant = reg.get("characters", null)
	if characters is not Dictionary or (characters as Dictionary).is_empty():
		return { ok = false, errors = ["characters: 缺少非空 characters 对象"] }
	var ids := {}
	var needs_pack := false
	for cid in (characters as Dictionary).keys():
		var raw: Variant = (characters as Dictionary)[cid]
		if raw is not Dictionary:
			errors.append("characters.%s: 条目必须是对象" % String(cid))
			continue
		var entry: Dictionary = raw
		var file := String(entry.get("file", ""))
		if file == "":
			errors.append("characters.%s: 缺少 file" % String(cid))
			continue
		var ext_ok := false
		for ext in KNOWN_SHEET_EXTS:
			if file.to_lower().ends_with(ext):
				ext_ok = true
				break
		if not ext_ok:
			errors.append("characters.%s: file 必须是 %s 图像" % [String(cid), "/".join(KNOWN_SHEET_EXTS)])
		elif not (file.begins_with("res://") or file.begins_with("user://") or file.begins_with("/")):
			needs_pack = true
		ids[String(cid)] = true
	var defaults: Variant = reg.get("class_defaults", null)
	if defaults != null and defaults is not Dictionary:
		errors.append("characters: class_defaults 必须是对象")
	elif defaults is Dictionary:
		for klass in (defaults as Dictionary).keys():
			var target := String((defaults as Dictionary)[klass])
			if not ids.has(target):
				errors.append("class_defaults.%s: 悬空引用 %s（不在 characters 内）" % [String(klass), target])
	if needs_pack and pack_dir == "":
		errors.append("characters: file 为相对路径时必须提供 pack_dir")
	return { ok = errors.is_empty(), errors = errors }


static func manifest() -> Dictionary:
	if _manifest_cache.is_empty() and FileAccess.file_exists(MANIFEST_PATH):
		var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(MANIFEST_PATH))
		if parsed is Dictionary:
			_manifest_cache = parsed as Dictionary
	return _manifest_cache.duplicate(true)


static func _data() -> Dictionary:
	if _manifest_cache.is_empty():
		manifest()
	return _manifest_cache


static func registry() -> Dictionary:
	_load_registry()
	return _registry_cache.duplicate(true)


static func _load_registry() -> void:
	if _context_active:
		return
	if _registry_cache.is_empty():
		var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(REGISTRY_PATH))
		if parsed is Dictionary:
			_registry_cache = parsed


static func character_ids() -> Array[StringName]:
	_load_registry()
	var ids: Array[StringName] = []
	for id: String in _registry_cache.get("characters", {}):
		ids.append(StringName(id))
	return ids


static func character_entry(character_id: StringName) -> Dictionary:
	_load_registry()
	var entries: Dictionary = _registry_cache.get("characters", {})
	return (entries.get(String(character_id), {}) as Dictionary).duplicate()


static func character_for_class(class_id: StringName) -> StringName:
	_load_registry()
	var defaults: Dictionary = _registry_cache.get("class_defaults", {})
	return StringName(defaults.get(String(class_id), ""))


static func character_for_unit(unit: Dictionary) -> StringName:
	var id := StringName(unit.get(&"characterId", &""))
	if not character_entry(id).is_empty():
		return id
	return character_for_class(StringName(unit.get(&"classId", unit.get(&"class_id", &""))))


## 内置图集默认目录：同仓库种子目录的绝对路径，或已挂载边车的 res:// 目录。
static var _default_sheet_dir_cache := ""
static func default_sheet_dir() -> String:
	if _default_sheet_dir_cache.is_empty():
		# 导出包形态下先尝试挂载种子内容边车包（开发模式为无操作）。
		SeedPack.ensure_mounted()
		var source := SeedPack.source_dir()
		var packed := SeedPack.PACKED_SEED_DIR.path_join(SHEET_DIR_KEY)
		if not source.is_empty() and DirAccess.dir_exists_absolute(source.path_join(SHEET_DIR_KEY)):
			_default_sheet_dir_cache = source.path_join(SHEET_DIR_KEY)
		elif DirAccess.dir_exists_absolute(packed):
			_default_sheet_dir_cache = packed
		else:
			_default_sheet_dir_cache = PACK_PATH
	return _default_sheet_dir_cache


static func sheet_path(character_id: StringName) -> String:
	var entry := character_entry(character_id)
	if entry.is_empty():
		return ""
	var file := String(entry.get("file", ""))
	if not _context_active:
		return default_sheet_dir().path_join(file)
	# 注入态：兼容内置图集的来源标识，其余相对 pack_dir 解析。
	if file.begins_with("res://"):
		var resolved := Resolver.resolve(file)
		return file if resolved.is_empty() else resolved
	if file.begins_with("user://") or file.is_absolute_path():
		return file
	if _pack_dir == "":
		return ""
	return _pack_dir.path_join(file)


static func sheet_exists(character_id: StringName) -> bool:
	var path := sheet_path(character_id)
	if path.is_empty():
		return false
	if path.begins_with("res://"):
		return FileAccess.file_exists(path) or ResourceLoader.exists(path)
	return FileAccess.file_exists(path)


## 外部（非 res://）sheet 图加载：按扩展分派字节解码，未导入资源不走 ResourceLoader。
static func _load_external_texture(path: String) -> Texture2D:
	var bytes := FileAccess.get_file_as_bytes(path)
	if bytes.is_empty():
		return null
	var image := Image.new()
	var err := FAILED
	var lower := path.to_lower()
	if lower.ends_with(".png"):
		err = image.load_png_from_buffer(bytes)
	elif lower.ends_with(".webp"):
		err = image.load_webp_from_buffer(bytes)
	elif lower.ends_with(".jpg") or lower.ends_with(".jpeg"):
		err = image.load_jpg_from_buffer(bytes)
	else:
		return null
	if err != OK:
		return null
	return ImageTexture.create_from_image(image)


static func sheet_texture(character_id: StringName) -> Texture2D:
	var key := "%d:%s" % [_generation, character_id]
	if _sheet_cache.has(key):
		return _sheet_cache[key] as Texture2D
	var path := sheet_path(character_id)
	if path.is_empty():
		return null
	var texture: Texture2D = null
	if path.begins_with("res://"):
		if ResourceLoader.exists(path):
			texture = load(path) as Texture2D
	if texture == null:
		# res:// 兜底：种子内容边车包里的位图是原始字节（无 .import 重映射，
		# ResourceLoader 不认），FileAccess + 解码路径可原位读取。FileAccess
		# 对绝对路径与 res:// 路径同样有效。
		texture = _load_external_texture(path)
	if texture != null:
		_sheet_cache[key] = texture
	return texture


static func row_spec(row: int) -> Dictionary:
	for value: Variant in _data().get("rows", []):
		var spec: Dictionary = value
		if int(spec.get("row", -1)) == row:
			return spec
	return {}


static func animation_spec(animation_id: StringName) -> Dictionary:
	for value: Variant in _data().get("rows", []):
		var spec: Dictionary = value
		if StringName(spec.get("id", "")) == animation_id:
			return spec
	return {}


static func preview_ids() -> Array[StringName]:
	var ids: Array[StringName] = []
	for value: Variant in _data().get("preview_order", []):
		ids.append(StringName(value))
	return ids


static func valid_frames(row: int) -> Array[int]:
	var frames: Array[int] = []
	for value: Variant in row_spec(row).get("valid_frames", []):
		frames.append(int(value))
	return frames


## 预览播放节奏：一轮动作播完后停驻的秒数（选中预览 / 画廊 / 矩阵共用）。
const REPLAY_HOLD_SECONDS := 2.0


## 一次性播放 + 停驻重播的帧序号：播放段按 fps 前进，播完停在末帧，
## 停驻 REPLAY_HOLD_SECONDS 后回到首帧重新播放。
static func replay_index(elapsed: float, frame_count: int, fps: float) -> int:
	if frame_count <= 0:
		return 0
	var play := float(frame_count) / maxf(fps, 0.001)
	var t := fmod(maxf(elapsed, 0.0), play + REPLAY_HOLD_SECONDS)
	if t >= play:
		return frame_count - 1
	return mini(int(t * fps), frame_count - 1)


static func frame_region(row: int, frame: int) -> Rect2:
	return Rect2(frame * FRAME_WIDTH, row * FRAME_HEIGHT, FRAME_WIDTH, FRAME_HEIGHT)


static func frame_texture(
	character_id: StringName,
	row: int,
	frame: int
) -> AtlasTexture:
	if not valid_frames(row).has(frame):
		return null
	return atlas_cell(character_id, row, frame)


static func atlas_cell(character_id: StringName, row: int, column: int) -> AtlasTexture:
	var key := "%d:%s:%d:%d" % [_generation, character_id, row, column]
	if _frame_cache.has(key):
		return _frame_cache[key] as AtlasTexture
	var sheet := sheet_texture(character_id)
	var region := frame_region(row, column)
	if sheet == null or not Rect2(Vector2.ZERO, sheet.get_size()).encloses(region):
		return null
	var texture := AtlasTexture.new()
	texture.atlas = sheet
	texture.region = region
	texture.filter_clip = true
	_frame_cache[key] = texture
	return texture


static func front_idle_frames(character_id: StringName) -> SpriteFrames:
	return idle_frames(character_id, IDLE_FRONT_ROW)


static func idle_frames(character_id: StringName, row: int) -> SpriteFrames:
	var key := "%d:%s:%d" % [_generation, character_id, row]
	if _idle_cache.has(key):
		return _idle_cache[key]
	if not sheet_exists(character_id):
		return null
	var frames := SpriteFrames.new()
	frames.add_animation(&"idle")
	frames.set_animation_speed(&"idle", float(row_spec(row).get("fps", 8.0)))
	frames.set_animation_loop(&"idle", true)
	for frame: int in valid_frames(row):
		frames.add_frame(&"idle", frame_texture(character_id, row, frame))
	_idle_cache[key] = frames
	return frames


static func direction_spec(direction: StringName) -> Dictionary:
	var directions: Dictionary = _data().get("directions", {})
	return directions.get(String(direction), {}) as Dictionary


static func resolve_direction(screen_delta: Vector2) -> Dictionary:
	var direction := &"down"
	if absf(screen_delta.x) < 0.001:
		if screen_delta.y < 0.0:
			direction = &"up"
	elif absf(screen_delta.y) < 0.001:
		direction = &"right" if screen_delta.x > 0.0 else &"left"
	elif signf(screen_delta.x) == signf(screen_delta.y):
		direction = &"down" if screen_delta.x > 0.0 else &"up"
	else:
		direction = &"right" if screen_delta.x > 0.0 else &"left"
	var resolved := direction_spec(direction).duplicate()
	resolved[&"direction"] = direction
	return resolved


static func facing_screen_delta(
	camera: Camera3D,
	world_position: Vector3,
	facing: Vector3
) -> Vector2:
	var origin := camera.unproject_position(world_position)
	return camera.unproject_position(world_position + facing) - origin


static func pixel_size() -> float:
	var frame: Dictionary = _data().get("frame", {})
	return float(frame.get("pixel_size", 1.0 / 36.0))


## Sprite3D 默认 centered=true 且局部 Y 向上；正 Y 偏移才能把 bottom-center 锚点落到脚底。
static func foot_offset() -> Vector2:
	var frame: Dictionary = _data().get("frame", {})
	var anchor: Array = frame.get("foot_anchor_px", [32, 63])
	return Vector2(
		float(anchor[0]) - float(frame.get("width", FRAME_WIDTH)) * 0.5,
		float(anchor[1]) - float(frame.get("height", FRAME_HEIGHT)) * 0.5
	)
