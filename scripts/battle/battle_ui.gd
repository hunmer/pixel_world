## battle/battle_ui.gd — 战场屏幕空间 UI 装配层（从 scenes/battle.gd 抽出，2026-11 再拆分）
##
## 职责（装配层 + 共用面板面）：
##   - 信号面 / Callable 注入面 / 控件别名的持有者（契约兼容）
##   - build()：按序装配 HUD 侧栏 → 菜单/预览容器 → 演出层
##   - 共用屏幕空间容器与面板：menu_container / preview_container /
##     战斗预览面板 / 技能预览面板（贴侧栏左侧，避开右侧栏）
##   - toast / 退出战斗按钮 / 偏好面板容器 / 鼠标命中 UI 检测
##   - 开战名牌/Boss 横幅与胜利/失败/章节末结算演出（ResultPresentation）包装
##   - 旧 show_result_banner 兼容入口（新演出用 play_result）
##
## 已按职责拆出的子模块（scripts/battle/，RefCounted + setup(ui) 注入宿主，
## 经 _ui duck-typed 访问注入面 —— 与拆分前本文件访问 self 等价）：
##   - BattleUiHud (RefCounted)        HUD 侧栏（回合/情报/托管/战场设置/日志 Tab +
##                                     阵营状态行 + 悬停情报文本 + Panku 日志接管）
##   - BattleUiUnitMenu (RefCounted)   单位行动菜单（攻击/技能/物品/交换/等待）+ 各级 picker
##   - BattleUiUnitDetail (RefCounted) 单位详情面板（右键查看任意单位完整信息）
##   - BattleUiBanner (RefCounted)     结果横幅
##
## 设计：从 battle.gd 抽出的 CanvasLayer（屏幕空间 UI 根）。不持有父场景引用；
## board / grid / unit_sprites / turn 由 battle.gd 在 setup() 注入；
## 战斗演出 / 状态机修改（mode / selected_unit / _pending_move_undo / hasActed）/
## 胜负判定 / 取消移动 / 选中单位 / 结束行动收尾 全部通过 Callable 回交 battle.gd，
## 保持状态机核心不外移。
##
## 公开 API（battle.gd 调用）：
##   setup(board, grid, unit_sprites, turn)
##   build(end_turn_cb, toggle_hosting_cb, open_pref_cb)
##   show_info_at(x, y)
##   open_unit_menu(u, at_pos, from_pos)
##   is_over_ui(screen_pos) -> bool
##   set_phase_text(text, color)
##   disable_end_turn(disabled)
##   show_result_banner(text, color)  # 旧入口；新演出用 play_result
##   play_opening(victory, defeat)
##   play_result(result, data = {}, survivors = [], defeated = [])
##   play_chapter_result(data = {}, survivors = [])
##   skip_presentation()
##   is_presentation_active() -> bool
##   update_unit_sprite(u)            # 菜单里改了单位状态后刷新对应 sprite
##   has_open_menu() -> bool          # 输入路径判断菜单是否打开
##
## Callable 注入面（battle.gd setup 后赋值）：
##   on_resolve_combat(attacker, defender, on_done_cb)
##   on_resolve_skill(caster, targets, skill_id)
##   on_resolve_item(user, targets, entry)
##   on_finish_player_action(u)
##   on_clear_selection()
##   on_clear_pending_move_undo()
##   on_cancel_move()
##   on_select_unit(u)
##   on_set_mode(m: int)
##   on_record_action(label) / on_rewind_action(index)  # 【记录】Tab
##
## SRPG 全幅 HUD（ui/srpg/srpg_battle_hud.gd，默认开启 `srpg_ui`）：
##   战场情报在居中弹窗中展示（含日志、记录、托管和设置），
##   行动序、指令、角落信息和底部预测条由 SrpgBattleHud 渲染。
##   模型由 battle.gd 经 on_build_hud_model 提供并以 on_hud_signature 变化检测增量刷新；
##   预测条数值只来自 CombatSystem/SkillSystem.preview（SrpgBattleAdapter 翻译）。
##   HUD 动作经本层转发：on_hud_select_unit / on_hud_command / on_hud_undo。
class_name BattleUI
extends CanvasLayer

const ResultPresentationScript = preload("res://scripts/battle/result_presentation.gd")
# 用预加载脚本作类型，避免干净 headless 尚未生成 global class cache 时无法解析。
const BattleUiHudScript = preload("res://scripts/battle/battle_ui_hud.gd")
const BattleUiUnitMenuScript = preload("res://scripts/battle/battle_ui_unit_menu.gd")
const BattleUiUnitDetailScript = preload("res://scripts/battle/battle_ui_unit_detail.gd")
const BattleUiBannerScript = preload("res://scripts/battle/battle_ui_banner.gd")
const BattleUiPreviewScript = preload("res://scripts/battle/battle_ui_preview.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const UIFactoryScript = preload("res://scripts/ui/ui_factory.gd")
const SrpgBattleHudScript = preload("res://ui/srpg/srpg_battle_hud.gd")
const SrpgUiScript = preload("res://ui/srpg/srpg_ui.gd")
const SrpgBattleAdapterScript = preload("res://scripts/battle/srpg_battle_adapter.gd")

## 开战/结算演出事件；场景集成者连接这些信号驱动音效与单位视觉钩子。
signal loot_shown(entry: Dictionary, index: int)
signal cheer_requested(unit: Dictionary)
signal collapse_requested(unit: Dictionary)
signal presentation_sound_requested(cue: StringName)
signal opening_finished(skipped: bool)
signal result_finished(result: StringName, skipped: bool)
signal presentation_finished(kind: StringName, skipped: bool)
signal immersive_presentation_changed(enabled: bool)

# ---- 注入的只读引用 ----
var board: IsoBoard
## 可选：柱顶高度函数（BattlefieldRenderer.visual_top_level，B2 等距方块模式注入）
var level_fn: Callable = Callable()
## B1/B2 统一注入 cell → 屏幕坐标，避免 B1 没有 IsoBoard 时菜单定位中断。
var cell_screen_fn: Callable = Callable()
var grid: GridSystem
var unit_sprites: Dictionary
var turn: TurnManager
## 真实战场目标，由场景装配时注入；不从画廊复制示例目标。
var chapter: Dictionary = {}

# ---- Callable 注入面 ----
var on_resolve_combat: Callable
var on_resolve_skill: Callable
var on_resolve_item: Callable
var on_finish_player_action: Callable
var on_clear_selection: Callable
var on_clear_pending_move_undo: Callable
var on_cancel_move: Callable
var on_select_unit: Callable
var on_set_mode: Callable
var on_show_support_range: Callable
var on_clear_support_range: Callable
## 每次取消预览递增，阻止已经取消的协程落地行动。
var action_preview_revision: int = 0
## 行动记录（battle.gd 注入）：on_record_action(label) 记一条已结算行动；
## on_rewind_action(index) 点击记录条目回退（0-based，恢复到该行动之前）。
var on_record_action: Callable
var on_rewind_action: Callable
## SRPG 全幅 HUD 注入面（battle.gd）：on_hud_signature() -> String（变化才重建模型）、
## on_build_hud_model() -> Dictionary、on_hud_select_unit(unit_id)、on_hud_command(command_id, unit_id)、
## on_hud_undo()。
var on_hud_signature: Callable
var on_build_hud_model: Callable
var on_hud_select_unit: Callable
var on_hud_command: Callable
var on_hud_undo: Callable
## 目标菜单点选后，由战斗场景复查行动有效性。
var on_attack_target_selected: Callable
## 新 UI 开关：默认全幅 HUD + 情报弹窗；置 false 回旧常驻侧栏布局。
var srpg_ui := true
var srpg_hud: Control = null
## 新布局：旧详情卡默认收起（预测条为主），置 true 恒展开。
var srpg_preview_detail: bool = false
var _intel_previous_focus: Control
var _preview_detail_request: Dictionary = {}
var _hud_signature_cache := ""
var _srpg_forecast: Dictionary = {}
var _end_turn_cb: Callable = Callable()
var _toggle_hosting_cb: Callable = Callable()

# ---- 子模块（build 时创建并注入宿主） ----
var _hud: BattleUiHudScript = null
var _menu: BattleUiUnitMenuScript = null
var _detail: BattleUiUnitDetailScript = null
var _banner: BattleUiBannerScript = null
var _preview: BattleUiPreviewScript = null

# ---- 控件（HUD 别名：build 后指向 hud 模块持有的同一实例；契约测试直戳） ----
var phase_label: Label
var end_turn_btn: Button
var info_label: Label
var menu_container: Control
var preview_container: Control
var immersive_toggle: CheckButton = null
var _turn_status_labels: Dictionary = {}
var result_presentation: ResultPresentationScript
## 【托管】Tab 内容盒（hud 模块别名；退出战斗按钮按需追加到这里）
var _host_tab: VBoxContainer = null

# ---- 侧边栏几何 ----
## 侧栏宽度：与世界 side_panel.PANEL_WIDTH 对齐 —— B1 就地模式下世界相机已按
## 该宽度预留右侧取景（main.gd: _cam.reserved_right_px = GameHud.SIDE_PANEL_WIDTH），
## 战斗侧栏同宽覆盖世界侧栏，取景刚好对齐；B2 由 battle.gd 设置 reserved_right_px。
const SIDEBAR_WIDTH := 360.0


func setup(p_board: IsoBoard, p_grid: GridSystem, p_unit_sprites: Dictionary, p_turn: TurnManager) -> void:
	board = p_board
	grid = p_grid
	unit_sprites = p_unit_sprites
	turn = p_turn


func _process(_delta: float) -> void:
	# HUD 每帧刷新（阵营状态签名检测 + 挂起日志落盘），见 battle_ui_hud.gd。
	if _hud != null:
		_hud.process_tick()
	_refresh_srpg_hud()


func _on_immersive_presentation_toggled(enabled: bool) -> void:
	Settings.set_battle_immersive_presentation(enabled)
	immersive_presentation_changed.emit(enabled)
	print("[BattleUI] 沉浸式演出 → %s" % ("开启" if enabled else "关闭"))


# ============================================================
# 装配（子节点顺序必须保持：侧栏 → 菜单容器 → 预览容器 → 演出层）
# ============================================================
func build(end_turn_cb: Callable, toggle_hosting_cb: Callable, open_pref_cb: Callable) -> void:
	name = "UI"
	# B1 就地模式：世界 HUD（GameHud，layer=100，含右侧 side_panel）仍在树上，
	# 战斗侧栏与之同宽对齐并压在其上；B2 独立场景无世界 HUD，直接独占右侧。
	layer = 101
	_end_turn_cb = end_turn_cb
	_toggle_hosting_cb = toggle_hosting_cb
	# HUD 侧栏（回合/情报/托管/战场设置/日志）—— battle_ui_hud.gd
	_hud = BattleUiHudScript.new()
	_hud.setup(self)
	_hud.build(end_turn_cb, toggle_hosting_cb, open_pref_cb,
		_on_set_host_btn, _on_immersive_presentation_toggled)
	# 控件别名：与 hud 模块持有同一实例（battle.gd / 契约测试经本层访问）
	phase_label = _hud.phase_label
	end_turn_btn = _hud.end_turn_btn
	info_label = _hud.info_label
	immersive_toggle = _hud.immersive_toggle
	_turn_status_labels = _hud.turn_status_labels
	_host_tab = _hud.host_tab
	if srpg_ui:
		srpg_hud = SrpgBattleHudScript.new()
		srpg_hud.name = "SrpgHud"
		srpg_hud.connect("action_requested", Callable(self, "_on_srpg_hud_action"))
		add_child(srpg_hud)
	# 菜单/预览容器（屏幕空间，用于动态添加）
	menu_container = Control.new()
	menu_container.set_anchors_preset(Control.PRESET_FULL_RECT)
	menu_container.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(menu_container)
	preview_container = Control.new()
	preview_container.set_anchors_preset(Control.PRESET_FULL_RECT)
	preview_container.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(preview_container)
	if srpg_ui:
		move_child(_hud.sidebar, -1)
		_hud.sidebar.visibility_changed.connect(_on_intel_visibility_changed)
	# 单位行动菜单 / 单位详情 / 结果横幅 —— 对应拆分模块（均只持宿主引用）
	_menu = BattleUiUnitMenuScript.new()
	_menu.setup(self)
	_detail = BattleUiUnitDetailScript.new()
	_detail.setup(self)
	_banner = BattleUiBannerScript.new()
	_banner.setup(self)
	_preview = BattleUiPreviewScript.new()
	_preview.setup(self)
	_ensure_result_presentation()


## 顶部精简状态刷新（阵营/存活/行动/HP）—— 薄委托到 hud 模块（见 battle_ui_hud.gd）。
func refresh_turn_status() -> void:
	if _hud != null:
		_hud.refresh_turn_status()


## 【记录】Tab 重渲染 —— 薄委托到 hud 模块；labels 由 battle.gd 推送。
func refresh_action_history(labels: Array, remaining := -1) -> void:
	if _hud != null:
		_hud.refresh_action_history(labels, remaining)


## battle.gd 注入：把 host_btn 交给 turn_director（battle.gd 持有 director 引用）。
var _on_set_host_btn: Callable
func set_host_btn_callback(cb: Callable) -> void:
	_on_set_host_btn = cb


# ---- 战旗持久化辅助 UI ----
var _exit_btn: Button = null
var _toast: Label = null

## battle.gd 注入「退出战斗」回调：有存档身份的 B2 战斗显示（返回 return_to 场景）。
## 按钮追加到侧栏【托管】Tab；侧栏未建好时兜底直接挂层。
func set_exit_callback(cb: Callable) -> void:
	if not cb.is_valid():
		return
	if srpg_ui and _host_tab != null:
		var exit_button := SrpgUiScript.button("退出战斗", "", ComponentThemeScript.SRPG_PLAQUE_DANGER)
		exit_button.hover_sfx_enabled = false
		exit_button.click_sfx_enabled = false
		_exit_btn = exit_button
	else:
		_exit_btn = UIFactoryScript.button()
		_exit_btn.text = "⏏ 退出战斗"
	_exit_btn.pressed.connect(cb)
	if _host_tab != null:
		_host_tab.add_child(_exit_btn)
	else:
		add_child(_exit_btn)


## 顶部居中提示条（保存失败 / 续玩通知等），3 秒后自动淡出。
func show_toast(text: String) -> void:
	if _toast != null and is_instance_valid(_toast):
		_toast.queue_free()
	_toast = UIFactoryScript.outline_label(text, 13, UIThemeScript.TOAST_COLOR, 4)
	_toast.set_anchors_preset(Control.PRESET_CENTER_TOP)
	_toast.offset_left = -280.0
	_toast.offset_right = 280.0
	_toast.offset_top = 12.0
	_toast.offset_bottom = 52.0
	_toast.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_toast.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_toast.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	add_child(_toast)
	var tw := _toast.create_tween()
	tw.tween_interval(3.0)
	tw.tween_property(_toast, "modulate:a", 0.0, 1.0)
	tw.tween_callback(_toast.queue_free)


## 偏好面板容器（由 battle.gd _open_pref_panel 使用，因为偏好数据在 turn_director）。
## battle.gd 在 build 后通过 get_pref_panel_container() 拿到这个 Control 再 add_child。
func get_pref_panel_container() -> Control:
	var pref_panel := Control.new()
	pref_panel.set_anchors_preset(Control.PRESET_FULL_RECT)
	pref_panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	pref_panel.visible = false
	add_child(pref_panel)
	return pref_panel


## 情报容器（沉浸演出期隐藏/恢复用）。
func get_sidebar() -> Control:
	if _hud != null and _hud.sidebar != null and is_instance_valid(_hud.sidebar):
		return _hud.sidebar
	return null


func set_sidebar_visible(visible: bool) -> void:
	var sidebar := get_sidebar()
	if sidebar != null:
		sidebar.visible = visible


func toggle_sidebar() -> void:
	set_sidebar_visible(not is_sidebar_visible())


## 展开 / 收起旧详情卡（新布局的可展开详情；旧布局恒展开）。
func set_preview_detail(visible: bool) -> void:
	srpg_preview_detail = visible
	_sync_preview_detail()


func is_sidebar_visible() -> bool:
	var sidebar := get_sidebar()
	return sidebar != null and sidebar.visible


func is_intel_modal_open() -> bool:
	var panel := get_sidebar()
	return srpg_ui and panel != null and panel.is_visible_in_tree()


func _on_intel_visibility_changed() -> void:
	if not is_inside_tree() or is_queued_for_deletion():
		return
	var open := is_intel_modal_open()
	if open:
		_intel_previous_focus = get_viewport().gui_get_focus_owner()
	for background: Control in [srpg_hud, menu_container, preview_container]:
		background.focus_behavior_recursive = Control.FOCUS_BEHAVIOR_DISABLED if open else Control.FOCUS_BEHAVIOR_INHERITED
	if open:
		_hud.modal_close_button.grab_focus()
	elif is_instance_valid(_intel_previous_focus):
		if _intel_previous_focus.is_visible_in_tree():
			_intel_previous_focus.grab_focus()
		_intel_previous_focus = null


# ============================================================
# SRPG 全幅 HUD（模型注入 + 动作转发；状态机仍全部回交 battle.gd）
# ============================================================
## 每帧按 battle.gd 给出的签名增量刷新（签名相同不重建，避免每帧重建按钮）。
func _refresh_srpg_hud() -> void:
	if not srpg_ui or srpg_hud == null or not is_instance_valid(srpg_hud):
		return
	if not on_build_hud_model.is_valid():
		return
	if on_hud_signature.is_valid():
		var signature: Variant = on_hud_signature.call()
		if signature == _hud_signature_cache:
			return
		_hud_signature_cache = signature
	update_hud()


## 立即用 on_build_hud_model 重建 HUD；当前预测条随模型一起下发（避免重建时被清空）。
func update_hud() -> void:
	if not srpg_ui or srpg_hud == null or not is_instance_valid(srpg_hud):
		return
	if not on_build_hud_model.is_valid():
		return
	var model: Variant = on_build_hud_model.call()
	if not model is Dictionary:
		return
	model["forecast"] = _srpg_forecast
	srpg_hud.call("set_model", model)


## 预测条：只接受 SrpgBattleAdapter 从权威 preview 结果翻译出的模型。
func srpg_set_forecast(model: Dictionary) -> void:
	_srpg_forecast = model
	if _hud != null:
		_hud.set_forecast_summary(model)
	if srpg_ui and srpg_hud != null and is_instance_valid(srpg_hud):
		srpg_hud.call("set_forecast", model)


func srpg_clear_forecast() -> void:
	_srpg_forecast = {}
	if _hud != null:
		_hud.set_forecast_summary(_srpg_forecast)
	if srpg_ui and srpg_hud != null and is_instance_valid(srpg_hud):
		srpg_hud.call("clear_forecast")


func get_srpg_forecast() -> Dictionary:
	return _srpg_forecast


func _on_srpg_hud_action(action: String, payload: Dictionary) -> void:
	match action:
		"battle.end_turn":
			if _end_turn_cb.is_valid():
				_end_turn_cb.call()
		"battle.host":
			if _toggle_hosting_cb.is_valid():
				_toggle_hosting_cb.call()
		"battle.select_unit":
			if on_hud_select_unit.is_valid():
				on_hud_select_unit.call(String(payload.get("unit_id", "")))
		"battle.command":
			if on_hud_command.is_valid():
				on_hud_command.call(String(payload.get("command_id", "")), String(payload.get("unit_id", "")))
		"battle.undo":
			if on_hud_undo.is_valid():
				on_hud_undo.call()
		"battle.weapon":
			# 战斗内换武器无权威接口：预测条已禁用该按钮（can_change_weapon=false）。
			pass
		_:
			pass


## 玩家确认攻击后关闭预览，再进入结算。
func confirm_attack(attacker: Dictionary, defender: Dictionary) -> void:
	cancel_action_preview()
	_menu.confirm_attack(attacker, defender)


## HUD 指令入口（battle.gd 分发后调用）：攻击目标选择 / 技能选择 / 物品选择。
func open_attack_target_picker(u: Dictionary, targets: Array) -> void:
	_menu._open_attack_target_picker(u, targets)


func preview_attack(attacker: Dictionary, defender: Dictionary) -> void:
	_menu.preview_attack(attacker, defender)


func open_skill_picker(u: Dictionary) -> void:
	_menu._open_skill_picker(u)


func is_picking_skill_target() -> bool:
	return _menu != null and _menu.is_picking_skill_target()


func select_skill_target(unit_id: StringName) -> void:
	_menu.select_skill_target(unit_id)


func open_item_picker(u: Dictionary) -> void:
	_menu._open_item_picker(u)


## 攻击目标清单：与行动菜单同口径（敌对、存活、武器射程内、从当前位置起算）。
func attack_targets_for(u: Dictionary, from_pos: Vector2i) -> Array:
	var targets: Array = []
	var ar := ProfessionData.unit_attack_range(u)
	for other in grid.units.values():
		if other.faction == u.faction or other.isDead:
			continue
		var dist := absi(other.position.x - from_pos.x) + absi(other.position.y - from_pos.y)
		if dist >= ar[0] and dist <= ar[1]:
			targets.append(other)
	return targets


# ============================================================
# 鼠标命中 UI 检测（_input 用）
# ============================================================
func is_over_ui(screen_pos: Vector2) -> bool:
	if is_intel_modal_open():
		return true
	for child in get_children():
		if _hit_ui(child, screen_pos):
			return true
	return false


func _hit_ui(node: Node, screen_pos: Vector2) -> bool:
	if node is Control and node.mouse_behavior_recursive == Control.MOUSE_BEHAVIOR_DISABLED:
		return false
	var interactive := node is Button or node is OptionButton or node is ItemList \
		or node is ScrollContainer or node is Slider or node is SpinBox \
		or node is LineEdit or node is TextEdit or node is Panel \
		or node is PanelContainer  # 侧栏本体（mouse_filter=STOP）要拦截战场点击
	if interactive and (node as Control).is_visible_in_tree():
		if (node as Control).get_global_rect().has_point(screen_pos):
			return true
	for child in node.get_children():
		if _hit_ui(child, screen_pos):
			return true
	return false


var _hover_unit_signature: Array = []


func show_hovered_unit(unit: Dictionary) -> void:
	if not srpg_ui or srpg_hud == null:
		return
	var signature := []
	if not unit.is_empty():
		signature = [unit.id, unit.name, unit.classId, unit.get(&"characterId", &""),
			unit.get(&"level", 1), unit.hp, EquipmentData.capacity_hp(unit),
			unit.get(&"mp", 0), EquipmentData.capacity_mp(unit)]
	if signature == _hover_unit_signature:
		return
	_hover_unit_signature = signature
	srpg_hud.set_hovered_unit(SrpgBattleAdapterScript.unit_hud_model(unit) if not unit.is_empty() else {})


func show_support_range(unit: Dictionary, skill_id: StringName) -> void:
	if on_show_support_range.is_valid():
		on_show_support_range.call(unit, skill_id)


func clear_support_range() -> void:
	if on_clear_support_range.is_valid():
		on_clear_support_range.call()


## 预览确认期的攻击配对（battle.gd _process 据此维持背击/追击战场标记）。
var _preview_engagement_pair: Dictionary = {}


func cancel_action_preview() -> void:
	action_preview_revision += 1
	close_preview()
	clear_support_range()


func has_open_menu() -> bool:
	return menu_container.get_child_count() > 0


func has_action_submenu() -> bool:
	return _menu.submenu_open or not _preview_detail_request.is_empty()


func go_back_in_action_menu() -> bool:
	return _menu.go_back()


## 飘字容器（战斗演出 _spawn_float_text 用 —— 飘字叠加在预览面板同层）。
func get_float_text_container() -> Control:
	return preview_container


# ============================================================
# 回合标签 / 结束回合按钮
# ============================================================
func set_phase_text(text: String, color: Color) -> void:
	phase_label.text = text
	phase_label.add_theme_color_override("font_color", color)


func disable_end_turn(disabled: bool) -> void:
	end_turn_btn.disabled = disabled


# ============================================================
# 单位信息悬浮（面板内容在 hud 模块）
# ============================================================
func show_info_at(x: int, y: int) -> void:
	_hud.show_info_at(x, y)


# ============================================================
# 单位详情面板（面板在 battle_ui_unit_detail 模块）
# ============================================================
func open_unit_detail(u: Dictionary) -> void:
	_detail.open_unit_detail(u)


func close_unit_detail() -> void:
	_detail.close_unit_detail()


func is_unit_detail_open() -> bool:
	return _detail.is_unit_detail_open()


# ============================================================
# 单位行动菜单（菜单/picker 在 battle_ui_unit_menu 模块）
# ============================================================
func open_unit_menu(u: Dictionary, at_pos: Vector2i, _from_pos: Vector2i) -> void:
	_menu.open_unit_menu(u, at_pos, _from_pos)


func handle_action_menu_shortcut(key: Key) -> bool:
	return _menu.handle_action_shortcut(key)


## 菜单里改了单位状态后刷新对应 sprite。
func update_unit_sprite(u: Dictionary) -> void:
	if unit_sprites.has(u.id):
		(unit_sprites[u.id] as UnitSprite3D).update_state()


## 技能效果预览面板。仿 _show_preview_panel（贴侧栏左侧，避开右侧 360 宽侧栏）。
## 同时把 SkillSystem.preview 的权威结果翻成底部预测条（技能无确认键：自动执行流不变）。
func _show_skill_preview(caster: Dictionary, target: Dictionary, skill_id: StringName) -> void:
	if _preview_detail_wanted():
		_preview.show_skill(caster, target, skill_id)
	else:
		close_preview()
	_preview_detail_request = { &"kind": &"skill", &"a": caster, &"b": target, &"skill": skill_id }
	srpg_set_forecast(SrpgBattleAdapterScript.forecast_skill(
		caster, target, skill_id, SkillSystem.preview(caster, target, skill_id), grid))


## 旧布局恒弹出详情卡；新布局按显式详情开关决定。
func _preview_detail_wanted() -> bool:
	return not srpg_ui or srpg_preview_detail


## 详情开关变化时同步详情卡（重建时预测条与配对一并恢复）。
func _sync_preview_detail() -> void:
	if not srpg_ui or _preview_detail_request.is_empty():
		return
	var has_card := false
	for c in preview_container.get_children():
		if not c.is_queued_for_deletion():
			has_card = true
	if _preview_detail_wanted() == has_card:
		return
	var req: Dictionary = _preview_detail_request
	if _preview_detail_wanted():
		if StringName(req.get(&"kind", &"")) == &"combat":
			_show_preview_panel(req[&"a"], req[&"b"], req[&"prev"])
		else:
			_show_skill_preview(req[&"a"], req[&"b"], StringName(req[&"skill"]))
	else:
		for c in preview_container.get_children():
			preview_container.remove_child(c)
			c.queue_free()


# ============================================================
# 通用：关闭菜单 / 关闭预览 / 预览面板
# ============================================================
func close_preview() -> void:
	# 关闭预览即解除战场标记兜底数据源（取消/技能切换/结算前都会走到这里）。
	_preview_engagement_pair = {}
	_preview_detail_request = {}
	for c in preview_container.get_children():
		preview_container.remove_child(c)
		c.queue_free()
	srpg_clear_forecast()


## 预测条 / 预览面板是否有内容（ESC 取消路径与契约测试用）。
func is_preview_open() -> bool:
	return preview_container.get_child_count() > 0


## 关菜单：free 掉控件 + 若当前是 MENU 态则回到 IDLE（mode 由 battle.gd 改）。
func close_menu() -> void:
	_menu.clear_menu_state()
	for c in menu_container.get_children():
		menu_container.remove_child(c)
		c.queue_free()
	# mode 复位交给 battle.gd：通过 on_menu_closed 回调。
	# 但原代码只在 mode==MENU 时复位；这里统一通知 battle.gd。
	if _on_menu_closed.is_valid():
		_on_menu_closed.call()


var _on_menu_closed: Callable
func set_menu_closed_callback(cb: Callable) -> void:
	_on_menu_closed = cb


func _show_preview_panel(attacker: Dictionary, defender: Dictionary, prev: Dictionary) -> void:
	# 新全幅布局：底部预测条是主读数，旧 BattlePreviewCard 仅作可展开详情（默认不占战场）；
	# 旧布局仍直接弹出详情卡。show_combat 内部 _shell 会先 close_preview（清旧面板/预测条），
	# 故配对与预测条都在之后记录。
	if _preview_detail_wanted():
		_preview.show_combat(attacker, defender, prev)   # 内部 close_preview 会清请求，故请求在其后记录
	else:
		close_preview()
	_preview_detail_request = { &"kind": &"combat", &"a": attacker, &"b": defender, &"prev": prev }
	# 待确认的配对同时供战场标记使用；close_preview 清空。
	_preview_engagement_pair = { &"attacker": attacker, &"defender": defender }
	# 底部预测条：同一份 CombatSystem.preview 结果（反击/追击/背击/夹击全部保留），
	srpg_set_forecast(SrpgBattleAdapterScript.forecast_combat(attacker, defender, prev, grid))


## 预览确认期只读取（attack picker 确认窗口内战场标记的兜底数据源）。
func preview_engagement_pair() -> Dictionary:
	return _preview_engagement_pair


# ============================================================
# 开战 / 胜负 / 章节末演出（公开给 battle.gd 集成）
# ============================================================
func _ensure_result_presentation() -> ResultPresentationScript:
	if is_instance_valid(result_presentation):
		return result_presentation
	result_presentation = ResultPresentationScript.new()
	result_presentation.name = "ResultPresentation"
	add_child(result_presentation)
	result_presentation.loot_shown.connect(func(entry: Dictionary, index: int): loot_shown.emit(entry, index))
	result_presentation.cheer_requested.connect(func(unit: Dictionary): cheer_requested.emit(unit))
	result_presentation.collapse_requested.connect(func(unit: Dictionary): collapse_requested.emit(unit))
	result_presentation.sound_requested.connect(_on_presentation_sound_requested)
	result_presentation.opening_finished.connect(_on_opening_finished)
	result_presentation.result_finished.connect(_on_result_finished)
	return result_presentation


func play_opening(victory: String, defeat: String) -> void:
	var presentation := _ensure_result_presentation()
	# 无窗口运行的场景契约在下一帧自动确认，仍走同一条开场完成链。
	if DisplayServer.get_name() == "headless":
		presentation.confirm_opening.call_deferred()
	await presentation.play_opening(victory, defeat, self)


func is_showing_objectives() -> bool:
	return is_instance_valid(result_presentation) and result_presentation.is_showing_objectives()


## data 复用逻辑层现有结果：{ loot, exp, gold, chapter_end, chapter_title, title, return_hint }。
## survivors/defeated 仅用于发出视觉钩子，演出不改 UnitData 或 UnitSprite3D。
func play_result(result: StringName, data: Dictionary = {}, survivors: Array = [], defeated: Array = []) -> void:
	if is_instance_valid(phase_label):
		set_phase_text("胜利 · 结算" if result in [&"win", &"victory"] else "战斗结束 · 等待返回", Color(0.55, 0.95, 0.66) if result in [&"win", &"victory"] else Color(0.95, 0.48, 0.48))
	if is_instance_valid(end_turn_btn):
		disable_end_turn(true)
	await _ensure_result_presentation().play_result(result, data, survivors, defeated)


func play_chapter_result(data: Dictionary = {}, survivors: Array = []) -> void:
	if is_instance_valid(phase_label):
		set_phase_text("章节完成 · 结算", Color(1.0, 0.86, 0.48))
	if is_instance_valid(end_turn_btn):
		disable_end_turn(true)
	await _ensure_result_presentation().play_chapter_result(data, survivors)


func skip_presentation() -> void:
	_ensure_result_presentation().skip()


func is_presentation_active() -> bool:
	return is_instance_valid(result_presentation) and result_presentation.is_playing()


func _on_presentation_sound_requested(cue: StringName) -> void:
	presentation_sound_requested.emit(cue)


func _on_opening_finished(skipped: bool) -> void:
	opening_finished.emit(skipped)
	presentation_finished.emit(&"opening", skipped)


func _on_result_finished(result: StringName, skipped: bool) -> void:
	result_finished.emit(result, skipped)
	presentation_finished.emit(result, skipped)


# ============================================================
# 结果横幅（旧 API 保留；面板在 battle_ui_banner 模块）
# ============================================================
func show_result_banner(text: String, color: Color) -> void:
	_banner.show_result_banner(text, color)
