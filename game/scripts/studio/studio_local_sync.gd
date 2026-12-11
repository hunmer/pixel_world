## studio_local_sync.gd — 本地同步模式：原位读取 game-archive 服务器磁盘上的权威文件。
##
## 职责（与 studio_client.gd 的远程下载、studio_package.gd 的离线 ZIP 平行）：
##   - catalog()：读 <root>/projects.json + releases/server.json + releases/<pid>/catalog.json，
##     得到可在本地直接游玩的档案列表（固定档案在内）。
##   - load_project()：优先读 live 实时视图（服务器每次普通保存后原子重建，见
##     live-sync.mjs），无 live 时回退 recommendedVersion；显式版本则原位校验并解析，
##     复用 StudioInstaller 的战役及素材校验管线，
##     不经 HTTP、不写入 user://studio_projects（无客户端内容缓存或第二份安装副本）。
##   - load_level()：战役关卡的惰性加载（source → 扁平 blob 按哈希读取）。
##
## 素材解析：数字发布版本的素材字节存于 <root>/releases/blobs/<sha>（共享扁平
## 内容寻址库）；live 实时视图的字节（含草稿独占哈希）自包含于
## <root>/releases/<pid>/live/blobs/<sha> 私有库——由 chapter.studio_blob_root
## （字符串路径，可序列化进存档）交给运行时适配器原位读取；
## chapter.studio_asset_root 指向 user://studio_local/<作用域>/，仅承载烘焙派生缓存
## （与远程安装模式把烘焙图写进安装目录同一语义，不构成内容副本）。
## 已捕获 live 清单的会话按需读旧代字节：live 私有 blob 永不自动回收
## （live-sync.mjs 无 GC；视图撤除仅撤 manifest 与 history，blobs 保留），
## 旧会话不断供；盘占用由人工清理整个 releases/<pid>/live/ 目录承担，服务器自愈重建。
##
## 目录解析优先级：显式路径（地址栏以 / 开头）> 环境变量 STUDIO_SYNC_ROOT >
## 同仓库默认 game-archive/server_data（存在才可用，导出包需显式配置；
## 旧默认根的数据回退与历史存档路径兼容
## 见 default_root()/remap_legacy_root()）。
class_name StudioLocalSync
extends RefCounted

const Manifest := preload("res://scripts/studio/studio_manifest.gd")
const Installer := preload("res://scripts/studio/studio_installer.gd")
const LoaderScript := preload("res://scripts/core/battlefield_loader.gd")
const ArchivePaths := preload("res://scripts/studio/archive_paths.gd")

## 固定内置档案 UUID（与 game-archive/server/seed-builtin.mjs 同一契约，勿改）。
const FIXED_PROJECT_ID := "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"
const FIXED_PROJECT_NAME := "内置战棋内容"
const DEFAULT_BASE_URL := "http://127.0.0.1:4318"
const SYNC_ROOT_ENV := "STUDIO_SYNC_ROOT"
const DATA_DIRECTORY := "server_data"
## 实时视图版本名（与 server/live-sync.mjs 的 LIVE_VERSION 同一契约）。
const LIVE_VERSION := "live"

var root := ""
## 本地烘焙缓存根（测试可指向隔离目录）。
var baked_base := "user://studio_local"
## 当前清单的字节目录（load_project/load_level 激活）：
## live → releases/<pid>/live/blobs（私有自包含）；数字版本 → releases/blobs（共享库）。
var _blob_dir := ""
var _installer: StudioInstaller

func _init(p_root := "") -> void:
	root = p_root
	_installer = Installer.new()


# ============================================================
# 根目录解析
# ============================================================

## 优先使用环境变量和新默认根，旧检出可沿用原有数据库。
static func default_root() -> String:
	var override := OS.get_environment(SYNC_ROOT_ENV).strip_edges()
	if not override.is_empty():
		return override
	var repo := ArchivePaths.source_path(DATA_DIRECTORY)
	if repo.is_empty():
		return ""
	if FileAccess.file_exists(repo.path_join("projects.json")):
		return repo
	for legacy: String in [ArchivePaths.source_path(".local"), legacy_default_root()]:
		if FileAccess.file_exists(legacy.path_join("projects.json")):
			return legacy
	if DirAccess.dir_exists_absolute(repo):
		return repo
	return ""


## 旧默认根（目录改名前 tactics-studio/.local 的仓库绝对路径）。
static func legacy_default_root() -> String:
	var repo := ArchivePaths.checkout_root()
	return repo.path_join("tactics-studio/.local") if not repo.is_empty() else ""


## 目录改名兼容：历史存档（如 chapter.studio_blob_root）里的旧仓库默认根绝对
## 路径在改名后失效。仅当原路径已消失、确实指向旧
## 默认根（含正好等于旧根本身，无末尾斜杠），且改写后的新路径当前存在时才回
## 写；自定义同步根、仍存在的路径与新侧不存在的目标一律原样返回——不用一个
## 不存在的路径去覆盖原配置。
static func remap_legacy_root(path: String) -> String:
	var current := ArchivePaths.source_path(DATA_DIRECTORY)
	var previous := ArchivePaths.source_path(".local")
	var remapped := remap_path_to_current_root(path, previous, current)
	if remapped != path:
		return remapped
	remapped = remap_path_to_current_root(path, legacy_default_root(), current)
	if remapped != path:
		return remapped
	return remap_path_to_current_root(path, legacy_default_root(), previous)


## remap_legacy_root 的纯逻辑核（拆出便于契约注入任意根测试）：path 已消失且
## 位于 from_root 之下（或正好等于 from_root）→ 前缀改写到 to_root；仅当改写
## 结果当前存在才采用，其余情况（path 仍存在 / 不属于 from_root / to_root 不可
## 用）原样返回。
static func remap_path_to_current_root(path: String, from_root: String, to_root: String) -> String:
	if path.is_empty() or DirAccess.dir_exists_absolute(path):
		return path
	if from_root.is_empty() or to_root.is_empty() or from_root == to_root:
		return path
	if path != from_root and not path.begins_with(from_root + "/"):
		return path
	var remapped := to_root + path.substr(from_root.length())
	if not DirAccess.dir_exists_absolute(remapped):
		return path
	return remapped


## 地址栏文本是否应按本地根目录理解（绝对路径开头）。
static func is_local_path(text: String) -> bool:
	var value := text.strip_edges()
	return value.begins_with("/") or value.begins_with("~") or value.match("?:/*")


# ============================================================
# 目录与档案
# ============================================================

## 读取服务器磁盘目录。playVersion 是本地项目页默认打开的版本。
## projects 按 fixed → 其余（按 id 排序）排列，供界面默认展示固定档案。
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


## 旧推荐指针可能指向废弃发布。此时只从现有战役发行里选版本。
func _campaign_version(release_catalog: Dictionary) -> String:
	var releases: Variant = release_catalog.get("releases")
	if not releases is Dictionary:
		return ""
	var recommended := str(release_catalog.get("recommendedVersion", ""))
	var recommended_record: Variant = releases.get(recommended)
	if _is_release_version(recommended) and recommended_record is Dictionary and recommended_record.get("kind") == "campaign":
		return recommended
	var latest_campaign := 0
	for version: String in releases:
		var record: Variant = releases[version]
		if _is_release_version(version) and record is Dictionary and record.get("kind") == "campaign":
			latest_campaign = maxi(latest_campaign, version.to_int())
	return str(latest_campaign) if latest_campaign > 0 else ""


func _is_release_version(version: String) -> bool:
	return version.length() <= 10 and version.is_valid_int() and version.to_int() > 0 and str(version.to_int()) == version


func _project_order(a: Dictionary, b: Dictionary) -> bool:
	if String(a["id"]) == FIXED_PROJECT_ID:
		return true
	if String(b["id"]) == FIXED_PROJECT_ID:
		return false
	return String(a["id"]) < String(b["id"])


func _has_campaign_live(project_id: String) -> bool:
	return bool(_read_manifest(project_id, LIVE_VERSION).get("ok", false))


## 服务器身份（releases/server.json 的 id；缺失时退化为 local）。
## 与远程安装共用 server_id 时，同一档案的存档作用域天然一致。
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

## 原位加载战役。未指定版本时优先读取战役实时视图，再读取发布版本。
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
	var read := Callable(self, "_read_file_bytes")
	# 先整包校验：逐文件核对扁平 blob 的存在性、大小与哈希，再进解析管线。
	var verify := _verify_all_files(m)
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
	var parsed: Dictionary = _installer.validate_release_entry(m, document, read)
	if not bool(parsed.get("ok", false)):
		return {"ok": false, "error": "发布内容校验失败：%s" % parsed.get("error", "")}
	var release_dir := root.path_join("releases").path_join(project_id).path_join("releases").path_join(release_version)
	if release_version == LIVE_VERSION:
		release_dir = root.path_join("releases").path_join(project_id).path_join(LIVE_VERSION)
	var result := {
		"ok": true,
		"local": true,
		"server_id": server_id(),
		"project_id": String(m.get("project_id", project_id)),
		"version": String(m.get("version", release_version)),
		"version_dir": release_dir,
		"entry_path": String((m["entry"] as Dictionary).get("path", "")),
		"kind": String((m["entry"] as Dictionary).get("kind", "")),
		"manifest": m,
	}
	var snapshot: Dictionary = parsed.get("content_snapshot", {})
	var characters: Variant = snapshot.get("characters", {})
	if characters is Dictionary and not String((characters as Dictionary).get("pack_dir", "")).is_empty():
		return {"ok": false, "error": "本地同步暂不支持带角色图集目录（pack_dir）的项目快照。"}
	result["campaign"] = parsed.get("campaign", {})
	result["campaign_document"] = document
	result["content_snapshot"] = snapshot
	return result


## 战役关卡惰性加载：source（如 campaign/levels/2.json）→ {ok, chapter}。
## 与 installer.load_campaign_level 同一语义，但字节来自扁平 blob。
func load_level(loaded: Dictionary, source: String) -> Dictionary:
	if not bool(loaded.get("ok", false)) or not loaded.get("manifest") is Dictionary:
		return {"ok": false, "error": "本地战役未加载。"}
	var m: Dictionary = loaded["manifest"]
	_activate_blob_dirs(m)
	var entry := _file_entry(m, source)
	if entry.is_empty() or String(entry.get("media_type", "")) != "application/json":
		return {"ok": false, "error": "关卡未登记为 JSON 文件：%s" % source}
	var read := Callable(self, "_read_file_bytes")
	var verify := _verify_file(entry)
	if not bool(verify.get("ok", false)):
		return {"ok": false, "error": "关卡文件损坏（%s）：%s" % [source, verify.get("error", "")]}
	var document: Variant = JSON.parse_string(read.call(entry).get_string_from_utf8())
	if not document is Dictionary:
		return {"ok": false, "error": "关卡 JSON 无效：%s" % source}
	var battle: Dictionary = LoaderScript.load_battlefield_inline(document, source)
	if not bool(battle.get("ok", false)):
		return battle
	var chapter: Dictionary = battle["chapter"]
	_attach_asset_roots(chapter, m)
	return {"ok": true, "chapter": chapter}


# ============================================================
# 素材根
# ============================================================

## chapter 附加本地同步素材根：studio_blob_root 指向该清单的字节库目录（原位读：
## live → releases/<pid>/live，适配器续拼 blobs/<sha>；数字版本 → releases），
## studio_asset_root 指向本地烘焙缓存目录。仅在发布带素材库时注入。
func _attach_asset_roots(chapter: Dictionary, m: Dictionary) -> void:
	if not ("user_assets.v1" in m.get("requires", [])):
		return
	var scope := Installer._safe_dir("%s_%s_%s" % [server_id(), String(m.get("project_id", "")), String(m.get("version", ""))])
	chapter["studio_asset_root"] = baked_base.path_join(scope)
	chapter["studio_blob_root"] = _asset_blob_root(m)


# ============================================================
# 磁盘读取与校验
# ============================================================

func _require_root() -> String:
	if root.is_empty():
		return "本地同步目录未配置（默认同仓库 game-archive/server_data；可用环境变量 %s 或在地址栏输入绝对路径）。" % SYNC_ROOT_ENV
	if not DirAccess.dir_exists_absolute(root):
		return "本地同步目录不存在：%s" % root
	return ""


## 激活清单对应的字节目录（读 blob 前调用）。
func _activate_blob_dirs(m: Dictionary) -> void:
	_blob_dir = _asset_blob_root(m).path_join("blobs")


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


## 解析管线的 read 回调（file 字典 → 字节；失败返回空数组让上层报格式错误）。
func _read_file_bytes(file: Dictionary) -> PackedByteArray:
	if String(file.get("sha256", "")).is_empty():
		return PackedByteArray()
	return FileAccess.get_file_as_bytes(_blob_path(String(file["sha256"])))


## 读 manifest 并做结构校验 + 身份核对。返回 {ok, manifest} 或 {ok:false, error}。
func _read_manifest(project_id: String, version: String) -> Dictionary:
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
	var validated: Dictionary = Manifest.validate_manifest(parsed.get("json", {}))
	if not bool(validated.get("ok", false)):
		return {"ok": false, "error": "清单校验失败（v%s）：%s" % [version, validated.get("error", "")]}
	var m: Dictionary = validated["manifest"]
	if String(m.get("project_id", "")) != project_id or String(m.get("version", "")) != version:
		return {"ok": false, "error": "清单身份与请求不符。"}
	return {"ok": true, "manifest": m}


## 逐文件核对扁平 blob：存在 + 大小 + 哈希。防篡改/防半写。
func _verify_all_files(m: Dictionary) -> Dictionary:
	for raw in m.get("files", []):
		if not raw is Dictionary:
			continue
		var result := _verify_file(raw)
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
	if Manifest.sha256_hex(bytes) != sha:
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
