## pixel_effect_library.gd — 内置战棋素材库「独立读取」适配器（技能命中特效）。
## 职责：经 ArchivePaths 定位 game-archive 内置素材库，读取 kind=skill/effect 描述符，
## 按 skill.effectId 解析特效并把 effect 规范化为可直接逐帧播放的图集参数；
## 全链路纯读 + 静态无状态：文件缺失 / 坏 JSON / 坏素材 / 草稿技能一律返回结构化
## 错误或空结果，绝不抛错、绝不写盘、不依赖 studio 安装管线（bake 导入前的过渡读取层）。
class_name PixelEffectLibrary
extends RefCounted

const ArchivePaths := preload("res://scripts/studio/archive_paths.gd")
const StudioManifest := preload("res://scripts/studio/studio_manifest.gd")

## 素材描述符兼容上限（与网页端素材校验口径一致）。
const EFFECT_VERSION := 1
const MAX_FRAME_EDGE := 512
const MAX_FRAMES := 240
const MIN_FPS := 1.0
const MAX_FPS := 60.0
const MAX_ATLAS_EDGE := 4096
const MAX_ATLAS_AREA := 8388608
## base64 长度上限：解码前先拒绝超长输入，避免巨型字符串拖垮 base64→raw。
const MAX_PNG_BASE64_CHARS := 16777216

## 源图带 PixelFX `directional` 元标签的新素材来源（旧 6 图集与垂直光柱不镜像）。
const DIRECTIONAL_SOURCES: Array[String] = [
	"melee/thrust",
	"melee/double-slash",
	"melee/dagger-flurry",
	"melee/heavy-cleave",
	"melee/spear-sweep",
	"impacts/crit-hit",
	"impacts/hit-spark",
	"shadow/life-steal",
]

## PNG 魔数（89 50 4E 47 0D 0A 1A 0A）：解码前先校验，避免坏字节进 Image。
const PNG_MAGIC: Array[int] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]

## skill/effect 描述符字段名（网页端命名，跨端契约）。
const FIELD_ID := &"id"
const FIELD_KIND := &"kind"
const FIELD_NAME := &"name"
const FIELD_EFFECT_ID := &"effectId"
const FIELD_EFFECT := &"effect"


## 内置战棋素材库绝对路径（game-archive/game_data/assets/<builtin>/library.json）。
## 工程不在源码仓库内运行时返回 ""，调用方按「缺库」容错。
static func builtin_library_path() -> String:
	return ArchivePaths.source_path(
		"game_data/assets/" + ArchivePaths.BUILTIN_PROJECT_ID + "/library.json"
	)


## 读取素材库的技能列表：{ok, error, skills: Array[Dictionary], effects: Dictionary}。
## skills 元素 = {id, name, effectId}（effectId 可为 "" 表示草稿/未绑定，仍列出供选择）；
## effects = effect_id → effect 描述符（原样 Dictionary，供 build_atlas 校验）。
## 只认 kind=="skill"/"effect" 条目，其余素材（building/plant/...）原样忽略；
## 单条目结构非法时 push_warning 跳过，不拖垮整库。
static func load_skills(path: String = "") -> Dictionary:
	var resolved := path if not path.is_empty() else builtin_library_path()
	if resolved.is_empty():
		return _fail("素材库路径不可用：工程不在源码仓库内运行")
	if not FileAccess.file_exists(resolved):
		return _fail("素材库不存在：%s" % resolved)
	var text := FileAccess.get_file_as_string(resolved)
	if text.is_empty() and not _is_empty_file(resolved):
		return _fail("素材库读取失败：%s" % resolved)
	var parsed = JSON.parse_string(text)
	if parsed == null or not (parsed is Dictionary):
		return _fail("素材库不是合法 JSON 对象：%s" % resolved)
	var library: Dictionary = parsed
	if int(library.get("version", 0)) != EFFECT_VERSION:
		return _fail("素材库版本不支持（期望 %d）：%s" % [EFFECT_VERSION, resolved])
	var assets = library.get("assets")
	if not (assets is Array):
		return _fail("素材库 assets 不是数组：%s" % resolved)
	var skills: Array[Dictionary] = []
	var battle_skills: Array[Dictionary] = []
	var effects: Dictionary = {}
	for raw in assets:
		if not (raw is Dictionary):
			continue
		var entry: Dictionary = raw
		var kind := String(entry.get(FIELD_KIND, ""))
		if kind == "skill":
			var skill := _normalize_skill(entry)
			if skill.is_empty():
				push_warning("[PixelEffectLibrary] 跳过非法技能条目：%s" % str(entry.get(FIELD_ID)))
				continue
			skills.append(skill)
			if entry.get("skillId") is String and not entry.skillId.is_empty() and entry.id in [entry.skillId, String(entry.skillId).to_snake_case()]:
				battle_skills.append(entry)
		elif kind == "effect":
			var effect_id := String(entry.get(FIELD_ID, ""))
			if effect_id.is_empty() or not (entry.get(FIELD_EFFECT) is Dictionary):
				push_warning("[PixelEffectLibrary] 跳过非法特效条目：%s" % effect_id)
				continue
			effects[effect_id] = entry[FIELD_EFFECT]
	var settings: Variant = library.get("settings", {})
	var managed: bool = not battle_skills.is_empty() or (settings is Dictionary and settings.get("battleSkills") == true)
	return {"ok": true, "error": "", "skills": skills, "battle_skills": battle_skills, "managed": managed, "effects": effects}


## 技能 → 特效描述符解析：skill 来自 load_skills().skills；
## 草稿（effectId 为空）或找不到对应 effect 时返回空 Dictionary，不抛错。
static func resolve_effect(skill: Dictionary, effects: Dictionary) -> Dictionary:
	var effect_id := String(skill.get("effectId", ""))
	if effect_id.is_empty():
		return {}
	var effect = effects.get(effect_id)
	if effect is Dictionary:
		return effect.merged({"params": skill.get("effectParams", {})}, true)
	return {}


## 特效描述符 → 可播放图集：{ok, error, texture, frame_width, frame_height,
## columns, frame_count, fps, pivot: Vector2i}。逐项校验声明字段（含边界），
## 再校验声明 atlas 上限（边/面积）；base64 长度先行拒绝，解码后校验 PNG 魔数，
## 并在完整解码前解析 IHDR 宽高、要求与声明图集严格一致（横向优先填帧）。
static func build_atlas(effect: Dictionary) -> Dictionary:
	if effect.is_empty():
		return _fail("特效描述符为空")
	if int(effect.get("version", 0)) != EFFECT_VERSION:
		return _fail("特效版本不支持（期望 %d）" % EFFECT_VERSION)
	var frame_width := _require_int(effect, "frameWidth", 1, MAX_FRAME_EDGE)
	if frame_width < 0:
		return _fail("frameWidth 越界（1-%d）" % MAX_FRAME_EDGE)
	var frame_height := _require_int(effect, "frameHeight", 1, MAX_FRAME_EDGE)
	if frame_height < 0:
		return _fail("frameHeight 越界（1-%d）" % MAX_FRAME_EDGE)
	var frame_count := _require_int(effect, "frameCount", 1, MAX_FRAMES)
	if frame_count < 0:
		return _fail("frameCount 越界（1-%d）" % MAX_FRAMES)
	var columns := _require_int(effect, "columns", 1, frame_count)
	if columns < 0:
		return _fail("columns 越界（1-frameCount）")
	var fps := _require_number(effect, "fps", MIN_FPS, MAX_FPS)
	if fps < 0.0:
		return _fail("fps 越界（%s-%s）" % [str(MIN_FPS), str(MAX_FPS)])
	var pivot_x := _require_int(effect, "pivotX", 0, frame_width)
	if pivot_x < 0:
		return _fail("pivotX 越界（0-frameWidth）")
	var pivot_y := _require_int(effect, "pivotY", 0, frame_height)
	if pivot_y < 0:
		return _fail("pivotY 越界（0-frameHeight）")
	var rows := int(ceil(float(frame_count) / float(columns)))
	var atlas_width := columns * frame_width
	var atlas_height := rows * frame_height
	if atlas_width > MAX_ATLAS_EDGE or atlas_height > MAX_ATLAS_EDGE:
		return _fail("atlas 边超限（%dx%d > %d）" % [atlas_width, atlas_height, MAX_ATLAS_EDGE])
	if atlas_width * atlas_height > MAX_ATLAS_AREA:
		return _fail("atlas 面积超限（%d > %d）" % [atlas_width * atlas_height, MAX_ATLAS_AREA])
	var b64 := String(effect.get("pngBase64", ""))
	if b64.is_empty():
		return _fail("pngBase64 缺失（当前仅支持 PNG 图集）")
	if b64.length() > MAX_PNG_BASE64_CHARS:
		return _fail(
			"pngBase64 超长（%d > %d 字符）" % [b64.length(), MAX_PNG_BASE64_CHARS]
		)
	var bytes := Marshalls.base64_to_raw(b64)
	if bytes.size() < PNG_MAGIC.size():
		return _fail("pngBase64 解码后不足 PNG 头")
	for i in PNG_MAGIC.size():
		if bytes[i] != PNG_MAGIC[i]:
			return _fail("pngBase64 不是 PNG（魔数不符）")
	# IHDR 尺寸先于完整解码：魔数后首块必为 IHDR（offset 16 宽 / 20 高）。
	# 注意 decode_u32 是小端，PNG 数值是大端 → 手工按大端组字节。
	if bytes.size() < 33:
		return _fail("PNG 数据不完整（不足 IHDR 块）")
	var ihdr_width := (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]
	var ihdr_height := (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]
	if ihdr_width != atlas_width or ihdr_height != atlas_height:
		return _fail(
			"PNG IHDR 尺寸与声明图集不符（IHDR %dx%d，声明 %dx%d）"
			% [ihdr_width, ihdr_height, atlas_width, atlas_height]
		)
	var image := Image.new()
	var err := image.load_png_from_buffer(bytes)
	if err != OK:
		return _fail("PNG 解码失败（code=%d）" % err)
	if image.get_width() != atlas_width or image.get_height() != atlas_height:
		return _fail(
			"图集尺寸不匹配（期望 %dx%d，实际 %dx%d）"
			% [atlas_width, atlas_height, image.get_width(), image.get_height()]
		)
	var events = effect.get("events", [])
	if not events is Array or events.size() > frame_count * 3:
		return _fail("事件列表无效")
	var seen := {}
	for cue in events:
		if not cue is Dictionary or cue.get("type") not in ["damage", "heal", "status"]:
			return _fail("事件类型无效")
		var frame := _require_int(cue, "frame", 0, frame_count - 1)
		var key := "%s:%d" % [cue.type, frame]
		if frame < 0 or seen.has(key):
			return _fail("事件帧越界或重复")
		seen[key] = true
	events = events.duplicate()
	events.sort_custom(func(a, b): return a.frame < b.frame)
	var stream: AudioStream
	var audio_frame := -1
	if effect.has("audio"):
		var audio = effect.audio
		if not audio is Dictionary or not audio.get("base64") is String:
			return _fail("音效格式无效")
		audio_frame = _require_int(audio, "frame", 0, frame_count - 1)
		if audio_frame < 0 or audio.base64.length() + b64.length() > 480 * 1024:
			return _fail("音效帧或大小超限")
		var data := Marshalls.base64_to_raw(audio.base64)
		match audio.get("format"):
			"wav": stream = AudioStreamWAV.load_from_buffer(data)
			"mp3": stream = AudioStreamMP3.load_from_buffer(data)
		if stream == null:
			return _fail("音效解码失败")
	var params = effect.get("params", {})
	if not params is Dictionary or not params.get("color", "") is String:
		return _fail("技能特效参数无效")
	var board_scale := _require_number(params, "boardScale", 0.25, 2.0) if params.has("boardScale") else 1.0
	if not is_finite(board_scale) or board_scale < 0.0:
		return _fail("战棋特效倍率须在 0.25 到 2 之间")
	var density := _require_int(params, "particleDensity", 0, 100) if params.has("particleDensity") else 0
	if density < 0:
		return _fail("粒子密度越界")
	return {
		"ok": true,
		"error": "",
		"events": events,
		"audio": stream,
		"audio_frame": audio_frame,
		"color": Color.from_string(params.get("color", "#ffffff"), Color.WHITE),
		"density": density,
		"board_scale": board_scale,
		"texture": ImageTexture.create_from_image(image),
		"frame_width": frame_width,
		"frame_height": frame_height,
		"columns": columns,
		"frame_count": frame_count,
		"fps": fps,
		"pivot": Vector2i(pivot_x, pivot_y),
		"directional": _is_directional_effect(effect),
	}


## 方向素材判定：描述符显式标记，或来源在 PixelFX directional 源清单内。
static func _is_directional_effect(effect: Dictionary) -> bool:
	if bool(effect.get("directional", false)):
		return true
	return String(effect.get("source", "")) in DIRECTIONAL_SOURCES


static func _fail(message: String) -> Dictionary:
	return {"ok": false, "error": message}


static func _normalize_skill(entry: Dictionary) -> Dictionary:
	var id := String(entry.get(FIELD_ID, ""))
	if id.is_empty():
		return {}
	return {
		"id": id,
		"name": String(entry.get(FIELD_NAME, id)),
		"effectId": String(entry.get(FIELD_EFFECT_ID, "")),
		"effectParams": entry.get("effectParams", {}),
	}


## JSON 数值整数校验（兼容 JSON 把 int 解析成整值 float）→ 越界/非整数返回 -1。
static func _require_int(source: Dictionary, key: String, minimum: int, maximum: int) -> int:
	var value = source.get(key, null)
	if value == null or not StudioManifest.is_json_int(value):
		return -1
	var as_int := int(value)
	if as_int < minimum or as_int > maximum:
		return -1
	return as_int


## 数值校验（int/float 皆可）→ 越界/非数值返回 -1.0。
static func _require_number(source: Dictionary, key: String, minimum: float, maximum: float) -> float:
	var value = source.get(key, null)
	if value == null or not (value is int or value is float):
		return -1.0
	var as_float := float(value)
	if as_float < minimum or as_float > maximum:
		return -1.0
	return as_float


## get_file_as_string 对空文件返回 ""，与读失败不可区分 → 用字节大小辅助判断。
static func _is_empty_file(path: String) -> bool:
	var file := FileAccess.open(path, FileAccess.READ)
	if file == null:
		return false
	var empty := file.get_length() == 0
	file.close()
	return empty
