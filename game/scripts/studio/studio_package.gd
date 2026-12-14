## studio_package.gd — 战棋离线 ZIP 安装门面（SDK zip_package 传输层）。
## STORE 型 ZIP 解析、清单定位、服务器 ID 读取、下载前防线与安装复用全部在
## SDK：addons/game_content_sdk/transfer/zip_package.gd；static install_zip /
## unzip 签名不变。战棋宿主不注入任何策略，本文件仅为兼容路径保留。

class_name StudioPackage
extends "res://addons/game_content_sdk/transfer/zip_package.gd"
