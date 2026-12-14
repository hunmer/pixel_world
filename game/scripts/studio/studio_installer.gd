## studio_installer.gd — 战棋战役安装器（SDK 安装核心 + 战棋宿主策略）。
## 通用管线（清单校验 → 缓存/下载 → 哈希复核 → 版本目录物化 → 原子登记激活）
## 全部在 SDK：addons/game_content_sdk/storage/installer.gd；本类只注入：
##   - 战棋能力白名单 / campaign 入口策略（entry_kinds + 专用文案）
##   - entry_validator = validate_release_entry（战役与素材的入口解析，含
##     GameContentContext 快照、CampaignConfig、BattlefieldLoader、素材校验）
##   - 历史默认目录（user://studio_projects / user://studio_cache/blobs）
## 兼容面（签名与返回键不变）：install / load_entry_chapter / load_campaign_level /
## list_installed / installed_versions / installed_registry / active_version /
## set_active_version / clear_all / validate_manifest / validate_release_entry /
## static campaign_versions / active_campaign_version / _safe_dir。
## fetch 契约（由上层 HTTP 适配器注入，SDK 不持有网络）：
##   fetch.call(sha256) -> {ok:true, bytes:PackedByteArray} / {ok:false, error:String}

class_name StudioInstaller
extends "res://addons/game_content_sdk/storage/installer.gd"

const ManifestScript := preload("res://scripts/studio/studio_manifest.gd")
const LoaderScript := preload("res://scripts/core/battlefield_loader.gd")
const AssetsScript := preload("res://scripts/studio/studio_release_assets.gd")
const CampaignConfigScript := preload("res://scripts/campaign/campaign_config.gd")
const CacheScript := preload("res://scripts/studio/studio_blob_cache.gd")
const ASSETS_CAPABILITY := "user_assets.v1"


func _init() -> void:
	projects_dir = "user://studio_projects"
	cache = CacheScript.new()
	known_capabilities = ManifestScript.KNOWN_CAPABILITIES
	entry_kinds = ManifestScript.ENTRY_KINDS
	entry_kind_error = ManifestScript.ENTRY_KIND_ERROR
	entry_validator = Callable(self, "validate_release_entry")


# ============================================================
# 入口解析（SDK entry_validator 宿主实现）
# ============================================================

## 发布入口解析的公开包装（本地同步模式复用）：read 回调按 file 字典提供字节。
## 与远程安装共用战役及素材校验管线，不触碰缓存与安装目录。
func validate_release_entry(m: Dictionary, document: Dictionary, read: Callable) -> Dictionary:
	return _parse_entry(m, document, read)


func _parse_entry(m: Dictionary, document: Dictionary, read: Callable) -> Dictionary:
	var has_content: bool = "project_content.v1" in m["requires"]
	var snapshot: Dictionary = {}
	if has_content:
		var path: Variant = document.get("content")
		if path is not String:
			return {"ok": false, "error": "战役缺少规则快照路径"}
		var file := _file_entry(m, path)
		if file.is_empty() or file["media_type"] != ENTRY_MEDIA_TYPE:
			return {"ok": false, "error": "规则快照未登记为 JSON 文件"}
		var content: Variant = JSON.parse_string((read.call(file) as PackedByteArray).get_string_from_utf8())
		if content is not Dictionary:
			return {"ok": false, "error": "规则快照 JSON 无效"}
		snapshot = content
		var character_check := _check_character_sources(m, snapshot)
		if not character_check["ok"]:
			return character_check
	elif document.has("content"):
		return {"ok": false, "error": "战役规则快照缺少能力声明"}
	var parsed := GameContentContext.with_snapshot(snapshot, "studio-validation", _parse_campaign.bind(m, document, read))
	if parsed.get("ok", false):
		parsed["campaign_document"] = document
		parsed["content_snapshot"] = snapshot
	return parsed


func _check_character_sources(m: Dictionary, snapshot: Dictionary) -> Dictionary:
	var characters: Variant = snapshot.get("characters")
	if characters is not Dictionary:
		return {"ok": true} # 规则 schema 校验统一处理类型。
	var pack_dir := str(characters.get("pack_dir", ""))
	var registry: Variant = characters.get("registry")
	if registry is not Dictionary or registry.get("characters") is not Dictionary:
		return {"ok": false, "error": "角色图集注册表无效"}
	if not pack_dir.is_empty() and not ManifestScript.validate_path(pack_dir).is_empty():
		return {"ok": false, "error": "角色图集目录必须为包内相对路径"}
	for row in registry["characters"].values():
		if row is not Dictionary:
			return {"ok": false, "error": "角色图集条目无效"}
		var path := str(row.get("file", ""))
		if path.begins_with("res://"):
			if ManifestScript.validate_path(path.trim_prefix("res://")).is_empty():
				continue
		elif not pack_dir.is_empty() and ManifestScript.validate_path(path).is_empty():
			if not _file_entry(m, pack_dir.path_join(path)).is_empty():
				continue
		return {"ok": false, "error": "角色图集路径未登记或无效: %s" % path}
	return {"ok": true}


func _parse_campaign(m: Dictionary, document: Dictionary, read: Callable) -> Dictionary:
	var parsed := CampaignConfigScript.parse_config(document, {"source_loader": func(source: String) -> Dictionary:
		var file := _file_entry(m, source)
		if file.is_empty() or file["media_type"] != ENTRY_MEDIA_TYPE:
			return {"ok": false, "error": "关卡未登记为 JSON 文件: %s" % source}
		var data: Variant = JSON.parse_string((read.call(file) as PackedByteArray).get_string_from_utf8())
		if data is not Dictionary:
			return {"ok": false, "error": "关卡 JSON 无效: %s" % source}
		return _parse_battlefield(m, data, source, read)
	})
	if not parsed.get("ok", false):
		return parsed
	return {"ok": true, "campaign": parsed["config"]}


func _parse_battlefield(m: Dictionary, document: Dictionary, fallback_id: String, read: Callable) -> Dictionary:
	var lr := LoaderScript.load_battlefield_inline(document, fallback_id)
	if not lr.get("ok", false):
		return {"ok": false, "error": "BattlefieldLoader 拒绝入口战场: %s" % str(lr.get("error", ""))}
	if ASSETS_CAPABILITY in m["requires"]:
		var error := AssetsScript.validate(m, lr["chapter"], read)
		if not error.is_empty():
			return {"ok": false, "error": error}
	return lr


# ============================================================
# 战棋结果兼容（SDK 组装 + pack_dir 版本目录化）
# ============================================================

## SDK 组装结果的战棋后处理：content_snapshot.characters.pack_dir 由包内相对
## 路径映射为版本目录内路径（深拷贝，不改缓存中的快照对象）。
func _assemble_result(entry_data: Dictionary, manifest: Dictionary, server_id: String,
		version_dir: String, reused: bool) -> Dictionary:
	var result := super._assemble_result(entry_data, manifest, server_id, version_dir, reused)
	var snapshot: Dictionary = (result.get("content_snapshot", {}) as Dictionary).duplicate(true)
	if snapshot.get("characters") is Dictionary:
		var pack_dir := str(snapshot["characters"].get("pack_dir", ""))
		if not pack_dir.is_empty():
			snapshot["characters"]["pack_dir"] = version_dir.path_join(pack_dir)
	result["content_snapshot"] = snapshot
	return result


# ============================================================
# 战棋版本工具（SDK 泛化工具的 campaign 口径）
# ============================================================

## 登记表 versions 中入口类型为 campaign 的版本记录 → {version: record}。
static func campaign_versions(records: Variant) -> Dictionary:
	return versions_of_kinds(records, ["campaign"])


## 当前激活战役版本；历史指针无效时回退到数字最大的版本。
static func active_campaign_version(versions: Dictionary, active: String) -> String:
	return active_version_of(versions, active)


## 目录名清洗（SDK safe_dir_name 的战棋别名，供 studio_local_sync 等直接调用）。
static func _safe_dir(name: String) -> String:
	return safe_dir_name(name)


# ============================================================
# 战棋业务（不进 SDK：读取已安装内容并按需解析）
# ============================================================

## 按已安装版本的清单解析一个战役关卡。出征时重新核对关卡文件哈希。
func load_campaign_level(installed: Dictionary, source: String) -> Dictionary:
	if installed.get("kind") != "campaign" or not installed.has("manifest"):
		return {"ok": false, "error": "缺少已安装战役清单"}
	var manifest: Dictionary = installed["manifest"]
	var file := _file_entry(manifest, source)
	if file.is_empty() or file["media_type"] != ENTRY_MEDIA_TYPE:
		return {"ok": false, "error": "关卡未登记为 JSON 文件: %s" % source}
	var dir := str(installed["version_dir"])
	var handle := FileAccess.open(dir.path_join(source), FileAccess.READ)
	if handle == null or handle.get_length() != int(file["size"]):
		return {"ok": false, "error": "已安装关卡文件缺失或大小不符"}
	var bytes := handle.get_buffer(int(file["size"]))
	if ManifestScript.sha256_hex(bytes) != file["sha256"]:
		return {"ok": false, "error": "已安装关卡文件哈希不符"}
	var document: Variant = JSON.parse_string(bytes.get_string_from_utf8())
	if document is not Dictionary:
		return {"ok": false, "error": "关卡 JSON 无效"}
	var loaded := LoaderScript.load_battlefield_inline(document, source)
	if loaded.get("ok", false) and ASSETS_CAPABILITY in manifest["requires"]:
		loaded["chapter"]["studio_asset_root"] = dir
	return loaded


## 只在新版清单与文件校验通过后提交登记表，再移除本项目旧版。共享缓存不动。
func retain_latest(server: String, project: String) -> Dictionary:
	var registry := installed_registry(server, project)
	if not registry.get("ok", false):
		return registry
	var data: Dictionary = registry.registry
	var versions := campaign_versions(data.versions)
	var latest := active_campaign_version(versions, "")
	if versions.size() <= 1 or latest.is_empty():
		return {"ok": true}
	var checked := verify_installed_version(server, project, latest)
	if not checked.get("ok", false):
		return checked
	versions.erase(latest)
	for version: String in versions:
		data.versions.erase(version)
	data.active_version = latest
	var saved := _write_registry(server, project, data)
	if saved.get("ok", false):
		var root := _project_root(server, project).path_join("versions")
		for version: String in versions:
			CacheScript.remove_tree(root.path_join(safe_dir_name(version)))
	return saved
