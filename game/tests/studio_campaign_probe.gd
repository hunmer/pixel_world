## studio_campaign_probe.gd — 验证工作室战役通过 HTTP 和 ZIP 安装后可解析同图不同目标的关卡。
extends SceneTree

const Client = preload("res://scripts/studio/studio_client.gd")
const Package = preload("res://scripts/studio/studio_package.gd")


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if not _check(args.size() == 12, "需要服务地址、临时目录、两个战役的项目、版本和关卡，以及首个战役的 ZIP 和新版。"):
		return
	var remote := Client.new()
	root.add_child(remote)
	remote.configure(args[1].path_join("online"), args[1].path_join("http-cache"))
	var catalog := await remote.fetch_catalog(args[0])
	if not _check(catalog.get("ok", false), catalog):
		return
	var server_id := str(catalog["server_id"])
	var online := await remote.install_release(args[0], server_id, args[2], args[3])
	if not _check(online.get("ok", false), online):
		return
	var offline := Client.new()
	root.add_child(offline)
	offline.configure(args[1].path_join("offline"), args[1].path_join("zip-cache"))
	var imported := Package.install_zip(args[4], offline.installer)
	if not _check(imported.get("ok", false), imported):
		return
	var reloaded := offline.load_installed_chapter(server_id, args[2], args[3])
	if not _check(reloaded.get("ok", false), reloaded):
		return
	for installed: Dictionary in [online, imported, reloaded]:
		if not _check(installed.get("kind") == "campaign" and installed.get("campaign", {}).get("levels", []).size() == 2, installed):
			return
		if not _check(installed.get("server_id") == server_id and installed.get("project_id") == args[2] and installed.get("version") == args[3], installed):
			return
		var version_dir := str(installed.get("version_dir", ""))
		var campaign: Variant = JSON.parse_string(FileAccess.get_file_as_string(version_dir.path_join("campaign/campaign.json")))
		if not _check(campaign is Dictionary and campaign.get("levels", []).size() == 2, campaign):
			return
		var documents: Array[Dictionary] = []
		for i in 2:
			var level: Dictionary = campaign["levels"][i]
			if not _check(level.get("id") == args[5 + i], level):
				return
			var document: Variant = JSON.parse_string(FileAccess.get_file_as_string(version_dir.path_join(level["source"])))
			if not _check(document is Dictionary, level):
				return
			var loaded: Dictionary = offline.installer.load_campaign_level(reloaded, level["source"])
			if not _check(loaded.get("ok", false) and loaded["chapter"].get("victory", {}).get("type") == document.get("victory", {}).get("type"), loaded):
				return
			if document.has("dialogues"):
				if not _check(_verify_dialogue(loaded["chapter"].get("studio_dialogue", {})), "战前对话的分支或跳过失败。"):
					return
			documents.append(document)
		if not _check(documents[0]["rows"] == documents[1]["rows"], "两关地图不同。"):
			return
		if not _check(documents[0]["victory"]["type"] == "rout" and documents[1]["victory"]["type"] == "defend_turns" and documents[1]["victory"]["turns"] == 3, "关卡目标没有独立保留。"):
			return
	var session := root.get_node("CampaignSession")
	var builtin_store: String = args[1].path_join("test-saves")
	session.configure_store_dir(builtin_store)
	var installer = offline.installer
	var source_loader := func(source: String) -> Dictionary: return installer.load_campaign_level(reloaded, source)
	var opened: Dictionary = session.open_studio_campaign(reloaded, source_loader)
	if not _check(opened.get("ok", false) and ProfessionData.profession_name(&"swordsman") == "工作室剑士", opened):
		return
	var caster := {&"stats": {&"mag": 12}, &"mp": 10}
	var target := {&"stats": {&"hp": 30}, &"hp": 10}
	var heal_preview := SkillSystem.preview(caster, target, &"heal")
	var heal_result := SkillSystem.execute(caster, [target], &"heal")
	if not _check(heal_preview.get("hp_delta") == 14 and target[&"hp"] == 24 and heal_result.get("mp_cost") == 7 and caster[&"mp"] == 3 and caster[&"skillCooldowns"].get(&"heal") == 2, "技能快照须驱动治疗试算、结算、MP 与冷却。"):
		return
	var created: Dictionary = session.create_profile("工作室接缝档案")
	if not _check(created.get("ok", false), created):
		return
	var rejected: Dictionary = session.open_studio_campaign(reloaded, func(_source: String) -> Dictionary:
		return {"ok": false, "error": "模拟关卡不可读"})
	if not _check(not rejected.get("ok", false) and session.get_profile().get("id") == created["profile_id"] and ProfessionData.profession_name(&"swordsman") == "工作室剑士", "战役切换失败后应保留当前规则和档案。"):
		return
	var first: Dictionary = session.prepare_battle(args[5])
	if not _check(first.get("ok", false), first):
		return
	var won: Dictionary = session.settle_battle(first["token"], "win", first["chapter"])
	if not _check(won.get("ok", false), won):
		return
	var second: Dictionary = session.prepare_battle(args[6])
	if not _check(second.get("ok", false) and second["chapter"].get("victory", {}).get("type") == "defend_turns", second):
		return
	var second_win: Dictionary = session.settle_battle(second["token"], "win", second["chapter"])
	if not _check(second_win.get("ok", false), second_win):
		return
	second = session.prepare_battle(args[6])
	if not _check(second.get("ok", false), second):
		return
	var other := await offline.install_release(args[0], server_id, args[8], args[9])
	if not _check(other.get("ok", false) and ProfessionData.profession_name(&"swordsman") == "工作室剑士", other):
		return
	var other_entry := offline.load_installed_chapter(server_id, args[8], args[9])
	opened = session.open_studio_campaign(other_entry, func(source: String) -> Dictionary:
		return installer.load_campaign_level(other_entry, source))
	if not _check(opened.get("ok", false) and session.list_profiles().is_empty() and ProfessionData.profession_name(&"swordsman") == "另一项目剑士", opened):
		return
	caster = {&"stats": {&"mag": 12}, &"mp": 10}
	target = {&"stats": {&"hp": 30}, &"hp": 10}
	heal_preview = SkillSystem.preview(caster, target, &"heal")
	heal_result = SkillSystem.execute(caster, [target], &"heal")
	if not _check(heal_preview.get("hp_delta") == 18 and target[&"hp"] == 28 and heal_result.get("mp_cost") == 4 and caster[&"mp"] == 6 and caster[&"skillCooldowns"].get(&"heal") == 1, "B 项目技能快照须应用同 ID heal 的独立数值（12/4/1 → 18 治疗）。"):
		return
	var other_profile: Dictionary = session.create_profile("另一项目档案")
	if not _check(other_profile.get("ok", false), other_profile):
		return
	for index in range(10, 12):
		var attempt: Dictionary = session.prepare_battle(args[index])
		if not _check(attempt.get("ok", false), attempt):
			return
		var settled: Dictionary = session.settle_battle(attempt["token"], "win", attempt["chapter"])
		if not _check(settled.get("ok", false), settled):
			return
	opened = session.open_studio_campaign(reloaded, source_loader)
	if not _check(opened.get("ok", false), opened):
		return
	var restored: Dictionary = session.load_profile(created["profile_id"])
	if not _check(restored.get("ok", false) and restored.get("interrupted_level_id") == args[6] and ProfessionData.profession_name(&"swordsman") == "工作室剑士", restored):
		return
	caster = {&"stats": {&"mag": 12}, &"mp": 10}
	target = {&"stats": {&"hp": 30}, &"hp": 10}
	heal_preview = SkillSystem.preview(caster, target, &"heal")
	heal_result = SkillSystem.execute(caster, [target], &"heal")
	if not _check(heal_preview.get("hp_delta") == 14 and heal_result.get("mp_cost") == 7 and caster[&"skillCooldowns"].get(&"heal") == 2, "切回 A 项目后技能快照须恢复 A 的 heal 数值（8/7/2 → 14 治疗）。"):
		return
	var missing := offline.load_installed_chapter(server_id, args[2], args[7])
	if not _check(not missing.get("ok", false) and session.get_profile().get("id") == created["profile_id"], "拒载缺失版本时须保留当前档案。"):
		return
	var newest := await offline.install_release(args[0], server_id, args[2], args[7])
	if not _check(newest.get("ok", false), newest):
		return
	var newest_entry := offline.load_installed_chapter(server_id, args[2])
	if not _check(newest_entry.get("version") == args[7], newest_entry):
		return
	var newest_loader := func(source: String) -> Dictionary: return installer.load_campaign_level(newest_entry, source)
	opened = session.open_studio_campaign(newest_entry, newest_loader)
	if not _check(opened.get("ok", false) and session.list_profiles().size() == 1 and ProfessionData.profession_name(&"swordsman") == "剑士", opened):
		return
	caster = {&"stats": {&"mag": 12}, &"mp": 10}
	target = {&"stats": {&"hp": 50}, &"hp": 10}
	heal_preview = SkillSystem.preview(caster, target, &"heal")
	heal_result = SkillSystem.execute(caster, [target], &"heal")
	if not _check(heal_preview.get("hp_delta") == 21 and heal_result.get("mp_cost") == 5 and caster[&"skillCooldowns"].get(&"heal") == 0, "新版无内容覆盖时 heal 须恢复内置数值（15/5/0 → 21 治疗）。"):
		return
	session.leave_studio_campaign()
	if not _check(session.base_dir == builtin_store and session.list_profiles().is_empty() and not GameContentContext.has_context() and ProfessionData.profession_name(&"swordsman") == "剑士", "退出战役后应恢复内置存档目录和职业规则。"):
		return
	var pinned_entry := offline.load_installed_chapter(server_id, args[2], args[3])
	if not _check(pinned_entry.get("ok", false) and pinned_entry.get("version") == args[3], pinned_entry):
		return
	opened = session.open_studio_campaign(pinned_entry, func(source: String) -> Dictionary:
		return installer.load_campaign_level(pinned_entry, source))
	if not _check(opened.get("ok", false) and ProfessionData.profession_name(&"swordsman") == "工作室剑士", opened):
		return
	var recovered: Dictionary = session.load_profile(created["profile_id"])
	if not _check(recovered.get("ok", false) and recovered.get("interrupted_level_id") == args[6], recovered):
		return
	session.leave_studio_campaign()
	# 从实际「已安装」列表应用同一档案的新版本，走与玩家相同的入口。
	var prefs_path: String = args[1].path_join("studio-projects-test.cfg")
	var prefs := ConfigFile.new()
	prefs.set_value("catalog", "url", args[0])
	if not _check(prefs.save(prefs_path) == OK, "无法写入隔离的项目页偏好。"):
		return
	var projects := (load("res://scenes/StudioProjects.tscn") as PackedScene).instantiate()
	projects.preferences_path = prefs_path
	projects.get("_client").configure(args[1].path_join("offline"), args[1].path_join("zip-cache"))
	root.add_child(projects)
	current_scene = projects
	var installed_list: PixelVBox = projects.get("_view").get("_installed")
	var play: PixelButton
	for row: Node in installed_list.get_children():
		var caption := row.get_child(0) as Label
		if caption.text == "%s · 版本 %s" % [args[2], args[7]]:
			play = row.get_child(1) as PixelButton
			break
	if not _check(play != null and play.text == "应用存档", "已安装战役应显示应用存档。"):
		return
	play.pressed.emit()
	await scene_changed
	await process_frame
	if not _check(current_scene.scene_file_path == "res://scenes/Game.tscn" and current_scene.get("project_id") == args[2], "应用存档应携带项目 ID 进入 Game。"):
		return
	var campaign := current_scene.get_node_or_null("Campaign")
	if not _check(campaign != null and campaign.srpg_screen_id() == "title", "应用存档后应显示游戏主菜单。"):
		return
	if not _check(session.base_dir.begins_with(builtin_store.path_join("studio") + "/") and session.get_profile().is_empty() and session.list_profiles().size() == 1, "保留同项目进度，等待玩家选择存档。"):
		return
	current_scene.queue_free()
	await process_frame
	await process_frame
	session.leave_studio_campaign()
	print("STUDIO_CAMPAIGN_SEAM_OK")
	quit(0)


func _verify_dialogue(graph: Dictionary) -> bool:
	if graph.get("first") != "start":
		return false
	var script := preload("res://scripts/battle/studio_dialogue_overlay.gd")
	var overlay := script.new()
	root.add_child(overlay)
	var completions: Array = []
	overlay.finished.connect(func() -> void: completions.append(true))
	overlay.start(graph, "对话验证")
	overlay._view.emit_action("dialogue.advance")
	if overlay._view.model["speaker"] != "守卫" or not completions.is_empty():
		return false
	overlay._view.emit_action("dialogue.choice", {"choice_id": "0"})
	if overlay._view.model["speaker"] != "队长" or not completions.is_empty():
		return false
	overlay._view.emit_action("dialogue.advance")
	var skipped := script.new()
	root.add_child(skipped)
	skipped.finished.connect(func() -> void: completions.append(true))
	skipped.start(graph, "跳过验证")
	skipped._view.emit_action("dialogue.skip")
	return completions.size() == 2


func _check(ok: bool, message: Variant) -> bool:
	if not ok:
		printerr(message)
		quit(1)
	return ok
