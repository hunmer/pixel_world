## studio_blob_cache.gd — 战棋 blob 缓存兼容门面。
## 本体在 SDK（addons/game_content_sdk/storage/blob_cache.gd：哈希寻址、
## 写前复核、tmp+rename 原子落盘、幂等）；战棋侧只固定历史默认目录，
## 保证既有 user://studio_cache/blobs 缓存与新安装互通。

class_name StudioBlobCache
extends "res://addons/game_content_sdk/storage/blob_cache.gd"


## 历史默认缓存目录（SDK 默认是 user://content_sdk/blobs；战棋保持原值）。
func _init() -> void:
	base_dir = "user://studio_cache/blobs"
