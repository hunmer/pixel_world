## live_visual_probe.gd — P7 可重放渲染验收探针（真战场弹窗/角标/换图）
##
## 职责：作为可调试场景的根节点（scene = res://tests/live_visual_probe.tscn），
##   1) 合成一套隔离的本地 live-sync 夹具（固定目录 + live 实时视图，全部在
##      res://.tmp/live_visual_probe/ 下，绝不碰真实 user:// 数据与真实同步根）；
##   2) 用真实 CampaignSession autoload 打开 studio live 战役并出征（attempt 挂起）；
##   3) 手工实例化真实 Battle.tscn（与 battle_hot_reload._commit_handoff 同款换景手法，
##      探针不作为 current_scene，故换景/换代均不销毁探针）；
##   4) 战场空闲、监听基线就绪后自动 serve B 代（地形换贴图 + 敌方换兵种），
##      画面停在弹窗，等待人工验收或自测驱动。
##
## 人工验收调用路径（Lead / dbg_launch）：
##   godot --path game res://tests/live_visual_probe.tscn
##   MCP：dbg_launch(scene="res://tests/live_visual_probe.tscn")
##     runtime_screenshot            → 看战场与弹窗
##     runtime_call_method("root/LiveVisualProbe", "probe_state")   → 跨场景状态
##     runtime_call_method("root/LiveVisualProbe", "probe_paths")   → 按钮全路径
##     runtime_call_method("root/LiveVisualProbe", "probe_help")    → 用法
##     runtime_emit_signal(<defer/apply/badge 按钮路径>, signal="pressed")
##     runtime_call_method("root/LiveVisualProbe", "probe_press", ["defer"])  ← 同路径封装
##     runtime_call_method("root/LiveVisualProbe", "probe_serve", ["C"])      ← 再触发一代
##     runtime_call_method("root/LiveVisualProbe", "probe_finish")            → 清理退出
##
## headless 自测（无图形环境，自动驱动 defer→角标→重开→apply→换代断言）：
##   godot --headless --path game res://tests/live_visual_probe.tscn -- --self-test
##   成功标记 LIVE_VISUAL_PROBE_OK checks=N（exit 0）；失败 LIVE_VISUAL_PROBE_FAILED（exit 1）。
extends Node

const SessionScript := preload("res://scripts/campaign/campaign_session.gd")
const ManifestScript := preload("res://scripts/studio/studio_manifest.gd")
const LocalSyncScript := preload("res://scripts/studio/studio_local_sync.gd")
const BridgeScript := preload("res://scripts/battle/campaign_battle_bridge.gd")
const CacheScript := preload("res://scripts/studio/studio_blob_cache.gd")
const WatcherScript := preload("res://scripts/studio/studio_live_watcher.gd")
const BATTLE_SCENE := preload("res://scenes/Battle.tscn")

const TMP := "res://.tmp/live_visual_probe"
const PID := "0b7d4f2a-9c31-4e5a-8f6b-2c3d4e5f6071"
const LEVEL_ID := "l1"
const LEVEL_NAME := "渲染验收关"

## 基线宽限：监听首检（含 400ms 去抖 + Diff.check）之后才 serve 新代。
const BASELINE_GRACE_SEC := 2.5
## 各阶段默认超时（秒）。
const STAGE_TIMEOUT_SEC := 30.0

var _root := ""
var _session: Node = null
var _orig_base_dir := ""
var _orig_watcher_prefs := ""
var _sync: Object = null

var _self_test := false
var _finished := false
var _phase := "boot"
var _gen := "A"
var _t0 := 0
var _phase_elapsed := 0.0
var _battle: Node = null
var _applied_token := ""
var _manifest_shas: Dictionary = {}

var _checks := 0
var _fails: Array[String] = []
var _notes: Array[String] = []
var _prompt_focus_path := ""


func _ready() -> void:
	name = "LiveVisualProbe"
	_t0 = Time.get_ticks_msec()
	for arg in OS.get_cmdline_user_args():
		if String(arg).strip_edges() == "--self-test":
			_self_test = true
	print("[LiveVisualProbe] 启动（self_test=%s）——隔离夹具 + 真实 Battle.tscn + 真实监听" % _self_test)
	_setup_fixture()
	if _session == null:
		_fail("CampaignSession autoload 缺失，无法继续")
		_phase = "dead"
		return
	if not _open_and_prepare():
		_phase = "dead"
		return
	# 场景树尚在装配（_ready 内 add_child 会被拒），战场换入延迟到首个 _process 帧。
	_phase = "enter_battle"
	_phase_elapsed = 0.0
	print("[LiveVisualProbe] 出征就绪（generation=%s token=%s），首帧换入战场…" % [_gen, _applied_token])


func _process(delta: float) -> void:
	if _finished or _phase == "dead":
		return
	_phase_elapsed += delta
	match _phase:
		"enter_battle":
			if not _enter_first_battle():
				_phase = "dead"
			else:
				_phase = "battle_boot"
				_phase_elapsed = 0.0
				print("[LiveVisualProbe] 战场已装载，等待 BattleHotReload 激活…")
		"battle_boot":
			var hot := _find_node("BattleHotReload")
			if hot != null and _is_hot_active(hot):
				_note("BattleHotReload 已激活（%.1fs）" % _phase_elapsed)
				_phase = "battle_idle"
				_phase_elapsed = 0.0
			elif _phase_elapsed > STAGE_TIMEOUT_SEC:
				_fail("等待 BattleHotReload 激活超时（偏好/环境门控或 live 来源无效）")
				_settle_phase()
		"battle_idle":
			if _battle_mode() == 0:
				_note("战场空闲（%.1fs）" % _phase_elapsed)
				_phase = "baseline"
				_phase_elapsed = 0.0
			elif _phase_elapsed > STAGE_TIMEOUT_SEC:
				_fail("等待战场空闲超时")
				_settle_phase()
		"baseline":
			if _phase_elapsed >= BASELINE_GRACE_SEC:
				_serve("B")
				_phase = "await_prompt"
				_phase_elapsed = 0.0
				print("[LiveVisualProbe] 已 serve B 代（地形/敌方贴图换代），等待弹窗…")
		"await_prompt":
			var prompt := _find_node("BattleHotReloadPrompt")
			if prompt != null:
				var focus := _focus_owner_path()
				_prompt_focus_path = focus
				print("[LiveVisualProbe] 弹窗已打开（%.1fs 达成，焦点=%s）" % [_phase_elapsed, focus])
				if _self_test:
					_phase = "st_defer"
				else:
					_phase = "manual_hold"
				_phase_elapsed = 0.0
			elif _phase_elapsed > STAGE_TIMEOUT_SEC:
				_fail("等待更新弹窗超时（监听未报或未弹）")
				_settle_phase()
		"manual_hold":
			pass
		"st_defer":
			if not get_meta("pressed_defer", false):
				set_meta("pressed_defer", true)
				var defer := _find_node("BattleHotReloadDefer")
				if defer == null or not (defer is Button):
					_fail("弹窗内未找到稍后按钮")
					_settle_phase()
					return
				(defer as Button).pressed.emit()
				print("[LiveVisualProbe] 已按下「稍后」，等待弹窗收起+角标出现…")
			if _find_node("BattleHotReloadPrompt") == null:
				_expect(_find_node("BattleHotReloadBadge") != null, "defer 后角标节点存在")
				var badge := _find_node("BattleHotReloadBadge")
				if badge != null:
					_expect(bool(badge.get("visible")), "defer 后角标可见")
				_phase = "st_badge"
				_phase_elapsed = 0.0
			elif _phase_elapsed > 8.0:
				_fail("按下稍后后弹窗未收起")
				_settle_phase()
		"st_badge":
			if not get_meta("pressed_badge", false):
				set_meta("pressed_badge", true)
				var badge := _find_node("BattleHotReloadBadge")
				if badge == null or not (badge is Button):
					_fail("角标节点缺失，无法重开弹窗")
					_settle_phase()
					return
				(badge as Button).pressed.emit()
				print("[LiveVisualProbe] 已按下角标，等待弹窗重开…")
			var prompt := _find_node("BattleHotReloadPrompt")
			if prompt != null:
				_note("角标重开弹窗成功")
				_phase = "st_apply"
				_phase_elapsed = 0.0
			elif _phase_elapsed > 5.0:
				_fail("按角标后弹窗未重开")
				_settle_phase()
		"st_apply":
			if _phase_elapsed < 0.2:
				return
			var apply := _find_node("BattleHotReloadApply")
			if apply == null:
				_fail("弹窗内未找到应用按钮")
				_settle_phase()
				return
			_expect(true, "应用按钮存在")
			(apply as Button).pressed.emit()
			print("[LiveVisualProbe] 已按下「应用并重开本关」，等待换景…")
			_phase = "st_swap"
			_phase_elapsed = 0.0
		"st_swap":
			var scene := get_tree().current_scene
			if scene != null and scene != _battle and String(scene.scene_file_path) == BridgeScript.BATTLE_SCENE:
				# 先迁移阶段再断言：新战场当帧可能尚未初始化完成（battle._ready 进行中），
				# 且断言函数任何运行时错误都不允许反复重入（会造成逐帧死循环）。
				_phase = "st_verify"
				_phase_elapsed = 0.0
			elif _phase_elapsed > STAGE_TIMEOUT_SEC:
				_fail("换景超时（应用事务未完成）")
				_settle_phase()
		"st_verify":
			# 给新战场 0.5s 完成 _ready/布阵；断言只跑一次（meta 护栏防重入）。
			if _phase_elapsed < 0.5:
				return
			if not get_meta("verified_swap", false):
				set_meta("verified_swap", true)
				_verify_new_generation()
			elif _phase_elapsed > 10.0:
				# 断言异常中断兜底（正常路径 _verify_new_generation 已切走阶段）。
				_fail("换景断言异常中断（阶段未推进）")
				_settle_phase()
		"st_after":
			if _phase_elapsed > 4.0:
				_expect(_find_node("BattleHotReloadPrompt") == null, "换代基线后不再重复弹窗")
				if _fails.is_empty():
					_serve("C")
					_phase = "st_prompt_c"
					_phase_elapsed = 0.0
					print("[LiveVisualProbe] 已 serve C 代，验证新战场监听基线可复用（可重放性）…")
				else:
					_settle_phase()
		"st_prompt_c":
			if _find_node("BattleHotReloadPrompt") != null:
				_expect(true, "C 代在新战场再次弹窗（换代后监听基线重置，可重放）")
				_settle_phase()
			elif _phase_elapsed > 15.0:
				_fail("C 代未在新战场弹窗（换代后监听未复位）")
				_settle_phase()
		"done":
			pass


# ============================================================
# 对外 runtime API（dbg_launch 场景下经 runtime_call_method 调用）
# ============================================================

## 跨场景可查状态（PID/指纹/关卡/焦点等）。
func probe_state() -> Dictionary:
	var scene := get_tree().current_scene if get_tree() != null else null
	var focus := ""
	var focus_owner := get_viewport().gui_get_focus_owner() if get_viewport() != null else null
	if focus_owner != null:
		focus = String(focus_owner.get_path())
	var watcher := _find_node("StudioLiveWatcher")
	var describe: Variant = {}
	if watcher != null and watcher.has_method("describe"):
		describe = watcher.call("describe")
	return {
		"phase": _phase,
		"generation": _gen,
		"project_id": PID,
		"level_id": LEVEL_ID,
		"token": _current_token(),
		"battle_scene": String(scene.scene_file_path) if scene != null else "",
		"battle_is_fresh": scene != null and scene != _battle,
		"watcher_active": watcher != null and watcher.has_method("is_watching") and bool(watcher.call("is_watching")),
		"watcher_describe": describe,
		"prompt_open": _find_node("BattleHotReloadPrompt") != null,
		"badge_visible": _badge_visible(),
		"prompt_focus_owner": _prompt_focus_path,
		"focus_owner": focus,
		"manifest_shas": _manifest_shas.duplicate(),
		"self_test": _self_test,
		"elapsed_ms": Time.get_ticks_msec() - _t0,
		"checks": _checks,
		"fails": _fails.duplicate(),
	}


## 关键 UI 节点全路径（供 runtime_emit_signal 逐个触发）。
func probe_paths() -> Dictionary:
	var names := ["BattleHotReload", "BattleHotReloadPrompt", "BattleHotReloadDefer",
		"BattleHotReloadApply", "BattleHotReloadClose", "BattleHotReloadBadge",
		"BattleHotReloadStatus", "StudioLiveWatcher"]
	var out: Dictionary = {}
	for node_name in names:
		var node := _find_node(node_name)
		out[node_name] = String(node.get_path()) if node != null else ""
	return out


## 按钮封装触发：which ∈ defer / apply / badge / close。
func probe_press(which: String) -> Dictionary:
	var mapping := {
		"defer": "BattleHotReloadDefer",
		"apply": "BattleHotReloadApply",
		"badge": "BattleHotReloadBadge",
		"close": "BattleHotReloadClose",
	}
	var node_name := String(mapping.get(which, ""))
	if node_name.is_empty():
		return {"ok": false, "error": "未知按钮：%s（可用：defer/apply/badge/close）" % which}
	var node := _find_node(node_name)
	if node == null or not (node is Button):
		return {"ok": false, "error": "节点未找到或不是按钮：%s" % node_name}
	(node as Button).pressed.emit()
	return {"ok": true, "path": String(node.get_path()), "pressed": true}


## 手动再触发一代（可重复调用：C/D/… 每代地形/敌方都换）。
func probe_serve(gen: String) -> Dictionary:
	if gen.strip_edges().is_empty():
		return {"ok": false, "error": "代名不能为空"}
	_serve(gen)
	return {"ok": true, "generation": gen, "manifest_sha": String(_manifest_shas.get(gen, ""))}


## 用法速查（runtime_call_method 直接可读）。
func probe_help() -> Dictionary:
	return {
		"manual_flow": [
			"1) dbg_launch(scene=\"res://tests/live_visual_probe.tscn\")",
			"2) runtime_screenshot 看战场弹窗；probe_state() 查状态；probe_paths() 拿按钮路径",
			"3) runtime_emit_signal(<defer/apply/badge 路径>, signal=\"pressed\") 或 probe_press(which)",
			"4) probe_serve(\"C\") 可再触发新一代；probe_finish() 清理退出",
		],
		"self_test": "godot --headless --path game res://tests/live_visual_probe.tscn -- --self-test",
		"note": "弹窗只在战场空闲时弹出；defer 后角标常驻，按角标重开弹窗。",
	}


## 结束并退出：同步返回报告，清理经 timer 链异步完成（释放战场→结算→离开→还原→删夹具→quit）。
func probe_finish() -> Dictionary:
	var report := {
		"ok": _fails.is_empty(),
		"phase": _phase,
		"generation": _gen,
		"checks": _checks,
		"fails": _fails.duplicate(),
	}
	_finished = true
	print("[LiveVisualProbe] probe_finish：%s" % JSON.stringify(report))
	get_tree().create_timer(0.05).timeout.connect(_finish_release_battle)
	return report


# ============================================================
# 夹具（对照 battle_live_session_contract 的合成服务器目录）
# ============================================================

func _setup_fixture() -> void:
	_root = ProjectSettings.globalize_path(TMP.path_join("root"))
	CacheScript.remove_tree(TMP)
	_write_json(_root.path_join("projects.json"), {
		"schemaVersion": 1,
		"projects": [{"id": PID, "name": "渲染验收档案"}],
	})
	_write_json(_root.path_join("releases").path_join("server.json"), {
		"id": "local-visual-probe-srv", "createdAt": "2026-12-14T00:00:00.000Z",
	})
	_write_json(_root.path_join("releases").path_join(PID).path_join("catalog.json"), {
		"projectId": PID, "nextVersion": 3, "recommendedVersion": "2",
		"releases": {"2": {"kind": "campaign"}},
	})
	_serve_fixed_release()
	_serve("A")
	# 隔离监听偏好：指向夹具内 cfg，且默认开启。
	_orig_watcher_prefs = String(WatcherScript.preferences_path)
	var prefs_dir := ProjectSettings.globalize_path(TMP.path_join("prefs"))
	DirAccess.make_dir_recursive_absolute(prefs_dir)
	WatcherScript.preferences_path = prefs_dir.path_join("studio_projects.cfg")
	WatcherScript.set_enabled(true)
	# 会话存档目录隔离。
	var tree := get_tree()
	_session = tree.root.get_node_or_null("CampaignSession")
	if _session != null:
		_orig_base_dir = String(_session.get("base_dir"))
		if _session.has_method("configure_store_dir"):
			_session.call("configure_store_dir", TMP.path_join("campaign_saves"))
	_sync = LocalSyncScript.new(_root)


## 打开 studio live 战役并出征（attempt 挂起，真实链路）。
func _open_and_prepare() -> bool:
	if _session == null or _sync == null:
		_fail("会话/本地同步器缺失")
		return false
	var installed: Dictionary = _sync.call("load_project", PID, "live")
	if not bool(installed.get("ok", false)):
		_fail("load_project(live) 失败：%s" % String(installed.get("error", "")))
		return false
	var sync: Object = _sync
	var level_loader := func(source: String) -> Dictionary:
		return sync.call("load_level", installed, source)
	var opened: Dictionary = _session.call("open_studio_campaign", installed, level_loader)
	if not bool(opened.get("ok", false)):
		_fail("open_studio_campaign 失败：%s" % String(opened.get("error", "")))
		return false
	var created: Dictionary = _session.call("create_profile", "渲染验收")
	if not bool(created.get("ok", false)):
		_fail("create_profile 失败：%s" % String(created.get("error", "")))
		return false
	var prepared: Dictionary = _session.call("prepare_battle", LEVEL_ID)
	if not bool(prepared.get("ok", false)):
		_fail("prepare_battle 失败：%s" % String(prepared.get("error", "")))
		return false
	_applied_token = String(prepared.get("token", ""))
	_prepared_args = BridgeScript.battle_args_for(prepared)
	return true


var _prepared_args: Dictionary = {}


## 手工换景（与 battle_hot_reload._commit_handoff 同款：探针不占 current_scene，故不被换景销毁）。
func _enter_first_battle() -> bool:
	var tree := get_tree()
	var args_node: Node = tree.root.get_node_or_null("SceneArgs")
	if args_node == null or not ("battle_args" in args_node):
		_fail("SceneArgs 节点缺失")
		return false
	args_node.set("battle_args", _prepared_args)
	_battle = BATTLE_SCENE.instantiate()
	tree.root.add_child(_battle)
	tree.current_scene = _battle
	return true


## B 代起：地形换森林/山/水/沙/雪/岩，敌方换狂战士×2 移位（肉眼可辨）。
func _level_document(gen: String) -> Dictionary:
	var level := {
		"id": "live_visual_probe_map",
		"name": "%s（%s 代）" % [LEVEL_NAME, gen],
		"rows": ["............", "............"],
		"playerUnits": [
			{"class": "archer", "name": "验收员一", "level": 1, "x": 0, "y": 0},
			{"class": "archer", "name": "验收员二", "level": 1, "x": 1, "y": 0},
			{"class": "archer", "name": "验收员三", "level": 1, "x": 2, "y": 0},
		],
		"enemyUnits": [{"class": "archer", "name": "A 代靶", "level": 1, "x": 2, "y": 1}],
	}
	if gen != "A":
		level["rows"] = ["..ffmm..ww..", "......s.S.rr"]
		level["enemyUnits"] = [
			{"class": "berserker", "name": "%s 代靶一" % gen, "level": 1, "x": 3, "y": 1},
			{"class": "berserker", "name": "%s 代靶二" % gen, "level": 1, "x": 4, "y": 1},
		]
	return level


func _campaign_document(gen: String) -> Dictionary:
	return {
		"version": 1,
		"levels": [{"index": 0, "id": LEVEL_ID, "name": "%s（%s 代）" % [LEVEL_NAME, gen],
			"source": "campaign/levels/1.json"}],
		"rewards": {},
	}


func _file_row(path: String, bytes: PackedByteArray, media := "application/json") -> Dictionary:
	return {"path": path, "sha256": ManifestScript.sha256_hex(bytes), "size": bytes.size(), "mediaType": media}


func _serve_fixed_release() -> void:
	var campaign := JSON.stringify(_campaign_document("A")).to_utf8_buffer()
	var level := JSON.stringify(_level_document("A")).to_utf8_buffer()
	_serve_blob(campaign)
	_serve_blob(level)
	_write_json(_release_dir().path_join("manifest.json"), {
		"schemaVersion": 1, "projectId": PID, "version": "2", "draftRevision": 5,
		"requires": ["battlefield.b2.v1", "builtin.content.v1", "campaign.v1"],
		"entry": {"kind": "campaign", "path": "campaign/campaign.json"},
		"files": [
			_file_row("campaign/campaign.json", campaign),
			_file_row("campaign/levels/1.json", level),
		],
	})


## live 实时视图整体重写（普通保存后服务器原子重建的同构形态）。
func _serve(gen: String) -> void:
	var revision := 9 if gen == "A" else 9 + _gen_count(gen)
	var campaign := JSON.stringify(_campaign_document(gen)).to_utf8_buffer()
	var level := JSON.stringify(_level_document(gen)).to_utf8_buffer()
	_serve_live_blob(campaign)
	_serve_live_blob(level)
	_write_json(_live_dir().path_join("manifest.json"), {
		"schemaVersion": 1, "projectId": PID, "version": "live", "draftRevision": revision,
		"requires": ["battlefield.b2.v1", "builtin.content.v1", "campaign.v1"],
		"entry": {"kind": "campaign", "path": "campaign/campaign.json"},
		"files": [
			_file_row("campaign/campaign.json", campaign),
			_file_row("campaign/levels/1.json", level),
		],
	})
	_gen = gen
	var manifest_bytes := FileAccess.get_file_as_bytes(_live_dir().path_join("manifest.json"))
	_manifest_shas[gen] = ManifestScript.sha256_hex(manifest_bytes)


## B=1，C=2 …（只用于 draftRevision 递增，代际感更像真实保存）。
func _gen_count(gen: String) -> int:
	if gen.length() != 1:
		return 1
	var code := gen.unicode_at(0)
	if code < 66:
		return 1
	return code - 65


func _serve_blob(bytes: PackedByteArray) -> String:
	var sha := ManifestScript.sha256_hex(bytes)
	_write_bytes(_root.path_join("releases").path_join("blobs").path_join(sha), bytes)
	return sha


func _serve_live_blob(bytes: PackedByteArray) -> String:
	var sha := ManifestScript.sha256_hex(bytes)
	_write_bytes(_live_dir().path_join("blobs").path_join(sha), bytes)
	return sha


func _release_dir() -> String:
	return _root.path_join("releases").path_join(PID).path_join("releases").path_join("2")


func _live_dir() -> String:
	return _root.path_join("releases").path_join(PID).path_join("live")


func _write_bytes(path: String, bytes: PackedByteArray) -> void:
	DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_buffer(bytes)
	file.close()


func _write_json(path: String, data: Dictionary) -> void:
	_write_bytes(path, JSON.stringify(data).to_utf8_buffer())


# ============================================================
# 自测/收尾
# ============================================================

## 阶段结束统一入口：手动模式停在终态可查；自测模式走 finish 链。
func _settle_phase() -> void:
	if _self_test:
		_phase = "finishing"
		probe_finish()
	else:
		_phase = "done" if _fails.is_empty() else "failed"
		if _fails.is_empty():
			print("[LiveVisualProbe] 手动模式：到达终态（generation=%s）。可用 probe_state()/probe_paths()/probe_press()/probe_serve()/probe_finish()。" % _gen)
		else:
			printerr("[LiveVisualProbe] 失败：%s" % ", ".join(_fails))
			probe_finish()


func _verify_new_generation() -> void:
	var args_node: Node = get_tree().root.get_node_or_null("SceneArgs")
	var chapter: Dictionary = {}
	if args_node != null:
		var args: Variant = args_node.get("battle_args")
		if args is Dictionary:
			var chapter_value: Variant = (args as Dictionary).get("chapter", {})
			if chapter_value is Dictionary:
				chapter = chapter_value
	_expect(not chapter.is_empty(), "换景后 SceneArgs.battle_args.chapter 存在")
	_expect(_current_token() != _applied_token, "换代后出征令牌已更换（%s → %s）" % [_applied_token, _current_token()])
	# 部署章地形：map 为地形全名二维矩阵（["forest","mountain"]…）；原始章 rows 为字符画。
	var terrain := _terrain_text(chapter)
	if terrain.is_empty():
		_note("chapter 键集（诊断）：%s" % str(chapter.keys()))
	_expect(terrain.contains("forest") and terrain.contains("mountain"), "B 代地形贴图已换（森林/山）")
	_expect(terrain.contains("sand") and terrain.contains("snow"), "B 代地形含沙/雪")
	var enemies_value: Variant = chapter.get("enemyUnits", [])
	var enemies: Array = enemies_value if enemies_value is Array else []
	_expect(enemies.size() == 2, "B 代敌方 2 名狂战士")
	if not enemies.is_empty():
		var first: Variant = enemies[0]
		var enemy_name := String((first as Dictionary).get("name", "")) if first is Dictionary else ""
		_expect(enemy_name.contains("%s 代靶" % _gen), "B 代敌方已换代（名含代际标记，得 %s）" % enemy_name)
	_expect(is_instance_valid(self) and get_tree() != null, "探针跨场景存活")
	_note("新战场就绪（%.1fs）：generation=%s" % [_phase_elapsed, _gen])
	_phase = "st_after"
	_phase_elapsed = 0.0


## 章节地形文本：优先部署章 map（全名矩阵/空格行串），回退原始章 rows（字符画）。
func _terrain_text(chapter: Dictionary) -> String:
	var parts: PackedStringArray = []
	var map_value: Variant = chapter.get("map", null)
	if map_value is Array:
		for line in (map_value as Array):
			if line is Array:
				for cell in (line as Array):
					parts.append(String(cell))
			else:
				parts.append(String(line))
	if parts.is_empty():
		var rows_value: Variant = chapter.get("rows", null)
		if rows_value is Array:
			for line in (rows_value as Array):
				parts.append(String(line))
	return "".join(parts)


## finish 链：释放战场 → 结算/离开 → 还原 → 删夹具 → 退出。
func _finish_release_battle() -> void:
	var tree := get_tree()
	if tree == null:
		return
	var scene := tree.current_scene
	if scene != null and scene != self and String(scene.scene_file_path) == BridgeScript.BATTLE_SCENE:
		scene.queue_free()
	tree.create_timer(0.3).timeout.connect(_finish_settle_session)


func _finish_settle_session() -> void:
	var tree := get_tree()
	if tree == null:
		return
	if _session != null and is_instance_valid(_session):
		if _session.has_method("get_interrupted_battle"):
			var interrupted: Dictionary = _session.call("get_interrupted_battle")
			if not interrupted.is_empty():
				_session.call("settle_battle", String(interrupted.get("token", "")), "abandon",
					interrupted.get("chapter", {}))
		if _session.has_method("leave_studio_campaign"):
			_session.call("leave_studio_campaign")
		if _orig_base_dir != "" and _session.has_method("configure_store_dir"):
			_session.call("configure_store_dir", _orig_base_dir)
	if _orig_watcher_prefs != "":
		WatcherScript.preferences_path = _orig_watcher_prefs
	tree.create_timer(0.2).timeout.connect(_finish_cleanup_and_quit)


func _finish_cleanup_and_quit() -> void:
	CacheScript.remove_tree(TMP)
	if _self_test:
		if _fails.is_empty():
			print("LIVE_VISUAL_PROBE_OK checks=%d notes=%d" % [_checks, _notes.size()])
			get_tree().quit(0)
		else:
			for failure in _fails:
				printerr("LIVE_VISUAL_PROBE_FAIL: " + failure)
			printerr("LIVE_VISUAL_PROBE_FAILED checks=%d fails=%d" % [_checks, _fails.size()])
			get_tree().quit(1)
	else:
		get_tree().quit(0)


# ============================================================
# 小工具
# ============================================================

func _find_node(node_name: String) -> Node:
	var tree := get_tree()
	if tree == null:
		return null
	var found: Array = tree.root.find_children(node_name, "Node", true, false)
	for candidate in found:
		if candidate is Node and is_instance_valid(candidate):
			return candidate
	return null


func _is_hot_active(hot: Node) -> bool:
	return hot.has_method("is_active") and bool(hot.call("is_active"))


func _battle_mode() -> int:
	if _battle == null or not is_instance_valid(_battle):
		return -1
	var value: Variant = _battle.get("mode")
	return int(value) if value != null else -1


func _current_token() -> String:
	var tree := get_tree()
	if tree == null:
		return ""
	var args_node: Node = tree.root.get_node_or_null("SceneArgs")
	if args_node == null:
		return ""
	var args: Variant = args_node.get("battle_args")
	if args is Dictionary:
		return String((args as Dictionary).get("campaign_token", ""))
	return ""


func _focus_owner_path() -> String:
	var viewport := get_viewport()
	if viewport == null:
		return ""
	var owner := viewport.gui_get_focus_owner()
	if owner == null:
		return ""
	return String(owner.get_path())


func _badge_visible() -> bool:
	var badge := _find_node("BattleHotReloadBadge")
	return badge != null and bool(badge.get("visible"))


func _expect(cond: bool, msg: String) -> void:
	_checks += 1
	if not cond:
		_fails.append(msg)
		push_error("LIVE_VISUAL_PROBE_FAIL: " + msg)


func _fail(msg: String) -> void:
	_fails.append(msg)
	printerr("[LiveVisualProbe] FAIL: " + msg)


func _note(msg: String) -> void:
	_notes.append(msg)
	print("[LiveVisualProbe] %s" % msg)
