## tests/battle_hot_reload_ui_contract.gd — 战场内容热重载 P2 提示 + P3 预建交接契约
##
## 覆盖 battle_hot_reload.gd（控制器）与 P3 预建交接链路：
##   1) 装配：live 来源/会话面缺一 → 惰性；具备 → 挂角标与监听（替身注入，不碰真实 watcher）。
##   2) P2 提示状态机：空闲弹窗、连发去抖不叠窗、忙时排队、稍后→角标、同指纹不自动重弹、
##      none 回退撤角标、reenter 信息框（无应用按钮）、unavailable 状态文案。
##   3) P3 apply_candidate 事务（替身候选）：令牌校验 → 复核（refresh/none）→ prepare →
##      battle_args 校验 →【预建候选】→ commit → 原地换入已就绪实例（current_scene 交接，
##      不再走 change_scene_to_file）；预建失败/提交失败/校验失败各分支保留旧局；可重试。
##   4) P3 真实候选（默认路径实例化 Battle.tscn）：commit 发生在预建完成之后（提交时刻
##      候选已挂树、存档休眠、未开局）；提交失败候选释放、旧局保留；成功后真实战场开局一次。
##   5) 监听偏好开关：战场内随时切，关闭即收提示，重开恢复。
##   6) BattleSave.retired/dormant 停写回；campaign_battle_bridge 参数组装；源文件可解析。
## 替身（FakeBattle/FakeWatcher/FakeSession/FakeCandidate）；真实组只实例化真实 Battle.tscn，
## 不依赖队友的 watcher/diff 文件与真实档案。
extends SceneTree

const Controller := preload("res://scripts/battle/battle_hot_reload.gd")
const Bridge := preload("res://scripts/battle/campaign_battle_bridge.gd")
const BattlefieldLoaderScript = preload("res://scripts/core/battlefield_loader.gd")
## battle_save.gd 引用 GameSession autoload：--script 模式下顶层 preload 先于
## autoload 注册，须运行期懒加载（battle.gd 也只在运行期经场景加载它）。
var BattleSaveScript: GDScript

var failures := 0
var checks := 0
var save_commits := 0
## 工厂创建的候选实例登记（含替身与真实），teardown 统一释放。
var made_candidates: Array = []
## 替身会话/未入树监听器统一登记，结束时释放（避免 ObjectDB 泄漏告警）。
var _extras: Array = []


## --- 替身 ---------------------------------------------------------------


class FakeBattle extends Node:
	var mode := 0
	var _battle_ended := false
	var turn_director: Node = null
	var turn: Node = null
	var token := "tok-1"
	var superseded := false
	## 事件带外记录：战场本体在交接后释放，断言只能读这个数组。
	var events: Array = []

	func campaign_token() -> String:
		return token

	func mark_hot_reload_superseded() -> void:
		superseded = true
		events.append("superseded")


class FakeWatcher extends Node:
	signal changed(result: Dictionary)
	var started_applied: Dictionary = {}
	var stop_count := 0

	func start(applied: Dictionary) -> Dictionary:
		started_applied = applied
		return {"ok": true}

	func stop() -> void:
		stop_count += 1

	func push(result: Dictionary) -> void:
		changed.emit(result)


## 会话替身：记录事务调用；commit_probe 在提交时刻探查候选状态（证明预建先于提交）。
class FakeSession extends Node:
	var live_source: Dictionary = {"level_id": "lvl-a", "root": "/tmp/live-a"}
	var prepare_calls: Array = []
	var prepare_result: Dictionary = {}
	var commit_calls: Array = []
	var commit_result: Dictionary = {}
	var commit_probe: Callable = Callable()
	var commit_probe_result: Dictionary = {}

	func studio_live_source() -> Dictionary:
		return live_source

	func prepare_live_reload(token: String, candidate: Dictionary) -> Dictionary:
		prepare_calls.append({"token": token, "candidate": candidate.duplicate(true)})
		if not prepare_result.is_empty():
			return prepare_result
		return {"ok": true, "token": "tok-2", "level_id": "lvl-a2", "difficulty": "hard", "chapter": _default_chapter()}

	func commit_live_reload(token: String, prepared: Dictionary) -> Dictionary:
		commit_calls.append({"token": token, "prepared": prepared.duplicate(true)})
		if commit_probe.is_valid():
			commit_probe_result = commit_probe.call()
		if commit_result.is_empty():
			return {"ok": true}
		return commit_result

	static func _default_chapter() -> Dictionary:
		return {
			"id": "lvl-a2",
			"width": 8,
			"height": 6,
			"map": [[0, 1, 0], [0, 1, 0], [0, 0, 0]],
			"playerUnits": [{"id": "p1"}],
			"enemyUnits": [{"id": "e1"}],
		}


class FakeSessionMissingPrepare extends Node:
	func studio_live_source() -> Dictionary:
		return {"level_id": "lvl-a", "root": "/tmp/live-a"}


## 候选战场替身：_ready 同步发 prebuilt_ready/failed（校验控制器先连接后 add_child）。
## silent=true 两者都不发（超时兜底路径）。
class FakeCandidate extends Node2D:
	signal prebuilt_ready
	signal prebuilt_failed(reason: String)
	var prebuilt_args: Dictionary = {}
	var started := false
	var start_calls := 0
	var fail := false
	var silent := false

	func prepare_prebuilt(args: Dictionary) -> void:
		prebuilt_args = args

	func _ready() -> void:
		if silent:
			return
		if fail:
			prebuilt_failed.emit("装配失败（测试注入）")
		else:
			prebuilt_ready.emit()

	func start_prebuilt() -> void:
		start_calls += 1
		started = true


static func _chapter() -> Dictionary:
	return {
		"id": "lvl-a2",
		"width": 8,
		"height": 6,
		"map": [[0, 1, 0], [0, 1, 0], [0, 0, 0]],
		"playerUnits": [{"id": "p1"}],
		"enemyUnits": [{"id": "e1"}],
	}


## --- 基础设施 -----------------------------------------------------------


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	checks += 1
	if not condition:
		failures += 1
		push_error(message)
		assert(condition, message)


func _wait(seconds: float) -> void:
	await create_timer(seconds).timeout


## 生成一个挂到树上的控制器（替身注入）。watcher=null 表示「监听端不可用」；
## candidate_factory 不传 → 默认替身候选工厂；传 Callable()（空）→ 控制器默认
## 真实路径（加载 Battle.tscn + prepare_prebuilt）。
func _make_controller(
	session: Node,
	battle: Node,
	ui: CanvasLayer,
	watcher: Node,
	recheck: Callable = Callable(),
	candidate_factory: Variant = null
) -> Node:
	var controller: Node = Controller.new()
	controller.name = "BattleHotReload"
	root.add_child(controller)
	controller._session_override = session
	controller._watcher_factory = func(_applied: Dictionary) -> Node: return watcher
	var factory: Callable
	if candidate_factory == null:
		factory = func(args: Dictionary) -> Node:
			var node: Node = FakeCandidate.new()
			node.prepare_prebuilt(args)
			made_candidates.append(node)
			return node
	else:
		factory = candidate_factory
	controller._candidate_factory = factory
	controller._prebuild_timeout = 0.6
	if recheck.is_valid():
		controller._recheck_fn = recheck
	controller.setup(battle, ui)
	if session != null:
		_extras.append(session)
	if watcher != null and watcher.get_parent() == null:
		# 会话面缺失等早退路径：watcher 未被控制器收养，由测试负责释放。
		_extras.append(watcher)
	return controller


## 新建一对战斗替身 + UI 层（返回 {battle, ui}，均已挂树）。
func _make_stage() -> Dictionary:
	var battle: Node = FakeBattle.new()
	root.add_child(battle)
	var ui := CanvasLayer.new()
	root.add_child(ui)
	return {"battle": battle, "ui": ui}


## controller/battle 可能在交接后已被释放：入参与局部一律 Variant，先验存活再操作。
func _teardown(stage: Dictionary, controller: Variant) -> void:
	if controller != null and is_instance_valid(controller):
		controller.shutdown()
		controller.queue_free()
	var ui: CanvasLayer = stage.get("ui")
	if ui != null and is_instance_valid(ui):
		ui.queue_free()
	var battle: Variant = stage.get("battle")
	if battle != null and is_instance_valid(battle):
		battle.queue_free()
	# 交接成为现役的候选（替身或真实战场）由 teardown 负责释放。
	var current: Variant = current_scene
	if current != null and is_instance_valid(current):
		current.queue_free()
		current_scene = null
	_scene_args().battle_args = {}
	for node_value in made_candidates:
		var node: Variant = node_value
		# 先验存活：freed 实例参与 `is` 运算会直接报错。
		if is_instance_valid(node) and node != current:
			node.queue_free()
	made_candidates.clear()
	await process_frame
	await process_frame


func _scene_args() -> Node:
	return root.get_node("SceneArgs")


func _prompt(ui: CanvasLayer) -> Node:
	return ui.get_node_or_null("BattleHotReloadPrompt")


func _frame_child(prompt: Node, child_name: String) -> Node:
	if prompt == null:
		return null
	# SrpgFrame 的内容槽是多层容器，节点名固定但路径不固定 → 递归按名查找。
	return prompt.find_child(child_name, true, false)


func _match_recheck(fingerprint: String) -> Callable:
	return func(_applied: Dictionary) -> Dictionary:
		return {"status": "reload", "fingerprint": fingerprint}


## 在 root 下查找处于预建态的候选战场（真实组默认路径用）。
func _find_prebuilt_candidate() -> Node:
	for child in root.get_children():
		if child is Node and child.get("_prebuilt_mode") == true:
			return child
	return null


## 提交时刻的候选状态探查（预建先于提交的核心证据）。
func _candidate_probe() -> Dictionary:
	var node: Variant = made_candidates.back() if made_candidates.size() > 0 else null
	if node == null:
		node = _find_prebuilt_candidate()
	if node == null or not is_instance_valid(node):
		return {"attached": false}
	var save_obj: Variant = node.get("_save")
	var dormant := true
	if save_obj is Object:
		dormant = (save_obj as Object).get("dormant") != false
	return {
		"attached": node.get_parent() != null,
		"prebuilt": node.get("_prebuilt_mode") == true,
		"dormant": dormant,
		"started": node.get("_prebuilt_started") == true,
		"visible": (node.visible if node is CanvasItem else true),
	}


## 等待真实候选开局：battle_ready 信号（或 mode==IDLE 的兜底口径）。
func _await_battle_ready(node: Node, budget: float) -> bool:
	var flag := {"v": false}
	if node.has_signal("battle_ready"):
		node.battle_ready.connect(func() -> void: flag["v"] = true, CONNECT_ONE_SHOT)
	var start_ms := Time.get_ticks_msec()
	while Time.get_ticks_msec() - start_ms < int(budget * 1000.0):
		if bool(flag["v"]):
			return true
		if not is_instance_valid(node):
			return false
		var mode_v: Variant = node.get("mode")
		if node.get("_prebuilt_started") == true and mode_v is int and int(mode_v) == 0:
			return true
		await process_frame
	return bool(flag["v"])


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------

func _run() -> void:
	await _group_activation()
	await _group_prompt_state_machine()
	await _group_apply_transaction()
	await _group_apply_failure_modes()
	await _group_real_prebuild()
	await _group_pref_toggle()
	await _group_save_and_bridge()
	_group_script_parse()
	for extra in _extras:
		if is_instance_valid(extra):
			(extra as Node).free()

	if failures == 0:
		print("BATTLE_HOT_RELOAD_UI_CONTRACT_OK checks=%d" % checks)
	quit(0 if failures == 0 else 1)


# ---------------------------------------------------------------------------
# 分组 1：装配与惰性
# ---------------------------------------------------------------------------

func _group_activation() -> void:
	# T01 具备完整会话面 + live 来源 → 激活：角标容器、状态文案、watcher 启动参数。
	var stage := _make_stage()
	var session: Node = FakeSession.new()
	var watcher: Node = FakeWatcher.new()
	var controller := _make_controller(session, stage["battle"], stage["ui"], watcher)
	_expect(controller.is_active(), "T01 live 来源 + 完整会话面 → 应激活控制器")
	var corner: Node = (stage["ui"] as CanvasLayer).get_node_or_null("BattleHotReloadCorner")
	_expect(corner != null, "T01 激活后应创建角标容器 BattleHotReloadCorner")
	var status_label: Node = corner.get_node_or_null("BattleHotReloadStatus") if corner != null else null
	_expect(status_label is Label and String((status_label as Label).text).begins_with("监听中 · lvl-a"),
		"T01 状态角标应显示 监听中 · lvl-a")
	var badge: Node = corner.get_node_or_null("BattleHotReloadBadge") if corner != null else null
	_expect(badge is Button and not (badge as Button).visible, "T01 无变化时角标按钮应隐藏")
	_expect((watcher as FakeWatcher).started_applied.get("level_id", "") == "lvl-a",
		"T01 watcher.start 应收到 applied（level_id=lvl-a）")
	await _teardown(stage, controller)

	# T02 监听端缺失 → 惰性。
	stage = _make_stage()
	controller = _make_controller(FakeSession.new(), stage["battle"], stage["ui"], null)
	_expect(not controller.is_active(), "T02 监听端不可用 → 不应激活")
	_expect((stage["ui"] as CanvasLayer).get_node_or_null("BattleHotReloadCorner") == null,
		"T02 未激活不应创建角标容器")
	await _teardown(stage, controller)

	# T03 会话面缺 prepare_live_reload → 惰性。
	stage = _make_stage()
	controller = _make_controller(FakeSessionMissingPrepare.new(), stage["battle"], stage["ui"], FakeWatcher.new())
	_expect(not controller.is_active(), "T03 会话缺少热更新事务接口 → 不应激活")
	await _teardown(stage, controller)

	# T04 live 来源为空 → 惰性。
	stage = _make_stage()
	var empty_session: Node = FakeSession.new()
	empty_session.live_source = {}
	controller = _make_controller(empty_session, stage["battle"], stage["ui"], FakeWatcher.new())
	_expect(not controller.is_active(), "T04 studio_live_source 为空 → 不应激活")
	await _teardown(stage, controller)

	# T05 未注入替身会话 → 走 root 的真实 CampaignSession（测试进程无 live 出征）→ 惰性。
	stage = _make_stage()
	controller = _make_controller(null, stage["battle"], stage["ui"], FakeWatcher.new())
	_expect(not controller.is_active(),
		"T05 测试进程内真实 CampaignSession 无 live 出征 → 不应激活（接口缺失或来源为空均为惰性口径）")
	await _teardown(stage, controller)


# ---------------------------------------------------------------------------
# 分组 2：P2 提示状态机
# ---------------------------------------------------------------------------

func _group_prompt_state_machine() -> void:
	var stage := _make_stage()
	var watcher: Node = FakeWatcher.new()
	var controller := _make_controller(FakeSession.new(), stage["battle"], stage["ui"], watcher)
	var ui: CanvasLayer = stage["ui"]
	var battle: Node = stage["battle"]

	# T06 空闲时收到 reload 变化 → 自动弹窗，焦点在「应用」。
	(watcher as FakeWatcher).push({"status": "reload", "fingerprint": "fp-1", "reason": "敌方站位调整"})
	await _wait(0.5)
	var prompt := _prompt(ui)
	_expect(prompt != null, "T06 空闲 + reload 变化 → 应弹出提示窗")
	_expect(_frame_child(prompt, "BattleHotReloadApply") is Button, "T06 reload 弹窗应含应用按钮")
	_expect(_frame_child(prompt, "BattleHotReloadDefer") is Button, "T06 reload 弹窗应含稍后按钮")
	_expect(_frame_child(prompt, "BattleHotReloadBody") is Label,
		"T06 弹窗应含重开本关说明文案")
	var focus := root.gui_get_focus_owner()
	_expect(focus != null and focus.name == "BattleHotReloadApply", "T06 弹窗焦点应在应用按钮上")

	# T07 连发变化去抖：单实例弹窗，摘要原地刷新为最新 reason。
	for i in range(10):
		(watcher as FakeWatcher).push({"status": "reload", "fingerprint": "fp-1-%d" % (i + 2), "reason": "第%d批修订" % (i + 2)})
	await _wait(0.5)
	var prompts := 0
	for child in ui.get_children():
		if child.name == "BattleHotReloadPrompt":
			prompts += 1
	_expect(prompts == 1, "T07 连发变化不得叠窗（实弹 %d 个）" % prompts)
	var summary := _frame_child(_prompt(ui), "BattleHotReloadSummary")
	_expect(summary is Label and String((summary as Label).text).contains("第11批修订"),
		"T07 弹窗摘要应刷新为最新变化（第11批修订）")

	# T08 稍后 → 关窗、角标常驻。
	(_frame_child(_prompt(ui), "BattleHotReloadDefer") as Button).emit_signal("pressed")
	await process_frame
	await process_frame
	_expect(_prompt(ui) == null, "T08 稍后应关闭提示窗")
	var corner: Node = ui.get_node_or_null("BattleHotReloadCorner")
	var badge: Button = corner.get_node_or_null("BattleHotReloadBadge") if corner != null else null
	_expect(badge != null and badge.visible, "T08 稍后后更新角标应常驻显示")

	# T09 同指纹不再自动弹；角标仍可手动重开。
	(watcher as FakeWatcher).push({"status": "reload", "fingerprint": "fp-1-11", "reason": "重复推送"})
	await _wait(0.6)
	_expect(_prompt(ui) == null, "T09 已稍后的同指纹变化不应再自动弹窗")
	badge.emit_signal("pressed")
	await process_frame
	_expect(_prompt(ui) != null, "T09 点击角标应重开提示窗")
	(_frame_child(_prompt(ui), "BattleHotReloadDefer") as Button).emit_signal("pressed")
	await process_frame
	await process_frame

	# T10 忙时排队：单位选中（非 IDLE）期间收到变化不弹；回到空闲后自动弹。
	battle.set("mode", 1)
	(watcher as FakeWatcher).push({"status": "reload", "fingerprint": "fp-2", "reason": "忙时变化"})
	await _wait(0.6)
	_expect(_prompt(ui) == null, "T10 战斗忙（单位选中）时不应弹窗")
	battle.set("mode", 0)
	await _wait(0.6)
	_expect(_prompt(ui) != null, "T10 回到玩家空闲后应自动弹出排队中的变化")
	(_frame_child(_prompt(ui), "BattleHotReloadDefer") as Button).emit_signal("pressed")
	await process_frame
	await process_frame

	# T11 none：内容改回原样 → 撤角标关窗。
	(watcher as FakeWatcher).push({"status": "none", "fingerprint": "fp-0"})
	await _wait(0.5)
	_expect(_prompt(ui) == null, "T11 none 应关闭提示窗")
	badge = ui.get_node_or_null("BattleHotReloadCorner/BattleHotReloadBadge")
	_expect(badge == null or not badge.visible, "T11 none 应撤销更新角标")

	# T12 reenter：信息框，无应用按钮。
	(watcher as FakeWatcher).push({"status": "reenter", "fingerprint": "fp-3", "reason": "战役结构变化"})
	await _wait(0.5)
	prompt = _prompt(ui)
	_expect(prompt != null, "T12 reenter 应弹出信息框")
	_expect(_frame_child(prompt, "BattleHotReloadAck") is Button, "T12 reenter 应只提供知道了按钮")
	_expect(_frame_child(prompt, "BattleHotReloadApply") == null, "T12 reenter 不应提供应用按钮")
	(_frame_child(prompt, "BattleHotReloadAck") as Button).emit_signal("pressed")
	await process_frame
	await process_frame

	# T13 unavailable：状态文案，不打扰游玩。
	(watcher as FakeWatcher).push({"status": "unavailable", "fingerprint": ""})
	await _wait(0.4)
	var status: Label = ui.get_node_or_null("BattleHotReloadCorner/BattleHotReloadStatus")
	_expect(status != null and status.text == "监听异常 · 重试中", "T13 unavailable 应切换状态文案为监听异常")
	_expect(_prompt(ui) == null, "T13 unavailable 不应弹窗打扰游玩")

	# T14 shutdown：收 UI、停监听。
	(controller as Node).shutdown()
	var stop_count: int = (watcher as FakeWatcher).stop_count
	_expect(stop_count >= 1, "T14 shutdown 应停止 watcher（stop 调用 %d 次）" % stop_count)
	_expect(not controller.is_active(), "T14 shutdown 后控制器应失活")
	await _wait(0.1)
	_expect(_prompt(ui) == null and ui.get_node_or_null("BattleHotReloadCorner") == null,
		"T14 shutdown 应收起全部提示 UI")
	await _teardown(stage, controller)


# ---------------------------------------------------------------------------
# 分组 3：P3 应用事务（替身候选成功路径）
# ---------------------------------------------------------------------------

func _group_apply_transaction() -> void:
	# T15 成功路径：复核一致 → prepare → 校验 →【预建候选（先于 commit）】→ commit →
	#    原地换入已就绪候选（current_scene），旧战场按帧释放，候选 start_prebuilt 接管。
	var stage := _make_stage()
	var session: Node = FakeSession.new()
	var watcher: Node = FakeWatcher.new()
	var candidate := {"status": "reload", "fingerprint": "fp-A", "reason": "敌方站位调整"}
	var controller := _make_controller(session, stage["battle"], stage["ui"], watcher, _match_recheck("fp-A"))
	(session as FakeSession).commit_probe = _candidate_probe
	# 战场本体会被交接释放，superseded 证据走带外事件数组（先取引用）。
	var battle_events: Array = (stage["battle"] as FakeBattle).events
	(watcher as FakeWatcher).push(candidate)
	await _wait(0.5)
	_expect(_prompt(stage["ui"]) != null, "T15 应用前提示窗应已弹出")
	var res: Dictionary = await controller.apply_candidate(candidate)
	_expect(bool(res.get("ok", false)), "T15 apply 应成功（错误：%s）" % String(res.get("error", "")))
	_expect((session as FakeSession).prepare_calls.size() == 1,
		"T15 prepare_live_reload 应恰好调用一次")
	_expect(String((session as FakeSession).prepare_calls[0].get("token", "")) == "tok-1",
		"T15 prepare 应携带当前出征令牌 tok-1")
	_expect((session as FakeSession).commit_calls.size() == 1, "T15 commit_live_reload 应恰好调用一次")
	# 预建先于提交的核心证据：commit 发生时候选已挂树、休眠、未开局。
	var probe: Dictionary = (session as FakeSession).commit_probe_result
	_expect(bool(probe.get("attached", false)),
		"T15 commit 发生时候选应已完成预建并挂树（预建先于提交）")
	_expect(bool(probe.get("dormant", false)),
		"T15 commit 时候选存档应处于休眠（不写回，提交失败可无损放弃）")
	_expect(not bool(probe.get("started", false)),
		"T15 commit 时候选尚未开局（start_prebuilt 未调用）")
	# 战场本体会被交接释放，superseded 证据走带外事件数组（引用已提前取得）。
	_expect(battle_events.has("superseded"), "T15 旧战场应被标记 superseded（停写回）")
	var args: Dictionary = _scene_args().battle_args
	_expect(String(args.get("campaign_token", "")) == "tok-2", "T15 SceneArgs 应携带新令牌 tok-2")
	_expect(String(args.get("campaign_level_id", "")) == "lvl-a2", "T15 SceneArgs 应携带新关卡 lvl-a2")
	_expect(String(args.get("difficulty", "")) == "hard", "T15 SceneArgs 应携带预构建难度 hard")
	_expect(String(args.get("save_identity", "")) == "" and String(args.get("return_to", "")) == Bridge.HUB_SCENE,
		"T15 SceneArgs 应回 Hub 且不带独立存档身份")
	_expect(String(args.get("save_notice", "")) != "" and bool(args.get("hot_reload", false)),
		"T15 热重载交接应带 save_notice 与 hot_reload 标记")
	# 原地换入：current_scene 指向已就绪候选，旧战场已释放。
	var new_candidate: Node = made_candidates.back() if made_candidates.size() > 0 else null
	_expect(new_candidate != null, "T15 应预建一个候选实例")
	_expect(current_scene == new_candidate, "T15 交接后 current_scene 应为已就绪候选实例")
	_expect(bool((new_candidate as FakeCandidate).started), "T15 候选应已 start_prebuilt 正式接管")
	_expect((new_candidate as FakeCandidate).start_calls == 1, "T15 start_prebuilt 应恰好调用一次")
	_expect(new_candidate.visible, "T15 候选接管后应恢复可见")
	_expect(not is_instance_valid(stage["battle"]), "T15 交接后旧战场应已按帧释放")
	_expect(controller.is_swapping(), "T15 成功后应处于 swapping 态（拒绝二次应用）")
	_expect(_prompt(stage["ui"]) == null, "T15 应用成功应关闭提示窗")
	var res2: Dictionary = await controller.apply_candidate(candidate)
	_expect(not bool(res2.get("ok", false)), "T15 已应用后重复 apply 应被拒绝")
	_expect((new_candidate as FakeCandidate).prebuilt_args.get("campaign_token", "") == "tok-2",
		"T15 候选应收到完整 battle_args（prepare_prebuilt）")
	await _teardown(stage, controller)

	# T16 复核发现新变化 → 返回 refresh，不 prepare，弹窗原地刷新。
	stage = _make_stage()
	session = FakeSession.new()
	watcher = FakeWatcher.new()
	controller = _make_controller(session, stage["battle"], stage["ui"], watcher,
		func(_applied: Dictionary) -> Dictionary:
			return {"status": "reload", "fingerprint": "fp-B2", "reason": "新增第二批变化"}
	)
	(watcher as FakeWatcher).push({"status": "reload", "fingerprint": "fp-B", "reason": "第一批变化"})
	await _wait(0.5)
	res = await controller.apply_candidate({"status": "reload", "fingerprint": "fp-B", "reason": "第一批变化"})
	_expect(not bool(res.get("ok", false)) and bool(res.get("refresh", false)),
		"T16 复核指纹不一致应返回 refresh 失败")
	_expect((session as FakeSession).prepare_calls.is_empty(), "T16 refresh 失败不应触达 prepare")
	var summary16 := _frame_child(_prompt(stage["ui"]), "BattleHotReloadSummary")
	_expect(summary16 is Label and String((summary16 as Label).text).contains("第二批变化"),
		"T16 弹窗摘要应原地刷新为复核发现的最新变化")
	await _teardown(stage, controller)

	# T17 复核发现 none（内容改回原样）→ 撤角标关窗，不 prepare。
	stage = _make_stage()
	session = FakeSession.new()
	watcher = FakeWatcher.new()
	controller = _make_controller(session, stage["battle"], stage["ui"], watcher,
		func(_applied: Dictionary) -> Dictionary:
			return {"status": "none", "fingerprint": "fp-0"}
	)
	(watcher as FakeWatcher).push({"status": "reload", "fingerprint": "fp-C", "reason": "变化"})
	await _wait(0.5)
	res = await controller.apply_candidate({"status": "reload", "fingerprint": "fp-C"})
	_expect(not bool(res.get("ok", false)) and bool(res.get("refresh", false)),
		"T17 复核 none 应返回 refresh 失败")
	_expect((session as FakeSession).prepare_calls.is_empty(), "T17 none 不应触达 prepare")
	await _wait(0.1)
	_expect(_prompt(stage["ui"]) == null, "T17 none 应关闭提示窗")
	_expect(not (stage["ui"] as CanvasLayer).get_node("BattleHotReloadCorner/BattleHotReloadBadge").visible,
		"T17 none 应撤销角标")
	await _teardown(stage, controller)


# ---------------------------------------------------------------------------
# 分组 4：P3 失败分支（预建失败 / 提交失败 / 校验失败 / 守卫）
# ---------------------------------------------------------------------------

func _group_apply_failure_modes() -> void:
	var res: Dictionary
	# T18 commit 失败 → 候选释放、旧局原样、报错到弹窗；修复后按钮重试成功交接。
	var stage := _make_stage()
	var session: Node = FakeSession.new()
	(session as FakeSession).commit_result = {"ok": false, "error": "写入失败"}
	(session as FakeSession).commit_probe = _candidate_probe
	var watcher: Node = FakeWatcher.new()
	var controller := _make_controller(session, stage["battle"], stage["ui"], watcher, _match_recheck("fp-D"))
	# 重试成功后旧战场会被交接释放，superseded 证据走带外事件数组（先取引用）。
	var battle_events18: Array = (stage["battle"] as FakeBattle).events
	(watcher as FakeWatcher).push({"status": "reload", "fingerprint": "fp-D", "reason": "变化"})
	await _wait(0.5)
	# 走真实按钮路径：失败原因应显示到弹窗内（直调 apply_candidate 只返回错误字典）。
	(_frame_child(_prompt(stage["ui"]), "BattleHotReloadApply") as Button).emit_signal("pressed")
	await _wait(0.15)
	_expect(not battle_events18.has("superseded"), "T18 commit 失败旧战场不应标记 superseded")
	_expect(_scene_args().battle_args.is_empty(), "T18 commit 失败不应改写 SceneArgs")
	var probe18: Dictionary = (session as FakeSession).commit_probe_result
	_expect(bool(probe18.get("attached", false)),
		"T18 提交失败前候选应已预建完成（预建仍先于提交）")
	_expect(made_candidates.size() == 1, "T18 预建应已创建候选（1 个）")
	await process_frame
	await process_frame
	_expect(not is_instance_valid(made_candidates[0]),
		"T18 提交失败候选应被释放（不残留、不接管）")
	_expect(current_scene == null, "T18 提交失败不应换入候选（current_scene 保持空）")
	var error18 := _frame_child(_prompt(stage["ui"]), "BattleHotReloadError")
	_expect(error18 is Label and (error18 as Label).visible and String((error18 as Label).text).contains("写入失败"),
		"T18 弹窗应显示应用失败原因")
	# 事务可关闭：修复 commit 后按钮重试成功交接。
	(session as FakeSession).commit_result = {}
	(_frame_child(_prompt(stage["ui"]), "BattleHotReloadApply") as Button).emit_signal("pressed")
	await _wait(0.15)
	_expect(battle_events18.has("superseded"), "T18 commit 修复后按钮重试应成功交接")
	_expect(current_scene != null, "T18 重试成功应换入新候选")
	await _teardown(stage, controller)

	# T19 校验失败（预构建 chapter 缺敌方单位）→ 预建不发生，不 superseded，可重试。
	stage = _make_stage()
	session = FakeSession.new()
	(session as FakeSession).prepare_result = {
		"ok": true, "token": "tok-9", "level_id": "lvl-bad", "difficulty": "normal",
		"chapter": {"id": "lvl-bad", "width": 4, "height": 4, "map": [[0]], "playerUnits": [{"id": "p1"}]},
	}
	watcher = FakeWatcher.new()
	controller = _make_controller(session, stage["battle"], stage["ui"], watcher, _match_recheck("fp-E"))
	(watcher as FakeWatcher).push({"status": "reload", "fingerprint": "fp-E", "reason": "变化"})
	await _wait(0.5)
	res = await controller.apply_candidate({"status": "reload", "fingerprint": "fp-E"})
	_expect(not bool(res.get("ok", false)) and String(res.get("error", "")).contains("校验失败"),
		"T19 新战场缺敌方单位应校验失败")
	_expect(made_candidates.is_empty(), "T19 校验失败不应预建候选")
	_expect((session as FakeSession).commit_calls.is_empty(), "T19 校验失败不应触达 commit")
	_expect(not bool((stage["battle"] as FakeBattle).superseded), "T19 校验失败不应标记 superseded")
	_expect(_scene_args().battle_args.is_empty(), "T19 校验失败不应改写 SceneArgs")
	(session as FakeSession).prepare_result = {}
	res = await controller.apply_candidate({"status": "reload", "fingerprint": "fp-E"})
	_expect(bool(res.get("ok", false)), "T19 校验失败后事务应可关闭并重试成功")
	await _teardown(stage, controller)

	# T20 非出征战斗（无令牌）→ 拒绝应用。
	stage = _make_stage()
	(stage["battle"] as FakeBattle).token = ""
	controller = _make_controller(FakeSession.new(), stage["battle"], stage["ui"], FakeWatcher.new(), _match_recheck("fp-F"))
	res = await controller.apply_candidate({"status": "reload", "fingerprint": "fp-F"})
	_expect(not bool(res.get("ok", false)), "T20 无出征令牌应拒绝应用")
	await _teardown(stage, controller)

	# T21 忙碌战斗直接调用 apply → 拒绝（确认时也要复核空闲，非仅弹窗时）。
	stage = _make_stage()
	(stage["battle"] as FakeBattle).mode = 1
	controller = _make_controller(FakeSession.new(), stage["battle"], stage["ui"], FakeWatcher.new(), _match_recheck("fp-G"))
	res = await controller.apply_candidate({"status": "reload", "fingerprint": "fp-G"})
	_expect(not bool(res.get("ok", false)), "T21 战斗忙时 apply 应被拒绝")
	_expect(made_candidates.is_empty(), "T21 忙碌拒绝不应预建候选")
	await _teardown(stage, controller)

	# T22 reenter 候选 → 无法在战场内应用。
	stage = _make_stage()
	controller = _make_controller(FakeSession.new(), stage["battle"], stage["ui"], FakeWatcher.new())
	res = await controller.apply_candidate({"status": "reenter", "fingerprint": "fp-H"})
	_expect(not bool(res.get("ok", false)), "T22 reenter 变化无法在战场内应用")
	await _teardown(stage, controller)

	# T22b 候选装配发失败（prebuilt_failed）→ 释放候选、不提交、旧局保留。
	stage = _make_stage()
	session = FakeSession.new()
	(session as FakeSession).commit_probe = _candidate_probe
	var fail_factory := func(args: Dictionary) -> Node:
		var node: Node = FakeCandidate.new()
		node.fail = true
		node.prepare_prebuilt(args)
		made_candidates.append(node)
		return node
	controller = _make_controller(session, stage["battle"], stage["ui"], FakeWatcher.new(),
		_match_recheck("fp-I"), fail_factory)
	res = await controller.apply_candidate({"status": "reload", "fingerprint": "fp-I"})
	_expect(not bool(res.get("ok", false)) and String(res.get("error", "")).contains("装配失败"),
		"T22b 候选装配失败应返回失败（实：%s）" % String(res.get("error", "")))
	_expect((session as FakeSession).commit_calls.is_empty(), "T22b 装配失败不应触达 commit")
	_expect(not bool((stage["battle"] as FakeBattle).superseded), "T22b 装配失败旧局应保留")
	await process_frame
	await process_frame
	_expect(not is_instance_valid(made_candidates[0]), "T22b 装配失败候选应被释放")
	# 失败后事务闸门已关，可再次尝试（换正常工厂 → 成功）。
	controller._candidate_factory = func(args: Dictionary) -> Node:
		var node: Node = FakeCandidate.new()
		node.prepare_prebuilt(args)
		made_candidates.append(node)
		return node
	res = await controller.apply_candidate({"status": "reload", "fingerprint": "fp-I"})
	_expect(bool(res.get("ok", false)), "T22b 装配失败后应可重试成功（实：%s）" % String(res.get("error", "")))
	await _teardown(stage, controller)

	# T22c 候选既不发 ready 也不发 failed（装配协程中止）→ 超时兜底释放。
	stage = _make_stage()
	session = FakeSession.new()
	var silent_factory := func(args: Dictionary) -> Node:
		var node: Node = FakeCandidate.new()
		node.silent = true
		node.prepare_prebuilt(args)
		made_candidates.append(node)
		return node
	controller = _make_controller(session, stage["battle"], stage["ui"], FakeWatcher.new(),
		_match_recheck("fp-J"), silent_factory)
	controller._prebuild_timeout = 0.3
	res = await controller.apply_candidate({"status": "reload", "fingerprint": "fp-J"})
	_expect(not bool(res.get("ok", false)) and String(res.get("error", "")).contains("超时"),
		"T22c 候选装配无响应应超时失败（实：%s）" % String(res.get("error", "")))
	_expect((session as FakeSession).commit_calls.is_empty(), "T22c 超时不应触达 commit")
	await process_frame
	await process_frame
	_expect(not is_instance_valid(made_candidates[0]), "T22c 超时候选应被释放")
	await _teardown(stage, controller)

	# T22d SceneArgs 服务缺失 → 预建前拒绝（不创建候选、不提交）。
	stage = _make_stage()
	session = FakeSession.new()
	controller = _make_controller(session, stage["battle"], stage["ui"], FakeWatcher.new(), _match_recheck("fp-K"))
	var args_node := _scene_args()
	var saved_name := args_node.name
	args_node.name = "SceneArgsHidden"
	res = await controller.apply_candidate({"status": "reload", "fingerprint": "fp-K"})
	args_node.name = saved_name
	_expect(not bool(res.get("ok", false)) and String(res.get("error", "")).contains("场景参数服务"),
		"T22d SceneArgs 缺失应在预建前拒绝（实：%s）" % String(res.get("error", "")))
	_expect(made_candidates.is_empty(), "T22d 不应创建候选")
	_expect((session as FakeSession).commit_calls.is_empty(), "T22d 不应触达 commit")
	await _teardown(stage, controller)


# ---------------------------------------------------------------------------
# 分组 5：P3 真实候选预建（默认路径实例化 Battle.tscn）
# ---------------------------------------------------------------------------

func _real_chapter() -> Dictionary:
	var loaded: Dictionary = BattlefieldLoaderScript.load_battlefield(
		"res://tests/fixtures/battlefields/building_demo.json")
	_expect(bool(loaded.get("ok", false)), "真实预建夹具 building_demo 应可加载（%s）"
		% String(loaded.get("error", "")))
	return loaded.get("chapter", {})


func _group_real_prebuild() -> void:
	# T23 真实候选成功路径（成功启用一次）：预建完成（挂树+休眠+未开局）先于 commit，
	#    提交后原地换入，真实战场完成开局（battle_ready）。
	var stage := _make_stage()
	var session: Node = FakeSession.new()
	(session as FakeSession).prepare_result = {
		"ok": true, "token": "tok-real", "level_id": "lvl-real", "difficulty": "normal",
		"chapter": _real_chapter(),
	}
	(session as FakeSession).commit_probe = _candidate_probe
	var watcher: Node = FakeWatcher.new()
	var controller := _make_controller(session, stage["battle"], stage["ui"], watcher,
		_match_recheck("fp-R"), Callable())
	controller._prebuild_timeout = 10.0
	var res: Dictionary = await controller.apply_candidate(
		{"status": "reload", "fingerprint": "fp-R", "reason": "真实候选"})
	_expect(bool(res.get("ok", false)), "T23 真实候选预建+提交+接管应成功（错误：%s）"
		% String(res.get("error", "")))
	var real_candidate: Node = _find_prebuilt_candidate()
	_expect(real_candidate != null and is_instance_valid(real_candidate),
		"T23 应预建真实 Battle 实例并保持存活")
	_expect(current_scene == real_candidate, "T23 交接后 current_scene 应为真实候选战场")
	var probe: Dictionary = (session as FakeSession).commit_probe_result
	_expect(bool(probe.get("attached", false)) and bool(probe.get("prebuilt", false)),
		"T23 commit 前真实候选应已完成预建并挂树（预建先于提交）")
	_expect(bool(probe.get("dormant", false)),
		"T23 commit 时刻候选存档应处于休眠（不写回）")
	_expect(not bool(probe.get("started", false)),
		"T23 commit 时刻候选尚未开局（start_prebuilt 未调用）")
	_expect(not bool(probe.get("visible", true)),
		"T23 commit 时刻候选应处于隐藏态")
	_expect(bool(real_candidate.get("_prebuilt_started")), "T23 交接后候选应已 start_prebuilt")
	_expect(not bool(real_candidate.get("_prebuilt_mode")) or bool(real_candidate.get("_prebuilt_started")),
		"T23 start_prebuilt 幂等闸应已置位")
	_expect(not is_instance_valid(stage["battle"]), "T23 交接后旧战场应已释放")
	var args: Dictionary = _scene_args().battle_args
	_expect(String(args.get("campaign_token", "")) == "tok-real", "T23 SceneArgs 应携带新令牌 tok-real")
	# 成功启用一次：开局链完成（battle_ready / IDLE）。
	var ready := await _await_battle_ready(real_candidate, 10.0)
	_expect(ready, "T23 真实候选应完成开局（battle_ready 或 IDLE 兜底口径）")
	await _teardown(stage, controller)

	# T24 真实候选预建成功但提交失败 → 候选释放、旧局保留、SceneArgs 不改写。
	stage = _make_stage()
	session = FakeSession.new()
	(session as FakeSession).prepare_result = {
		"ok": true, "token": "tok-real2", "level_id": "lvl-real", "difficulty": "normal",
		"chapter": _real_chapter(),
	}
	(session as FakeSession).commit_result = {"ok": false, "error": "档案写入失败"}
	(session as FakeSession).commit_probe = _candidate_probe
	controller = _make_controller(session, stage["battle"], stage["ui"], FakeWatcher.new(),
		_match_recheck("fp-R2"), Callable())
	controller._prebuild_timeout = 10.0
	res = await controller.apply_candidate({"status": "reload", "fingerprint": "fp-R2"})
	_expect(not bool(res.get("ok", false)), "T24 提交失败应返回失败")
	_expect(String(res.get("error", "")).contains("档案写入失败"),
		"T24 失败原因应透传会话端错误（实：%s）" % String(res.get("error", "")))
	probe = (session as FakeSession).commit_probe_result
	_expect(bool(probe.get("attached", false)) and bool(probe.get("dormant", false)),
		"T24 真实候选在提交时刻应已预建且休眠（提交失败可无损放弃）")
	_expect((session as FakeSession).commit_calls.size() == 1, "T24 commit 应已尝试恰好一次")
	_expect(not bool((stage["battle"] as FakeBattle).superseded), "T24 提交失败旧战场不应标记 superseded")
	_expect(_scene_args().battle_args.is_empty(), "T24 提交失败不应改写 SceneArgs")
	_expect(current_scene == null, "T24 提交失败不应换入候选")
	await process_frame
	await process_frame
	_expect(_find_prebuilt_candidate() == null, "T24 提交失败后真实候选应被释放")
	await _teardown(stage, controller)


# ---------------------------------------------------------------------------
# 分组 6：监听偏好开关（战场内随时切）
# ---------------------------------------------------------------------------

func _group_pref_toggle() -> void:
	# T25 偏好关闭 → 收弹窗、状态「监听已关闭」、后续变化不弹；重开 → 恢复并自动弹。
	var stage := _make_stage()
	var watcher: Node = FakeWatcher.new()
	var controller := _make_controller(FakeSession.new(), stage["battle"], stage["ui"], watcher)
	var ui: CanvasLayer = stage["ui"]
	var enabled := {"v": true}
	controller._watcher_enabled_fn = func() -> bool: return bool(enabled["v"])
	(watcher as FakeWatcher).push({"status": "reload", "fingerprint": "fp-P1", "reason": "开关前变化"})
	await _wait(0.5)
	_expect(_prompt(ui) != null, "T25 开关开启时空闲变化应弹窗")
	# 关闭：已开弹窗收起，状态切换。
	enabled["v"] = false
	await _wait(0.5)
	_expect(_prompt(ui) == null, "T25 偏好关闭应收起已开的提示窗")
	var status: Label = ui.get_node_or_null("BattleHotReloadCorner/BattleHotReloadStatus")
	_expect(status != null and status.text == "监听已关闭", "T25 偏好关闭状态应显示 监听已关闭")
	# 关闭期间新变化：不弹窗、角标允许存在但状态保持关闭。
	(watcher as FakeWatcher).push({"status": "reload", "fingerprint": "fp-P2", "reason": "关闭期间变化"})
	await _wait(0.6)
	_expect(_prompt(ui) == null, "T25 偏好关闭期间不应弹窗")
	# 重开：状态恢复，排队变化自动弹。
	enabled["v"] = true
	await _wait(0.6)
	status = ui.get_node_or_null("BattleHotReloadCorner/BattleHotReloadStatus")
	_expect(status != null and String(status.text).begins_with("监听中 · lvl-a"),
		"T25 偏好重开状态应恢复监听中文案")
	_expect(_prompt(ui) != null, "T25 偏好重开后空闲的排队变化应自动弹出")
	await _teardown(stage, controller)


# ---------------------------------------------------------------------------
# 分组 7：BattleSave.retired/dormant + 桥接参数组装
# ---------------------------------------------------------------------------

func _group_save_and_bridge() -> void:
	# T26 BattleSave.retired/dormant：停写回的两个闸（不可逆 / 可逆）。
	BattleSaveScript = load("res://scripts/battle/battle_save.gd")
	save_commits = 0
	var commit_fn := func(_chapter: Dictionary, _state: Dictionary) -> Dictionary:
		save_commits += 1
		return {"ok": true}
	var save = BattleSaveScript.new()
	save.setup("", {}, null, null, Callable(), commit_fn)
	save.last_committed = {"chapter": _chapter(), "state": {"turn_number": 1}}
	save.flush()
	_expect(save_commits == 1, "T26 正常态应写回（实写 %d 次）" % save_commits)
	save.dormant = true
	save.flush()
	_expect(save_commits == 1, "T26 dormant（预建候选）期间 flush 不应写回（实写 %d 次）" % save_commits)
	save.dormant = false
	save.flush()
	_expect(save_commits == 2, "T26 dormant 解除后应恢复写回（实写 %d 次）" % save_commits)
	save.retired = true
	save.flush()
	_expect(save_commits == 2, "T26 retired（旧战场退役）后 flush 不应再写回（实写 %d 次）" % save_commits)

	# T27 桥接普通参数组装。
	var prepared := {"token": "t1", "level_id": "l1", "difficulty": "hard", "chapter": {"id": "l1"}}
	var args := Bridge.battle_args_for(prepared)
	_expect(args.get("chapter", null) != null and String(args.get("campaign_token", "")) == "t1",
		"T27 battle_args_for 应携带章节与令牌")
	_expect(String(args.get("campaign_level_id", "")) == "l1" and String(args.get("difficulty", "")) == "hard",
		"T27 battle_args_for 应携带关卡与难度")
	_expect(String(args.get("save_identity", "")) == "" and String(args.get("return_to", "")) == Bridge.HUB_SCENE,
		"T27 battle_args_for 应回 Hub 且 save_identity 为空")
	_expect(args.keys().size() == 6, "T27 battle_args_for 基础键数应为 6（实 %d）" % args.keys().size())
	var resume_state := {"turn_number": 3, "phase": "player"}
	args = Bridge.battle_args_for(prepared, {"resume": true, "save_state": resume_state})
	_expect(bool(args.get("campaign_resume", false)) and args.get("save_state", null) == resume_state,
		"T27 resume 选项应带恢复态与 campaign_resume 标记")
	_expect(String(args.get("difficulty", "")) == "hard", "T27 resume 组装沿用预构建难度档")

	# T27b 热重载交接参数：save_notice + hot_reload 标记。
	args = Bridge.hot_reload_args(prepared)
	_expect(String(args.get("save_notice", "")) != "" and bool(args.get("hot_reload", false)),
		"T27b hot_reload_args 应带 save_notice 与 hot_reload 标记")
	_expect(String(args.get("campaign_token", "")) == "t1", "T27b hot_reload_args 应携带新令牌")


# ---------------------------------------------------------------------------
# 分组 8：源文件解析与集成面
# ---------------------------------------------------------------------------

func _group_script_parse() -> void:
	# T28 battle.gd 可编译且具备热重载集成面（预建 + 控制器挂载方法存在性）。
	var battle_script: Variant = load("res://scripts/scenes/battle.gd")
	_expect(battle_script is GDScript, "T28 battle.gd 应可解析编译")
	if battle_script is GDScript:
		for method_name in ["_setup_hot_reload", "_is_hot_reload_idle", "campaign_token",
				"mark_hot_reload_superseded", "prepare_prebuilt", "start_prebuilt"]:
			_expect((battle_script as GDScript).has_script_method(method_name),
				"T28 battle.gd 缺少热重载集成方法 %s" % method_name)
		var has_ready: bool = (battle_script as GDScript).has_script_signal("prebuilt_ready")
		var has_failed: bool = (battle_script as GDScript).has_script_signal("prebuilt_failed")
		_expect(has_ready and has_failed, "T28 battle.gd 应声明 prebuilt_ready/prebuilt_failed 信号")
	# T29 控制器脚本可实例化且测试面齐备（preload 已编译本文件即证明）。
	var controller_script: Variant = load("res://scripts/battle/battle_hot_reload.gd")
	_expect(controller_script is GDScript and (controller_script as GDScript).can_instantiate(),
		"T29 battle_hot_reload.gd 应可解析并实例化")
