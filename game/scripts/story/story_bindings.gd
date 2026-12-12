## story_bindings.gd — 战场/关卡 -> 章回 captions 的绑定表（Godot 侧数据）。
##
## 绑定数据在 res://data/story_bindings.json：captions 文件本身属于 game-archive
## 项目工作台（story/captions/），不在 release 安装清单里（live/release manifest
## 只含 campaign/levels/content/assets），因此绑定关系由游戏侧显式声明，不做
## 跨端 schema 变更。匹配优先级：campaign_level_id 精确 > 战场 chapter.id 精确 >
## 战场名称包含。ch01 关卡未建时先靠 id 前缀/名称包含兜底命中，用户建好关卡
## 后把 level_id 补进表即可精确收敛。
class_name StoryBindings
extends RefCounted

const BINDINGS_PATH := "res://data/story_bindings.json"
const DEFAULT_PROJECT_ID := "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"

static var _cache: Variant = null


## 加载并校验绑定表 -> {ok, error, bindings}；文件缺失/结构非法返回错误。
static func load_bindings() -> Dictionary:
	if _cache != null:
		return _cache
	var result := {"ok": false, "error": "", "bindings": {}}
	if not FileAccess.file_exists(BINDINGS_PATH):
		result["error"] = "绑定表不存在：%s" % BINDINGS_PATH
		_cache = result
		return result
	var text := FileAccess.get_file_as_string(BINDINGS_PATH)
	var json := JSON.new()
	if json.parse(text) != OK:
		result["error"] = "绑定表 JSON 解析失败（行 %d）" % json.get_error_line()
		_cache = result
		return result
	if not json.data is Dictionary:
		result["error"] = "绑定表根节点不是对象"
		_cache = result
		return result
	var bindings: Dictionary = {}
	for key: Variant in (json.data as Dictionary).keys():
		var chapter_key := str(key)
		var entry: Variant = (json.data as Dictionary)[key]
		var normalized := _normalize_entry(entry, chapter_key)
		if normalized.is_empty():
			result["error"] = "绑定表条目非法：%s" % chapter_key
			_cache = result
			return result
		bindings[chapter_key] = normalized
	result["bindings"] = bindings
	result["ok"] = true
	_cache = result
	return result


## 匹配战场 -> 绑定条目（含 chapter_id/captions_file/project_id）；未命中返回 {}。
static func match(chapter: Dictionary, campaign_level_id: String) -> Dictionary:
	var loaded := load_bindings()
	if not loaded.get("ok", false):
		return {}
	var bindings: Dictionary = loaded["bindings"]
	var battlefield_id := str(chapter.get("id", ""))
	var battlefield_name := str(chapter.get("name", ""))
	# 1) campaign 关卡 id 精确
	if not campaign_level_id.is_empty():
		for chapter_key: Variant in bindings.keys():
			var entry: Dictionary = bindings[chapter_key]
			var level_ids: Array = entry.get("level_ids", [])
			if level_ids.has(campaign_level_id):
				entry["chapter_id"] = chapter_key
				return entry.duplicate()
	# 2) 战场 id 精确
	if not battlefield_id.is_empty():
		for chapter_key: Variant in bindings.keys():
			var entry: Dictionary = bindings[chapter_key]
			if entry.get("battlefield_ids", []).has(battlefield_id):
				entry["chapter_id"] = chapter_key
				return entry.duplicate()
	# 3) 战场名包含
	for chapter_key: Variant in bindings.keys():
		var entry: Dictionary = bindings[chapter_key]
		for needle: Variant in entry.get("level_name_contains", []):
			if not str(needle).is_empty() and battlefield_name.contains(str(needle)):
				entry["chapter_id"] = chapter_key
				return entry.duplicate()
	return {}


static func _normalize_entry(entry: Variant, chapter_key: String = "") -> Dictionary:
	if not entry is Dictionary:
		return {}
	var record: Dictionary = entry
	var captions_file := str(record.get("captions_file", "")).strip_edges()
	if captions_file.is_empty():
		return {}
	var project_id := str(record.get("project_id", DEFAULT_PROJECT_ID)).strip_edges()
	if project_id.is_empty():
		# 条目省略/留空 project_id 时回默认项目（ch01 所在 game-archive 项目），
		# 不拒绝——绑定表是 Godot 侧数据，缺省走同一项目最常见。
		project_id = DEFAULT_PROJECT_ID
	var level_ids := _string_array(record.get("level_ids", []))
	var battlefield_ids := _string_array(record.get("battlefield_ids", []))
	var level_name_contains := _string_array(record.get("level_name_contains", []))
	return {
		"chapter_id": chapter_key,
		"captions_file": captions_file,
		"project_id": project_id,
		"level_ids": level_ids,
		"battlefield_ids": battlefield_ids,
		"level_name_contains": level_name_contains,
	}


static func _string_array(raw: Variant) -> Array:
	var values: Array = []
	if not raw is Array:
		return values
	for value: Variant in (raw as Array):
		var text := str(value)
		if not text.is_empty():
			values.append(text)
	return values
