## content_sdk.gd — 游戏内容 SDK 门面（P6 资源 API + 配置/生命周期）
## 职责：单入口组装 manifest 校验 / 验签 / 存储 / 传输 / 下载器，暴露：
##   configure → sync（失败信号 download_failed、可后台重试指数退避）
##   → 资源 API texture/audio/json（哈希寻址 LRU 缓存，激活切换失效）
##   → ensure_group / rollback / cancel / prune_cache / 查询。
## 资源 API 离线运行：只读盘上登记表 + 已验证清单 + 已落盘 blob，不发网络请求。
## 用法：作为节点加入场景树（autoload 或 add_child），先 configure 再 sync。
## P6 语义：sync 期间游戏可玩旧版本资源；激活切换发生在登记表原子更新之后。

extends Node

const Manifest := preload("res://addons/game_content_sdk/distribution/content_manifest.gd")
const Verifier := preload("res://addons/game_content_sdk/distribution/signature_verifier.gd")
const Store := preload("res://addons/game_content_sdk/distribution/content_store.gd")
const Transport := preload("res://addons/game_content_sdk/distribution/content_transport.gd")
const Downloader := preload("res://addons/game_content_sdk/distribution/content_downloader.gd")

## 进度：done/total 为文件数（含复用），resource_path 为刚完成的文件（空=起始通知）。
signal download_progress(done: int, total: int, resource_path: String)
## 失败终态：stage∈{catalog,signature,manifest,download,cache,disk,cancelled}。
signal download_failed(stage: String, message: String, retryable: bool, resource_id: String)
## 新版本激活（含版本切换）：available=true 时 current 为新版本号。
signal update_available(available: bool, current: String)

const RESOURCE_CACHE_LIMIT := 128
const BACKGROUND_RETRIES_DEFAULT := 3

var _options: Dictionary = {}
var _configured := false
var _ready := false
var _store: Store
var _transport: Transport
var _downloader: Downloader
var _manifest: Manifest
var _syncing := false

# 激活版本视图（资源 API 用，离线）。
var _view_version := ""
var _view_manifest: Dictionary = {}
var _view_registry: Dictionary = {}
# 资源缓存：sha+选项 → 值；_touch 序做 LRU。
var _resource_cache: Dictionary = {}
var _resource_order: Array = []
var _cache_generation := 0
var last_error: Dictionary = {}


## 配置。只保存参数，首次使用时才初始化（目录也不建，可安全预配置）。
## 必填 game_id / project_id / base_url / public_key；其余可选：
##   server_id、cache_root、verify_signatures、enable_background、auto_prune、
##   offline_first、max_cache_bytes、free_space_getter（Callable→int，测试注塑）、
##   sdk_version、limits{max_file_count,max_file_bytes,max_total_bytes}、
##   http_attempts、http_timeout_s、allow_local_http。
## release 渠道强制验签：远程（非回环）内容源禁止 verify_signatures=false；
## 关闭验签仅允许本地回环测试源（注毒用）。
func configure(options: Dictionary) -> Dictionary:
	var need: Array = ["game_id", "project_id", "base_url", "public_key"]
	for key in need:
		if String(options.get(key, "")).is_empty():
			return _err("config", "configure 缺少必填参数 %s" % key, false)
	if _syncing:
		# 网络操作在途：换参数会撕裂 store/transport 与视图缓存，拒绝。
		return _err("config", "网络操作进行中，禁止重新 configure（先 cancel 或等待完成）", false)
	if options.has("verify_signatures") and not bool(options.verify_signatures):
		var url := String(options.get("base_url", ""))
		if url.begins_with("http") and not _is_loopback_url(url):
			return _err("config", "远程内容源禁止关闭验签（verify_signatures=false 仅限本地回环测试源）", false)
	_options = options.duplicate(true)
	if not _options.has("sdk_version"):
		_options["sdk_version"] = "1.0.0"
	if not _options.has("verify_signatures"):
		_options["verify_signatures"] = true
	if _options.get("enable_background") is bool and bool(_options.enable_background):
		if not _options.has("background_retries"):
			_options["background_retries"] = BACKGROUND_RETRIES_DEFAULT
	# 切项目/换参数：作废清单视图与资源缓存，下次使用强制重建（防同版本号跨项目串读）。
	_invalidate_caches()
	_ready = false
	_configured = true
	return {"ok": true}


## 回环主机判断（与 transport.check_url 同口径：127.0.0.1 / localhost / ::1）。
func _is_loopback_url(url: String) -> bool:
	var rest := url
	for prefix in ["https://", "http://"]:
		if rest.begins_with(prefix):
			rest = rest.substr(prefix.length())
			break
	var host := rest.split("/")[0]
	host = host.split("@")[-1]
	if host.begins_with("["):
		var close := host.find("]")
		if close > 0:
			host = host.substr(1, close - 1)
	else:
		host = host.split(":")[0]
	host = host.to_lower()
	return host == "127.0.0.1" or host == "localhost" or host == "::1" or host == "0.0.0.0"


func is_configured() -> bool:
	return _configured


func _ensure_ready() -> Dictionary:
	if _ready:
		return {"ok": true}
	if not _configured:
		return _err("config", "SDK 尚未 configure", false)
	if not is_inside_tree():
		return _err("config", "SDK 节点未加入场景树（autoload 或 add_child）", false)
	_store = Store.new()
	_transport = Transport.new()
	_manifest = Manifest.new()
	var topts: Dictionary = {
		"base_url": String(_options.base_url),
		"allow_local": bool(_options.get("allow_local_http", false)),
		"request_attempts": int(_options.get("http_attempts", 3)),
		"timeout_base_s": int(_options.get("http_timeout_s", 10)),
	}
	var tres := _transport.setup(self, String(_options.base_url), bool(_options.get("allow_local_http", false)), topts)
	if not tres.get("ok", false):
		return _err("config", String(tres.get("error", "")), false)
	_downloader = Downloader.new()
	_downloader.manifest = _manifest
	_downloader.progress_cb = Callable(self, "_on_progress")
	var dres: Dictionary = _downloader.setup(self, _options, _store, _transport)
	if not dres.get("ok", false):
		return dres
	_ready = true
	return {"ok": true}


# ============================================================
# 生命周期
# ============================================================

## 同步内容。成功返回 {ok, version, downloaded, reused, total, up_to_date, activated,
## offline?}；失败返回 {ok:false, stage, error, retryable, …} 并发出 download_failed。
## enable_background 时对可重试失败自动指数退避重试（默认 3 次，复用已缓存 blob）。
func sync(version := "") -> Dictionary:
	var rr := _ensure_ready()
	if not rr.get("ok", false):
		return _emit_fail(rr)
	if _syncing:
		return _emit_fail(_err("catalog", "sync 已在进行中，先 cancel", false))
	_syncing = true
	var previous := _downloader.active_version()
	var res: Dictionary = await _downloader.sync(version)
	var attempt := 0
	var max_retries := 0
	if bool(_options.get("enable_background", false)):
		max_retries = int(_options.get("background_retries", 0))
	while not res.get("ok", false) and bool(res.get("retryable", false)) and attempt < max_retries:
		attempt += 1
		var delay := float(1 << (attempt - 1)) * 0.5
		await get_tree().create_timer(delay).timeout
		if not is_inside_tree():
			break
		res = await _downloader.sync(version)
	_syncing = false
	if not res.get("ok", false):
		# offline_first 降级门槛：仅「网络类可重试失败」（kind=network，含 5xx 重试耗尽）
		# 且本地激活版本启动组逐文件哈希复核完整时，才返回缓存视图。
		# 坏签名/身份/schema/路径/哈希不符/4xx/JSON 损坏一律按失败返回，不得伪装成离线成功。
		if bool(_options.get("offline_first", false)) and not previous.is_empty() \
				and _is_network_stage(String(res.get("stage", ""))) \
				and bool(res.get("retryable", false)) and String(res.get("kind", "")) == "network":
			var vres: Dictionary = _downloader.verify_local_startup()
			if vres.get("ok", false):
				return {"ok": true, "offline": true, "version": previous, "up_to_date": false,
					"downloaded": 0, "reused": 0, "total": 0, "activated": false,
					"degraded_reason": String(res.get("error", ""))}
			push_warning("SDK offline_first 拒绝降级：本地启动组不完整（%s）" % String(vres.get("error", "")))
		return _emit_fail(res)
	# 激活切换：失效资源缓存与清单视图。
	var activated := bool(res.get("activated", false))
	if activated and String(res.version) != previous:
		_invalidate_caches()
		emit_signal("update_available", true, String(res.version))
	if bool(_options.get("auto_prune", false)):
		var pr := _downloader.prune_cache()
		if not pr.get("ok", false):
			push_warning("SDK auto_prune 失败: %s" % String(pr.get("error", "")))
	return res


func _is_network_stage(stage: String) -> bool:
	return stage == "catalog" or stage == "manifest" or stage == "download"


## 按需拉组（可选内容）。仅下载该组缺失 blob，不动激活版本。
func ensure_group(group: String) -> Dictionary:
	var rr := _ensure_ready()
	if not rr.get("ok", false):
		return _emit_fail(rr)
	if _syncing:
		return _emit_fail(_err("catalog", "网络操作进行中，先 cancel 或等待完成", false))
	_syncing = true
	var res: Dictionary = await _downloader.ensure_group(group)
	_syncing = false
	if not res.get("ok", false):
		return _emit_fail(res)
	_invalidate_caches()
	return res


## 回退上一可用版本（离线）。
func rollback() -> Dictionary:
	var rr := _ensure_ready()
	if not rr.get("ok", false):
		return _emit_fail(rr)
	var res: Dictionary = _downloader.rollback()
	if not res.get("ok", false):
		return _emit_fail(res)
	_invalidate_caches()
	return res


func cancel() -> void:
	if is_instance_valid(_transport):
		_transport.cancel()


func prune_cache() -> Dictionary:
	var rr := _ensure_ready()
	if not rr.get("ok", false):
		return _emit_fail(rr)
	return _downloader.prune_cache()


# ============================================================
# 查询
# ============================================================

func active_version() -> String:
	if not _ensure_ready().get("ok", false):
		return ""
	return _downloader.active_version()


func has_group(group: String) -> bool:
	if not _ensure_ready().get("ok", false):
		return false
	return _downloader.has_group(group)


# ============================================================
# 资源 API（离线；哈希寻址缓存）
# ============================================================

## 取纹理（png/jpg/webp）。返回 {ok, data(=ImageTexture), image, bytes, sha256} 或错误。
func texture(path: String) -> Dictionary:
	return _resource_sync(path, "texture")


## 取音频流（wav/ogg/mp3）。返回 {ok, data(=AudioStream), bytes, sha256} 或错误。
func audio(path: String) -> Dictionary:
	return _resource_sync(path, "audio")


## 取 JSON（已解析）。返回 {ok, data, bytes, sha256} 或错误。
func json(path: String) -> Dictionary:
	return _resource_sync(path, "json")


func _resource_sync(path: String, kind: String) -> Dictionary:
	var load := _load_resource_bytes(path)
	if not load.get("ok", false):
		return load
	var key := _cache_key(String(load.sha256), kind)
	var hit := _cache_get(key)
	if hit != null:
		return {"ok": true, "data": hit, "bytes": load.bytes, "sha256": String(load.sha256)}
	var decoded = _decode(String(load.media_type), load.bytes, kind)
	if decoded == null:
		return _resource_error(path, "无法解码 %s（%s 不支持或数据无效）" % [path, String(load.media_type)])
	_cache_put(key, decoded)
	return {"ok": true, "data": decoded, "bytes": load.bytes, "sha256": String(load.sha256)}


## 直读字节（高级用途：自定义解码）。
func blob_bytes(path: String) -> Dictionary:
	return _load_resource_bytes(path)


## 解码到像素数据（无缓存，供测试与高级用法）。
func image_from(path: String) -> Dictionary:
	var load := _load_resource_bytes(path)
	if not load.get("ok", false):
		return load
	var img := _decode_image(String(load.media_type), load.bytes)
	if img == null:
		return _resource_error(path, "无法解码图像 %s（%s）" % [path, String(load.media_type)])
	return {"ok": true, "image": img, "bytes": load.bytes, "sha256": String(load.sha256)}


# ============================================================
# 内部
# ============================================================

## 离线装载：登记表 → 盘上清单（校验）→ 文件条目 → blob（读回哈希复核）。
func _load_resource_bytes(path: String) -> Dictionary:
	var result := _read_ready_blob(path)
	if not result.get("ok", false):
		result["resource_id"] = path
	return result


func _resource_error(path: String, message: String) -> Dictionary:
	var result := _err("resource", message, false)
	result["resource_id"] = path
	return result


func _read_ready_blob(path: String) -> Dictionary:
	var rr := _ensure_ready()
	if not rr.get("ok", false):
		rr["resource_id"] = path
		return _emit_fail(rr)
	var view := _ensure_view()
	if not view.get("ok", false):
		return view
	var m: Dictionary = view.manifest
	var entry: Dictionary = {}
	for f in m.get("files", []):
		if String(f.get("path", "")) == path:
			entry = f
			break
	if entry.is_empty():
		return _err("resource", "清单没有文件 %s" % path, false)
	# 组可用性（登记表为权威）。
	var group := String(entry.get("group", "startup"))
	var reg: Dictionary = view.registry
	var active := String(reg.get("active_version", ""))
	var versions: Dictionary = reg.get("versions", {})
	if active.is_empty() or not versions.has(active):
		return _err("cache", "登记表无激活版本", false)
	var groups: Dictionary = (versions[active] as Dictionary).get("groups", {})
	if not bool(groups.get(group, false)):
		return _err("resource", "文件 %s 属于组 %s，尚未 ensure_group" % [path, group], false)
	var sha := String(entry.sha256)
	var got: Dictionary = _store.get_blob_bytes(sha)
	if not got.get("ok", false):
		return _err("cache", String(got.get("error", "")), false)
	return {"ok": true, "bytes": got.bytes, "sha256": sha, "media_type": String(entry.get("media_type", ""))}


## 当前激活版本的清单视图（缓存，激活切换失效）。
func _ensure_view() -> Dictionary:
	var rr := _ensure_ready()
	if not rr.get("ok", false):
		return _emit_fail(rr)
	var active := _downloader.active_version()
	if active.is_empty():
		return _err("cache", "尚未安装任何版本（先 sync）", false)
	if active == _view_version and not _view_manifest.is_empty():
		return {"ok": true, "manifest": _view_manifest, "registry": _view_registry}
	var state: Dictionary = _downloader.load_active_state()
	if not state.get("ok", false):
		return state
	_view_version = active
	_view_manifest = state.manifest
	_view_registry = state.registry
	return {"ok": true, "manifest": _view_manifest, "registry": _view_registry}


func _invalidate_caches() -> void:
	_resource_cache.clear()
	_resource_order.clear()
	_view_version = ""
	_view_manifest = {}
	_view_registry = {}
	_cache_generation += 1


func _cache_key(sha: String, kind: String) -> String:
	return "%s:%s" % [sha, kind]


func _cache_get(key: String) -> Variant:
	if not _resource_cache.has(key):
		return null
	var value = _resource_cache[key]
	# LRU touch。
	_resource_order.erase(key)
	_resource_order.append(key)
	return value


func _cache_put(key: String, value) -> void:
	if _resource_cache.has(key):
		# 已存在：_cache_get 已把它移到 LRU 尾部。
		_resource_cache[key] = value
		return
	_resource_cache[key] = value
	_resource_order.append(key)
	while _resource_order.size() > RESOURCE_CACHE_LIMIT:
		var oldest: String = _resource_order.pop_front()
		_resource_cache.erase(oldest)


func _decode(media_type: String, bytes: PackedByteArray, kind: String) -> Variant:
	match kind:
		"texture":
			var img := _decode_image(media_type, bytes)
			if img == null:
				return null
			return ImageTexture.create_from_image(img)
		"audio":
			return _decode_audio(media_type, bytes)
		_:
			return JSON.parse_string(bytes.get_string_from_utf8())


func _decode_image(media_type: String, bytes: PackedByteArray) -> Image:
	var img := Image.new()
	var err := FAILED
	if media_type == "image/png" or media_type.ends_with("png"):
		err = img.load_png_from_buffer(bytes)
	elif media_type == "image/jpeg" or media_type.ends_with("jpg") or media_type.ends_with("jpeg"):
		err = img.load_jpg_from_buffer(bytes)
	elif media_type == "image/webp" or media_type.ends_with("webp"):
		err = img.load_webp_from_buffer(bytes)
	else:
		return null
	if err != OK:
		return null
	return img


func _decode_audio(media_type: String, bytes: PackedByteArray) -> AudioStream:
	if media_type == "audio/ogg" or media_type.ends_with("ogg"):
		return AudioStreamOggVorbis.load_from_buffer(bytes)
	if media_type == "audio/mpeg" or media_type.ends_with("mp3"):
		return AudioStreamMP3.load_from_buffer(bytes)
	if media_type == "audio/wav" or media_type.ends_with("wav"):
		return _decode_wav(bytes)
	return null


## 最小 WAV（PCM16）解析：44 字节标准头 + data 段。
func _decode_wav(bytes: PackedByteArray) -> AudioStreamWAV:
	if bytes.size() < 44 or bytes.slice(0, 4).get_string_from_utf8() != "RIFF" or bytes.slice(8, 12).get_string_from_utf8() != "WAVE":
		return null
	var pos := 12
	var format := 1
	var channels := 0
	var rate := 0
	var bits := 0
	var data := PackedByteArray()
	while pos + 8 <= bytes.size():
		var cid := bytes.slice(pos, pos + 4).get_string_from_utf8()
		var size := bytes.decode_u32(pos + 4)
		if cid == "fmt ":
			format = bytes.decode_u16(pos + 8)
			channels = bytes.decode_u16(pos + 10)
			rate = bytes.decode_u32(pos + 12)
			bits = bytes.decode_u16(pos + 22)
		elif cid == "data":
			data = bytes.slice(pos + 8, pos + 8 + size)
		pos += 8 + size + (size & 1)
	if format != 1 or bits != 16 or channels <= 0 or data.is_empty():
		return null
	var frames := data.size() / 2 / channels
	var stream := AudioStreamWAV.new()
	if channels == 1:
		stream.format = AudioStreamWAV.FORMAT_16_BITS
		stream.mix_rate = rate
		stream.stereo = false
		stream.data = data
	elif channels == 2:
		stream.format = AudioStreamWAV.FORMAT_16_BITS
		stream.mix_rate = rate
		stream.stereo = true
		stream.data = data
	else:
		return null
	return stream


func _on_progress(done: int, total: int, resource_path: String) -> void:
	emit_signal("download_progress", done, total, resource_path)


func _emit_fail(res: Dictionary) -> Dictionary:
	last_error = res.duplicate()
	if res.has("ok") and not bool(res.ok):
		emit_signal("download_failed", String(res.get("stage", "")), String(res.get("error", "")),
			bool(res.get("retryable", false)), String(res.get("resource_id", "")))
	return res


func _err(stage: String, error: String, retryable: bool) -> Dictionary:
	return {"ok": false, "stage": stage, "error": error, "retryable": retryable}
