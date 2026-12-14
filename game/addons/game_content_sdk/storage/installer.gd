## installer.gd — 通用内容发布安装核心（清单校验 → 缓存/下载 → 哈希复核
## → 入口验证回调 → 版本目录物化 → 原子登记激活）。零业务依赖。
## 目录布局（server/project/version 三级隔离，防同名项目/版本互踩）：
##   <projects_dir>/<safe(server_id)>/<safe(project_id)>/installed.json   # 登记表 + active 指针
##   <projects_dir>/<safe(server_id)>/<safe(project_id)>/versions/<safe(version)>/…
## 失败约束：任何阶段失败只清理本次临时目录，绝不触碰已有版本与登记
## （已有安装损坏时的重装走"tmp 转正成功才轮换删除旧目录"路径）。
## fetch 契约（由上层来源注入，本类不持有网络）：
##   fetch.call(sha256) -> {ok:true, bytes:PackedByteArray} / {ok:false, error:String}
## 宿主注入（_init 后立即配置）：
##   known_capabilities   能力白名单（默认空 = 拒绝一切能力声明）
##   entry_kinds          接受的入口类型（默认 ["campaign"] = v1 协议唯一定义）
##   entry_kind_error     入口类型不匹配时的宿主文案
##   entry_validator      (m, document, read) -> {ok, …宿主解析结果}
##                        read.call(file:Dictionary) -> PackedByteArray（按清单文件取字节）
##                        install 流程中 read 来自缓存；load_entry_chapter 中来自版本目录。
##   projects_dir / cache 安装根目录与哈希缓存实例

class_name ContentSdkInstaller
extends RefCounted

const SdkManifest := preload("res://addons/game_content_sdk/storage/manifest.gd")
const SdkCache := preload("res://addons/game_content_sdk/storage/blob_cache.gd")

const REGISTRY_FILE := "installed.json"
const REGISTRY_SCHEMA := 1
const ENTRY_MEDIA_TYPE := "application/json"
const MANIFEST_FILE := "manifest.json"

var projects_dir := "user://content_sdk/projects"

var cache: SdkCache

var known_capabilities: Array[String] = []
var entry_kinds: Array[String] = ["campaign"]
var entry_kind_error := ""
var entry_validator: Callable


func _init() -> void:
	cache = SdkCache.new()


## 用本安装器的宿主策略校验 manifest（见 ContentSdkManifest.validate_manifest）。
func validate_manifest(d: Dictionary) -> Dictionary:
	return SdkManifest.validate_manifest(d, known_capabilities, entry_kinds, entry_kind_error)


# ============================================================
# 安装主流程
# ============================================================

## 安装（或幂等重装）一个发布版本。返回：
##   {ok:true, server_id, project_id, version, version_dir, entry_path, kind, reused,
##    manifest, …entry_validator 结果键（引用复制）}
##   {ok:false, stage, error}   stage: manifest|fetch|blob|entry|materialize|registry
func install(server_id: String, manifest_d: Dictionary, fetch: Callable) -> Dictionary:
	if server_id.is_empty():
		return {"ok": false, "stage": "manifest", "error": "server_id 为空"}
	var mv: Dictionary = validate_manifest(manifest_d)
	if not bool(mv.get("ok", false)):
		return {"ok": false, "stage": "manifest", "error": String(mv.get("error", ""))}
	var m: Dictionary = mv["manifest"]
	# 1) 逐文件：缓存命中则跳过，否则拉取 + 字节数/哈希复核 + 入缓存。
	#    本阶段不写任何安装态，失败即返回，已有安装不受影响。
	for f in m["files"]:
		var sha: String = String(f["sha256"])
		if cache.has_blob(sha):
			continue
		var got: Dictionary = fetch.call(sha)
		if not bool(got.get("ok", false)):
			return {"ok": false, "stage": "fetch",
				"error": "拉取 %s… 失败: %s" % [sha.substr(0, 8), String(got.get("error", ""))]}
		var bytes: PackedByteArray = got.get("bytes", PackedByteArray())
		if bytes.size() != int(f["size"]):
			return {"ok": false, "stage": "blob",
				"error": "%s 字节数 %d 与清单 %d 不符" % [String(f["path"]), bytes.size(), int(f["size"])]}
		var sv: Dictionary = cache.store(sha, bytes)
		if not bool(sv.get("ok", false)):
			return {"ok": false, "stage": "blob", "error": String(sv.get("error", ""))}
	# 2) 入口验证：mediaType 必须 JSON → 缓存取字节 → JSON.parse → 宿主 entry_validator。
	var ev := _validate_entry_from_cache(m)
	if not bool(ev.get("ok", false)):
		return {"ok": false, "stage": "entry", "error": String(ev.get("error", ""))}
	# 3) 物化版本目录（tmp → 全量复核 → 转正；失败只清 tmp）
	var mat := _materialize(server_id, manifest_d, m)
	if not bool(mat.get("ok", false)):
		return {"ok": false, "stage": "materialize", "error": String(mat.get("error", ""))}
	# 4) 原子登记 + 激活
	var reg := _register(server_id, m)
	if not bool(reg.get("ok", false)):
		return {"ok": false, "stage": "registry", "error": String(reg.get("error", ""))}
	return _assemble_result(ev, m, server_id, String(mat["version_dir"]), bool(mat.get("reused", false)))


## 结果组装：SDK 标准键 + entry_validator 结果键按引用复制（宿主自行深拷贝）。
func _assemble_result(entry_data: Dictionary, manifest: Dictionary, server_id: String,
		version_dir: String, reused: bool) -> Dictionary:
	var result := {"ok": true, "server_id": server_id, "project_id": manifest["project_id"],
		"version": manifest["version"], "version_dir": version_dir,
		"entry_path": manifest["entry"]["path"], "kind": manifest["entry"]["kind"], "reused": reused,
		"manifest": manifest}
	for key in entry_data:
		if String(key) != "ok":
			result[key] = entry_data[key]
	return result


## 入口验证（install 路径，字节来自缓存）：JSON 校验后交给宿主 entry_validator。
func _validate_entry_from_cache(m: Dictionary) -> Dictionary:
	if not entry_validator.is_valid():
		return {"ok": false, "error": "未配置 entry_validator（宿主必须提供入口解析）"}
	var entry: Dictionary = m["entry"]
	var path := String(entry["path"])
	var f := _file_entry(m, path)
	if f.is_empty():
		return {"ok": false, "error": "entry 未在 files 中: %s" % path}
	if String(f["media_type"]) != ENTRY_MEDIA_TYPE:
		return {"ok": false, "error": "entry 的 mediaType 必须是 %s（实际 %s）" % [ENTRY_MEDIA_TYPE, String(f["media_type"])]}
	var gb: Dictionary = cache.get_bytes(String(f["sha256"]))
	if not bool(gb.get("ok", false)):
		return {"ok": false, "error": String(gb.get("error", ""))}
	var json := JSON.new()
	if json.parse((gb["bytes"] as PackedByteArray).get_string_from_utf8()) != OK:
		return {"ok": false, "error": "entry JSON 解析失败: %s" % json.get_error_message()}
	if not (json.data is Dictionary):
		return {"ok": false, "error": "entry 顶层必须是 JSON 对象"}
	return entry_validator.call(m, json.data, func(file: Dictionary) -> PackedByteArray:
		return cache.get_bytes(file["sha256"]).get("bytes", PackedByteArray()))


func _file_entry(m: Dictionary, path: String) -> Dictionary:
	for f in m["files"]:
		if String(f["path"]) == path:
			return f
	return {}


# ============================================================
# 物化：tmp 目录 → 复核 → 转正
# ============================================================

## 版本目录物化。已有目录校验一致 → 直接复用（幂等）；不一致/损坏 →
## 写 tmp 全量复核后，旧目录轮换 .old 再转正删除。失败只清 tmp。
func _materialize(server_id: String, manifest_d: Dictionary, m: Dictionary) -> Dictionary:
	var versions_root := _project_root(server_id, String(m["project_id"])).path_join("versions")
	var version_dir := versions_root.path_join(safe_dir_name(String(m["version"])))
	var e := DirAccess.make_dir_recursive_absolute(versions_root)
	if e != OK:
		return {"ok": false, "error": "无法创建版本根目录 %s: %s" % [versions_root, error_string(e)]}
	if DirAccess.dir_exists_absolute(version_dir):
		var iv := _verify_version_dir(version_dir, m)
		if bool(iv.get("ok", false)):
			return {"ok": true, "version_dir": version_dir, "reused": true}
	var tmp_dir := versions_root.path_join(".tmp-%s-%d" % [safe_dir_name(String(m["version"])), Time.get_ticks_msec()])
	var w_err := _write_bytes(tmp_dir.path_join(MANIFEST_FILE), JSON.stringify(manifest_d).to_utf8_buffer())
	if w_err != "":
		SdkCache.remove_tree(tmp_dir)
		return {"ok": false, "error": w_err}
	for f in m["files"]:
		var gb: Dictionary = cache.get_bytes(String(f["sha256"]))
		if not bool(gb.get("ok", false)):
			SdkCache.remove_tree(tmp_dir)
			return {"ok": false, "error": String(gb.get("error", ""))}
		w_err = _write_bytes(tmp_dir.path_join(String(f["path"])), gb["bytes"])
		if w_err != "":
			SdkCache.remove_tree(tmp_dir)
			return {"ok": false, "error": w_err}
	var vv := _verify_version_dir(tmp_dir, m)
	if not bool(vv.get("ok", false)):
		SdkCache.remove_tree(tmp_dir)
		return {"ok": false, "error": "物化复核失败: %s" % String(vv.get("error", ""))}
	# 转正（旧目录最后才轮换删除：转正失败时旧安装保持原样）
	if DirAccess.dir_exists_absolute(version_dir):
		var old := version_dir + ".old"
		SdkCache.remove_tree(old)
		var ren1 := DirAccess.rename_absolute(version_dir, old)
		if ren1 != OK:
			SdkCache.remove_tree(tmp_dir)
			return {"ok": false, "error": "旧版本轮换失败（旧安装未动）: %s" % error_string(ren1)}
		var ren2 := DirAccess.rename_absolute(tmp_dir, version_dir)
		if ren2 != OK:
			DirAccess.rename_absolute(old, version_dir)  # 回滚旧目录
			SdkCache.remove_tree(tmp_dir)
			return {"ok": false, "error": "版本目录转正失败: %s" % error_string(ren2)}
		SdkCache.remove_tree(old)
	else:
		var ren3 := DirAccess.rename_absolute(tmp_dir, version_dir)
		if ren3 != OK:
			SdkCache.remove_tree(tmp_dir)
			return {"ok": false, "error": "版本目录转正失败: %s" % error_string(ren3)}
	return {"ok": true, "version_dir": version_dir}


## 复核版本目录：manifest.json 存在 + 每个发布文件存在且 size/sha256 与清单一致。
func _verify_version_dir(dir: String, m: Dictionary) -> Dictionary:
	var mf := dir.path_join(MANIFEST_FILE)
	if not FileAccess.file_exists(mf):
		return {"ok": false, "error": "缺少 %s" % MANIFEST_FILE}
	for f in m["files"]:
		var path := dir.path_join(String(f["path"]))
		if not FileAccess.file_exists(path):
			return {"ok": false, "error": "缺少文件 %s" % String(f["path"])}
		var bytes := FileAccess.get_file_as_bytes(path)
		if bytes.size() != int(f["size"]):
			return {"ok": false, "error": "%s 大小不符（%d/%d）" % [String(f["path"]), bytes.size(), int(f["size"])]}
		if SdkManifest.sha256_hex(bytes) != String(f["sha256"]):
			return {"ok": false, "error": "%s 哈希不符" % String(f["path"])}
	return {"ok": true}


# ============================================================
# 登记（installed.json，原子写）
# ============================================================

## upsert 版本记录并把该版本设为 active。仿 BattleSaveStore 两段原子写。
func _register(server_id: String, m: Dictionary) -> Dictionary:
	var reg := _read_registry(server_id, String(m["project_id"]))
	var d: Dictionary
	if bool(reg.get("ok", false)):
		d = reg["registry"]
	else:
		d = {"schema": REGISTRY_SCHEMA, "server_id": server_id,
			"project_id": String(m["project_id"]), "versions": {}}
	var versions: Dictionary = d["versions"]
	versions[String(m["version"])] = {
		"draft_revision": int(m["draft_revision"]),
		"entry": m["entry"],
		"installed_at": Time.get_unix_time_from_system(),
	}
	d["active_version"] = String(m["version"])
	d["updated_at"] = Time.get_unix_time_from_system()
	return _write_registry(server_id, String(m["project_id"]), d)


func _registry_path(server_id: String, project_id: String) -> String:
	return _project_root(server_id, project_id).path_join(REGISTRY_FILE)


## 原子写：写 tmp → 复核 → 旧文件轮换 bak → tmp 转正；失败回滚。
func _write_registry(server_id: String, project_id: String, d: Dictionary) -> Dictionary:
	var root := _project_root(server_id, project_id)
	var mk := DirAccess.make_dir_recursive_absolute(root)
	if mk != OK:
		return {"ok": false, "error": "无法创建项目目录 %s: %s" % [root, error_string(mk)]}
	var path := _registry_path(server_id, project_id)
	var tmp := path + ".tmp"
	var bak := path + ".bak"
	var f := FileAccess.open(tmp, FileAccess.WRITE)
	if f == null:
		return {"ok": false, "error": "无法写入 %s（%s）" % [tmp, error_string(FileAccess.get_open_error())]}
	f.store_string(JSON.stringify(d))
	f.close()
	# 复核：读回 tmp 解析成功才继续
	var check := FileAccess.get_file_as_string(tmp)
	var json := JSON.new()
	if json.parse(check) != OK or not (json.data is Dictionary):
		DirAccess.remove_absolute(tmp)
		return {"ok": false, "error": "登记 tmp 复核失败（未动已有登记）"}
	SdkCache.remove_tree(bak)
	if FileAccess.file_exists(path):
		var ren1 := DirAccess.rename_absolute(path, bak)
		if ren1 != OK:
			DirAccess.remove_absolute(tmp)
			return {"ok": false, "error": "登记备份轮换失败: %s" % error_string(ren1)}
	var ren2 := DirAccess.rename_absolute(tmp, path)
	if ren2 != OK:
		if FileAccess.file_exists(bak):
			DirAccess.rename_absolute(bak, path)  # 回滚
		DirAccess.remove_absolute(tmp)
		return {"ok": false, "error": "登记转正失败: %s" % error_string(ren2)}
	if FileAccess.file_exists(bak):
		DirAccess.remove_absolute(bak)
	return {"ok": true}


# ============================================================
# 读 API（供上层会话/UI 消费）
# ============================================================

## 离线列举已安装项目：{ok:true, projects:[{server_id, project_id, active_version, versions}]}。
## server_id 非空时只返回该服务器的条目。versions 只含本安装器 entry_kinds 的入口。
func list_installed(server_id := "") -> Dictionary:
	var projects: Array = []
	var root := DirAccess.open(projects_dir)
	if root != null:
		for sd in root.get_directories():
			var server_dir := projects_dir.path_join(sd)
			var sdir := DirAccess.open(server_dir)
			if sdir == null:
				continue
			for pd in sdir.get_directories():
				var reg_path := server_dir.path_join(pd).path_join(REGISTRY_FILE)
				var reg: Dictionary = _read_registry_file(reg_path).get("registry", {})
				if reg.is_empty():
					continue
				var sid := str(reg.get("server_id", ""))
				if not server_id.is_empty() and sid != server_id:
					continue
				var versions := versions_of_kinds(reg.get("versions"), entry_kinds)
				if versions.is_empty():
					continue
				projects.append({
					server_id = sid,
					project_id = str(reg.get("project_id", "")),
					active_version = active_version_of(versions, str(reg.get("active_version", ""))),
					versions = versions,
				})
	return {ok = true, projects = projects}


## 读登记表 → {ok, registry} / {ok:false, missing} / {ok:false, corrupt, error}。
func installed_registry(server_id: String, project_id: String) -> Dictionary:
	return _read_registry(server_id, project_id)


func _read_registry(server_id: String, project_id: String) -> Dictionary:
	return _read_registry_file(_registry_path(server_id, project_id))


func _read_registry_file(path: String) -> Dictionary:
	if not FileAccess.file_exists(path):
		return {"ok": false, "missing": true, "error": "未安装"}
	var text := FileAccess.get_file_as_string(path)
	var json := JSON.new()
	if json.parse(text) != OK or not (json.data is Dictionary):
		return {"ok": false, "corrupt": true, "error": "登记表解析失败"}
	return {"ok": true, "registry": json.data}


## 已安装版本列表（登记表缺失 → 空数组；只含 entry_kinds 入口）。
func installed_versions(server_id: String, project_id: String) -> Array:
	var reg := _read_registry(server_id, project_id)
	if not bool(reg.get("ok", false)):
		return []
	return versions_of_kinds(reg["registry"].get("versions"), entry_kinds).keys()


## 当前激活版本，历史指针无效时回退到最新的已安装版本。
func active_version(server_id: String, project_id: String) -> String:
	var reg := _read_registry(server_id, project_id)
	if not bool(reg.get("ok", false)):
		return ""
	var d: Dictionary = reg["registry"]
	return active_version_of(versions_of_kinds(d.get("versions"), entry_kinds), str(d.get("active_version", "")))


## 切换激活版本（版本必须已登记；原子写回）。
func set_active_version(server_id: String, project_id: String, version: String) -> Dictionary:
	var reg := _read_registry(server_id, project_id)
	if not bool(reg.get("ok", false)):
		return {"ok": false, "error": "项目未安装"}
	var d: Dictionary = reg["registry"]
	var versions: Dictionary = d.get("versions", {})
	if not versions_of_kinds(versions, entry_kinds).has(version):
		return {"ok": false, "error": "战役版本未登记: %s" % version}
	d["active_version"] = version
	d["updated_at"] = Time.get_unix_time_from_system()
	return _write_registry(server_id, project_id, d)


## 从登记表加载已安装版本，并重新验证清单和文件。返回结构同 install()（reused=true）。
func load_entry_chapter(server_id: String, project_id: String, version := "") -> Dictionary:
	if not entry_validator.is_valid():
		return {"ok": false, "error": "未配置 entry_validator（宿主必须提供入口解析）"}
	var reg := _read_registry(server_id, project_id)
	if not bool(reg.get("ok", false)):
		return {"ok": false, "error": "项目未安装"}
	var d: Dictionary = reg["registry"]
	var versions := versions_of_kinds(d.get("versions", {}), entry_kinds)
	var v := version if not version.is_empty() else active_version_of(versions, str(d.get("active_version", "")))
	if v.is_empty():
		return {"ok": false, "error": "没有已安装的战役版本"}
	if not versions.has(v):
		return {"ok": false, "error": "战役版本未登记: %s" % v}
	var checked := verify_installed_version(server_id, project_id, v)
	if not checked.ok:
		return checked
	var m: Dictionary = checked.manifest
	var version_dir: String = checked.version_dir
	var entry_path := version_dir.path_join(String(m["entry"]["path"]))
	if not FileAccess.file_exists(entry_path):
		return {"ok": false, "error": "入口文件缺失: %s" % String(m["entry"]["path"])}
	var ej := JSON.new()
	if ej.parse(FileAccess.get_file_as_string(entry_path)) != OK or not (ej.data is Dictionary):
		return {"ok": false, "error": "入口 JSON 解析失败"}
	var parsed: Dictionary = entry_validator.call(m, ej.data, func(file: Dictionary) -> PackedByteArray:
		return FileAccess.get_file_as_bytes(version_dir.path_join(file["path"])))
	if not bool(parsed.get("ok", false)):
		return parsed
	return _assemble_result(parsed, m, server_id, version_dir, true)


## 仅检查安装包身份与字节完整性，供清理旧版本时复用。
func verify_installed_version(server_id: String, project_id: String, v: String) -> Dictionary:
	var version_dir := _project_root(server_id, project_id).path_join("versions").path_join(safe_dir_name(v))
	var mf := version_dir.path_join(MANIFEST_FILE)
	if not FileAccess.file_exists(mf):
		return {"ok": false, "error": "版本目录缺少 %s" % MANIFEST_FILE}
	var json := JSON.new()
	if json.parse(FileAccess.get_file_as_string(mf)) != OK or not (json.data is Dictionary):
		return {"ok": false, "error": "%s 解析失败" % MANIFEST_FILE}
	var mv: Dictionary = validate_manifest(json.data)
	if not bool(mv.get("ok", false)):
		return {"ok": false, "error": "已安装清单校验失败: %s" % String(mv.get("error", ""))}
	var m: Dictionary = mv["manifest"]
	if m["project_id"] != project_id or m["version"] != v:
		return {"ok": false, "error": "已安装清单与项目或版本不一致"}
	var verified := _verify_version_dir(version_dir, m)
	if not verified["ok"]:
		return verified
	return {"ok": true, "manifest": m, "version_dir": version_dir}


# ============================================================
# 版本工具（宿主过滤口径 = entry_kinds）
# ============================================================

## 登记表 versions 中入口类型命中 kinds 的版本记录 → {version: record}。
static func versions_of_kinds(records: Variant, kinds: Array[String]) -> Dictionary:
	var versions := {}
	if records is Dictionary:
		for version: String in records:
			var record: Variant = records[version]
			if record is Dictionary:
				var entry: Variant = record.get("entry")
				if entry is Dictionary and kinds.has(String((entry as Dictionary).get("kind", ""))):
					versions[version] = record
	return versions


## 当前激活版本；历史指针无效时回退到数字最大的版本。
static func active_version_of(versions: Dictionary, active: String) -> String:
	if versions.has(active):
		return active
	var latest := 0
	for version: String in versions:
		latest = maxi(latest, version.to_int())
	return str(latest) if latest > 0 else ""


# ============================================================
# 路径工具
# ============================================================

## 测试辅助：清空整个安装根目录。
func clear_all() -> void:
	SdkCache.remove_tree(projects_dir)


func _project_root(server_id: String, project_id: String) -> String:
	return projects_dir.path_join(safe_dir_name(server_id)).path_join(safe_dir_name(project_id))


## 目录名清洗：非法字符→_，尾拼原名 sha1 前 8 位防碰撞（仿 BattleSaveStore._file_path）。
## static：测试与上层可直接调用，拼预期路径做物理隔离断言。
static func safe_dir_name(name: String) -> String:
	var safe := ""
	for i in name.length():
		var c := name[i]
		var ok := (c >= "a" and c <= "z") or (c >= "A" and c <= "Z") \
			or (c >= "0" and c <= "9") or c == "_" or c == "-"
		safe += c if ok else "_"
	return safe + "_" + name.sha1_text().substr(0, 8)


## 写字节文件：建父目录 → 写 → 复核 size。
func _write_bytes(path: String, bytes: PackedByteArray) -> String:
	var dir := path.get_base_dir()
	var mk := DirAccess.make_dir_recursive_absolute(dir)
	if mk != OK:
		return "无法创建目录 %s: %s" % [dir, error_string(mk)]
	var f := FileAccess.open(path, FileAccess.WRITE)
	if f == null:
		return "无法写入 %s（%s）" % [path, error_string(FileAccess.get_open_error())]
	f.store_buffer(bytes)
	f.close()
	if FileAccess.get_file_as_bytes(path).size() != bytes.size():
		return "写入不完整: %s" % path
	return ""
