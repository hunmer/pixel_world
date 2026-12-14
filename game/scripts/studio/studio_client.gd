## studio_client.gd — 战棋远程安装客户端（SDK HTTP 传输 + 战棋安装器门面）。
## 通用下载管线（目录/清单/分片 blob 哈希复核、帧驱动等待、取消、偏好记忆）在
## SDK：addons/game_content_sdk/transfer/http_client.gd。本类只做装配：
## 注入 StudioInstaller（含战棋 entry 策略与历史默认目录），继承
## signal download_progress、install_release、fetch_catalog、cancel、
## list_installed、load_installed_chapter 与 static 工具函数。

class_name StudioClient
extends "res://addons/game_content_sdk/transfer/http_client.gd"

const InstallerScript := preload("res://scripts/studio/studio_installer.gd")


func _init() -> void:
	installer = InstallerScript.new()
