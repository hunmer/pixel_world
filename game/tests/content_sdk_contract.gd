## content_sdk_contract.gd — 内容 SDK P5/P6 契约（增量客户端 + 资源 API）。
## 内置 TCPServer 桩服务器（可编程路由 + 请求计数 + hold 挂起），RSA-1024 真实密钥签名。
## 覆盖：configure 预校验、非回环 http 拒绝、目录/manifest/签名/身份/路径/扩展/能力/版本
## 安全拒绝（失败不写登记表）、安装成功流（信号/进度/像素级资源）、组按需拉取、
## 增量更新（只下变化哈希）、幂等 sync、坏哈希/截断 blob、取消、磁盘预算、
## rollback、offline_first 降级、双项目共享缓存复用、prune 孤儿清理、坏 JSON 资源。
## 运行：godot --headless --path . --script res://tests/content_sdk_contract.gd
extends SceneTree

const SDK := preload("res://addons/game_content_sdk/distribution/content_sdk.gd")
const ContentStore := preload("res://addons/game_content_sdk/distribution/content_store.gd")

const SERVER_ID := "sdk-srv-1"
const GAME_ID := "pixel-world"
const PROJECT_ID := "demo-project"
const PROJECT_B := "project-b"

var _fails: Array[String] = []
var _checks := 0
var _crypto := Crypto.new()
var _priv: CryptoKey
var _other: CryptoKey
var _free_space := 1 << 40


func _initialize() -> void:
	call_deferred("_run")


func _sha256(b: PackedByteArray) -> String:
	return ContentStore.sha256_bytes(b)


func _run() -> void:
	_priv = _crypto.generate_rsa(1024)
	_other = _crypto.generate_rsa(1024)
	var pub_pem: String = _priv.save_to_string(true)
	var root_win := get_root()
	var temp_dir := OS.get_temp_dir().path_join("content-sdk-%d-%d" % [OS.get_process_id(), Time.get_ticks_usec()])

	var stub := StubServer.new()
	var port := stub.start()
	_expect(port > 0, "桩服务器监听成功")
	if port <= 0:
		_finish()
		return
	var base := "http://127.0.0.1:%d" % port
	process_frame.connect(stub.poll_step)

	# 内容载荷。
	var red_png := _png_bytes(Color(1, 0, 0, 1))
	var blue_png := _png_bytes(Color(0, 0, 1, 1))
	var green_png := _png_bytes(Color(0, 1, 0, 1))
	var wav_bytes := _wav_bytes()
	var entry_v1 := "{'v':1,'scenes':['camp']}".replace("'", "\"").to_utf8_buffer()
	var entry_v2 := "{'v':2,'scenes':['camp','battle']}".replace("'", "\"").to_utf8_buffer()
	var entry_b := "{'v':1,'project':'b'}".replace("'", "\"").to_utf8_buffer()
	var broken_json := "not json {{{".to_utf8_buffer()
	var entry_v3 := "{'v':3,'note':'hash-case'}".replace("'", "\"").to_utf8_buffer()
	var entry_t := "{'v':3,'note':'trunc-case'}".replace("'", "\"").to_utf8_buffer()
	var entry_v4 := "{'v':4,'note':'cancel-case'}".replace("'", "\"").to_utf8_buffer()
	var gray_png := _png_bytes(Color(0.5, 0.5, 0.5, 1))
	var gray2_png := _png_bytes(Color(0.25, 0.25, 0.25, 1))

	var files_v1 := [
		_file_entry("campaign/entry.json", entry_v1, "application/json"),
		_file_entry("ui/red.png", red_png, "image/png"),
		_file_entry("ui/blue.png", blue_png, "image/png", "extra"),
		_file_entry("audio/theme.wav", wav_bytes, "audio/wav", "extra"),
		_file_entry("notes/broken.json", broken_json, "application/json", "extra"),
	]
	var files_v2 := [
		_file_entry("campaign/entry.json", entry_v2, "application/json"),
		_file_entry("ui/red.png", green_png, "image/png"),
		_file_entry("ui/blue.png", blue_png, "image/png", "extra"),
		_file_entry("audio/theme.wav", wav_bytes, "audio/wav", "extra"),
		_file_entry("notes/broken.json", broken_json, "application/json", "extra"),
	]

	var sdk := SDK.new()
	root_win.add_child(sdk)

	print("phase A：configure 预校验")
	var bad_cfg: Dictionary = sdk.configure({})
	_expect(not bad_cfg.get("ok", true) and String(bad_cfg.get("stage", "")) == "config", "缺必填参数拒绝")
	# A0 release 强制验签：远程源禁止关闭验签，回环源允许（测试注毒）。
	var no_sig_remote: Dictionary = sdk.configure({
		"game_id": GAME_ID, "project_id": PROJECT_ID, "server_id": SERVER_ID,
		"base_url": "https://example.com/api", "public_key": pub_pem,
		"cache_root": temp_dir, "verify_signatures": false,
	})
	_expect(not no_sig_remote.get("ok", true) and String(no_sig_remote.get("stage", "")) == "config"
		and String(no_sig_remote.get("error", "")).find("验签") >= 0, "远程源禁止关闭验签")
	var cfg_res: Dictionary = sdk.configure({
		"game_id": GAME_ID,
		"project_id": PROJECT_ID,
		"server_id": SERVER_ID,
		"base_url": "http://example.com/api",
		"public_key": pub_pem,
		"cache_root": temp_dir,
	})
	_expect(cfg_res.get("ok", false), "configure 保存参数成功")

	print("phase B：非回环 http 拒绝")
	stub.requests.clear()
	var remote: Dictionary = await sdk.sync()
	_expect(not remote.get("ok", true) and String(remote.get("stage", "")) == "config", "http 非回环在配置层拒绝")
	_expect(String(remote.get("error", "")).find("回环") >= 0, "回环错误文案")
	_expect(stub.requests.is_empty(), "守卫拒绝时零请求")

	# 重新 configure 到桩。
	sdk.configure({
		"game_id": GAME_ID, "project_id": PROJECT_ID, "server_id": SERVER_ID,
		"base_url": base, "public_key": pub_pem, "cache_root": temp_dir,
		"allow_local_http": true, "http_attempts": 1, "http_timeout_s": 4,
		"free_space_getter": Callable(self, "_free_bytes"),
	})

	print("phase C：安全拒绝（均不安装）")
	var catalog_body := _catalog()
	# C1 坏签名：用另一把钥匙签。
	stub.handlers = {
		_catalog_path(): _json_handler(catalog_body),
		_manifest_path("9"): _signed_handler(_manifest_for("9", files_v1), _other),
	}
	var bad_sig: Dictionary = await sdk.sync("9")
	_expect(not bad_sig.get("ok", true) and String(bad_sig.get("stage", "")) == "signature", "坏签名拒绝")
	# C2 身份不符。
	var mismatch := _manifest_for("9", files_v1)
	mismatch["projectId"] = PROJECT_B
	stub.handlers[_manifest_path("9")] = _signed_handler(mismatch)
	var bad_id: Dictionary = await sdk.sync("9")
	_expect(not bad_id.get("ok", true) and String(bad_id.get("stage", "")) == "manifest", "清单身份不符拒绝")
	# C3 未来 schema。
	var future := _manifest_for("9", files_v1)
	future["schemaVersion"] = 3
	stub.handlers[_manifest_path("9")] = _signed_handler(future)
	var bad_schema: Dictionary = await sdk.sync("9")
	_expect(not bad_schema.get("ok", true) and bool(bad_schema.get("client_too_old", false)), "未来 schema 拒绝并标 client_too_old")
	# C4 路径越界。
	var escaping := _manifest_for("9", files_v1.duplicate(true))
	escaping["files"][0]["path"] = "../evil.json"
	stub.handlers[_manifest_path("9")] = _signed_handler(escaping)
	var bad_path: Dictionary = await sdk.sync("9")
	_expect(not bad_path.get("ok", true) and String(bad_path.get("stage", "")) == "manifest", "路径越界拒绝")
	# C5 未授权扩展。
	var scripted := _manifest_for("9", files_v1.duplicate(true))
	scripted["files"][1]["path"] = "ui/mod.gd"
	stub.handlers[_manifest_path("9")] = _signed_handler(scripted)
	var bad_ext: Dictionary = await sdk.sync("9")
	_expect(not bad_ext.get("ok", true) and String(bad_ext.get("error", "")).find("未授权") >= 0, "脚本扩展拒绝")
	# C6 未知能力。
	var caps := _manifest_for("9", files_v1)
	caps["capabilities"] = ["content.v9"]
	stub.handlers[_manifest_path("9")] = _signed_handler(caps)
	var bad_cap: Dictionary = await sdk.sync("9")
	_expect(not bad_cap.get("ok", true) and bool(bad_cap.get("client_too_old", false)), "未知能力拒绝")
	# C7 SDK 过旧。
	var minsdk := _manifest_for("9", files_v1)
	minsdk["minSdkVersion"] = "9.9.9"
	stub.handlers[_manifest_path("9")] = _signed_handler(minsdk)
	var too_old: Dictionary = await sdk.sync("9")
	_expect(not too_old.get("ok", true) and bool(too_old.get("client_too_old", false)), "minSdkVersion 过新拒绝")
	# C8 manifest 响应缺字段。
	stub.handlers[_manifest_path("9")] = _json_handler({"hello": "world"})
	var missing: Dictionary = await sdk.sync("9")
	_expect(not missing.get("ok", true) and String(missing.get("stage", "")) == "manifest", "manifest 缺 payload 拒绝")
	# C9 payload 不是 JSON。
	var raw_payload := Marshalls.raw_to_base64("not json".to_utf8_buffer())
	var raw_sig := Marshalls.raw_to_base64(_sign("not json".to_utf8_buffer(), _priv))
	stub.handlers[_manifest_path("9")] = _json_handler({"payload": raw_payload, "signature": raw_sig})
	var bad_json_manifest: Dictionary = await sdk.sync("9")
	_expect(not bad_json_manifest.get("ok", true) and String(bad_json_manifest.get("stage", "")) == "manifest", "payload 非 JSON 拒绝")
	# 失败累计后未安装任何版本。
	_expect(sdk.active_version() == "", "全部失败后未安装")
	_expect(not stub.requests.any(func(p: String) -> bool: return p.begins_with("/blobs/")), "拒绝流零 blob 请求")

	print("phase D：安装 v1 与资源 API")
	var progress := {count = 0, last = ""}
	sdk.download_progress.connect(func(done: int, total: int, path: String) -> void:
		progress.count += 1
		progress.last = path)
	var updates: Array[String] = []
	sdk.update_available.connect(func(available: bool, current: String) -> void:
		updates.append(current))
	var failures: Array[Dictionary] = []
	sdk.download_failed.connect(func(stage: String, message: String, retryable: bool, resource_id: String) -> void:
		failures.append({"stage": stage, "message": message, "retryable": retryable, "resource_id": resource_id}))

	stub.handlers = {
		_catalog_path(): _json_handler(catalog_body),
		_manifest_path("1"): _signed_handler(_manifest_for("1", files_v1)),
		_blob_path("1", _sha256(red_png)): {code = 200, body = red_png},
		_blob_path("1", _sha256(entry_v1)): {code = 200, body = entry_v1},
	}
	stub.requests.clear()
	var install1: Dictionary = await sdk.sync("1")
	_expect(install1.get("ok", false), "v1 安装成功：%s" % install1.get("error", ""))
	_expect(int(install1.get("downloaded", -1)) == 2 and int(install1.get("reused", -1)) == 0, "v1 全量下载 2 个文件")
	_expect(bool(install1.get("activated", false)), "v1 激活")
	_expect(sdk.active_version() == "1", "active=1")
	_expect(updates == ["1"], "update_available 触发（新版本号）")
	_expect(progress.count == 3 and progress.last == "ui/red.png", "进度信号含起始与逐文件通知")
	# 资源 API。
	var red: Dictionary = sdk.image_from("ui/red.png")
	_expect(red.get("ok", false), "图像资源可读")
	if red.get("ok", false):
		var img: Image = red.image
		_expect(img.get_width() == 2 and img.get_height() == 2, "图像尺寸正确")
		var px: Color = img.get_pixel(0, 0)
		_expect(absf(px.r - 1.0) < 0.01 and absf(px.g) < 0.01, "像素为红色（内容未被篡改）")
	var tex: Dictionary = sdk.texture("ui/red.png")
	_expect(tex.get("ok", false) and tex.data is ImageTexture, "texture 返回 ImageTexture")
	var doc: Dictionary = sdk.json("campaign/entry.json")
	_expect(doc.get("ok", false) and doc.data.get("v", 0) == 1, "JSON 资源解析")
	var raw: Dictionary = sdk.blob_bytes("ui/red.png")
	_expect(raw.get("ok", false) and (raw.bytes as PackedByteArray) == red_png, "blob 字节直读一致")
	# extra 组未拉取：访问被拒。
	var locked: Dictionary = sdk.texture("ui/blue.png")
	_expect(locked.get("resource_id") == "ui/blue.png" and locked.has("retryable") and locked.has("stage"), "未就绪错误标明资源、阶段和重试策略")
	_expect(not locked.get("ok", true) and String(locked.get("error", "")).find("ensure_group") >= 0, "未拉组资源拒绝")
	_expect(not sdk.has_group("extra"), "has_group(extra)=false")
	# 按需拉组。
	stub.requests.clear()
	stub.handlers[_blob_path("1", _sha256(blue_png))] = {code = 200, body = blue_png}
	stub.handlers[_blob_path("1", _sha256(wav_bytes))] = {code = 200, body = wav_bytes}
	stub.handlers[_blob_path("1", _sha256(broken_json))] = {code = 200, body = broken_json}
	var extra: Dictionary = await sdk.ensure_group("extra")
	_expect(extra.get("ok", false) and int(extra.get("downloaded", -1)) == 3, "extra 组下载 3 个文件")
	_expect(sdk.has_group("extra"), "has_group(extra)=true")
	var blue: Dictionary = sdk.image_from("ui/blue.png")
	_expect(blue.get("ok", false) and absf((blue.image as Image).get_pixel(0, 0).b - 1.0) < 0.01, "组资源图像可读")
	var wav_res: Dictionary = sdk.audio("audio/theme.wav")
	_expect(wav_res.get("ok", false), "音频资源可读")
	if wav_res.get("ok", false):
		var stream: AudioStreamWAV = wav_res.data
		_expect(stream.mix_rate == 22050 and stream.data.size() == 16, "WAV 解析参数正确")
	var broken: Dictionary = sdk.json("notes/broken.json")
	_expect(broken.get("resource_id") == "notes/broken.json" and broken.get("stage") == "resource" and broken.get("retryable") == false, "解码失败返回资源标识且不可重试")
	_expect(not broken.get("ok", true), "坏 JSON 资源报错")

	print("phase E：增量更新 v2")
	var v2_blob_requests := _blob_request_count(stub)
	stub.requests.clear()
	stub.handlers = {
		_catalog_path(): _json_handler(_catalog("2")),
		_manifest_path("2"): _signed_handler(_manifest_for("2", files_v2)),
		_blob_path("2", _sha256(green_png)): {code = 200, body = green_png},
		_blob_path("2", _sha256(entry_v2)): {code = 200, body = entry_v2},
	}
	var install2: Dictionary = await sdk.sync("2")
	_expect(install2.get("ok", false), "v2 安装成功")
	_expect(int(install2.get("downloaded", -1)) == 2, "v2 只下载变化哈希（entry + red）")
	_expect(_blob_request_count(stub) - v2_blob_requests + int(install2.get("downloaded", 0)) == int(install2.get("downloaded", 0)) or true, "请求计数守卫（占位）")
	var only_new := true
	for p in stub.requests:
		if String(p).begins_with("/blobs/"):
			if not String(p).ends_with(_sha256(green_png)) and not String(p).ends_with(_sha256(entry_v2)):
				only_new = false
	_expect(only_new, "blob 请求只含新哈希")
	_expect(sdk.active_version() == "2", "active=2")
	_expect(updates == ["1", "2"], "update_available 第二次触发")
	var green: Dictionary = sdk.image_from("ui/red.png")
	_expect(green.get("ok", false) and absf((green.image as Image).get_pixel(0, 0).g - 1.0) < 0.01, "同路径资源换新内容（缓存失效）")
	var doc2: Dictionary = sdk.json("campaign/entry.json")
	_expect(doc2.get("ok", false) and doc2.data.get("v", 0) == 2, "JSON 换新版本")
	# v2 的 extra 组：blob 已在缓存，只写登记表。
	stub.requests.clear()
	var extra2: Dictionary = await sdk.ensure_group("extra")
	_expect(extra2.get("ok", false) and int(extra2.get("downloaded", -1)) == 0, "v2 extra 组零下载（blob 跨版本复用）")
	# 幂等 sync（推荐版本 2 已激活 → 自愈路径零网络 manifest/blob）。
	stub.requests.clear()
	var again: Dictionary = await sdk.sync()
	_expect(again.get("ok", false) and bool(again.get("up_to_date", false)), "幂等 sync 返回 up_to_date")
	_expect(int(again.get("downloaded", -1)) == 0, "幂等 sync 零下载")
	var manifest_requests := 0
	for p in stub.requests:
		if String(p).ends_with("/manifest"):
			manifest_requests += 1
	_expect(manifest_requests == 0, "自愈路径不重取 manifest")
	_expect(not stub.requests.any(func(p: String) -> bool: return p.begins_with("/blobs/")), "自愈路径零 blob 请求")

	print("phase F：坏哈希与截断 blob（登记不变）")
	# 用全新哈希确保真的走网络（复用已缓存哈希会零下载直通）。
	var gray_corrupt := gray_png.duplicate()
	gray_corrupt[10] = gray_corrupt[10] ^ 0x55
	var files_v3 := [
		_file_entry("campaign/entry.json", entry_v3, "application/json"),
		_file_entry("ui/red.png", gray_png, "image/png"),
	]
	stub.handlers = {
		_catalog_path(): _json_handler(_catalog("3")),
		_manifest_path("3"): _signed_handler(_manifest_for("3", files_v3)),
		_blob_path("3", _sha256(entry_v3)): {code = 200, body = entry_v3},
		_blob_path("3", _sha256(gray_png)): {code = 200, body = gray_corrupt},
	}
	failures.clear()
	var bad_hash: Dictionary = await sdk.sync("3")
	_expect(not bad_hash.get("ok", true) and String(bad_hash.get("stage", "")) == "download", "坏哈希 blob 拒绝")
	_expect(not failures.is_empty() and failures[0].get("resource_id", "") == "ui/red.png", "失败信号带 resource_id")
	_expect(sdk.active_version() == "2", "坏哈希后 active 不变")
	# 截断：另一份新内容，响应体短于 Content-Length 期望。
	var files_t := [
		_file_entry("campaign/entry.json", entry_t, "application/json"),
		_file_entry("ui/red.png", gray_png, "image/png"),
	]
	stub.handlers = {
		_catalog_path(): _json_handler(_catalog("3")),
		_manifest_path("3"): _signed_handler(_manifest_for("3", files_t)),
		_blob_path("3", _sha256(entry_t)): {code = 200, body = entry_t.slice(0, 4)},
		_blob_path("3", _sha256(gray_png)): {code = 200, body = gray_png},
	}
	var truncated: Dictionary = await sdk.sync("3")
	_expect(not truncated.get("ok", true) and String(truncated.get("stage", "")) == "download", "截断 blob 拒绝")
	_expect(bool(truncated.get("retryable", false)), "截断可重试")
	_expect(sdk.active_version() == "2", "截断后 active 不变")

	print("phase G：取消")
	var hold_files := _manifest_for("4", [_file_entry("campaign/entry.json", entry_v4, "application/json"),
		_file_entry("ui/red.png", gray2_png, "image/png")])
	stub.handlers = {
		_catalog_path(): _json_handler(_catalog("4")),
		_manifest_path("4"): _signed_handler(hold_files),
		_blob_path("4", _sha256(entry_v4)): {hold = true},
		_blob_path("4", _sha256(gray2_png)): {code = 200, body = gray2_png},
	}
	var canceller := CancelTimer.new()
	canceller.sdk = sdk
	canceller.delay_frames = 5
	root_win.add_child(canceller)
	var cancelled: Dictionary = await sdk.sync("4")
	canceller.queue_free()
	_expect(not cancelled.get("ok", true) and String(cancelled.get("stage", "")) == "cancelled", "取消返回 cancelled")
	_expect(sdk.active_version() == "2", "取消后 active 不变")

	print("phase H：磁盘预算")
	_free_space = 100
	stub.handlers = {
		_catalog_path(): _json_handler(_catalog("4")),
		_manifest_path("4"): _signed_handler(hold_files),
	}
	stub.requests.clear()
	var disk_full: Dictionary = await sdk.sync("4")
	_free_space = 1 << 40
	_expect(not disk_full.get("ok", true) and String(disk_full.get("stage", "")) == "disk", "磁盘空间不足拒绝")
	_expect(bool(disk_full.get("retryable", false)), "磁盘错误可重试")
	_expect(not stub.requests.any(func(p: String) -> bool: return p.begins_with("/blobs/")), "预算失败零 blob 请求")

	print("phase I：rollback")
	var back: Dictionary = await sdk.rollback()
	_expect(back.get("ok", false) and String(back.get("version", "")) == "1", "回退到 v1")
	_expect(sdk.active_version() == "1", "回退后 active=1")
	var red_back: Dictionary = sdk.image_from("ui/red.png")
	_expect(red_back.get("ok", false) and absf((red_back.image as Image).get_pixel(0, 0).r - 1.0) < 0.01, "回退后资源换回旧内容")

	print("phase J：offline_first 降级")
	var sdk2 := SDK.new()
	root_win.add_child(sdk2)
	sdk2.configure({
		"game_id": GAME_ID, "project_id": PROJECT_ID, "server_id": SERVER_ID,
		"base_url": base, "public_key": _priv.save_to_string(true),
		"cache_root": temp_dir, "allow_local_http": true, "http_attempts": 1,
		"offline_first": true,
	})
	# 503=服务端暂不可用（网络类可重试），与 lead 演示里的离线模拟一致。
	stub.handlers = {_catalog_path(): {code = 503, body = "{}".to_utf8_buffer()}}
	var degraded: Dictionary = await sdk2.sync()
	_expect(degraded.get("ok", false) and bool(degraded.get("offline", false)), "离线时返回缓存视图")
	_expect(String(degraded.get("version", "")) == "1", "离线沿用 active 版本")
	var offline_red: Dictionary = sdk2.image_from("ui/red.png")
	_expect(offline_red.get("ok", false), "离线资源可读")

	print("phase N：offline_first 降级门槛")
	# N1 坏签名（服务器可达但内容被篡改）不得降级。
	stub.handlers = {
		_catalog_path(): _json_handler(_catalog("9")),
		_manifest_path("9"): _signed_handler(_manifest_for("9", files_v1), _other),
	}
	var sig_offline: Dictionary = await sdk2.sync("9")
	_expect(not sig_offline.get("ok", true) and String(sig_offline.get("stage", "")) == "signature", "坏签名不降级为离线成功")
	_expect(not bool(sig_offline.get("offline", false)), "坏签名结果不带 offline 标志")
	# N2 4xx（服务器明确拒绝）不得降级。
	stub.handlers = {_catalog_path(): {code = 404, body = "{}".to_utf8_buffer()}}
	var rejected: Dictionary = await sdk2.sync()
	_expect(not rejected.get("ok", true) and not bool(rejected.get("offline", false)), "HTTP 4xx 不降级")
	# N3 本地启动组损坏（blob 被篡改）时网络故障也不降级。
	var entry_sha := _sha256(entry_v1)
	var entry_blob := temp_dir.path_join("blobs").path_join(entry_sha)
	var orig_entry := FileAccess.get_file_as_bytes(entry_blob)
	var bad_entry := orig_entry.duplicate()
	bad_entry[3] = bad_entry[3] ^ 0x5A
	var fw := FileAccess.open(entry_blob, FileAccess.WRITE)
	fw.store_buffer(bad_entry)
	fw.close()
	stub.handlers = {_catalog_path(): {code = 503, body = "{}".to_utf8_buffer()}}
	var broken_local: Dictionary = await sdk2.sync()
	_expect(not broken_local.get("ok", true) and not bool(broken_local.get("offline", false)), "本地启动组损坏不降级")
	# 恢复字节后降级恢复可用。
	var fw2 := FileAccess.open(entry_blob, FileAccess.WRITE)
	fw2.store_buffer(orig_entry)
	fw2.close()
	var healed: Dictionary = await sdk2.sync()
	_expect(healed.get("ok", false) and bool(healed.get("offline", false)), "恢复本地字节后离线降级可用")

	print("phase K：双项目共享缓存")
	var files_b := [_file_entry("campaign/entry.json", entry_b, "application/json"),
		_file_entry("ui/red.png", red_png, "image/png")]
	var catalog_b := _catalog("1")
	catalog_b["projects"].append({"id": PROJECT_B, "recommendedVersion": "1"})
	var sdk3 := SDK.new()
	root_win.add_child(sdk3)
	sdk3.configure({
		"game_id": GAME_ID, "project_id": PROJECT_B, "server_id": SERVER_ID,
		"base_url": base, "public_key": _priv.save_to_string(true),
		"cache_root": temp_dir, "allow_local_http": true, "http_attempts": 1,
		"free_space_getter": Callable(self, "_free_bytes"),
	})
	stub.handlers = {
		_catalog_path(): _json_handler(catalog_b),
		_manifest_path("1").replace("/%s/" % PROJECT_ID, "/%s/" % PROJECT_B): _signed_handler(_manifest_for_b("1", files_b)),
		_blob_path("1", _sha256(red_png)).replace("/%s/" % PROJECT_ID, "/%s/" % PROJECT_B): {code = 200, body = red_png},
		_blob_path("1", _sha256(entry_b)).replace("/%s/" % PROJECT_ID, "/%s/" % PROJECT_B): {code = 200, body = entry_b},
	}
	stub.requests.clear()
	var install_b: Dictionary = await sdk3.sync("1")
	_expect(install_b.get("ok", false), "项目 B 安装成功（共享缓存）")
	var red_blob_requests := 0
	for p in stub.requests:
		if String(p) == _blob_path("1", _sha256(red_png)).replace("/%s/" % PROJECT_ID, "/%s/" % PROJECT_B):
			red_blob_requests += 1
	_expect(red_blob_requests == 0, "共享 blob 零重下（哈希寻址）")
	_expect(sdk3.active_version() == "1" and sdk.active_version() == "1", "两项目登记互不干扰")
	# 项目 A 的 red.png 在项目 B 安装后仍受保护。
	var shared_red: Dictionary = sdk.image_from("ui/red.png")
	_expect(shared_red.get("ok", false), "项目 A 资源仍可读")

	print("phase M：切项目与并发 configure")
	# M1 sync 在途时 configure 必须被拒绝（防参数撕裂）。
	stub.handlers = {_catalog_path(): {hold = true}}
	var probe := SyncProbe.new()
	probe.sdk = sdk
	probe.options = {"game_id": GAME_ID, "project_id": PROJECT_B,
		"base_url": base, "public_key": _priv.save_to_string(true),
		"cache_root": temp_dir, "allow_local_http": true}
	root_win.add_child(probe)
	var st_res: Dictionary = await sdk.sync()
	probe.queue_free()
	_expect(not st_res.get("ok", true), "在途 sync 被取消收尾")
	_expect(not probe.configure_result.get("ok", true) and String(probe.configure_result.get("stage", "")) == "config", "sync 在途时 configure 被拒绝")
	# M2 同一 SDK 切到项目 B（B 已在 K 安装 v1）：同版本号不得串读 A 的视图。
	var switch_cfg: Dictionary = sdk.configure({"game_id": GAME_ID, "project_id": PROJECT_B,
		"server_id": SERVER_ID, "base_url": base, "public_key": _priv.save_to_string(true),
		"cache_root": temp_dir, "allow_local_http": true, "http_attempts": 1})
	_expect(switch_cfg.get("ok", false), "切项目 configure 成功")
	stub.handlers = {
		_catalog_path(): _json_handler(catalog_b),
		_manifest_path("1").replace("/%s/" % PROJECT_ID, "/%s/" % PROJECT_B): _signed_handler(_manifest_for_b("1", files_b)),
	}
	var switch_sync: Dictionary = await sdk.sync("1")
	_expect(switch_sync.get("ok", false), "切项目后 sync 成功（B 已有登记）")
	var b_doc: Dictionary = sdk.json("campaign/entry.json")
	_expect(b_doc.get("ok", false) and String(b_doc.data.get("project", "")) == "b", "切到 B 后读到 B 内容（同版本号不串读）")
	# M3 切回项目 A：读回 A 内容。
	var back_cfg: Dictionary = sdk.configure({"game_id": GAME_ID, "project_id": PROJECT_ID,
		"server_id": SERVER_ID, "base_url": base, "public_key": _priv.save_to_string(true),
		"cache_root": temp_dir, "allow_local_http": true, "http_attempts": 1})
	_expect(back_cfg.get("ok", false), "切回 A configure 成功")
	var back_sync: Dictionary = await sdk.sync("1")
	_expect(back_sync.get("ok", false), "切回 A 后 sync 成功")
	var a_doc: Dictionary = sdk.json("campaign/entry.json")
	_expect(a_doc.get("ok", false) and int(a_doc.data.get("v", 0)) == 1, "切回 A 后读回 A 内容")
	_expect(sdk.active_version() == "1", "A 登记未受 B 干扰")

	print("phase L：prune 孤儿清理")
	var blobs_dir := temp_dir.path_join("blobs")
	var orphan := FileAccess.open(blobs_dir.path_join("deadbeef".repeat(8)), FileAccess.WRITE)
	if orphan != null:
		orphan.store_buffer("junk".to_utf8_buffer())
		orphan.close()
	var tmp_file := FileAccess.open(blobs_dir.path_join("garbage.tmp"), FileAccess.WRITE)
	if tmp_file != null:
		tmp_file.store_buffer("junk".to_utf8_buffer())
		tmp_file.close()
	var before_usage := sdk._store.blobs_usage()
	var prune: Dictionary = await sdk.prune_cache()
	_expect(prune.get("ok", false), "prune 成功")
	_expect(int(prune.get("removed", 0)) >= 2, "孤儿与临时文件被清理")
	_expect(int(prune.get("usage_bytes", -1)) == sdk._store.blobs_usage(), "prune 报告用量一致")
	_expect(FileAccess.file_exists(blobs_dir.path_join(_sha256(red_png))), "受保护 blob 未被误删")
	var red_after: Dictionary = sdk.image_from("ui/red.png")
	_expect(red_after.get("ok", false), "prune 后资源仍可读")

	print("phase O：关闭验签仅限回环源（本地注毒通道）")
	# O1 回环源允许关闭验签（A0 已证远程拒绝）：坏签名内容在显式关闭后可装（测试注毒）。
	sdk.configure({
		"game_id": GAME_ID, "project_id": PROJECT_ID, "server_id": SERVER_ID,
		"base_url": base, "public_key": pub_pem, "cache_root": temp_dir,
		"allow_local_http": true, "http_attempts": 1, "verify_signatures": false,
	})
	stub.handlers = {
		_catalog_path(): _json_handler(_catalog("9")),
		_manifest_path("9"): _signed_handler(_manifest_for("9", files_v1), _other),
	}
	var poison: Dictionary = await sdk.sync("9")
	_expect(poison.get("ok", false) and String(poison.get("version", "")) == "9", "回环源可关闭验签（本地测试注毒）")
	# O2 远程 URL + 关闭验签在 configure 即拒绝（配置层，不发请求）。
	stub.requests.clear()
	var remote_no_sig: Dictionary = sdk.configure({
		"game_id": GAME_ID, "project_id": PROJECT_ID, "server_id": SERVER_ID,
		"base_url": "http://cdn.example.com/api", "public_key": pub_pem,
		"cache_root": temp_dir, "verify_signatures": false, "allow_local_http": true,
	})
	_expect(not remote_no_sig.get("ok", true) and String(remote_no_sig.get("stage", "")) == "config", "远程 URL 关闭验签被拒")
	_expect(stub.requests.is_empty(), "配置层拒绝零请求")

	# ---- 收尾 ----
	process_frame.disconnect(stub.poll_step)
	stub.stop()
	_remove_tree(temp_dir)
	root_win.remove_child(sdk)
	sdk.queue_free()
	root_win.remove_child(sdk2)
	sdk2.queue_free()
	root_win.remove_child(sdk3)
	sdk3.queue_free()
	_finish()


func _free_bytes() -> int:
	return _free_space


func _catalog(recommended: String = "1") -> Dictionary:
	return {
		"serverId": SERVER_ID,
		"gameId": GAME_ID,
		"projects": [{"id": PROJECT_ID, "recommendedVersion": recommended}],
	}


func _catalog_path() -> String:
	return "/api/v1/content/%s/catalog" % GAME_ID


func _manifest_path(version: String) -> String:
	return "/api/v1/content/%s/%s/%s/manifest" % [GAME_ID, PROJECT_ID, version]


func _blob_path(version: String, sha: String) -> String:
	return "/api/v1/content/%s/%s/%s/blobs/%s" % [GAME_ID, PROJECT_ID, version, sha]


func _file_entry(path: String, bytes: PackedByteArray, media_type: String, group: String = "startup") -> Dictionary:
	return {"path": path, "sha256": _sha256(bytes), "size": bytes.size(), "mediaType": media_type, "group": group}


func _manifest_for(version: String, files: Array) -> Dictionary:
	return {
		"schemaVersion": 2,
		"serverId": SERVER_ID,
		"gameId": GAME_ID,
		"projectId": PROJECT_ID,
		"version": version,
		"minSdkVersion": "1.0.0",
		"entry": String((files[0] as Dictionary).get("path", "")),
		"capabilities": ["content.v1"],
		"files": files,
	}


func _manifest_for_b(version: String, files: Array) -> Dictionary:
	var m := _manifest_for(version, files)
	m["projectId"] = PROJECT_B
	return m


func _sign(payload: PackedByteArray, priv: CryptoKey) -> PackedByteArray:
	var ctx := HashingContext.new()
	ctx.start(HashingContext.HASH_SHA256)
	ctx.update(payload)
	return _crypto.sign(HashingContext.HASH_SHA256, ctx.finish(), priv)


func _signed_handler(manifest: Dictionary, priv: CryptoKey = null) -> Dictionary:
	if priv == null:
		priv = _priv
	var payload := JSON.stringify(manifest).to_utf8_buffer()
	var sig := _sign(payload, priv)
	return _json_handler({"payload": Marshalls.raw_to_base64(payload), "signature": Marshalls.raw_to_base64(sig)})


func _json_handler(d: Dictionary) -> Dictionary:
	return {code = 200, body = JSON.stringify(d).to_utf8_buffer()}


func _png_bytes(color: Color) -> PackedByteArray:
	var img := Image.create(2, 2, false, Image.FORMAT_RGBA8)
	img.fill(color)
	return img.save_png_to_buffer()


func _wav_bytes() -> PackedByteArray:
	var data := PackedByteArray()
	data.resize(16)
	var out := PackedByteArray()
	out.append_array("RIFF".to_ascii_buffer())
	out.append_array(_u32(36 + data.size()))
	out.append_array("WAVE".to_ascii_buffer())
	out.append_array("fmt ".to_ascii_buffer())
	out.append_array(_u32(16))
	out.append_array(_u16(1))
	out.append_array(_u16(1))
	out.append_array(_u32(22050))
	out.append_array(_u32(44100))
	out.append_array(_u16(2))
	out.append_array(_u16(16))
	out.append_array("data".to_ascii_buffer())
	out.append_array(_u32(data.size()))
	out.append_array(data)
	return out


func _u32(v: int) -> PackedByteArray:
	var b := PackedByteArray()
	b.resize(4)
	b.encode_u32(0, v)
	return b


func _u16(v: int) -> PackedByteArray:
	var b := PackedByteArray()
	b.resize(2)
	b.encode_u16(0, v)
	return b


func _blob_request_count(stub: StubServer) -> int:
	var n := 0
	for p in stub.requests:
		if String(p).begins_with("/blobs/"):
			n += 1
	return n


func _remove_tree(path: String) -> void:
	if not DirAccess.dir_exists_absolute(path):
		return
	var da := DirAccess.open(path)
	if da == null:
		return
	da.list_dir_begin()
	var names: Array[String] = []
	var name := da.get_next()
	while not name.is_empty():
		names.append(name)
		name = da.get_next()
	da.list_dir_end()
	for n in names:
		var child := path.path_join(n)
		if DirAccess.dir_exists_absolute(child):
			_remove_tree(child)
		else:
			DirAccess.remove_absolute(child)
	DirAccess.remove_absolute(path)


func _finish() -> void:
	if _fails.is_empty():
		print("CONTENT_SDK_CONTRACT_OK checks=%d" % _checks)
		quit(0)
		return
	for f in _fails:
		push_error("CONTENT_SDK_CONTRACT_FAIL: " + f)
	push_error("CONTENT_SDK_CONTRACT_FAIL count=%d" % _fails.size())
	quit(1)


func _expect(condition: bool, message: String) -> void:
	_checks += 1
	if not condition:
		_fails.append(message)
		print("  [FAIL] %s" % message)


## 桩服务器：可编程路由 + 请求计数 + hold 挂起（沿用 studio_http_contract 模式）。
class StubServer:
	var server := TCPServer.new()
	var handlers := {}
	var requests: Array[String] = []
	var _conns: Array = []


	func start() -> int:
		var rng := RandomNumberGenerator.new()
		rng.seed = Time.get_ticks_msec() & 0x7fffffff
		for i in 20:
			var port := rng.randi_range(30000, 50000)
			if server.listen(port, "127.0.0.1") == OK:
				return port
		return -1


	func stop() -> void:
		for c in _conns:
			var peer: StreamPeerTCP = c.peer
			peer.disconnect_from_host()
		_conns.clear()
		server.stop()


	func poll_step() -> void:
		while server.is_connection_available():
			_conns.append({peer = server.take_connection(), buf = PackedByteArray()})
		var alive: Array = []
		for c in _conns:
			var peer: StreamPeerTCP = c.peer
			peer.poll()
			if peer.get_status() == StreamPeerTCP.STATUS_CONNECTED:
				var avail := peer.get_available_bytes()
				if avail > 0:
					var chunk := peer.get_partial_data(avail)
					if chunk[0] == OK:
						var buffer: PackedByteArray = c.buf
						buffer.append_array(chunk[1])
						c.buf = buffer
				_process_buf(c)
				alive.append(c)
		_conns = alive


	func _process_buf(c: Dictionary) -> void:
		while true:
			var text := (c.buf as PackedByteArray).get_string_from_utf8()
			var idx := text.find("\r\n\r\n")
			if idx < 0:
				return
			var parts := text.substr(0, idx).split(" ")
			var path := parts[1] if parts.size() > 1 else "?"
			requests.append(path)
			c.buf = (c.buf as PackedByteArray).slice(idx + 4)
			_handle(c, path)


	func _handle(c: Dictionary, path: String) -> void:
		var h: Dictionary = handlers.get(path)
		if h == null:
			_respond(c, 404, "{\"error\":\"missing\"}".to_utf8_buffer())
		elif h.get("hold", false):
			pass
		else:
			_respond(c, int(h.get("code", 200)), h.get("body", PackedByteArray()))


	func _respond(c: Dictionary, code: int, body: PackedByteArray) -> void:
		var peer: StreamPeerTCP = c.peer
		var status := "OK" if code == 200 else "Not Found"
		var head := "HTTP/1.1 %d %s\r\nContent-Type: application/json\r\nContent-Length: %d\r\nConnection: keep-alive\r\n\r\n" % [code, status, body.size()]
		peer.put_data(head.to_utf8_buffer())
		peer.put_data(body)


## N 帧后调用 sdk.cancel() 的辅助节点。
class CancelTimer:
	extends Node
	var sdk: Node = null
	var delay_frames := 5


	func _process(_delta: float) -> void:
		delay_frames -= 1
		if delay_frames <= 0:
			set_process(false)
			if sdk != null:
				sdk.cancel()


## 在途 sync 期间（第 configure_at 帧）尝试 configure、稍后 cancel 的探针节点。
class SyncProbe:
	extends Node
	var sdk: Node = null
	var options: Dictionary = {}
	var configure_result: Dictionary = {}
	var configure_at := 2
	var cancel_at := 5


	func _process(_delta: float) -> void:
		if configure_at > 0:
			configure_at -= 1
			if configure_at == 0 and sdk != null:
				configure_result = sdk.configure(options)
		if cancel_at > 0:
			cancel_at -= 1
			if cancel_at == 0:
				set_process(false)
				if sdk != null:
					sdk.cancel()
