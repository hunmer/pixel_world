## battle_live_session_contract.gd — 战场热更会话事务契约（P1/P3）
##
## 覆盖 docs/plans/godot_content_sdk.md §五 的会话侧事务三段式：
## S1 live 视图门禁：studio_live_source() 仅在「本地 live 安装 + 出征 attempt 挂起」
##   时非空（无 attempt / 固定版本安装 / 缺 local 标记的远程形态 / 结算后 → 一律空）。
## S2 prepare_live_reload：快照重部署（新代 chapter 可见、难度沿档案口径）、零落盘、
##   零上下文切换（配置仍是旧代、旧令牌仍可存快照、可重复准备），以及全部校验拒绝
##   （错 token / status 非 reload / installed 缺 root / level_id 不匹配 / 战场无玩家槽 /
##   项目身份不匹配）——拒绝不影响原局。
## S3 commit_live_reload：换 token（旧令牌存快照与结算均被拒、新令牌可用）、全局配置
##   切到新代（list_levels 读到 B 代名）、中断战斗快照按新代章、重开读新代、新代结算
##   win 幂等、跨会话落盘可恢复（通关落盘、无 attempt 残留）。
## S4 commit 落盘失败回滚：attempt/加载器/内容上下文全部回旧代（原局可继续存快照），
##   目录恢复后同一 prepared 重试提交成功（错误文案明示已回滚可重试）。
## S5 跨代视觉缓存：同 id 换 sha256（live 私有库原位更新）→ 同一 adapter 实例与
##   新实例都拿到新代像素，旧代缓存不再命中。
## 夹具：合成服务器磁盘目录（projects.json + releases 固定版 + live 实时视图），
##   临时目录 res://.tmp/battle_live_session_contract_tmp/。
## 运行：godot --headless --path game --script res://tests/battle_live_session_contract.gd

extends SceneTree

const SessionScript := preload("res://scripts/campaign/campaign_session.gd")
const ManifestScript := preload("res://scripts/studio/studio_manifest.gd")
const LocalSyncScript := preload("res://scripts/studio/studio_local_sync.gd")
const AdapterScript := preload("res://scripts/assets/user_asset_visual_adapter.gd")
const CacheScript := preload("res://scripts/studio/studio_blob_cache.gd")

const TMP := "res://.tmp/battle_live_session_contract_tmp"
const PID := "5f1e2b3c-1111-4a5b-9c8d-0a1b2c3d4e5f"
const OTHER_PID := "99999999-8888-7777-6666-abcdefabcdef"
const LEVEL_ID := "l1"
const BROKEN_DIR := "/dev/null/battle_live_session_broken"

var _checks := 0
var _fails: Array[String] = []
var _root := ""
var _sessions: Array = []


func _initialize() -> void:
	call_deferred("_run_and_quit")


func _run_and_quit() -> void:
	_setup()
	_test_live_source_gating()
	_test_prepare_reload()
	_test_commit_reload()
	_test_commit_rollback()
	_test_visual_cache_generations()
	_teardown()
	if _fails.is_empty():
		print("BATTLE_LIVE_SESSION_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		for failure in _fails:
			printerr("BATTLE_LIVE_SESSION_FAIL: " + failure)
		printerr("BATTLE_LIVE_SESSION_CONTRACT_FAILED checks=%d fails=%d" % [_checks, _fails.size()])
		quit(1)


func _expect(cond: bool, msg: String) -> void:
	_checks += 1
	if not cond:
		_fails.append(msg)
		push_error("BATTLE_LIVE_SESSION_FAIL: " + msg)


# ============================================================
# 夹具：合成服务器磁盘目录 + 会话工厂
# ============================================================

func _setup() -> void:
	_root = ProjectSettings.globalize_path(TMP.path_join("root"))
	CacheScript.remove_tree(TMP)
	_write_json(_root.path_join("projects.json"), {
		"schemaVersion": 1,
		"projects": [{"id": PID, "name": "热更契约档案"}],
	})
	_write_json(_root.path_join("releases").path_join("server.json"), {
		"id": "local-contract-srv", "createdAt": "2026-12-14T00:00:00.000Z",
	})
	_write_json(_root.path_join("releases").path_join(PID).path_join("catalog.json"), {
		"projectId": PID, "nextVersion": 3, "recommendedVersion": "2",
		"releases": {"2": {"kind": "campaign"}},
	})
	_serve_fixed_release()
	_serve_live_gen("A")


func _teardown() -> void:
	for session in _sessions:
		if is_instance_valid(session) and session is SessionScript:
			session.leave_studio_campaign()
	CacheScript.remove_tree(TMP)


func _new_session(tag: String) -> SessionScript:
	var session := SessionScript.new()
	session.base_dir = TMP.path_join("saves").path_join(tag)
	_sessions.append(session)
	return session


## 打开本地同步战役（默认 live；version 传 "2" 走固定发布版）。返回 {ok, installed}。
func _open_live(session: SessionScript, version := "live") -> Dictionary:
	var sync := LocalSyncScript.new(_root)
	var installed: Dictionary = sync.load_project(PID, version)
	if not bool(installed.get("ok", false)):
		_expect(false, "load_project(%s) 失败：%s" % [version, str(installed.get("error", ""))])
		return {"ok": false}
	var opened: Dictionary = session.open_studio_campaign(installed, func(source: String) -> Dictionary:
		return sync.load_level(installed, source))
	if not bool(opened.get("ok", false)):
		_expect(false, "open_studio_campaign(%s) 失败：%s" % [version, str(opened.get("error", ""))])
		return {"ok": false}
	return {"ok": true, "installed": installed}


## B 代相对 A 代：关卡名换代、敌人移位 + 增援一个敌人（部署位不变）。
func _battle_document() -> Dictionary:
	return {
		"id": "studio_live_map",
		"name": "契约战场",
		"rows": ["............", "............"],
		"playerUnits": [
			{"class": "archer", "name": "探员一", "level": 1, "x": 0, "y": 0},
			{"class": "archer", "name": "探员二", "level": 1, "x": 1, "y": 0},
			{"class": "archer", "name": "探员三", "level": 1, "x": 2, "y": 0},
		],
		"enemyUnits": [{"class": "berserker", "name": "靶子", "level": 1, "x": 2, "y": 1}],
	}


func _campaign_document(level_name: String) -> Dictionary:
	return {
		"version": 1,
		"levels": [{"index": 0, "id": LEVEL_ID, "name": level_name, "source": "campaign/levels/1.json"}],
		"rewards": {},
	}


func _level_document(gen: String) -> Dictionary:
	var level: Dictionary = _battle_document()
	if gen == "B":
		level["name"] = "契约战场（B 代）"
		level["enemyUnits"] = [
			{"class": "berserker", "name": "靶子一", "level": 1, "x": 3, "y": 1},
			{"class": "berserker", "name": "靶子二", "level": 1, "x": 4, "y": 1},
		]
	return level


func _file_row(path: String, bytes: PackedByteArray, media := "application/json") -> Dictionary:
	return {"path": path, "sha256": ManifestScript.sha256_hex(bytes), "size": bytes.size(), "mediaType": media}


func _serve_fixed_release() -> void:
	var campaign := JSON.stringify(_campaign_document("第一关")).to_utf8_buffer()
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


## live 实时视图整体重写（普通保存后服务器原子重建，见 server/live-sync.mjs）：
## 字节全部进 live 私有库，绝不落共享库。
func _serve_live_gen(gen: String) -> void:
	var campaign := JSON.stringify(_campaign_document("第一关（%s 代）" % gen)).to_utf8_buffer()
	var level := JSON.stringify(_level_document(gen)).to_utf8_buffer()
	_serve_live_blob(campaign)
	_serve_live_blob(level)
	_write_json(_live_dir().path_join("manifest.json"), {
		"schemaVersion": 1, "projectId": PID, "version": "live", "draftRevision": 9,
		"requires": ["battlefield.b2.v1", "builtin.content.v1", "campaign.v1"],
		"entry": {"kind": "campaign", "path": "campaign/campaign.json"},
		"files": [
			_file_row("campaign/campaign.json", campaign),
			_file_row("campaign/levels/1.json", level),
		],
	})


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


## 组装一次 A→B 的换代事务载荷（diff 端口径：status/installed/chapter）。
func _reload_candidate(level_chapter: Dictionary, installed: Dictionary) -> Dictionary:
	var binding: Dictionary = installed.duplicate()
	binding["level_id"] = LEVEL_ID
	return {
		"status": "reload",
		"fingerprint": "gen-b",
		"installed": binding,
		"chapter": level_chapter,
	}


func _rejected(session: SessionScript, token: String, candidate: Dictionary) -> bool:
	var res: Dictionary = session.prepare_live_reload(token, candidate)
	return not bool(res.get("ok", false)) and not str(res.get("error", "")).is_empty()


# ============================================================
# S1 live 视图门禁
# ============================================================

func _test_live_source_gating() -> void:
	# 无档案无 attempt → 空
	var session := _new_session("gate_empty")
	if bool(_open_live(session).get("ok", false)):
		_expect(session.studio_live_source().is_empty(), "S1 无出征 attempt 时 live 视图应为空")
		session.leave_studio_campaign()

	# 固定版本安装（非 live）→ 空
	session = _new_session("gate_fixed")
	if bool(_open_live(session, "2").get("ok", false)):
		_expect(session.create_profile("固定版").get("ok", false), "S1 固定版建档")
		var prep: Dictionary = session.prepare_battle(LEVEL_ID)
		_expect(prep.get("ok", false), "S1 固定版出征")
		_expect(session.studio_live_source().is_empty(), "S1 固定版本安装无 live 视图")
		session.leave_studio_campaign()

	# 缺 local 标记（远程安装形态）→ 空
	session = _new_session("gate_remote")
	var ctx := _open_live(session)
	if bool(ctx.get("ok", false)):
		var remote: Dictionary = (ctx.installed as Dictionary).duplicate()
		remote.erase("local")
		var opened: Dictionary = session.open_studio_campaign(remote, func(source: String) -> Dictionary:
			return LocalSyncScript.new(_root).load_level(remote, source))
		_expect(opened.get("ok", false), "S1 远程形态安装可打开")
		_expect(session.create_profile("远程形").get("ok", false), "S1 远程形态建档")
		_expect(session.prepare_battle(LEVEL_ID).get("ok", false), "S1 远程形态出征")
		_expect(session.studio_live_source().is_empty(), "S1 非 local 安装无 live 视图")
		session.leave_studio_campaign()

	# live + attempt → 非空且字段齐；结算后回空
	session = _new_session("gate_live")
	ctx = _open_live(session)
	if bool(ctx.get("ok", false)):
		_expect(session.create_profile("门禁甲").get("ok", false), "S1 live 建档")
		var prep: Dictionary = session.prepare_battle(LEVEL_ID)
		_expect(prep.get("ok", false), "S1 live 出征")
		var live: Dictionary = session.studio_live_source()
		_expect(not live.is_empty(), "S1 live 出征后视图非空")
		_expect(str(live.get("level_id", "")) == LEVEL_ID, "S1 视图带出征 level_id")
		_expect(str(live.get("version", "")) == "live", "S1 视图版本为 live")
		_expect(bool(live.get("local", false)), "S1 视图标记 local")
		_expect(str(live.get("root", "")) == _root, "S1 视图带服务器数据根（用于换代重读）")
		var token := str(prep.get("token", ""))
		var settled: Dictionary = session.settle_battle(token, "abandon", {})
		_expect(settled.get("ok", false), "S1 abandon 结算清理出征")
		_expect(session.studio_live_source().is_empty(), "S1 结算后 live 视图为空")
		session.leave_studio_campaign()


# ============================================================
# S2 准备事务（零副作用）与校验拒绝
# ============================================================

func _test_prepare_reload() -> void:
	_serve_live_gen("A")
	var session := _new_session("prepare")
	var ctx := _open_live(session)
	if not bool(ctx.get("ok", false)):
		return
	_expect(session.create_profile("热更乙").get("ok", false), "S2 建档")
	var prep_a: Dictionary = session.prepare_battle(LEVEL_ID)
	_expect(prep_a.get("ok", false), "S2 A 代出征：" + str(prep_a.get("error", "")))
	var token_a := str(prep_a.get("token", ""))
	var chapter_a: Dictionary = prep_a.get("chapter", {})

	# 换代：live 内容整体重写为 B 代
	_serve_live_gen("B")
	var sync_b := LocalSyncScript.new(_root)
	var installed_b: Dictionary = sync_b.load_project(PID, "live")
	_expect(installed_b.get("ok", false), "S2 读 B 代 live 安装")
	_expect(bool(installed_b.get("local", false)), "S2 B 代安装仍是本地 live")
	var level_b: Dictionary = sync_b.load_level(installed_b, "campaign/levels/1.json")
	_expect(level_b.get("ok", false), "S2 读 B 代关卡")
	var candidate := _reload_candidate(level_b.get("chapter", {}), installed_b)

	var prepared: Dictionary = session.prepare_live_reload(token_a, candidate)
	_expect(prepared.get("ok", false), "S2 准备事务成功：" + str(prepared.get("error", "")))
	var prepared_chapter: Dictionary = prepared.get("chapter", {})
	_expect(prepared_chapter.get("enemyUnits", []).size() == 2, "S2 准备后的章为 B 代（2 敌）")
	_expect(prepared_chapter.get("playerUnits", []).size() >= 1, "S2 准备后章保留玩家部署位")
	_expect(int(prepared.get("deployed_count", 0)) >= 1, "S2 快照重部署至少 1 人")
	_expect(str(prepared.get("token", "")) != "" and str(prepared.get("token")) != token_a, "S2 准备产新令牌")
	_expect(str(prepared.get("level_id", "")) == LEVEL_ID, "S2 准备沿用出征关卡")
	_expect(not str(prepared.get("difficulty", "")).is_empty(), "S2 准备带难度口径")

	# 零全局副作用：配置仍是 A 代；旧 attempt 未动；可重复准备；旧令牌仍可存快照
	_expect(str((session.list_levels()[0] as Dictionary).get("name", "")) == "第一关（A 代）", "S2 准备不切换内容配置")
	_expect(str(session.get_interrupted_battle().get("token", "")) == token_a, "S2 准备不改旧 attempt")
	var prepared_twice: Dictionary = session.prepare_live_reload(token_a, candidate)
	_expect(prepared_twice.get("ok", false), "S2 准备可重复执行：" + str(prepared_twice.get("error", "")))
	var saved: Dictionary = session.save_battle_progress(token_a, chapter_a, _battle_state(1))
	_expect(saved.get("ok", false), "S2 准备后旧令牌仍可存快照：" + str(saved.get("error", "")))

	# 校验拒绝（原局不受影响）
	_expect(_rejected(session, "bogus-token", candidate), "S2 错 token 被拒")
	var bad_status: Dictionary = candidate.duplicate(true)
	bad_status["status"] = "noop"
	_expect(_rejected(session, token_a, bad_status), "S2 非 reload 状态被拒")
	var no_root: Dictionary = candidate.duplicate(true)
	(no_root.get("installed") as Dictionary).erase("root")
	_expect(_rejected(session, token_a, no_root), "S2 installed 缺 root 被拒")
	var wrong_level: Dictionary = candidate.duplicate(true)
	(wrong_level.get("installed") as Dictionary)["level_id"] = "l9"
	_expect(_rejected(session, token_a, wrong_level), "S2 level_id 不匹配被拒")
	var no_player: Dictionary = candidate.duplicate(true)
	(no_player.get("chapter") as Dictionary)["playerUnits"] = []
	_expect(_rejected(session, token_a, no_player), "S2 战场无玩家槽被拒")
	var wrong_pid: Dictionary = candidate.duplicate(true)
	(wrong_pid.get("installed") as Dictionary)["project_id"] = OTHER_PID
	_expect(_rejected(session, token_a, wrong_pid), "S2 项目身份不匹配被拒")
	_expect(str(session.get_interrupted_battle().get("token", "")) == token_a, "S2 拒绝后旧 attempt 仍在")
	_expect(session.save_battle_progress(token_a, chapter_a, _battle_state(2)).get("ok", false), "S2 拒绝后原局可继续存快照")

	session.settle_battle(token_a, "abandon", chapter_a)
	session.leave_studio_campaign()


# ============================================================
# S3 提交事务（换令牌 + 配置切换 + 新代结算）
# ============================================================

func _test_commit_reload() -> void:
	_serve_live_gen("A")
	var session := _new_session("commit")
	var ctx := _open_live(session)
	if not bool(ctx.get("ok", false)):
		return
	var created: Dictionary = session.create_profile("热更丙")
	_expect(created.get("ok", false), "S3 建档")
	var profile_id := str(created.get("profile_id", ""))
	var prep_a: Dictionary = session.prepare_battle(LEVEL_ID)
	_expect(prep_a.get("ok", false), "S3 A 代出征")
	var token_a := str(prep_a.get("token", ""))
	var chapter_a: Dictionary = prep_a.get("chapter", {})

	_serve_live_gen("B")
	var sync_b := LocalSyncScript.new(_root)
	var installed_b: Dictionary = sync_b.load_project(PID, "live")
	var level_b: Dictionary = sync_b.load_level(installed_b, "campaign/levels/1.json")
	var candidate := _reload_candidate(level_b.get("chapter", {}), installed_b)
	var prepared: Dictionary = session.prepare_live_reload(token_a, candidate)
	_expect(prepared.get("ok", false), "S3 准备事务")
	var prepared_chapter: Dictionary = prepared.get("chapter", {})

	var committed: Dictionary = session.commit_live_reload(token_a, prepared)
	_expect(committed.get("ok", false), "S3 提交成功：" + str(committed.get("error", "")))
	var token_b := str(committed.get("token", ""))
	_expect(token_b != "" and token_b != token_a, "S3 提交换新令牌")
	_expect(token_b == str(prepared.get("token", "")), "S3 提交令牌与准备一致")
	_expect(not session.studio_live_source().is_empty(), "S3 提交后 live 视图仍开启")

	# 旧令牌全面失效（存快照与结算都被拒）
	_expect(not session.save_battle_progress(token_a, chapter_a, {}).get("ok", false), "S3 旧令牌存快照被拒")
	_expect(not session.settle_battle(token_a, "win", chapter_a).get("ok", false), "S3 旧令牌结算被拒")

	# 新令牌可用：存战斗快照 → 中断战斗读出 B 代内容
	var saved_b: Dictionary = session.save_battle_progress(token_b, prepared_chapter, _battle_state(3))
	_expect(saved_b.get("ok", false), "S3 新令牌存快照：" + str(saved_b.get("error", "")))
	var interrupted: Dictionary = session.get_interrupted_battle()
	_expect(interrupted.get("chapter", {}).get("enemyUnits", []).size() == 2, "S3 中断战斗读 B 代战场")

	# 全局配置已切到 B 代
	_expect(str((session.list_levels()[0] as Dictionary).get("name", "")) == "第一关（B 代）", "S3 提交后配置切到 B 代")

	# 重开读新代（不回到旧清单）并换第三个令牌
	var restarted: Dictionary = session.restart_interrupted_battle()
	_expect(restarted.get("ok", false), "S3 重开：" + str(restarted.get("error", "")))
	_expect(str(restarted.get("token", "")) != token_b, "S3 重开换新令牌")
	_expect(restarted.get("chapter", {}).get("enemyUnits", []).size() == 2, "S3 重开仍读 B 代")

	# 新代结算 win 幂等；结算后 live 视图关闭
	var token_c := str(restarted.get("token", ""))
	var win_chapter: Dictionary = restarted.get("chapter", {})
	var settled: Dictionary = session.settle_battle(token_c, "win", win_chapter)
	_expect(settled.get("ok", false), "S3 新代结算：" + str(settled.get("error", "")))
	var again: Dictionary = session.settle_battle(token_c, "win", win_chapter)
	_expect(bool(again.get("already_settled", false)), "S3 同令牌重复结算幂等")
	_expect(session.studio_live_source().is_empty(), "S3 结算后 live 视图为空")
	session.leave_studio_campaign()

	# 跨会话落盘恢复：同一 live 店 + 同一存档目录，新会话读出通关态且无 attempt 残留
	var session2 := _new_session("commit")
	if bool(_open_live(session2).get("ok", false)):
		_expect(session2.load_profile(profile_id).get("ok", false), "S3 跨会话读档")
		var profile: Dictionary = session2.get_profile()
		_expect((profile.get("completed_levels", []) as Array).has(LEVEL_ID), "S3 通关落盘")
		_expect(session2.get_interrupted_battle().is_empty(), "S3 落盘无 attempt 残留")
		session2.leave_studio_campaign()


# ============================================================
# S4 提交落盘失败回滚与重试
# ============================================================

func _test_commit_rollback() -> void:
	_serve_live_gen("A")
	var session := _new_session("rollback")
	var ctx := _open_live(session)
	if not bool(ctx.get("ok", false)):
		return
	_expect(session.create_profile("热更丁").get("ok", false), "S4 建档")
	var prep_a: Dictionary = session.prepare_battle(LEVEL_ID)
	_expect(prep_a.get("ok", false), "S4 A 代出征")
	var token_a := str(prep_a.get("token", ""))
	var chapter_a: Dictionary = prep_a.get("chapter", {})

	_serve_live_gen("B")
	var sync_b := LocalSyncScript.new(_root)
	var installed_b: Dictionary = sync_b.load_project(PID, "live")
	var level_b: Dictionary = sync_b.load_level(installed_b, "campaign/levels/1.json")
	var candidate := _reload_candidate(level_b.get("chapter", {}), installed_b)
	var prepared: Dictionary = session.prepare_live_reload(token_a, candidate)
	_expect(prepared.get("ok", false), "S4 准备事务")

	# 注入落盘失败（目录不可写），提交必须失败并回滚
	var good_dir: String = session.base_dir
	session.base_dir = BROKEN_DIR
	var committed: Dictionary = session.commit_live_reload(token_a, prepared)
	_expect(not committed.get("ok", false), "S4 落盘失败时提交返回失败")
	_expect(str(committed.get("error", "")).contains("回滚"), "S4 失败文案说明已回滚可重试：" + str(committed.get("error", "")))

	# 恢复可写目录后验证原局无损
	session.base_dir = good_dir
	_expect(str(session.get_interrupted_battle().get("token", "")) == token_a, "S4 回滚后旧 attempt 保留")
	_expect(str((session.list_levels()[0] as Dictionary).get("name", "")) == "第一关（A 代）", "S4 回滚后配置仍是 A 代")
	_expect(session.save_battle_progress(token_a, chapter_a, _battle_state(4)).get("ok", false), "S4 回滚后原局可继续存快照")

	# 同一 prepared 重试提交成功
	var retry: Dictionary = session.commit_live_reload(token_a, prepared)
	_expect(retry.get("ok", false), "S4 修复后重试提交成功：" + str(retry.get("error", "")))
	var token_b := str(retry.get("token", ""))
	_expect(token_b != "" and token_b != token_a, "S4 重试换新令牌")
	_expect(session.save_battle_progress(token_b, prepared.get("chapter", {}), _battle_state(5)).get("ok", false), "S4 重试后新令牌存快照")
	_expect(str((session.list_levels()[0] as Dictionary).get("name", "")) == "第一关（B 代）", "S4 重试后配置切到 B 代")
	_expect(not session.settle_battle(token_a, "win", chapter_a).get("ok", false), "S4 重试后旧令牌仍被拒")
	session.settle_battle(token_b, "abandon", prepared.get("chapter", {}))
	session.leave_studio_campaign()


# ============================================================
# S5 跨代视觉缓存（同 id 换 sha → 新像素）
# ============================================================

func _test_visual_cache_generations() -> void:
	var visual_root: String = ProjectSettings.globalize_path(TMP.path_join("visual"))
	var png_a := _make_png(8, 8, Color(1, 0, 0, 1))
	var png_b := _make_png(8, 8, Color(0, 0, 1, 1))
	var sha_a := ManifestScript.sha256_hex(png_a)
	var sha_b := ManifestScript.sha256_hex(png_b)

	_write_json(visual_root.path_join("library.json"), {"version": 1, "assets": [_terrain_descriptor(sha_a, png_a.size())]})
	_write_bytes(_adapter_blob_path(visual_root, sha_a), png_a)
	var adapter := AdapterScript.new(visual_root)
	var v_a: Dictionary = adapter.resolve("aid")
	_expect(not bool(v_a.get("missing", true)), "S5 A 代素材可解析")
	_expect(_color_count(v_a, Color(1, 0, 0, 1)) > 0 and _color_count(v_a, Color(0, 0, 1, 1)) == 0, "S5 A 代像素为红")

	# 换代：同 id 换 sha，旧 blob 保留（live 私有库原位更新风格）
	_write_json(visual_root.path_join("library.json"), {"version": 1, "assets": [_terrain_descriptor(sha_b, png_b.size())]})
	_write_bytes(_adapter_blob_path(visual_root, sha_b), png_b)
	var v_b: Dictionary = adapter.resolve("aid")
	_expect(not bool(v_b.get("missing", true)), "S5 换代后素材可解析")
	_expect(_color_count(v_b, Color(0, 0, 1, 1)) > 0 and _color_count(v_b, Color(1, 0, 0, 1)) == 0, "S5 同实例换代后拿到新像素")
	var adapter2 := AdapterScript.new(visual_root)
	var v_c: Dictionary = adapter2.resolve("aid")
	_expect(not bool(v_c.get("missing", true)) and _color_count(v_c, Color(0, 0, 1, 1)) > 0, "S5 新实例拿到新像素")
	_expect(bool(adapter2.resolve("nope").get("missing", true)), "S5 未知 id 走占位")



## 最小合法战斗快照 state（与 campaign_save_recovery_contract 同口径）。
func _battle_state(turn: int) -> Dictionary:
	return {
		"turn_number": turn,
		"phase": &"player",
		"hosting": false,
		"prefs": {},
		"result": &"",
	}

func _make_png(w: int, h: int, color: Color) -> PackedByteArray:
	var img := Image.create(w, h, false, Image.FORMAT_RGBA8)
	img.fill(color)
	return img.save_png_to_buffer()


func _terrain_descriptor(sha: String, byte_count: int) -> Dictionary:
	return {
		"id": "aid", "kind": "terrain", "name": "热更测试地块", "tags": [],
		"image": "sheet.png", "sha256": sha, "bytes": byte_count, "width": 8, "height": 8,
		"render": {
			"crop": null, "mode": "full", "scale": 1,
			"pivot": {"x": 0.5, "y": 1.0}, "pivot_space": "frame",
			"footprint": {"w": 1, "h": 1},
		},
	}


func _adapter_blob_path(root: String, sha: String) -> String:
	return root.path_join("blobs").path_join(sha.substr(0, 2)).path_join(sha)


func _color_count(visual: Dictionary, color: Color) -> int:
	var texture: Variant = visual.get("texture", null)
	if texture == null or not (texture is Texture2D):
		return -1
	var img: Image = texture.get_image()
	if img == null or img.is_empty():
		return -1
	var count := 0
	for y in img.get_height():
		for x in img.get_width():
			if img.get_pixel(x, y) == color:
				count += 1
	return count
