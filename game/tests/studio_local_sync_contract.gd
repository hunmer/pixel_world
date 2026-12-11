## studio_local_sync_contract.gd — 工作室本地同步契约（磁盘原位读取，无安装副本）。
## 覆盖：根目录解析（默认/环境变量/地址路径判别） / catalog 固定档案置顶 /
##   battlefield+campaign 发布产物原位校验与解析（复用安装器入口管线） /
##   扁平 blob 哈希核对与篡改拒绝 / 素材根注入（studio_blob_root 原位 + 烘焙目录） /
##   战役关卡惰性加载 / 运行时适配器扁平 blob 解码（原样、不复制内容） /
##   live 实时视图优先读取（普通保存不发布即可见，live 消失回退推荐版本；
##   live 字节自包含私有库，素材根随之切到 live 目录）。
## 运行：godot --headless --path game --script res://tests/studio_local_sync_contract.gd
extends SceneTree

const ManifestScript := preload("res://scripts/studio/studio_manifest.gd")
const LocalSyncScript := preload("res://scripts/studio/studio_local_sync.gd")
const AdapterScript := preload("res://scripts/assets/user_asset_visual_adapter.gd")
const CacheScript := preload("res://scripts/studio/studio_blob_cache.gd")
const ArchivePaths := preload("res://scripts/studio/archive_paths.gd")
const Resolver := preload("res://scripts/studio/seed_content_resolver.gd")

const TMP := "res://.tmp/studio_local_sync_contract_tmp"
const PID := "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"
const OTHER_PID := "99999999-8888-7777-6666-555555555555"
const SHEET := "res://game-archive/server/seed/content/buildings/medieval_watchtower/sheet.png"
const WATCHTOWER_ID := "medieval_watchtower_3a44869debc9"
const WATCHTOWER_SHA := "3a44869debc92e0d7bbdd3811320e1500611cb549021b355ca9eeee60cb5a377"

var _checks := 0
var _fails: Array[String] = []
var _root := ""


func _initialize() -> void:
	call_deferred("_run_and_quit")


func _run_and_quit() -> void:
	_setup()
	_run()
	await _test_fixed_project_campaign_entry()
	_teardown()
	if _fails.is_empty():
		print("STUDIO_LOCAL_SYNC_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		for failure in _fails:
			printerr("STUDIO_LOCAL_SYNC_CONTRACT_FAIL: " + failure)
		printerr("STUDIO_LOCAL_SYNC_CONTRACT_FAILED checks=%d fails=%d" % [_checks, _fails.size()])
		quit(1)


func _run() -> void:
	_test_root_resolution()
	_test_catalog()
	_test_campaign_fallback_in_place()
	_test_tamper_rejected()
	_test_load_campaign_and_levels()
	_test_adapter_blob_root()
	_test_live_view()


func _expect(cond: bool, msg: String) -> void:
	_checks += 1
	if not cond:
		_fails.append(msg)
		push_error("STUDIO_LOCAL_SYNC_CONTRACT_FAIL: " + msg)


func _test_fixed_project_campaign_entry() -> void:
	var absolute_root := ProjectSettings.globalize_path(_root)
	var catalog_path := _root.path_join("releases").path_join(PID).path_join("catalog.json")
	_write_json(catalog_path, {
		"recommendedVersion": "1", "releases": {"1": {"kind": "battlefield"}, "2": {"kind": "campaign"}},
	})
	_serve_live_campaign()
	var local := LocalSyncScript.new(absolute_root)
	_expect(local.catalog()["projects"][0]["playVersion"] == "live", "战役实时视图保持优先")
	_serve_live_battlefield()
	_expect(local.catalog()["projects"][0]["playVersion"] == "2", "战场实时视图让位于固定档案的战役发布版")
	var session := root.get_node("CampaignSession")
	var previous_store: String = session.base_dir
	session.configure_store_dir(TMP.path_join("campaign_saves"))
	var prefs := ConfigFile.new()
	prefs.set_value("catalog", "url", absolute_root)
	var prefs_path := TMP.path_join("project_prefs.cfg")
	prefs.save(prefs_path)
	var projects := (load("res://scenes/StudioProjects.tscn") as PackedScene).instantiate()
	projects.preferences_path = prefs_path
	root.add_child(projects)
	current_scene = projects
	var local_list: PixelVBox = projects.get("_view").get("_local")
	var play := local_list.get_child(0).get_child(1) as PixelButton
	play.pressed.emit()
	await process_frame
	await process_frame
	_expect(is_instance_valid(current_scene) and current_scene.scene_file_path == "res://scenes/Campaign.tscn"
		and current_scene.has_method("srpg_screen_id") and current_scene.srpg_screen_id() == "new_adventure",
		"点击固定档案进入现有难度选择页")
	_expect(session.is_studio_campaign() and session.list_profiles().is_empty(), "选择前不创建战役存档")
	if is_instance_valid(current_scene):
		current_scene.queue_free()
		await process_frame
	session.leave_studio_campaign()
	session.configure_store_dir(previous_store)


# ============================================================
# 夹具：合成服务器磁盘目录（projects.json + releases 扁平 blob 库）
# ============================================================

func _setup() -> void:
	_root = TMP.path_join("root")
	CacheScript.remove_tree(TMP)
	_write_json(_root.path_join("projects.json"), {
		"schemaVersion": 1,
		"projects": [
			{"id": OTHER_PID, "name": "另一个档案"},
			{"id": PID, "name": "内置战棋内容"},
		],
	})
	_write_json(_root.path_join("releases").path_join("server.json"), {"id": "local-contract-srv", "createdAt": "2026-12-07T00:00:00.000Z"})
	_write_json(_root.path_join("releases").path_join(PID).path_join("catalog.json"), {
		"projectId": PID, "nextVersion": 4, "recommendedVersion": "1",
		"releases": {"1": {"kind": "battlefield"}, "2": {"kind": "campaign"}},
	})
	_write_json(_root.path_join("releases").path_join(OTHER_PID).path_join("catalog.json"), {
		"projectId": OTHER_PID, "nextVersion": 2, "recommendedVersion": "1",
		"releases": {"1": {"kind": "battlefield"}},
	})
	_serve_battlefield_release("1")
	_serve_campaign_release("2", true)
	_serve_campaign_release("3", false)


func _teardown() -> void:
	CacheScript.remove_tree(TMP)


## 内容字节 → 扁平 blob（按哈希落盘，模拟服务器发布时的 blob 写入）。
func _serve_blob(bytes: PackedByteArray) -> String:
	var sha := ManifestScript.sha256_hex(bytes)
	_write_bytes(_flat_blob(sha), bytes)
	return sha


func _write_bytes(path: String, bytes: PackedByteArray) -> void:
	DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_buffer(bytes)
	file.close()


func _write_json(path: String, data: Dictionary) -> void:
	_write_bytes(path, JSON.stringify(data).to_utf8_buffer())


func _flat_blob(sha: String) -> String:
	return _root.path_join("releases").path_join("blobs").path_join(sha)


## live 私有库 blob：releases/<pid>/live/blobs/<sha>（自包含，绝不落共享库）。
func _serve_live_blob(bytes: PackedByteArray) -> String:
	var sha := ManifestScript.sha256_hex(bytes)
	_write_bytes(_live_dir().path_join("blobs").path_join(sha), bytes)
	return sha


func _sheet_bytes() -> PackedByteArray:
	return FileAccess.get_file_as_bytes(Resolver.resolve(SHEET))


## 素材描述符（与 game-archive 种子写入的内置瞭望塔同形；image 为历史来源
## 标识，实体字节由服务端种子内容持有，快照 blob 走 studio_blob_root 原位读取）。
func _watchtower_descriptor() -> Dictionary:
	return {
		"bytes": 699172, "height": 512, "id": WATCHTOWER_ID, "kind": "building",
		"image": "res://assets/buildings/medieval_watchtower/sheet.png",
		"name": "中世纪瞭望塔",
		"render": {
			"crop": null, "direction_mode": "four_directions", "footprint": {"h": 2, "w": 2},
			"ground_width_px": 232.44, "mode": "full",
			"pivot": {"x": 0.506, "y": 0.814}, "pivot_space": "frame", "scale": 1,
		},
		"sha256": WATCHTOWER_SHA, "tags": ["builtin", "watchtower"], "width": 2048,
	}


func _battle_document() -> Dictionary:
	return {
		"id": "contract_local_map",
		"name": "本地同步契约战场",
		"rows": ["............", "............"],
		"playerUnits": [{"class": "archer", "name": "探员", "level": 1, "x": 0, "y": 0}],
		"enemyUnits": [{"class": "berserker", "name": "靶子", "level": 1, "x": 2, "y": 1}],
		"user_assets": {WATCHTOWER_ID: _watchtower_descriptor()},
		"buildings": [{"asset_id": WATCHTOWER_ID, "instance_id": "t1", "rotation": 0, "x": 4, "y": 0}],
	}


func _level_document() -> Dictionary:
	var document: Dictionary = _battle_document()
	document["id"] = "contract_local_level"
	document["name"] = "本地同步契约关卡"
	return document


## manifest 输入条目（mediaType 驼峰，与服务器写盘一致；validate_manifest 负责规范化）。
func _file_row(path: String, bytes: PackedByteArray, media := "application/json") -> Dictionary:
	return {"path": path, "sha256": ManifestScript.sha256_hex(bytes), "size": bytes.size(), "mediaType": media}


func _serve_battlefield_release(version: String) -> void:
	var entry := JSON.stringify(_battle_document()).to_utf8_buffer()
	var library := JSON.stringify({"version": 1, "assets": [_watchtower_descriptor()]}).to_utf8_buffer()
	var sheet := _sheet_bytes()
	_serve_blob(entry)
	_serve_blob(library)
	_serve_blob(sheet)
	var manifest := {
		"schemaVersion": 1, "projectId": PID, "version": version, "draftRevision": 5,
		"requires": ["battlefield.b2.v1", "builtin.content.v1", "user_assets.v1"],
		"entry": {"kind": "battlefield", "path": "maps/entry.json"},
		"files": [
			_file_row("maps/entry.json", entry),
			_file_row("assets/library.json", library),
			_file_row("blobs/%s/%s" % [WATCHTOWER_SHA.substr(0, 2), WATCHTOWER_SHA], sheet, "image/png"),
		],
	}
	_write_json(_release_dir(version).path_join("manifest.json"), manifest)


func _serve_campaign_release(version: String, with_assets: bool) -> void:
	var campaign := JSON.stringify({
		"version": 1,
		"levels": [{"index": 0, "id": "l1", "name": "第一关", "source": "campaign/levels/1.json"}],
		"rewards": {},
	}).to_utf8_buffer()
	var level := JSON.stringify(_level_document()).to_utf8_buffer()
	_serve_blob(campaign)
	_serve_blob(level)
	var manifest := {
		"schemaVersion": 1, "projectId": PID, "version": version,
		"requires": ["battlefield.b2.v1", "builtin.content.v1", "campaign.v1"],
		"entry": {"kind": "campaign", "path": "campaign/campaign.json"},
		"files": [
			_file_row("campaign/campaign.json", campaign),
			_file_row("campaign/levels/1.json", level),
		],
	}
	if with_assets:
		_add_campaign_assets(manifest, _serve_blob)
	_write_json(_release_dir(version).path_join("manifest.json"), manifest)


func _add_campaign_assets(manifest: Dictionary, serve: Callable) -> void:
	var library := JSON.stringify({"version": 1, "assets": [_watchtower_descriptor()]}).to_utf8_buffer()
	var sheet := _sheet_bytes()
	serve.call(library)
	serve.call(sheet)
	manifest["requires"].append("user_assets.v1")
	manifest["files"].append(_file_row("assets/library.json", library))
	manifest["files"].append(_file_row("blobs/%s/%s" % [WATCHTOWER_SHA.substr(0, 2), WATCHTOWER_SHA], sheet, "image/png"))


## live 实时视图（服务器每次普通保存后原子重建，见 server/live-sync.mjs）：
## 与 v2 战役同构，但关卡名是"草稿改名"——模拟保存不发布的场景。
## live 自包含：字节写 releases/<pid>/live/blobs/<sha>（私有库），不落共享库。
func _serve_live_campaign() -> void:
	var campaign := JSON.stringify({
		"version": 1,
		"levels": [{"index": 0, "id": "l1", "name": "第一关（草稿改名）", "source": "campaign/levels/1.json"}],
		"rewards": {},
	}).to_utf8_buffer()
	var level := JSON.stringify(_level_document()).to_utf8_buffer()
	_serve_live_blob(campaign)
	_serve_live_blob(level)
	var manifest := {
		"schemaVersion": 1, "projectId": PID, "version": "live", "draftRevision": 9,
		"requires": ["battlefield.b2.v1", "builtin.content.v1", "campaign.v1"],
		"entry": {"kind": "campaign", "path": "campaign/campaign.json"},
		"files": [
			_file_row("campaign/campaign.json", campaign),
			_file_row("campaign/levels/1.json", level),
		],
	}
	_add_campaign_assets(manifest, _serve_live_blob)
	_write_json(_live_dir().path_join("manifest.json"), manifest)


## live 战场 + 素材：全部字节（含 sheet）进 live 私有库；入口名改为草稿版本，
## 保证 entry 哈希是草稿独占（共享库不落任何 live 独占哈希）。
func _serve_live_battlefield() -> void:
	var document: Dictionary = _battle_document()
	document["name"] = "本地同步契约战场（草稿）"
	var entry := JSON.stringify(document).to_utf8_buffer()
	var library := JSON.stringify({"version": 1, "assets": [_watchtower_descriptor()]}).to_utf8_buffer()
	var sheet := _sheet_bytes()
	_serve_live_blob(entry)
	_serve_live_blob(library)
	_serve_live_blob(sheet)
	var manifest := {
		"schemaVersion": 1, "projectId": PID, "version": "live", "draftRevision": 12,
		"requires": ["battlefield.b2.v1", "builtin.content.v1", "user_assets.v1"],
		"entry": {"kind": "battlefield", "path": "maps/entry.json"},
		"files": [
			_file_row("maps/entry.json", entry),
			_file_row("assets/library.json", library),
			_file_row("blobs/%s/%s" % [WATCHTOWER_SHA.substr(0, 2), WATCHTOWER_SHA], sheet, "image/png"),
		],
	}
	_write_json(_live_dir().path_join("manifest.json"), manifest)


func _release_dir(version: String) -> String:
	return _root.path_join("releases").path_join(PID).path_join("releases").path_join(version)


func _live_dir() -> String:
	return _root.path_join("releases").path_join(PID).path_join("live")


func _sync() -> LocalSyncScript:
	var local: LocalSyncScript = LocalSyncScript.new(_root)
	local.baked_base = TMP.path_join("baked")
	return local


# ============================================================
# 1) 根目录解析
# ============================================================

func _test_root_resolution() -> void:
	_expect(LocalSyncScript.is_local_path("/Users/who/srv"), "绝对路径识别为本地目录")
	_expect(LocalSyncScript.is_local_path("C:/Games/srv"), "Windows 盘符识别为本地目录")
	_expect(LocalSyncScript.is_local_path("~/studio"), "波浪号识别为本地目录")
	_expect(not LocalSyncScript.is_local_path("http://127.0.0.1:4318"), "URL 不误判为本地目录")
	_expect(not LocalSyncScript.is_local_path(""), "空地址不误判")
	OS.set_environment(LocalSyncScript.SYNC_ROOT_ENV, "/tmp/studio-sync-env")
	_expect(LocalSyncScript.default_root() == "/tmp/studio-sync-env", "环境变量覆盖默认根")
	OS.set_environment(LocalSyncScript.SYNC_ROOT_ENV, "")
	var fallback := LocalSyncScript.default_root()
	_expect(fallback.is_empty() or fallback == LocalSyncScript.user_data_root() or fallback.ends_with("tactics-studio/.local")
		or fallback.ends_with("game-archive/.local") or fallback.ends_with("game-archive/server_data"),
		"清空环境变量后回到仓库默认根（或无根）")
	_expect(LocalSyncScript.FIXED_PROJECT_ID == PID, "固定档案 UUID 与服务器种子契约一致")
	_expect(LocalSyncScript.DEFAULT_BASE_URL == "http://127.0.0.1:4318", "默认本机服务地址")

	# ---- 目录改名兼容：旧默认根前缀改写（remap 纯逻辑核，注入临时根） ----
	# 夹具零删除：from_root 从不创建（remap 只做存在性/前缀判断，不需要它真在盘上），
	# to_root 只建目标子树；避免 DirAccess 删目录在 Godot 4.7 的偶发失败污染断言。
	var from_root := TMP.path_join("remap_legacy_never_created/.local")
	var to_root := TMP.path_join("remap_renamed/.local")
	DirAccess.make_dir_recursive_absolute(to_root.path_join("releases/2d6d"))
	var blob_root := from_root.path_join("releases/2d6d")
	_expect(LocalSyncScript.remap_path_to_current_root(to_root.path_join("releases/2d6d"), from_root, to_root)
		== to_root.path_join("releases/2d6d"), "remap：路径仍存在时原样返回（不误改）")
	_expect(LocalSyncScript.remap_path_to_current_root("", from_root, to_root) == "",
		"remap：空路径原样返回")
	_expect(LocalSyncScript.remap_path_to_current_root("/elsewhere/unrelated", from_root, to_root)
		== "/elsewhere/unrelated", "remap：不属于旧根的绝对路径原样返回")
	_expect(LocalSyncScript.remap_path_to_current_root(blob_root, from_root, to_root)
		== to_root.path_join("releases/2d6d"), "remap：旧根下已消失路径前缀改写到新根")
	_expect(LocalSyncScript.remap_path_to_current_root(from_root, from_root, to_root) == to_root,
		"remap：正好等于旧根本身（无末尾斜杠）也改写为新根")
	_expect(LocalSyncScript.remap_path_to_current_root(from_root.path_join("absent"), from_root, to_root)
		== from_root.path_join("absent"),
		"remap：新目标不存在时不回写（原配置不被不存在的路径覆盖）")
	_expect(LocalSyncScript.remap_path_to_current_root(from_root, from_root, from_root) == from_root,
		"remap：from==to 幂等原样返回")

	# ---- 真实接线（仓库默认根改名前后都成立）：按盘上事实自校准 ----
	var old_default := LocalSyncScript.legacy_default_root()
	var current_default := ArchivePaths.source_path("server_data")
	var prior_default := ArchivePaths.source_path(".local")
	var remapped_real := LocalSyncScript.remap_legacy_root(old_default)
	if DirAccess.dir_exists_absolute(old_default):
		_expect(remapped_real == old_default, "真实根：旧默认根仍存在时原样返回（改名前）")
	else:
		_expect(remapped_real == old_default or remapped_real == LocalSyncScript.user_data_root()
			or remapped_real == current_default or remapped_real == prior_default,
			"真实根：旧默认根消失后改写为新根（新根可用时）")


# ============================================================
# 2) catalog：固定档案置顶
# ============================================================

func _test_catalog() -> void:
	var result: Dictionary = _sync().catalog()
	_expect(bool(result.get("ok", false)), "catalog 读取成功: %s" % result.get("error", ""))
	_expect(str(result.get("server_id", "")) == "local-contract-srv", "server_id 取自 releases/server.json 的 id 键")
	var projects: Array = result.get("projects", [])
	_expect(projects.size() == 1 and String((projects[0] as Dictionary)["id"]) == PID,
		"无发布产物的档案不进目录，固定档案在列")
	_expect(String((projects[0] as Dictionary)["name"]) == "内置战棋内容", "档案名来自 projects.json")
	_expect(String((projects[0] as Dictionary)["recommendedVersion"]) == "2", "旧单场推荐指针回退到战役")


# ============================================================
# 3) 战役原位加载与旧单场拒绝
# ============================================================

func _test_campaign_fallback_in_place() -> void:
	var local := _sync()
	var result: Dictionary = local.load_project(PID)
	_expect(bool(result.get("ok", false)), "默认版本加载成功: %s" % result.get("error", ""))
	_expect(bool(result.get("local", false)), "结果标记为本地同步")
	_expect(String(result.get("kind", "")) == "campaign", "入口类型 campaign")
	_expect(str(result.get("version", "")) == "2", "旧推荐版本回退到 v2 战役")
	_expect(str(result.get("server_id", "")) == "local-contract-srv", "server_id 传递")
	var chapter: Dictionary = local.load_level(result, "campaign/levels/1.json").get("chapter", {})
	_expect(not chapter.is_empty(), "chapter 非空")
	_expect((chapter.get("user_assets", {}) as Dictionary).has(WATCHTOWER_ID), "素材快照随 chapter")
	_expect(String(chapter.get("studio_asset_root", "")).begins_with(TMP.path_join("baked")), "烘焙根指向隔离目录")
	_expect(String(chapter.get("studio_blob_root", "")) == _root.path_join("releases"), "blob 根指向服务器扁平库")
	# 原位零复制：发布目录只有 manifest.json，仓库内无素材/地图物化副本。
	var files := DirAccess.get_files_at(_release_dir("2"))
	_expect(files.size() == 1 and files[0] == "manifest.json", "发布目录未物化任何内容文件")
	_expect(not DirAccess.dir_exists_absolute(TMP.path_join("baked")), "加载阶段不建烘焙目录")
	var invalid: Dictionary = local.load_project("not-a-uuid")
	_expect(not bool(invalid.get("ok", false)), "非 UUID 档案 ID 拒绝")
	var missing: Dictionary = local.load_project(OTHER_PID)
	_expect(not bool(missing.get("ok", false)), "仅有旧发布的档案拒绝")
	var obsolete: Dictionary = local.load_project(PID, "1")
	_expect(not obsolete.get("ok", false) and str(obsolete.get("error", "")).contains("仅支持战役"), "显式加载旧单场发布也应拒绝")


# ============================================================
# 4) 篡改拒绝
# ============================================================

func _test_tamper_rejected() -> void:
	var local := _sync()
	var sheet_path := _flat_blob(WATCHTOWER_SHA)
	var original := FileAccess.get_file_as_bytes(sheet_path)
	# 缺文件
	DirAccess.remove_absolute(sheet_path)
	var lost: Dictionary = local.load_project(PID)
	_expect(not bool(lost.get("ok", false)) and String(lost.get("error", "")).contains("缺少"),
		"缺 blob 拒绝加载：%s" % lost.get("error", ""))
	_write_bytes(sheet_path, original)
	# 同尺寸篡改（哈希不符）
	var corrupted := original.duplicate()
	corrupted[128] = (int(corrupted[128]) + 1) % 256
	_write_bytes(sheet_path, corrupted)
	var tampered: Dictionary = local.load_project(PID)
	_expect(not bool(tampered.get("ok", false)) and String(tampered.get("error", "")).contains("哈希"),
		"篡改 blob 拒绝加载：%s" % tampered.get("error", ""))
	_write_bytes(sheet_path, original)
	var restored: Dictionary = local.load_project(PID)
	_expect(bool(restored.get("ok", false)), "恢复原始字节后加载复原")


# ============================================================
# 5) campaign 原位加载 + 关卡惰性加载
# ============================================================

func _test_load_campaign_and_levels() -> void:
	var local := _sync()
	var result: Dictionary = local.load_project(PID, "3")
	_expect(bool(result.get("ok", false)), "战役显式版本加载成功: %s" % result.get("error", ""))
	_expect(String(result.get("kind", "")) == "campaign", "入口类型 campaign")
	var document: Dictionary = result.get("campaign_document", {})
	_expect((document.get("levels", []) as Array).size() == 1, "战役文档关卡数")
	_expect((result.get("content_snapshot", {}) as Dictionary).is_empty(), "无规则快照能力时快照为空")
	var level: Dictionary = local.load_level(result, "campaign/levels/1.json")
	_expect(bool(level.get("ok", false)), "关卡惰性加载成功: %s" % level.get("error", ""))
	var chapter: Dictionary = level.get("chapter", {})
	_expect(not (chapter.get("user_assets", {}) as Dictionary).is_empty(), "关卡素材快照")
	_expect(not chapter.has("studio_blob_root"), "无素材能力的清单不注入素材根")
	var wrong: Dictionary = local.load_level(result, "campaign/levels/99.json")
	_expect(not bool(wrong.get("ok", false)), "未登记关卡拒绝")
	# 关卡文件篡改在出征时二次核对（load_level 内哈希校验）。
	var manifest: Dictionary = result["manifest"]
	var level_sha := ""
	for raw in manifest["files"]:
		if String((raw as Dictionary).get("path", "")) == "campaign/levels/1.json":
			level_sha = String((raw as Dictionary)["sha256"])
	var level_path := _flat_blob(level_sha)
	var level_original := FileAccess.get_file_as_bytes(level_path)
	var level_corrupted := level_original.duplicate()
	level_corrupted[4] = (int(level_corrupted[4]) + 1) % 256
	_write_bytes(level_path, level_corrupted)
	var broken: Dictionary = local.load_level(result, "campaign/levels/1.json")
	_expect(not bool(broken.get("ok", false)), "篡改关卡在出征加载时被拒：%s" % broken.get("error", ""))
	_write_bytes(level_path, level_original)


# ============================================================
# 6) 运行时适配器：扁平 blob 原位解码
# ============================================================

func _test_adapter_blob_root() -> void:
	# 本地同步链：studio_asset_root（烘焙目录）+ studio_blob_root（服务器扁平库）。
	var local := _sync()
	var result: Dictionary = local.load_project(PID)
	var chapter: Dictionary = local.load_level(result, "campaign/levels/1.json").get("chapter", {})
	var adapter := AdapterScript.new(String(chapter["studio_asset_root"]), String(chapter["studio_blob_root"]))
	var visual: Dictionary = adapter.resolve_snapshot(_watchtower_descriptor())
	_expect(not bool(visual.get("missing", true)), "适配器经扁平 blob 原位解析素材")
	var sheet_path := _flat_blob(WATCHTOWER_SHA)
	_expect(FileAccess.file_exists(sheet_path), "blob 仍在服务器目录（未复制内容）")
	# 快照通道零落盘：本地同步不在磁盘上物化烘焙图或任何内容副本。
	_expect(not DirAccess.dir_exists_absolute(TMP.path_join("baked")), "快照解析不写烘焙目录（零派生物）")
	# 远程安装链（默认参数）行为保持：无 blob_root 时找不到嵌套 blob；res://
	# 回退也不存在（image 指向不存在文件）→ 占位，不误取引擎内置图。
	var unreachable: Dictionary = _watchtower_descriptor()
	unreachable["image"] = "res://assets/buildings/does_not_exist/sheet.png"
	var legacy := AdapterScript.new(TMP.path_join("baked_legacy"))
	var legacy_visual: Dictionary = legacy.resolve_snapshot(unreachable)
	_expect(bool(legacy_visual.get("missing", false)), "无 blob_root 的旧路径解析保持原语义")


# ============================================================
# 7) live 实时视图：保存不发布即可读，消失后回退
# ============================================================

func _test_live_view() -> void:
	var local := _sync()
	var before: Dictionary = local.load_project(PID)
	_expect(str(before.get("version", "")) == "2", "live 尚未生成时默认取战役发布")
	_serve_live_campaign()
	var catalog_result: Dictionary = local.catalog()
	var projects: Array = catalog_result.get("projects", [])
	_expect(projects.size() == 1 and (projects[0] as Dictionary).get("playVersion") == "live",
		"catalog 标记 live 可用")
	_expect(String((projects[0] as Dictionary)["recommendedVersion"]) == "2",
		"live 存在时不改变 recommendedVersion（发布数不变）")
	var live: Dictionary = local.load_project(PID)
	_expect(bool(live.get("ok", false)), "默认版本加载切到 live: %s" % live.get("error", ""))
	_expect(str(live.get("version", "")) == "live", "版本号为 live")
	_expect(String(live.get("kind", "")) == "campaign", "live 入口类型 campaign")
	_expect(str(live.get("version_dir", "")) == _live_dir(), "version_dir 指向 live 目录")
	var document: Dictionary = live.get("campaign_document", {})
	var levels: Array = document.get("levels", [])
	_expect(levels.size() == 1 and String((levels[0] as Dictionary).get("name", "")) == "第一关（草稿改名）",
		"live 读到草稿关卡名（普通保存，未发布）")
	var level: Dictionary = local.load_level(live, "campaign/levels/1.json")
	_expect(bool(level.get("ok", false)), "live 关卡惰性加载: %s" % level.get("error", ""))
	var live_chapter: Dictionary = level.get("chapter", {})
	_expect(str(live_chapter.get("studio_blob_root")) == _live_dir(), "素材根指向 live 私有库")
	var adapter := AdapterScript.new(str(live_chapter.get("studio_asset_root")), str(live_chapter.get("studio_blob_root")))
	_expect(not adapter.resolve_snapshot(_watchtower_descriptor()).get("missing", true), "战役关卡从 live 私有库解析素材")
	var entry_sha := ""
	for file: Dictionary in live["manifest"]["files"]:
		if file["path"] == "campaign/campaign.json":
			entry_sha = file["sha256"]
	_expect(FileAccess.file_exists(_live_dir().path_join("blobs").path_join(entry_sha)), "草稿独占字节写 live 私有库")
	_expect(not FileAccess.file_exists(_flat_blob(entry_sha)), "草稿独占字节不落共享库")
	_expect(FileAccess.file_exists(_live_dir().path_join("blobs").path_join(WATCHTOWER_SHA)), "live 私有库保存素材副本")
	var pinned: Dictionary = local.load_project(PID, "2")
	var pinned_levels: Array = (pinned.get("campaign_document", {}) as Dictionary).get("levels", [])
	_expect(bool(pinned.get("ok", false)) and String((pinned_levels[0] as Dictionary).get("name", "")) == "第一关",
		"显式版本仍读发布快照（不受草稿影响）")
	CacheScript.remove_tree(_live_dir())
	var fallback: Dictionary = local.load_project(PID)
	_expect(str(fallback.get("version", "")) == "2", "live 消失后回退战役发布")
	var gone: Dictionary = local.load_project(PID, "live")
	_expect(not bool(gone.get("ok", false)) and String(gone.get("error", "")).contains("实时视图"),
		"显式请求 live 但缺失时明确报错：%s" % gone.get("error", ""))
	# 旧单场实时视图不遮挡战役发布，显式请求也拒绝。
	_serve_live_battlefield()
	_expect(local.load_project(PID).get("version") == "2", "旧单场 live 回退到战役发布")
	_expect(not local.load_project(PID, "live").get("ok", false), "旧单场 live 显式请求应拒绝")
	CacheScript.remove_tree(_live_dir())
