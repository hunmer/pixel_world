## battle/battle_hot_reload.gd — 战场内容热重载控制器（P2 提示 + P3 场景交接）
##
## 职责：本地 live-sync studio 战役出征的战场里，监听战役侧内容变化，
##   在玩家空闲时弹 SRPG 风格确认框；确认后走 CampaignSession 的事务接口
##   （prepare_live_reload → commit_live_reload）原子换出征态，再整场景交接到
##   新战场。旧战场标记 superseded，退出时不再写回存档（新出征态已落盘）。
##
## 挂载：battle.gd 在 _configure_ui_layer 末尾创建，节点名固定 "BattleHotReload"。
##   仅 debug 构建 + campaign_token 非空的战斗会创建；studio_live_source 为空
##   （非本地 live-sync 档案）时本控制器保持惰性（无监听、无 UI、无轮询）。
##
## 依赖解析全部动态化（ResourceLoader.exists / has_method）：
##   - 监听端  res://scripts/studio/studio_live_watcher.gd（缺文件→不激活）
##   - 比对端  res://scripts/studio/studio_live_diff.gd   （缺文件→跳过基线/复核）
##   - 会话端  CampaignSession autoload（studio_live_source / prepare_live_reload /
##     commit_live_reload，缺任一→不激活）
## 因此本文件可在队友落地前后独立解析、独立跑契约测试。
##
## P2 行为（提示）：
##   - 变化 reload → 空闲时弹「本关有更新」；战斗/演出/托管/菜单/侧栏期间排队等待。
##   - 同一指纹变化只自动弹一次；「稍后」后不再自动弹，角标常驻可手动重开。
##   - 连发保存去抖：新指纹直接替换待提示内容，弹窗已开则原地刷新摘要，绝不叠窗。
##   - 内容改回原样（diff none）→ 撤角标、关弹窗。
##   - 变化 reenter（战役结构变化）→ 弹「战役配置已变化」信息框，无应用按钮。
##   - 监听异常（unavailable）→ 状态角标显示「监听异常 · 重试中」，不打扰游玩。
##
## P3 行为（交接事务，apply_candidate 为测试面，异步：调用方 await）：
##   1. 复核 token + 通过 diff 再查一次最新 manifest；又有新变化→返回 refresh 不应用。
##   2. session.prepare_live_reload(token, candidate) → 预构建新出征态（含落盘）。
##   3. 组装并校验 battle_args（尺寸/地图/双方单位/令牌齐全才允许交接）。
##   4. 【先预建真实候选战场】（battle.prepare_prebuilt(args)：完整装配链跑完但
##      禁输入/存档休眠/无音频，停在就绪态等 prebuilt_ready）。预建失败→释放候选，
##      旧战场原样。此后 SceneArgs 可用性也已在提交前确认。
##   5. 候选就绪后才 session.commit_live_reload 原子提交——提交之后再无可能失败
##      的场景加载；提交失败→释放候选，旧战场与旧出征态原样保留。
##   6. 交接（不可失败段）：控制器移交根节点（旧战场即将释放，协程不能随旧场景
##      一起死）→ SceneArgs 写新参数 → current_scene 原地换入已就绪候选 →
##      旧战场 queue_free（superseded 停写回、BGM 复位）→ 候选 start_prebuilt
##      （解除存档休眠/接管音频/挂新监听基线）→ 旧控制器退役自毁。
extends Node

const SrpgUiScript = preload("res://ui/srpg/srpg_ui.gd")
const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const CampaignBattleBridge = preload("res://scripts/battle/campaign_battle_bridge.gd")

## 战场空闲探测轮询间隔（秒）：忙→闲自动弹提示。
const PROMPT_POLL_INTERVAL := 0.25

## battle.gd 的 Mode.IDLE（枚举序：IDLE 在首位；battle.gd 勿重排）。
const BATTLE_MODE_IDLE := 0

## 弹窗/角标固定节点名（契约测试按名查询）。
const NODE_PROMPT := "BattleHotReloadPrompt"
const NODE_CORNER := "BattleHotReloadCorner"

## 提示文案（与 docs/plans/godot_content_sdk.md P2 口径一致）。
const TEXT_TITLE_RELOAD := "本关有更新"
const TEXT_TITLE_REENTER := "战役配置已变化"
const TEXT_BODY_RELOAD := "应用后本场回合、站位、血量与未结算掉落将重置，从出征前状态重新部署；游戏进程与冒险档案保持运行。"
const TEXT_BODY_REENTER := "战役结构已调整，战场内无法直接应用；请稍后返回选关，重新载入档案后再继续。"
const TEXT_APPLY := "应用并重开本关"
const TEXT_DEFER := "稍后"
const TEXT_ACK := "知道了"

## 战场节点（duck 访问：mode/_battle_ended/turn_director/turn/campaign_token）。
var _battle: Node = null
## battle_ui（CanvasLayer）：角标与弹窗的父层。
var _ui: CanvasLayer = null

## 会话端（CampaignSession autoload 或测试注入的替身）。
var _session: Node = null
## 测试注入：非空则优先于 root 的 CampaignSession（契约测试用替身会话）。
var _session_override: Node = null
## 当前战斗实际使用的 live 出征来源（session.studio_live_source() 结果）。
var _applied: Dictionary = {}
## 已应用/基线 manifest 指纹（diff 端给出；空 = 不可用，仅靠候选指纹去重）。
var _applied_fingerprint := ""

## 监听端节点（duck：start/stop/changed 信号）。
var _watcher: Node = null
## 测试注入：applied -> Node（返回 null 表示不支持）。
var _watcher_factory: Callable = Callable()
## 复核函数（默认走动态加载的 studio_live_diff.check(applied)）。
var _recheck_fn: Callable = Callable()
## 候选战场工厂（args -> Node）：测试注入假候选；默认加载真实 Battle.tscn
## 并 prepare_prebuilt。返回 null = 实例化失败。
var _candidate_factory: Callable = Callable()
## 预建就绪等待超时（秒）：装配链中途失败（脚本运行错误导致协程中止）的兜底。
var _prebuild_timeout := 5.0
## 监听开关探测（默认 studio_live_watcher.enabled() 静态；测试注入 lambda）。
## 关闭 → 收提示/角标、状态显示「监听已关闭」；重开 → 恢复监听状态文案。
var _watcher_enabled_fn: Callable = Callable()
## _watcher_enabled_fn 默认实现的脚本缓存（GDScript；false = 加载失败已缓存）。
var _watcher_script_cache: Variant = null

## 控制器是否激活（监听中）。
var _active := false
## 监听异常状态（unavailable）。
var _watch_error := false

## 待提示的最新变化（watcher changed 结果）。
var _latest: Dictionary = {}
## 是否请求弹窗（等待空闲）。
var _wants_prompt := false
## 弹窗是否打开。
var _prompt_open := false
## 当前弹窗对应的指纹。
var _prompt_fingerprint := ""
## 「稍后」忽略的指纹（同指纹不再自动弹；角标可手动重开）。
var _dismissed_fingerprint := ""

## P3 事务闸门：apply 进行中 / 已应用待换场景。
var _transaction_open := false
var _swap_pending := false
## 偏好开关当前处于关闭（暂停监听展示）。
var _pref_paused := false
## 空闲轮询累加器。
var _poll_accumulator := 0.0

## 右上角状态容器（监听状态 + 更新角标）。
var _corner: VBoxContainer = null
var _status_label: Label = null
var _badge: Button = null
## 弹窗节点与焦点恢复。
var _prompt_layer: ColorRect = null
var _focus_before_prompt: Control = null


func _init() -> void:
	set_process(false)


# ---------------------------------------------------------------------------
# 装配
# ---------------------------------------------------------------------------

## battle.gd 调用：传入战场与 UI 层。会话端/监听端任一缺失则保持惰性。
func setup(p_battle: Node, p_ui: CanvasLayer) -> void:
	_battle = p_battle
	_ui = p_ui
	var tree := get_tree()
	if tree == null:
		return
	if _session_override != null:
		_session = _session_override
	else:
		_session = tree.root.get_node_or_null("CampaignSession")
	if _session == null:
		return
	if not (_session.has_method("studio_live_source") and _session.has_method("prepare_live_reload") \
			and _session.has_method("commit_live_reload")):
		return
	var applied: Variant = _session.studio_live_source()
	if not (applied is Dictionary) or (applied as Dictionary).is_empty():
		return
	_applied = applied
	_applied_fingerprint = _baseline_fingerprint()
	_watcher = _create_watcher()
	if _watcher == null:
		return
	if not (_watcher.has_signal("changed") and _watcher.has_method("start") and _watcher.has_method("stop")):
		_watcher.queue_free()
		_watcher = null
		return
	_watcher.changed.connect(_on_watcher_changed)
	var start_result: Variant = _watcher.start(_applied)
	if start_result is Dictionary and not bool((start_result as Dictionary).get("ok", true)):
		# 偏好关闭 / 环境不支持 / live 来源无效：控制器保持惰性，不弹不监听。
		_watcher.changed.disconnect(_on_watcher_changed)
		_watcher.queue_free()
		_watcher = null
		return
	_active = true
	_build_corner()
	_refresh_status_text()
	set_process(true)


## 退出/换场景前的清理：停监听、断信号、收 UI。battle.gd._exit_tree 调用。
func shutdown() -> void:
	set_process(false)
	if _watcher != null and is_instance_valid(_watcher):
		if _watcher.has_signal("changed") and _watcher.changed.is_connected(_on_watcher_changed):
			_watcher.changed.disconnect(_on_watcher_changed)
		if _watcher.has_method("stop"):
			_watcher.stop()
		_watcher.queue_free()
	_watcher = null
	_active = false
	_wants_prompt = false
	_pref_paused = false
	_close_prompt("shutdown")
	if _corner != null and is_instance_valid(_corner):
		_corner.queue_free()
	_corner = null
	_status_label = null
	_badge = null


func is_active() -> bool:
	return _active


func is_swapping() -> bool:
	return _swap_pending


# ---------------------------------------------------------------------------
# 监听事件 → 提示状态机（P2）
# ---------------------------------------------------------------------------

func _on_watcher_changed(result: Dictionary) -> void:
	if _swap_pending or _transaction_open:
		return
	var status := String(result.get("status", ""))
	var fingerprint := String(result.get("fingerprint", ""))
	match status:
		"reload", "reenter":
			_latest = result
			_watch_error = false
			_refresh_badge()
			_refresh_status_text()
			if _prompt_open:
				# 弹窗已开：新指纹原地刷新摘要（连发保存去抖，不叠窗）。
				_refresh_prompt_content()
			if fingerprint.is_empty() or fingerprint != _dismissed_fingerprint:
				_wants_prompt = true
			else:
				# 已被「稍后」的同一变化：不再自动弹，角标常驻可手动重开。
				_wants_prompt = _wants_prompt and _prompt_open
		"none":
			_watch_error = false
			_refresh_status_text()
			# 内容改回基线（再次保存回原样）：撤提示与角标。
			_dismissed_fingerprint = ""
			_wants_prompt = false
			if _prompt_open:
				_close_prompt("reverted")
			_latest = {}
			_refresh_badge()
		"unavailable":
			_watch_error = true
			_refresh_status_text()
		_:
			pass


func _process(delta: float) -> void:
	if not _active or _transaction_open:
		return
	_poll_accumulator += delta
	if _poll_accumulator < PROMPT_POLL_INTERVAL:
		return
	_poll_accumulator = 0.0
	# 偏好开关（战场内随时可切，0.25s 节流探测）：关闭即停——收提示与状态
	# 展示；重开恢复监听状态文案。注入替身监听器的测试跳过真实偏好探测。
	if not _watcher_pref_enabled():
		if not _pref_paused:
			_pref_paused = true
			if _prompt_open:
				_close_prompt("paused")
			_refresh_status_text()
		return
	if _pref_paused:
		_pref_paused = false
		_refresh_status_text()
	if _prompt_open or not _wants_prompt:
		return
	if not _battle_idle():
		return
	_wants_prompt = false
	_open_prompt()


## 监听偏好当前是否开启（默认 studio_live_watcher.enabled() 静态；可注入）。
func _watcher_pref_enabled() -> bool:
	if _watcher_enabled_fn.is_valid():
		return bool(_watcher_enabled_fn.call())
	if _watcher_factory.is_valid():
		# 注入替身监听器（契约测试）：偏好探测语义由 _watcher_enabled_fn 专项注入。
		return true
	if _watcher_script_cache == null:
		_watcher_script_cache = false
		const WATCHER_PATH := "res://scripts/studio/studio_live_watcher.gd"
		if ResourceLoader.exists(WATCHER_PATH):
			var script_value: Variant = load(WATCHER_PATH)
			if script_value is GDScript and (script_value as GDScript).has_script_method("enabled"):
				_watcher_script_cache = script_value
	if _watcher_script_cache is GDScript:
		return bool((_watcher_script_cache as GDScript).call("enabled"))
	return true


## 战场空闲判定：玩家回合 + 无演出/托管/菜单/侧栏/弹层/目标选择。
func _battle_idle() -> bool:
	if _battle == null or not is_instance_valid(_battle):
		return false
	if int(_battle.get("mode")) != BATTLE_MODE_IDLE:
		return false
	if bool(_battle.get("_battle_ended")):
		return false
	var director: Variant = _battle.get("turn_director")
	if director is Node and is_instance_valid(director) and director.has_method("is_hosting") and director.is_hosting():
		return false
	var turn: Variant = _battle.get("turn")
	if turn is Node and is_instance_valid(turn) and String(turn.get("phase")) != "player":
		return false
	if _ui == null or not is_instance_valid(_ui):
		return false
	for method_name in ["has_open_menu", "is_intel_modal_open", "is_unit_detail_open", "is_preview_open", "is_picking_skill_target"]:
		if _ui.has_method(method_name) and _ui.call(method_name):
			return false
	return true


# ---------------------------------------------------------------------------
# 右上角：监听状态 + 更新角标
# ---------------------------------------------------------------------------

func _build_corner() -> void:
	if _ui == null or not is_instance_valid(_ui) or _corner != null:
		return
	_corner = VBoxContainer.new()
	_corner.name = NODE_CORNER
	# 避开右上角回合面板，角标与 HUD 保持同一右边距。
	_corner.set_anchors_and_offsets_preset(Control.PRESET_TOP_RIGHT, Control.PRESET_MODE_MINSIZE, ComponentThemeScript.SRPG_SCREEN_MARGIN)
	_corner.offset_top += ComponentThemeScript.SRPG_TURN_BAR_HEIGHT
	_corner.offset_bottom += ComponentThemeScript.SRPG_TURN_BAR_HEIGHT
	_corner.grow_horizontal = Control.GROW_DIRECTION_BEGIN
	_corner.grow_vertical = Control.GROW_DIRECTION_END
	_corner.add_theme_constant_override("separation", ComponentThemeScript.SPACE_SM)
	_corner.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_ui.add_child(_corner)
	_status_label = SrpgUiScript.label("监听中 · %s" % _level_label(), ComponentThemeScript.SRPG_CAPTION)
	_status_label.name = "BattleHotReloadStatus"
	_status_label.size_flags_horizontal = Control.SIZE_SHRINK_END
	_corner.add_child(_status_label)
	_badge = SrpgUiScript.button("战场有更新", "icon_hourglass.png", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	_badge.name = "BattleHotReloadBadge"
	_badge.custom_minimum_size.x = ComponentThemeScript.SRPG_MAP_NODE_WIDTH + ComponentThemeScript.SRPG_CORNER_SIZE
	_badge.size_flags_horizontal = Control.SIZE_SHRINK_END
	_badge.tooltip_text = "查看战场内容变化"
	_badge.visible = false
	_badge.pressed.connect(_on_badge_pressed)
	_corner.add_child(_badge)


func _level_label() -> String:
	var level_id := String(_applied.get("level_id", ""))
	if not level_id.is_empty():
		return level_id
	var installed: Variant = _applied.get("installed", null)
	if installed is Dictionary and not (installed as Dictionary).is_empty():
		return String((installed as Dictionary).get("project_id", "本关"))
	return "本关"


func _refresh_status_text() -> void:
	if _status_label == null or not is_instance_valid(_status_label):
		return
	if _pref_paused:
		_status_label.text = "监听已关闭"
		return
	if _watch_error:
		_status_label.text = "监听异常 · 重试中"
	else:
		_status_label.text = "监听中 · %s" % _level_label()


func _refresh_badge() -> void:
	if _badge == null or not is_instance_valid(_badge):
		return
	var has_update := not _latest.is_empty() and String(_latest.get("status", "")) in ["reload", "reenter"]
	_badge.visible = has_update


func _on_badge_pressed() -> void:
	if _latest.is_empty() or _prompt_open or _transaction_open:
		return
	_open_prompt()


# ---------------------------------------------------------------------------
# 提示弹窗（单实例，连发变化原地刷新）
# ---------------------------------------------------------------------------

func _open_prompt() -> void:
	if _latest.is_empty():
		return
	if _prompt_open:
		_refresh_prompt_content()
		return
	_prompt_open = true
	var viewport: Viewport = null
	if _battle != null and is_instance_valid(_battle):
		viewport = _battle.get_viewport()
	if viewport != null:
		_focus_before_prompt = viewport.gui_get_focus_owner()
	var result: Dictionary = _latest
	var reenter := String(result.get("status", "")) == "reenter"
	_prompt_fingerprint = String(result.get("fingerprint", ""))

	var layer := ColorRect.new()
	layer.name = NODE_PROMPT
	layer.color = Color(UIThemeScript.SRPG_DEEP_INK, 0.74)
	layer.mouse_filter = Control.MOUSE_FILTER_STOP
	layer.mouse_force_pass_scroll_events = false
	_ui.add_child(SrpgUiScript.full_rect(layer))
	layer.gui_input.connect(_on_prompt_layer_input)
	_prompt_layer = layer

	var frame = SrpgUiScript.frame(
		ComponentThemeScript.SRPG_PICKER_PANEL, ComponentThemeScript.SRPG_PANEL_BG, ComponentThemeScript.SPACE_MD
	)
	frame.name = "BattleHotReloadPromptFrame"
	layer.add_child(frame)
	var fit := func() -> void:
		var available := layer.size - Vector2.ONE * (2.0 * ComponentThemeScript.SRPG_SCREEN_MARGIN)
		frame.size = available.clamp(Vector2.ZERO, Vector2(ComponentThemeScript.SRPG_BUST_WIDTH, ComponentThemeScript.SRPG_DIALOG_HEIGHT))
		frame.position = (layer.size - frame.size) * 0.5
	layer.resized.connect(fit)
	fit.call()

	var content := frame.get_content_slot()
	var header := SrpgUiScript.hbox(ComponentThemeScript.SPACE_SM)
	content.add_child(header)
	header.add_child(SrpgUiScript.icon("icon_hourglass.png"))
	var title := SrpgUiScript.label(TEXT_TITLE_REENTER if reenter else TEXT_TITLE_RELOAD, ComponentThemeScript.SRPG_GOLD)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	header.add_child(title)
	var close := SrpgUiScript.button("", "icon_close.png", ComponentThemeScript.SRPG_ICON_BUTTON)
	close.name = "BattleHotReloadClose"
	close.custom_minimum_size.x = ComponentThemeScript.SRPG_PLAQUE_HEIGHT
	close.tooltip_text = "稍后处理"
	close.pressed.connect(func() -> void: _close_prompt("defer"))
	header.add_child(close)

	var summary := SrpgUiScript.label(_prompt_summary_text(), ComponentThemeScript.SRPG_CAPTION, true)
	summary.name = "BattleHotReloadSummary"
	content.add_child(summary)
	content.add_child(SrpgUiScript.divider())
	var body := SrpgUiScript.label(TEXT_BODY_REENTER if reenter else TEXT_BODY_RELOAD, ComponentThemeScript.SRPG_TEXT, true)
	body.name = "BattleHotReloadBody"
	content.add_child(body)
	var error_label := SrpgUiScript.label("", ComponentThemeScript.SRPG_RED, true)
	error_label.name = "BattleHotReloadError"
	error_label.visible = false
	content.add_child(error_label)

	var buttons := SrpgUiScript.hbox(ComponentThemeScript.SPACE_MD)
	buttons.alignment = BoxContainer.ALIGNMENT_END
	content.add_child(buttons)
	var primary: Button
	if reenter:
		primary = SrpgUiScript.button(TEXT_ACK, "", ComponentThemeScript.SRPG_PLAQUE_BUTTON)
		primary.name = "BattleHotReloadAck"
		primary.pressed.connect(func() -> void: _close_prompt("defer"))
	else:
		var defer := SrpgUiScript.button(TEXT_DEFER, "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
		defer.name = "BattleHotReloadDefer"
		defer.custom_minimum_size.x = ComponentThemeScript.SRPG_MAP_NODE_WIDTH
		defer.pressed.connect(func() -> void: _close_prompt("defer"))
		buttons.add_child(defer)
		primary = SrpgUiScript.button(TEXT_APPLY, "icon_vortex.png", ComponentThemeScript.SRPG_PLAQUE_BUTTON)
		primary.name = "BattleHotReloadApply"
		primary.pressed.connect(_on_apply_pressed)
	primary.custom_minimum_size.x = ComponentThemeScript.SRPG_ROSTER_WIDTH
	buttons.add_child(primary)
	primary.grab_focus()


func _on_prompt_layer_input(event: InputEvent) -> void:
	if event.is_action_pressed("ui_cancel"):
		_close_prompt("defer")
	elif event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		_close_prompt("defer")


func _prompt_summary_text() -> String:
	if _latest.is_empty():
		return ""
	var reason := String(_latest.get("reason", ""))
	if reason.is_empty():
		reason = "检测到战役侧内容更新"
	return "%s · %s" % [_level_label(), reason]


func _refresh_prompt_content() -> void:
	if not _prompt_open or _prompt_layer == null or not is_instance_valid(_prompt_layer):
		return
	var summary_label := _prompt_layer.find_child("BattleHotReloadSummary", true, false)
	if summary_label is Label:
		(summary_label as Label).text = _prompt_summary_text()
	_prompt_fingerprint = String(_latest.get("fingerprint", ""))


func _show_prompt_error(message: String) -> void:
	if not _prompt_open or _prompt_layer == null or not is_instance_valid(_prompt_layer):
		# 弹窗已关（异常路径）：退化为角标 tooltip 提示。
		if _badge != null and is_instance_valid(_badge):
			_badge.tooltip_text = "上次应用失败：%s" % message
		return
	var error_label := _prompt_layer.find_child("BattleHotReloadError", true, false)
	if error_label is Label:
		(error_label as Label).text = "应用失败：%s" % message
		(error_label as Label).visible = not message.is_empty()


func _close_prompt(reason: String) -> void:
	if not _prompt_open:
		return
	_prompt_open = false
	# 重置空闲轮询累加器：关窗后给「稍后」一个完整轮询周期的宽限
	#（轮询计时已前移到弹窗开着时也累计，关窗瞬间不得立即触发重开）。
	_poll_accumulator = 0.0
	if reason == "defer":
		_dismissed_fingerprint = _prompt_fingerprint
	if _prompt_layer != null and is_instance_valid(_prompt_layer):
		_prompt_layer.queue_free()
	_prompt_layer = null
	if reason == "reverted":
		_prompt_fingerprint = ""
	var focus_target := _focus_before_prompt
	_focus_before_prompt = null
	if focus_target != null and is_instance_valid(focus_target):
		focus_target.grab_focus()


# ---------------------------------------------------------------------------
# 应用事务（P3）
# ---------------------------------------------------------------------------

## 应用候选变化：预建真实候选战场 → 提交 → 换入已就绪实例。
## 异步函数（内部 await 预建就绪信号），调用方 await。返回 {ok, error, refresh?}；
## 失败时旧战场与旧出征态保持原样（提交发生在预建成功之后，提交后无可失败路径）。
func apply_candidate(candidate: Dictionary) -> Dictionary:
	if _swap_pending:
		return {"ok": false, "error": "战场更新已应用，正在切换场景"}
	if _transaction_open:
		return {"ok": false, "error": "战场更新正在进行中，请稍候"}
	if String(candidate.get("status", "")) != "reload":
		return {"ok": false, "error": "当前变化类型无法在战场内应用"}
	if not _battle_idle():
		return {"ok": false, "error": "战斗仍在进行，请在玩家空闲时重试"}
	if _session == null or not is_instance_valid(_session) \
			or not (_session.has_method("prepare_live_reload") and _session.has_method("commit_live_reload")):
		return {"ok": false, "error": "当前会话不支持战场热更新"}
	var token := _campaign_token()
	if token.is_empty():
		return {"ok": false, "error": "本场战斗不属于冒险档案，无法热更新"}

	# 1. 确认时复核：manifest 是否又有更新（防「确认弹窗期间的第二次保存」）。
	var recheck: Dictionary = _run_recheck()
	if not recheck.is_empty():
		var recheck_status := String(recheck.get("status", ""))
		if recheck_status == "reenter":
			return {"ok": false, "error": "战役配置已变化，请返回选关重新载入档案"}
		if recheck_status == "unavailable":
			return {"ok": false, "error": "暂时无法复核战场内容，请稍后重试"}
		if recheck_status == "none":
			_dismissed_fingerprint = ""
			_wants_prompt = false
			if _prompt_open:
				_close_prompt("reverted")
			_latest = {}
			_refresh_badge()
			return {"ok": false, "error": "战场内容已改回原样，无需应用", "refresh": true}
		var candidate_fingerprint := String(candidate.get("fingerprint", ""))
		if String(recheck.get("fingerprint", "")) != candidate_fingerprint:
			_latest = recheck
			_refresh_prompt_content()
			_refresh_badge()
			return {"ok": false, "error": "战场内容又有新的变化，请确认最新内容后重试", "refresh": true}

	# 2. 会话端预构建新出征态（含落盘）。
	_transaction_open = true
	var prepared: Variant = _session.prepare_live_reload(token, candidate)
	if not (prepared is Dictionary) or not bool((prepared as Dictionary).get("ok", false)):
		_transaction_open = false
		var prepare_error := "会话端预构建出征态失败"
		if prepared is Dictionary:
			prepare_error = String((prepared as Dictionary).get("error", prepare_error))
		return {"ok": false, "error": prepare_error}
	var prepared_dict: Dictionary = prepared

	# 3. 组装并校验 battle_args（独立战场可预构建的先决条件）。
	var args: Dictionary = CampaignBattleBridge.hot_reload_args(prepared_dict)
	var validation := _validate_battle_args(args)
	if validation != "":
		_transaction_open = false
		return {"ok": false, "error": "新战场校验失败（%s）" % validation}

	# 4. 预建真实候选战场（提交前完成：提交后再失败就没有回滚手段）。
	#    SceneArgs 可用性也在此确认——提交之后不允许再出现可失败的场景加载。
	var tree := get_tree()
	var args_node: Node = tree.root.get_node_or_null("SceneArgs") if tree != null else null
	if args_node == null:
		_transaction_open = false
		return {"ok": false, "error": "场景参数服务不可用，无法预建候选战场"}
	var build: Dictionary = await _prebuild_candidate(args)
	if not bool(build.get("ok", false)):
		_transaction_open = false
		return {"ok": false, "error": String(build.get("error", "候选战场预建失败"))}

	# 5. 原子提交：失败释放候选、旧战场/旧出征态原样保留。
	var committed: Variant = _session.commit_live_reload(token, prepared_dict)
	if not (committed is Dictionary) or not bool((committed as Dictionary).get("ok", false)):
		_transaction_open = false
		_release_candidate(build)
		var commit_error := "会话端提交出征态失败，本场战斗保持原样"
		if committed is Dictionary:
			commit_error = String((committed as Dictionary).get("error", commit_error))
		return {"ok": false, "error": commit_error}

	# 6. 交接（不可失败段）：换入已就绪候选。
	return await _commit_handoff(args_node, args, build)


## 预建候选战场：实例化（工厂/真实场景）→ 隐藏冻结 → 等装配结果。
## 返回 {ok: true, candidate: Node} 或 {ok: false, error}；失败时候选已释放。
func _prebuild_candidate(args: Dictionary) -> Dictionary:
	var candidate: Node = _instantiate_candidate(args)
	if candidate == null:
		return {"ok": false, "error": "候选战场实例化失败"}
	# visible 仅 CanvasItem 有（真实战场 Node2D）；替身节点跳过。
	if candidate is CanvasItem:
		(candidate as CanvasItem).visible = false
	candidate.process_mode = Node.PROCESS_MODE_DISABLED
	# 信号连接必须先于 add_child：候选的 _ready 可能同步发 prebuilt_ready。
	# lambda 按值捕获局部变量 → 用 Dictionary 作结果容器。
	var outcome := {"v": ""}
	if candidate.has_signal("prebuilt_ready"):
		candidate.prebuilt_ready.connect(
			func() -> void: outcome["v"] = "ready", CONNECT_ONE_SHOT)
	if candidate.has_signal("prebuilt_failed"):
		candidate.prebuilt_failed.connect(
			func(_reason: String) -> void: outcome["v"] = "failed", CONNECT_ONE_SHOT)
	var tree := get_tree()
	tree.root.add_child(candidate)
	var start_ms := Time.get_ticks_msec()
	var budget_ms := int(_prebuild_timeout * 1000.0)
	while Time.get_ticks_msec() - start_ms < budget_ms:
		await tree.process_frame
		if not String(outcome["v"]).is_empty():
			break
		if not is_instance_valid(candidate):
			outcome["v"] = "freed"
			break
	if String(outcome["v"]).is_empty():
		outcome["v"] = "timeout" if is_instance_valid(candidate) else "freed"
	if String(outcome["v"]) != "ready":
		var message := "候选战场装配失败"
		if String(outcome["v"]) == "timeout":
			message = "候选战场装配超时（%ss）" % _prebuild_timeout
		elif String(outcome["v"]) == "freed":
			message = "候选战场装配中断"
		_free_candidate(candidate)
		return {"ok": false, "error": message}
	return {"ok": true, "candidate": candidate}


## 实例化候选：测试注入工厂优先；默认加载真实 Battle.tscn 并 prepare_prebuilt。
func _instantiate_candidate(args: Dictionary) -> Node:
	if _candidate_factory.is_valid():
		var made: Variant = _candidate_factory.call(args)
		return made if made is Node else null
	var scene_value: Variant = load(CampaignBattleBridge.BATTLE_SCENE)
	if not (scene_value is PackedScene):
		return null
	var instance: Node = (scene_value as PackedScene).instantiate()
	if instance == null:
		return null
	if not (instance.has_method("prepare_prebuilt") and instance.has_signal("prebuilt_ready")):
		instance.free()
		return null
	instance.prepare_prebuilt(args)
	return instance


## 提交成功后的交接段（不可失败）：换入已就绪候选，旧战场按帧释放。
func _commit_handoff(args_node: Node, args: Dictionary, build: Dictionary) -> Dictionary:
	var candidate_value: Variant = build.get("candidate", null)
	var candidate: Node = candidate_value if candidate_value is Node else null
	var tree := get_tree()
	_swap_pending = true
	_transaction_open = false
	_dismissed_fingerprint = ""
	# 旧战场停写回（新出征态已由会话端提交落盘）。
	if _battle != null and is_instance_valid(_battle) and _battle.has_method("mark_hot_reload_superseded"):
		_battle.mark_hot_reload_superseded()
	args_node.battle_args = args
	_close_prompt("applied")
	# 控制器移交根节点：旧战场即将释放，本协程不能随旧场景一起死。
	var parent := get_parent()
	if parent != null and parent != tree.root:
		parent.remove_child(self)
		tree.root.add_child(self)
	# 原地换入已就绪候选（不再有场景文件加载，不存在加载失败）。
	tree.current_scene = candidate
	if _battle != null and is_instance_valid(_battle):
		_battle.queue_free()
	# 等一帧：旧战场 _exit_tree 完成（BGM 复位、superseded 落盘抑制）。
	await tree.process_frame
	if candidate == null or not is_instance_valid(candidate):
		# 兜底（理论上不可达）：候选丢失按交接失败上报。
		return {"ok": false, "error": "候选战场交接失败，请返回选关重新载入档案"}
	if candidate is CanvasItem:
		(candidate as CanvasItem).visible = true
	candidate.process_mode = Node.PROCESS_MODE_INHERIT
	if candidate.has_method("start_prebuilt"):
		candidate.start_prebuilt()
	# 本控制器随旧战场退役；新战场 start_prebuilt 挂了自己的新控制器（新基线）。
	shutdown()
	queue_free()
	return {
		"ok": true,
		"level_id": String(args.get("campaign_level_id", "")),
		"token": String(args.get("campaign_token", "")),
	}


## 释放候选（提交失败路径）：候选从未上屏、未解锁，直接按帧释放。
func _release_candidate(build: Dictionary) -> void:
	var candidate_value: Variant = build.get("candidate", null)
	if candidate_value is Node and is_instance_valid(candidate_value):
		(candidate_value as Node).queue_free()


func _free_candidate(candidate: Node) -> void:
	if candidate != null and is_instance_valid(candidate):
		candidate.queue_free()


func _on_apply_pressed() -> void:
	var res: Dictionary = await apply_candidate(_latest)
	if bool(res.get("ok", false)):
		return
	_show_prompt_error(String(res.get("error", "应用失败")))


func _campaign_token() -> String:
	if _battle == null or not is_instance_valid(_battle):
		return ""
	if _battle.has_method("campaign_token"):
		return String(_battle.campaign_token())
	return String(_battle.get("_campaign_token"))


## 校验预构建的 battle_args：字段齐全才允许交接（缺一即失败返回原因）。
func _validate_battle_args(args: Dictionary) -> String:
	var chapter_value: Variant = args.get("chapter", null)
	if not (chapter_value is Dictionary) or (chapter_value as Dictionary).is_empty():
		return "缺少战场章节"
	var chapter: Dictionary = chapter_value
	for size_key in ["width", "height"]:
		if int(chapter.get(size_key, 0)) <= 0:
			return "战场尺寸无效（%s）" % size_key
	var map_value: Variant = chapter.get("map", null)
	if map_value == null or map_value.is_empty():
		return "战场地图为空"
	for units_key in ["playerUnits", "enemyUnits"]:
		var units: Variant = chapter.get(units_key, null)
		if units == null or units.is_empty():
			return "缺少参战单位（%s）" % units_key
	if String(args.get("campaign_token", "")).is_empty():
		return "出征令牌为空"
	return ""


func _run_recheck() -> Dictionary:
	if _recheck_fn.is_valid():
		var result: Variant = _recheck_fn.call(_applied)
		return result if result is Dictionary else {}
	if _applied.is_empty():
		return {}
	var diff_script: Variant = _load_diff_script()
	if diff_script == null:
		return {}
	var result: Variant = diff_script.check(_applied)
	return result if result is Dictionary else {}


func _baseline_fingerprint() -> String:
	if _applied.is_empty():
		return ""
	var diff_script: Variant = _load_diff_script()
	if diff_script == null:
		return ""
	var result: Variant = diff_script.check(_applied)
	if result is Dictionary:
		return String((result as Dictionary).get("fingerprint", ""))
	return ""


# ---------------------------------------------------------------------------
# 动态依赖解析（队友落地前后均可独立解析）
# ---------------------------------------------------------------------------

func _create_watcher() -> Node:
	if _watcher_factory.is_valid():
		var watcher_value: Variant = _watcher_factory.call(_applied)
		if watcher_value is Node:
			add_child(watcher_value)
			return watcher_value
		return null
	const WATCHER_PATH := "res://scripts/studio/studio_live_watcher.gd"
	if not ResourceLoader.exists(WATCHER_PATH):
		return null
	var script_value: Variant = load(WATCHER_PATH)
	if not (script_value is GDScript):
		return null
	var watcher: Node = (script_value as GDScript).new()
	add_child(watcher)
	return watcher


func _load_diff_script() -> Variant:
	const DIFF_PATH := "res://scripts/studio/studio_live_diff.gd"
	if not ResourceLoader.exists(DIFF_PATH):
		return null
	var script_value: Variant = load(DIFF_PATH)
	if not (script_value is GDScript):
		return null
	var script: GDScript = script_value
	if not script.has_script_method("check"):
		return null
	return script
