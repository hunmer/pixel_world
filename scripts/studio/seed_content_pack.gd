## seed_content_pack.gd — 种子内容边车包（seed_content.pck）的运行时挂载。
## 正式导出包不携带素材位图实体（位图由战棋工作室服务端种子内容单独持有，
## .gdignore 域不可进主包）；分发时用 tools/build_player_pack.py 产出
## seed_content.pck，与可执行文件放同目录，本类在首次消费前自动挂载。
## 开发模式源码树自带种子目录，挂载为无操作；不改变 res:// 既有解析结果。
## 详见 docs/asset_entity_migration.md「导出包供给」。
extends RefCounted

const SOURCE_SEED_DIR := "res://tactics-studio/server/seed/content"
const CONTENT_MARKER := SOURCE_SEED_DIR + "/characters/story_cast/hero.png"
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
	if DirAccess.dir_exists_absolute(SOURCE_SEED_DIR):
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
