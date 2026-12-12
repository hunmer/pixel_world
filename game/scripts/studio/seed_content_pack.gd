## seed_content_pack.gd — 种子内容边车包（seed_content.pck）的运行时挂载。
## 正式导出包不携带素材位图实体（位图由战棋工作室内置档案单独持有，
## .gdignore 域不可进主包）；分发时用 tools/build_player_pack.py 产出
## seed_content.pck，与可执行文件放同目录，本类在首次消费前自动挂载。
## 开发模式直接读取同仓库种子目录；边车保持稳定的 res:// 条目路径。
## 详见 docs/asset_entity_migration.md「导出包供给」。
extends RefCounted

const ArchivePaths := preload("res://scripts/studio/archive_paths.gd")
const SEED_DIR := ArchivePaths.BUILTIN_PROJECT_DIR + "/content"
const PACKED_SEED_DIR := "res://game-archive/server/seed/content"
const CONTENT_MARKER := PACKED_SEED_DIR + "/characters/story_cast/hero.png"
const PCK_NAME := "seed_content.pck"
## 测试与验收驱动用：显式指定边车包路径（优先于自动探测）。
const PCK_ENV := "SEED_CONTENT_PCK"

static var _mount_attempted := false
static var _mounted := false
static var _mounted_path := ""


## 幂等：首次调用尝试挂载，之后直接返回缓存结果。返回是否处于「挂载了边车」状态
## （源码树自带内容时返回 false，且这是预期状态，不是错误）。
static func ensure_mounted() -> bool:
	if _mount_attempted:
		return _mounted
	_mount_attempted = true
	if not source_dir().is_empty():
		return false
	if FileAccess.file_exists(CONTENT_MARKER):
		return false
	for candidate in candidate_pck_paths():
		if candidate.is_empty() or not FileAccess.file_exists(candidate):
			continue
		if not ProjectSettings.load_resource_pack(candidate, false):
			continue
		_mounted_path = candidate
		if FileAccess.file_exists(CONTENT_MARKER):
			_mounted = true
			return true
	return _mounted


static func source_dir() -> String:
	var path := ArchivePaths.source_path(SEED_DIR)
	return path if not path.is_empty() and DirAccess.dir_exists_absolute(path) else ""


## 内容相对键 → 开发磁盘绝对路径或边车中的稳定 res:// 路径。
static func readable_path(key: String) -> String:
	if key.is_empty() or key.is_absolute_path() or key.contains("\\") \
			or key != key.simplify_path() or key in [".", ".."] or key.begins_with("../"):
		return ""
	ensure_mounted()
	var source := source_dir()
	if not source.is_empty():
		var path := source.path_join(key)
		if FileAccess.file_exists(path):
			return path
	var packed := PACKED_SEED_DIR.path_join(key)
	return packed if FileAccess.file_exists(packed) else ""


## 挂载状态（诊断/契约用；attempted 表示探测已发生）。
static func status() -> Dictionary:
	return {
		"attempted": _mount_attempted,
		"mounted": _mounted,
		"mounted_path": _mounted_path,
	}


## 仅测试用：重置缓存以便注入不同的边车路径。
static func _reset_for_tests() -> void:
	_mount_attempted = false
	_mounted = false
	_mounted_path = ""


static func candidate_pck_paths() -> Array[String]:
	var out: Array[String] = []
	var env_pck := OS.get_environment(PCK_ENV)
	if not env_pck.is_empty():
		out.append(env_pck)
	var exe_dir := OS.get_executable_path().get_base_dir()
	out.append(exe_dir.path_join(PCK_NAME))
	out.append("res://" + PCK_NAME)
	out.append("user://" + PCK_NAME)
	return out
