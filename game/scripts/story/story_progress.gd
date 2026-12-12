## story_progress.gd — 章回剧情已看幕标记的战役侧持久化（sidecar 文件）。
##
## 归属依据（docs/campaign_loop.md）：剧情观看标记属于冒险档案（campaign 侧）
## 而非战旗存档——重试战斗、读 battle_saves 快照回放时都不应重播已看过的幕；
## campaign_profile_codec.capture 是显式字段枚举，往存档塞新键会被静默丢弃，
## 且改 codec 动存档契约风险大。因此用 store 主文件旁的 <stem>.story.json
## sidecar：随 store 的 main/bak/tmp/heal 流程同目录、由 _remove_stem 一并清理，
## 不污染 campaign 存档 JSON 与结算随机流。
class_name StoryProgress
extends RefCounted

## 顶层结构：{"version": 1, "chapters": {"<chapter_id>": ["<scene_id>", ...]}}
const FORMAT_VERSION := 1


## 读某章已看幕 id 列表（文件缺失/损坏/版本不符 -> 空数组，视为全部未看，
## 代价只是重播一次对话，安全方向正确）。
static func load_seen(path: String, chapter_id: String) -> Array:
	if not FileAccess.file_exists(path):
		return []
	var text := FileAccess.get_file_as_string(path)
	if text.strip_edges().is_empty():
		return []
	var json := JSON.new()
	if json.parse(text) != OK:
		push_warning("story_progress: 解析失败 %s（行 %d），按全部未看处理" % [path, json.get_error_line()])
		return []
	if not json.data is Dictionary:
		push_warning("story_progress: 根节点不是对象 %s，按全部未看处理" % path)
		return []
	var document: Dictionary = json.data
	if int(document.get("version", 0)) != FORMAT_VERSION:
		push_warning("story_progress: 版本不符 %s（%d），按全部未看处理" % [path, int(document.get("version", 0))])
		return []
	var chapters: Variant = document.get("chapters", {})
	if not chapters is Dictionary:
		return []
	var seen: Variant = (chapters as Dictionary).get(chapter_id, [])
	if not seen is Array:
		return []
	var values: Array = []
	for value: Variant in (seen as Array):
		var scene_id := str(value)
		if not scene_id.is_empty():
			values.append(scene_id)
	return values


## 原子追加一幕标记（load-modify-save，tmp+rename 原子写，bak 备份旧文件）。
## 写失败仅 push_warning（标记丢失只导致重播，不阻断游戏）。
static func save_seen(path: String, chapter_id: String, scene_id: String) -> void:
	if chapter_id.is_empty() or scene_id.is_empty():
		return
	var document := _load_document(path)
	var chapters: Dictionary = document.get("chapters", {})
	var seen: Variant = chapters.get(chapter_id, [])
	if not seen is Array:
		seen = []
	var list: Array = seen
	if not list.has(scene_id):
		list.append(scene_id)
	chapters[chapter_id] = list
	document["chapters"] = chapters
	_write_document(path, document)


static func _load_document(path: String) -> Dictionary:
	if not FileAccess.file_exists(path):
		return {"version": FORMAT_VERSION, "chapters": {}}
	var text := FileAccess.get_file_as_string(path)
	if text.strip_edges().is_empty():
		return {"version": FORMAT_VERSION, "chapters": {}}
	var json := JSON.new()
	if json.parse(text) != OK or not json.data is Dictionary:
		return {"version": FORMAT_VERSION, "chapters": {}}
	var document: Dictionary = json.data
	if int(document.get("version", 0)) != FORMAT_VERSION:
		return {"version": FORMAT_VERSION, "chapters": {}}
	var chapters: Variant = document.get("chapters", {})
	if not chapters is Dictionary:
		document["chapters"] = {}
	return document


static func _write_document(path: String, document: Dictionary) -> void:
	var error := DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	if error != OK:
		push_warning("story_progress: 建目录失败 %s" % path)
		return
	var text := JSON.stringify(document, "\t")
	if FileAccess.file_exists(path):
		DirAccess.copy_absolute(path, path + ".bak")
	var tmp := path + ".tmp"
	var file := FileAccess.open(tmp, FileAccess.WRITE)
	if file == null:
		push_warning("story_progress: 写入失败 %s" % tmp)
		return
	file.store_string(text)
	file.close()
	var rename_error := DirAccess.rename_absolute(tmp, path)
	if rename_error != OK:
		push_warning("story_progress: 重命名失败 %s -> %s" % [tmp, path])
