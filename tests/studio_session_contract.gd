extends SceneTree

## tests/studio_session_contract.gd — 工作室战斗会话接缝契约测试
## 运行：godot --headless --path . --script res://tests/studio_session_contract.gd
## 覆盖：studio 稳定身份 / prepare_studio_entry 参数校验 / 真实加载数据
##       fresh→commit→A→B→A 同身份恢复 / 与内置存档目录及最近索引双向隔离 /
##       按 server/project 作用域分目录分最近索引 / 不同 project·version 互不覆盖 /
##       畸形身份防御 / 坏档降级 fresh / 内置入口不受 studio 影响。

const SessionScript := preload("res://scripts/scenes/game_session.gd")
const StoreScript := preload("res://scripts/core/battle_save_store.gd")
const Loader := preload("res://scripts/core/battlefield_loader.gd")

const TMP_DIR := "user://studio_session_contract_tmp"
const STUDIO_TMP_DIR := "user://studio_session_contract_tmp_studio"
const STUDIO_TMP_DIR_P9 := "user://studio_session_contract_tmp_studio_p9"
const STUDIO_TMP_DIR_UNK := "user://studio_session_contract_tmp_studio_unknown"
const PLAINS := "res://data/battlefields/plains_skirmish.json"

var failures: Array[String] = []


func _expect(condition: bool, message: String) -> void:
	if not condition:
		failures.append(message)


func _initialize() -> void:
	call_deferred("_run")


func _state(turn: int, phase: StringName = &"player") -> Dictionary:
	return {"turn_number": turn, "phase": phase, "hosting": false,
		"prefs": {}, "result": &""}


func _installed(server_id: String, project_id: String, version: String,
		version_dir: String, chapter: Dictionary) -> Dictionary:
	return {
		"server_id": server_id, "project_id": project_id, "version": version,
		"entry_path": "maps/entry.json", "version_dir": version_dir,
		"chapter": chapter,
	}


## 为一个 server/project 作用域注入指向临时目录的 store，返回该实例。
func _scoped_store(session: Node, server_id: String, project_id: String,
		base_dir: String) -> RefCounted:
	var scoped: RefCounted = StoreScript.new()
	scoped.base_dir = base_dir
	session.set_studio_store(server_id, project_id, scoped)
	return scoped


func _run() -> void:
	var session: Node = SessionScript.new()
	var store: RefCounted = StoreScript.new()
	store.base_dir = TMP_DIR
	session.store = store
	var studio_store: RefCounted = _scoped_store(session, "srv-1", "proj-2", STUDIO_TMP_DIR)
	_scoped_store(session, "srv-1", "proj-9", STUDIO_TMP_DIR_P9)
	_scoped_store(session, "_unknown", "_unknown", STUDIO_TMP_DIR_UNK)

	# 真实加载数据：与游戏内 JSON 战场同一加载管线
	var loaded: Dictionary = Loader.load_battlefield(PLAINS)
	_expect(bool(loaded.get("ok", false)),
		"真实战场加载失败: %s" % str(loaded.get("error", "")))
	if not bool(loaded.get("ok", false)):
		_finish()
		return
	var chapter: Dictionary = loaded["chapter"]

	_test_identities(session)
	_test_studio_fresh_commit_resume(session, chapter)
	_test_builtin_isolation(session, store, studio_store, chapter)
	_test_project_version_isolation(session, chapter)
	_test_malformed_identity_defense(session, chapter)
	_test_invalid_installed(session, chapter)
	_test_corrupt_record_downgrade(session, chapter)
	_finish()


# ------------------------------------------------------------------
# 稳定身份
# ------------------------------------------------------------------
func _test_identities(session: Node) -> void:
	var idn: String = session.identity_for_studio("srv-1", "proj-2", "3")
	_expect(idn == "studio:srv-1/proj-2/3",
		"studio 身份应为 studio:srv-1/proj-2/3，实际 %s" % idn)
	_expect(session.identity_for_studio("srv-1", "proj-2", "3") == idn,
		"同 server/project/version 身份应稳定")
	_expect(session.identity_for_studio("srv-9", "proj-2", "3") != idn,
		"不同 server 身份应不同")
	_expect(session.identity_for_studio("srv-1", "proj-9", "3") != idn,
		"不同 project 身份应不同")
	_expect(session.identity_for_studio("srv-1", "proj-2", "9") != idn,
		"不同 version 身份应不同")


# ------------------------------------------------------------------
# 核心：fresh → open → commit → A→B→A 同身份恢复（真实加载数据）
# ------------------------------------------------------------------
func _test_studio_fresh_commit_resume(session: Node, chapter: Dictionary) -> void:
	var installed_a := _installed("srv-1", "proj-2", "3",
		"user://studio_projects/safe_srv1/safe_proj2/versions/3", chapter)
	var first: Dictionary = session.prepare_studio_entry(installed_a)
	_expect(String(first.get("mode", "")) == "fresh",
		"首次安装应 fresh，实际 %s（notice=%s）" % [str(first.get("mode")), str(first.get("notice"))])
	_expect(String(first.get("identity", "")) == "studio:srv-1/proj-2/3",
		"entry 身份应为 studio:srv-1/proj-2/3，实际 %s" % str(first.get("identity")))
	_expect(String(first.get("kind", "")) == "studio", "entry kind 应为 studio")
	_expect(String(first.get("source", "")) == String(installed_a["version_dir"]).path_join("maps/entry.json"),
		"entry source 应指向版本目录入口，实际 %s" % str(first.get("source")))
	var entry_chapter: Dictionary = first.get("chapter", {})
	_expect(not entry_chapter.is_empty() and (entry_chapter["playerUnits"] as Array).size() > 0,
		"entry chapter 应为真实战场数据")

	# open → 推进进度 → commit：应落 studio store
	session.open_battle(String(first["identity"]), String(first["kind"]),
		String(first["source"]), entry_chapter)
	var p0: Dictionary = (entry_chapter["playerUnits"] as Array)[0]
	p0["hp"] = int(p0["hp"]) - 5
	p0["hasActed"] = true
	var commit_res: Dictionary = session.commit(entry_chapter, _state(7))
	_expect(bool(commit_res.get("ok", false)), "studio commit 应成功: %s" % str(commit_res))
	var studio_store: RefCounted = session.studio_store("srv-1", "proj-2")
	_expect(studio_store.load_latest() == String(first["identity"]),
		"studio 最近索引应指向 studio 身份，实际 %s" % studio_store.load_latest())

	# A→B：同 server/project/version、不同 version_dir（重装/换物理路径）→ 同身份恢复
	var installed_b := _installed("srv-1", "proj-2", "3",
		"user://studio_projects/other_place/reinstalled/3", chapter)
	var second: Dictionary = session.prepare_studio_entry(installed_b)
	_expect(String(second.get("mode", "")) == "resume",
		"B（同 ID 不同物理路径）应 resume，实际 %s（notice=%s）" % [str(second.get("mode")), str(second.get("notice"))])
	_expect(int((second.get("state", {}) as Dictionary).get("turn_number", -1)) == 7,
		"B 恢复 turn_number 应为 7")
	var r_p0: Dictionary = ((second.get("chapter", {}).get("playerUnits", []) as Array)[0] if (second.get("chapter", {}).get("playerUnits", []) as Array).size() > 0 else {})
	_expect(int(r_p0.get("hp", -1)) == int(p0["hp"]), "B 恢复 hp 应保留")
	_expect(bool(r_p0.get("hasActed", false)) == true, "B 恢复 hasActed 应保留")

	# B→A：原始安装再次进入 → 仍恢复同一份档案
	var again: Dictionary = session.prepare_studio_entry(installed_a)
	_expect(String(again.get("mode", "")) == "resume", "A 再次进入应 resume，实际 %s" % str(again.get("mode")))
	_expect(int((again.get("state", {}) as Dictionary).get("turn_number", -1)) == 7,
		"A 恢复 turn_number 应为 7")


# ------------------------------------------------------------------
# 与内置存档双向隔离：目录互不可见、最近索引互不污染、内置入口不受影响
# ------------------------------------------------------------------
func _test_builtin_isolation(session: Node, store: RefCounted, studio_store: RefCounted, chapter: Dictionary) -> void:
	var studio_id := "studio:srv-1/proj-2/3"
	# studio 档不在内置目录，内置档案不在 studio 目录
	_expect(bool(store.load_record(studio_id).get("missing", false)),
		"studio 档案不应出现在内置 store")
	_expect(bool(studio_store.load_record("bf:res/plains_skirmish").get("missing", false)),
		"内置档案不应出现在 studio store")

	# 内置会话提交：内置 latest 变化，studio latest 不动
	var builtin_latest_before: String = studio_store.load_latest()
	session.open_battle("bf:res/plains_skirmish", "battlefield",
		"res://data/battlefields/plains_skirmish.json", chapter)
	var builtin_commit: Dictionary = session.commit(chapter, _state(3))
	_expect(bool(builtin_commit.get("ok", false)), "内置 commit 应成功: %s" % str(builtin_commit))
	_expect(store.load_latest() == "bf:res/plains_skirmish",
		"内置最近索引应指向 plains，实际 %s" % store.load_latest())
	_expect(studio_store.load_latest() == builtin_latest_before,
		"内置提交不应改动 studio 最近索引")

	# studio 进度不受内置提交影响
	var re: Dictionary = session.prepare_studio_entry(
		_installed("srv-1", "proj-2", "3", "any/dir", chapter))
	_expect(int((re.get("state", {}) as Dictionary).get("turn_number", -1)) == 7,
		"内置提交后 studio 进度应保持 7")
	# 内置入口冷启动：走内置决策（plains 有档 → resume 3），完全不查 studio 索引
	var cold: Dictionary = session.prepare_entry()
	_expect(String(cold.get("identity", "")) == "bf:res/plains_skirmish",
		"内置冷启动应回到内置战场，实际 %s" % str(cold.get("identity")))
	_expect(int((cold.get("state", {}) as Dictionary).get("turn_number", -1)) == 3,
		"内置冷启动应恢复内置进度 3")


# ------------------------------------------------------------------
# 不同 project / version：独立身份互不覆盖
# ------------------------------------------------------------------
func _test_project_version_isolation(session: Node, chapter: Dictionary) -> void:
	# 同 server 不同 project：fresh 新档案
	var other_project: Dictionary = session.prepare_studio_entry(
		_installed("srv-1", "proj-9", "3", "dir/p9", chapter))
	_expect(String(other_project.get("mode", "")) == "fresh",
		"不同 project 应 fresh，实际 %s" % str(other_project.get("mode")))
	session.open_battle(String(other_project["identity"]), "studio",
		String(other_project["source"]), other_project["chapter"])
	var c9: Dictionary = session.commit(other_project["chapter"], _state(2))
	_expect(bool(c9.get("ok", false)), "proj-9 commit 应成功: %s" % str(c9))
	# 作用域隔离：proj-9 的提交不污染 proj-2 的最近索引，反之亦然
	var store_p2: RefCounted = session.studio_store("srv-1", "proj-2")
	var store_p9: RefCounted = session.studio_store("srv-1", "proj-9")
	_expect(store_p9.load_latest() == String(other_project["identity"]),
		"proj-9 最近索引应指向自己，实际 %s" % store_p9.load_latest())
	_expect(store_p2.load_latest() == "studio:srv-1/proj-2/3",
		"proj-9 提交后 proj-2 最近索引应保持不变，实际 %s" % store_p2.load_latest())
	# 未注入的作用域默认落在 STUDIO_SAVE_DIR 下的独立子目录（只查路径，不落盘）
	var store_fresh: RefCounted = session.studio_store("srv-2", "proj-x")
	_expect(String(store_fresh.base_dir).begins_with("user://studio_saves/"),
		"新作用域 base_dir 应在 studio_saves 下，实际 %s" % String(store_fresh.base_dir))
	_expect(String(store_fresh.base_dir) != String(store_p2.base_dir)
		and String(store_fresh.base_dir) != String(store_p9.base_dir),
		"不同作用域 base_dir 应互不相同")
	var re9: Dictionary = session.prepare_studio_entry(
		_installed("srv-1", "proj-9", "3", "dir/p9", chapter))
	_expect(int((re9.get("state", {}) as Dictionary).get("turn_number", -1)) == 2,
		"proj-9 应恢复自己的进度 2")

	# 同 project 新版本：fresh，不共用旧版本进度
	var next_version: Dictionary = session.prepare_studio_entry(
		_installed("srv-1", "proj-2", "4", "dir/v4", chapter))
	_expect(String(next_version.get("mode", "")) == "fresh",
		"新 version 应 fresh，实际 %s" % str(next_version.get("mode")))
	# 旧版本进度仍在
	var re_old: Dictionary = session.prepare_studio_entry(
		_installed("srv-1", "proj-2", "3", "dir/v3", chapter))
	_expect(int((re_old.get("state", {}) as Dictionary).get("turn_number", -1)) == 7,
		"旧 version 进度应保持 7")


# ------------------------------------------------------------------
# 畸形身份防御：缺 server/project 段的身份落 _unknown 作用域，不崩、不串档
# ------------------------------------------------------------------
func _test_malformed_identity_defense(session: Node, chapter: Dictionary) -> void:
	var before_p2: String = session.studio_store("srv-1", "proj-2").load_latest()
	session.open_battle("studio:malformed", "studio", "dir/entry", chapter)
	var bad_commit: Dictionary = session.commit(chapter, _state(4))
	_expect(bool(bad_commit.get("ok", false)),
		"畸形身份 commit 应走防御路径成功，实际 %s" % str(bad_commit))
	var unk: RefCounted = session.studio_store("_unknown", "_unknown")
	_expect(unk.load_latest() == "studio:malformed",
		"畸形身份应落入未知作用域索引，实际 %s" % unk.load_latest())
	_expect(session.studio_store("srv-1", "proj-2").load_latest() == before_p2,
		"畸形身份提交不应污染真实作用域最近索引")


# ------------------------------------------------------------------
# 参数校验：缺字段 / 空 chapter → mode=list + notice
# ------------------------------------------------------------------
func _test_invalid_installed(session: Node, chapter: Dictionary) -> void:
	var bad: Dictionary = session.prepare_studio_entry(
		_installed("", "proj-2", "3", "dir", chapter))
	_expect(String(bad.get("mode", "")) == "list",
		"缺 server_id 应停在列表，实际 %s" % str(bad.get("mode")))
	_expect(String(bad.get("notice", "")).contains("参数无效"),
		"缺字段应有参数无效提示，实际 %s" % str(bad.get("notice")))
	for missing_key in ["project_id", "version", "entry_path", "version_dir"]:
		var broken: Dictionary = _installed("srv-1", "proj-2", "3", "dir", chapter)
		broken[missing_key] = ""
		var res: Dictionary = session.prepare_studio_entry(broken)
		_expect(String(res.get("mode", "")) == "list",
			"缺 %s 应停在列表，实际 %s" % [missing_key, str(res.get("mode"))])
	var no_chapter: Dictionary = _installed("srv-1", "proj-2", "3", "dir", {})
	_expect(String(session.prepare_studio_entry(no_chapter).get("mode", "")) == "list",
		"空 chapter 应停在列表")


# ------------------------------------------------------------------
# 坏档降级：无法恢复的档案 → fresh + 提示（不崩溃不吞）
# ------------------------------------------------------------------
func _test_corrupt_record_downgrade(session: Node, chapter: Dictionary) -> void:
	var studio_store: RefCounted = session.studio_store("srv-1", "proj-2")
	var identity := "studio:srv-1/proj-2/5"
	# 手写一条 version=1 但内容损坏的档案（restore 校验失败且非更新版本）
	var poisoned: Dictionary = {
		"version": 1, "identity": identity, "kind": "studio", "source": "dir/entry",
		"initial_signature": "", "initial": {}, "chapter": {}, "state": {},
	}
	var sv: Dictionary = studio_store.save_record(identity, poisoned)
	_expect(bool(sv.get("ok", false)), "写入坏档应成功: %s" % str(sv))
	var entry: Dictionary = session.prepare_studio_entry(
		_installed("srv-1", "proj-2", "5", "dir", chapter))
	_expect(String(entry.get("mode", "")) == "fresh",
		"坏档应降级 fresh，实际 %s" % str(entry.get("mode")))
	_expect(String(entry.get("notice", "")).contains("无法恢复"),
		"坏档应有无法恢复提示，实际 %s" % str(entry.get("notice")))
	studio_store.delete_record(identity)
	# 更新版本的档案（version > 1）：绝不覆盖降级，停在列表（与内置战场同语义）
	var newer_id := "studio:srv-1/proj-2/6"
	var newer_rec: Dictionary = {
		"version": 99, "identity": newer_id, "kind": "studio", "source": "dir/entry",
		"initial_signature": "", "initial": {}, "chapter": {}, "state": {},
	}
	studio_store.save_record(newer_id, newer_rec)
	var newer_entry: Dictionary = session.prepare_studio_entry(
		_installed("srv-1", "proj-2", "6", "dir", chapter))
	_expect(String(newer_entry.get("mode", "")) == "list",
		"更新版本档案应停在列表，实际 %s" % str(newer_entry.get("mode")))
	_expect(String(newer_entry.get("notice", "")).contains("更新的版本"),
		"更新版本档案应有提示，实际 %s" % str(newer_entry.get("notice")))
	studio_store.delete_record(newer_id)


# ------------------------------------------------------------------
# 收尾
# ------------------------------------------------------------------
func _finish() -> void:
	for dir_path in [TMP_DIR, STUDIO_TMP_DIR, STUDIO_TMP_DIR_P9, STUDIO_TMP_DIR_UNK]:
		var dir := DirAccess.open(dir_path)
		if dir != null:
			for f in dir.get_files():
				dir.remove(f)
			dir.change_dir("..")
			dir.remove(dir_path.get_file())
	if failures.is_empty():
		print("STUDIO_SESSION_CONTRACT_OK")
		quit(0)
	else:
		for failure in failures:
			push_error("[studio_session_contract] %s" % failure)
		quit(1)
