## archive_paths.gd — 从 Godot 源码工程定位仓库同级的 game-archive。
extends RefCounted

const BUILTIN_PROJECT_ID := "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"
const BUILTIN_PROJECT_DIR := "game_data/projects/" + BUILTIN_PROJECT_ID


static func checkout_root() -> String:
	var game_root := ProjectSettings.globalize_path("res://").trim_suffix("/")
	# 导出包也可能有绝对资源目录；只有盘上有源码工程时才查找同仓库数据。
	if not game_root.is_absolute_path() or not FileAccess.file_exists(game_root.path_join("project.godot")):
		return ""
	return game_root.get_base_dir()


static func source_path(relative: String) -> String:
	var repo := checkout_root()
	if repo.is_empty():
		return ""
	return repo.path_join("game-archive").path_join(relative)
