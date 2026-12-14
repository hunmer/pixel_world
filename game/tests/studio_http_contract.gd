## studio_http_contract.gd — StudioClient 远程下载与离线列表契约（P2 HTTP 层）。
## 内置 TCPServer 桩服务器：可编程响应、请求路径计数、hold 挂起响应（取消测试）。
## 覆盖：目录读取（成功/拒绝连接/404/坏 JSON/协议版本）、参数预校验（不发请求）、
## 安装成功流、清单身份匹配、坏哈希拒绝、网络失败保留旧安装、取消、缓存复用（blob 零请求）、
## 离线 list_installed 与指定版本 load_installed_chapter、双版本并存。
## 运行：godot --headless --path . --script res://tests/studio_http_contract.gd
extends SceneTree

const CampaignFixture := preload("res://tests/studio_campaign_fixture.gd")

const SERVER_ID := "f47ac10b-58cc-4372-a567-0e02b2c3d479"
const PROJECT_A := "11111111-1111-4111-8111-111111111111"

var _fails: Array[String] = []
var _checks := 0


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	var root_win := get_root()
	var temp_dir := OS.get_temp_dir().path_join("studio-http-%d-%d" % [OS.get_process_id(), Time.get_ticks_usec()])
	var client := StudioClient.new()
	root_win.add_child(client)
	client.configure(temp_dir.path_join("projects"), temp_dir.path_join("cache"))

	var stub := StubServer.new()
	var port := stub.start()
	_expect(port > 0, "桩服务器监听成功")
	if port <= 0:
		_finish()
		return
	var base := "http://127.0.0.1:%d" % port
	process_frame.connect(stub.poll_step)

	var level := CampaignFixture.level_text()
	var t1 := _campaign_text("studio_http_v1")
	var t2 := _campaign_text("studio_http_v2")
	var document: Dictionary = JSON.parse_string(_campaign_text("studio_http_v3"))
	document.opening = {
		"flow": {"id": "opening", "nodes": [{"id": "intro", "kind": "scene", "refId": "intro"}], "edges": []},
		"chapters": [{"chapter_id": "ch0", "speakers": {"a": {"name": "Speaker"}},
			"scenes": [{"id": "intro", "lines": [{"speaker": "a", "text": "序章"}]}]}],
	}
	var t3 := JSON.stringify(document)
	var m1 := _manifest_for(t1, "1")
	var m2 := _manifest_for(t2, "2")
	var m3 := _manifest_for(t3, "3")

	print("phase A")
	# ---- A 组：fetch_catalog ----
	stub.handlers = {"/api/v1/catalog": _json_handler(_catalog_body())}
	var cat: Dictionary = await client.fetch_catalog(base)
	_expect(cat.get("ok", false), "目录读取成功")
	_expect(str(cat.get("server_id", "")) == SERVER_ID, "目录返回服务器 ID")
	_expect(cat.get("catalog", {}).get("projects", []).size() == 2, "目录含两个项目")
	_expect(StudioClient.available_update(cat, SERVER_ID, PROJECT_A, "2").is_empty(), "同版本不提示更新")
	_expect(StudioClient.available_update(cat, SERVER_ID, PROJECT_A, "3").is_empty(), "推荐回滚不自动降级")
	_expect(StudioClient.available_update(cat, "other-server", PROJECT_A, "1").is_empty(), "其他服务器的同名档案不参与更新")

	var dead: Dictionary = await client.fetch_catalog("http://127.0.0.1:1")
	_expect(not dead.get("ok", true), "拒绝连接报错")

	stub.handlers = {"/api/v1/catalog": {code = 404, body = "{}".to_utf8_buffer()}}
	var miss: Dictionary = await client.fetch_catalog(base)
	_expect(not miss.get("ok", true) and str(miss.get("error", "")).find("404") >= 0, "HTTP 404 报错")

	stub.handlers = {"/api/v1/catalog": {code = 200, body = "not json".to_utf8_buffer()}}
	var bad: Dictionary = await client.fetch_catalog(base)
	_expect(not bad.get("ok", true), "坏 JSON 报错")

	var wrong_schema := _catalog_body()
	wrong_schema["schemaVersion"] = 2
	stub.handlers = {"/api/v1/catalog": _json_handler(wrong_schema)}
	var future: Dictionary = await client.fetch_catalog(base)
	_expect(not future.get("ok", true), "未知目录协议版本拒绝")

	print("phase B")
	# ---- B 组：参数预校验（不发任何请求）----
	stub.handlers = {}
	stub.requests.clear()
	var bad_uuid: Dictionary = await client.install_release(base, SERVER_ID, "not-a-uuid", "1")
	_expect(not bad_uuid.get("ok", true), "非 UUID 项目 ID 拒绝")
	var bad_version: Dictionary = await client.install_release(base, SERVER_ID, PROJECT_A, "01")
	_expect(not bad_version.get("ok", true), "带前导零版本号拒绝")
	_expect(stub.requests.is_empty(), "参数预校验不发请求")

	print("phase C")
	# ---- C 组：安装成功流 v1 ----
	var progress := {count = 0, last = ""}
	client.download_progress.connect(func(current: int, total: int, path: String) -> void:
		progress.count += 1
		progress.last = path)
	stub.handlers = {
		"/api/v1/catalog/%s/releases/1/manifest" % PROJECT_A: _json_handler(m1),
		"/api/v1/blobs/%s" % StudioManifest.sha256_hex(t1.to_utf8_buffer()): _json_handler_bytes(t1),
		"/api/v1/blobs/%s" % StudioManifest.sha256_hex(level.to_utf8_buffer()): _json_handler_bytes(level),
	}
	var install1: Dictionary = await client.install_release(base, SERVER_ID, PROJECT_A, "1")
	_expect(install1.get("ok", false), "v1 安装成功：%s" % install1.get("error", ""))
	_expect(install1.get("campaign_document", {}).get("levels", [{}])[0].get("id") == "studio_http_v1", "v1 战役关卡 ID 正确")
	_expect(progress.count == 2 and progress.last == CampaignFixture.LEVEL_PATH, "下载进度信号触发")
	var listed: Dictionary = client.list_installed()
	_expect(listed.get("ok", false) and listed.projects.size() == 1, "离线列表含已装项目")
	_expect(not listed.projects.is_empty() and listed.projects[0].active_version == "1", "离线列表 active 版本")

	print("phase D")
	# ---- D 组：失败拒绝 ----
	var mismatch: Dictionary = m1.duplicate(true)
	mismatch["projectId"] = "22222222-2222-4222-8222-222222222222"
	stub.handlers = {
		"/api/v1/catalog/%s/releases/9/manifest" % PROJECT_A: _json_handler(mismatch),
	}
	var wrong_id: Dictionary = await client.install_release(base, SERVER_ID, PROJECT_A, "9")
	_expect(not wrong_id.get("ok", true) and wrong_id.get("stage", "") == "manifest", "清单身份不符拒绝")

	var corrupt := _campaign_text("corrupted_content")
	var expected := _campaign_text("uncached_content")
	var expected_sha := StudioManifest.sha256_hex(expected.to_utf8_buffer())
	stub.handlers = {
		"/api/v1/catalog/%s/releases/9/manifest" % PROJECT_A: _json_handler(_manifest_for(expected, "9")),
		"/api/v1/blobs/%s" % expected_sha: _json_handler_bytes(corrupt),
	}
	var bad_hash: Dictionary = await client.install_release(base, SERVER_ID, PROJECT_A, "9")
	_expect(not bad_hash.get("ok", true) and bad_hash.get("stage", "") == "download", "坏哈希拒绝")
	_expect(not client.installer.cache.has_blob(expected_sha), "坏哈希不入缓存")
	var still_one: Dictionary = client.list_installed()
	_expect(still_one.projects.size() == 1 and still_one.projects[0].active_version == "1", "失败后登记不变")

	print("phase E")
	# ---- E 组：网络失败保留旧安装 ----
	stub.handlers = {
		"/api/v1/catalog/%s/releases/2/manifest" % PROJECT_A: _json_handler(m2),
		"/api/v1/blobs/%s" % StudioManifest.sha256_hex(t2.to_utf8_buffer()): {code = 404, body = "{}".to_utf8_buffer()},
	}
	var fail_up: Dictionary = await client.install_release(base, SERVER_ID, PROJECT_A, "2")
	_expect(not fail_up.get("ok", true) and fail_up.get("stage", "") == "download", "blob 404 拒绝")
	var after_fail: Dictionary = client.load_installed_chapter(SERVER_ID, PROJECT_A)
	_expect(after_fail.get("ok", false) and after_fail.campaign_document.levels[0].id == "studio_http_v1", "网络失败后旧安装可读")
	_expect(client.installer.active_version(SERVER_ID, PROJECT_A) == "1", "网络失败后 active 不变")

	print("phase F")
	# ---- F 组：取消 ----
	stub.handlers = {
		"/api/v1/catalog/%s/releases/3/manifest" % PROJECT_A: _json_handler(m3),
		"/api/v1/blobs/%s" % StudioManifest.sha256_hex(t3.to_utf8_buffer()): {hold = true},
	}
	var canceller := CancelTimer.new()
	canceller.client = client
	canceller.delay_frames = 5
	root_win.add_child(canceller)
	var cancelled: Dictionary = await client.install_release(base, SERVER_ID, PROJECT_A, "3")
	canceller.queue_free()
	_expect(not cancelled.get("ok", true), "取消后返回失败")
	_expect(str(cancelled.get("error", "")).find("取消") >= 0, "取消错误文案")
	var after_cancel: Dictionary = client.list_installed(SERVER_ID)
	_expect(after_cancel.projects.size() == 1 and after_cancel.projects[0].active_version == "1", "取消后登记不变")

	print("phase G")
	# ---- G 组：缓存复用（blob 零请求）----
	var blob_path := "/api/v1/blobs/%s" % StudioManifest.sha256_hex(t1.to_utf8_buffer())
	stub.handlers = {
		"/api/v1/catalog/%s/releases/1/manifest" % PROJECT_A: _json_handler(m1),
		blob_path: _json_handler_bytes(t1),
	}
	stub.requests.clear()
	var install_again: Dictionary = await client.install_release(base, SERVER_ID, PROJECT_A, "1")
	_expect(install_again.get("ok", false), "重装成功")
	_expect(install_again.get("reused", false), "重装命中已装版本")
	var blob_requests := 0
	for p in stub.requests:
		if p.begins_with("/api/v1/blobs/"):
			blob_requests += 1
	_expect(blob_requests == 0, "缓存复用：blob 零请求")

	print("phase H")
	# ---- H 组：双版本并存与指定版本读取、server 过滤 ----
	client.installer.cache.clear()
	stub.handlers = {
		"/api/v1/catalog/%s/releases/2/manifest" % PROJECT_A: _json_handler(m2),
		blob_path: _json_handler_bytes(t1),
		"/api/v1/blobs/%s" % StudioManifest.sha256_hex(t2.to_utf8_buffer()): _json_handler_bytes(t2),
	}
	stub.requests.clear()
	var install2: Dictionary = await client.install_release(base, SERVER_ID, PROJECT_A, "2", after_fail)
	_expect(install2.get("ok", false) and install2.campaign_document.levels[0].id == "studio_http_v2", "v2 安装成功")
	_expect(stub.requests.filter(func(path: String) -> bool: return path.begins_with("/api/v1/blobs/")) == [
		"/api/v1/blobs/%s" % StudioManifest.sha256_hex(t2.to_utf8_buffer())], "缓存清空后从旧安装复用未变化关卡，只下载新版入口")
	_expect(client.installer.active_version(SERVER_ID, PROJECT_A) == "2", "v2 安装后 active 切换")
	var read1: Dictionary = client.load_installed_chapter(SERVER_ID, PROJECT_A, "1")
	_expect(read1.get("ok", false) and read1.campaign_document.levels[0].id == "studio_http_v1" and read1.version == "1", "指定 v1 读取")
	var read2: Dictionary = client.load_installed_chapter(SERVER_ID, PROJECT_A, "2")
	_expect(read2.get("ok", false) and read2.campaign_document.levels[0].id == "studio_http_v2", "指定 v2 读取")
	var only_server: Dictionary = client.list_installed(SERVER_ID)
	_expect(only_server.projects.size() == 1, "server 过滤命中")
	var none: Dictionary = client.list_installed("00000000-0000-4000-8000-000000000000")
	_expect(none.projects.is_empty(), "未知 server 过滤为空")
	await _test_campaign_startup_update(client, stub, base, temp_dir, m3, t3)

	# ---- 收尾 ----
	process_frame.disconnect(stub.poll_step)
	stub.stop()
	StudioBlobCache.remove_tree(temp_dir)
	root_win.remove_child(client)
	client.queue_free()
	_finish()


func _test_campaign_startup_update(client: StudioClient, stub: StubServer, base: String, temp_dir: String, manifest: Dictionary, campaign_text: String) -> void:
	var session := root.get_node("CampaignSession")
	session.configure_store_dir(temp_dir.path_join("saves"))
	var previous := client.load_installed_chapter(SERVER_ID, PROJECT_A, "2")
	_expect(session.open_installed_campaign(client.installer, previous).get("ok", false), "打开 v2 创建进度")
	var profile: Dictionary = session.create_profile("服务器战役进度")
	_expect(profile.get("ok", false), "创建旧版存档")
	session.leave_studio_campaign()
	var prefs_path := temp_dir.path_join("studio.cfg")
	StudioClient.remember_campaign(prefs_path, previous)
	var prefs := ConfigFile.new()
	prefs.load(prefs_path)
	prefs.set_value("servers", SERVER_ID.sha256_text(), base)
	prefs.save(prefs_path)
	var catalog := _catalog_body()
	catalog.projects[0].recommendedVersion = "3"
	stub.handlers = {
		StudioClient.CATALOG_PATH: _json_handler(catalog),
		StudioClient.MANIFEST_PATH_FMT % [PROJECT_A, "3"]: _json_handler(manifest),
		StudioClient.BLOB_PATH_FMT % StudioManifest.sha256_hex(campaign_text.to_utf8_buffer()): _json_handler_bytes(campaign_text),
	}
	stub.requests.clear()
	var scene := (load("res://scenes/Campaign.tscn") as PackedScene).instantiate()
	scene.set("studio_preferences_path", prefs_path)
	scene.set("studio_installer", client.installer)
	root.add_child(scene)
	var modal: Node
	for frame in 240:
		modal = scene.get_node_or_null("ModalLayer/CampaignModal")
		if modal != null or (frame > 0 and not scene.get("_starting_campaign")):
			break
		await process_frame
	_expect(modal != null and modal.find_child("ModalMessage", true, false).text.contains("v3"), "启动提示新版 v3")
	_expect(stub.requests == [StudioClient.CATALOG_PATH], "确认前只查目录")
	if modal != null:
		modal.call("close", "update")
		for frame in 240:
			if not scene.get("_starting_campaign"):
				break
			await process_frame
		_expect(session.studio_identity() == [SERVER_ID, PROJECT_A, "3"], "确认后启动新版战役")
		_expect(session.get_profile().is_empty() and scene.get("_srpg_screen_id") == "title", "更新后先显示菜单")
		_expect(session.list_profiles()[0].id == profile.profile_id, "新版可读取旧进度")
		_expect(client.installer.installed_versions(SERVER_ID, PROJECT_A) == ["3"] and not DirAccess.dir_exists_absolute(previous.version_dir), "只保留新版登记和文件")
		scene.call("_on_srpg_action", "title.continue", {})
		var dialogue := scene.get_node_or_null("ModalLayer/StoryFlowPreview/PreviewDialogue")
		_expect(dialogue != null, "已安装战役先播放开场对话")
		if dialogue != null:
			dialogue.get_child(0).emit_action("dialogue.advance", {})
			await process_frame
			await process_frame
			_expect(scene.srpg_screen_id() == "worldmap" and session.list_profiles().size() == 1, "开场结束进地图且已读标记不占存档位")
			scene.call("_on_srpg_action", "saves.load", {"profile_id": profile.profile_id})
			_expect(not scene.modal_open(), "重读已完成开场的存档不重复播放")
		scene.call("_on_srpg_action", "title.start", {})
		scene.call("_on_srpg_action", "new_adventure.confirm", {"difficulty": "squire"})
		var start := scene.find_child("Action_confirm", true, false) as Button
		_expect(start != null and start.text == "开始游戏", "锁定难度后显示开始游戏")
		if start != null:
			start.pressed.emit()
			while scene.get("_creating_adventure"):
				await process_frame
			var opening := scene.get_node_or_null("ModalLayer/StoryFlowPreview")
			_expect(opening != null and opening.get("current_step") == "intro" and scene.get("_town") == null, "新游戏从章节首幕开始")
			if opening != null:
				opening.get_node("PreviewDialogue").get_child(0).emit_action("dialogue.advance", {})
				await process_frame
				await process_frame
				_expect(not scene.modal_open() and session.list_profiles().size() == 2, "开场结束后进入新存档")
		prefs.load(prefs_path)
		_expect(prefs.get_value("startup", "campaign", []) == [SERVER_ID, PROJECT_A, "3"], "下次启动选择新版")
	scene.queue_free()
	await process_frame
	session.leave_studio_campaign()
	session.configure_store_dir(session.DEFAULT_STORE_DIR)


func _finish() -> void:
	if _fails.is_empty():
		print("STUDIO_HTTP_CONTRACT_OK checks=%d" % _checks)
		quit(0)
		return
	for f in _fails:
		push_error("STUDIO_HTTP_CONTRACT_FAIL: " + f)
	push_error("STUDIO_HTTP_CONTRACT_FAIL count=%d" % _fails.size())
	quit(1)


func _expect(condition: bool, message: String) -> void:
	_checks += 1
	if not condition:
		_fails.append(message)


func _campaign_text(battle_id: String) -> String:
	return CampaignFixture.entry_text(battle_id)


func _manifest_for(campaign_text: String, version: String) -> Dictionary:
	return {
		schemaVersion = 1,
		projectId = PROJECT_A,
		version = version,
		draftRevision = 5,
		requires = ["battlefield.b2.v1", "builtin.content.v1"],
		entry = {kind = "campaign", path = "campaign/campaign.json"},
		files = [CampaignFixture.file_record(CampaignFixture.ENTRY_PATH, campaign_text),
			CampaignFixture.file_record(CampaignFixture.LEVEL_PATH, CampaignFixture.level_text())],
	}


func _catalog_body() -> Dictionary:
	return {
		schemaVersion = 1,
		serverId = SERVER_ID,
		projects = [
			{id = PROJECT_A, name = "档案 A", recommendedVersion = "2"},
			{id = "33333333-3333-4333-8333-333333333333", name = "档案 B", recommendedVersion = null},
		],
	}


func _json_handler(d: Dictionary) -> Dictionary:
	return {code = 200, body = JSON.stringify(d).to_utf8_buffer()}


func _json_handler_bytes(text: String) -> Dictionary:
	return {code = 200, body = text.to_utf8_buffer()}


## 桩服务器：可编程路由 + 请求计数 + hold 挂起。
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
			print("stub got: ", path)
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


## N 帧后调用 client.cancel() 的辅助节点（await 挂起期间由主循环驱动）。
class CancelTimer:
	extends Node
	var client: Node = null
	var delay_frames := 5


	func _process(_delta: float) -> void:
		delay_frames -= 1
		if delay_frames <= 0:
			set_process(false)
			if client != null:
				client.cancel()
