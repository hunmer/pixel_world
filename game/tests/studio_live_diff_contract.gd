## studio_live_diff_contract.gd — P1 实时差异检查契约（studio_live_diff.gd）。
## 覆盖（对应 docs/plans/godot_content_sdk.md P1 矩阵）：
##   S0 基线：两关均 none，返回结构与 installed 新一代字段完整；
##   S1 仅 B 关数据变化 → A 关 none / B 关 reload（隔离）；
##   S2 A 关数据变化 → reload：chapter 已校验已解析、素材根注入、installed/新指纹；
##   S3 A 关引用素材字节变化（整库注入到所有关）→ 仅 A 关 reload + changed_assets；
##   S4 武器素材变化（无显式引用）→ 所有关 reload（全武器规则）；
##   S5 描述符无关字段变化（名称/标签/时间戳）→ none（挥发字段免疫）；
##   S6 描述符表现字段变化（render 锚点，sha 不变）→ reload；
##   S7 改回原值 → none（幂等）；
##   S8 删除 A 关 / S9 重排 / S10 全局字段变化 / S11 内容快照变化 → reenter（禁止套用旧序号）；
##   S12 清单属其他档案 → reenter；
##   S13 清单缺失 / S14 清单 JSON 损坏 / S15 清单结构非法 / S16 blob 缺失 → unavailable；
##   S17 索引缺失 → 客户端回退推导（结果仍正确，index_used=false）；
##   S18 过期索引（文件名对不上内容）→ 拒绝索引回退推导；
##   S19 已应用侧依赖缺失 / S20 候选侧依赖缺失 → unavailable（明确提示，保持现状）；
##   S21 输入不完整（无 level_id / 非 live）→ unavailable；
##   S23 后台线程并发调用冒烟（watcher 的调用方式）。
## 运行：godot --headless --path game --script res://tests/studio_live_diff_contract.gd
extends SceneTree

const DiffScript := preload("res://scripts/studio/studio_live_diff.gd")
const ManifestScript := preload("res://scripts/studio/studio_manifest.gd")

const TMP := "res://.tmp/studio_live_diff_contract_tmp"
const PID := "11111111-2222-3333-4444-555555555555"
const OTHER_PID := "99999999-8888-7777-6666-555555555555"
const SERVER_ID := "srv_diff_fixture"
const LEVEL_A := "l_a"
const LEVEL_B := "l_b"
const A_SOURCE := "campaign/levels/1.json"
const B_SOURCE := "campaign/levels/2.json"
const ENTRY_PATH := "campaign/campaign.json"
const CONTENT_PATH := "campaign/content.json"
const LIBRARY_PATH := "assets/library.json"
const TOWER := "b_tower"
const BANNER := "b_banner"
const SWORD := "w_sword"

var _checks := 0
var _fails: Array[String] = []
var _root := ""


func _initialize() -> void:
	call_deferred("_run_and_quit")


func _run_and_quit() -> void:
	_setup()
	_test_baseline()
	_test_b_only_change()
	_test_a_data_change()
	_test_a_asset_bytes_change()
	_test_weapon_rule_change()
	_test_volatile_descriptor_change()
	_test_render_change()
	_test_revert_to_original()
	_test_level_removed()
	_test_level_reorder()
	_test_campaign_scalar_change()
	_test_content_snapshot_change()
	_test_project_mismatch()
	_test_manifest_missing()
	_test_manifest_corrupt()
	_test_manifest_schema_broken()
	_test_blob_missing()
	_test_index_missing_fallback()
	_test_stale_index_fallback()
	_test_applied_dependency_missing()
	_test_candidate_dependency_missing()
	_test_incomplete_input()
	_test_background_thread_smoke()
	_teardown()
	if _fails.is_empty():
		print("STUDIO_LIVE_DIFF_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		for failure in _fails:
			printerr("STUDIO_LIVE_DIFF_CONTRACT_FAIL: " + failure)
		printerr("STUDIO_LIVE_DIFF_CONTRACT_FAILED checks=%d fails=%d" % [_checks, _fails.size()])
		quit(1)


func _expect(cond: bool, msg: String) -> void:
	_checks += 1
	if not cond:
		_fails.append(msg)
		push_error("STUDIO_LIVE_DIFF_CONTRACT_FAIL: " + msg)


func _setup() -> void:
	_root = ProjectSettings.globalize_path(TMP)
	_rm_tree(_root)
	DirAccess.make_dir_recursive_absolute(_root.path_join("releases"))
	_write_json(_root.path_join("releases").path_join("server.json"), {"id": SERVER_ID})


func _teardown() -> void:
	_rm_tree(_root)


# ============================================================
# 场景
# ============================================================

func _test_baseline() -> void:
	var gen := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var result_a: Dictionary = DiffScript.check(gen["applied_a"])
	_expect(String(result_a.get("status", "")) == "none", "S0 A 关基线应 none，实得 %s（%s）" % [result_a.get("status", ""), result_a.get("reason", "")])
	_expect(not String(result_a.get("fingerprint", "")).is_empty(), "S0 A 关基线应返回本关指纹")
	var installed: Dictionary = result_a.get("installed", {})
	_expect(installed.get("level_id", "") == LEVEL_A and installed.get("root", "") == _root, "S0 none 仍应携带新一代 installed（root+level_id）")
	_expect(installed.get("version", "") == "live" and installed.get("project_id", "") == PID and installed.get("server_id", "") == SERVER_ID, "S0 installed 身份字段完整")
	_expect((installed.get("manifest", {}) as Dictionary).get("files", []).size() > 0 and (installed.get("campaign_document", {}) as Dictionary).get("levels", []).size() == 2, "S0 installed 携带清单与战役文档")
	_expect(bool(result_a.get("detail", {}).get("index_used", false)), "S0 基线应使用服务器索引")
	var result_b: Dictionary = DiffScript.check(gen["applied_b"])
	_expect(String(result_b.get("status", "")) == "none", "S0 B 关基线应 none")
	_expect(not String(result_a.get("fingerprint", "")).is_empty() and String(result_a.get("fingerprint", "")) != String(result_b.get("fingerprint", "")), "S0 两关指纹应互不相同")


func _test_b_only_change() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var level_b: Dictionary = _default_level_b()
	level_b["name"] = "B 战场（已改名）"
	_build_generation(_default_level_a(), level_b, _default_assets(), _default_campaign(), _default_content(), true)
	var result_a: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result_a.get("status", "")) == "none", "S1 仅 B 关数据变化时 A 关应 none（隔离），实得 %s" % result_a.get("status", ""))
	var result_b: Dictionary = DiffScript.check(gen0["applied_b"])
	_expect(String(result_b.get("status", "")) == "reload", "S1 B 关数据变化应 reload，实得 %s" % result_b.get("status", ""))


func _test_a_data_change() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var level_a: Dictionary = _default_level_a()
	level_a["enemyUnits"][0]["level"] = 9
	_build_generation(level_a, _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var result: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result.get("status", "")) == "reload", "S2 A 关数据变化应 reload，实得 %s（%s）" % [result.get("status", ""), result.get("reason", "")])
	var chapter: Dictionary = result.get("chapter", {})
	_expect(String((chapter.get("victory", {}) as Dictionary).get("type", "")) == "rout", "S2 reload 应返回已解析 chapter（victory.rout）")
	_expect(int(chapter.get("width", 0)) == 3 and (chapter.get("user_assets", {}) as Dictionary).has(TOWER), "S2 chapter 携带地图与素材快照")
	_expect(String(chapter.get("studio_blob_root", "")).ends_with(PID.path_join("live")), "S2 chapter 注入 live 字节根（studio_blob_root）")
	_expect(not String(chapter.get("studio_asset_root", "")).is_empty(), "S2 chapter 注入烘焙根（studio_asset_root）")
	var detail: Dictionary = result.get("detail", {})
	_expect(String(detail.get("data_fingerprint", "")) != String(detail.get("applied_data_fingerprint", "")), "S2 数据指纹应变化")
	_expect((detail.get("changed_assets", []) as Array).is_empty(), "S2 纯数据变化不涉及素材")
	var installed: Dictionary = result.get("installed", {})
	_expect(installed.get("level_id", "") == LEVEL_A and (installed.get("manifest", {}) as Dictionary).get("files", []).size() > 0, "S2 reload 携带新一代 installed")
	var reason: String = String(result.get("reason", ""))
	_expect(not reason.is_empty() and not reason.contains("素材"), "S2 reload 原因不应提及素材")


func _test_a_asset_bytes_change() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var assets: Dictionary = _default_assets()
	var tower: Dictionary = (assets[TOWER] as Dictionary).duplicate(true)
	tower["sha256"] = ManifestScript.sha256_hex("tower-image-v2".to_utf8_buffer())
	tower["bytes"] = "tower-image-v2".to_utf8_buffer().size()
	assets[TOWER] = tower
	_build_generation(_default_level_a(), _default_level_b(), assets, _default_campaign(), _default_content(), true)
	var result_a: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result_a.get("status", "")) == "reload", "S3 A 关引用素材字节变化应 reload，实得 %s" % result_a.get("status", ""))
	var changed: Array = result_a.get("detail", {}).get("changed_assets", [])
	_expect(changed.size() == 1 and String(changed[0]) == TOWER, "S3 changed_assets 应只含 %s，实得 %s" % [TOWER, str(changed)])
	_expect(String(result_a.get("reason", "")).contains(TOWER), "S3 reload 原因应点名素材")
	var result_b: Dictionary = DiffScript.check(gen0["applied_b"])
	_expect(String(result_b.get("status", "")) == "none", "S3 整库注入下未引用素材变化不影响 B 关（本关作用域），实得 %s" % result_b.get("status", ""))


func _test_weapon_rule_change() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var assets: Dictionary = _default_assets()
	var sword: Dictionary = (assets[SWORD] as Dictionary).duplicate(true)
	sword["sha256"] = ManifestScript.sha256_hex("sword-image-v2".to_utf8_buffer())
	sword["bytes"] = "sword-image-v2".to_utf8_buffer().size()
	assets[SWORD] = sword
	_build_generation(_default_level_a(), _default_level_b(), assets, _default_campaign(), _default_content(), true)
	var result_a: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result_a.get("status", "")) == "reload", "S4 武器素材变化应影响无显式引用的 A 关（全武器规则），实得 %s" % result_a.get("status", ""))
	var result_b: Dictionary = DiffScript.check(gen0["applied_b"])
	_expect(String(result_b.get("status", "")) == "reload", "S4 武器素材变化应影响 B 关，实得 %s" % result_b.get("status", ""))


func _test_volatile_descriptor_change() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var assets: Dictionary = _default_assets()
	var tower: Dictionary = (assets[TOWER] as Dictionary).duplicate(true)
	tower["name"] = "改名后的塔"
	tower["tags"] = ["renamed", "volatile"]
	tower["updated_ms"] = 999999
	assets[TOWER] = tower
	_build_generation(_default_level_a(), _default_level_b(), assets, _default_campaign(), _default_content(), true)
	var result_a: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result_a.get("status", "")) == "none", "S5 描述符无关字段（名称/标签/时间戳）变化应 none，实得 %s" % result_a.get("status", ""))


func _test_render_change() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var assets: Dictionary = _default_assets()
	var tower: Dictionary = (assets[TOWER] as Dictionary).duplicate(true)
	var render: Dictionary = (tower["render"] as Dictionary).duplicate(true)
	render["pivot"] = {"x": 0.25, "y": 0.75}
	tower["render"] = render
	assets[TOWER] = tower
	_build_generation(_default_level_a(), _default_level_b(), assets, _default_campaign(), _default_content(), true)
	var result_a: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result_a.get("status", "")) == "reload", "S6 表现字段（render 锚点，sha 不变）变化应 reload，实得 %s" % result_a.get("status", ""))
	var changed: Array = result_a.get("detail", {}).get("changed_assets", [])
	_expect(changed.size() == 1 and String(changed[0]) == TOWER, "S6 changed_assets 应含 %s" % TOWER)
	var result_b: Dictionary = DiffScript.check(gen0["applied_b"])
	_expect(String(result_b.get("status", "")) == "none", "S6 B 关不受未引用素材表现字段影响")


func _test_revert_to_original() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var level_a: Dictionary = _default_level_a()
	level_a["name"] = "A 战场（临时改名）"
	_build_generation(level_a, _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var changed: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(changed.get("status", "")) == "reload", "S7 前置：改名后应 reload")
	_build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var reverted: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(reverted.get("status", "")) == "none", "S7 改回原值后应 none（幂等，与服务器 unchanged 重建一致），实得 %s" % reverted.get("status", ""))


func _test_level_removed() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var campaign: Dictionary = _default_campaign()
	(campaign["levels"] as Array).remove_at(0)
	_build_generation(_default_level_a(), _default_level_b(), _default_assets(), campaign, _default_content(), true)
	var result_a: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result_a.get("status", "")) == "reenter", "S8 删除 A 关应 reenter，实得 %s" % result_a.get("status", ""))
	_expect(String(result_a.get("reason", "")).contains("重新载入"), "S8 reenter 原因应引导重进")
	_expect((result_a.get("chapter", {}) as Dictionary).is_empty(), "S8 reenter 不返回 chapter")
	var result_b: Dictionary = DiffScript.check(gen0["applied_b"])
	_expect(String(result_b.get("status", "")) == "reenter", "S8 战役结构变化（删关）对幸存 B 关同样提示重进（与重排同口径），实得 %s" % result_b.get("status", ""))


func _test_level_reorder() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var campaign: Dictionary = _default_campaign()
	var levels: Array = campaign["levels"]
	levels.reverse()
	_build_generation(_default_level_b(), _default_level_a(), _default_assets(), campaign, _default_content(), true)
	var result_a: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result_a.get("status", "")) == "reenter", "S9 重排关卡应 reenter（禁止套用旧序号），实得 %s" % result_a.get("status", ""))


func _test_campaign_scalar_change() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var campaign: Dictionary = _default_campaign()
	campaign["rewards"] = {"gold": 5}
	_build_generation(_default_level_a(), _default_level_b(), _default_assets(), campaign, _default_content(), true)
	var result_a: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result_a.get("status", "")) == "reenter", "S10 战役全局字段变化应 reenter，实得 %s" % result_a.get("status", ""))


func _test_content_snapshot_change() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	_build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), '{"version": 1, "skills": {"heal": {"mp": 9}}}', true)
	var result_a: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result_a.get("status", "")) == "reenter", "S11 内容快照字节变化应 reenter，实得 %s" % result_a.get("status", ""))


func _test_project_mismatch() -> void:
	var gen := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	# 清单本身改属其他档案（重写字节，索引按 sha 失配自动回退推导）。
	var manifest_file := _live_dir().path_join("manifest.json")
	var raw: Variant = JSON.parse_string(FileAccess.get_file_as_bytes(manifest_file).get_string_from_utf8())
	(raw as Dictionary)["projectId"] = OTHER_PID
	_write_json(manifest_file, raw)
	var result: Dictionary = DiffScript.check(gen["applied_a"])
	_expect(String(result.get("status", "")) == "reenter", "S12 清单属其他档案应 reenter，实得 %s" % result.get("status", ""))
	DirAccess.remove_absolute(manifest_file)
	_build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)


func _test_manifest_missing() -> void:
	var gen := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var manifest_file := _live_dir().path_join("manifest.json")
	DirAccess.remove_absolute(manifest_file)
	var result: Dictionary = DiffScript.check(gen["applied_a"])
	_expect(String(result.get("status", "")) == "unavailable", "S13 清单缺失应 unavailable（保持现状不提示），实得 %s" % result.get("status", ""))


func _test_manifest_corrupt() -> void:
	var gen := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var file := FileAccess.open(_live_dir().path_join("manifest.json"), FileAccess.WRITE)
	file.store_string("{not-json")
	file.close()
	var result: Dictionary = DiffScript.check(gen["applied_a"])
	_expect(String(result.get("status", "")) == "unavailable", "S14 清单 JSON 损坏应 unavailable，实得 %s" % result.get("status", ""))


func _test_manifest_schema_broken() -> void:
	var gen := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var raw: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(_live_dir().path_join("manifest.json")))
	var files: Array = raw["files"]
	files[0].erase("sha256")
	_write_json(_live_dir().path_join("manifest.json"), raw)
	var result: Dictionary = DiffScript.check(gen["applied_a"])
	_expect(String(result.get("status", "")) == "unavailable", "S15 清单结构非法应 unavailable，实得 %s" % result.get("status", ""))


func _test_blob_missing() -> void:
	var gen := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var raw: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(_live_dir().path_join("manifest.json")))
	var missing_sha := String((raw["files"][0] as Dictionary)["sha256"])
	var blob_file := _live_dir().path_join("blobs").path_join(missing_sha)
	var backup := FileAccess.get_file_as_bytes(blob_file)
	DirAccess.remove_absolute(blob_file)
	var result: Dictionary = DiffScript.check(gen["applied_a"])
	_expect(String(result.get("status", "")) == "unavailable", "S16 blob 缺失（半写/损坏）应 unavailable，实得 %s" % result.get("status", ""))
	var restored := FileAccess.open(blob_file, FileAccess.WRITE)
	restored.store_buffer(backup)
	restored.close()
	var after: Dictionary = DiffScript.check(gen["applied_a"])
	_expect(String(after.get("status", "")) == "none", "S16 blob 复原后应恢复 none")


func _test_index_missing_fallback() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	_rm_tree(_live_dir().path_join("index"))
	var result_a: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result_a.get("status", "")) == "none", "S17 索引缺失时回退推导应仍判 none，实得 %s" % result_a.get("status", ""))
	_expect(not bool(result_a.get("detail", {}).get("index_used", true)), "S17 回退时应标记 index_used=false")
	var level_a: Dictionary = _default_level_a()
	level_a["name"] = "A 战场（无索引更新）"
	_build_generation(level_a, _default_level_b(), _default_assets(), _default_campaign(), _default_content(), false)
	var result_changed: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result_changed.get("status", "")) == "reload", "S17 无索引时数据变化仍应 reload（客户端回退推导），实得 %s" % result_changed.get("status", ""))


func _test_stale_index_fallback() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var old_index_file := _live_dir().path_join("index").path_join("%s.json" % String(gen0["manifest_sha"]))
	var stale_payload: Variant = JSON.parse_string(FileAccess.get_file_as_string(old_index_file))
	var level_a: Dictionary = _default_level_a()
	level_a["name"] = "A 战场（过期索引场景）"
	var gen1 := _build_generation(level_a, _default_level_b(), _default_assets(), _default_campaign(), _default_content(), false)
	var new_index_file := _live_dir().path_join("index").path_join("%s.json" % String(gen1["manifest_sha"]))
	_write_json(new_index_file, stale_payload)
	var result: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result.get("status", "")) == "reload", "S18 过期索引（fileSha256 对不上）应拒绝并回退推导，结果仍 reload，实得 %s" % result.get("status", ""))
	_expect(not bool(result.get("detail", {}).get("index_used", true)), "S18 过期索引不得标记 index_used")


func _test_applied_dependency_missing() -> void:
	var level_a: Dictionary = _default_level_a()
	(level_a["props"] as Array).append({"x": 2, "y": 0, "asset_id": "b_ghost"})
	var gen := _build_generation(level_a, _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var result: Dictionary = DiffScript.check(gen["applied_a"])
	_expect(String(result.get("status", "")) == "unavailable", "S19 已应用快照依赖缺失应 unavailable（保持现状不提示），实得 %s" % result.get("status", ""))


func _test_candidate_dependency_missing() -> void:
	var gen0 := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var level_a: Dictionary = _default_level_a()
	(level_a["props"] as Array).append({"x": 2, "y": 0, "asset_id": "b_ghost"})
	_build_generation(level_a, _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var result: Dictionary = DiffScript.check(gen0["applied_a"])
	_expect(String(result.get("status", "")) == "unavailable", "S20 候选内容依赖缺失应 unavailable，实得 %s" % result.get("status", ""))


func _test_incomplete_input() -> void:
	var gen := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var no_level: Dictionary = (gen["applied_a"] as Dictionary).duplicate(true)
	no_level.erase("level_id")
	var result_no_level: Dictionary = DiffScript.check(no_level)
	_expect(String(result_no_level.get("status", "")) == "unavailable", "S21 缺少 level_id 应 unavailable")
	var not_live: Dictionary = (gen["applied_a"] as Dictionary).duplicate(true)
	not_live["version"] = "3"
	var result_not_live: Dictionary = DiffScript.check(not_live)
	_expect(String(result_not_live.get("status", "")) == "unavailable", "S21 非 live 来源应 unavailable（不在热更新范围）")
	var no_root: Dictionary = (gen["applied_a"] as Dictionary).duplicate(true)
	no_root.erase("root")
	var result_no_root: Dictionary = DiffScript.check(no_root)
	_expect(String(result_no_root.get("status", "")) == "unavailable", "S21 缺少数据根应 unavailable")


func _test_background_thread_smoke() -> void:
	var gen := _build_generation(_default_level_a(), _default_level_b(), _default_assets(), _default_campaign(), _default_content(), true)
	var results: Array = []
	var task_a := WorkerThreadPool.add_task(func() -> void:
		results.append(DiffScript.check(gen["applied_a"])))
	var task_b := WorkerThreadPool.add_task(func() -> void:
		results.append(DiffScript.check(gen["applied_b"])))
	WorkerThreadPool.wait_for_task_completion(task_a)
	WorkerThreadPool.wait_for_task_completion(task_b)
	_expect(results.size() == 2, "S23 后台线程并发调用应全部返回")
	for entry: Variant in results:
		var status := String((entry as Dictionary).get("status", ""))
		_expect(status == "none", "S23 后台线程结果应 none，实得 %s" % status)


# ============================================================
# 夹具构造（与 server/live-sync.mjs 的 live 产物同构）
# ============================================================

func _live_dir() -> String:
	return _root.path_join("releases").path_join(PID).path_join("live")


func _default_content() -> String:
	return '{"version": 1, "skills": {}}'


func _default_campaign() -> Dictionary:
	return {
		"version": 1,
		"name": "实时差异契约战役",
		"levels": [
			{"index": 1, "id": LEVEL_A, "name": "A 关", "source": A_SOURCE},
			{"index": 2, "id": LEVEL_B, "name": "B 关", "source": B_SOURCE},
		],
		"rewards": {},
	}


func _default_assets() -> Dictionary:
	return {
		TOWER: _asset(TOWER, "building", "tower-image-v1"),
		BANNER: _asset(BANNER, "building", "banner-image-v1"),
		SWORD: _asset(SWORD, "weapon", "sword-image-v1", true),
	}


func _asset(id: String, kind: String, bytes_text: String, with_weapon := false) -> Dictionary:
	var bytes := bytes_text.to_utf8_buffer()
	var descriptor := {
		"id": id,
		"kind": kind,
		"width": 64,
		"height": 64,
		"bytes": bytes.size(),
		"sha256": ManifestScript.sha256_hex(bytes),
		"name": "契约素材 %s" % id,
		"tags": ["fixture"],
		"render": {"mode": "full", "pivot": {"x": 0.5, "y": 1.0}},
		"saved": true,
		"updated_ms": 100,
	}
	if with_weapon:
		descriptor["weapon"] = {"slots": ["weapon"]}
	return descriptor


func _default_level_a() -> Dictionary:
	return {
		"id": "level_a",
		"name": "A 战场",
		"rows": ["...", "...", "..."],
		"victory": {"type": "rout"},
		"playerUnits": [{"class": "swordsman", "name": "罗兰", "level": 3, "x": 1, "y": 1}],
		"enemyUnits": [{"class": "berserker", "name": "血斧", "level": 2, "x": 1, "y": 0}],
		"props": [{"x": 0, "y": 0, "asset_id": TOWER}],
		"dialogues": [
			{"id": "d0", "speaker": "旁白", "text": "开战。", "next": "d1"},
			{"id": "d1", "speaker": "罗兰", "text": "塔还在。", "left_portrait": "%s#avatar" % TOWER, "voice": "%s#voice:greet" % TOWER},
		],
	}


func _default_level_b() -> Dictionary:
	return {
		"id": "level_b",
		"name": "B 战场",
		"rows": ["...", "...", "..."],
		"victory": {"type": "defend_turns", "turns": 3},
		"playerUnits": [{"class": "archer", "name": "琳", "level": 3, "x": 1, "y": 1}],
		"enemyUnits": [{"class": "berserker", "name": "斧手", "level": 2, "x": 1, "y": 0}],
		"props": [{"x": 0, "y": 0, "asset_id": BANNER}],
	}


## 写一代实时产物（清单 + 扁平 blob + 可选索引），返回该代的 applied 快照组。
## 文件路径/序号/索引结构与 server/live-sync.mjs 的 buildCampaignLive 产物同构。
func _build_generation(level_a: Dictionary, level_b: Dictionary, assets: Dictionary, campaign: Dictionary, content_text: String, write_index: bool) -> Dictionary:
	var live_dir := _live_dir()
	DirAccess.make_dir_recursive_absolute(live_dir.path_join("blobs"))
	DirAccess.make_dir_recursive_absolute(live_dir.path_join("index"))

	# 整库注入：每关文档都带全部素材描述符（与 publishedDocument 现状一致）。
	var docs := {A_SOURCE: level_a, B_SOURCE: level_b}
	for source: String in docs:
		(docs[source] as Dictionary)["user_assets"] = assets.duplicate(true)

	var files: Array = []
	var blobs := {}
	var add_file := func(path: String, bytes: PackedByteArray, media_type: String) -> void:
		var sha := ManifestScript.sha256_hex(bytes)
		files.append({"path": path, "sha256": sha, "size": bytes.size(), "mediaType": media_type})
		blobs[sha] = bytes

	add_file.call(ENTRY_PATH, JSON.stringify(campaign, "\t").to_utf8_buffer(), "application/json")
	var level_files: Array = []
	for source: String in docs:
		var bytes := JSON.stringify(docs[source], "\t").to_utf8_buffer()
		add_file.call(source, bytes, "application/json")
		level_files.append(files[files.size() - 1])
	add_file.call(CONTENT_PATH, content_text.to_utf8_buffer(), "application/json")

	var sorted_assets: Array = []
	for id: String in assets:
		sorted_assets.append((assets[id] as Dictionary).duplicate(true))
	sorted_assets.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return String(a["id"]) < String(b["id"]))
	var library_bytes := JSON.stringify({"version": 1, "updated_ms": 12345, "settings": {}, "assets": sorted_assets}, "\t").to_utf8_buffer()
	add_file.call(LIBRARY_PATH, library_bytes, "application/json")
	for id: String in assets:
		var descriptor: Dictionary = assets[id]
		# 内容寻址伪字节（sha256 与字节一一对应，路径按服务器两层目录约定）。
		add_file.call("blobs/%s/%s" % [String(descriptor["sha256"]).substr(0, 2), String(descriptor["sha256"])], _bytes_for_sha(String(descriptor["sha256"])), "application/octet-stream")

	var raw := {
		"schemaVersion": 1,
		"kind": "campaign",
		"projectId": PID,
		"version": "live",
		"levelsKey": "live",
		"record": {"kind": "live", "sourceVersion": "1"},
		"requires": ["battlefield.b2.v1", "builtin.content.v1", "campaign.v1", "project_content.v1", "user_assets.v1"],
		"entry": {"kind": "campaign", "path": ENTRY_PATH},
		"levels": [
			{"levelId": LEVEL_A, "campaignId": null, "levelRevision": 1, "mapId": "m_a", "mapRevision": 1, "path": A_SOURCE, "id": LEVEL_A, "name": "A 关"},
			{"levelId": LEVEL_B, "campaignId": null, "levelRevision": 1, "mapId": "m_b", "mapRevision": 1, "path": B_SOURCE, "id": LEVEL_B, "name": "B 关"},
		],
		"files": files,
	}
	var manifest_bytes := (JSON.stringify(raw, "\t") + "\n").to_utf8_buffer()
	var manifest_file := live_dir.path_join("manifest.json")
	var writer := FileAccess.open(manifest_file, FileAccess.WRITE)
	writer.store_buffer(manifest_bytes)
	writer.close()
	for sha: String in blobs:
		var blob_path := live_dir.path_join("blobs").path_join(sha)
		if not FileAccess.file_exists(blob_path):
			var blob_writer := FileAccess.open(blob_path, FileAccess.WRITE)
			blob_writer.store_buffer(blobs[sha])
			blob_writer.close()

	if write_index:
		var manifest_sha := ManifestScript.sha256_hex(manifest_bytes)
		var index_levels: Array = []
		for i in range(docs.size()):
			var source := A_SOURCE if i == 0 else B_SOURCE
			var level_id := LEVEL_A if i == 0 else LEVEL_B
			var refs := _generation_refs(docs[source])
			index_levels.append({
				"id": level_id,
				"levelId": level_id,
				"campaignId": null,
				"path": source,
				"fileSha256": String(level_files[i]["sha256"]),
				"refs": refs,
				"blobs": [String((assets[TOWER] as Dictionary)["sha256"])],
			})
		_write_json(live_dir.path_join("index").path_join("%s.json" % manifest_sha), {
			"schemaVersion": 1,
			"kind": "live_level_index",
			"projectId": PID,
			"manifestSha256": manifest_sha,
			"levels": index_levels,
		})

	var normalized: Dictionary = ManifestScript.validate_manifest(raw)
	var m: Dictionary = normalized["manifest"]
	var campaign_doc: Dictionary = JSON.parse_string(JSON.stringify(campaign, "\t"))
	var base := {
		"ok": true,
		"local": true,
		"root": _root,
		"server_id": SERVER_ID,
		"project_id": PID,
		"version": "live",
		"version_dir": live_dir,
		"entry_path": ENTRY_PATH,
		"kind": "campaign",
		"manifest": m,
		"campaign_document": campaign_doc,
	}
	var applied_a: Dictionary = base.duplicate(true)
	applied_a["level_id"] = LEVEL_A
	var applied_b: Dictionary = base.duplicate(true)
	applied_b["level_id"] = LEVEL_B
	var manifest_sha_out := ManifestScript.sha256_hex(manifest_bytes)
	return {"applied": base, "applied_a": applied_a, "applied_b": applied_b, "manifest_sha": manifest_sha_out, "live_dir": live_dir}


## 与服务器 live_level_index 相同口径的引用集合（正文引用 + 全武器规则）。
func _generation_refs(level_doc: Dictionary) -> Array:
	var refs := {}
	for entry: Variant in level_doc.get("props", []):
		if entry is Dictionary:
			refs[String((entry as Dictionary).get("asset_id", ""))] = true
	for node: Variant in level_doc.get("dialogues", []):
		if not node is Dictionary:
			continue
		for ref_key: String in ["left_portrait", "right_portrait", "voice"]:
			var value: Variant = (node as Dictionary).get(ref_key, "")
			if value is String:
				refs[String(value).split("#")[0]] = true
	var user_assets: Dictionary = level_doc.get("user_assets", {})
	for id: String in user_assets:
		var descriptor: Dictionary = user_assets[id]
		if String(descriptor.get("kind", "")) == "weapon" and descriptor.has("weapon") and not String(descriptor.get("sha256", "")).is_empty():
			refs[id] = true
	refs.erase("")
	var sorted: Array = refs.keys()
	sorted.sort()
	return sorted


func _bytes_for_sha(sha: String) -> PackedByteArray:
	# 伪图像字节：与 sha 一一对应（内容寻址），不参与图像解码。
	return ("fake-image-" + sha).to_utf8_buffer()


# ============================================================
# 基础 IO
# ============================================================

func _write_json(path: String, data: Dictionary) -> void:
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_string(JSON.stringify(data, "\t"))
	file.close()


func _rm_tree(path: String) -> void:
	var parent := DirAccess.open(path.get_base_dir())
	if parent == null:
		return
	var name := path.get_file()
	if parent.dir_exists(name):
		_remove_recursive(DirAccess.open(path), path)
		parent.remove(name)
	elif parent.file_exists(name):
		parent.remove(name)


func _remove_recursive(dir: DirAccess, base: String) -> void:
	if dir == null:
		return
	dir.list_dir_begin()
	var name := dir.get_next()
	while name != "":
		if name != "." and name != "..":
			var child := base.path_join(name)
			if dir.current_is_dir():
				_remove_recursive(DirAccess.open(child), child)
			dir.remove(name)
		name = dir.get_next()
	dir.list_dir_end()
