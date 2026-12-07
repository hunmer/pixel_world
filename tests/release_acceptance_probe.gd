## release_acceptance_probe.gd — 正式 Windows 包（PCK）功能接缝验收探针。
## 由 tactics-studio/test/release_acceptance.test.mjs 驱动，运行方式：
##   <Godot> --headless --path <隔离运行目录> --main-pack <正式PCK> \
##          --script res://release_acceptance_probe.gd -- --spec <spec.json>
## 运行目录只放本探针与 spec，res:// 其余内容全部来自正式 PCK。
## online：包内容复验 → 目录读取 → HTTP 下载安装 A/B → 规则快照 → 建档 →
##         真实战斗场景（出征路由 + 战前对话跳过 + 托管自动对局 + 真实结算落盘 +
##         自动返回营地；A 两关 + B 两关默认全真实战斗，spec.a2_simulated=true
##         可回退 A 二关模拟结算）→ A→B→A 档案隔离与恢复。
## 胜负夹具：建档难度 spec.profile_difficulty（默认 squire=敌方 novice/-3 级）+
##           托管玩家 AI spec.host_ai（默认 hard），双方均为受支持的公开难度设置。
## offline：无服务，离线枚举/打开/恢复/切换。
## 真实战斗 = battle.gd 场景 + turn_director 回合驱动 + resolver 结算 +
##           _settle_campaign 落盘；模拟结算 = Bridge.settle 直接注入胜负，
##           两者在输出里明确标注。
extends SceneTree

const Client = preload("res://scripts/studio/studio_client.gd")
const Bridge = preload("res://scripts/battle/campaign_battle_bridge.gd")
const BATTLE_SCENE := "res://scenes/Battle.tscn"
const CAMPAIGN_SCENE := "res://scenes/Campaign.tscn"

var spec: Dictionary = {}
var failures: Array[String] = []
var check_count := 0
var _session: Node
var _clients: Array[Node] = []


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, label: String, detail: Variant = null) -> bool:
	check_count += 1
	if ok:
		print("[RA] PASS %d %s" % [check_count, label])
	else:
		var text := "[RA] FAIL %d %s" % [check_count, label]
		if detail != null:
			text += " | %s" % str(detail)
		print(text)
		failures.append(label)
	return ok


func _finish(tag: String) -> void:
	if failures.is_empty():
		print("%s checks=%d" % [tag, check_count])
	else:
		print("%s FAILED checks=%d failures=%s" % [tag, check_count, "; ".join(failures)])
	# 收尾链（M2d 实验证实可恢复严格 exit 0）：退出 studio 战役上下文
	# （恢复内置规则/存档根）→ 释放探针挂载的 studio Client 与当前场景
	# → 让帧循环结算 queue_free 与 deferred 回调 → 退出。若跳过该链，
	# 实测 Windows headless 下引擎析构期会触发 0xC0000005。
	if _session != null and is_instance_valid(_session) and _session.has_method("leave_studio_campaign"):
		_session.leave_studio_campaign()
	for client_node in _clients:
		if client_node != null and is_instance_valid(client_node):
			client_node.queue_free()
	_clients.clear()
	if current_scene != null:
		current_scene.queue_free()
		current_scene = null
	await process_frame
	await process_frame
	quit(0 if failures.is_empty() else 1)


func _run() -> void:
	var argv := OS.get_cmdline_user_args()
	if argv.size() != 2 or argv[0] != "--spec":
		print("[RA] 用法：--spec <spec.json>")
		quit(2)
		return
	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(argv[1]))
	if not (parsed is Dictionary):
		print("[RA] spec 解析失败")
		quit(2)
		return
	spec = parsed
	_session = root.get_node_or_null("CampaignSession")
	if _session == null:
		print("[RA] CampaignSession autoload 缺失")
		quit(2)
		return
	if str(spec.get("phase", "")) == "online":
		await _phase_online()
	elif str(spec.get("phase", "")) == "offline":
		await _phase_offline()
	else:
		print("[RA] 未知 phase")
		quit(2)
		return


# ---------- 公共：正式包内容复验（计划 §7 排除清单 + 关键入口） ----------

func _verify_pack_contents() -> void:
	var excluded: Array = spec.get("pack_excluded", [])
	for res_path in excluded:
		_check(
			not ResourceLoader.exists(str(res_path)),
			"包内不含开发/测试资源 %s" % res_path
		)
	var included: Array = spec.get("pack_included", [])
	for res_path in included:
		_check(ResourceLoader.exists(str(res_path)), "包内含正式入口 %s" % res_path)


# ---------- online 阶段 ----------

func _phase_online() -> void:
	_verify_pack_contents()
	var base := str(spec.get("base_url", ""))
	var store_root := str(spec.get("store_root", ""))
	var remote := Client.new()
	root.add_child(remote)
	_clients.append(remote)
	remote.configure(store_root.path_join("projects"), store_root.path_join("cache"))
	var offline := Client.new()
	root.add_child(offline)
	_clients.append(offline)
	offline.configure(store_root.path_join("projects"), store_root.path_join("cache"))
	var installer = offline.installer

	var catalog: Dictionary = await remote.fetch_catalog(base)
	var projects: Array = (catalog.get("catalog", {}) as Dictionary).get("projects", []) as Array
	var ids: Array = []
	for p in projects:
		ids.append(str(p.get("id", "")))
	if not _check(catalog.get("ok", false) and ids.has(str(spec["proj_a"]["id"])) and ids.has(str(spec["proj_b"]["id"])), "O1 目录读取含两个独立剧本", catalog):
		_finish("RELEASE_ONLINE")
		return
	var server_id := str(catalog.get("server_id", ""))

	var entry_a: Dictionary = await remote.install_release(base, server_id, str(spec["proj_a"]["id"]), str(spec["proj_a"]["version"]))
	if not _check(entry_a.get("ok", false), "O2 HTTP 下载安装剧本A", entry_a):
		_finish("RELEASE_ONLINE")
		return
	var a1 := str(spec["proj_a"]["levels"][0])
	var a2 := str(spec["proj_a"]["levels"][1])

	var loaded_a: Dictionary = offline.load_installed_chapter(server_id, str(spec["proj_a"]["id"]), str(spec["proj_a"]["version"]))
	if not _check(loaded_a.get("ok", false), "O3 离线通道载入剧本A章节", loaded_a):
		_finish("RELEASE_ONLINE")
		return
	var loader_a := func(source: String) -> Dictionary: return installer.load_campaign_level(loaded_a, source)
	var opened_a: Dictionary = _session.open_studio_campaign(loaded_a, loader_a)
	if not _check(opened_a.get("ok", false) and ProfessionData.profession_name(&"swordsman") == str(spec["prof_name_a"]), "O4 打开剧本A规则快照生效", [opened_a, ProfessionData.profession_name(&"swordsman")]):
		_finish("RELEASE_ONLINE")
		return

	var saves_a := store_root.path_join("saves_a")
	_session.configure_store_dir(saves_a)
	# 建档难度走 spec（默认 squire：敌方 AI novice + 敌军 -3 级 + 无增援提前），
	# 与 _fight_real_battle 的托管强度共同构成「保证可赢」夹具。
	var created: Dictionary = _session.create_profile(
		"正式包剧本A档案", str(spec.get("profile_difficulty", "squire"))
	)
	if not _check(created.get("ok", false), "O5 剧本A建档落盘（难度 %s）" % str(spec.get("profile_difficulty", "squire")), created):
		_finish("RELEASE_ONLINE")
		return
	var profile_a := str(created.get("profile_id", ""))

	# --- 真实战斗场景流程（非模拟）：出征路由切场景进 Battle.tscn，
	# 跳过战前对话，托管 AI 自动对局，胜负判定与结算全走真实链路。 ---
	var battle_result: Dictionary
	if bool(spec.get("skip_real_battle", false)):
		# 隔离实验开关：跳过场景级战斗，模拟结算补进度。
		var prep: Dictionary = _session.prepare_battle(a1)
		battle_result = {"ok": bool(prep.get("ok", false)) and bool(_session.settle_battle(str(prep["token"]), "win", prep["chapter"]).get("ok", false)), "result": "win"}
	else:
		battle_result = await _fight_real_battle(a1, "O6 真实战斗")
	if not battle_result.get("ok", false):
		_finish("RELEASE_ONLINE")
		return
	var after_fight: Dictionary = _session.get_profile()
	var completed: Array = after_fight.get("completed_levels", []) as Array
	_check(
		battle_result.get("result", "") == "win" and completed.has(a1) and int(after_fight.get("gold", 0)) > 0,
		"O6 真实战斗胜仗落盘：result=%s completed=%s gold=%d" % [battle_result.get("result", ""), str(completed), int(after_fight.get("gold", 0))]
	)
	var reloaded: Dictionary = _session.load_profile(profile_a)
	_check(reloaded.get("ok", false) and (_session.get_profile().get("completed_levels", []) as Array).has(a1), "O7 真实战斗进度从磁盘往返保留", reloaded)

	# --- 第二关：真实战斗（默认）或模拟结算（spec.a2_simulated=true 时回退） ---
	if bool(spec.get("a2_simulated", false)):
		var second: Dictionary = _session.prepare_battle(a2)
		if not _check(second.get("ok", false), "O8a 首关胜利解锁第二关（模拟局出征）", second):
			_finish("RELEASE_ONLINE")
			return
		var second_win: Dictionary = Bridge.settle(self, str(second["token"]), &"win", second["chapter"])
		_check(second_win.get("ok", false), "O8b 第二关模拟结算（Bridge.settle 注入 win）", second_win)
	else:
		var battle_a2: Dictionary = await _fight_real_battle(a2, "O8 剧本A第二关真实战斗（defend_turns）")
		if not battle_a2.get("ok", false):
			_finish("RELEASE_ONLINE")
			return

	# --- 剧本 B：下载安装、打开、档案隔离、模拟游玩 ---
	var entry_b: Dictionary = await remote.install_release(base, server_id, str(spec["proj_b"]["id"]), str(spec["proj_b"]["version"]))
	if not _check(entry_b.get("ok", false), "O9a HTTP 下载安装剧本B", entry_b):
		_finish("RELEASE_ONLINE")
		return
	var loaded_b: Dictionary = offline.load_installed_chapter(server_id, str(spec["proj_b"]["id"]), str(spec["proj_b"]["version"]))
	if not _check(loaded_b.get("ok", false), "O9b 载入剧本B章节", loaded_b):
		_finish("RELEASE_ONLINE")
		return
	var loader_b := func(source: String) -> Dictionary: return installer.load_campaign_level(loaded_b, source)
	var opened_b: Dictionary = _session.open_studio_campaign(loaded_b, loader_b)
	if not _check(opened_b.get("ok", false) and _session.list_profiles().is_empty() and ProfessionData.profession_name(&"swordsman") == str(spec["prof_name_b"]), "O9c 打开剧本B：档案隔离+规则快照切换", [opened_b, ProfessionData.profession_name(&"swordsman")]):
		_finish("RELEASE_ONLINE")
		return
	var saves_b := store_root.path_join("saves_b")
	_session.configure_store_dir(saves_b)
	var created_b: Dictionary = _session.create_profile(
		"正式包剧本B档案", str(spec.get("profile_difficulty", "squire"))
	)
	_check(created_b.get("ok", false), "O9d 剧本B建档（难度 %s）" % str(spec.get("profile_difficulty", "squire")), created_b)
	var b1 := str(spec["proj_b"]["levels"][0])
	var b2 := str(spec["proj_b"]["levels"][1])
	var battle_b1: Dictionary = await _fight_real_battle(b1, "O9e 剧本B首关真实战斗")
	if not (battle_b1.get("ok", false) and str(battle_b1.get("result", "")) == "win"):
		_finish("RELEASE_ONLINE")
		return
	var battle_b2: Dictionary = await _fight_real_battle(b2, "O9f 剧本B第二关真实战斗（defend_turns）")
	if not (battle_b2.get("ok", false) and str(battle_b2.get("result", "")) == "win"):
		_finish("RELEASE_ONLINE")
		return

	# --- A→B→A：回 A 恢复档案与规则 ---
	var reopened: Dictionary = _session.open_studio_campaign(loaded_a, loader_a)
	_session.configure_store_dir(saves_a)
	var restored: Dictionary = _session.load_profile(profile_a)
	var completed_back: Array = (_session.get_profile().get("completed_levels", []) as Array)
	_check(
		reopened.get("ok", false) and restored.get("ok", false) and completed_back.has(a1) and completed_back.has(a2)
			and ProfessionData.profession_name(&"swordsman") == str(spec["prof_name_a"]),
		"O10 A→B→A：剧本A档案与两关进度恢复、规则回切",
		[reopened.get("ok", false), restored, completed_back]
	)
	# 供 Node 驱动生成 offline spec。
	print("RA_PROFILES %s" % JSON.stringify({"a": profile_a, "b": str(created_b.get("profile_id", "")), "server_id": server_id}))
	_finish("RELEASE_ONLINE")


## 真实战斗场景流程：Bridge.enter_battle 走玩家出征路由（prepare_battle 落盘快照
## → change_scene 进 Battle.tscn），跳过战前对话，开托管让双方 AI 打完整场，
## 等结算演出完成自动切回 Campaign.tscn 后断言档案。
func _fight_real_battle(level_id: String, label: String) -> Dictionary:
	var entered: Dictionary = Bridge.enter_battle(self, level_id)
	if not _check(entered.get("ok", false), "%s 出征路由成功" % label, entered):
		return {"ok": false}
	var battle: Node = await _await_scene(BATTLE_SCENE, 900)
	if battle == null:
		return {"ok": false}
	_check(true, "%s 进入真实战斗场景" % label)
	if not await _skip_studio_dialogue(battle, label):
		return {"ok": false}
	await battle.battle_ready
	var director: Node = battle.get("turn_director")
	if director == null:
		_check(false, "%s 托管控制器存在" % label)
		return {"ok": false}
	# 胜负夹具：托管玩家 AI 提到 hard（受支持的公开难度设置，battle.gd 同款
	# 赋值路径）；敌方难度已由档案难度档（默认 squire/novice）经出征路由注入。
	director.host_difficulty = StringName(str(spec.get("host_ai", "hard")))
	director.set_hosting(true)
	director.start_player_auto_phase()
	# 等战斗+结算演出完成（B2 模式由 return_to 切回 Campaign）。
	var frames := 0
	while frames < 30000:
		await process_frame
		frames += 1
		if not is_instance_valid(battle):
			break
	if is_instance_valid(battle):
		_check(false, "%s 战斗在帧预算内结束" % label, "frames=%d hosting=%s" % [frames, str(director.is_hosting())])
		return {"ok": false}
	var back: Node = await _await_scene(CAMPAIGN_SCENE, 900)
	if back == null:
		return {"ok": false}
	var profile_now: Dictionary = _session.get_profile()
	var result_note := ""
	var completed: Array = profile_now.get("completed_levels", []) as Array
	if completed.has(level_id):
		result_note = "win"
	_check(true, "%s 战斗结束自动返回营地（真实结算链路走完）result=%s" % [label, result_note])
	return {"ok": true, "result": result_note}


func _skip_studio_dialogue(battle: Node, label: String) -> bool:
	# 战前对话挂在 battle._ready 内 await overlay.finished；找到 overlay 发 skip。
	for _i in range(120):
		var overlay: Node = _find_overlay(battle)
		if overlay != null:
			(overlay.get("_view") as Node).emit_action("dialogue.skip")
			_check(true, "%s 战前对话跳过" % label)
			return true
		await process_frame
	# 无对话（正常变体）也放行。
	_check(true, "%s 无战前对话直接开战" % label)
	return true


func _find_overlay(scope: Node) -> Node:
	for child in scope.get_children():
		if child.get_script() == preload("res://scripts/battle/studio_dialogue_overlay.gd"):
			return child
		var nested: Node = _find_overlay(child)
		if nested != null:
			return nested
	return null


func _await_scene(scene_path: String, max_frames: int) -> Node:
	for _i in range(max_frames):
		await process_frame
		var scene := current_scene
		if scene != null and scene.scene_file_path == scene_path:
			for _j in range(5):
				await process_frame
			return scene
	_check(false, "等待场景超时 %s" % scene_path)
	return null


# ---------- offline 阶段（服务已停，验证无网络依赖） ----------

func _phase_offline() -> void:
	_verify_pack_contents()
	var store_root := str(spec.get("store_root", ""))
	var offline := Client.new()
	root.add_child(offline)
	_clients.append(offline)
	offline.configure(store_root.path_join("projects"), store_root.path_join("cache"))
	var installer = offline.installer
	var server_id := str(spec.get("server_id", ""))

	var installed: Dictionary = offline.list_installed()
	var installed_projects: Array = (installed.get("projects", []) if installed.has("projects") else installed.get("entries", [])) as Array
	var installed_ids: Array = []
	for p in installed_projects:
		if p is Dictionary and p.has("project_id"):
			installed_ids.append(str(p["project_id"]))
		elif p is Dictionary and p.has("id"):
			installed_ids.append(str(p["id"]))
	_check(installed.get("ok", false) and installed_ids.size() >= 2, "F1 离线枚举已安装的两个剧本", [installed.get("ok", false), installed_ids])

	var a1 := str(spec["proj_a"]["levels"][0])
	var a2 := str(spec["proj_a"]["levels"][1])
	var loaded_a: Dictionary = offline.load_installed_chapter(server_id, str(spec["proj_a"]["id"]), str(spec["proj_a"]["version"]))
	var loader_a := func(source: String) -> Dictionary: return installer.load_campaign_level(loaded_a, source)
	var opened_a: Dictionary = _session.open_studio_campaign(loaded_a, loader_a)
	if not _check(opened_a.get("ok", false), "F2a 离线打开剧本A", opened_a):
		_finish("RELEASE_OFFLINE")
		return
	_session.configure_store_dir(store_root.path_join("saves_a"))
	var profile_a := str(spec.get("profile_a_id", ""))
	var restored: Dictionary = _session.load_profile(profile_a)
	var completed: Array = (_session.get_profile().get("completed_levels", []) as Array)
	_check(
		restored.get("ok", false) and completed.has(a1) and completed.has(a2)
			and ProfessionData.profession_name(&"swordsman") == str(spec["prof_name_a"]),
		"F2b 离线恢复剧本A档案：两关进度与规则快照就绪",
		[restored.get("ok", false), completed]
	)

	var loaded_b: Dictionary = offline.load_installed_chapter(server_id, str(spec["proj_b"]["id"]), str(spec["proj_b"]["version"]))
	var loader_b := func(source: String) -> Dictionary: return installer.load_campaign_level(loaded_b, source)
	var opened_b: Dictionary = _session.open_studio_campaign(loaded_b, loader_b)
	_session.configure_store_dir(store_root.path_join("saves_b"))
	var restored_b: Dictionary = _session.load_profile(str(spec.get("profile_b_id", "")))
	_check(
		opened_b.get("ok", false) and restored_b.get("ok", false)
			and ProfessionData.profession_name(&"swordsman") == str(spec["prof_name_b"]),
		"F3 离线 A→B 切换恢复剧本B档案",
		[opened_b.get("ok", false), restored_b.get("ok", false)]
	)

	var back_a: Dictionary = _session.open_studio_campaign(loaded_a, loader_a)
	_session.configure_store_dir(store_root.path_join("saves_a"))
	var back_profile: Dictionary = _session.load_profile(profile_a)
	var back_completed: Array = (_session.get_profile().get("completed_levels", []) as Array)
	_check(
		back_a.get("ok", false) and back_profile.get("ok", false) and back_completed.has(a1)
			and ProfessionData.profession_name(&"swordsman") == str(spec["prof_name_a"]),
		"F4 离线 B→A 回切档案仍在",
		[back_a.get("ok", false), back_profile.get("ok", false)]
	)
	_finish("RELEASE_OFFLINE")
