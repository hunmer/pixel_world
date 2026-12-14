## local_source.gd — SDK 本地原位发布来源（零业务依赖）。
## 职责（与 transfer/http_client.gd 的远程下载、transfer/zip_package.gd 的
## 离线 ZIP 平行）：原位读取内容服务器磁盘上的权威文件，不经网络、不写入
## 安装目录（无客户端内容缓存或第二份安装副本）。目录布局：
##   <root>/projects.json                              档案注册表（id → name）
##   <root>/releases/server.json                       服务器身份（id|serverId，缺失退化 local）
##   <root>/releases/<pid>/catalog.json                每档案版本目录 + recommendedVersion
##   <root>/releases/<pid>/releases/<v>/manifest.json  数字版本清单
##   <root>/releases/<pid>/live/manifest.json          实时视图清单（LIVE_VERSION）
##   字节库（内容寻址扁平目录，按清单激活）：live → <root>/releases/<pid>/live/blobs
##   （自包含私有库）；数字版本 → <root>/releases/blobs（共享库）。
## 宿主注入（_init 后配置，与 storage/installer.gd 同一注入风格）：
##   known_capabilities / entry_kinds / entry_kind_error  manifest 校验策略
##   entry_validator (m, document, read) -> {ok, …宿主解析结果}
##   fixed_project_id   catalog 置顶的固定档案 UUID（空 = 不置顶）
## 读取通道：read_channel(project_id) 可被子类覆写（默认恒 "sdk"）。内置两套
## 读取/校验原语——legacy 原位 FileAccess（存在 + 大小 + 哈希）与 sdk 哈希寻址
## 缓存（storage/blob_cache.gd，读时复核、只读不写、零内容副本），两通道错误
## 文案逐字一致。本类不引用任何宿主脚本/场景/自动加载（空白项目验收）。
class_name ContentSdkLocalSource
extends RefCounted

const SdkManifestScript := preload("res://addons/game_content_sdk/storage/manifest.gd")
const SdkBlobCacheScript := preload("res://addons/game_content_sdk/storage/blob_cache.gd")

## 实时视图版本名（与服务器 live-sync 的 LIVE_VERSION 同一契约，勿改）。
const LIVE_VERSION := "live"

var root := ""
## manifest 校验策略（与 storage/installer.gd 同一注入契约）：
## known_capabilities 空列表 = 拒绝一切能力声明。
var known_capabilities: Array[String] = []
## 宿主接受的入口类型；v1 协议唯一定义的入口类型是 campaign。
var entry_kinds: Array[String] = ["campaign"]
## 入口类型不匹配时的宿主文案（空 = 通用文案）。
var entry_kind_error := ""
## (m, document, read) -> {ok, …}：宿主入口解析（战役/素材等业务规则）。
var entry_validator: Callable
## catalog 置顶的固定档案 UUID（空 = 不置顶）。
var fixed_project_id := ""
## 当前清单的字节目录（load_project/read_level_document 激活）：
## live → releases/<pid>/live/blobs（私有自包含）；数字版本 → releases/blobs（共享库）。
var _blob_dir := ""
## 新（sdk）通道的哈希寻址读取器（base_dir 随清单激活指向字节库；只读，绝不写）。
var _sdk_cache := SdkBlobCacheScript.new()


func _init(p_root := "") -> void:
	root = p_root


# ============================================================
# 目录与档案
# ============================================================

## live 清单路径（目录布局知识集中于此，供宿主监听器复用）。
static func live_manifest_path(p_root: String, project_id: String) -> String:
	return p_root.path_join("releases").path_join(project_id).path_join("live").path_join("manifest.json")


## 读取服务器磁盘目录。playVersion 是宿主项目页默认打开的版本。
## projects 按 fixed_project_id → 其余（按 id 排序）排列，供界面默认展示固定档案。
func catalog() -> Dictionary:
	var error := _require_root()
	if not error.is_empty():
		return {"ok": false, "error": error}
	var parsed := _read_json(root.path_join("projects.json"))
	if not bool(parsed.get("ok", false)):
		return {"ok": false, "error": "无法读取档案数据库（%s）：%s" % [root, parsed.get("error", "")]}
	var registry: Dictionary = parsed.get("json", {})
	var names := {}
	for raw in registry.get("projects", []):
		if raw is Dictionary and String(raw.get("id", "")) != "":
			names[String(raw["id"])] = String(raw.get("name", raw["id"]))
	var projects := []
	var releases_dir := root.path_join("releases")
	for entry in DirAccess.get_directories_at(releases_dir):
		if not _is_uuid(entry):
			continue
		var project_catalog := _read_json(releases_dir.path_join(entry).path_join("catalog.json"))
		if not bool(project_catalog.get("ok", false)):
			continue
		var release_catalog: Dictionary = project_catalog["json"]
		var version := _campaign_version(release_catalog)
		if version.is_empty():
			continue
		projects.append({
			"id": entry,
			"name": String(names.get(entry, entry)),
			"recommendedVersion": version,
			"playVersion": LIVE_VERSION if _has_campaign_live(entry) else version,
		})
	projects.sort_custom(_project_order)
	return {"ok": true, "root": root, "server_id": server_id(), "projects": projects}


## 旧推荐指针可能指向废弃发布。此时只从现有入口发行里选版本。
func _campaign_version(release_catalog: Dictionary) -> String:
	var releases: Variant = release_catalog.get("releases")
	if not releases is Dictionary:
		return ""
	var recommended := str(release_catalog.get("recommendedVersion", ""))
	var recommended_record: Variant = releases.get(recommended)
	if _is_release_version(recommended) and recommended_record is Dictionary and entry_kinds.has(String(recommended_record.get("kind", ""))):
		return recommended
	var latest_entry := 0
	for version: String in releases:
		var record: Variant = releases[version]
		if _is_release_version(version) and record is Dictionary and entry_kinds.has(String(record.get("kind", ""))):
			latest_entry = maxi(latest_entry, version.to_int())
	return str(latest_entry) if latest_entry > 0 else ""


func _is_release_version(version: String) -> bool:
	return version.length() <= 10 and version.is_valid_int() and version.to_int() > 0 and str(version.to_int()) == version


func _project_order(a: Dictionary, b: Dictionary) -> bool:
	if String(a["id"]) == fixed_project_id:
		return true
	if String(b["id"]) == fixed_project_id:
		return false
	return String(a["id"]) < String(b["id"])


func _has_campaign_live(project_id: String) -> bool:
	return bool(_read_manifest(project_id, LIVE_VERSION).get("ok", false))


## 服务器身份（releases/server.json 的 id；缺失时退化为 local）。
func server_id() -> String:
	var parsed := _read_json(root.path_join("releases").path_join("server.json"))
	if bool(parsed.get("ok", false)):
		var data: Dictionary = parsed.get("json", {})
		for key in ["id", "serverId"]:
			var value := String(data.get(key, ""))
			if not value.is_empty():
				return value
	return "local"


# ============================================================
# 加载发布产物
# ============================================================

## 原位加载发布。未指定版本时优先读取实时视图，再读取发布版本。
## 结果带 root（数据根绝对路径）：热更链路（清单 diff / 会话事务）凭它
## 在不重开档案的情况下重新读取新一代清单与 blob。
func load_project(project_id: String, version := "") -> Dictionary:
	var error := _require_root()
	if not error.is_empty():
		return {"ok": false, "error": error}
	if not _is_uuid(project_id):
		return {"ok": false, "error": "档案 ID 无效。"}
	var release_version := version
	if release_version.is_empty():
		var project_catalog := _read_json(root.path_join("releases").path_join(project_id).path_join("catalog.json"))
		if not bool(project_catalog.get("ok", false)):
			return {"ok": false, "error": "档案没有发布目录（%s）。" % project_id}
		if _has_campaign_live(project_id):
			release_version = LIVE_VERSION
		else:
			release_version = _campaign_version(project_catalog["json"])
			if release_version.is_empty():
				return {"ok": false, "error": "档案还没有发布战役。"}
	elif release_version != LIVE_VERSION and not _is_release_version(release_version):
		return {"ok": false, "error": "战役版本无效。"}
	var manifest := _read_manifest(project_id, release_version)
	if not bool(manifest.get("ok", false)):
		return manifest
	var m: Dictionary = manifest["manifest"]
	_activate_blob_dirs(m)
	# 读取通道可被子类按项目覆写（计划§九切换点）：legacy=原位 FileAccess 通道；
	# sdk=SDK storage 哈希寻址通道（读时复核，只读不写、零内容副本）。
	var channel := read_channel(project_id)
	var read := _channel_reader(channel)
	# 先整包校验：逐文件核对扁平 blob 的存在性、大小与哈希，再进解析管线。
	var verify := _verify_all_files(m, channel)
	if not bool(verify.get("ok", false)):
		return verify
	var entry_file := _file_entry(m, String((m.get("entry", {}) as Dictionary).get("path", "")))
	if entry_file.is_empty():
		return {"ok": false, "error": "清单 entry 无对应文件。"}
	if String(entry_file.get("media_type", "")) != "application/json":
		return {"ok": false, "error": "入口文件不是 JSON。"}
	var entry_bytes: PackedByteArray = read.call(entry_file)
	var document: Variant = JSON.parse_string(entry_bytes.get_string_from_utf8())
	if not document is Dictionary:
		return {"ok": false, "error": "入口文件 JSON 无效。"}
	if not entry_validator.is_valid():
		return {"ok": false, "error": "未配置 entry_validator（宿主必须提供入口解析）"}
	var parsed: Dictionary = entry_validator.call(m, document, read)
	if not bool(parsed.get("ok", false)):
		return {"ok": false, "error": "发布内容校验失败：%s" % parsed.get("error", "")}
	var release_dir := root.path_join("releases").path_join(project_id).path_join("releases").path_join(release_version)
	if release_version == LIVE_VERSION:
		release_dir = root.path_join("releases").path_join(project_id).path_join(LIVE_VERSION)
	var result := {
		"ok": true,
		"local": true,
		"root": root,
		"read_channel": channel,
		"server_id": server_id(),
		"project_id": String(m.get("project_id", project_id)),
		"version": String(m.get("version", release_version)),
		"version_dir": release_dir,
		"entry_path": String((m["entry"] as Dictionary).get("path", "")),
		"kind": String((m["entry"] as Dictionary).get("kind", "")),
		"manifest": m,
	}
	var snapshot: Dictionary = parsed.get("content_snapshot", {})
	result["campaign"] = parsed.get("campaign", {})
	result["campaign_document"] = document
	result["content_snapshot"] = snapshot
	return result


## 发布关卡文档惰性读取（通用前半）：source → {ok, document, read_channel}
## 或 {ok:false, error}。字节来自扁平 blob（先单文件校验再解码 JSON）；
## 战场/关卡业务解析由宿主 load_level 完成（注入管线）。
func read_level_document(loaded: Dictionary, source: String) -> Dictionary:
	if not bool(loaded.get("ok", false)) or not loaded.get("manifest") is Dictionary:
		return {"ok": false, "error": "本地战役未加载。"}
	var m: Dictionary = loaded["manifest"]
	_activate_blob_dirs(m)
	var entry := _file_entry(m, source)
	if entry.is_empty() or String(entry.get("media_type", "")) != "application/json":
		return {"ok": false, "error": "关卡未登记为 JSON 文件：%s" % source}
	var channel := read_channel(String(loaded.get("project_id", "")))
	var read := _channel_reader(channel)
	var verify := _verify_file(entry) if channel == "legacy" else _verify_file_sdk(entry)
	if not bool(verify.get("ok", false)):
		return {"ok": false, "error": "关卡文件损坏（%s）：%s" % [source, verify.get("error", "")]}
	var document: Variant = JSON.parse_string(read.call(entry).get_string_from_utf8())
	if not document is Dictionary:
		return {"ok": false, "error": "关卡 JSON 无效：%s" % source}
	return {"ok": true, "document": document, "read_channel": channel}


# ============================================================
# 读取通道
# ============================================================

## 项目当前使用的读取通道："sdk"（默认，SDK storage 哈希寻址读取）或
## "legacy"（原位 FileAccess 通道）。宿主可按项目覆写。
func read_channel(_project_id: String) -> String:
	return "sdk"


## 通道字节读取回调选择：legacy → _read_file_bytes；sdk → _read_file_bytes_sdk。
func _channel_reader(channel: String) -> Callable:
	if channel == "legacy":
		return Callable(self, "_read_file_bytes")
	return Callable(self, "_read_file_bytes_sdk")


## 根目录检查（宿主可覆写以附加安装提示文案）。
func _require_root() -> String:
	if root.is_empty():
		return "本地同步目录尚未初始化。"
	if not DirAccess.dir_exists_absolute(root):
		return "本地同步目录不存在：%s" % root
	return ""


## 激活清单对应的字节目录（读 blob 前调用）。
func _activate_blob_dirs(m: Dictionary) -> void:
	_blob_dir = _asset_blob_root(m).path_join("blobs")
	_sdk_cache.base_dir = _blob_dir


## 清单的字节库根目录：live → releases/<pid>/live（自包含私有库）；
## 数字版本 → releases（共享扁平库）。
func _asset_blob_root(m: Dictionary) -> String:
	var releases_dir := root.path_join("releases")
	if String(m.get("version", "")) == LIVE_VERSION:
		return releases_dir.path_join(String(m.get("project_id", ""))).path_join(LIVE_VERSION)
	return releases_dir


## 扁平 blob 路径：<激活的字节目录>/<sha>。
func _blob_path(sha: String) -> String:
	return _blob_dir.path_join(sha)


## legacy 通道字节读取回调（file 字典 → 字节；失败返回空数组让上层报格式错误）。
func _read_file_bytes(file: Dictionary) -> PackedByteArray:
	if String(file.get("sha256", "")).is_empty():
		return PackedByteArray()
	return FileAccess.get_file_as_bytes(_blob_path(String(file["sha256"])))


## SDK 通道字节读取回调（与 _read_file_bytes 同一契约：失败返回空数组）。
func _read_file_bytes_sdk(file: Dictionary) -> PackedByteArray:
	if String(file.get("sha256", "")).is_empty():
		return PackedByteArray()
	var fetched := _sdk_get_verified(file)
	if not bool(fetched.get("ok", false)):
		return PackedByteArray()
	return fetched["bytes"]


## SDK 通道单文件校验：哈希寻址读取 + 大小 + 哈希复核（错误文案与旧通道一致）。
func _verify_file_sdk(file: Dictionary) -> Dictionary:
	return _sdk_get_verified(file)


## 经 SDK blob cache 读取并复核（get_bytes 内 validate_sha256 先行杜绝路径注入；
## base_dir 由 _activate_blob_dirs 指向当前清单的字节库）。
func _sdk_get_verified(file: Dictionary) -> Dictionary:
	var sha := String(file.get("sha256", ""))
	if sha.is_empty():
		return {"ok": false, "error": "缺少 %s（%s）" % [String(file.get("path", "")), sha]}
	var fetched: Dictionary = _sdk_cache.get_bytes(sha)
	if not bool(fetched.get("ok", false)):
		return {"ok": false, "error": "缺少 %s（%s）" % [String(file.get("path", "")), sha]}
	var bytes: PackedByteArray = fetched["bytes"]
	if bytes.size() != int(file.get("size", -1)):
		return {"ok": false, "error": "%s 大小不符" % String(file.get("path", ""))}
	if SdkManifestScript.sha256_hex(bytes) != sha:
		return {"ok": false, "error": "%s 哈希不符" % String(file.get("path", ""))}
	return {"ok": true, "bytes": bytes}


## 读 manifest 并做结构校验 + 身份核对。返回 {ok, manifest} 或 {ok:false, error}。
func _read_manifest(project_id: String, version: String) -> Dictionary:
	# 目录探测和显式选版都经过这里。导出包不得打开私有草稿文件。
	if version == LIVE_VERSION and (not OS.is_debug_build() or not OS.has_feature("editor") or OS.has_feature("template") or OS.has_feature("standalone")):
		return {"ok": false, "code": "live_disabled", "error": "当前构建不支持开发草稿。"}
	var path := root.path_join("releases").path_join(project_id).path_join("releases").path_join(version).path_join("manifest.json")
	if version == LIVE_VERSION:
		path = root.path_join("releases").path_join(project_id).path_join(LIVE_VERSION).path_join("manifest.json")
	if not FileAccess.file_exists(path):
		if version == LIVE_VERSION:
			return {"ok": false, "error": "战役实时视图不存在：%s" % project_id}
		return {"ok": false, "error": "版本不存在：%s v%s" % [project_id, version]}
	var parsed := _read_json(path)
	if not bool(parsed.get("ok", false)):
		return {"ok": false, "error": "清单不可读（v%s）：%s" % [version, parsed.get("error", "")]}
	var validated: Dictionary = SdkManifestScript.validate_manifest(parsed.get("json", {}), known_capabilities, entry_kinds, entry_kind_error)
	if not bool(validated.get("ok", false)):
		return {"ok": false, "error": "清单校验失败（v%s）：%s" % [version, validated.get("error", "")]}
	var m: Dictionary = validated["manifest"]
	if String(m.get("project_id", "")) != project_id or String(m.get("version", "")) != version:
		return {"ok": false, "error": "清单身份与请求不符。"}
	return {"ok": true, "manifest": m}


## 逐文件核对扁平 blob：存在 + 大小 + 哈希。防篡改/防半写。
func _verify_all_files(m: Dictionary, channel := "legacy") -> Dictionary:
	for raw in m.get("files", []):
		if not raw is Dictionary:
			continue
		var result := _verify_file(raw) if channel == "legacy" else _verify_file_sdk(raw)
		if not bool(result.get("ok", false)):
			return result
	return {"ok": true}


func _verify_file(file: Dictionary) -> Dictionary:
	var sha := String(file.get("sha256", ""))
	var path := _blob_path(sha)
	if not FileAccess.file_exists(path):
		return {"ok": false, "error": "缺少 %s（%s）" % [String(file.get("path", "")), sha]}
	var bytes := FileAccess.get_file_as_bytes(path)
	if bytes.size() != int(file.get("size", -1)):
		return {"ok": false, "error": "%s 大小不符" % String(file.get("path", ""))}
	if SdkManifestScript.sha256_hex(bytes) != sha:
		return {"ok": false, "error": "%s 哈希不符" % String(file.get("path", ""))}
	return {"ok": true}


## 清单 path → files 条目。
func _file_entry(m: Dictionary, path: String) -> Dictionary:
	for raw in m.get("files", []):
		if raw is Dictionary and String(raw.get("path", "")) == path:
			return raw
	return {}


func _read_json(path: String) -> Dictionary:
	if not FileAccess.file_exists(path):
		return {"ok": false, "error": "文件不存在"}
	var text := FileAccess.get_file_as_string(path)
	var parsed: Variant = JSON.parse_string(text)
	if not parsed is Dictionary:
		return {"ok": false, "error": "JSON 无效"}
	return {"ok": true, "json": parsed}


func _is_uuid(value: String) -> bool:
	var v := value.to_lower()
	if v.length() != 36:
		return false
	for i in v.length():
		var c := v[i]
		if i == 8 or i == 13 or i == 18 or i == 23:
			if c != "-":
				return false
		elif not ((c >= "0" and c <= "9") or (c >= "a" and c <= "f")):
			return false
	return true
