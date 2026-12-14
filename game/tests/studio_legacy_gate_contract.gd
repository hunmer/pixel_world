## studio_legacy_gate_contract.gd — 本地同步读取通道按项目回退开关契约（计划§九 P7）。
## 覆盖：开关纯逻辑（注入优先级 / env 解析 / 大小写不敏感） /
##   单项目切旧通道不影响另一项目 / 旧新读同一数字版结果一致（含关卡 chapter） /
##   坏哈希（同尺寸篡改 / 缺文件）两通道均拒绝 / env 整批指定回退。
## 运行：godot --headless --path game --script res://tests/studio_legacy_gate_contract.gd
extends SceneTree

const ManifestScript := preload("res://scripts/studio/studio_manifest.gd")
const LocalSyncScript := preload("res://scripts/studio/studio_local_sync.gd")
const GateScript := preload("res://scripts/studio/studio_legacy_gate.gd")
const CacheScript := preload("res://scripts/studio/studio_blob_cache.gd")

const TMP := "res://.tmp/studio_legacy_gate_contract_tmp"
const PID := "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"
const OTHER_PID := "99999999-8888-7777-6666-555555555555"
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
	_teardown()
	if _fails.is_empty():
		print("STUDIO_LEGACY_GATE_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		for failure in _fails:
			printerr("STUDIO_LEGACY_GATE_CONTRACT_FAIL: " + failure)
		printerr("STUDIO_LEGACY_GATE_CONTRACT_FAILED checks=%d fails=%d" % [_checks, _fails.size()])
		quit(1)


func _run() -> void:
	_test_gate_logic()
	_test_channel_isolation()
	_test_equivalence()
	_test_bad_hash_rejected()
	_test_env_switch()


func _expect(cond: bool, msg: String) -> void:
	_checks += 1
	if not cond:
		_fails.append(msg)
		push_error("STUDIO_LEGACY_GATE_CONTRACT_FAIL: " + msg)


# ============================================================
# 夹具：两项目 × 各一个数字战役版本（共享扁平 blob 库）
# ============================================================

func _setup() -> void:
	OS.set_environment(GateScript.LEGACY_PROJECTS_ENV, "")
	_root = TMP.path_join("root")
	CacheScript.remove_tree(TMP)
	_write_json(_root.path_join("projects.json"), {
		"schemaVersion": 1,
		"projects": [
			{"id": OTHER_PID, "name": "另一个档案"},
			{"id": PID, "name": "内置战棋内容"},
		],
	})
	_write_json(_root.path_join("releases").path_join("server.json"),
		{"id": "local-gate-srv", "createdAt": "2026-12-14T00:00:00.000Z"})
	_write_json(_root.path_join("releases").path_join(PID).path_join("catalog.json"), {
		"projectId": PID, "nextVersion": 2, "recommendedVersion": "1",
		"releases": {"1": {"kind": "campaign"}},
	})
	_write_json(_root.path_join("releases").path_join(OTHER_PID).path_join("catalog.json"), {
		"projectId": OTHER_PID, "nextVersion": 2, "recommendedVersion": "1",
		"releases": {"1": {"kind": "campaign"}},
	})
	_serve_campaign_release(PID, "1")
	_serve_campaign_release(OTHER_PID, "1")


func _teardown() -> void:
	OS.set_environment(GateScript.LEGACY_PROJECTS_ENV, "")
	CacheScript.remove_tree(TMP)


func _serve_campaign_release(pid: String, version: String) -> void:
	var campaign := JSON.stringify(_campaign_document(pid)).to_utf8_buffer()
	var level := JSON.stringify(_level_document(pid)).to_utf8_buffer()
	_serve_blob(campaign)
	_serve_blob(level)
	_write_json(_release_dir(pid, version).path_join("manifest.json"), {
		"schemaVersion": 1, "projectId": pid, "version": version,
		"requires": ["battlefield.b2.v1", "builtin.content.v1", "campaign.v1"],
		"entry": {"kind": "campaign", "path": "campaign/campaign.json"},
		"files": [
			_file_row("campaign/campaign.json", campaign),
			_file_row("campaign/levels/1.json", level),
		],
	})


func _campaign_document(pid: String) -> Dictionary:
	return {
		"version": 1,
		"levels": [{"index": 0, "id": "l1", "name": "战役关（%s）" % pid.substr(0, 4),
			"source": "campaign/levels/1.json"}],
		"rewards": {},
	}


func _level_document(pid: String) -> Dictionary:
	return {
		"id": "gate_level_%s" % pid.replace("-", "").substr(0, 8),
		"name": "切换点关卡（%s）" % pid.substr(0, 4),
		"rows": ["............", "............"],
		"playerUnits": [{"class": "archer", "name": "探员", "level": 1, "x": 0, "y": 0}],
		"enemyUnits": [{"class": "berserker", "name": "靶子", "level": 1, "x": 2, "y": 1}],
		"user_assets": {WATCHTOWER_ID: _watchtower_descriptor()},
		"buildings": [{"asset_id": WATCHTOWER_ID, "instance_id": "t1", "rotation": 0, "x": 4, "y": 0}],
	}


## 素材描述符（与 game-archive 种子写入的内置瞭望塔同形；清单未声明
## user_assets.v1 时不触发素材校验，仅作为关卡数据原样携带）。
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


## manifest 输入条目（mediaType 驼峰，与服务器写盘一致；validate_manifest 负责规范化）。
func _file_row(path: String, bytes: PackedByteArray, media := "application/json") -> Dictionary:
	return {"path": path, "sha256": ManifestScript.sha256_hex(bytes), "size": bytes.size(), "mediaType": media}


func _serve_blob(bytes: PackedByteArray) -> String:
	var sha := ManifestScript.sha256_hex(bytes)
	_write_bytes(_flat_blob(sha), bytes)
	return sha


func _flat_blob(sha: String) -> String:
	return _root.path_join("releases").path_join("blobs").path_join(sha)


func _release_dir(pid: String, version: String) -> String:
	return _root.path_join("releases").path_join(pid).path_join("releases").path_join(version)


func _manifest_sha(pid: String, version: String, path: String) -> String:
	var manifest: Variant = JSON.parse_string(
		FileAccess.get_file_as_string(_release_dir(pid, version).path_join("manifest.json")))
	for raw in (manifest as Dictionary).get("files", []):
		if raw is Dictionary and String((raw as Dictionary).get("path", "")) == path:
			return String((raw as Dictionary)["sha256"])
	return ""


func _write_bytes(path: String, bytes: PackedByteArray) -> void:
	DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_buffer(bytes)
	file.close()


func _write_json(path: String, data: Dictionary) -> void:
	_write_bytes(path, JSON.stringify(data).to_utf8_buffer())


func _sync() -> LocalSyncScript:
	var local: LocalSyncScript = LocalSyncScript.new(_root)
	local.baked_base = TMP.path_join("baked")
	return local


func _comparable(result: Dictionary) -> Dictionary:
	var copy := result.duplicate(false)
	copy.erase("read_channel")
	return copy


func _deep_equal(a: Variant, b: Variant) -> bool:
	if typeof(a) != typeof(b):
		return false
	if a is Dictionary:
		var da: Dictionary = a
		var db: Dictionary = b
		if da.size() != db.size():
			return false
		for key in da:
			if not db.has(key) or not _deep_equal(da[key], db[key]):
				return false
		return true
	if a is Array:
		var aa: Array = a
		var ab: Array = b
		if aa.size() != ab.size():
			return false
		for i in aa.size():
			if not _deep_equal(aa[i], ab[i]):
				return false
		return true
	return a == b


# ============================================================
# 1) 开关纯逻辑
# ============================================================

func _test_gate_logic() -> void:
	var parsed := GateScript.parse_legacy_list("  AAAA , BbBb ")
	_expect(parsed.size() == 2 and parsed[0] == "aaaa" and parsed[1] == "bbbb",
		"env 列表解析：空白容忍 + 小写化")
	_expect(GateScript.parse_legacy_list("").is_empty() and GateScript.parse_legacy_list("   ").is_empty(),
		"env 列表解析：空串无项目")
	_expect(GateScript.uses_legacy(PID, {PID: true}), "注入 true → 旧通道")
	_expect(not GateScript.uses_legacy(PID, {PID: false}), "注入 false → 新通道")
	_expect(not GateScript.uses_legacy("", {}), "空项目 ID 不判旧通道")
	OS.set_environment(GateScript.LEGACY_PROJECTS_ENV, PID.to_upper() + "," + OTHER_PID)
	_expect(GateScript.uses_legacy(PID, {}), "env 指定（大小写不敏感）→ 旧通道")
	_expect(GateScript.uses_legacy(OTHER_PID, {}) and not GateScript.uses_legacy(PID, {PID: false}),
		"注入优先于 env")
	OS.set_environment(GateScript.LEGACY_PROJECTS_ENV, "")
	_expect(not GateScript.uses_legacy(PID, {}), "清空 env 后默认新通道")


# ============================================================
# 2) 单项目切旧通道，不影响另一项目
# ============================================================

func _test_channel_isolation() -> void:
	var local := _sync()
	local.legacy_overrides = {PID: true}
	var fixed: Dictionary = local.load_project(PID, "1")
	_expect(bool(fixed.get("ok", false)), "固定档案切旧通道加载成功: %s" % fixed.get("error", ""))
	_expect(String(fixed.get("read_channel", "")) == "legacy", "固定档案按指定走旧通道")
	var other: Dictionary = local.load_project(OTHER_PID, "1")
	_expect(bool(other.get("ok", false)), "另一档案不受影响加载成功: %s" % other.get("error", ""))
	_expect(String(other.get("read_channel", "")) == "sdk", "另一档案仍走新（默认）通道")


# ============================================================
# 3) 旧新读同一数字版结果一致
# ============================================================

func _test_equivalence() -> void:
	var legacy_sync := _sync()
	legacy_sync.legacy_overrides = {PID: true}
	var sdk_sync := _sync()
	var legacy: Dictionary = legacy_sync.load_project(PID, "1")
	var sdk: Dictionary = sdk_sync.load_project(PID, "1")
	_expect(bool(legacy.get("ok", false)) and bool(sdk.get("ok", false)),
		"两通道同数字版均加载成功：%s / %s" % [legacy.get("error", ""), sdk.get("error", "")])
	_expect(String(legacy.get("read_channel", "")) == "legacy" and String(sdk.get("read_channel", "")) == "sdk",
		"两通道结果各自标记实际通道")
	_expect(_deep_equal(_comparable(legacy), _comparable(sdk)),
		"旧新通道同数字版结果一致（除通道标记外深度相等）")
	var legacy_level: Dictionary = legacy_sync.load_level(legacy, "campaign/levels/1.json")
	var sdk_level: Dictionary = sdk_sync.load_level(sdk, "campaign/levels/1.json")
	_expect(bool(legacy_level.get("ok", false)) and bool(sdk_level.get("ok", false)),
		"两通道关卡惰性加载均成功：%s / %s" % [legacy_level.get("error", ""), sdk_level.get("error", "")])
	_expect(String(legacy_level.get("read_channel", "")) == "legacy" and String(sdk_level.get("read_channel", "")) == "sdk",
		"关卡加载同样按项目选通道")
	_expect(_deep_equal(legacy_level.get("chapter", {}), sdk_level.get("chapter", {})),
		"两通道关卡 chapter 一致")


# ============================================================
# 4) 坏哈希两通道均拒绝
# ============================================================

func _test_bad_hash_rejected() -> void:
	var campaign_sha := _manifest_sha(PID, "1", "campaign/campaign.json")
	var level_sha := _manifest_sha(PID, "1", "campaign/levels/1.json")
	var campaign_original := FileAccess.get_file_as_bytes(_flat_blob(campaign_sha))
	var level_original := FileAccess.get_file_as_bytes(_flat_blob(level_sha))
	var legacy_sync := _sync()
	legacy_sync.legacy_overrides = {PID: true}
	var sdk_sync := _sync()
	# 同尺寸篡改入口字节（哈希不符）：两通道都拒绝。
	var corrupted := campaign_original.duplicate()
	corrupted[10] = (int(corrupted[10]) + 1) % 256
	_write_bytes(_flat_blob(campaign_sha), corrupted)
	var legacy_rejected: Dictionary = legacy_sync.load_project(PID, "1")
	_expect(not bool(legacy_rejected.get("ok", false)) and String(legacy_rejected.get("error", "")).contains("哈希"),
		"旧通道拒绝篡改的入口字节：%s" % legacy_rejected.get("error", ""))
	var sdk_rejected: Dictionary = sdk_sync.load_project(PID, "1")
	_expect(not bool(sdk_rejected.get("ok", false)) and String(sdk_rejected.get("error", "")).contains("哈希"),
		"新通道拒绝篡改的入口字节：%s" % sdk_rejected.get("error", ""))
	# 单项目坏哈希不影响另一项目（blob 按哈希独立）。
	var other: Dictionary = sdk_sync.load_project(OTHER_PID, "1")
	_expect(bool(other.get("ok", false)), "固定档案坏哈希不影响另一档案加载")
	_write_bytes(_flat_blob(campaign_sha), campaign_original)
	# 关卡篡改：先以干净字节整包加载（校验通过），再篡改关卡 blob，
	# 惰性加载时两通道都拒绝（load_project 已捕获的清单 + 读时复核）。
	var legacy_result: Dictionary = legacy_sync.load_project(PID, "1")
	var sdk_result: Dictionary = sdk_sync.load_project(PID, "1")
	_expect(bool(legacy_result.get("ok", false)) and bool(sdk_result.get("ok", false)),
		"篡改关卡前两通道整包校验通过")
	var broken_level := level_original.duplicate()
	broken_level[4] = (int(broken_level[4]) + 1) % 256
	_write_bytes(_flat_blob(level_sha), broken_level)
	var legacy_level_bad: Dictionary = legacy_sync.load_level(legacy_result, "campaign/levels/1.json")
	_expect(not bool(legacy_level_bad.get("ok", false)) and String(legacy_level_bad.get("error", "")).contains("哈希"),
		"旧通道拒绝篡改关卡：%s" % legacy_level_bad.get("error", ""))
	var sdk_level_bad: Dictionary = sdk_sync.load_level(sdk_result, "campaign/levels/1.json")
	_expect(not bool(sdk_level_bad.get("ok", false)) and String(sdk_level_bad.get("error", "")).contains("哈希"),
		"新通道拒绝篡改关卡：%s" % sdk_level_bad.get("error", ""))
	# 缺文件（存在性核对）：整包加载后删除关卡 blob，两通道惰性加载都拒绝。
	_write_bytes(_flat_blob(level_sha), level_original)
	legacy_result = legacy_sync.load_project(PID, "1")
	sdk_result = sdk_sync.load_project(PID, "1")
	_expect(bool(legacy_result.get("ok", false)) and bool(sdk_result.get("ok", false)),
		"删除关卡前两通道整包校验通过")
	DirAccess.remove_absolute(_flat_blob(level_sha))
	var legacy_missing: Dictionary = legacy_sync.load_level(legacy_result, "campaign/levels/1.json")
	_expect(not bool(legacy_missing.get("ok", false)) and String(legacy_missing.get("error", "")).contains("缺少"),
		"旧通道拒绝缺失关卡文件：%s" % legacy_missing.get("error", ""))
	var sdk_missing: Dictionary = sdk_sync.load_level(sdk_result, "campaign/levels/1.json")
	_expect(not bool(sdk_missing.get("ok", false)) and String(sdk_missing.get("error", "")).contains("缺少"),
		"新通道拒绝缺失关卡文件：%s" % sdk_missing.get("error", ""))
	_write_bytes(_flat_blob(level_sha), level_original)
	var restored_legacy: Dictionary = legacy_sync.load_project(PID, "1")
	var restored_sdk: Dictionary = sdk_sync.load_project(PID, "1")
	_expect(bool(restored_legacy.get("ok", false)) and bool(restored_sdk.get("ok", false)),
		"复原字节后两通道均可正常加载")


# ============================================================
# 5) env 整批指定回退
# ============================================================

func _test_env_switch() -> void:
	OS.set_environment(GateScript.LEGACY_PROJECTS_ENV, OTHER_PID)
	var local := _sync()
	var other: Dictionary = local.load_project(OTHER_PID, "1")
	_expect(bool(other.get("ok", false)) and String(other.get("read_channel", "")) == "legacy",
		"env 指定的档案走旧通道：%s" % other.get("error", ""))
	var fixed: Dictionary = local.load_project(PID, "1")
	_expect(bool(fixed.get("ok", false)) and String(fixed.get("read_channel", "")) == "sdk",
		"env 未指定的档案仍走新通道：%s" % fixed.get("error", ""))
	OS.set_environment(GateScript.LEGACY_PROJECTS_ENV, "")
