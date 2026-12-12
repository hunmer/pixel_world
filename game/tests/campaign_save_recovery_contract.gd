## campaign_save_recovery_contract.gd — 冒险模式存档底线契约（发布清单 10）
##
## 覆盖：隔离档在四个时点（战前 / 己方行动后 / 敌方回合后 / 结算时）模拟退出再
## 恢复；恢复路径（继续对局 / 重战 / 返回选图 / 备份恢复 / 写入失败后重试 / 跨档
## 与跨目录切换）；数值对拍（金币、装备四槽、物品与限购次数、经验等级、解锁状态
## 退出前后一致）；不变量：全程无坏档、settle_battle 幂等（同会话重放与跨会话旧
## token 均不重复发奖）、campaign 存档与 battle_saves 隔离（全流程零写
## user://battle_saves，战斗快照走 campaign 档内 record，identity 为 campaign 命名
## 空间；出征 save_identity 留空由 campaign_battle_bridge.gd enter_battle/resume
## 静态保证）。剧情选择（story/choices）：冒险档案暂无该字段，ch01 对话接入落点
## 定型后补拍（见 summary 缺口清单）。与 campaign_contract.gd 互补：那边按单点
## 行为断言，这边以同一数值对拍矩阵系统覆盖四时点。
## 临时目录：user://campaign_save_recovery_tmp/<tag>（每个测试独立子目录，互不污染）。
## 运行：godot --headless --path game --script res://tests/campaign_save_recovery_contract.gd

extends SceneTree

const SessionScript := preload("res://scripts/campaign/campaign_session.gd")
const StoreScript := preload("res://scripts/campaign/campaign_profile_store.gd")
const CampaignFixture := preload("res://tests/fixtures/campaign_fixture.gd")

const ROOT := "user://campaign_save_recovery_tmp"
const BATTLE_SAVES_DIR := "user://battle_saves"
const L0 := "plains_skirmish"
const L1 := "river_crossing"
const SLOTS := ["weapon", "shield", "staff", "relic"]

var failures: Array[String] = []
var _sessions: Array = []
var _cur_dir := ""
var _battle_saves_before: Array = []


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	_cleanup_root()
	_battle_saves_before = _battle_saves_listing()
	var fixture: Dictionary = CampaignFixture.setup()
	_expect(bool(fixture.get("ok", false)), "fixture: 战役夹具注入失败：%s" % str(fixture.get("error", "")))
	_test_exit_before_battle()
	_test_exit_after_player_action()
	_test_exit_after_enemy_turn()
	_test_exit_at_settlement()
	_test_write_failure_retry_no_bad_save()
	_test_progress_save_failure_no_bad_save()
	_test_backup_recovery_mid_battle()
	_test_profile_and_dir_isolation()
	CampaignFixture.teardown()
	_cleanup_root()
	_expect(_battle_saves_listing() == _battle_saves_before,
		"battle_saves 隔离：契约全程不得写入 user://battle_saves（前 %s 后 %s）"
			% [str(_battle_saves_before), str(_battle_saves_listing())])
	for raw_session in _sessions:
		var node := raw_session as Node
		if node != null and is_instance_valid(node):
			node.free()
	if failures.is_empty():
		print("CAMPAIGN_SAVE_RECOVERY_OK")
		quit(0)
	else:
		for f in failures:
			print("FAIL: " + f)
		print("CAMPAIGN_SAVE_RECOVERY_FAIL (%d)" % failures.size())
		quit(1)


# ============================================================
# 时点 1：战前（出征挂起、未打任何行动）退出恢复
# ============================================================

func _test_exit_before_battle() -> void:
	var session := _begin("t1_pre")
	var pid := _rich_profile(session, "战前队")
	var base := session.get_profile()
	var prepared: Dictionary = session.prepare_battle(L0)
	_expect(bool(prepared.get("ok", false)), "t1: 出征应成功，实际 %s" % str(prepared.get("error", "")))
	if not bool(prepared.get("ok", false)):
		return
	var interrupted: Dictionary = session.get_interrupted_battle()
	_expect(not interrupted.has("chapter"), "t1: 战前时点尚无战斗快照（仅挂起标记）")
	# 「退出」→ 全新会话从磁盘恢复：磁盘安全态 = 出征前快照 + 挂起标记
	# （docs/campaign_loop.md：重载带挂起标记的档案 = 恢复出征前状态，库存为出征前满态）
	var fresh := _mk_session()
	var loaded: Dictionary = fresh.load_profile(pid)
	_expect(bool(loaded.get("ok", false)), "t1: 战前退出后应可恢复，实际 %s" % str(loaded.get("error", "")))
	if not bool(loaded.get("ok", false)):
		return
	_expect(str(loaded.get("notice", "")).contains("中断"), "t1: 恢复应提示战斗中断，实际 %s" % str(loaded.get("notice", "")))
	_expect(str(loaded.get("interrupted_level_id", "")) == L0, "t1: 应指向中断关卡")
	_expect_restored_base(fresh, base, "t1 战前恢复")
	# 恢复路径 A：继续对局不可用（旧档无快照）→ 走重战/返回选图
	var restored: Dictionary = fresh.get_interrupted_battle()
	_expect(restored.has("level_id") and not restored.has("chapter"),
		"t1: 战前中断无快照，继续对局应不可用（仅重战/返回选图）")
	_expect(not bool(fresh.prepare_battle(L0).get("ok", true)), "t1: 挂起未处理前不得另开战斗")
	# 恢复路径 B：返回选图（abandon 回滚出征快照，数值回出征前）
	var abandoned: Dictionary = fresh.settle_battle(str(restored.get("token", "")), &"abandon")
	_expect(bool(abandoned.get("ok", false)), "t1: 返回选图（abandon）应成功，实际 %s" % str(abandoned.get("error", "")))
	_expect_restored_base(fresh, base, "t1 返回选图")
	# 恢复路径 C：重战（restart 回滚快照 + 全新出征令牌）——需先重新出征造新挂起
	var reprepared: Dictionary = fresh.prepare_battle(L0)
	_expect(bool(reprepared.get("ok", false)), "t1: 返回选图后应可再次出征，实际 %s" % str(reprepared.get("error", "")))
	if not bool(reprepared.get("ok", false)):
		return
	var fresh3 := _mk_session()
	fresh3.load_profile(pid)
	var old_token := str(fresh3.get_interrupted_battle().get("token", ""))
	var restarted: Dictionary = fresh3.restart_interrupted_battle()
	_expect(bool(restarted.get("ok", false)), "t1: 重战应成功，实际 %s" % str(restarted.get("error", "")))
	if bool(restarted.get("ok", false)):
		_expect(str(restarted.get("token", "")) != old_token and old_token != "", "t1: 重战应签发新出征令牌")
		_expect(bool(fresh3.settle_battle(str(restarted.get("token", "")), &"abandon").get("ok", false)),
			"t1: 重战后返回选图应闭环")


# ============================================================
# 时点 2：己方行动后（玩家回合内）退出恢复
# ============================================================

func _test_exit_after_player_action() -> void:
	var session := _begin("t2_player")
	var pid := _rich_profile(session, "行动队")
	var base := session.get_profile()
	var prepared: Dictionary = session.prepare_battle(L1)
	_expect(bool(prepared.get("ok", false)), "t2: 出征应成功，实际 %s" % str(prepared.get("error", "")))
	if not bool(prepared.get("ok", false)):
		return
	var token := str(prepared.token)
	# 模拟己方行动：我方推进并受创 + 附加行动标记（玩家回合 T1）
	var chapter: Dictionary = prepared.chapter
	var player := chapter.playerUnits[0] as Dictionary
	var hurt := maxi(1, int(player.get("hp", 1)) - 6)
	player["hp"] = hurt
	player["hasMoved"] = true
	var enemy := chapter.enemyUnits[0] as Dictionary
	enemy["hp"] = maxi(1, int(enemy.get("hp", 1)) - 4)
	var saved: Dictionary = session.save_battle_progress(token, chapter, _battle_state(1, &"player"))
	_expect(bool(saved.get("ok", false)), "t2: 己方行动后快照保存应成功，实际 %s" % str(saved.get("error", "")))
	_expect_campaign_record_identity(session, pid, L1, "t2")
	# 「退出」→ 恢复
	var fresh := _mk_session()
	var loaded: Dictionary = fresh.load_profile(pid)
	_expect(bool(loaded.get("ok", false)) and str(loaded.get("notice", "")).contains("中断"),
		"t2: 己方行动后退出恢复应提示中断")
	_expect_same_state(session, fresh, "t2 己方行动后")
	# 恢复路径 A：继续对局（快照完整恢复：战场进度 + 回合状态）
	var restored: Dictionary = fresh.get_interrupted_battle()
	_expect(restored.has("chapter") and restored.has("state"), "t2: 应有可恢复的战场快照")
	if restored.has("chapter") and restored.has("state"):
		_expect(int(restored.state.turn_number) == 1, "t2: 继续对局应回到 T1 玩家回合")
		_expect(str(restored.state.phase) == "player", "t2: 恢复阶段应为玩家行动阶段")
		_expect(int(restored.chapter.playerUnits[0].hp) == hurt, "t2: 恢复应保留我方受创后的生命")
		_expect(bool(restored.chapter.playerUnits[0].hasMoved), "t2: 恢复应保留行动标记")
		_expect(int(restored.chapter.enemyUnits[0].hp) == maxi(1, int(enemy.hp)),
			"t2: 恢复应保留敌方受创后的生命")
		# 继续打完：从恢复的 chapter 直接结算胜利（继续对局闭环）
		var receipt: Dictionary = fresh.settle_battle(str(restored.get("token", "")), &"win", restored.chapter)
		_expect(bool(receipt.get("ok", false)), "t2: 恢复后继续打完并结算应成功，实际 %s" % str(receipt.get("error", "")))
		if bool(receipt.get("ok", false)):
			_expect(int(fresh.get_profile().gold) == int(base.gold) + 220,
				"t2: 首通 %s 应入账 220 金（80→300），实际 %d" % [L1, int(fresh.get_profile().gold)])
			_expect_completed(fresh, [L0, L1], "t2")
			# 再退出：结算后数值持久
			var fresh2 := _mk_session()
			fresh2.load_profile(pid)
			_expect_same_state(fresh, fresh2, "t2 结算后退出")


# ============================================================
# 时点 3：敌方回合后（回到玩家回合 T2）退出恢复 + 快照覆盖语义
# ============================================================

func _test_exit_after_enemy_turn() -> void:
	var session := _begin("t3_enemy")
	var pid := _rich_profile(session, "敌后队")
	var prepared: Dictionary = session.prepare_battle(L1)
	_expect(bool(prepared.get("ok", false)), "t3: 出征应成功，实际 %s" % str(prepared.get("error", "")))
	if not bool(prepared.get("ok", false)):
		return
	var token := str(prepared.token)
	var chapter: Dictionary = prepared.chapter
	# T1 玩家行动（轻量）→ 敌方回合结束（敌军推进，我方受创）→ 回到玩家 T2
	chapter.playerUnits[0]["hp"] = maxi(1, int(chapter.playerUnits[0].get("hp", 1)) - 3)
	var saved1: Dictionary = session.save_battle_progress(token, chapter, _battle_state(1, &"player"))
	_expect(bool(saved1.get("ok", false)), "t3: T1 快照应保存成功")
	(chapter.enemyUnits[0] as Dictionary)["hasMoved"] = true
	chapter.playerUnits[0]["hp"] = maxi(1, int(chapter.playerUnits[0].hp) - 8)
	var saved2: Dictionary = session.save_battle_progress(token, chapter, _battle_state(2, &"player"))
	_expect(bool(saved2.get("ok", false)), "t3: 敌方回合后（T2）快照应保存成功，实际 %s" % str(saved2.get("error", "")))
	# 「退出」→ 恢复：继续对局回到 T2 玩家回合（最新快照，非 T1）
	var fresh := _mk_session()
	var loaded: Dictionary = fresh.load_profile(pid)
	_expect(bool(loaded.get("ok", false)), "t3: 敌方回合后退出恢复应成功")
	_expect_same_state(session, fresh, "t3 敌方回合后")
	var restored: Dictionary = fresh.get_interrupted_battle()
	_expect(restored.has("chapter") and restored.has("state"), "t3: 应有可恢复快照")
	if restored.has("chapter") and restored.has("state"):
		_expect(int(restored.state.turn_number) == 2, "t3: 继续对局应回到 T2（最新快照覆盖旧快照）")
		_expect(int(restored.chapter.playerUnits[0].hp) == int(chapter.playerUnits[0].hp),
			"t3: 恢复生命应与最新快照一致（敌方回合伤害保留）")
		# 快照覆盖：再推进一回合再存 → 再恢复 → T3（继续对局始终拿最新）
		(restored.chapter as Dictionary).playerUnits[0]["hp"] = maxi(1, int(restored.chapter.playerUnits[0].hp) - 2)
		var saved3: Dictionary = fresh.save_battle_progress(str(restored.get("token", "")), restored.chapter, _battle_state(3, &"player"))
		_expect(bool(saved3.get("ok", false)), "t3: 恢复后继续行动再存应成功")
		var fresh2 := _mk_session()
		fresh2.load_profile(pid)
		var restored3: Dictionary = fresh2.get_interrupted_battle()
		_expect(int(restored3.get("state", {}).get("turn_number", 0)) == 3,
			"t3: 二次恢复应拿到覆盖后的最新快照（T3）")
		# 恢复路径 B：重战（丢弃敌我全部战场损伤，满状态重开）
		var restarted: Dictionary = fresh2.restart_interrupted_battle()
		_expect(bool(restarted.get("ok", false)), "t3: 重战应成功")
		if bool(restarted.get("ok", false)):
			var hub: Dictionary = ((restarted.chapter as Dictionary).playerUnits[0] as Dictionary)
			_expect(int(hub.hp) > int(restored3.get("chapter", {}).get("playerUnits", [{}])[0].get("hp", 0)),
				"t3: 重战应丢弃旧战场损伤")


# ============================================================
# 时点 4：结算时（胜利入账后）退出恢复 + 幂等不变量
# ============================================================

func _test_exit_at_settlement() -> void:
	var session := _begin("t4_settle")
	var pid := _rich_profile(session, "结算队")
	var prepared: Dictionary = session.prepare_battle(L1)
	_expect(bool(prepared.get("ok", false)), "t4: 出征应成功，实际 %s" % str(prepared.get("error", "")))
	if not bool(prepared.get("ok", false)):
		return
	var token := str(prepared.token)
	var chapter: Dictionary = prepared.chapter
	(chapter.playerUnits[0] as Dictionary)["exp"] = int(chapter.playerUnits[0].get("exp", 0)) + 40
	var settled: Dictionary = session.settle_battle(token, &"win", chapter)
	_expect(bool(settled.get("ok", false)), "t4: 结算胜利应成功，实际 %s" % str(settled.get("error", "")))
	if not bool(settled.get("ok", false)):
		return
	var gold_after := int(session.get_profile().gold)
	var roster_after: Array = session.get_profile().roster
	var exp_after := int((roster_after[0] as Dictionary).get("exp", 0))
	# 不变量：同会话同 token 重放 → 幂等（缓存 + already_settled，不重复发奖）
	var replay: Dictionary = session.settle_battle(token, &"win", chapter)
	_expect(bool(replay.get("ok", false)) and bool(replay.get("already_settled", false)),
		"t4: 同会话重放应命中幂等缓存（already_settled）")
	_expect(int(session.get_profile().gold) == gold_after, "t4: 幂等重放不得重复发金币")
	# 「退出」→ 恢复：结算后无中断提示、数值全量持久
	var fresh := _mk_session()
	var loaded: Dictionary = fresh.load_profile(pid)
	_expect(bool(loaded.get("ok", false)), "t4: 结算后退出恢复应成功")
	_expect(str(loaded.get("notice", "")) == "", "t4: 结算后恢复不得带中断提示，实际 %s" % str(loaded.get("notice", "")))
	_expect_same_state(session, fresh, "t4 结算后")
	_expect(int((fresh.get_profile().roster[0] as Dictionary).get("exp", 0)) == exp_after,
		"t4: 结算吸收的经验应持久")
	# 不变量：跨会话旧 token 重放 → attempt 已清，必须拒绝且不重复发奖
	var replay2: Dictionary = fresh.settle_battle(token, &"win", chapter)
	_expect(not bool(replay2.get("ok", true)), "t4: 跨会话旧 token 重放应被拒绝（attempt 已清）")
	_expect(int(fresh.get_profile().gold) == gold_after, "t4: 拒绝重放不得改动金币")


# ============================================================
# 写入失败后重试（结算时点）不产生坏档
# ============================================================

func _test_write_failure_retry_no_bad_save() -> void:
	var session := _begin("t5_writefail")
	var pid := _rich_profile(session, "重试队")
	var base := session.get_profile()
	var prepared: Dictionary = session.prepare_battle(L1)
	_expect(bool(prepared.get("ok", false)), "t5: 出征应成功，实际 %s" % str(prepared.get("error", "")))
	if not bool(prepared.get("ok", false)):
		return
	var token := str(prepared.token)
	var chapter: Dictionary = prepared.chapter
	var grown_exp := int((chapter.playerUnits[0] as Dictionary).get("exp", 0)) + 40
	(chapter.playerUnits[0] as Dictionary)["exp"] = grown_exp
	var state := _battle_state(2, &"player")
	_expect(bool(session.save_battle_progress(token, chapter, state).get("ok", false)), "t5: 战中快照应先落盘成功")
	# 结算写失败（磁盘故障注入）
	var faulty := FaultyStore.new()
	faulty.base_dir = session.base_dir
	session._store = faulty
	var failed: Dictionary = session.settle_battle(token, &"win", chapter)
	_expect(not bool(failed.get("ok", true)) and bool(failed.get("retryable", false)),
		"t5: 胜利结算写失败应返回可重试错误")
	_expect(int(session.get_profile().gold) == int(base.gold), "t5: 写失败时不得入账金币")
	# 「退出」→ 恢复：磁盘是安全态好档（非坏档），中断战斗与快照仍可恢复
	var fresh := _mk_session()
	var loaded: Dictionary = fresh.load_profile(pid)
	_expect(bool(loaded.get("ok", false)), "t5: 写失败后磁盘仍应是可加载的好档（无坏档）")
	_expect(int(fresh.get_profile().gold) == int(base.gold), "t5: 恢复后金币应为出征前值（未入账）")
	var restored: Dictionary = fresh.get_interrupted_battle()
	_expect(restored.has("chapter") and int(restored.get("state", {}).get("turn_number", 0)) == 2,
		"t5: 恢复后战斗快照（T2）应仍可继续对局")
	# 恢复后重试结算（写已修复）→ 恰好入账一次
	var receipt: Dictionary = fresh.settle_battle(str(restored.get("token", "")), &"win", restored.chapter)
	_expect(bool(receipt.get("ok", false)), "t5: 修复后重试应成功，实际 %s" % str(receipt.get("error", "")))
	if bool(receipt.get("ok", false)):
		_expect(int(fresh.get_profile().gold) == int(base.gold) + 220,
			"t5: 重试应恰好入账一次（80→300），实际 %d" % int(fresh.get_profile().gold))
		_expect(int((fresh.get_profile().roster[0] as Dictionary).get("exp", 0)) >= grown_exp,
			"t5: 重试应吸收终局经验（exp ≥ %d）" % grown_exp)
		# 再退出恢复：入账持久且无中断
		var fresh2 := _mk_session()
		var reloaded: Dictionary = fresh2.load_profile(pid)
		_expect(bool(reloaded.get("ok", false)) and str(reloaded.get("notice", "")) == "",
			"t5: 重试入账后退出恢复应无中断提示")
		_expect(int(fresh2.get_profile().gold) == int(base.gold) + 220, "t5: 重试入账应持久")
		_expect_restored_completed(fresh2, [L0, L1], "t5")


# ============================================================
# 写入失败后重试（快照保存时点）不产生坏档
# ============================================================

func _test_progress_save_failure_no_bad_save() -> void:
	var session := _begin("t5b_progressfail")
	var pid := _rich_profile(session, "快照失败队")
	var prepared: Dictionary = session.prepare_battle(L1)
	_expect(bool(prepared.get("ok", false)), "t5b: 出征应成功，实际 %s" % str(prepared.get("error", "")))
	if not bool(prepared.get("ok", false)):
		return
	var chapter: Dictionary = prepared.chapter
	(chapter.playerUnits[0] as Dictionary)["hp"] = maxi(1, int(chapter.playerUnits[0].get("hp", 1)) - 5)
	var faulty := FaultyStore.new()
	faulty.base_dir = session.base_dir
	session._store = faulty
	var failed: Dictionary = session.save_battle_progress(str(prepared.token), chapter, _battle_state(1, &"player"))
	_expect(not bool(failed.get("ok", true)) and str(failed.get("error", "")).contains("落盘失败"),
		"t5b: 快照写失败应报落盘失败错误，实际 %s" % str(failed.get("error", "")))
	# 「退出」→ 恢复：好档、有挂起、无快照（快照未写成）→ 重战可用
	var fresh := _mk_session()
	var loaded: Dictionary = fresh.load_profile(pid)
	_expect(bool(loaded.get("ok", false)), "t5b: 快照写失败后磁盘仍是好档")
	_expect(str(loaded.get("interrupted_level_id", "")) == L1, "t5b: 挂起标记应在（出征安全态）")
	var restored: Dictionary = fresh.get_interrupted_battle()
	_expect(not restored.has("chapter"), "t5b: 写失败的快照不得半成品可恢复")
	var restarted: Dictionary = fresh.restart_interrupted_battle()
	_expect(bool(restarted.get("ok", false)), "t5b: 无快照时重战应可用，实际 %s" % str(restarted.get("error", "")))


# ============================================================
# 备份恢复路径：主档损坏回退 .bak（战中时点）
# ============================================================

func _test_backup_recovery_mid_battle() -> void:
	var session := _begin("t6_bak")
	var pid := _rich_profile(session, "备份队")
	var base := session.get_profile()
	var prepared: Dictionary = session.prepare_battle(L1)
	_expect(bool(prepared.get("ok", false)), "t6: 出征应成功，实际 %s" % str(prepared.get("error", "")))
	if not bool(prepared.get("ok", false)):
		return
	var chapter: Dictionary = prepared.chapter
	(chapter.playerUnits[0] as Dictionary)["hp"] = maxi(1, int(chapter.playerUnits[0].get("hp", 1)) - 4)
	_expect(bool(session.save_battle_progress(str(prepared.token), chapter, _battle_state(2, &"player")).get("ok", false)),
		"t6: 战中快照应先落盘成功")
	# 损坏主档（合法 JSON 但结构损坏 → codec 校验不过，触发备份回退）
	var main_path := session.base_dir.path_join(StoreScript._safe_stem("campaign:" + pid) + ".json")
	_write_file(main_path, "{\"broken\": true}")
	var fresh := _mk_session()
	var loaded: Dictionary = fresh.load_profile(pid)
	_expect(bool(loaded.get("ok", false)), "t6: 主档损坏应从备份恢复（loadable）")
	if not bool(loaded.get("ok", false)):
		return
	_expect(str(loaded.get("notice", "")).contains("备份恢复"), "t6: 应提示从备份恢复，实际 %s" % str(loaded.get("notice", "")))
	# 备份是上一次成功落盘（出征安全态）：数值回出征前、挂起可重战
	_expect_restored_base(fresh, base, "t6 备份恢复")
	var restored: Dictionary = fresh.get_interrupted_battle()
	_expect(not restored.has("chapter"), "t6: 备份时点早于快照写入 → 无快照，走重战")
	var restarted: Dictionary = fresh.restart_interrupted_battle()
	_expect(bool(restarted.get("ok", false)), "t6: 备份恢复后重战应可用")
	if bool(restarted.get("ok", false)):
		_expect(bool(fresh.settle_battle(str(restarted.get("token", "")), &"abandon").get("ok", false)),
			"t6: 备份恢复后返回选图应闭环")


# ============================================================
# 跨档与跨目录（换战役 scope）切换不串档
# ============================================================

func _test_profile_and_dir_isolation() -> void:
	var session := _begin("t7_iso")
	var pid_a := _rich_profile(session, "A 队")
	# 同目录第二档 B（换存档档位）：基线对拍
	var created_b: Dictionary = session.create_profile("B 队")
	_expect(bool(created_b.get("ok", false)), "t7: B 档应可创建")
	var pid_b := str(session.get_profile().get("id", ""))
	var base_b := session.get_profile()
	var base_b_purchases := (session._state.get("shop_purchases", {}) as Dictionary).duplicate(true)
	# A 档完整战斗周期（出征 → 己方行动 → 敌方回合 → 胜利结算）
	var back: Dictionary = session.load_profile(pid_a)
	_expect(bool(back.get("ok", false)), "t7: 切回 A 档应成功")
	var prepared: Dictionary = session.prepare_battle(L1)
	_expect(bool(prepared.get("ok", false)), "t7: A 档出征应成功")
	if not bool(prepared.get("ok", false)):
		return
	var chapter: Dictionary = prepared.chapter
	(chapter.playerUnits[0] as Dictionary)["hp"] = maxi(1, int(chapter.playerUnits[0].get("hp", 1)) - 7)
	(chapter.enemyUnits[0] as Dictionary)["hp"] = maxi(1, int(chapter.enemyUnits[0].get("hp", 1)) - 9)
	_expect(bool(session.save_battle_progress(str(prepared.token), chapter, _battle_state(1, &"player")).get("ok", false)),
		"t7: A 档战中保存应成功")
	(chapter.playerUnits[0] as Dictionary)["exp"] = int(chapter.playerUnits[0].get("exp", 0)) + 30
	_expect(bool(session.settle_battle(str(prepared.token), &"win", chapter).get("ok", false)), "t7: A 档结算应成功")
	# B 档不受 A 档全流程影响（数值、限购、解锁全量对拍）
	var switch_b: Dictionary = session.load_profile(pid_b)
	_expect(bool(switch_b.get("ok", false)), "t7: A 档周期后切 B 档应成功")
	_expect(JSON.stringify(session.get_profile()) == JSON.stringify(base_b),
		"t7: B 档档案数值不得被 A 档周期污染（%s vs %s）" % [str(base_b), str(session.get_profile())])
	_expect(JSON.stringify(session._state.get("shop_purchases", {})) == JSON.stringify(base_b_purchases),
		"t7: B 档限购记录不得被污染")
	_expect(not _unlocked_ids(session).has(L1), "t7: B 档不得继承 A 档的 L1 解锁")
	# 跨目录切换（换战役 scope）：切走空目录看不到档案，切回原目录档案完整
	var switcher := _mk_session()
	switcher.configure_store_dir(ROOT.path_join("t7_iso_other"))
	_expect(switcher.list_profiles().is_empty(), "t7: 切换到空目录不得看到原目录档案")
	switcher.configure_store_dir(_cur_dir)
	var reloaded: Dictionary = switcher.load_profile(pid_a)
	_expect(bool(reloaded.get("ok", false)), "t7: 切回原目录应可加载 A 档")
	if bool(reloaded.get("ok", false)):
		_expect_restored_completed(switcher, [L0, L1], "t7 切回")
		_expect(int(switcher.get_profile().gold) == 300, "t7: 切回后 A 档金币应为 300，实际 %d" % int(switcher.get_profile().gold))


# ============================================================
# 共享工具
# ============================================================

## 建一个有数值差异度的档案：首胜 L0（200 金 + 掉落入库）、装盾与秘宝（装备四槽
## 覆盖两槽）、买一瓶限购 mpPotion（限购计数覆盖）。返回档案 id。
func _rich_profile(session: SessionScript, name: String) -> String:
	var created: Dictionary = session.create_profile(name)
	_expect(bool(created.get("ok", false)), "setup: 建档失败 %s" % str(created.get("error", "")))
	if not bool(created.get("ok", false)):
		return ""
	var pid := str(session.get_profile().get("id", ""))
	_win_once(session, L0)
	var rid := String(((session.get_profile()["roster"] as Array)[0] as Dictionary).get("id", ""))
	_expect(bool(session.equip_item(rid, "leatherShield").get("ok", false)), "setup: 装盾应成功")
	_expect(bool(session.equip_item(rid, "campaignCloak").get("ok", false)), "setup: 装秘宝应成功")
	_expect(bool(session.buy_item("mpPotion", 1).get("ok", false)), "setup: 限购药剂应可购买（200 金够 120）")
	return pid


func _win_once(session: SessionScript, level_id: String) -> void:
	var prepared: Dictionary = session.prepare_battle(level_id)
	if not bool(prepared.get("ok", false)):
		failures.append("win_once(%s): 出征失败 %s" % [level_id, str(prepared.get("error", ""))])
		return
	var receipt: Dictionary = session.settle_battle(str(prepared.token), &"win", prepared.chapter)
	if not bool(receipt.get("ok", false)):
		failures.append("win_once(%s): 结算失败 %s" % [level_id, str(receipt.get("error", ""))])


func _battle_state(turn: int, phase: StringName) -> Dictionary:
	return {
		"turn_number": turn,
		"phase": phase,
		"hosting": false,
		"prefs": {},
		"result": &"",
	}


## 数值对拍矩阵：金币、装备四槽、物品、限购次数、经验等级、通关与解锁状态，
## 退出前（a）与恢复后（b）完全一致。saved_at 每次落盘刷新，不在对拍范围。
func _expect_same_state(a: SessionScript, b: SessionScript, tag: String) -> void:
	var pa: Dictionary = a.get_profile()
	var pb: Dictionary = b.get_profile()
	_expect(int(pa.get("gold", -1)) == int(pb.get("gold", -1)),
		"%s: 金币应一致（退出前 %d，恢复后 %d）" % [tag, int(pa.get("gold", -1)), int(pb.get("gold", -1))])
	_expect(_inv_str(pa.get("inventory", [])) == _inv_str(pb.get("inventory", [])),
		"%s: 物品应一致（%s vs %s）" % [tag, _inv_str(pa.get("inventory", [])), _inv_str(pb.get("inventory", []))])
	_expect(JSON.stringify(pa.get("completed_levels", [])) == JSON.stringify(pb.get("completed_levels", [])),
		"%s: 通关记录应一致（%s vs %s）" % [tag, str(pa.get("completed_levels", [])), str(pb.get("completed_levels", []))])
	var ra: Array = pa.get("roster", [])
	var rb: Array = pb.get("roster", [])
	_expect(ra.size() == rb.size(), "%s: 队伍人数应一致（%d vs %d）" % [tag, ra.size(), rb.size()])
	for i in mini(ra.size(), rb.size()):
		var ua: Dictionary = ra[i] as Dictionary
		var ub: Dictionary = rb[i] as Dictionary
		var who := str(ua.get("id", "?"))
		_expect(str(ua.get("id", "")) == str(ub.get("id", "")), "%s: 单位 id 应稳定（%s vs %s）" % [tag, who, str(ub.get("id", ""))])
		_expect(int(ua.get("level", -1)) == int(ub.get("level", -1)),
			"%s: %s 等级应一致（%d vs %d）" % [tag, who, int(ua.get("level", -1)), int(ub.get("level", -1))])
		_expect(int(ua.get("exp", -1)) == int(ub.get("exp", -1)),
			"%s: %s 经验应一致（%d vs %d）" % [tag, who, int(ua.get("exp", -1)), int(ub.get("exp", -1))])
		var ea: Dictionary = ua.get("equipment", {})
		var eb: Dictionary = ub.get("equipment", {})
		for slot in SLOTS:
			_expect(str(ea.get(slot, "")) == str(eb.get(slot, "")),
				"%s: %s 的 %s 槽应一致（%s vs %s）" % [tag, who, slot, str(ea.get(slot, "")), str(eb.get(slot, ""))])
	_expect(JSON.stringify(_unlocked_ids(a)) == JSON.stringify(_unlocked_ids(b)),
		"%s: 解锁状态应一致（%s vs %s）" % [tag, str(_unlocked_ids(a)), str(_unlocked_ids(b))])
	var pur_a: Dictionary = a._state.get("shop_purchases", {})
	var pur_b: Dictionary = b._state.get("shop_purchases", {})
	_expect(int(pur_a.get("clear_index", -1)) == int(pur_b.get("clear_index", -2)),
		"%s: 限购周期应一致（%d vs %d）" % [tag, int(pur_a.get("clear_index", -1)), int(pur_b.get("clear_index", -2))])
	var ca: Dictionary = pur_a.get("counts", {})
	var cb: Dictionary = pur_b.get("counts", {})
	_expect(ca.size() == cb.size(), "%s: 限购条目数应一致（%s vs %s）" % [tag, str(ca), str(cb)])
	for key in ca:
		_expect(cb.has(key) and int(ca[key]) == int(cb.get(key, -1)),
			"%s: %s 的限购次数应一致（%d vs %d）" % [tag, str(key), int(ca[key]), int(cb.get(key, -1))])


## 对拍「回到基线」：abandon/重启/备份恢复后应精确等于出征前（或建档基线）。
func _expect_restored_base(b: SessionScript, base: Dictionary, tag: String) -> void:
	var pb: Dictionary = b.get_profile()
	_expect(int(pb.get("gold", -1)) == int(base.get("gold", -1)),
		"%s: 金币应回到基线（%d，实际 %d）" % [tag, int(base.get("gold", -1)), int(pb.get("gold", -1))])
	_expect(_inv_str(pb.get("inventory", [])) == _inv_str(base.get("inventory", [])),
		"%s: 物品应回到基线（%s，实际 %s）" % [tag, _inv_str(base.get("inventory", [])), _inv_str(pb.get("inventory", []))])
	_expect(JSON.stringify(pb.get("completed_levels", [])) == JSON.stringify(base.get("completed_levels", [])),
		"%s: 通关应回到基线（%s，实际 %s）" % [tag, str(base.get("completed_levels", [])), str(pb.get("completed_levels", []))])
	var ba: Array = base.get("roster", [])
	var rb: Array = pb.get("roster", [])
	_expect(ra_slots_equal(ba, rb), "%s: 装备四槽与等级经验应回到基线" % tag)


## 对拍通关集合。
func _expect_restored_completed(b: SessionScript, want: Array, tag: String) -> void:
	var got: Array = b.get_profile().get("completed_levels", [])
	for level_id in want:
		_expect(got.has(level_id), "%s: 通关应含 %s（实际 %s）" % [tag, level_id, str(got)])


func _expect_completed(b: SessionScript, want: Array, tag: String) -> void:
	_expect_restored_completed(b, want, tag)


## campaign 与 battle_saves 隔离：战斗快照 record 必须走 campaign 命名空间身份。
func _expect_campaign_record_identity(session: SessionScript, pid: String, level_id: String, tag: String) -> void:
	var record: Variant = session._attempt.get("battle_record", null)
	_expect(record is Dictionary, "%s: 快照 record 应存在" % tag)
	if record is Dictionary:
		_expect(str((record as Dictionary).get("identity", "")) == "campaign:%s:%s" % [pid, level_id],
			"%s: 快照身份应为 campaign 命名空间（campaign:%s:%s），实际 %s"
				% [tag, pid, level_id, str((record as Dictionary).get("identity", ""))])


func _unlocked_ids(session: SessionScript) -> Array:
	var out: Array = []
	for e in session.list_levels():
		if bool(e.get("unlocked", false)):
			out.append(String(e.get("id", "")))
	return out


func ra_slots_equal(a_units: Array, b_units: Array) -> bool:
	if a_units.size() != b_units.size():
		return false
	for i in a_units.size():
		var ua: Dictionary = a_units[i] as Dictionary
		var ub: Dictionary = b_units[i] as Dictionary
		if str(ua.get("id", "")) != str(ub.get("id", "")):
			return false
		if int(ua.get("level", -1)) != int(ub.get("level", -1)) or int(ua.get("exp", -1)) != int(ub.get("exp", -1)):
			return false
		var ea: Dictionary = ua.get("equipment", {})
		var eb: Dictionary = ub.get("equipment", {})
		for slot in SLOTS:
			if str(ea.get(slot, "")) != str(eb.get(slot, "")):
				return false
	return true


func _battle_saves_listing() -> Array:
	var out: Array = []
	var dir := DirAccess.open(BATTLE_SAVES_DIR)
	if dir == null:
		return out
	dir.list_dir_begin()
	var fname := dir.get_next()
	while fname != "":
		if fname != "." and fname != "..":
			out.append(fname)
		fname = dir.get_next()
	dir.list_dir_end()
	out.sort()
	return out


class FaultyStore extends "res://scripts/campaign/campaign_profile_store.gd":
	var fail_saves := true

	func save_profile(record: Dictionary) -> Dictionary:
		if fail_saves:
			return {"ok": false, "error": "注入故障：save 失败"}
		return super.save_profile(record)


func _begin(tag: String) -> SessionScript:
	var dir := ROOT.path_join(tag)
	_remove_recursive(dir)
	_cur_dir = dir
	return _mk_session()


func _mk_session() -> SessionScript:
	var session := SessionScript.new()
	session.base_dir = _cur_dir
	_sessions.append(session)
	return session


func _write_file(path: String, text: String) -> void:
	var f := FileAccess.open(path, FileAccess.WRITE)
	f.store_string(text)
	f.close()


func _inv_str(inventory: Array) -> String:
	var parts: Array = []
	for e in inventory:
		parts.append("%s:%d" % [String(e.get("id", "?")), int(e.get("uses", -1))])
	parts.sort()
	return ",".join(parts)


func _cleanup_root() -> void:
	_remove_recursive(ROOT)


func _remove_recursive(dir_path: String) -> void:
	var dir := DirAccess.open("user://")
	if dir == null:
		return
	var target := dir_path.replace("user://", "")
	if not dir.dir_exists(target):
		return
	var sub := DirAccess.open(dir_path)
	if sub == null:
		return
	sub.list_dir_begin()
	var fname := sub.get_next()
	while fname != "":
		if fname != "." and fname != "..":
			if sub.current_is_dir():
				_remove_recursive(dir_path.path_join(fname))
			else:
				sub.remove(fname)
		fname = sub.get_next()
	sub.list_dir_end()
	DirAccess.open("user://").remove(target)


func _expect(cond: bool, msg: String) -> void:
	if not cond:
		failures.append(msg)
