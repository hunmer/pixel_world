## content_store.gd — 内容分发盘上布局、原子写入与登记表
## 职责：P5 客户端的存储层。布局：
##   <cache_root>/blobs/<sha256>                                  哈希寻址内容块
##   <cache_root>/projects/<safe(server)>/<safe(game)>/<safe(proj)>/registry.json
##   <cache_root>/projects/.../manifests/<safe(version)>.json     已验证清单载荷（原始字节）
## 原子写沿用战棋 studio 管线模式：写 .tmp → 复核 → .bak 轮换 → 转正，失败只清 .tmp。
## 登记表是可用性唯一权威：清单与全部 blob 就绪并校验后，才原子切换登记表。
## prune 只回收孤儿（含中断下载的 .tmp/.part），保护全部项目登记表引用的哈希。

extends RefCounted

const REGISTRY_SCHEMA := 1
const _BLOB_TMP_EXTS: Array[String] = ["tmp", "part", "bak"]


var cache_root := "user://"
var server_id := ""
var game_id := ""
var project_id := ""
var blobs_dir := ""
var project_dir := ""
var manifests_dir := ""


# ============================================================
# 布局
# ============================================================

## 初始化布局并建立目录。身份字段参与目录名，先校验。
func setup(p_cache_root: String, p_server_id: String, p_game_id: String, p_project_id: String) -> Dictionary:
	for pair in [["cache_root", p_cache_root], ["server_id", p_server_id], ["game_id", p_game_id], ["project_id", p_project_id]]:
		if String(pair[1]).strip_edges().is_empty():
			return {"ok": false, "error": "%s 不能为空" % String(pair[0])}
	var root := p_cache_root.strip_edges().trim_suffix("/")
	blobs_dir = root + "/blobs"
	project_dir = root + "/projects/" + _safe_dir(p_server_id) + "/" + _safe_dir(p_game_id) + "/" + _safe_dir(p_project_id)
	manifests_dir = project_dir + "/manifests"
	for d in [blobs_dir, project_dir, manifests_dir]:
		if not DirAccess.dir_exists_absolute(d):
			var err := DirAccess.make_dir_recursive_absolute(d)
			if err != OK:
				return {"ok": false, "error": "无法创建目录 %s（错误 %d）" % [d, err]}
	cache_root = root
	server_id = p_server_id
	game_id = p_game_id
	project_id = p_project_id
	return {"ok": true, "blobs_dir": blobs_dir, "project_dir": project_dir}


## 目录安全名：清洗非法字符 + 短哈希后缀（不同身份绝不共享目录）。
static func _safe_dir(name: String) -> String:
	var cleaned := ""
	for ch in name:
		if (ch >= "a" and ch <= "z") or (ch >= "A" and ch <= "Z") or (ch >= "0" and ch <= "9") or ch == "_" or ch == "-":
			cleaned += ch
		else:
			cleaned += "_"
	if cleaned.length() > 48:
		cleaned = cleaned.substr(0, 48)
	return cleaned + "_" + name.sha256_text().substr(0, 8)


func blob_path(sha: String) -> String:
	return blobs_dir + "/" + sha


func manifest_path(version: String) -> String:
	return manifests_dir + "/" + _safe_dir(version) + ".json"


func registry_path() -> String:
	return project_dir + "/" + "registry.json"


# ============================================================
# blob 存取
# ============================================================

func _file_size(path: String) -> int:
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return -1
	var size := f.get_length()
	f.close()
	return size


## blob 是否就绪（带大小校验）。
func has_blob_size(sha: String, expected_size: int) -> bool:
	var path := blob_path(sha)
	if not FileAccess.file_exists(path):
		return false
	if expected_size < 0:
		return true
	return _file_size(path) == expected_size


## 原子落盘一个 blob：先验哈希再写，防止错位内容入库。
func store_blob(sha: String, bytes: PackedByteArray) -> Dictionary:
	var actual := sha256_bytes(bytes)
	if actual != sha:
		return {"ok": false, "error": "blob 哈希不符（期望 %s…，实际 %s…）" % [sha.substr(0, 8), actual.substr(0, 8)], "stage": "download"}
	var res := _atomic_write_bytes(blob_path(sha), bytes, false)
	if not res.get("ok", false):
		res["stage"] = "disk"
	return res


## 读取 blob 字节并复核哈希（读取接口只读已就绪且未被篡改的资源）。
func get_blob_bytes(sha: String) -> Dictionary:
	var path := blob_path(sha)
	if not FileAccess.file_exists(path):
		return {"ok": false, "error": "blob 未就绪: %s" % sha.substr(0, 8), "stage": "cache"}
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return {"ok": false, "error": "blob 无法读取: %s（错误 %d）" % [sha.substr(0, 8), FileAccess.get_open_error()], "stage": "disk"}
	var bytes := f.get_buffer(f.get_length())
	f.close()
	if sha256_bytes(bytes) != sha:
		return {"ok": false, "error": "blob 哈希复核失败（可能被篡改）: %s" % sha.substr(0, 8), "stage": "cache"}
	return {"ok": true, "bytes": bytes}


# ============================================================
# 登记表
# ============================================================

## 空登记表骨架。
func new_registry() -> Dictionary:
	return {
		"schema": REGISTRY_SCHEMA,
		"server_id": server_id,
		"game_id": game_id,
		"project_id": project_id,
		"active_version": "",
		"previous_version": "",
		"versions": {},
		"updated_at": 0,
	}


## 读取登记表 → {ok, registry}；不存在则返回新表（is_new=true）；损坏报错不静默重置。
func load_registry() -> Dictionary:
	var path := registry_path()
	if not FileAccess.file_exists(path):
		return {"ok": true, "registry": new_registry(), "is_new": true}
	var res := _read_json(path)
	if not res.get("ok", false):
		return {"ok": false, "error": "登记表损坏: %s" % String(res.get("error", "")), "stage": "cache"}
	var d: Dictionary = res.data
	if int(d.get("schema", 0)) != REGISTRY_SCHEMA:
		return {"ok": false, "error": "登记表 schema 不支持: %s" % str(d.get("schema")), "stage": "cache"}
	if String(d.get("server_id", "")) != server_id or String(d.get("game_id", "")) != game_id or String(d.get("project_id", "")) != project_id:
		return {"ok": false, "error": "登记表身份不符（目录与内容不一致）", "stage": "cache"}
	if not (d.get("versions") is Dictionary):
		return {"ok": false, "error": "登记表 versions 结构无效", "stage": "cache"}
	return {"ok": true, "registry": d, "is_new": false}


## 原子保存登记表。
func save_registry(d: Dictionary) -> Dictionary:
	d["schema"] = REGISTRY_SCHEMA
	d["server_id"] = server_id
	d["game_id"] = game_id
	d["project_id"] = project_id
	d["updated_at"] = int(Time.get_unix_time_from_system())
	var body := JSON.stringify(d, "\t").to_utf8_buffer()
	var res := _atomic_write_bytes(registry_path(), body, true)
	if not res.get("ok", false):
		res["stage"] = "disk"
	return res


# ============================================================
# 清单载荷
# ============================================================

## 保存已验证清单的原始载荷字节（签名原样可复核），返回载荷哈希。
func save_manifest_payload(version: String, payload: PackedByteArray) -> Dictionary:
	var res := _atomic_write_bytes(manifest_path(version), payload, false)
	if not res.get("ok", false):
		res["stage"] = "disk"
		return res
	return {"ok": true, "sha256": sha256_bytes(payload)}


## 读取清单载荷字节 → {ok, bytes, sha256}。
func load_manifest_payload(version: String) -> Dictionary:
	var path := manifest_path(version)
	if not FileAccess.file_exists(path):
		return {"ok": false, "error": "清单载荷不存在: %s" % version, "stage": "cache"}
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return {"ok": false, "error": "清单载荷无法读取: %s" % version, "stage": "disk"}
	var bytes := f.get_buffer(f.get_length())
	f.close()
	return {"ok": true, "bytes": bytes, "sha256": sha256_bytes(bytes)}


## 载荷是否已在盘上（rollback 前置检查，只查存在不读内容）。
func manifest_payload_exists(version: String) -> bool:
	return FileAccess.file_exists(manifest_path(version))


## 当前 blobs 目录总字节数（预算检查用；目录缺失返回 0）。
func blobs_usage() -> int:
	if not DirAccess.dir_exists_absolute(blobs_dir):
		return 0
	var total := 0
	var da := DirAccess.open(blobs_dir)
	if da == null:
		return 0
	da.list_dir_begin()
	var name := da.get_next()
	while not name.is_empty():
		if not da.current_is_dir():
			total += _file_size(blobs_dir + "/" + name)
		name = da.get_next()
	da.list_dir_end()
	return total


# ============================================================
# 清理
# ============================================================

## 收集全部项目登记表引用的受保护哈希（含完成组），多项目共享缓存时不会互删。
## 每个版本条目形如 {groups:{g:bool}, manifest_sha256, entry…}；组为 true 的文件受保护。
func collect_protected_shas() -> Dictionary:
	var protected: Dictionary = {}
	var projects_root := cache_root + "/projects"
	var da := DirAccess.open(projects_root)
	if da == null:
		return protected
	da.list_dir_begin()
	var server_name := da.get_next()
	while not server_name.is_empty():
		if da.current_is_dir() and not server_name.begins_with("."):
			_collect_project_shas(protected, projects_root + "/" + server_name)
		server_name = da.get_next()
	da.list_dir_end()
	return protected


func _collect_project_shas(protected: Dictionary, server_dir: String) -> void:
	var da := DirAccess.open(server_dir)
	if da == null:
		return
	da.list_dir_begin()
	var game_name := da.get_next()
	while not game_name.is_empty():
		if da.current_is_dir() and not game_name.begins_with("."):
			_collect_game_shas(protected, server_dir + "/" + game_name)
		game_name = da.get_next()
	da.list_dir_end()


func _collect_game_shas(protected: Dictionary, game_dir: String) -> void:
	var da := DirAccess.open(game_dir)
	if da == null:
		return
	da.list_dir_begin()
	var proj_name := da.get_next()
	while not proj_name.is_empty():
		if da.current_is_dir() and not proj_name.begins_with("."):
			var proj_dir := game_dir + "/" + proj_name
			var reg_path := proj_dir + "/registry.json"
			if FileAccess.file_exists(reg_path):
				var res := _read_json(reg_path)
				if res.get("ok", false):
					_protect_registry(protected, res.data, proj_dir)
		proj_name = da.get_next()
	da.list_dir_end()


func _protect_registry(protected: Dictionary, reg: Dictionary, proj_dir: String) -> void:
	var versions: Dictionary = reg.get("versions", {})
	for version_key in versions:
		var entry: Dictionary = versions[version_key]
		var groups: Dictionary = entry.get("groups", {})
		var any_group := false
		for g in groups:
			if bool(groups[g]):
				any_group = true
		if not any_group:
			continue
		# 读取该版本清单文件；读不到（损坏/被删）就放弃保护该版本，sync 自愈。
		var mpath := proj_dir + "/manifests/" + _safe_dir(String(version_key)) + ".json"
		var res := _read_json(mpath)
		if not res.get("ok", false):
			continue
		var files = (res.data as Dictionary).get("files", null)
		if not (files is Array):
			continue
		for f in files:
			if f is Dictionary:
				protected[String((f as Dictionary).get("sha256", ""))] = true


## 清理孤儿 blob 与临时文件 → {ok, removed, freed_bytes, scanned}。
func prune(protected: Dictionary) -> Dictionary:
	var da := DirAccess.open(blobs_dir)
	if da == null:
		return {"ok": true, "removed": 0, "freed_bytes": 0, "scanned": 0}
	var removed := 0
	var freed := 0
	var scanned := 0
	da.list_dir_begin()
	var name := da.get_next()
	while not name.is_empty():
		if not da.current_is_dir():
			scanned += 1
			var path := blobs_dir + "/" + name
			var keep: bool = protected.has(name) and name.is_valid_hex_number(false) and name.length() == 64
			if not keep:
				var size := _file_size(path)
				if DirAccess.remove_absolute(path) == OK:
					removed += 1
					if size > 0:
						freed += size
		name = da.get_next()
	da.list_dir_end()
	return {"ok": true, "removed": removed, "freed_bytes": freed, "scanned": scanned}


## 删除本项目的登记与清单（测试/重置用），blob 归 prune 管。
func remove_project() -> Dictionary:
	var da := DirAccess.open(project_dir)
	if da == null:
		return {"ok": true}
	_remove_tree(project_dir)
	return {"ok": true}


func _remove_tree(path: String) -> void:
	var da := DirAccess.open(path)
	if da == null:
		return
	da.list_dir_begin()
	var name := da.get_next()
	while not name.is_empty():
		var child := path + "/" + name
		if da.current_is_dir():
			_remove_tree(child)
		else:
			DirAccess.remove_absolute(child)
		name = da.get_next()
	da.list_dir_end()
	DirAccess.remove_absolute(path)


# ============================================================
# 原子写入与工具
# ============================================================

static func sha256_bytes(b: PackedByteArray) -> String:
	var ctx := HashingContext.new()
	ctx.start(HashingContext.HASH_SHA256)
	if b.size() > 0:
		ctx.update(b)
	return ctx.finish().hex_encode()


## 原子写：写 .tmp → 复核 → 轮换。verify_json 时读回解析，否则只对字节数。
func _atomic_write_bytes(path: String, bytes: PackedByteArray, verify_json: bool) -> Dictionary:
	var parent := path.get_base_dir()
	if not DirAccess.dir_exists_absolute(parent):
		if DirAccess.make_dir_recursive_absolute(parent) != OK:
			return {"ok": false, "error": "无法创建目录 %s" % parent}
	var tmp := path + ".tmp"
	var f := FileAccess.open(tmp, FileAccess.WRITE)
	if f == null:
		return {"ok": false, "error": "无法写入 %s（错误 %d）" % [tmp, FileAccess.get_open_error()]}
	f.store_buffer(bytes)
	f.close()
	# 复核。
	if verify_json:
		var back := _read_bytes(tmp)
		if not back.get("ok", false) or (back.get("bytes") as PackedByteArray) != bytes:
			DirAccess.remove_absolute(tmp)
			return {"ok": false, "error": "写入复核失败（读回不一致）: %s" % path}
		var parsed := JSON.parse_string(bytes.get_string_from_utf8())
		if parsed == null:
			DirAccess.remove_absolute(tmp)
			return {"ok": false, "error": "写入复核失败（JSON 无法解析）: %s" % path}
	else:
		var back := _read_bytes(tmp)
		if not back.get("ok", false) or (back.get("bytes") as PackedByteArray).size() != bytes.size():
			DirAccess.remove_absolute(tmp)
			return {"ok": false, "error": "写入复核失败（字节数不一致）: %s" % path}
	# 轮换。
	if FileAccess.file_exists(path):
		var bak := path + ".bak"
		if FileAccess.file_exists(bak):
			DirAccess.remove_absolute(bak)
		if DirAccess.rename_absolute(path, bak) != OK:
			DirAccess.remove_absolute(tmp)
			return {"ok": false, "error": "轮换失败（旧文件 → .bak）: %s" % path}
		if DirAccess.rename_absolute(tmp, path) != OK:
			DirAccess.rename_absolute(bak, path)
			return {"ok": false, "error": "轮换失败（.tmp → 正名）: %s" % path}
		DirAccess.remove_absolute(bak)
	else:
		if DirAccess.rename_absolute(tmp, path) != OK:
			DirAccess.remove_absolute(tmp)
			return {"ok": false, "error": "转正失败: %s" % path}
	return {"ok": true}


func _read_bytes(path: String) -> Dictionary:
	if not FileAccess.file_exists(path):
		return {"ok": false, "error": "文件不存在: %s" % path}
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return {"ok": false, "error": "无法读取: %s" % path}
	var bytes := f.get_buffer(f.get_length())
	f.close()
	return {"ok": true, "bytes": bytes}


func _read_json(path: String) -> Dictionary:
	var res := _read_bytes(path)
	if not res.get("ok", false):
		return res
	var parsed = JSON.parse_string((res.bytes as PackedByteArray).get_string_from_utf8())
	if parsed == null or not (parsed is Dictionary):
		return {"ok": false, "error": "JSON 解析失败: %s" % path}
	return {"ok": true, "data": parsed}
