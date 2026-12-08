## studio_client.gd — P2 远程项目下载与离线列表客户端（UI 挂载的 Node 子节点）。
## 依赖 server 侧传输接口（plans/tactics-studio-execution-plan.md §4 / releases.mjs）：
##   GET /api/v1/catalog                                             → { schemaVersion, serverId, projects }
##   GET /api/v1/catalog/:projectId/releases/:version/manifest       → 不可变清单 v1
##   GET /api/v1/blobs/:sha256                                       → 原始字节
## 设计：下载与安装分层——本节点先异步预取全部 blob 进哈希缓存（限响应大小/超时/可取消），
## 再调用同步 StudioInstaller.install；其 fetch Callable 只从缓存取字节，网络层永不进入安装层。
## UI 约定接口：await fetch_catalog(base_url)、await install_release(base_url, server_id, project_id, version)、
## cancel()；离线接口：list_installed(server_id)、load_installed_chapter(server_id, project_id, version)。
class_name StudioClient
extends Node

signal download_progress(current: int, total: int, path: String)

const CATALOG_PATH := "/api/v1/catalog"
const MANIFEST_PATH_FMT := "/api/v1/catalog/%s/releases/%s/manifest"
const BLOB_PATH_FMT := "/api/v1/blobs/%s"
const TIMEOUT_SECONDS := 15
const AWAIT_TIMEOUT_MS := 20000
const JSON_BODY_LIMIT := 262144

static var _UUID_RE := RegEx.create_from_string("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
static var _VERSION_RE := RegEx.create_from_string("^[1-9][0-9]{0,9}$")

## 安装器由本节点持有；测试可用 configure() 注入临时目录。
var installer := StudioInstaller.new()

var _http: HTTPRequest
var _cancelled := false
var _result: Array = []


func _ready() -> void:
	_http = HTTPRequest.new()
	_http.timeout = TIMEOUT_SECONDS
	_http.max_redirects = 0
	_http.accept_gzip = false
	add_child(_http)
	_http.request_completed.connect(_on_request_completed)


## 测试注入：安装目录与缓存目录（默认 user://studio_projects 与 user://studio_cache/blobs）。
func configure(projects_dir: String, cache_dir: String) -> void:
	installer.projects_dir = projects_dir
	installer.cache.base_dir = cache_dir


## 读取远端目录：{ok:true, catalog, server_id} / {ok:false, error}。
func fetch_catalog(base_url: String) -> Dictionary:
	_begin()
	var base := _normalize_base_url(base_url)
	if base.is_empty():
		return _err("基础地址无效。")
	var got := await _get_json(base + CATALOG_PATH)
	if not got.ok:
		return got
	var d: Dictionary = got.data
	if not StudioManifest.is_json_int(d.get("schemaVersion")) or int(d["schemaVersion"]) != 1:
		return _err("目录协议版本不受支持。")
	var sid := str(d.get("serverId", ""))
	if sid.is_empty():
		return _err("目录缺少服务器 ID。")
	if not (d.get("projects") is Array):
		return _err("目录缺少项目列表。")
	return {ok = true, catalog = d, server_id = sid}


## 下载并安装指定战役版本：{ok:true, reused, version, entry_path, campaign_document, ...} /
## {ok:false, stage: "manifest"|"download"|<installer 阶段>, error}。网络失败不改变旧安装。
func install_release(base_url: String, server_id: String, project_id: String, version: String) -> Dictionary:
	_begin()
	var base := _normalize_base_url(base_url)
	if base.is_empty():
		return _err("基础地址无效。")
	if server_id.is_empty():
		return _err("缺少服务器 ID。")
	if not _UUID_RE.search(project_id):
		return _err("项目 ID 必须是 UUID。")
	if not _VERSION_RE.search(version):
		return _err("版本号必须是不带前导零的正整数。")
	# 1) 读取发布清单并校验协议/能力/路径/大小。
	var got := await _get_json(base + (MANIFEST_PATH_FMT % [project_id, version]))
	if not got.ok:
		return got
	var raw: Dictionary = got.data
	# 2) 身份匹配：清单必须与请求的项目和版本一致，防止错配内容进入安装层。
	if str(raw.get("projectId", "")) != project_id or str(raw.get("version", "")) != version:
		return {ok = false, stage = "manifest", error = "发布清单与请求的项目或版本不符。"}
	var v := StudioManifest.validate_manifest(raw)
	if not v.ok:
		return {ok = false, stage = "manifest", error = "清单校验失败：" + v.error}
	var m: Dictionary = v.manifest
	# 3) 受限预取 blob：缓存命中跳过；逐个下载并复核哈希；可取消；发进度信号。
	for i in m.files.size():
		var f: Dictionary = m.files[i]
		var sha: String = f.sha256
		if installer.cache.has_blob(sha):
			download_progress.emit(i + 1, m.files.size(), f.path)
			continue
		if _cancelled:
			return _err_cancelled()
		var bg := await _get_bytes(base + (BLOB_PATH_FMT % sha))
		if not bg.ok:
			return {ok = false, stage = "download", error = bg.error}
		if StudioManifest.sha256_hex(bg.bytes) != sha:
			return {ok = false, stage = "download", error = "文件 %s 校验失败。" % f.path}
		var stored := installer.cache.store(sha, bg.bytes)
		if not stored.ok:
			return {ok = false, stage = "download", error = "缓存写入失败：" + stored.error}
		download_progress.emit(i + 1, m.files.size(), f.path)
	if _cancelled:
		return _err_cancelled()
	# 4) 同步安装：fetch 只从缓存取字节，失败不触碰已有安装。
	var fetch := func(sha: String) -> Dictionary:
		return installer.cache.get_bytes(sha)
	var report := installer.install(server_id, raw, fetch)
	if not report.ok:
		return {ok = false, stage = report.stage, error = report.error}
	return report


## 取消进行中的 fetch_catalog / install_release；下一次 await 点返回取消错误。
func cancel() -> void:
	_cancelled = true
	if is_instance_valid(_http):
		_http.cancel_request()


## 离线列举已安装项目：{ok:true, projects:[{server_id, project_id, active_version, versions}]}。
## server_id 非空时只返回该服务器的条目。
func list_installed(server_id := "") -> Dictionary:
	var projects: Array = []
	var root := DirAccess.open(installer.projects_dir)
	if root != null:
		for sd in root.get_directories():
			var server_dir := installer.projects_dir.path_join(sd)
			var sdir := DirAccess.open(server_dir)
			if sdir == null:
				continue
			for pd in sdir.get_directories():
				var reg_path := server_dir.path_join(pd).path_join("installed.json")
				if not FileAccess.file_exists(reg_path):
					continue
				var reg := _read_json_file(reg_path)
				if reg.is_empty():
					continue
				var sid := str(reg.get("server_id", ""))
				if not server_id.is_empty() and sid != server_id:
					continue
				var versions := StudioInstaller.campaign_versions(reg.get("versions"))
				if versions.is_empty():
					continue
				projects.append({
					server_id = sid,
					project_id = str(reg.get("project_id", "")),
					active_version = StudioInstaller.active_campaign_version(versions, str(reg.get("active_version", ""))),
					versions = versions,
				})
	return {ok = true, projects = projects}


## 离线读取已安装战役。version 为空时取当前激活战役版本。
func load_installed_chapter(server_id: String, project_id: String, version := "") -> Dictionary:
	return installer.load_entry_chapter(server_id, project_id, version)


func _begin() -> void:
	_cancelled = false


func _normalize_base_url(base_url: String) -> String:
	var base := base_url.strip_edges()
	while base.ends_with("/"):
		base = base.substr(0, base.length() - 1)
	if not (base.begins_with("http://") or base.begins_with("https://")):
		return ""
	return base


func _on_request_completed(result: int, response_code: int, headers: PackedStringArray, body: PackedByteArray) -> void:
	_result = [result, response_code, headers, body]


## 异步 GET：帧驱动等待信号，每帧检查取消与总超时；返回 {ok:true, code, body} / {ok:false, error}。
func _get_raw(url: String, body_limit: int) -> Dictionary:
	if _cancelled:
		return _err_cancelled()
	_result = []
	_http.body_size_limit = body_limit
	var err := _http.request(url)
	if err != OK:
		return _err("请求发起失败（错误码 %d）。" % err)
	var deadline := Time.get_ticks_msec() + AWAIT_TIMEOUT_MS
	while _result.is_empty():
		if _cancelled:
			_http.cancel_request()
			return _err_cancelled()
		if Time.get_ticks_msec() > deadline:
			_http.cancel_request()
			return _err("请求等待超时。")
		await get_tree().process_frame
	var result: int = _result[0]
	var code: int = _result[1]
	var body: PackedByteArray = _result[3]
	if result != HTTPRequest.RESULT_SUCCESS:
		return _err("网络请求失败（result=%d）。" % result)
	return {ok = true, code = code, body = body}


## GET + JSON：非 200 或解析失败均报错。返回 {ok:true, data} / {ok:false, error}。
func _get_json(url: String) -> Dictionary:
	var got := await _get_raw(url, JSON_BODY_LIMIT)
	if not got.ok:
		return got
	if int(got.code) != 200:
		return _err("HTTP %d：%s" % [int(got.code), url])
	var body: PackedByteArray = got.body
	var parsed := JSON.new()
	if parsed.parse(body.get_string_from_utf8()) != OK:
		return _err("响应不是有效 JSON。")
	if not (parsed.data is Dictionary):
		return _err("响应不是 JSON 对象。")
	return {ok = true, data = parsed.data}


## GET + 字节：响应缓冲不设内容预算（语音样本等大文件直下），仅防内存炸裂。
const DOWNLOAD_BODY_LIMIT := 256 * 1024 * 1024


func _get_bytes(url: String) -> Dictionary:
	var got := await _get_raw(url, DOWNLOAD_BODY_LIMIT)
	if not got.ok:
		return got
	if int(got.code) != 200:
		return _err("HTTP %d：%s" % [int(got.code), url])
	return {ok = true, bytes = got.body}


func _read_json_file(path: String) -> Dictionary:
	var text := FileAccess.get_file_as_string(path)
	if text.is_empty():
		return {}
	var parsed := JSON.new()
	if parsed.parse(text) != OK or not (parsed.data is Dictionary):
		return {}
	return parsed.data


func _err(message: String) -> Dictionary:
	return {ok = false, error = message}


func _err_cancelled() -> Dictionary:
	return {ok = false, error = "已取消。"}
