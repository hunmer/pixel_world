## studio_content_baseline_contract.gd — P0 跨来源内容基准契约（docs/plans/godot_content_sdk.md）。
## 两阶段由 tools/sdk_content_baseline_driver.mjs 驱动（经环境变量注入基准 JSON、阶段号与工作目录）：
##   phase 1（发布后未改草稿）：本地同步数字版 / 本地同步 live / HTTP 远程安装 / ZIP 离线安装
##     四来源读取同一战役的两关章节与素材字节，跨来源指纹与 SHA-256 对拍；并在 live 视图上
##     建冒险档案、出征并写入一次中断快照（phase1_state.json）。
##   phase 2（改 A 图草稿并保存后）：live 关卡换新图与新坐标，数字版/HTTP/ZIP 保持旧值（隔离）；
##     适配器从 live 私有库解出新图；续战恢复档案/回合/战场损伤与 phase 1 一致并可完成结算。
## 覆盖的集成链路（P3 验收口径）：StudioLocalSync → CampaignSession（open_studio_campaign +
## create_profile + prepare_battle + save_battle_progress）与 StudioClient/StudioPackage →
## StudioInstaller 全链。单独运行本脚本无意义（依赖驱动起服务与夹具）：
##   node tools/sdk_content_baseline_driver.mjs
extends SceneTree

const CampaignSessionScript := preload("res://scripts/campaign/campaign_session.gd")

const LEVEL_A := "p0_level_a"
const TOWER_INSTANCE := "exclusive_tower"

var _fails: Array[String] = []
var _checks := 0
var _baseline: Dictionary
var _phase := 1
var _work := ""
var _sync_root := ""
var _pid := ""
var _version := ""
var _base_url := ""
var _server_id := ""


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	var json_path := OS.get_environment("STUDIO_BASELINE_JSON")
	if json_path == "" or not FileAccess.file_exists(json_path):
		_fail("缺少 STUDIO_BASELINE_JSON（请经 tools/sdk_content_baseline_driver.mjs 运行）")
		_finish()
		return
	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(json_path))
	if not (parsed is Dictionary):
		_fail("基准 JSON 无效：%s" % json_path)
		_finish()
		return
	_baseline = parsed
	_work = str(_baseline["work_dir"])
	_sync_root = str(_baseline["sync_root"])
	_pid = str(_baseline["project_id"])
	_version = str(_baseline["version"])
	_base_url = str(_baseline["base_url"])
	_server_id = str(_baseline["server_id"])
	var phase_text := OS.get_environment("STUDIO_BASELINE_PHASE")
	if phase_text != "":
		_phase = int(phase_text)
	if _phase == 1:
		await _phase1()
	else:
		await _phase2()
	_finish()


func _release_session(session: Node) -> void:
	# 释放 CampaignConfig 持有的关卡加载闭包，再销毁临时会话。
	session.leave_studio_campaign()
	session.free()


func _finish() -> void:
	if _fails.is_empty():
		print("STUDIO_CONTENT_BASELINE_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		for failure in _fails:
			push_error("STUDIO_CONTENT_BASELINE_CONTRACT_FAIL: " + failure)
			print("FAIL: " + failure)
		print("STUDIO_CONTENT_BASELINE_CONTRACT_FAIL checks=%d fails=%d" % [_checks, _fails.size()])
		quit(1)


func _expect(condition: bool, message: String) -> void:
	_checks += 1
	if not condition:
		_fails.append(message)


func _fail(message: String) -> void:
	_fails.append(message)


# ============================================================
# 通用工具
# ============================================================

## 递归键序规范化：消除同内容不同插入顺序的 JSON 差异。
func _sorted(value: Variant) -> Variant:
	if value is Dictionary:
		var source := value as Dictionary
		var keys: Array = source.keys()
		keys.sort()
		var out := {}
		for key in keys:
			out[key] = _sorted(source[key])
		return out
	if value is Array:
		var items: Array = []
		for item in (value as Array):
			items.append(_sorted(item))
		return items
	return value


## 关卡章节指纹：剔除随来源变化的素材根字段后做规范化 JSON 哈希。
func _chapter_fingerprint(chapter: Dictionary) -> String:
	var stripped: Dictionary = chapter.duplicate(true)
	stripped.erase("studio_asset_root")
	stripped.erase("studio_blob_root")
	return JSON.stringify(_sorted(stripped)).sha256_text()


func _building(chapter: Dictionary, instance_id: String) -> Dictionary:
	for raw in chapter.get("buildings", []):
		if raw is Dictionary and str((raw as Dictionary).get("instance_id", "")) == instance_id:
			return raw
	return {}


func _tower_asset(chapter: Dictionary) -> String:
	return str(_building(chapter, TOWER_INSTANCE).get("asset_id", ""))


func _level_source(level_key: String) -> String:
	var levels: Dictionary = _baseline.get("levels", {})
	return str((levels.get(level_key, {}) as Dictionary).get("source", ""))


func _image_sha(image_id: String) -> String:
	var images: Dictionary = _baseline.get("images", {})
	return str((images.get(image_id, {}) as Dictionary).get("sha256", ""))


func _fixture_int(path: Array, fallback: int) -> int:
	var node: Variant = _baseline
	for key in path:
		if not (node is Dictionary) or not (node as Dictionary).has(key):
			return fallback
		node = (node as Dictionary)[key]
	return int(node)


## 按来源布局读素材字节：本地同步（blob_root 非空）为扁平 blobs/<sha>；
## 安装版（仅 asset_root）为物化布局 blobs/<sha前2>/<sha>。
func _blob_bytes(chapter: Dictionary, sha: String) -> PackedByteArray:
	if sha == "":
		return PackedByteArray()
	var blob_root := str(chapter.get("studio_blob_root", ""))
	var path := ""
	if blob_root != "":
		path = blob_root.path_join("blobs").path_join(sha)
	else:
		path = str(chapter.get("studio_asset_root", "")).path_join("blobs").path_join(sha.substr(0, 2)).path_join(sha)
	if not FileAccess.file_exists(path):
		return PackedByteArray()
	return FileAccess.get_file_as_bytes(path)


func _battle_state(turn: int, phase: StringName) -> Dictionary:
	return {
		"turn_number": turn,
		"phase": phase,
		"hosting": false,
		"prefs": {},
		"result": &"",
	}


func _write_json(path: String, value: Variant) -> void:
	var handle := FileAccess.open(path, FileAccess.WRITE)
	if handle == null:
		_fail("写 JSON 失败：%s" % path)
		return
	handle.store_string(JSON.stringify(value, "\t"))
	handle.close()


func _read_json(path: String) -> Dictionary:
	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(path))
	if parsed is Dictionary:
		return parsed
	return {}


func _first_unit(chapter: Dictionary) -> Dictionary:
	var units: Array = chapter.get("playerUnits", [])
	if units.is_empty() or not (units[0] is Dictionary):
		return {}
	return units[0]


# ============================================================
# 四来源装载
# ============================================================

func _local() -> StudioLocalSync:
	return StudioLocalSync.new(str(_baseline["sync_root"]))


## 按 tag 装一个来源的 A（或指定关）章节；返回 chapter（失败为空字典）。
func _chapter_for(tag: String, local: StudioLocalSync, loaded: Dictionary, reader: StudioInstaller, entry: Dictionary, level_key: String) -> Dictionary:
	var source := _level_source(level_key)
	var level: Dictionary
	if tag == "digital" or tag == "live":
		level = local.load_level(loaded, source)
	elif reader != null:
		level = reader.load_campaign_level(entry, source)
	else:
		level = {"ok": false, "error": "未提供来源"}
	_expect(bool(level.get("ok", false)), "%s 关卡 %s 装载：%s" % [tag, level_key, str(level.get("error", ""))])
	return level.get("chapter", {})


## HTTP 远程安装（真实 REST 拉取），返回 {entry, reader}。
func _http_install(tag: String) -> Dictionary:
	var projects := _work.path_join(tag + "_projects")
	var cache_dir := _work.path_join(tag + "_cache")
	var client := StudioClient.new()
	client.configure(projects, cache_dir)
	root.add_child(client)
	var installed: Dictionary = await client.install_release(_base_url, _server_id, _pid, _version)
	_expect(bool(installed.get("ok", false)), "%s HTTP 安装 v%s：%s" % [tag, _version, str(installed.get("error", ""))])
	var reader := StudioInstaller.new()
	reader.projects_dir = projects
	reader.cache.base_dir = cache_dir
	var entry: Dictionary = reader.load_entry_chapter(_server_id, _pid, _version)
	_expect(bool(entry.get("ok", false)), "%s 读取安装入口：%s" % [tag, str(entry.get("error", ""))])
	client.queue_free()
	return {"entry": entry, "reader": reader}


## ZIP 离线安装（无网络路径）。
func _zip_install(tag: String) -> Dictionary:
	var installer := StudioInstaller.new()
	installer.projects_dir = _work.path_join(tag + "_projects")
	installer.cache.base_dir = _work.path_join(tag + "_cache")
	var result: Dictionary = StudioPackage.install_zip(str(_baseline["zip_path"]), installer)
	_expect(bool(result.get("ok", false)), "%s ZIP 离线安装：%s" % [tag, str(result.get("error", ""))])
	var entry: Dictionary = installer.load_entry_chapter(_server_id, _pid)
	_expect(bool(entry.get("ok", false)), "%s 读取 ZIP 入口：%s" % [tag, str(entry.get("error", ""))])
	return {"entry": entry, "reader": installer}


# ============================================================
# phase 1：四来源对拍 + live 出征存中断
# ============================================================

func _phase1() -> void:
	var local := _local()
	var digital: Dictionary = local.load_project(_pid, _version)
	_expect(bool(digital.get("ok", false)), "本地同步数字版 v%s：%s" % [_version, str(digital.get("error", ""))])
	var live: Dictionary = local.load_project(_pid)
	_expect(bool(live.get("ok", false)) and str(live.get("version", "")) == "live",
		"live 视图存在且为 live：%s" % str(live.get("error", "")))
	var http: Dictionary = await _http_install("http1")
	var zip: Dictionary = _zip_install("zip1")
	var http_entry: Dictionary = http["entry"]
	var zip_entry: Dictionary = zip["entry"]
	var http_reader: StudioInstaller = http["reader"]
	var zip_reader: StudioInstaller = zip["reader"]

	# ---- 入口文档字节：数字版 / HTTP / ZIP 与发布清单登记的哈希一致 ----
	var file_sha: Dictionary = _baseline.get("file_sha256", {})
	var entry_path_field := str(_baseline["entry_path"])
	var entry_sha := str(file_sha.get(entry_path_field, ""))
	for pair in [
		["digital", ""],
		["http", str(http_entry.get("version_dir", ""))],
		["zip", str(zip_entry.get("version_dir", ""))],
	]:
		var tag: String = pair[0]
		var entry_bytes := PackedByteArray()
		if tag == "digital":
			# 数字发布版本不物化文件树：按清单登记的 sha 从共享扁平 blob 库
			# 原位读字节（与 load_project 的 _read_file_bytes 同一条链路）。
			var shared_dir := _sync_root.path_join("releases").path_join("blobs")
			for file: Dictionary in (digital.get("manifest", {}) as Dictionary).get("files", []):
				if str(file.get("path", "")) == entry_path_field:
					entry_bytes = FileAccess.get_file_as_bytes(shared_dir.path_join(str(file["sha256"])))
		else:
			entry_bytes = FileAccess.get_file_as_bytes((pair[1] as String).path_join(entry_path_field))
		_expect(not entry_bytes.is_empty() and StudioManifest.sha256_hex(entry_bytes) == entry_sha,
			"%s 入口文档字节与发布清单一致" % tag)

	# ---- 关卡章节：四来源指纹两两一致（A/B 两关） ----
	var chapters := {}
	for tag in ["digital", "live", "http", "zip"]:
		for level_key in ["a", "b"]:
			var chapter: Dictionary
			if tag == "digital":
				chapter = _chapter_for(tag, local, digital, null, {}, level_key)
			elif tag == "live":
				chapter = _chapter_for(tag, local, live, null, {}, level_key)
			elif tag == "http":
				chapter = _chapter_for(tag, local, {}, http_reader, http_entry, level_key)
			else:
				chapter = _chapter_for(tag, local, {}, zip_reader, zip_entry, level_key)
			chapters["%s_%s" % [tag, level_key]] = chapter

	for level_key in ["a", "b"]:
		var reference := _chapter_fingerprint(chapters["digital_%s" % level_key])
		_expect(reference.length() > 0, "数字版 %s 指纹可用" % level_key)
		for tag in ["live", "http", "zip"]:
			_expect(_chapter_fingerprint(chapters["%s_%s" % [tag, level_key]]) == reference,
				"%s 与数字版 %s 章节指纹一致" % [tag, level_key])

	# ---- 内容语义抽查：A 独占塔 / 共享旗 / B 独占碑 ----
	var chapter_a: Dictionary = chapters["digital_a"]
	var chapter_b: Dictionary = chapters["digital_b"]
	_expect(_tower_asset(chapter_a) == "a.exclusive", "A 关独占塔为 a.exclusive（实际 %s）" % _tower_asset(chapter_a))
	_expect(_tower_asset(chapter_b) == "b.exclusive", "B 关独占塔为 b.exclusive（实际 %s）" % _tower_asset(chapter_b))
	_expect(not _building(chapter_a, "shared_flag").is_empty() and not _building(chapter_b, "shared_flag").is_empty(),
		"共享战旗在 A/B 两关都存在")
	var tower_a: Dictionary = _building(chapter_a, TOWER_INSTANCE)
	_expect(int(tower_a.get("x", -1)) == _fixture_int(["buildings", "a", "x"], -1)
		and int(tower_a.get("y", -1)) == _fixture_int(["buildings", "a", "y"], -1),
		"A 关独占塔坐标与夹具一致")

	# ---- 素材字节：四来源读同一内容寻址字节，SHA 与夹具一致 ----
	for pair in [["a.exclusive", "a"], ["b.exclusive", "b"], ["shared.banner", "a"]]:
		var image_id: String = pair[0]
		var level_key: String = pair[1]
		var expected := _image_sha(image_id)
		for tag in ["digital", "live", "http", "zip"]:
			var image_chapter: Dictionary = chapters["%s_%s" % [tag, level_key]]
			var bytes := _blob_bytes(image_chapter, expected)
			_expect(not bytes.is_empty() and StudioManifest.sha256_hex(bytes) == expected,
				"%s 素材字节 %s 一致" % [tag, image_id])
	# 发布管线会把整个项目素材库嵌进每关 user_assets（按库共享，非按关裁剪）；
	# 关级独占性体现在 battlefield.buildings 的引用集上。
	var referenced := {}
	for building: Dictionary in (chapter_a.get("buildings", []) as Array):
		referenced[str(building.get("asset_id", ""))] = true
	_expect(referenced.size() == 2 and referenced.has("a.exclusive") and referenced.has("shared.banner")
		and not referenced.has("b.exclusive"), "A 关建筑只引用 A 独占与共享素材（实际 %s）" % str(referenced.keys()))

	# ---- 适配器：四来源都能从各自素材根解出非缺失建筑 ----
	for tag in ["digital", "live", "http", "zip"]:
		var visual_chapter: Dictionary = chapters["%s_a" % tag]
		var adapter := UserAssetVisualAdapter.new(
			str(visual_chapter.get("studio_asset_root", "")), str(visual_chapter.get("studio_blob_root", "")))
		var descriptor: Dictionary = (visual_chapter.get("user_assets", {}) as Dictionary).get("a.exclusive", {})
		var visual: Dictionary = adapter.resolve_snapshot(descriptor.duplicate(true))
		_expect(not bool(visual.get("missing", true)), "%s 适配器解析 A 独占建筑" % tag)

	# ---- live 出征 + 中断快照（P3 集成链路） ----
	var session := CampaignSessionScript.new()
	session.configure_store_dir(_work.path_join("store_root"))
	var opened: Dictionary = session.open_studio_campaign(live, func(source: String) -> Dictionary:
		return local.load_level(live, source))
	_expect(bool(opened.get("ok", false)), "live 打开战役：%s" % str(opened.get("error", "")))
	var created: Dictionary = session.create_profile("P0 基准队")
	_expect(bool(created.get("ok", false)), "live 建档：%s" % str(created.get("error", "")))
	var prepared: Dictionary = session.prepare_battle(LEVEL_A)
	_expect(bool(prepared.get("ok", false)), "live 出征 %s：%s" % [LEVEL_A, str(prepared.get("error", ""))])
	if not bool(created.get("ok", false)) or not bool(prepared.get("ok", false)):
		_release_session(session)
		return
	var chapter: Dictionary = prepared["chapter"]
	var hub := _first_unit(chapter)
	if hub.is_empty():
		_fail("出征章节缺少玩家单位")
		_release_session(session)
		return
	var mutated_exp := int(hub.get("exp", 0)) + 40
	var mutated_hp := maxi(1, int(hub.get("hp", 1)) - 7)
	hub["exp"] = mutated_exp
	hub["hp"] = mutated_hp
	var saved: Dictionary = session.save_battle_progress(str(prepared["token"]), chapter, _battle_state(2, &"player"))
	_expect(bool(saved.get("ok", false)), "存中断快照：%s" % str(saved.get("error", "")))

	# 回读验证本轮写入，然后写 phase1_state.json 供 phase 2 对拍。
	var interrupted: Dictionary = session.get_interrupted_battle()
	_expect(str(interrupted.get("level_id", "")) == LEVEL_A, "中断关卡为 %s" % LEVEL_A)
	_expect(int((interrupted.get("state", {}) as Dictionary).get("turn_number", 0)) == 2, "中断回合为 2")
	var profile: Dictionary = session.get_profile()
	_write_json(_work.path_join("phase1_state.json"), {
		"profile_id": str(created.get("profile_id", "")),
		"token": str(prepared["token"]),
		"level_id": LEVEL_A,
		"turn_number": 2,
		"hub_exp": mutated_exp,
		"hub_hp": mutated_hp,
		"gold": int(profile.get("gold", 0)),
		"inventory": profile.get("inventory", {}),
		"roster_size": (profile.get("roster", []) as Array).size(),
		"live_tower_asset": _tower_asset(chapters["live_a"]),
	})
	_release_session(session)


# ============================================================
# phase 2：live/数字隔离 + 续战恢复
# ============================================================

func _phase2() -> void:
	var state: Dictionary = _read_json(_work.path_join("phase1_state.json"))
	_expect(not state.is_empty(), "读取 phase1_state.json")
	if state.is_empty():
		return

	var local := _local()
	var digital: Dictionary = local.load_project(_pid, _version)
	_expect(bool(digital.get("ok", false)), "本地同步数字版 v%s（改草稿后）" % _version)
	var live: Dictionary = local.load_project(_pid)
	_expect(bool(live.get("ok", false)) and str(live.get("version", "")) == "live", "live 视图仍可读")
	var http: Dictionary = await _http_install("http2")
	var zip: Dictionary = _zip_install("zip2")
	var http_entry: Dictionary = http["entry"]
	var zip_entry: Dictionary = zip["entry"]
	var http_reader: StudioInstaller = http["reader"]
	var zip_reader: StudioInstaller = zip["reader"]

	var chapters := {}
	for tag in ["digital", "live", "http", "zip"]:
		var chapter: Dictionary
		if tag == "digital":
			chapter = _chapter_for(tag, local, digital, null, {}, "a")
		elif tag == "live":
			chapter = _chapter_for(tag, local, live, null, {}, "a")
		elif tag == "http":
			chapter = _chapter_for(tag, local, {}, http_reader, http_entry, "a")
		else:
			chapter = _chapter_for(tag, local, {}, zip_reader, zip_entry, "a")
		chapters[tag] = chapter

	# ---- live 换新：新图 + 新坐标 ----
	var live_chapter: Dictionary = chapters["live"]
	_expect(_tower_asset(live_chapter) == str(((_baseline["buildings"] as Dictionary)["mutation"] as Dictionary).get("asset", "")),
		"live 关卡 A 独占塔换新图（实际 %s）" % _tower_asset(live_chapter))
	var live_tower: Dictionary = _building(live_chapter, TOWER_INSTANCE)
	_expect(int(live_tower.get("x", -1)) == _fixture_int(["buildings", "mutation", "x"], -1)
		and int(live_tower.get("y", -1)) == _fixture_int(["buildings", "mutation", "y"], -1),
		"live 关卡 A 独占塔坐标为草稿新值")
	_expect(not _building(live_chapter, "shared_flag").is_empty(), "live 共享战旗未受影响")

	# ---- 数字版本隔离：v1 / HTTP / ZIP 保持旧图旧坐标 ----
	var digital_chapter: Dictionary = chapters["digital"]
	_expect(_tower_asset(digital_chapter) == "a.exclusive", "数字版 v1 独占塔保持旧图")
	var old_tower: Dictionary = _building(digital_chapter, TOWER_INSTANCE)
	_expect(int(old_tower.get("x", -1)) == _fixture_int(["buildings", "a", "x"], -1),
		"数字版 v1 独占塔坐标保持旧值")
	for tag in ["http", "zip"]:
		var reinstalled: Dictionary = chapters[tag]
		_expect(_tower_asset(reinstalled) == "a.exclusive", "%s 重装后独占塔保持旧图" % tag)
		_expect(_chapter_fingerprint(reinstalled) == _chapter_fingerprint(digital_chapter),
			"%s 重装后章节指纹与数字版 v1 一致" % tag)
	_expect(_chapter_fingerprint(live_chapter) != _chapter_fingerprint(digital_chapter), "live 与数字版章节指纹分离")

	# ---- 素材字节隔离：新图只在 live 私有库，旧图三来源可读 ----
	var new_sha := _image_sha("a.exclusive.v2")
	var old_sha := _image_sha("a.exclusive")
	var shared_sha := _image_sha("shared.banner")
	var live_bytes := _blob_bytes(live_chapter, new_sha)
	_expect(not live_bytes.is_empty() and StudioManifest.sha256_hex(live_bytes) == new_sha, "live 私有库可读 A 新图字节")
	var flat_root := str(_baseline["sync_root"]).path_join("releases").path_join("blobs")
	_expect(not FileAccess.file_exists(flat_root.path_join(new_sha)), "草稿新图未落共享 blob 库")
	_expect(FileAccess.file_exists(flat_root.path_join(old_sha)), "已发布旧图仍在共享 blob 库")
	_expect(FileAccess.file_exists(flat_root.path_join(shared_sha)), "共享图仍在共享 blob 库")
	for tag in ["digital", "http", "zip"]:
		var old_bytes := _blob_bytes(chapters[tag], old_sha)
		_expect(not old_bytes.is_empty() and StudioManifest.sha256_hex(old_bytes) == old_sha, "%s 旧图字节可读" % tag)
		_expect(_blob_bytes(chapters[tag], new_sha).is_empty(), "%s 不应能读草稿新图字节" % tag)

	# ---- 适配器：live 解新图，数字版解旧图 ----
	var live_adapter := UserAssetVisualAdapter.new(
		str(live_chapter.get("studio_asset_root", "")), str(live_chapter.get("studio_blob_root", "")))
	var new_descriptor: Dictionary = (live_chapter.get("user_assets", {}) as Dictionary).get("a.exclusive.v2", {})
	_expect(not new_descriptor.is_empty(), "live 关卡携带新图描述符")
	var new_visual: Dictionary = live_adapter.resolve_snapshot(new_descriptor.duplicate(true))
	_expect(not bool(new_visual.get("missing", true)), "live 适配器解析新图")
	var digital_adapter := UserAssetVisualAdapter.new(
		str(digital_chapter.get("studio_asset_root", "")), str(digital_chapter.get("studio_blob_root", "")))
	var old_descriptor: Dictionary = (digital_chapter.get("user_assets", {}) as Dictionary).get("a.exclusive", {})
	var old_visual: Dictionary = digital_adapter.resolve_snapshot(old_descriptor.duplicate(true))
	_expect(not bool(old_visual.get("missing", true)), "数字版适配器仍解析旧图")

	# ---- 续战恢复：档案/回合/战场损伤与 phase 1 一致 ----
	var session := CampaignSessionScript.new()
	session.configure_store_dir(_work.path_join("store_root"))
	var opened: Dictionary = session.open_studio_campaign(live, func(source: String) -> Dictionary:
		return local.load_level(live, source))
	_expect(bool(opened.get("ok", false)), "续战重新打开 live 战役：%s" % str(opened.get("error", "")))
	var loaded: Dictionary = session.load_profile(str(state.get("profile_id", "")))
	_expect(bool(loaded.get("ok", false)), "恢复档案：%s" % str(loaded.get("error", "")))
	var interrupted: Dictionary = session.get_interrupted_battle()
	_expect(str(interrupted.get("level_id", "")) == str(state.get("level_id", "")), "续战关卡一致")
	_expect(str(interrupted.get("token", "")) == str(state.get("token", "")), "出征令牌跨阶段保持")
	var restored_state: Dictionary = interrupted.get("state", {})
	_expect(int(restored_state.get("turn_number", 0)) == int(state.get("turn_number", 0)), "续战回合一致（T3 覆盖语义）")
	var restored_chapter: Dictionary = interrupted.get("chapter", {})
	var restored_hub := _first_unit(restored_chapter)
	_expect(int(restored_hub.get("exp", -1)) == int(state.get("hub_exp", -2)), "续战恢复战场损伤（经验）")
	_expect(int(restored_hub.get("hp", -1)) == int(state.get("hub_hp", -2)), "续战恢复战场损伤（HP）")
	var profile: Dictionary = session.get_profile()
	_expect(int(profile.get("gold", 0)) == int(state.get("gold", 0)), "续战金币一致")
	_expect((profile.get("roster", []) as Array).size() == int(state.get("roster_size", 0)), "续战队伍规模一致")
	_expect(JSON.stringify(_sorted(profile.get("inventory", {}))) == JSON.stringify(_sorted(state.get("inventory", {}))),
		"续战物品栏一致")

	# phase 1 出征时 live 塔仍是旧图（快照语义）；现在 live 已换新。
	_expect(str(state.get("live_tower_asset", "")) == "a.exclusive", "phase 1 出征时 live 塔为旧图（快照语义）")

	# ---- 完成续战结算，整环闭合 ----
	var receipt: Dictionary = session.settle_battle(str(interrupted.get("token", "")), &"win", restored_chapter)
	_expect(bool(receipt.get("ok", false)), "续战结算：%s" % str(receipt.get("error", "")))
	var settled_profile: Dictionary = session.get_profile()
	_expect((settled_profile.get("completed_levels", []) as Array).has(str(state.get("level_id", ""))), "首关完成入账")
	_release_session(session)
