## battle_hot_reload_probe.gd — P3 战场热更端到端探针（长驻「战斗进程」）。
##
## 用途：tools/sdk_battle_hot_reload_driver.mjs 先落盘「纯磁盘 live 视图」夹具（battle_live_session
## 同一契约，无服务器进程），再拉起本探针作为验收口径里的「战斗中的 Godot 进程」全程存活
## （进程不变），按控制文件握手推进；驱动每次编辑=直写字节+原子重写 live/manifest.json：
##   go1（改地形+敌位+同 ID 新图）→ watcher reload → apply → 真实 Battle.tscn 候选预建
##     →提交→换场（进程不变）→ 断言 SceneArgs 新章/旧 token 拒写拒结算 → applied1；
##   ready2 → v2 变更产生候选 → candidate2 → 驱动删 live 字节（内容损坏注入）→ go2 →
##     apply 被拒且旧局仍可存档 → rejected2 → 恢复 → restored2 → 重试 apply 成功 → applied2；
##   go3（驱动连改 20 次草稿）→ settle 去抖汇成一次 reload → apply 成功 → applied3 →
##     新 token 结算 win → live 视图清空 → settled3。
## 真实链路：StudioLocalSync(live) → CampaignSession(open/create_profile/prepare_battle/
## save/settle/prepare_live_reload/commit_live_reload) → BattleHotReload 控制器（真实
## StudioLiveWatcher + studio_live_diff + CampaignBattleBridge + 真实 Battle.tscn 预建交接）。
## 替身仅两处：①首个战场宿主（极小 duck，真实 battle.gd 的预建/交接行为由换入的真实
## 战场实例覆盖）②新控制器的会话绑定（_session_override 指回本进程会话；真实 root 绑定
## 由 battle_hot_reload_ui_contract 覆盖）。watcher 工厂用真实类只调小轮询间隔。
## 环境变量：STUDIO_HOT_SYNC_ROOT / STUDIO_HOT_CONTROL_DIR / STUDIO_HOT_PROJECT_ID /
## STUDIO_HOT_LEVEL_A / STUDIO_HOT_MUTATIONS / STUDIO_HOT_BASELINE。
## 输出：单行 HOT_RELOAD_PROBE_JSON <json>；全绿打印 BATTLE_HOT_RELOAD_PROBE_OK checks=N，
## 失败逐行打印 HOTRELOAD_FAIL: <原因>。退出码仅参考（headless teardown 可能崩），以标记为准。
## 运行：godot --headless --path game --script res://tools/battle_hot_reload_probe.gd（由驱动编排）

extends SceneTree

const LocalSyncScript := preload("res://scripts/studio/studio_local_sync.gd")
const SessionScript := preload("res://scripts/campaign/campaign_session.gd")
const WatcherScript := preload("res://scripts/studio/studio_live_watcher.gd")
const ControllerScript := preload("res://scripts/battle/battle_hot_reload.gd")
const ManifestScript := preload("res://scripts/studio/studio_manifest.gd")
const AdapterScript := preload("res://scripts/assets/user_asset_visual_adapter.gd")

const BATTLE_SCRIPT_PATH := "res://scripts/scenes/battle.gd"

var _server_url := ""
var _sync_root := ""
var _control := ""
var _project_id := ""
var _level_id := ""
var _mutations_path := ""
var _baseline_path := ""

var _checks := 0
var _fails: Array[String] = []
var _session: Node
var _battle: Node
var _controller: Node
var _ui: CanvasLayer
var _superseded_calls := 0

func _initialize() -> void:
	_run()

func _run() -> void:
	var report: Dictionary = await _probe()
	print("HOT_RELOAD_PROBE_JSON " + JSON.stringify(report))
	if report.is_empty() or not bool(report.get("ok", false)):
		for failure in _fails:
			print("HOTRELOAD_FAIL: " + failure)
		quit(1)
		return
	print("BATTLE_HOT_RELOAD_PROBE_OK checks=%d" % _checks)
	quit(0)

func _expect(condition: bool, message: String) -> void:
	_checks += 1
	if not condition:
		_fails.append(message)

func _probe() -> Dictionary:
	_sync_root = OS.get_environment("STUDIO_HOT_SYNC_ROOT").strip_edges()
	_control = OS.get_environment("STUDIO_HOT_CONTROL_DIR").strip_edges()
	_project_id = OS.get_environment("STUDIO_HOT_PROJECT_ID").strip_edges()
	_level_id = OS.get_environment("STUDIO_HOT_LEVEL_A").strip_edges()
	_mutations_path = OS.get_environment("STUDIO_HOT_MUTATIONS").strip_edges()
	_baseline_path = OS.get_environment("STUDIO_HOT_BASELINE").strip_edges()
	if _sync_root.is_empty() or _control.is_empty() or _project_id.is_empty() or _level_id.is_empty():
		return {"ok": false, "error": "缺少 STUDIO_HOT_* 环境变量"}

	var baseline: Dictionary = _read_json(_baseline_path)
	if baseline.is_empty():
		return {"ok": false, "error": "读取 baseline.json 失败：%s" % _baseline_path}

	# ---- 偏好：隔离 prefs（真实 [development] battle_hot_reload=true 链路） ----
	WatcherScript.preferences_path = _control.path_join("prefs.cfg")
	var prefs := ConfigFile.new()
	prefs.set_value("development", "battle_hot_reload", true)
	prefs.save(WatcherScript.preferences_path)

	# ---- live 打开战役 → 建档 → 出征（出征前快照 + attempt 挂起） ----
	var local: LocalSyncScript = LocalSyncScript.new(_sync_root)
	var live: Dictionary = local.load_project(_project_id)
	_expect(bool(live.get("ok", false)), "live 装载：%s" % str(live.get("error", "")))
	if not bool(live.get("ok", false)):
		return {"ok": false, "error": "live 装载失败"}
	_session = SessionScript.new()
	_session.configure_store_dir(_control.path_join("store_root"))
	var opened: Dictionary = _session.open_studio_campaign(live, func(source: String) -> Dictionary:
		return local.load_level(live, source))
	_expect(bool(opened.get("ok", false)), "live 打开战役：%s" % str(opened.get("error", "")))
	if not bool(opened.get("ok", false)):
		return {"ok": false, "error": "open_studio_campaign 失败"}
	var created: Dictionary = _session.create_profile("P3 热更基准队")
	_expect(bool(created.get("ok", false)), "建档：%s" % str(created.get("error", "")))
	var prepared: Dictionary = _session.prepare_battle(_level_id)
	_expect(bool(prepared.get("ok", false)), "出征 %s：%s" % [_level_id, str(prepared.get("error", ""))])
	if not bool(prepared.get("ok", false)):
		return {"ok": false, "error": "prepare_battle 失败"}
	var token0 := str(prepared.get("token", ""))
	var chapter0: Dictionary = prepared.get("chapter", {})
	_expect(not token0.is_empty() and not chapter0.is_empty(), "出征返回 token 与章节")

	# 初始化阶段 root 尚未入树：等一帧再挂节点（否则 get_tree() 为 null）。
	await process_frame

	# ---- 首个战场宿主（duck _battle_idle / campaign_token / superseded） ----
	_battle = BattleHost.new(token0)
	_battle.superseded_calls = Callable(self, "_count_superseded")
	root.add_child(_battle)
	_ui = CanvasLayer.new()
	root.add_child(_ui)

	# ---- 真实控制器（真实 watcher 工厂仅调小轮询；候选走真实 Battle.tscn 预建） ----
	_controller = ControllerScript.new()
	root.add_child(_controller)
	_controller._session_override = _session
	_controller._watcher_factory = Callable(self, "_make_watcher")
	_controller.setup(_battle, _ui)
	_expect(bool(_controller.is_active()), "控制器激活（真实 watcher 启动）")
	if not bool(_controller.is_active()):
		return {"ok": false, "error": "控制器未激活（偏好/环境/live 来源异常）"}
	var watcher: Node = _controller._watcher
	_expect(watcher != null and watcher.is_inside_tree(), "真实 watcher 挂树")
	_expect(float(watcher.poll_interval) == 0.1, "watcher 轮询间隔已调小（0.1s）")
	_battle.controller = _controller
	var diag_watcher: Node = _controller._watcher
	if diag_watcher != null:
		diag_watcher.changed.connect(func(result: Dictionary) -> void:
			print("[probe] watcher.changed status=%s reason=%s" % [str(result.get("status", "")), str(result.get("reason", "")).substr(0, 100)]))
		diag_watcher.health.connect(func(healthy: bool, message: String) -> void:
			print("[probe] watcher.health healthy=%s message=%s" % [str(healthy), message.substr(0, 100)]))

	_write_json(_control.path_join("godot_ready"), {"token0": token0, "watcher_active": true})

	# ================= 阶段 1：地形 + 敌位 + 同 ID 新图 =================
	var go1: Dictionary = await _wait_marker("go1", 120000)
	_expect(not go1.is_empty(), "等待 go1 标记")
	var mutation1: Dictionary = _read_json(_mutations_path).get("v1", {})
	_expect(not mutation1.is_empty(), "读取 v1 变更描述")
	var latest1: Dictionary = await _wait_reload(_controller, 30000)
	_expect(String(latest1.get("status", "")) == "reload", "watcher 汇报 reload（得到 %s）" % str(latest1.get("status", "")))
	_expect(String(latest1.get("fingerprint", "")) != String(_controller._applied_fingerprint), "reload 指纹异于基线")
	var chapter0_map_row: Array = (chapter0.get("map", []) as Array)[3]
	var old_enemy_x := _chapter_enemy_x(chapter0)

	var apply1: Dictionary = await _controller.apply_candidate(_latest_of(_controller, latest1))
	_expect(bool(apply1.get("ok", false)), "apply #1 成功：%s" % str(apply1.get("error", "")))
	if not bool(apply1.get("ok", false)):
		return {"ok": false, "error": "apply #1 失败"}
	var args1: Dictionary = _scene_args()
	var token1 := String(args1.get("campaign_token", ""))
	var token1_ok := not token1.is_empty() and token1 != token0
	_expect(token1_ok, "apply #1 换新 token（token0=%s token1=%s）" % [token0, token1])
	_expect(String(args1.get("campaign_level_id", "")) == _level_id, "apply #1 关卡不变")
	_expect(bool(args1.get("hot_reload", false)), "交接参数带 hot_reload 标记")
	_expect(String(args1.get("save_notice", "")).contains("第 1 回合"), "交接提示明示从第 1 回合继续")

	# ---- 换场断言：真实 Battle.tscn 候选换入，旧宿主释放，进程不变 ----
	var candidate1: Node = current_scene
	_expect(candidate1 != null and _script_path(candidate1) == BATTLE_SCRIPT_PATH, "current_scene 换入真实 battle.gd 实例（得到 %s）" % _script_path(candidate1))
	_expect(not is_instance_valid(_battle), "旧战场宿主已释放")
	_expect(_superseded_calls == 1, "旧局 superseded 标记恰好一次（实际 %d）" % _superseded_calls)
	_expect(String(candidate1.campaign_token()) == token1, "新战场携带新 token")
	# 交接段以 shutdown + queue_free 退役旧控制器（生产路径），swapping 标志随实例一起消亡：
	# 等数帧让 queue_free 落地，验证退役事实而非对已释放实例二次调用。
	for _retire_i: int in range(6):
		await process_frame
	_expect(not is_instance_valid(_controller), "阶段1控制器随交接退役（queue_free 生效）")

	# ---- 新章内容断言 ----
	var chapter1: Dictionary = args1.get("chapter", {})
	var map_row1: Array = (chapter1.get("map", []) as Array)[3]
	_expect(String(map_row1[int(mutation1.get("forest_x", 1))]) == "forest", "新章森林移到 (%d,3)" % int(mutation1.get("forest_x", 1)))
	_expect(String(map_row1[int(mutation1.get("forest_from_x", 2))]) == "plain", "旧森林格回平地")
	_expect(String(chapter0_map_row[int(mutation1.get("forest_from_x", 2))]) == "forest", "旧章该格确为森林（对照）")
	_expect(_chapter_enemy_x(chapter1) == int(mutation1.get("enemy_x", 3)), "新章敌位 x=%d（得到 %d）" % [int(mutation1.get("enemy_x", 3)), _chapter_enemy_x(chapter1)])
	_expect(old_enemy_x != int(mutation1.get("enemy_x", 3)), "旧章敌位不同（对照 x=%d）" % old_enemy_x)
	var descriptor1: Dictionary = (chapter1.get("user_assets", {}) as Dictionary).get("a.exclusive", {})
	_expect(String(descriptor1.get("sha256", "")) == String(mutation1.get("image_sha", "")), "同 ID 素材描述符换新 sha")
	var adapter := AdapterScript.new(
		str(chapter1.get("studio_asset_root", "")), str(chapter1.get("studio_blob_root", "")))
	var visual: Dictionary = adapter.resolve_snapshot(descriptor1.duplicate(true))
	_expect(not bool(visual.get("missing", true)), "适配器解析同 ID 新图非缺失")
	var decoded: Image = adapter._load_descriptor_image(descriptor1)
	_expect(decoded != null and decoded.get_pixel(0, 0).to_html() == "ff8000ff", "同 ID 新图由适配器解码为橙色像素")
	var blob_path := str(chapter1.get("studio_blob_root", "")).path_join("blobs").path_join(String(mutation1.get("image_sha", "")))
	if FileAccess.file_exists(blob_path):
		var blob := FileAccess.get_file_as_bytes(blob_path)
		_expect(ManifestScript.sha256_hex(blob) == String(mutation1.get("image_sha", "")), "live 新图字节与 sha 一致")
	else:
		_expect(false, "live 新图字节文件存在：%s" % blob_path)

	# ---- 旧 token 拒写/拒结算；新 token 快照在档 ----
	var state: Dictionary = _battle_state(3, &"player")
	var old_save: Dictionary = _session.save_battle_progress(token0, chapter1, state)
	_expect(not bool(old_save.get("ok", true)), "旧 token 存档被拒")
	var old_settle: Dictionary = _session.settle_battle(token0, &"win", chapter1)
	_expect(not bool(old_settle.get("ok", true)), "旧 token 结算被拒")
	# 交接后首回合自动存档（真实对局口径）：get_interrupted_battle 的章来自最近一次存档。
	var progress1: Dictionary = _session.save_battle_progress(token1, chapter1, _battle_state(1, &"player"))
	_expect(bool(progress1.get("ok", false)), "新章首回合存档成功：%s" % str(progress1.get("error", "")))
	var interrupted1: Dictionary = _session.get_interrupted_battle()
	_expect(String(interrupted1.get("token", "")) == token1, "中断快照挂新 token")
	_expect(interrupted1.has("chapter"), "中断快照带章（须先有存档）")
	_expect(_chapter_enemy_x(interrupted1.get("chapter", {})) == int(mutation1.get("enemy_x", 3)), "中断快照章为新代（敌位已更新）")
	_write_json(_control.path_join("applied1"), {"ok": bool(apply1.get("ok", false)) and token1_ok, "token": token1})

	# ================= 阶段 2：候选 → 内容损坏注入 → 拒绝保旧局 → 恢复重试 =================
	var controller2: Node = _adopt_new_controller("阶段1换场后新控制器")
	var ready_ok := controller2 != null
	if ready_ok:
		_write_json(_control.path_join("ready2"), {})
		var latest2: Dictionary = await _wait_reload(controller2, 60000)
		_expect(String(latest2.get("status", "")) == "reload", "阶段2 watcher 汇报 reload（得到 %s）" % str(latest2.get("status", "")))
		_write_json(_control.path_join("candidate2"), {"fingerprint": String(latest2.get("fingerprint", ""))})
	var go2: Dictionary = await _wait_marker("go2", 60000)
	_expect(ready_ok and not go2.is_empty(), "等待 go2 标记")
	var candidate2: Dictionary = _latest_of(controller2, {})
	if not await _wait_battle_idle_note(controller2, 30000, "阶段2首次 apply 前战斗空闲"):
		return {"ok": false, "error": "阶段2等待战斗空闲超时"}
	var apply2a: Dictionary = await controller2.apply_candidate(candidate2)
	_expect(not bool(apply2a.get("ok", true)), "内容损坏时 apply 被拒：%s" % str(apply2a.get("error", "")))
	_expect(String(apply2a.get("error", "")).contains("复核") or String(apply2a.get("error", "")).contains("校验"), "拒绝原因指向复核/校验（得到 %s）" % str(apply2a.get("error", "")))
	var keep_save: Dictionary = _session.save_battle_progress(token1, chapter1, _battle_state(3, &"player"))
	_expect(bool(keep_save.get("ok", false)), "被拒后旧局仍可存档（原局保留）：%s" % str(keep_save.get("error", "")))
	_write_json(_control.path_join("rejected2"), {"rejected": not bool(apply2a.get("ok", true)), "old_battle_saved": bool(keep_save.get("ok", false))})
	var restored2: Dictionary = await _wait_marker("restored2", 60000)
	_expect(not restored2.is_empty(), "等待 restored2 标记")
	if not await _wait_battle_idle_note(controller2, 30000, "阶段2重试 apply 前战斗空闲"):
		return {"ok": false, "error": "阶段2重试前等待战斗空闲超时"}
	var apply2b: Dictionary = await controller2.apply_candidate(_latest_of(controller2, candidate2))
	_expect(bool(apply2b.get("ok", false)), "恢复后重试 apply 成功：%s" % str(apply2b.get("error", "")))
	var args2: Dictionary = _scene_args()
	var token2 := String(args2.get("campaign_token", ""))
	var token2_ok := not token2.is_empty() and token2 != token1
	_expect(token2_ok, "重试 apply 换新 token（token1=%s token2=%s）" % [token1, token2])
	var candidate2_node: Node = current_scene
	_expect(candidate2_node != null and _script_path(candidate2_node) == BATTLE_SCRIPT_PATH, "阶段2换入真实 battle.gd 实例（得到 %s）" % _script_path(candidate2_node))
	_write_json(_control.path_join("applied2"), {"ok": bool(apply2b.get("ok", false)) and token2_ok, "token": token2})

	# ================= 阶段 3：连改 20 次 → 去抖汇流 → 应用 → 结算 =================
	var controller3: Node = _adopt_new_controller("阶段2换场后新控制器")
	var ready3_ok := controller3 != null
	if ready3_ok:
		_write_json(_control.path_join("ready3"), {})
	var go3: Dictionary = await _wait_marker("go3", 120000)
	_expect(ready3_ok and not go3.is_empty(), "等待 go3 标记")
	var mutation3: Dictionary = _read_json(_mutations_path).get("v3", {})
	_expect(not mutation3.is_empty() and int(mutation3.get("count", 0)) == 20, "读取 v3 变更描述（20 连改）")
	var latest3: Dictionary = await _wait_reload(controller3, 90000)
	_expect(String(latest3.get("status", "")) == "reload", "20 连改后 watcher 汇报 reload（得到 %s）" % str(latest3.get("status", "")))
	_prompt_bound(controller3, "20 连改后弹窗层至多一个")
	if not await _wait_battle_idle_note(controller3, 30000, "阶段3 apply 前战斗空闲"):
		return {"ok": false, "error": "阶段3等待战斗空闲超时"}
	var apply3: Dictionary = await controller3.apply_candidate(_latest_of(controller3, latest3))
	_expect(bool(apply3.get("ok", false)), "20 连改后 apply 成功：%s" % str(apply3.get("error", "")))
	var args3: Dictionary = _scene_args()
	var token3 := String(args3.get("campaign_token", ""))
	var token3_ok := not token3.is_empty() and token3 != token2
	_expect(token3_ok, "apply #3 换新 token（token2=%s token3=%s）" % [token2, token3])
	var chapter3: Dictionary = args3.get("chapter", {})
	_expect(_chapter_enemy_x(chapter3) == int(mutation3.get("enemy_x", 3)), "20 连改终值敌位 x=%d（得到 %d）" % [int(mutation3.get("enemy_x", 3)), _chapter_enemy_x(chapter3)])
	_prompt_bound(controller3, "应用后弹窗层至多一个")
	var watcher3: Node = controller3._watcher if controller3 != null else null
	if watcher3 != null and is_instance_valid(watcher3):
		_expect(bool(watcher3.describe().get("watching", false)), "20 连改后 watcher 仍在监听")
		_expect(int(watcher3.describe().get("failures", -1)) == 0, "watcher 零失败计数（实际 %s）" % str(watcher3.describe().get("failures", "?")))
	_write_json(_control.path_join("applied3"), {"ok": bool(apply3.get("ok", false)) and token3_ok, "token": token3})

	# ================= 阶段 4（计划 §五第 4 点）：20 次逐次换场应用 =================
	# 与阶段 3 的「20 连改 + 去抖一次应用」互补：每次编辑后都真正换场一次。
	# 交替两代合法快照（驱动按握手逐次供代），逐次比较 token/场景/孤儿/节点/音频泄漏面。
	var mutation4: Dictionary = _read_json(_mutations_path).get("v4", {})
	var swap_count := int(mutation4.get("count", 20))
	_expect(swap_count == 20, "读取 v4 变更描述（20 次换场，得到 %d）" % swap_count)
	_write_json(_control.path_join("ready4"), {})
	var token_prev := token3
	var chapter_final: Dictionary = chapter3
	var node_count_base := -1
	var bus_count_base := AudioServer.bus_count
	var orphan_base := -1
	var players_base := -1
	for i: int in range(swap_count):
		var controller_i: Node = _adopt_new_controller("阶段4第%d代控制器" % (i + 1))
		if controller_i == null:
			return {"ok": false, "error": "阶段4第%d代控制器缺失" % (i + 1)}
		var latest_i: Dictionary = await _wait_reload(controller_i, 60000)
		_expect(String(latest_i.get("status", "")) == "reload", "阶段4第%d代 reload（得到 %s）" % [i + 1, str(latest_i.get("status", ""))])
		if not await _wait_battle_idle_note(controller_i, 30000, "阶段4第%d次 apply 前战斗空闲" % (i + 1)):
			return {"ok": false, "error": "阶段4第%d次等待战斗空闲超时" % (i + 1)}
		# 在同一空闲点统计真实在树实例，避免把开场演出临时节点算入泄漏。
		await create_timer(0.5).timeout
		var battles := 0
		var watchers := 0
		var players := 0
		for node in root.find_children("*", "Node", true, false):
			if node.get_script() == WatcherScript:
				watchers += 1
			if _script_path(node) == BATTLE_SCRIPT_PATH:
				battles += 1
			if node is AudioStreamPlayer or node is AudioStreamPlayer2D or node is AudioStreamPlayer3D:
				players += 1
		var orphans := Node.get_orphan_node_ids().size()
		print("[swap] generation=%d players=%d orphans=%d" % [i + 1, players, orphans])
		if i == 0:
			orphan_base = orphans
			players_base = players
		_expect(battles == 1 and watchers == 1, "第%d次仅一个战场和监听器，实际 %d / %d" % [i + 1, battles, watchers])
		_expect(current_scene.is_processing_input() and current_scene.is_processing_unhandled_input(), "第%d次唯一战场接收输入" % (i + 1))
		_expect(controller_i._watcher.changed.get_connections().size() == 1, "第%d次仅一条更新连接" % (i + 1))
		_expect(orphans <= orphan_base, "第%d次孤儿数 %d，基线 %d" % [i + 1, orphans, orphan_base])
		_expect(players <= players_base, "第%d次播放器数 %d，基线 %d" % [i + 1, players, players_base])
		var apply_i: Dictionary = await controller_i.apply_candidate(_latest_of(controller_i, latest_i))
		_expect(bool(apply_i.get("ok", false)), "阶段4第%d次 apply 成功：%s" % [i + 1, str(apply_i.get("error", ""))])
		if not bool(apply_i.get("ok", false)):
			return {"ok": false, "error": "阶段4第%d次 apply 失败" % (i + 1)}
		var args_i: Dictionary = _scene_args()
		var token_i := String(args_i.get("campaign_token", ""))
		_expect(not token_i.is_empty() and token_i != token_prev, "阶段4第%d次换新 token（prev=%s new=%s）" % [i + 1, token_prev, token_i])
		_expect(_script_path(current_scene) == BATTLE_SCRIPT_PATH, "阶段4第%d次换入真实 battle.gd（得到 %s）" % [i + 1, _script_path(current_scene)])
		token_prev = token_i
		chapter_final = args_i.get("chapter", {})
		_prompt_bound(controller_i, "阶段4第%d次弹窗层至多一个" % (i + 1))
		var watcher_i: Node = controller_i._watcher if controller_i != null else null
		if watcher_i != null and is_instance_valid(watcher_i):
			_expect(int(watcher_i.describe().get("failures", -1)) == 0, "阶段4第%d次 watcher 零失败（实际 %s）" % [i + 1, str(watcher_i.describe().get("failures", "?"))])
		# 换场后旧控制器退役（帧推进验证）。
		for _retire4: int in range(4):
			await process_frame
		_expect(not is_instance_valid(controller_i), "阶段4第%d次旧控制器退役" % (i + 1))
		# 泄漏面：根级控制器孤儿 / 节点总量漂移 / 音频总线数（BGM 复位属演出层，另有契约覆盖）。
		_expect(_root_controller_count() == 0, "阶段4第%d次后根级无残留控制器（实际 %d）" % [i + 1, _root_controller_count()])
		var node_count := int(Performance.get_monitor(Performance.OBJECT_NODE_COUNT))
		if node_count_base < 0:
			node_count_base = node_count
		elif node_count > node_count_base + 40:
			_expect(false, "阶段4第%d次节点数漂移（基线 %d → %d）" % [i + 1, node_count_base, node_count])
		_expect(AudioServer.bus_count == bus_count_base, "阶段4音频总线数不变（%d → %d）" % [bus_count_base, AudioServer.bus_count])
		_write_json(_control.path_join("applied4_%d" % (i + 1)), {"ok": true, "token": token_i})
	var token_final := token_prev

	# ---- 收尾：新 token 结算 win，live 视图清空 ----
	var settle: Dictionary = _session.settle_battle(token_final, &"win", chapter_final)
	_expect(bool(settle.get("ok", false)), "新 token 结算 win：%s" % str(settle.get("error", "")))
	var live_source_after: Dictionary = _session.studio_live_source()
	_expect(live_source_after.is_empty(), "结算后 live 视图清空（不再热更）")
	var post_settle_save: Dictionary = _session.save_battle_progress(token_final, chapter_final, _battle_state(1, &"player"))
	_expect(not bool(post_settle_save.get("ok", true)), "结算后旧 token 存档被拒")
	_write_json(_control.path_join("settled3"), {"ok": true})

	# ---- 关停验收：控制器/监听无孤儿，无在飞后台任务 ----
	_expect(_root_controller_count() == 0, "根级无残留控制器（实际 %d）" % _root_controller_count())
	if watcher != null and is_instance_valid(watcher):
		_expect(watcher.pending_tasks() == 0, "关停前原 watcher 无在飞后台任务")
	var final_controller: Node = _find_controller(current_scene)
	if final_controller != null:
		# 生产口径：控制器随场景退役，结算本身不会关它；惰性体现为 apply 被拒
		# （会话出征态已清 + live 视图已删，复核/预构建必失败）。
		var post_settle_apply: Dictionary = await final_controller.apply_candidate({"status": "reload"})
		_expect(not bool(post_settle_apply.get("ok", true)), "结算后末代控制器惰性（apply 被拒：%s）" % str(post_settle_apply.get("error", "?")))
	# 阶段1控制器已随 _commit_handoff 退役（shutdown + queue_free，由生产代码执行）：
	# 这里验证退役事实，而非对已释放实例二次 shutdown（旧写法触发收尾 SIGABRT）。
	_expect(not is_instance_valid(_controller), "阶段1控制器已随交接退役（释放）")

	# 临时会话先归还 studio 全局上下文（CampaignConfigScript / GameContentContext 的
	# 全局回调），再释放节点：直接 free 会让引擎收尾锁已析构的 mutex（P0 同类退出崩溃）。
	if _session != null and is_instance_valid(_session) and _session.has_method("leave_studio_campaign"):
		_session.leave_studio_campaign()
	_session.free()
	return {"ok": _fails.is_empty(), "checks": _checks, "token0": token0, "token_final": token_final}

# ============================================================
# 控制器收养与替身注入
# ============================================================

## 换场后收养新控制器：真实 battle.gd 在 _ready 里已建好控制器（绑 root 会话，惰性），
## 重新 setup 指回本进程会话 + 快速真实 watcher，后续阶段经它继续 apply。
func _adopt_new_controller(label: String) -> Node:
	var controller: Node = _find_controller(current_scene)
	_expect(controller != null, "%s存在于换入战场" % label)
	if controller == null:
		return null
	var battle_host: Node = controller._battle
	var ui_host: CanvasLayer = controller._ui
	controller.shutdown()
	controller._session_override = _session
	controller._watcher_factory = Callable(self, "_make_watcher")
	controller.setup(battle_host, ui_host)
	_expect(bool(controller.is_active()), "%s收养后激活" % label)
	if not bool(controller.is_active()):
		return null
	return controller

func _find_controller(scene: Node) -> Node:
	if scene == null or not is_instance_valid(scene):
		return null
	var found: Variant = scene.find_child("BattleHotReload", true, false)
	if found is Node:
		return found
	return null

func _make_watcher(_applied: Dictionary) -> Node:
	var watcher: Node = WatcherScript.new()
	watcher.poll_interval = 0.1
	watcher.settle_delay = 0.2
	return watcher

func _count_superseded() -> void:
	_superseded_calls += 1

func _latest_of(controller: Node, fallback: Dictionary) -> Dictionary:
	if controller == null:
		return fallback
	var latest: Variant = controller.get("_latest")
	if latest is Dictionary and not (latest as Dictionary).is_empty():
		return latest
	return fallback

## 等待控制器收到 reload 候选（容忍瞬时 unavailable：重建窗口只算等待）。
func _wait_reload(controller: Node, timeout_ms: int) -> Dictionary:
	var started := Time.get_ticks_msec()
	var deadline := started + timeout_ms
	var iterations := 0
	while Time.get_ticks_msec() < deadline:
		iterations += 1
		var latest: Dictionary = _latest_of(controller, {})
		if String(latest.get("status", "")) == "reload":
			print("[probe] reload arrived after %dms (%d polls)" % [Time.get_ticks_msec() - started, iterations])
			return latest
		if iterations % 1000 == 0:
			var w: Node = controller.get("_watcher") if controller != null else null
			var described: Variant = w.describe() if w != null and is_instance_valid(w) else {}
			print("[probe] still waiting reload: pending=%d latest=%s watcher=%s watch_error=%s" % [w.pending_tasks() if w != null and is_instance_valid(w) else -1, str(latest).substr(0, 120), str(described), str(controller.get("_watch_error"))])
		await process_frame
	print("[probe] reload TIMEOUT after %dms (%d polls)" % [Time.get_ticks_msec() - started, iterations])
	return {}

func _wait_marker(name: String, timeout_ms: int) -> Dictionary:
	var path := _control.path_join(name)
	var started := Time.get_ticks_msec()
	var deadline := started + timeout_ms
	var iterations := 0
	while Time.get_ticks_msec() < deadline:
		iterations += 1
		if FileAccess.file_exists(path):
			var payload: Dictionary = _read_json(path)
			if not payload.is_empty():
				print("[probe] marker %s arrived after %dms (%d polls)" % [name, Time.get_ticks_msec() - started, iterations])
				return payload
		await process_frame
	print("[probe] marker %s TIMEOUT after %dms (%d polls)" % [name, Time.get_ticks_msec() - started, iterations])
	return {}

func _scene_args() -> Dictionary:
	var args_node: Node = root.get_node_or_null("SceneArgs")
	_expect(args_node != null, "SceneArgs autoload 可达")
	if args_node == null:
		return {}
	return args_node.battle_args

func _script_path(node: Node) -> String:
	if node == null or not is_instance_valid(node):
		return "<null>"
	var script_value: Variant = node.get_script()
	if script_value is Script:
		return String((script_value as Script).resource_path)
	return "<no-script>"

func _prompt_bound(controller: Node, label: String) -> void:
	var scene: Node = current_scene
	if scene == null or not is_instance_valid(scene):
		return
	var prompts: int = 0
	for child in scene.get_children():
		prompts += _count_named(child, "BattleHotReloadPrompt")
	_expect(prompts <= 1, "%s（实际 %d）" % [label, prompts])

func _count_named(node: Node, node_name: String) -> int:
	if node == null or not is_instance_valid(node):
		return 0
	var count := 1 if String(node.name) == node_name else 0
	for child in node.get_children():
		count += _count_named(child, node_name)
	return count

func _root_controller_count() -> int:
	var count := 0
	for child in root.get_children():
		if child is Node and String(child.name).begins_with("BattleHotReload"):
			count += 1
	return count

func _battle_state(turn: int, phase: StringName) -> Dictionary:
	return {
		"turn_number": turn,
		"phase": phase,
		"hosting": false,
		"prefs": {},
		"result": &"",
	}

func _chapter_enemy_x(chapter: Dictionary) -> int:
	var units: Array = chapter.get("enemyUnits", [])
	if units.is_empty() or not (units[0] is Dictionary):
		return -1
	var unit: Dictionary = units[0]
	# 装载后的章内单位用 position: Vector2i（存档编解码后可能是 {x,y} 字典），裸 x/y 键是归档 JSON 口径。
	var pos: Variant = unit.get("position", null)
	if pos is Vector2i:
		return (pos as Vector2i).x
	if pos is Dictionary:
		return int((pos as Dictionary).get("x", -1))
	return int(unit.get("x", -1))

func _chapter_enemy_dict(chapter: Dictionary) -> Dictionary:
	var units: Array = chapter.get("enemyUnits", [])
	if units.is_empty() or not (units[0] is Dictionary):
		return {}
	return units[0]

## 等战斗回到玩家空闲（应用门禁的前置条件）：真实对局里用户在弹窗点「应用」
## 时战斗早已空闲；纯磁盘夹具编辑是即时的，探针必须显式等演出结束。
func _wait_battle_idle_note(controller: Node, timeout_ms: int, label: String) -> bool:
	var start := Time.get_ticks_msec()
	while Time.get_ticks_msec() - start < timeout_ms:
		if controller == null or not is_instance_valid(controller):
			return false
		if controller.has_method("_battle_idle") and controller._battle_idle():
			return true
		await create_timer(0.1).timeout
	_expect(false, "%s（超时 %dms）" % [label, timeout_ms])
	return false

func _write_json(path: String, value: Variant) -> void:
	# 原子写：驱动按 100ms 轮询 file_exists，先建临时文件再改名避免读到空文件。
	var tmp := "%s.tmp" % path
	var handle := FileAccess.open(tmp, FileAccess.WRITE)
	if handle == null:
		_fails.append("写 JSON 失败：%s" % path)
		return
	handle.store_string(JSON.stringify(value, "\t"))
	handle.close()
	DirAccess.rename_absolute(tmp, path)

func _read_json(path: String) -> Dictionary:
	if not FileAccess.file_exists(path):
		return {}
	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(path))
	if parsed is Dictionary:
		return parsed
	return {}

## 首个战场宿主替身：duck battle_hot_reload 的宿主面（campaign_token / idle / superseded），
## _exit_tree 镜像真实 battle.gd：释放时关停所属控制器。
class BattleHost:
	extends Node
	var token := ""
	var controller: Node = null
	var superseded_calls: Callable = Callable()
	var mode := 0
	var _battle_ended := false

	func _init(p_token: String = "") -> void:
		token = p_token

	func campaign_token() -> String:
		return token

	func mark_hot_reload_superseded() -> void:
		if superseded_calls.is_valid():
			superseded_calls.call()

	func _exit_tree() -> void:
		if controller != null and is_instance_valid(controller):
			controller.shutdown()
