## studio_manifest.gd — 战棋工作室 manifest v1 兼容门面（零 IO）。
## 职责收窄为"策略声明 + 委托"：能力白名单与入口类型是战棋的宿主策略，
## 校验本体在 SDK（addons/game_content_sdk/storage/manifest.gd，参数化纯校验）。
## 供 StudioInstaller / StudioClient / StudioPackage 及各契约测试调用；
## 错误文案与历史版本逐字一致（含 campaign 入口专用文案）。

class_name StudioManifest
extends RefCounted

const SdkManifest := preload("res://addons/game_content_sdk/storage/manifest.gd")

const SCHEMA_VERSION := 1

## 客户端支持的发布能力。
const KNOWN_CAPABILITIES: Array[String] = ["battlefield.b2.v1", "builtin.content.v1", "user_assets.v1", "campaign.v1", "project_content.v1"]

## 战棋入口策略：工作室发布只承载战役。
const ENTRY_KINDS: Array[String] = ["campaign"]
const ENTRY_KIND_ERROR := "工作室仅支持战役发布，请在工作室发布战役。"


# ============================================================
# 单项校验（SDK 直通）
# ============================================================

## 发布文件相对路径校验："" 表示合法。
static func validate_path(path: String) -> String:
	return SdkManifest.validate_path(path)


## 计算字节 SHA-256（64 位小写 hex）。
static func sha256_hex(bytes: PackedByteArray) -> String:
	return SdkManifest.sha256_hex(bytes)


## SHA-256 校验和格式：64 位小写十六进制。"" 表示合法。
static func validate_sha256(s: String) -> String:
	return SdkManifest.validate_sha256(s)


## JSON 数字可否当整数用（int 或整值 float；JSON 解析大数可能出 float）。
static func is_json_int(v) -> bool:
	return SdkManifest.is_json_int(v)


# ============================================================
# manifest 整体校验（SDK + 战棋策略）
# ============================================================

## 完整 manifest 校验 → {ok:true, manifest} 或 {ok:false, error}。
## manifest 为规范化内部表示（snake_case），供安装器直接消费：
##   {schema_version, project_id, version, draft_revision, requires[],
##    entry:{kind,path}, files:[{path,sha256,size,media_type}]}
static func validate_manifest(d: Dictionary) -> Dictionary:
	return SdkManifest.validate_manifest(d, KNOWN_CAPABILITIES, ENTRY_KINDS, ENTRY_KIND_ERROR)
