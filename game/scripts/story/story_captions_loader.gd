## story_captions_loader.gd — 从 game-archive 项目目录定位并加载章回 captions。
##
## 通道合规说明：captions 属 game-archive 网页工作台的项目工作区文件，不在
## studio release 安装清单（manifest 只含 campaign/levels/content/assets），
## 也不是 seed 内容（seed_content_resolver 管素材字节）。本地同步模式已确立
## 「原位读取 game-archive game_data」为正规通道（studio_local_sync.gd 的
## catalog/load_project 同源），这里按同一根规则读取 story/captions 子目录，
## 不旁路 seed JSON、不新增运行时 REST 依赖。素材（立绘/BGM）仍走
## seed_content_resolver 既有通道解析。
class_name StoryCaptionsLoader
extends RefCounted

const Captions := preload("res://scripts/story/story_captions.gd")
const LocalSync := preload("res://scripts/studio/studio_local_sync.gd")

const CAPTIONS_REL_FORMAT := "game_data/projects/%s/story/captions/%s"
const PREFS_PATH := "user://studio_projects.cfg"
const DEFAULT_PROJECT_ID := "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"


## 根目录候选（与 scenes/studio_projects.gd 的 _load_startup_local 同序：
## 显式偏好根 user://studio_projects.cfg [local] root → STUDIO_SYNC_ROOT/env →
## 用户数据目录镜像）。偏好根缺失/损坏时静默跳过（studio_projects 同款回退）。
## 返回按优先级排序的绝对根列表。
static func root_candidates() -> Array:
	var candidates: Array = []
	var prefs := ConfigFile.new()
	if prefs.load(PREFS_PATH) == OK:
		var preferred := str(prefs.get_value("local", "root", "")).strip_edges()
		if not preferred.is_empty() and DirAccess.dir_exists_absolute(preferred):
			candidates.append(preferred.replace("\\", "/"))
	var fallback := LocalSync.default_root()
	if not fallback.is_empty() and not candidates.has(fallback):
		candidates.append(fallback)
	return candidates


## 按绑定条目加载 captions -> {ok, error, captions, path}。
## 文件不存在/解析失败返回错误（上层禁用剧情幕并记日志，不阻断战斗）。
## root 允许契约测试注入固定根；省略时按 root_candidates() 逐个探测。
static func load_for_binding(binding: Dictionary, root: String = "") -> Dictionary:
	var project_id := str(binding.get("project_id", DEFAULT_PROJECT_ID))
	var captions_file := str(binding.get("captions_file", ""))
	if project_id.is_empty() or captions_file.is_empty():
		return {"ok": false, "error": "绑定条目缺少 project_id/captions_file", "path": ""}
	var roots: Array = [root] if not root.is_empty() else root_candidates()
	var found := ""
	var assets_root := ""
	for candidate in roots:
		var path := captions_path(project_id, captions_file, candidate)
		if FileAccess.file_exists(path):
			found = path
			assets_root = candidate.path_join("game_data/assets")
			break
	if found.is_empty():
		return {"ok": false, "error": "captions 文件不存在（探测根：%s）" % ", ".join(roots), "path": ""}
	var text := FileAccess.get_file_as_string(found)
	var parsed := Captions.parse_text(text)
	if not parsed.get("ok", false):
		var error := str(parsed.get("error", "未知错误"))
		return {"ok": false, "error": "captions 解析失败（%s）：%s" % [found, error], "path": found}
	parsed["captions"]["backgrounds"] = _background_paths(assets_root, project_id)
	return {"ok": true, "error": "", "captions": parsed["captions"], "path": found}


## 战斗幕从同一工作区的项目素材库解析 ID，字幕不能直接指定磁盘路径。
static func _background_paths(assets_root: String, project_id: String) -> Dictionary:
	var paths := {}
	var library := assets_root.path_join(project_id).path_join("library.json")
	if not FileAccess.file_exists(library):
		return paths
	var data: Variant = JSON.parse_string(FileAccess.get_file_as_string(library))
	if not data is Dictionary or not data.get("assets") is Array:
		return paths
	for asset in data.assets:
		if not asset is Dictionary or asset.get("kind") != "dialogue_background":
			continue
		var sha := str(asset.get("sha256", ""))
		if sha.length() == 64 and sha.is_valid_hex_number(false):
			paths[asset.id] = assets_root.path_join("blobs/%s/%s" % [sha.left(2), sha])
	return paths


## captions 文件绝对路径：root 为空时按 root_candidates() 首个根（保持旧调用
## 形态不变）。project_id/captions_file 由绑定条目给出。
static func captions_path(project_id: String, captions_file: String, root: String = "") -> String:
	var base := root
	if base.is_empty():
		var roots := root_candidates()
		base = String(roots[0]) if not roots.is_empty() else LocalSync.default_root()
	var rel := CAPTIONS_REL_FORMAT % [project_id, captions_file]
	return base.path_join(rel)
