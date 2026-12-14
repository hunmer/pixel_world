## story_captions_contract.gd — 章回剧情幕（ch01 银泪烽烟）契约
##
## 覆盖（captions 解析 → 调度 → 幂等持久化 → 绑定 → 呈现容错）：
##   A. 真实 ch01 captions（仓库内 game-archive 根注入）解析：4 幕 trigger 映射、
##      speakers 6 人（side/color/portrait）、行数/地点/BGM
##   B. 调度触发链：pre_battle 幂等、turn_2_start、boss_engage_or_turn_4 的
##      回合兜底与 boss 先到、post_battle、已看标记注入去重
##   C. 幂等 sidecar（story_progress）：save/load 追加有序、去重、章节隔离、
##      损坏/版本不符回退全未看
##   D. 绑定表：battlefield id 精确 / 名称包含 / 未命中，条目规范化
##   E. 解析容错：非法 side 降级 center、非法 color 降级 null、超长 emotion
##      截断、坏结构拒绝（重复幕 id/未声明 speaker/非法 trigger/turn_0）
##   F. overlay 播放链（真实幕、资产缺失降级）：旁白居中无 active_side、
##      右侧说话人 active_side=right、立绘缺失不产生 texture 键、末行
##      advance_text 换 end_label、推进到 finished
##   G. 档案 store 的剧情 sidecar：story_progress_path 形状、delete_profile
##      连带清理 story 三件套
##
## 运行：godot --headless --path . --script res://tests/story_captions_contract.gd
extends SceneTree

const Captions := preload("res://scripts/story/story_captions.gd")
const Loader := preload("res://scripts/story/story_captions_loader.gd")
const Bindings := preload("res://scripts/story/story_bindings.gd")
const SchedulerScript := preload("res://scripts/battle/story_act_scheduler.gd")
const OverlayScript := preload("res://scripts/battle/story_captions_overlay.gd")
const Progress := preload("res://scripts/story/story_progress.gd")
const ProfileStore := preload("res://scripts/campaign/campaign_profile_store.gd")

const TMP := "res://.tmp/story_captions_tmp"

var _failures: Array = []
var _checks := 0
var _captions: Dictionary = {}


func _initialize() -> void:
	call_deferred("_run")


func _expect(cond: bool, label: String) -> void:
	_checks += 1
	if not cond:
		_failures.append(label)


func _run() -> void:
	_prepare_tmp()
	_group_a_parse_real_ch01()
	_group_b_scheduler()
	_group_c_progress_sidecar()
	_group_d_bindings()
	_group_e_parse_tolerance()
	await _group_f_overlay_flow()
	await _background_changes()
	await _expression_changes()
	_group_g_profile_store()
	_cleanup_tmp()
	if _failures.is_empty():
		print("STORY_CAPTIONS_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		push_error("STORY_CAPTIONS_FAIL checks=%d failures=%d" % [_checks, _failures.size()])
		for f in _failures:
			push_error("  - " + f)
		quit(1)


func _prepare_tmp() -> void:
	DirAccess.make_dir_recursive_absolute(TMP)


func _cleanup_tmp() -> void:
	if DirAccess.dir_exists_absolute(TMP):
		_remove_tree(TMP)


func _remove_tree(path: String) -> void:
	var dir := DirAccess.open(path)
	if dir == null:
		return
	dir.list_dir_begin()
	var name := dir.get_next()
	while name != "":
		if name == "." or name == "..":
			name = dir.get_next()
			continue
		var child := path.path_join(name)
		if dir.current_is_dir():
			_remove_tree(child)
		else:
			DirAccess.remove_absolute(child)
		name = dir.get_next()
	dir.list_dir_end()
	DirAccess.remove_absolute(path)


# ---------------------------------------------------------------------------
# A. 真实 ch01 解析（根注入仓库内 game-archive；不依赖用户数据目录）
# ---------------------------------------------------------------------------

func _group_a_parse_real_ch01() -> void:
	var repo_game_archive := ProjectSettings.globalize_path("res://../game-archive").simplify_path()
	var loaded := Loader.load_for_binding({"captions_file": "ch01_silver_tear_beacon.json"}, repo_game_archive)
	_expect(bool(loaded.get("ok", false)), "A1 真实 ch01 加载成功（%s）" % str(loaded.get("error", "")))
	if not bool(loaded.get("ok", false)):
		return
	_captions = loaded["captions"]
	_expect(str(_captions.get("chapter_id", "")) == "ch01", "A2 chapter_id=ch01")
	_expect(str(_captions.get("chapter_title", "")) == "第一章 · 银泪河的烽火", "A3 chapter_title")
	_expect(str(_captions.get("stage_name", "")) == "银泪烽烟", "A4 stage_name")
	var scenes: Array = _captions.get("scenes", [])
	_expect(scenes.size() == 4, "A5 四幕（实际 %d）" % scenes.size())
	if scenes.size() == 4:
		var expect_trigger := ["pre_battle", "turn_2_start", "boss_engage_or_turn_4", "post_battle"]
		var expect_id := ["ch01_pre_battle", "ch01_mid_rally", "ch01_mid_old_friend", "ch01_post_battle"]
		var expect_lines := [13, 7, 8, 6]
		for i in range(4):
			var scene: Dictionary = scenes[i]
			_expect(str(scene.get("trigger", "")) == expect_trigger[i], "A6 幕 %d trigger=%s" % [i, expect_trigger[i]])
			_expect(str(scene.get("id", "")) == expect_id[i], "A7 幕 %d id=%s" % [i, expect_id[i]])
			_expect((scene.get("lines", []) as Array).size() == expect_lines[i], "A8 幕 %d 行数=%d" % [i, expect_lines[i]])
	var speakers: Dictionary = _captions.get("speakers", {})
	_expect(speakers.size() == 6, "A9 speakers 6 人（实际 %d）" % speakers.size())
	_expect(str((speakers.get("narrator", {}) as Dictionary).get("side", "")) == "center", "A10 narrator 居中")
	var hero: Dictionary = speakers.get("hero", {})
	_expect(str(hero.get("side", "")) == "left", "A11 hero 左侧")
	_expect(str(hero.get("name", "")) == "[主角]", "A12 hero 名字面 [主角]（运行时无主角名机制）")
	_expect((hero.get("color", null) is Color) and (hero.get("color") as Color).is_equal_approx(Color("#66DBD8")), "A13 hero 颜色解析")
	_expect(str((speakers.get("imperial_friend", {}) as Dictionary).get("side", "")) == "right", "A14 imperial_friend 右侧")
	_expect(str((speakers.get("messenger", {}) as Dictionary).get("portrait", "")) == "", "A15 messenger 无立绘（空字符串）")
	# loader 根探测：注入根命中即返回，无需用户数据目录
	var missing := Loader.load_for_binding({"captions_file": "nope.json"}, repo_game_archive)
	_expect(not bool(missing.get("ok", false)), "A16 文件缺失返回错误不崩溃")


# ---------------------------------------------------------------------------
# B. 调度触发链（纯逻辑）
# ---------------------------------------------------------------------------

func _group_b_scheduler() -> void:
	if _captions.is_empty():
		_expect(false, "B0 前置：A 组解析失败，跳过 B 组")
		return
	var scheduler = SchedulerScript.new(_captions.duplicate(true))
	var act: Dictionary = scheduler.pre_battle_act()
	_expect(str(act.get("id", "")) == "ch01_pre_battle", "B1 战前幕返回 pre_battle 幕")
	_expect(scheduler.pre_battle_act().is_empty(), "B2 战前幕幂等（播过不再返回）")
	_expect(scheduler.act_for_boss_or_turn(1).is_empty(), "B3 第 1 回合无幕（turn_2 未到）")
	act = scheduler.act_for_boss_or_turn(2)
	_expect(str(act.get("id", "")) == "ch01_mid_rally", "B4 第 2 回合播 mid_rally")
	_expect(scheduler.act_for_boss_or_turn(3).is_empty(), "B5 第 3 回合无幕")
	act = scheduler.act_for_boss_or_turn(4)
	_expect(str(act.get("id", "")) == "ch01_mid_old_friend", "B6 第 4 回合兜底播 mid_old_friend（boss 未接战）")
	_expect(scheduler.act_for_boss_or_turn(4).is_empty(), "B7 boss 幕播过后回合兜底不再播")
	act = scheduler.post_battle_act()
	_expect(str(act.get("id", "")) == "ch01_post_battle", "B8 战后幕返回 post_battle 幕")
	_expect(scheduler.post_battle_act().is_empty(), "B9 战后幕幂等")
	# boss 接战先到：第 1 回合就接战 boss → 无视回合门槛立刻播
	var early = SchedulerScript.new(_captions.duplicate(true))
	act = early.boss_engage_act(-1)
	_expect(str(act.get("id", "")) == "ch01_mid_old_friend", "B10 boss 接战（-1 无视门槛）播 mid_old_friend")
	act = early.act_for_boss_or_turn(2)
	_expect(str(act.get("id", "")) == "ch01_mid_rally", "B11 boss 幕先播不吞 mid_rally（幕独立）")
	_expect(early.act_for_boss_or_turn(4).is_empty(), "B12 mid_old_friend 已播，第 4 回合兜底跳过")
	# 已看标记注入（战役侧持久化）→ 全部视为已播
	var seen = SchedulerScript.new(_captions.duplicate(true))
	seen.mark_seen(["ch01_pre_battle", "ch01_post_battle"])
	_expect(seen.pre_battle_act().is_empty(), "B13 已看战前幕不再播")
	_expect(seen.post_battle_act().is_empty(), "B14 已看战后幕不再播")
	_expect(not seen.act_for_boss_or_turn(2).is_empty(), "B15 未标记的战中幕照常播")


# ---------------------------------------------------------------------------
# C. 幂等 sidecar（story_progress）
# ---------------------------------------------------------------------------

func _group_c_progress_sidecar() -> void:
	var path := TMP.path_join("progress.story.json")
	_expect(Progress.load_seen(path, "ch01").is_empty(), "C1 文件缺失按全未看")
	Progress.save_seen(path, "ch01", "ch01_pre_battle")
	var seen: Array = Progress.load_seen(path, "ch01")
	_expect(seen.size() == 1 and str(seen[0]) == "ch01_pre_battle", "C2 写入后可读")
	Progress.save_seen(path, "ch01", "ch01_mid_rally")
	seen = Progress.load_seen(path, "ch01")
	_expect(seen.size() == 2 and str(seen[1]) == "ch01_mid_rally", "C3 追加有序")
	Progress.save_seen(path, "ch01", "ch01_pre_battle")
	seen = Progress.load_seen(path, "ch01")
	_expect(seen.size() == 2, "C4 重复标记去重")
	Progress.save_seen(path, "ch02", "ch02_pre_battle")
	seen = Progress.load_seen(path, "ch02")
	_expect(seen.size() == 1 and str(seen[0]) == "ch02_pre_battle", "C5 章节隔离")
	seen = Progress.load_seen(path, "ch01")
	_expect(seen.size() == 2, "C6 他章写入不串章")
	var corrupt := FileAccess.open(path, FileAccess.WRITE)
	corrupt.store_string("{ not json")
	corrupt.close()
	_expect(Progress.load_seen(path, "ch01").is_empty(), "C7 损坏回退全未看")
	var bad_version := FileAccess.open(path, FileAccess.WRITE)
	bad_version.store_string('{"version": 99, "chapters": {"ch01": ["x"]}}')
	bad_version.close()
	_expect(Progress.load_seen(path, "ch01").is_empty(), "C8 版本不符回退全未看")


# ---------------------------------------------------------------------------
# D. 绑定表
# ---------------------------------------------------------------------------

func _group_d_bindings() -> void:
	var loaded: Dictionary = Bindings.load_bindings()
	_expect(bool(loaded.get("ok", false)), "D1 绑定表加载成功（%s）" % str(loaded.get("error", "")))
	if not bool(loaded.get("ok", false)):
		return
	var hit: Dictionary = Bindings.match({"id": "ch01_silver_tear_ford", "name": "别的名字"}, "")
	_expect(str(hit.get("chapter_id", "")) == "ch01", "D2 战场 id 精确命中")
	_expect(str(hit.get("captions_file", "")) == "ch01_silver_tear_beacon.json", "D3 命中条目带 captions_file")
	hit = Bindings.match({"id": "zzz", "name": "第一章 · 银泪河的烽火"}, "")
	_expect(str(hit.get("chapter_id", "")) == "ch01", "D4 战场名包含命中")
	hit = Bindings.match({"id": "zzz", "name": "完全无关"}, "")
	_expect(hit.is_empty(), "D5 未命中返回空")
	var normalized: Dictionary = Bindings._normalize_entry({
		"captions_file": "x.json", "project_id": "", "level_ids": ["L1", 5, ""],
	}, "chX")
	_expect(str(normalized.get("project_id", "")) == Bindings.DEFAULT_PROJECT_ID, "D6 project_id 缺省回默认项目")
	_expect((normalized.get("level_ids", []) as Array).size() == 2 and str((normalized.get("level_ids", [])[0])) == "L1" and str((normalized.get("level_ids", [])[1])) == "5", "D7 level_ids 规范化（字符串化+空项剔除）")
	_expect(Bindings._normalize_entry({"project_id": "p"}, "chX").is_empty(), "D8 缺 captions_file 拒绝")


# ---------------------------------------------------------------------------
# E. 解析容错
# ---------------------------------------------------------------------------

func _group_e_parse_tolerance() -> void:
	var raw := {
		"chapter_id": "test", "chapter_title": "t", "stage_name": "s",
		"speakers": {
			"a": {"name": "A", "side": "upside", "color": "nothex", "portrait": "res://nope.png"},
			"b": {"name": "B", "side": "right", "color": "#GGGGGG"},
		},
		"scenes": [{
			"id": "s1", "title": "幕", "trigger": "pre_battle", "location": "", "bgm": "",
			"lines": [
				{"speaker": "a", "emotion": "e".repeat(40), "text": "hi"},
				{"speaker": "b", "emotion": "neutral", "text": "yo"},
			],
		}],
	}
	var parsed: Dictionary = Captions.parse_document(raw)
	_expect(bool(parsed.get("ok", false)), "E1 表现字段非法仍可解析（%s）" % str(parsed.get("error", "")))
	if bool(parsed.get("ok", false)):
		var captions: Dictionary = parsed["captions"]
		var speakers: Dictionary = captions.get("speakers", {})
		_expect(str((speakers.get("a", {}) as Dictionary).get("side", "")) == "center", "E2 非法 side 降级 center")
		_expect((speakers.get("a", {}) as Dictionary).get("color", true) == null, "E3 非法 color 降级 null")
		_expect((speakers.get("b", {}) as Dictionary).get("color", true) == null, "E4 非十六进制 color 降级 null")
		var lines: Array = ((captions.get("scenes", []) as Array)[0] as Dictionary).get("lines", [])
		_expect(str((lines[0] as Dictionary).get("emotion", "")).length() == Captions.EMOTION_MAX_LEN, "E5 超长 emotion 截断 32")
	# display name：旁白与 [主角] 字面
	_expect(Captions.speaker_display_name({"name": ""}) == "旁白", "E6 空名显示旁白")
	_expect(Captions.speaker_display_name({"name": "[主角]"}) == "[主角]", "E7 方括号称谓按字面")
	# trigger 语法
	_expect(Captions.trigger_turn_number("turn_2_start") == 2, "E8 turn_2_start -> 2")
	_expect(Captions.trigger_boss_turn_number("boss_engage_or_turn_4") == 4, "E9 boss_engage_or_turn_4 -> 4")
	_expect(not Captions.trigger_is_valid("turn_0_start"), "E10 turn_0 非法（N>=1）")
	_expect(not Captions.trigger_is_valid("boss_engage_or_turn_0"), "E11 boss_engage_or_turn_0 非法")
	_expect(not Captions.trigger_is_valid("whenever"), "E12 未知 trigger 非法")
	# 坏结构拒绝（严格）
	_expect(not bool(Captions.parse_text("not json").get("ok", false)), "E13 非 JSON 拒绝")
	var dup_scene := raw.duplicate(true)
	(dup_scene["scenes"] as Array).append((dup_scene["scenes"] as Array)[0].duplicate(true))
	_expect(not bool(Captions.parse_document(dup_scene).get("ok", false)), "E14 幕 id 重复拒绝")
	var unknown_speaker := raw.duplicate(true)
	(((unknown_speaker["scenes"] as Array)[0] as Dictionary)["lines"] as Array)[0]["speaker"] = "ghost"
	_expect(not bool(Captions.parse_document(unknown_speaker).get("ok", false)), "E15 未声明 speaker 拒绝")
	var bad_trigger := raw.duplicate(true)
	((bad_trigger["scenes"] as Array)[0] as Dictionary)["trigger"] = "whenever"
	_expect(not bool(Captions.parse_document(bad_trigger).get("ok", false)), "E16 非法 trigger 拒绝")
	var no_scenes := raw.duplicate(true)
	no_scenes["scenes"] = []
	_expect(not bool(Captions.parse_document(no_scenes).get("ok", false)), "E17 空 scenes 拒绝")


# ---------------------------------------------------------------------------
# F. overlay 播放链（真实幕、仓库无立绘/BGM 资产 → 降级不阻断）
# ---------------------------------------------------------------------------

func _group_f_overlay_flow() -> void:
	if _captions.is_empty():
		_expect(false, "F0 前置：A 组解析失败，跳过 F 组")
		return
	var scene: Dictionary = (_captions.get("scenes", []) as Array)[0]
	var overlay: CanvasLayer = OverlayScript.new()
	root.add_child(overlay)
	await process_frame
	var done: Array = [false]
	overlay.finished.connect(func() -> void: done[0] = true)
	overlay.play(_captions, scene, "开始战斗")
	await process_frame
	var view = overlay._view
	var model: Dictionary = view.model
	_expect(str(model.get("text", "")) == str((scene.get("lines", []) as Array)[0].get("text", "")), "F1 首行文本进入 model.text")
	_expect(str(model.get("speaker", "")) == "旁白", "F2 旁白说话人显示名")
	_expect(not model.has("active_side"), "F3 旁白居中无 active_side")
	_expect(str(model.get("advance_text", "")) == "继续", "F4 非末行推进文案=继续")
	# hero（左，立绘走 seed 内容通道）与 messenger（右，无立绘声明）在第一幕中：
	# 推到对应行断言左右站位与立绘降级。
	var lines: Array = scene.get("lines", [])
	var hero_index := -1
	var right_index := -1
	for i in range(lines.size()):
		var speaker := str((lines[i] as Dictionary).get("speaker", ""))
		if speaker == "hero" and hero_index < 0:
			hero_index = i
		if speaker == "messenger" and right_index < 0:
			right_index = i
	while overlay._index < hero_index and not done[0]:
		overlay._on_action("dialogue.advance", {})
	model = view.model
	_expect(str(model.get("active_side", "")) == "left", "F5 hero 行 active_side=left")
	_expect(model.has("left_texture") and model["left_texture"] is Texture2D, "F6 hero 立绘经 seed 内容通道解析出 left_texture")
	while overlay._index < right_index and not done[0]:
		overlay._on_action("dialogue.advance", {})
	model = view.model
	_expect(str(model.get("active_side", "")) == "right", "F7 右侧说话人 active_side=right")
	_expect(not model.has("right_texture"), "F8 无立绘声明不产生 right_texture（降级）")
	while overlay._index < lines.size() - 1 and not done[0]:
		overlay._on_action("dialogue.advance", {})
	model = view.model
	_expect(str(model.get("advance_text", "")) == "开始战斗", "F9 末行推进文案=end_label")
	overlay._on_action("dialogue.advance", {})
	await process_frame
	_expect(done[0], "F10 播完最后一行发 finished（BGM 缺失不阻断）")
	# 跳过：另开一幕直接 skip 也到 finished
	var scene2: Dictionary = (_captions.get("scenes", []) as Array)[3]
	var overlay2: CanvasLayer = OverlayScript.new()
	root.add_child(overlay2)
	await process_frame
	var done2: Array = [false]
	overlay2.finished.connect(func() -> void: done2[0] = true)
	overlay2.play(_captions, scene2, "返回营地")
	await process_frame
	overlay2._on_action("dialogue.skip", {})
	await process_frame
	_expect(done2[0], "F11 skip 直接收尾发 finished")

	# 使用第一章实际标注，在同一帧快速推进，验证每次换行都切断上一句。
	var voiced := OverlayScript.new()
	root.add_child(voiced)
	var sample := {"lines": [lines[4], lines[9], lines[0], lines[4],
		{"speaker": "hero", "text": "未知语音", "voice_slot": "missing"}, lines[9]]}
	voiced.play(_captions, sample)
	var player := voiced._voice_player
	_expect(player != null and player.playing and player.stream.resource_path.ends_with("/char_hero/surprise.wav"), "F12 主角惊讶自动播放")
	voiced._on_action("dialogue.advance", {})
	_expect(player != null and player.playing and player.stream.resource_path.ends_with("/char_hero/question.wav"), "F13 翻页切换到询问")
	voiced._on_action("dialogue.advance", {})
	_expect(player != null and not player.playing, "F14 无标注行停止语音")
	voiced._on_action("dialogue.advance", {})
	voiced._on_action("dialogue.advance", {})
	_expect(player != null and not player.playing, "F15 未知槽静音")
	voiced._on_action("dialogue.advance", {})
	_expect(player != null and player.playing, "F16 缺失语音不阻断后续播放")
	voiced._on_action("dialogue.skip", {})
	_expect(player != null and not player.playing, "F17 跳过立即停声")
	await process_frame


# ---------------------------------------------------------------------------
# G. 档案 store：剧情 sidecar 路径与删除清理
# ---------------------------------------------------------------------------

func _group_g_profile_store() -> void:
	var store: CampaignProfileStore = ProfileStore.new()
	store.base_dir = TMP.path_join("saves")
	var story_path := store.story_progress_path("p1")
	_expect(story_path.ends_with(".story.json") and story_path.begins_with(store.base_dir), "G1 sidecar 路径=<stem>.story.json 同目录")
	_expect(store.story_progress_path("") == "", "G2 空 id 返回空路径")
	# 主档缺失但 sidecar 存在：delete_profile 按 identity 分支仍连带清理
	DirAccess.make_dir_recursive_absolute(store.base_dir)
	var file := FileAccess.open(story_path, FileAccess.WRITE)
	file.store_string('{"version": 1, "chapters": {"ch01": ["ch01_pre_battle"]}}')
	file.close()
	var res: Dictionary = store.delete_profile("p1")
	_expect(bool(res.get("ok", false)) and bool(res.get("deleted", false)), "G3 仅存 sidecar 也可删除（removed_any）")
	_expect(not FileAccess.file_exists(story_path), "G4 delete_profile 连带清理 story sidecar")


func _background_changes() -> void:
	var archive := ProjectSettings.globalize_path("res://../game-archive").simplify_path()
	var path := Loader.captions_path(Loader.DEFAULT_PROJECT_ID, "ch09_stele_of_ash_sea.json", archive)
	var chapter: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(path))
	chapter.scenes[1].lines[2]["transition"] = {"type": "fade_white", "duration_ms": 800}
	chapter.scenes[1].lines[4]["transition"] = {"type": "crossfade", "duration_ms": 400}
	var preview := preload("res://scripts/story/story_flow_preview_data.gd").new({
		"flow": {"nodes": [{"id": "truth", "kind": "scene"}], "edges": []},
		"chapters": [chapter], "backgrounds": _captions.get("backgrounds", {}),
	})
	var loaded := preview.dialogue("ch09_mid_truth")
	_expect(loaded.ok, "第九章换景数据加载")
	if not loaded.ok:
		return
	var scene: Dictionary = loaded.captions.scenes[0]
	var overlay := OverlayScript.new()
	root.add_child(overlay)
	overlay.play(loaded.captions, scene)
	var ruins := overlay._background.texture
	_expect(ruins != null and ruins.get_size() == Vector2(2816, 1584), "首句显示祭坛遗址")
	overlay._on_action("dialogue.advance", {})
	_expect(overlay._background.texture == ruins, "无换景字段时沿用上一张背景")
	overlay._on_action("dialogue.advance", {})
	_expect(overlay._veil.visible and overlay._veil.color == Color.WHITE, "白场只覆盖背景")
	overlay._transition.custom_step(0.2)
	_expect(is_equal_approx(overlay._veil.modulate.a, 0.5), "800ms 白场的前 200ms 达到半透明")
	var altar := overlay._background.texture
	_expect(altar != null and altar != ruins, "回忆切换到纯白祭坛")
	overlay._on_action("dialogue.advance", {})
	_expect(not overlay._veil.visible and overlay._background.visible and overlay._transition == null, "快速推进结束白场")
	overlay._on_action("dialogue.advance", {})
	_expect(overlay._background.texture != altar and overlay._background.texture != null, "同一幕再次换回祭坛遗址")
	overlay._transition.custom_step(0.2)
	_expect(overlay._previous.texture == altar and is_equal_approx(overlay._background.modulate.a, 0.5), "交叉淡化中点")
	overlay._transition.custom_step(0.3)
	_expect(overlay._previous.texture == null and overlay._transition == null, "正常完成后释放旧图")
	for kind in ["slide_left", "slide_right", "fade_black"]:
		overlay._change_background(scene.lines[2].background, {"type": kind, "duration_ms": 600})
		overlay._transition.custom_step(0.15)
		if kind == "fade_black":
			_expect(overlay._veil.visible and overlay._veil.color == Color.BLACK, "黑场")
		else:
			var x := overlay._background.position.x
			_expect(x < 0 if kind == "slide_left" else x > 0, "滑入方向 " + kind)
			overlay._transition.custom_step(0.6)
			_expect(overlay._background.position == Vector2.ZERO, "滑入完成归位")
	overlay.stop()
	_expect(overlay._transition == null and not overlay._veil.visible, "跳过时清理动画")
	await process_frame


func _expression_changes() -> void:
	var overlay := OverlayScript.new()
	root.add_child(overlay)
	var lines := []
	for emotion in ["serious", "angry", "angry", "sad", "shock"]:
		lines.append({"speaker": "hero", "emotion": emotion, "text": emotion})
	lines.append({"speaker": "narrator", "text": "旁白"})
	overlay.play(_captions, {"lines": lines})
	var view = overlay._view
	var first := view._left.texture as AtlasTexture
	_expect(first != null and first.region == Rect2(0, 0, 512, 512), "表情图首格取代半身像")
	if first == null:
		overlay.stop()
		return
	view._portrait_fade.custom_step(0.2)
	overlay._on_action("dialogue.advance", {})
	var fade: Tween = view._portrait_fade
	fade.custom_step(0.05)
	_expect(view._left.texture == first and is_equal_approx(view._stage.modulate.a, 0.5), "旧表情渐隐")
	fade.custom_step(0.125)
	var angry := view._left.texture as AtlasTexture
	_expect(angry.atlas == first.atlas and angry.region == Rect2(1024, 512, 512, 512), "生气取第二行第三格")
	_expect(is_equal_approx(view._stage.modulate.a, 0.5), "新表情渐显")
	overlay._on_action("dialogue.advance", {})
	_expect(view._portrait_fade == fade, "连续相同表情不重启动画")
	fade.custom_step(0.2)
	overlay._on_action("dialogue.advance", {})
	view._portrait_fade.custom_step(0.04)
	overlay._on_action("dialogue.advance", {})
	view._portrait_fade.custom_step(0.4)
	_expect(view._left.texture.region == Rect2(0, 1024, 512, 512) and view._stage.modulate.a == 1.0, "快速切换后只显示最新表情")
	_expect(overlay._resolve_speaker_portrait(_captions.speakers.hero, "unknown") == first, "未知情绪回退首格")
	var fallback: Dictionary = _captions.speakers.hero.duplicate()
	fallback.erase("expression_sheet")
	_expect(overlay._resolve_speaker_portrait(fallback, "angry") != null, "无网格时回退半身像")
	overlay._on_action("dialogue.advance", {})
	view._portrait_fade.custom_step(0.2)
	_expect(view._left.texture == null and view._right.texture == null, "旁白清空表情")
	overlay.stop()
	await process_frame
