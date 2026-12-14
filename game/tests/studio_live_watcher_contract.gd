## studio_live_watcher_contract.gd — P2 监听器契约测试。
## 覆盖：首检基线/开启前保存、原子替换到提示 ≤3 秒、同秒等长写入检出与合并、
## 连存 10 次@100ms 只出 1 条、稳定期零重复检查、清单损坏退避+health+恢复、
## 在飞任务时 stop() 的会话丢弃与归零、导出禁用（偏好强制开启仍不监听）、
## 非本地 live 来源拒绝、偏好默认关与开关读写。
## 运行：godot --headless --path game --script res://tests/studio_live_watcher_contract.gd
extends SceneTree

const Watcher := preload("res://scripts/studio/studio_live_watcher.gd")

var _root := ""
var _project_id := "wtest-project"
var _manifest_path := ""
var _prefs_path := ""
var _checks := 0
var _mock_delay_ms := 0
var _emissions: Array = []
var _health_events: Array = []
var _gen_counter := 0
var _ok := 0
var _fail := 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	if condition:
		_ok += 1
		print("  ok: %s" % message)
	else:
		_fail += 1
		print("  FAIL: %s" % message)


func _reset_events() -> void:
	_emissions.clear()
	_health_events.clear()


func _run() -> void:
	_setup()
	await _case_defaults()
	await _case_first_check()
	await _case_latency()
	await _case_same_second_equal_length()
	await _case_debounce()
	await _case_backoff_recovery()
	await _case_inflight_stop()
	await _case_export_disabled()
	await _case_non_live_source()
	await _case_preference_gate()
	_teardown()
	if _fail == 0:
		print("STUDIO_LIVE_WATCHER_CONTRACT_OK checks=%d" % _ok)
		quit(0)
	else:
		print("STUDIO_LIVE_WATCHER_CONTRACT_FAILED ok=%d fail=%d" % [_ok, _fail])
		quit(1)


func _setup() -> void:
	var repo := ProjectSettings.globalize_path("res://").path_join("..").simplify_path()
	_root = repo.path_join(".tmp").path_join("studio_live_watcher").path_join(str(OS.get_process_id()))
	_manifest_path = _root.path_join("releases").path_join(_project_id).path_join("live").path_join("manifest.json")
	DirAccess.make_dir_recursive_absolute(_root.path_join("releases").path_join(_project_id).path_join("live"))
	_prefs_path = _root.path_join("prefs.cfg")
	Watcher.preferences_path = _prefs_path
	print("fixture: %s" % _root)


func _teardown() -> void:
	for child in root.get_children():
		if child is Watcher:
			(child as Watcher).stop()
			child.queue_free()
	await process_frame


# ---- 基础门控（偏好默认关、开关落盘） ----

func _case_defaults() -> void:
	print("[C0] 偏好默认关 + set_enabled 落盘")
	_expect(not Watcher.preference_enabled(), "偏好文件不存在时默认关闭")
	_expect(Watcher.supported(), "当前调试+编辑器环境 supported()=true（运行态契约前提）")
	_expect(not Watcher.enabled(), "偏好关时 enabled()=false")
	Watcher.set_enabled(true)
	_expect(Watcher.preference_enabled(), "set_enabled(true) 后偏好开启")
	var config := ConfigFile.new()
	config.load(_prefs_path)
	_expect(config.get_value("development", "battle_hot_reload", null) == true, "偏好已落盘 [development] battle_hot_reload=true")


# ---- 首检：基线一致与「开启前保存」 ----

func _case_first_check() -> void:
	print("[C1] 首检（立即检查一次）")
	_reset_events()
	var text_a := _next_manifest("baseline")
	var sha_a := _write_manifest(text_a)
	var watcher := _make_watcher()
	var result := watcher.start(_applied_source(sha_a))
	_expect(bool(result.get("ok", false)), "start 返回 ok")
	var start_ms := Time.get_ticks_msec()
	var got := await _wait_for(func() -> bool: return _emissions.size() >= 1, 5.0, "首次 changed")
	if got:
		var latency := (Time.get_ticks_msec() - start_ms) / 1000.0
		print("  首检时延 %.2fs" % latency)
		_expect(_emissions[0].get("status", "") == "none", "基线一致时首检 status=none")
		_expect(String(_emissions[0].get("fingerprint", "")) == sha_a, "首检 fingerprint=已应用代次")
		_expect(_checks == 1, "首检只做一次差异检查（模拟检查调用=1）")
	# 开启前保存过的草稿：applied 为旧代次 → 立即 reload。
	var stale := "deadbeef" + sha_a.substr(8)
	watcher.stop()
	_reset_events()
	result = watcher.start(_applied_source(stale))
	_expect(bool(result.get("ok", false)), "带旧 applied 重启 ok")
	got = await _wait_for(func() -> bool: return _emissions.size() >= 1, 5.0, "重启首检 changed")
	if got:
		_expect(_emissions[0].get("status", "") == "reload", "开启前保存过的草稿首检即 reload")
		_expect(String(_emissions[0].get("fingerprint", "")) == sha_a, "提示内容为当前清单代次")


# ---- 原子替换到提示 ≤3 秒 ----

func _case_latency() -> void:
	print("[C2] 清单原子替换到提示 ≤3 秒")
	_reset_events()
	var active := _active_watcher()
	_expect(active != null and active.is_watching(), "监听器仍在运行")
	var text_b := _next_manifest("gen-b")
	var sha_b := _write_manifest(text_b)
	var replace_ms := Time.get_ticks_msec()
	var got := await _wait_for(func() -> bool: return _emissions.size() >= 1, 5.0, "替换后 changed")
	if got:
		var latency := (Time.get_ticks_msec() - replace_ms) / 1000.0
		print("  替换→提示时延 %.2fs" % latency)
		_expect(latency <= 3.0, "原子替换到提示 ≤3 秒（实测 %.2fs）" % latency)
		_expect(_emissions[0].get("status", "") == "reload", "新代次 status=reload")
		_expect(String(_emissions[0].get("fingerprint", "")) == sha_b, "fingerprint=新代次")


# ---- 同秒等长写入 ----

func _case_same_second_equal_length() -> void:
	print("[C3] 同秒等长写入：内容哈希检出 + 合并为最新")
	_reset_events()
	# 3a：两次等长写入落在同一轮询窗内 → 只提示最新一次。
	var text_a := _next_manifest("same-aaaa")
	var text_b := _next_manifest("same-aaab")
	_expect(text_a.length() == text_b.length(), "两次写入字节长度相同")
	var sha_a := _write_manifest(text_a)
	await create_timer(0.06).timeout
	var sha_b := _write_manifest(text_b)
	var got := await _wait_for(func() -> bool: return _emissions.size() >= 1, 4.0, "同窗双写 changed")
	if got:
		_expect(String(_emissions[0].get("fingerprint", "")) == sha_b, "同窗等长双写只出最新代次")
		_expect(sha_a != sha_b, "等长但内容哈希不同（覆盖大小/mtime 判据）")
	# 3b：等长替换在提示后被再次检出。
	_reset_events()
	var text_c := _next_manifest("same-cccc")
	var text_d := _next_manifest("same-cccd")
	_expect(text_c.length() == text_d.length(), "3b 两次写入字节长度相同")
	var sha_c := _write_manifest(text_c)
	got = await _wait_for(func() -> bool: return _emissions.size() >= 1, 4.0, "3b 第一次 changed")
	if got:
		_expect(String(_emissions[0].get("fingerprint", "")) == sha_c, "3b 检出第一次等长替换")
		_reset_events()
		var sha_d := _write_manifest(text_d)
		got = await _wait_for(func() -> bool: return _emissions.size() >= 1, 4.0, "3b 第二次 changed")
		if got:
			_expect(String(_emissions[0].get("fingerprint", "")) == sha_d, "3b 再次检出等长替换（同长度不丢事件）")


# ---- 连存 10 次@100ms 合并为 1 条 ----

func _case_debounce() -> void:
	print("[C4] 连存 10 次间隔 100ms → 1 条最新提示；稳定期零重复")
	_reset_events()
	var active := _active_watcher()
	if active == null:
		_expect(false, "监听器仍在运行")
		return
	var last_sha := ""
	for i in range(10):
		last_sha = _write_manifest(_next_manifest("burst-%02d" % i))
		await create_timer(0.1).timeout
	var checks_before := _checks
	var emissions_before := _emissions.size()
	var got := await _wait_for(func() -> bool: return _emissions.size() > emissions_before, 4.0, "连存后 changed")
	if got:
		_expect(_emissions.size() == emissions_before + 1, "连存 10 次只新增 1 条提示")
		_expect(String(_emissions[-1].get("fingerprint", "")) == last_sha, "提示内容为最后一次保存")
		_expect(_checks == checks_before + 1, "合并后只做 1 次差异检查")
	await create_timer(2.5).timeout
	_expect(_emissions.size() == emissions_before + 1, "稳定期 2.5s 无新提示")
	_expect(_checks == checks_before + 1, "无变化时不重复差异检查（不扫 blob/不解码）")
	active.stop()
	_expect(not active.is_watching() and active.pending_tasks() == 0, "stop() 后不在监听且无在飞任务")


# ---- 清单损坏退避 + health + 恢复 ----

func _case_backoff_recovery() -> void:
	print("[C5] 清单损坏：退避 + health(false) + 恢复自动继续")
	_reset_events()
	var watcher := _make_watcher()
	watcher.poll_interval = 0.25
	watcher.settle_delay = 0.05
	watcher.backoff_max = 1.0
	var sha_now := FileAccess.get_sha256(_manifest_path)
	var result := watcher.start(_applied_source(sha_now))
	_expect(bool(result.get("ok", false)), "短周期监听器启动 ok")
	var got := await _wait_for(func() -> bool: return _emissions.size() >= 1, 5.0, "C5 基线 changed")
	if got:
		_expect(_emissions[0].get("status", "") == "none", "C5 基线 none")
	_reset_events()
	_write_manifest_raw("{ broken json !!")
	got = await _wait_for(func() -> bool: return _health_events.size() >= 1, 3.0, "health(false)")
	if got:
		_expect(_health_events[0]["healthy"] == false, "清单不可读触发 health(false)")
		_expect(String(_health_events[0]["message"]) != "", "health 附带原因")
	await create_timer(1.2).timeout
	_expect(_emissions.is_empty(), "损坏期间不误发 changed")
	var d := watcher.describe()
	_expect(float(d["poll_interval"]) >= 0.5, "退避使轮询间隔翻倍（≥0.5s，实测 %.2fs）" % float(d["poll_interval"]))
	_expect(int(d["failures"]) >= 2, "失败计数累积（≥2）")
	var sha_fix := _write_manifest(_next_manifest("recovered"))
	got = await _wait_for(func() -> bool: return _health_events.size() >= 2 and _health_events[1]["healthy"] == true, 5.0, "health(true) 恢复")
	_expect(got, "恢复后 health(true)")
	if got:
		got = await _wait_for(func() -> bool: return _emissions.size() >= 1, 5.0, "恢复后 changed")
		if got:
			_expect(String(_emissions[0].get("fingerprint", "")) == sha_fix, "恢复后继续提示新代次")
			_expect(_emissions[0].get("status", "") == "reload", "恢复后 status=reload")
	_expect(float(watcher.describe()["poll_interval"]) <= 0.25, "恢复后退避归位（poll_interval 复位）")
	watcher.stop()


# ---- 在飞任务时 stop()：会话丢弃与归零 ----

func _case_inflight_stop() -> void:
	print("[C6] 检查任务在飞时 stop()：等待收尾、会话丢弃、计时器归零")
	_reset_events()
	var watcher := _make_watcher()
	watcher.poll_interval = 0.25
	watcher.settle_delay = 0.05
	watcher.backoff_max = 1.0
	_mock_delay_ms = 700
	var sha_now := FileAccess.get_sha256(_manifest_path)
	var result := watcher.start(_applied_source(sha_now))
	_expect(bool(result.get("ok", false)), "慢速 mock 监听器启动 ok")
	var got := await _wait_for(func() -> bool: return _emissions.size() >= 1, 6.0, "C6 基线 changed")
	_expect(got, "C6 基线到位")
	_reset_events()
	var sha_next := _write_manifest(_next_manifest("inflight"))
	await create_timer(0.5).timeout
	_expect(watcher.pending_tasks() == 1, "检查任务已在飞（慢速 mock 700ms）")
	var stop_ms := Time.get_ticks_msec()
	watcher.stop()
	var stop_s := (Time.get_ticks_msec() - stop_ms) / 1000.0
	print("  stop() 等待在飞任务耗时 %.2fs" % stop_s)
	_expect(stop_s < 2.0, "stop() 等待收尾不卡死（<2s）")
	_expect(watcher.pending_tasks() == 0, "关停后无在飞任务")
	_expect(not watcher.is_watching(), "关停后 is_watching=false")
	var d := watcher.describe()
	_expect(String(d["candidate"]) == "", "关停清空待处理候选指纹")
	await create_timer(1.5).timeout
	_expect(_emissions.is_empty(), "旧会话结果丢弃：关停后无 changed（无堆叠旧提示）")
	result = watcher.start(_applied_source(sha_next))
	_expect(bool(result.get("ok", false)), "重启 ok")
	got = await _wait_for(func() -> bool: return _emissions.size() >= 1, 6.0, "重启首检 changed")
	if got:
		_expect(_emissions[0].get("status", "") == "none", "重启后以新基线首检（none）")
		_expect(_emissions.size() == 1, "重启后仅 1 条（无旧候选混入）")
	_mock_delay_ms = 0
	watcher.stop()


# ---- 导出禁用：偏好强制开启仍不监听 ----

func _case_export_disabled() -> void:
	print("[C7] 导出构建：偏好强制开启仍不监听")
	_reset_events()
	Watcher.set_enabled(true)
	var watcher := _make_watcher()
	watcher.forced_supported = false
	var result := watcher.start(_applied_source(FileAccess.get_sha256(_manifest_path)))
	_expect(not bool(result.get("ok", false)), "导出环境 start 拒绝")
	_expect(String(result.get("error", "")).find("不支持") != -1, "拒绝原因说明运行环境限制")
	_expect(Watcher.preference_enabled(), "偏好仍为强制开启（导出下写入无效）")
	_write_manifest(_next_manifest("export-write"))
	await create_timer(1.2).timeout
	_expect(_emissions.is_empty(), "导出环境零提示")
	_expect(not watcher.is_watching() and watcher.pending_tasks() == 0, "导出环境无监听无后台任务")
	watcher.stop()


# ---- 非本地 live 来源拒绝 ----

func _case_non_live_source() -> void:
	print("[C8] 非本地 live 来源不监听")
	_reset_events()
	var watcher := _make_watcher()
	var digital := _applied_source("whatever")
	digital["version"] = "14"
	var result := watcher.start(digital)
	_expect(not bool(result.get("ok", false)), "数字发布版来源拒绝")
	_expect(String(result.get("error", "")).find("live") != -1, "拒绝原因说明仅 live 版本监听")
	result = watcher.start({})
	_expect(not bool(result.get("ok", false)), "空来源拒绝")
	var no_root := _applied_source("whatever")
	no_root.erase("root")
	result = watcher.start(no_root)
	_expect(not bool(result.get("ok", false)), "缺数据根拒绝")
	_expect(not watcher.is_watching() and watcher.pending_tasks() == 0, "拒绝后无监听")
	watcher.stop()


# ---- 偏好门控 ----

func _case_preference_gate() -> void:
	print("[C9] 偏好开关门控 start")
	_reset_events()
	var watcher := _make_watcher()
	Watcher.set_enabled(false)
	var result := watcher.start(_applied_source(FileAccess.get_sha256(_manifest_path)))
	_expect(not bool(result.get("ok", false)), "偏好关时 start 拒绝")
	_expect(String(result.get("error", "")).find("偏好") != -1, "拒绝原因指向偏好开关")
	_expect(not watcher.is_watching(), "偏好关时不监听")
	Watcher.set_enabled(true)
	var sha_now := FileAccess.get_sha256(_manifest_path)
	result = watcher.start(_applied_source(sha_now))
	_expect(bool(result.get("ok", false)), "偏好开后 start ok")
	var got := await _wait_for(func() -> bool: return _emissions.size() >= 1, 5.0, "偏好开后首检 changed")
	if got:
		_expect(_emissions[0].get("status", "") == "none", "开关打开后基线 none")
	watcher.stop()


# ---- helpers ----

func _make_watcher() -> Watcher:
	var node := Watcher.new()
	node.check_callable = Callable(self, "_mock_check")
	node.changed.connect(Callable(self, "_on_changed"))
	node.health.connect(Callable(self, "_on_health"))
	root.add_child(node)
	return node


func _active_watcher() -> Watcher:
	for child in root.get_children():
		if child is Watcher and child.is_watching():
			return child as Watcher
	return null


func _applied_source(applied_sha: String) -> Dictionary:
	return {
		"ok": true,
		"local": true,
		"server_id": "test-server",
		"project_id": _project_id,
		"version": "live",
		"root": _root,
		"manifest": {"projectId": _project_id, "version": "live"},
		"level_id": "level-0",
		"applied_sha": applied_sha,
	}


func _next_manifest(tag: String) -> String:
	_gen_counter += 1
	return JSON.stringify({
		"schemaVersion": 3,
		"kind": "campaign",
		"projectId": _project_id,
		"version": "live",
		"gen": _gen_counter,
		"tag": tag,
	})


## 原子替换（.tmp + rename；先 remove 兼容 Windows rename 不可覆盖已存在目标）。
func _write_manifest(text: String) -> String:
	_write_manifest_raw(text)
	return FileAccess.get_sha256(_manifest_path)


func _write_manifest_raw(text: String) -> void:
	var tmp_path := _manifest_path + ".tmp"
	var file := FileAccess.open(tmp_path, FileAccess.WRITE)
	file.store_string(text)
	file.close()
	if FileAccess.file_exists(_manifest_path):
		DirAccess.remove_absolute(_manifest_path)
	DirAccess.rename_absolute(tmp_path, _manifest_path)


## 模拟差异检查：读当前清单 → 与 applied 指纹比对（无节点操作，线程安全）。
func _mock_check(applied: Dictionary) -> Dictionary:
	_checks += 1
	if _mock_delay_ms > 0:
		OS.delay_msec(_mock_delay_ms)
	var sha := FileAccess.get_sha256(_manifest_path)
	var status := "none" if sha == String(applied.get("applied_sha", "")) else "reload"
	return {
		"status": status,
		"reason": "" if status == "none" else "演练：清单已更新",
		"fingerprint": sha,
		"installed": {"project_id": _project_id, "version": "live", "root": _root, "level_id": "level-1"},
		"chapter": {"mock": true},
	}


func _on_changed(result: Dictionary) -> void:
	_emissions.append(result)


func _on_health(healthy: bool, message: String) -> void:
	_health_events.append({"healthy": healthy, "message": message})


func _wait_for(predicate: Callable, timeout: float, label: String) -> bool:
	var deadline := Time.get_ticks_msec() + int(timeout * 1000.0)
	while Time.get_ticks_msec() < deadline:
		if predicate.call():
			return true
		await create_timer(0.02).timeout
	print("  超时: %s" % label)
	return false
