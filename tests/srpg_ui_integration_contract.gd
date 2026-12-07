## tests/srpg_ui_integration_contract.gd — 新 SRPG UI（ui/srpg）接入真实冒险与战棋流程的契约。
##
## 运行：`godot --headless --path . --script res://tests/srpg_ui_integration_contract.gd`
## 用真实 CampaignSession（临时目录 user://srpg_ui_integration_tmp）替换同名 autoload，
## 从默认入口 Campaign.tscn（srpg_ui 默认 true）出发，**按真实新路径按钮的 payload** 驱动：
## ①无档标题 → 新建档案 → 战略地图（真实 6 关 / 解锁状态 / 胜利条件 / 战场简报）
## ②整备：真实名册 / 背包网格 + 选中条目 / 右栏装备槽弹层「装备」payload(entry_id) 真实落盘 / 「卸下」
## ③整备 → 商店（兼容旧屏）→ ESC 回整备；技能树占位不消费资源
## ④整备出击 → 直接出征（battle_requested + 真实出征快照，不经战前简报）→ B2 战场
## ⑤战场：全幅 HUD 模型 / 侧栏默认隐藏 / 相机不预留 / 头像真实立绘 / 预测条权威序列 /
##   详情卡可展开 / HUD 待机指令走真实状态机 / 放弃出征幂等结算 → 回冒险「结算」屏 → 继续
## ⑥B1 世界内联战斗：世界相机预留清零 + 世界 HUD 左右栏隐藏 + 平移基准按相机预留 → 退出恢复
## ⑦设置：设置页写入真实 Settings，支持恢复默认。
extends SceneTree

const CampaignScene = preload("res://scenes/Campaign.tscn")
const SessionScript = preload("res://scripts/campaign/campaign_session.gd")
const WorldToChapter = preload("res://scripts/core/world_to_chapter.gd")
const IsoProjection = preload("res://scripts/iso/iso_projection_3d.gd")
const AIDifficultyScript = preload("res://scripts/systems/ai_difficulty.gd")

const ROOT := "user://srpg_ui_integration_tmp"
const LEVEL0 := "plains_skirmish"
## 开发者偏好文件：headless 验收不得改写（StartupConfig 会随真实场景切换记录 last_scene；
## Settings 会随设置操作落盘）—— 测试前按字节备份，结束后无条件恢复。
const STARTUP_CFG := "res://config/startup.cfg"
const SETTINGS_CFG := "user://settings.cfg"

var failures := 0
var _battle_requested: Array = []
var _settings: Node
var _saved_inline := true
var _saved_immersive := false
var _saved_enemy_difficulty := &"normal"
var _saved_host_difficulty := &"normal"
var _saved_fullscreen := false
var _saved_volumes := {}
var _file_backups: Dictionary = {}


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	if condition:
		return
	failures += 1
	push_error(message)


func _buttons(node: Node) -> Array:
	var out: Array = []
	if node is Button:
		out.append(node)
	for c in node.get_children():
		out.append_array(_buttons(c))
	return out


func _button_by_text(node: Node, text: String) -> Button:
	for b in _buttons(node):
		if String(b.text).strip_edges() == text:
			return b
	return null


func _cleanup_dir() -> void:
	var dir := DirAccess.open(ROOT)
	if dir == null:
		return
	for f in dir.get_files():
		dir.remove(f)
	DirAccess.remove_absolute(ProjectSettings.globalize_path(ROOT))


func _read_bytes(abs_path: String) -> PackedByteArray:
	if not FileAccess.file_exists(abs_path):
		return PackedByteArray()
	return FileAccess.get_file_as_bytes(abs_path)


func _backup_file(res_path: String) -> void:
	_file_backups[res_path] = {
		"abs": ProjectSettings.globalize_path(res_path),
		"existed": FileAccess.file_exists(ProjectSettings.globalize_path(res_path)),
		"bytes": _read_bytes(ProjectSettings.globalize_path(res_path)),
	}


func _restore_file(res_path: String) -> void:
	if not _file_backups.has(res_path):
		return
	var backup: Dictionary = _file_backups[res_path]
	var abs_path := String(backup.get("abs", ""))
	if not bool(backup.get("existed", false)):
		if FileAccess.file_exists(abs_path):
			DirAccess.remove_absolute(abs_path)
		return
	var file := FileAccess.open(abs_path, FileAccess.WRITE)
	if file == null:
		push_error("[srpg_ui_integration] 无法恢复 %s（%d）" % [res_path, FileAccess.get_open_error()])
		failures += 1
		return
	file.store_buffer(backup.get("bytes", PackedByteArray()))
	file.close()


func _run() -> void:
	await process_frame
	_backup_file(STARTUP_CFG)
	_backup_file(SETTINGS_CFG)
	_settings = root.get_node_or_null("Settings")
	_expect(_settings != null, "Settings autoload 缺失")
	_saved_inline = bool(_settings.get("battle_inline_mode")) if _settings != null else true
	_saved_immersive = bool(_settings.get("battle_immersive_presentation")) if _settings != null else false
	_saved_enemy_difficulty = StringName(_settings.get("enemy_ai_difficulty")) if _settings != null else &"normal"
	_saved_host_difficulty = StringName(_settings.get("host_ai_difficulty")) if _settings != null else &"normal"
	if _settings != null:
		_saved_fullscreen = bool(_settings.get("fullscreen"))
		for key in ["music_volume", "effects_volume", "system_volume"]:
			_saved_volumes[key] = _settings.get_volume(key)
	# 真实会话（临时目录）替换同名 autoload：--script 模式下项目 autoload 仍会启动，
	# 不摘会被自动改名导致 UI 取到真实服务。
	var existing := root.get_node_or_null("CampaignSession")
	if existing != null:
		root.remove_child(existing)
		existing.free()
	# 隔离全局按钮音效（同 campaign_ui_contract：headless 下按钮密集 emit 只会造成 playback 泄漏）。
	var sfx := root.get_node_or_null("Sfx")
	if sfx != null and node_added.is_connected(Callable(sfx, "_on_node_added")):
		node_added.disconnect(Callable(sfx, "_on_node_added"))
	var session: Node = SessionScript.new()
	session.base_dir = ROOT
	session.name = "CampaignSession"
	root.add_child(session)

	_cleanup_dir()
	await _test_campaign_to_battle(session)
	await _test_b1_world_layout()
	_test_forecast_authority()
	await _test_skilltree_geometry(session)

	# Settings：通过 setter 还原内存和音量总线，再按字节恢复原始文件。
	if _settings != null:
		_settings.set_battle_inline_mode(_saved_inline)
		_settings.set_battle_immersive_presentation(_saved_immersive)
		_settings.set_ai_difficulty("enemy", _saved_enemy_difficulty)
		_settings.set_ai_difficulty("host", _saved_host_difficulty)
		_settings.set_fullscreen(_saved_fullscreen)
		for key in _saved_volumes:
			_settings.set_volume(key, _saved_volumes[key])
		if bool(_settings.get("battle_inline_mode")) != _saved_inline or bool(_settings.get("battle_immersive_presentation")) != _saved_immersive \
				or StringName(_settings.get("enemy_ai_difficulty")) != _saved_enemy_difficulty or StringName(_settings.get("host_ai_difficulty")) != _saved_host_difficulty:
			failures += 1
			push_error("Settings 未完整还原")
	# 还原 Sfx 的全局按钮声挂接（Sfx._exit_tree 会再断开一次，需保持已连接）。
	if sfx != null and not node_added.is_connected(Callable(sfx, "_on_node_added")):
		node_added.connect(Callable(sfx, "_on_node_added"))
	_cleanup_dir()
	_restore_file(SETTINGS_CFG)
	_restore_file(STARTUP_CFG)
	if failures == 0:
		print("SRPG_UI_INTEGRATION_CONTRACT_OK")
	else:
		printerr("SRPG_UI_INTEGRATION_CONTRACT_FAILED: %d 处失败" % failures)
	quit(0 if failures == 0 else 1)


# ============================================================
# ①–⑤ 冒险 → 战场 → 冒险
# ============================================================
func _test_campaign_to_battle(session: Node) -> void:
	var campaign: Control = CampaignScene.instantiate() as Control
	if not campaign.has_signal("battle_requested"):
		_expect(false, "Campaign.tscn 未加载战役脚本")
		campaign.free()
		return
	root.add_child(campaign)
	current_scene = campaign
	campaign.battle_requested.connect(func(level_id: String) -> void: _battle_requested.append(String(level_id)))
	await process_frame
	await process_frame

	# ① 标题 → 原型难度选择 → 战前整备；冷启动回战略地图。
	_expect(bool(campaign.get("srpg_ui")), "默认入口应启用新 UI（srpg_ui=true）")
	_expect(campaign.call("srpg_screen_id") == "title", "无档应停在标题屏（实际 %s）" % str(campaign.call("srpg_screen_id")))
	_expect(campaign.find_child("Hub", true, false) != null and not (campaign.find_child("Hub", true, false) as Control).visible,
		"旧营地屏应保留为兼容入口且默认隐藏")
	var title_view: Control = campaign._srpg.get_view("title")
	_expect(title_view != null, "title 视图缺失")
	var start_btn: Button = title_view.find_child("StartButton", true, false) if title_view != null else null
	_expect(start_btn != null and not start_btn.disabled, "标题应有可用的 StartButton")
	if start_btn == null:
		return
	start_btn.pressed.emit()
	await process_frame
	var adventure_view: Control = campaign._srpg.get_view("new_adventure")
	_expect(campaign.call("srpg_screen_id") == "new_adventure" and adventure_view != null and adventure_view.visible,
		"title.start 应打开独立新冒险页")
	if adventure_view == null:
		return
	_expect(campaign.find_child("CampaignModal", true, false) == null
		and adventure_view.find_children("*", "LineEdit", true, false).is_empty(), "创建冒险无需输入名称")
	var back_event := InputEventAction.new()
	back_event.action = "ui_cancel"
	back_event.pressed = true
	campaign._unhandled_input(back_event)
	_expect(campaign.call("srpg_screen_id") == "title", "从标题进入的新冒险页按 Esc 返回标题")
	var title_saves := title_view.find_child("TitleSavesButton", true, false) as Button
	_expect(title_saves != null, "标题应有读取存档入口")
	title_saves.pressed.emit()
	var save_select: Control = campaign._srpg.get_view("saves")
	var new_button := save_select.find_child("NewSaveButton", true, false) as Button
	_expect(new_button != null and not new_button.disabled, "存档列表应保留新建入口")
	if new_button == null:
		return
	new_button.pressed.emit()
	_expect(adventure_view.visible and campaign._srpg.visible, "存档入口打开相同的新冒险页")
	campaign._unhandled_input(back_event)
	_expect(save_select.visible and campaign.call("srpg_screen_id") == "saves", "从存档列表进入的新冒险页按 Esc 返回存档列表")
	new_button.pressed.emit()
	await process_frame
	var veteran := adventure_view.find_child("Difficulty_veteran", true, false) as Button
	var legend := adventure_view.find_child("Difficulty_legend", true, false) as Button
	var customize := adventure_view.find_child("CustomDifficultyButton", true, false) as Button
	var create := adventure_view.find_child("CreateAdventureButton", true, false) as Button
	_expect(veteran != null and legend != null and customize != null and create != null, "难度页应有原型五档、确认和自定义")
	if veteran == null or legend == null or customize == null or create == null:
		return
	_expect(veteran.button_pressed and not legend.button_pressed, "默认推荐老兵")
	legend.mouse_entered.emit()
	_expect(adventure_view.get("_preview_id") == "legend" and veteran.button_pressed, "悬停预览不得修改档位选中态")
	legend.mouse_exited.emit()
	customize.pressed.emit()
	var editor := campaign.find_child("CampaignModal", true, false)
	_expect(editor != null, "自定义规则应打开独立弹窗")
	if editor == null:
		return
	_expect(editor.find_children("Rule_*", "Button", true, false).size() == 13, "应展示原型全部 13 个自定义选项")
	var death_rule := editor.find_child("Rule_permadeath_0", true, false) as Button
	var level_rule := editor.find_child("Rule_enemyLevel_4", true, false) as Button
	var undo_rule := editor.find_child("Rule_undo_1", true, false) as Button
	death_rule.pressed.emit()
	level_rule.pressed.emit()
	undo_rule.pressed.emit()
	(editor.find_child("Action_reset", true, false) as Button).pressed.emit()
	_expect((adventure_view.get("_overrides") as Dictionary).is_empty() and campaign.modal_open(), "恢复预设应清除覆盖并留在弹窗")
	death_rule.pressed.emit()
	level_rule.pressed.emit()
	undo_rule.pressed.emit()
	(editor.find_child("Action_apply", true, false) as Button).pressed.emit()
	create.pressed.emit()
	var locked := campaign.find_child("CampaignModal", true, false)
	_expect(locked != null and session.list_profiles().is_empty(), "难度确认前不得创建档案")
	if locked == null:
		return
	(locked.find_child("Action_cancel", true, false) as Button).pressed.emit()
	_expect(veteran.button_pressed and (adventure_view.get("_overrides") as Dictionary).size() == 3, "重新选择应保留档位和自定义")
	create.pressed.emit()
	locked = campaign.find_child("CampaignModal", true, false)
	var loading := root.get_node("LoadingScreen")
	var star := loading.get_node("LoadingStar")
	var loading_started_at := Time.get_ticks_msec()
	(locked.find_child("Action_confirm", true, false) as Button).pressed.emit()
	_expect(loading.is_loading_shown() and star.get("progress") == 0.0, "锁定后应立即显示加载场景")
	var disk_session := SessionScript.new()
	disk_session.configure_store_dir(ROOT)
	var disk_profiles := disk_session.list_profiles()
	disk_session.free()
	_expect(disk_profiles.size() == 1 and bool(disk_profiles[0].get("loadable", false))
		and bool(disk_profiles[0].get("is_recent", false)), "创建按钮返回时新档应已落盘并标记为最近使用")
	campaign._unhandled_input(back_event)
	_expect(campaign.call("srpg_screen_id") == "new_adventure" and loading.is_loading_shown(), "过渡期间 Esc 不应退出建档")
	var saw_prep_progress := false
	var saw_complete_progress := false
	var loading_deadline := loading_started_at + 8000
	while loading.is_loading_shown() and Time.get_ticks_msec() < loading_deadline:
		await process_frame
		var value := float(star.get("progress"))
		saw_prep_progress = saw_prep_progress or (value > 0.0 and value < 1.0)
		saw_complete_progress = saw_complete_progress or (value == 1.0 and campaign.call("srpg_screen_id") == "prep")
	_expect(saw_prep_progress and saw_complete_progress and not loading.is_loading_shown(), "整备就绪后星形加载条应填满并退场")
	_expect(Time.get_ticks_msec() - loading_started_at >= 3000, "新冒险加载界面至少可见 3 秒")
	var profile: Dictionary = session.get_profile()
	_expect(str(profile.get("name", "")) == "冒险 001" and str(profile.get("difficulty_preset", "")) == "veteran"
		and profile.get("difficulty_overrides", {}) == {"permadeath": 0, "enemyLevel": 4, "undo": 1},
		"自动命名、所选档位和覆盖项应写入真实存档")
	_expect(campaign.call("_next_adventure_name", session) == "冒险 002", "后续自动名称应避开已有档案")
	_expect(campaign.call("srpg_screen_id") == "prep", "建档后应直接进入战前整备（实际 %s）" % str(campaign.call("srpg_screen_id")))
	var original_id := str(profile.get("id", ""))
	var second_profile: Dictionary = session.create_profile("冒险 002")
	_expect(bool(second_profile.get("ok", false)), "应创建第二个可用存档")
	var reopened: Dictionary = session.load_profile(original_id)
	_expect(bool(reopened.get("ok", false)), "应能切回第一个存档")
	campaign.free()
	session.configure_store_dir(ROOT)
	campaign = CampaignScene.instantiate() as Control
	root.add_child(campaign)
	current_scene = campaign
	campaign.battle_requested.connect(func(level_id: String) -> void: _battle_requested.append(String(level_id)))
	await process_frame
	_expect(campaign.call("srpg_screen_id") == "worldmap"
		and str(session.get_profile().get("id", "")) == original_id, "冷启动应打开最后使用的存档并进入战略地图")

	# 战略地图：真实关卡 / 解锁状态 / 胜利条件 / 战场简报 / 资金。
	var wm: Dictionary = campaign.call("_build_srpg_model", "worldmap")
	var chapters: Array = wm.get("chapters", [])
	_expect(chapters.size() == 6, "战略地图应有真实 6 关（实际 %d）" % chapters.size())
	_expect(String(wm.get("current_chapter_id", "")) == LEVEL0, "默认当前关应为 %s（实际 %s）" % [LEVEL0, str(wm.get("current_chapter_id", ""))])
	_expect(int(wm.get("funds", -1)) == int(profile.get("gold", -1)), "资金应取真实档案金币")
	if chapters.size() >= 2:
		_expect(String(chapters[0].get("status", "")) == "available" and String(chapters[1].get("status", "")) == "locked",
			"关卡状态应为真实解锁态（首关 available、次关 locked）")
		_expect(String((chapters[0] as Dictionary).get("summary", "")) != "" and String((chapters[0] as Dictionary).get("victory", "")) != "",
			"关卡简报 / 胜利条件应来自真实战场数据")
	var worldmap_view: Control = campaign._srpg.get_view("worldmap")
	var enter_btn: Button = worldmap_view.find_child("EnterChapterButton", true, false) if worldmap_view != null else null
	_expect(enter_btn != null and not enter_btn.disabled, "战略地图应有可用的进入关卡按钮")
	if enter_btn == null:
		return
	enter_btn.pressed.emit()
	await process_frame
	_expect(campaign.call("srpg_screen_id") == "prep", "进入关卡应到整备屏（实际 %s）" % str(campaign.call("srpg_screen_id")))

	# ② 整备：真实名册 + 装备目录「装备」按钮 payload → 真实落盘。
	var prep: Dictionary = campaign.call("_build_srpg_model", "prep")
	var units: Array = prep.get("units", [])
	var roster: Array = profile.get("roster", [])
	_expect(units.size() == roster.size() and not units.is_empty(), "整备名册应等于真实档案 roster（%d vs %d）" % [units.size(), roster.size()])
	_expect(String(prep.get("selected_unit_id", "")) != "" and not (prep.get("selected_unit", {}) as Dictionary).is_empty(),
		"整备应默认选中首位单位")
	var prep_view: Control = campaign._srpg.get_view("prep")
	_expect(prep_view != null, "prep 视图缺失")
	if prep_view != null and not units.is_empty():
		var first_id := String(units[0].id)
		var roster_preview := prep_view.find_child("PrepRosterPreview_" + first_id, true, false)
		var roster_sprite := roster_preview.get_node_or_null("IdleSprite") as AnimatedSprite2D if roster_preview != null else null
		var deploy_preview := prep_view.find_child("PrepDeployPreview_" + first_id, true, false)
		var deploy_sprite := deploy_preview.get_node_or_null("IdleSprite") as AnimatedSprite2D if deploy_preview != null else null
		var expected := FreeCharacterSheet.front_idle_frames(StringName(units[0].get("character_id", "")))
		var sprites := [roster_sprite, deploy_sprite]
		for sprite: AnimatedSprite2D in sprites:
			_expect(sprite != null and sprite.sprite_frames == expected and sprite.animation == &"idle"
				and sprite.is_playing() and not sprite.flip_h and expected.get_animation_loop(&"idle"),
				"名册和出击位应循环播放同一角色的正面待机")
		if roster_sprite != null and deploy_sprite != null:
			var initial_frame := roster_sprite.frame
			await create_timer(0.25).timeout
			_expect(roster_sprite.frame != initial_frame and deploy_sprite.frame == roster_sprite.frame,
				"名册和出击位的待机帧应持续推进")
	var tab_inventory: Button = _button_by_text(prep_view, "背包") if prep_view != null else null
	_expect(tab_inventory != null, "整备应有「背包」页签")
	if tab_inventory == null or units.is_empty():
		return
	tab_inventory.pressed.emit()
	var tab_body: Control = prep_view.get("_tab_content")
	var inspector: Control = prep_view.get("_inspector")
	_expect(prep_view.modulate.a == 1.0 and tab_body.modulate.a == 0.0 and inspector.modulate.a == 1.0,
		"切换页签应只渐显中栏内容")
	if units.size() > 1:
		var second_id := String(units[1].get("id", ""))
		var second_unit := prep_view.find_child("PrepUnit_%s" % second_id, true, false) as PixelButton
		_expect(second_unit != null, "整备应可从名册选择第二位单位")
		if second_unit != null:
			second_unit.click_sfx_enabled = false
			second_unit.pressed.emit()
			_expect(String(_srpg_state(campaign).get("selected_unit_id", "")) == second_id, "点击名册后应切换角色")
			_expect(prep_view.modulate.a == 1.0 and tab_body.modulate.a == 0.0 and inspector.modulate.a == 0.0,
				"切换角色应只渐显中栏内容及右栏角色详情")
			var first_unit := prep_view.find_child("PrepUnit_%s" % String(units[0].get("id", "")), true, false) as PixelButton
			_expect(first_unit != null, "整备应能切回首位单位")
			if first_unit != null:
				campaign._srpg.transition_enabled = false
				first_unit.click_sfx_enabled = false
				first_unit.pressed.emit()
				_expect(prep_view.modulate.a == 1.0 and tab_body.modulate.a == 1.0 and inspector.modulate.a == 1.0,
					"关闭过渡时应直接显示新角色内容")
				campaign._srpg.transition_enabled = true
	await process_frame
	_expect(String(_srpg_state(campaign).get("active_tab", "")) == "inventory", "背包页签应经 prep.tab 进入 inventory")
	var inventory_model: Array = prep.get("inventory", [])
	var grid: GridContainer = prep_view.find_child("PrepInventoryGrid", true, false) as GridContainer
	_expect(grid != null and grid.get_child_count() == inventory_model.size(),
		"背包应以网格展示真实库存（%d 项，实际 %d）" % [inventory_model.size(), grid.get_child_count() if grid != null else -1])
	if not inventory_model.is_empty() and grid != null:
		var first_entry: Dictionary = inventory_model[0]
		var first_cell: Button = grid.get_child(0) as Button
		_expect(first_cell != null, "背包格应为可点击按钮")
		if first_cell != null:
			first_cell.pressed.emit()
			await process_frame
			var prep_sel: Dictionary = campaign.call("_build_srpg_model", "prep")
			_expect(String(prep_sel.get("selected_entry_id", "")) == String(first_entry.get("id", "")),
				"背包格点击应记录选中条目（实际 %s）" % str(prep_sel.get("selected_entry_id", "")))
			var sel: Dictionary = prep_sel.get("selected_entry", {})
			_expect(String(sel.get("name", "")) == String(first_entry.get("name", "")), "选中条目详情应来自真实库存")
	var unit0: Dictionary = units[0]
	var unit_id := String(unit0.get("id", ""))
	var equippable: Array = []
	for e: Variant in unit0.get("catalog", []):
		if e is Dictionary and bool(e.get("can_equip", false)):
			equippable.append(e)
	_expect(not equippable.is_empty(), "首位单位装备目录应有可装备条目（真实装备规则）")
	if equippable.is_empty():
		return
	var entry: Dictionary = equippable[0]
	var entry_id := String(entry.get("id", ""))
	var slot_id := String(entry.get("slot", ""))
	var slot_btn: Button = prep_view.find_child("PrepSlot_%s" % slot_id, true, false) as Button
	_expect(slot_btn != null and not slot_btn.disabled, "右栏应有 %s 槽位按钮 PrepSlot_%s" % [slot_id, slot_id])
	if slot_btn == null:
		return
	slot_btn.pressed.emit()
	await process_frame
	var panel: Control = prep_view.find_child("PrepEquipPickerPanel", true, false)
	_expect(panel != null, "%s 槽位点击应弹出替换装备面板" % slot_id)
	if panel == null:
		return
	var pick_btn: Button = prep_view.find_child("PrepPick_%s" % entry_id, true, false) as Button
	_expect(pick_btn != null and not pick_btn.disabled, "替换装备面板应含可装备条目 PrepPick_%s" % entry_id)
	if pick_btn == null:
		(panel.get_parent().find_child("PrepPickerClose", true, false) as Button).pressed.emit()
		return
	pick_btn.pressed.emit()
	await process_frame
	await process_frame
	var refreshed: Dictionary = session.get_profile()
	var roster_unit: Dictionary = {}
	for u: Variant in refreshed.get("roster", []):
		if u is Dictionary and String(u.get("id", "")) == unit_id:
			roster_unit = u
	_expect(String(roster_unit.get("equipment", {}).get(slot_id, "")) == entry_id,
		"prep.equip payload(entry_id) 应真实装备并落盘到 %s.%s" % [unit_id, slot_id])
	_expect(campaign.find_child("CampaignModal", true, false) == null, "合法装备不应弹出错误")
	_expect(prep_view.find_child("PrepEquipPickerPanel", true, false) == null, "装备确认后面板应关闭")
	var prep3: Dictionary = campaign.call("_build_srpg_model", "prep")
	var unit3: Dictionary = {}
	for u: Variant in prep3.get("units", []):
		if String(u.get("id", "")) == unit_id:
			unit3 = u
	_expect(String((unit3.get("equipment", {}) as Dictionary).get(slot_id, {}).get("id", "")) == entry_id,
		"整备模型装备槽应反映真实装备")
	# 卸下：装备槽弹层「卸下当前装备」 payload(unit_id, slot) → 真实卸下。
	slot_btn = prep_view.find_child("PrepSlot_%s" % slot_id, true, false) as Button
	_expect(slot_btn != null, "装备后 %s 槽位按钮应随刷新重建" % slot_id)
	if slot_btn != null:
		slot_btn.pressed.emit()
		await process_frame
		var unequip_btn: Button = prep_view.find_child("PrepPickerUnequip", true, false) as Button
		_expect(unequip_btn != null and not unequip_btn.disabled, "已装备槽应有可用「卸下」按钮")
		if unequip_btn == null:
			return
		unequip_btn.pressed.emit()
		await process_frame
		await process_frame
		var after: Dictionary = session.get_profile()
		var after_unit: Dictionary = {}
		for u: Variant in after.get("roster", []):
			if u is Dictionary and String(u.get("id", "")) == unit_id:
				after_unit = u
		_expect(String((after_unit.get("equipment", {}) as Dictionary).get(slot_id, "")) == "",
			"prep.unequip 应真实卸下 %s.%s" % [unit_id, slot_id])
		_expect(prep_view.find_child("PrepEquipPickerPanel", true, false) == null, "卸下后面板应关闭")

	# ③ 整备 → 新商店 → 确认购买 → ESC 回整备。
	var shop_btn: Button = _button_by_text(prep_view, "商店")
	_expect(shop_btn != null, "整备应有商店入口")
	if shop_btn != null:
		shop_btn.pressed.emit()
		await process_frame
		var shop: Control = campaign._srpg.get_view("shop")
		_expect(shop != null and shop.visible and campaign._srpg.visible, "prep.shop 应打开 SRPG 商店")
		if shop != null:
			await _test_shop_purchase(campaign, session, shop)
		var ev := InputEventKey.new()
		ev.keycode = KEY_K
		ev.pressed = true
		campaign._unhandled_input(ev)
		await process_frame
		_expect(campaign.call("srpg_screen_id") == "prep" and campaign._srpg.visible and shop != null and not shop.visible,
			"商店按 K 应回到整备屏（shop_return），实际 %s" % str(campaign.call("srpg_screen_id")))
	# 技能树占位：入口可达、解锁不消费资源。
	var gold_before := int(session.get_profile().get("gold", 0))
	var skilltree_btn: Button = null
	for label: String in ["星盘", "技能树"]:
		skilltree_btn = _button_by_text(prep_view, label)
		if skilltree_btn != null:
			break
	_expect(skilltree_btn != null, "整备应有技能树（星盘）入口")
	if skilltree_btn != null:
		skilltree_btn.pressed.emit()
		await process_frame
		_expect(campaign.call("srpg_screen_id") == "skilltree", "应进入技能树屏")
		var st: Dictionary = campaign.call("_build_srpg_model", "skilltree")
		_expect(bool(st.get("placeholder", false)) and not bool(st.get("can_unlock", true)) and not bool(st.get("can_reset", true)),
			"技能树应为占位（不可解锁/重置）")
		campaign.call("_on_srpg_action", "skilltree.unlock", {"screen_id": "skilltree", "node_id": String((st.get("nodes", [{}]) as Array)[0].get("id", "")) if not (st.get("nodes", []) as Array).is_empty() else "", "unit_id": unit_id})
		await process_frame
		var warn: Control = campaign.find_child("CampaignModal", true, false)
		_expect(warn != null, "占位技能树解锁应明示未接入而非静默")
		if warn != null:
			var close_btn: Button = warn.find_child("Action_close", true, false)
			if close_btn == null:
				close_btn = warn.find_child("Action_ok", true, false)
			_expect(close_btn != null, "占位提示弹层应有关闭按钮")
			if close_btn != null:
				close_btn.pressed.emit()
			await process_frame
		_expect(int(session.get_profile().get("gold", 0)) == gold_before, "占位技能树不得消费金币")
		campaign.call("_on_srpg_action", "skilltree.back", {"screen_id": "skilltree", "unit_id": unit_id})
		await process_frame
		_expect(campaign.call("srpg_screen_id") == "prep", "技能树返回应回整备")

	# ④ 整备 → 直接出征（战前简报已移除，不经剧情屏）。
	var launch_btn: Button = _button_by_text(prep_view, "开始出征")
	if launch_btn == null:
		for b in _buttons(prep_view):
			if String(b.text).strip_edges() in ["出征", "出击", "开始出征", "进入战斗"]:
				launch_btn = b
				break
	_expect(launch_btn != null and not launch_btn.disabled, "整备应有可用的出击按钮（开始出征）")
	if launch_btn == null:
		return
	launch_btn.pressed.emit()
	await process_frame
	_expect(_battle_requested.size() == 1 and String(_battle_requested[0]) == LEVEL0, "出击应直接发出 battle_requested(%s)（不经战前简报，实际 %s）" % [LEVEL0, str(_battle_requested)])
	# 真实出征快照：prepare_battle 先落盘；商店/装备在此期间应被拒绝。
	var attempt: Dictionary = session.list_shop()
	_expect(bool(attempt.get("ok", false)), "出征中商店列表应可读")
	var buy: Dictionary = session.buy_item("hpPotion", 1)
	_expect(not bool(buy.get("ok", true)) and String(buy.get("error", "")).contains("战斗进行中"), "出征中购买应被拒绝（先落盘快照）")
	var battle: Node = current_scene
	_expect(battle != null and battle != campaign and battle.get("battle_ui") != null, "出征应切到真实战场场景")
	if battle == null or battle == campaign or battle.get("battle_ui") == null:
		return
	await battle.battle_ready
	await process_frame
	await process_frame

	# ⑤ 战场全幅 HUD。
	_expect(int(battle.get("_action_history").rewinds_remaining) == 3
		and bool(battle.get("turn_director").tactical_enemy_positioning), "出征应启用自定义悔棋次数与老兵战术 AI")
	var ui: Node = battle.battle_ui
	_expect(bool(ui.get("srpg_ui")) and ui.get("srpg_hud") != null and is_instance_valid(ui.get("srpg_hud")), "战场应挂新全幅 HUD")
	_expect(not ui.is_intel_modal_open(), "情报弹窗默认隐藏")
	_expect(ui.get_sidebar() != null and ui.get_sidebar().name == "BattleIntelModal", "新战场情报使用模态容器")
	var board: Node = battle.get("board")
	if board != null and board.get("camera") != null:
		_expect(is_zero_approx(float(board.camera.get("reserved_right_px"))), "B2 相机不应再为侧栏预留取景")
	var player: Dictionary = _pick(battle, &"player")
	var enemy: Dictionary = _pick(battle, &"enemy")
	_expect(not player.is_empty() and not enemy.is_empty(), "战场缺少测试单位")
	if player.is_empty() or enemy.is_empty():
		return
	var hud_model: Dictionary = battle.call("_build_hud_model")
	print("[diag] hud_model phase=%s turn=%s units=%d/%d selected=%s commands=%s mode=%s detail=%s" % [
		str(hud_model.get("phase", "")), str(hud_model.get("turn", "")), (hud_model.get("units", []) as Array).size(),
		(battle.get("turn").units as Array).size(), str(hud_model.get("selected_unit_id", "")), str(hud_model.get("commands", [])),
		str(battle.get("mode")), str(battle.battle_ui.call("is_unit_detail_open"))])
	_expect(String(hud_model.get("phase_key", hud_model.get("phase", ""))) == "player" and int(hud_model.get("turn", 0)) == 1, "HUD 模型应取真实回合状态（实际 phase=%s turn=%s）" % [str(hud_model.get("phase", "")), str(hud_model.get("turn", ""))])
	_expect(String(hud_model.get("objective", "")) != "", "HUD 应显示真实胜利条件")
	_expect((hud_model.get("units", []) as Array).size() == (battle.get("turn").units as Array).size(), "HUD 单位列表应等于真实参战单位")
	_expect(String(hud_model.get("selected_unit_id", "")) == "", "未选中时不应有选中单位（实际 %s）" % str(hud_model.get("selected_unit_id", "")))
	for c: Variant in hud_model.get("commands", []):
		if String((c as Dictionary).get("id", "")) != "panel":
			_expect(not bool((c as Dictionary).get("enabled", true)), "未选中时单位指令应禁用（%s）" % str((c as Dictionary).get("id", "")))
	# 行动序头像点选：真实 _select_unit。
	battle.call("_hud_select_unit", String(player.get(&"id", "")))
	await process_frame
	_expect(int(battle.get("mode")) == 1, "头像点选应进入选中态（Mode.UNIT_SELECTED）")
	var sel_model: Dictionary = battle.call("_build_hud_model")
	var command_ids: Array = []
	for c: Variant in sel_model.get("commands", []):
		command_ids.append(String(c.get("id", "")))
	_expect(command_ids.has("attack") and command_ids.has("wait") and command_ids.has("panel"), "选中态指令应含攻击/待机/情报面板（实际 %s）" % str(command_ids))
	_expect(bool(sel_model.get("can_end_turn", false)), "我方回合应可结束回合")
	# 预测条：权威 CombatSystem.preview → 剩余 HP 按结算序列推演；真实立绘；详情卡可展开。
	var prev: Dictionary = CombatSystem.preview(player, enemy, 0, 0, (battle.get("grid").units as Dictionary).values())
	ui.call("_show_preview_panel", player, enemy, prev)
	await process_frame
	var forecast: Dictionary = ui.call("get_srpg_forecast")
	_expect(not forecast.is_empty(), "预测条应展示交锋预测")
	var f_atk: Dictionary = forecast.get("attacker", {})
	var f_def: Dictionary = forecast.get("defender", {})
	_expect(String(f_atk.get("portrait", "")) != "" and ResourceLoader.exists(String(f_atk.get("portrait", ""))),
		"预测条应使用真实职业立绘（实际 %s）" % str(f_atk.get("portrait", "")))
	_expect(String(f_atk.get("name", "")) == String(player.get(&"name", "")) and int(f_atk.get("hp", -1)) == int(player.get(&"hp", -2)),
		"预测条攻方 HP 应取真实单位")
	_expect(int(f_atk.get("remaining_hp", -1)) >= 0 and int(f_atk.get("remaining_hp", -1)) <= int(player.get(&"hp", 0)), "攻方剩余 HP 应在 [0, hp]")
	_expect(int(f_def.get("remaining_hp", -1)) >= 0 and int(f_def.get("remaining_hp", -1)) <= int(enemy.get(&"hp", 0)), "目标剩余 HP 应在 [0, hp]")
	_expect(String(forecast.get("advantage_text", "")).begins_with("假定命中"), "预测应标明假定命中")
	# 战技槽：真实已拥有技能（SkillData.owned_skills）展示映射；可用性沿用 usable_skills 口径；不可在此切换。
	var wing_skills: Array = f_atk.get("skills", [])
	var owned_ids: Array = []
	for sk: Variant in SkillData.owned_skills(player):
		owned_ids.append(String((sk as Dictionary).get(&"id", "")))
	var usable_ids: Array = []
	for sk: Variant in SkillData.usable_skills(player):
		usable_ids.append(String((sk as Dictionary).get(&"id", "")))
	var wing_ids: Array = []
	for slot: Variant in wing_skills:
		var slot_dict: Dictionary = slot
		wing_ids.append(String(slot_dict.get("id", "")))
		_expect(slot_dict.has("name") and slot_dict.has("icon") and slot_dict.has("mp_cost") and slot_dict.has("cooldown_left") and slot_dict.has("disabled_reason"),
			"战技槽应含 name/icon/mp_cost/cooldown_left/disabled_reason（%s）" % str(slot_dict.get("id", "")))
		_expect(bool(slot_dict.get("usable", false)) == usable_ids.has(String(slot_dict.get("id", ""))), "战技可用性应与 SkillData.usable_skills 一致")
		_expect(not bool(slot_dict.get("selectable", true)), "确认预览阶段战技槽不得可切换")
	_expect(wing_ids == owned_ids, "战技槽应等于真实已拥有技能（%s vs %s）" % [str(wing_ids), str(owned_ids)])
	if wing_skills.is_empty():
		_expect(String(f_atk.get("skills_empty_text", "")) != "", "无战技时应明示待接入")
	# 首击击倒 → 无反击：攻方余量不变、目标 0。
	var ko_enemy := enemy.duplicate(true)
	ko_enemy[&"hp"] = 1
	var prev_ko: Dictionary = CombatSystem.preview(player, ko_enemy, 0, 0, (battle.get("grid").units as Dictionary).values())
	if int(prev_ko.get(&"atkDmg", 0)) >= 1:
		var fc_ko: Dictionary = SrpgBattleAdapter.forecast_combat(player, ko_enemy, prev_ko, battle.get("grid"))
		_expect(int((fc_ko.get("defender", {}) as Dictionary).get("remaining_hp", -1)) == 0, "首击击倒：目标剩余应为 0")
		_expect(int((fc_ko.get("attacker", {}) as Dictionary).get("remaining_hp", -1)) == int(player.get(&"hp", 0)), "首击击倒：无反击，攻方余量不变")
		_expect(int((fc_ko.get("defender", {}) as Dictionary).get("damage", -1)) == 0, "首击击倒：目标伤害应为 0")
	# 法杖 / 无反击：目标伤害为 0，不伪造反击扣血。
	var expected_counter: bool = CombatSystem._in_range(player, enemy) \
		and StringName(WeaponData.unit_weapon(enemy).get(&"type", &"")) != &"staff" and int(prev.get(&"defDmg", 0)) > 0
	_expect(int(f_def.get("damage", -1)) > 0 == expected_counter, "反击伤害显示应与权威反击可用性一致（damage=%d）" % int(f_def.get("damage", -1)))
	_expect((ui.get("preview_container") as Node).get_child_count() == 0, "新布局默认不弹旧详情卡（不占战场）")
	ui.call("set_preview_detail", true)
	await process_frame
	_expect((ui.get("preview_container") as Node).get_child_count() == 1 and ui.call("is_preview_open"), "详情卡应可展开")
	ui.call("set_preview_detail", false)
	await process_frame
	_expect((ui.get("preview_container") as Node).get_child_count() == 0 and not ui.call("get_srpg_forecast").is_empty(), "收起详情卡不应清空预测条")
	# 情报弹窗保留预测数据、屏蔽战场输入，并通过原 HUD 入口与 I / Esc 操作。
	battle.call("_hud_command", "panel", "")
	await process_frame
	_expect(ui.is_intel_modal_open() and ui.is_over_ui(Vector2(2, 2)), "打开情报弹窗时遮罩覆盖战场")
	var intel_modal: Control = ui.get_sidebar()
	var intel_frame := intel_modal.get_node_or_null("BattleIntelPanel") as Control
	_expect(intel_frame != null and intel_frame.get_global_rect().get_center().is_equal_approx(intel_modal.get_global_rect().get_center()),
		"情报面板应居中")
	var tabs := intel_modal.find_child("InfoTabs", true, false) as TabContainer
	_expect(tabs != null and tabs.get_tab_count() == 6 and tabs.theme_type_variation == &"SrpgIntelTabs", "六个情报页签使用 SRPG 主题")
	if tabs != null:
		tabs.current_tab = 1
	var summary := intel_modal.find_child("BattleIntelForecast", true, false) as Label
	_expect(summary != null and summary.visible and summary.text.contains(String(player.name)), "情报弹窗显示真实预测")
	_expect((ui.get("preview_container") as Node).get_child_count() == 0, "打开情报弹窗时保持旧预测卡收起")
	var close := intel_modal.find_child("BattleIntelClose", true, false) as Button
	_expect(close != null and close.has_focus(), "打开情报弹窗时聚焦关闭按钮")
	if close != null:
		close.pressed.emit()
	_expect(not ui.is_intel_modal_open(), "关闭按钮应关闭情报弹窗")
	var intel_key := InputEventKey.new()
	intel_key.keycode = KEY_I
	intel_key.pressed = true
	battle.call("_unhandled_input", intel_key)
	_expect(ui.is_intel_modal_open(), "I 键应打开情报弹窗")
	var battle_mode: int = battle.get("mode")
	var end_turn_key := InputEventKey.new()
	end_turn_key.keycode = KEY_E
	end_turn_key.pressed = true
	battle.call("_unhandled_input", end_turn_key)
	_expect(battle.get("mode") == battle_mode and (battle.get("turn").phase == &"player"), "弹窗打开时 E 键不得结束回合")
	battle.call("_on_cancel")
	_expect(not ui.is_intel_modal_open() and battle.get("mode") == battle_mode, "Esc 只关闭弹窗并保留战斗状态")
	_expect(not (ui.get_srpg_forecast() as Dictionary).is_empty(), "关闭情报弹窗保留原预测条")
	ui.call("close_preview")
	_expect((ui.call("get_srpg_forecast") as Dictionary).is_empty(), "关闭预测应清空预测条")
	# HUD 待机：真实状态机（hasActed + 行动记录）。
	battle.call("_hud_command", "wait", String(player.get(&"id", "")))
	await process_frame
	_expect(bool(player.get(&"hasActed", false)), "HUD 待机应标记单位已行动")
	_expect((battle.get("_action_history").labels() as Array).size() == 1, "HUD 待机应记一条行动记录")
	_expect(int(battle.get("mode")) == 0, "待机后应回到空闲态")
	_expect(String(String(battle.get("battle_ui").phase_label.text)).contains("我方行动"), "旧 phase_label 别名仍可用")
	battle.call("_hud_undo")
	_expect(not bool(player.get(&"hasActed", false)) and int(battle.get("_action_history").rewinds_remaining) == 2,
		"战场 HUD 悔棋应恢复行动并从真实次数扣减")
	# 放弃出征：幂等结算 → 回冒险结算屏（真实 Campaign.tscn 重进）。
	var token: String = String((root.get_node("SceneArgs").battle_args as Dictionary).get("campaign_token", ""))
	_expect(token != "", "出征应带真实 token")
	battle.call("_on_result_presentation_finished", &"abandon", true)
	await process_frame
	await process_frame
	var back: Node = current_scene
	_expect(back != null and back != battle and back.get("srpg_ui") != null, "放弃后应回冒险入口（Campaign.tscn）")
	if back == null or back == battle or back.get("srpg_ui") == null:
		return
	await process_frame
	await process_frame
	_expect(back.call("srpg_screen_id") == "results", "回冒险应落到结算屏（实际 %s）" % str(back.call("srpg_screen_id")))
	var results: Dictionary = back.call("_build_srpg_model", "results")
	_expect(String(results.get("outcome", "")) == "abandon" and bool(results.get("persisted", false)), "结算屏应展示真实放弃回执（已落盘）")
	_expect(bool(results.get("can_retry", false)), "放弃后可再次出击")
	_expect(String(session.get_last_result().get("result", "")) == "abandon", "会话应保存真实结算回执")
	var retry: Dictionary = session.settle_battle(token, &"abandon", {})
	_expect(bool(retry.get("ok", true)), "重复结算应幂等")
	var cont: Button = _button_by_text(back._srpg.get_view("results"), "继续征程")
	_expect(cont != null, "结算屏应有继续按钮")
	if cont != null:
		cont.pressed.emit()
		await process_frame
	_expect(back.call("srpg_screen_id") == "worldmap" and session.get_last_result().is_empty(), "结算继续应回战略地图并清回执")
	var buy2: Dictionary = session.buy_item("hpPotion", 1)
	_expect(not String(buy2.get("error", "")).contains("战斗进行中"), "结算后商店应解除出征锁定（错误=%s）" % str(buy2.get("error", "")))
	await _test_settings(back)
	back.call("_on_srpg_action", "map.back", {"screen_id": "worldmap"})
	await process_frame
	_expect(session.get_profile().is_empty() and back.call("srpg_screen_id") == "title", "地图返回应离开档案回标题")
	await _test_read_saves(back, session)
	back.queue_free()
	await process_frame


func _test_settings(campaign: Control) -> void:
	var map_view: Control = campaign._srpg.get_view("worldmap")
	(map_view.find_child("MapSettingsButton", true, false) as Button).pressed.emit()
	await process_frame
	_expect(campaign.call("srpg_screen_id") == "settings", "战略地图应打开系统设置")
	var view: Control = campaign._srpg.get_view("settings")
	if view == null or _settings == null:
		return
	_settings.set_volume("music_volume", 100)
	campaign.call("_refresh_srpg")
	(view.find_child("Setting_music_volume_previous", true, false) as Button).pressed.emit()
	await process_frame
	_expect(_settings.get_volume("music_volume") == 95, "音量调节应写入真实设置")
	var bus := AudioServer.get_bus_index("Music")
	_expect(bus >= 0 and is_equal_approx(AudioServer.get_bus_volume_linear(bus), 0.95), "背景音乐总线应立即应用音量")
	var cfg := ConfigFile.new()
	_expect(cfg.load(SETTINGS_CFG) == OK and cfg.get_value("audio", "music_volume", -1) == 95, "音量应持久化")
	(view.find_child("SettingsTab_game", true, false) as Button).pressed.emit()
	var before := bool(_settings.get("battle_inline_mode"))
	(view.find_child("Setting_battle_inline_mode_next", true, false) as Button).pressed.emit()
	await process_frame
	_expect(bool(_settings.get("battle_inline_mode")) != before, "游戏页签应能切换就地战斗")
	(view.find_child("SettingsTab_general", true, false) as Button).pressed.emit()
	var was_fullscreen := bool(_settings.get("fullscreen"))
	(view.find_child("Setting_fullscreen_next", true, false) as Button).pressed.emit()
	await process_frame
	_expect(bool(_settings.get("fullscreen")) != was_fullscreen, "通用页签应切换显示模式")
	(view.find_child("ResetSettingsButton", true, false) as Button).pressed.emit()
	await process_frame
	_expect(_settings.get_volume("music_volume") == 100 and _settings.battle_inline_mode and not _settings.fullscreen,
		"恢复默认应覆盖全部设置页签")
	var cancel := InputEventAction.new()
	cancel.action = "ui_cancel"
	cancel.pressed = true
	campaign.call("_unhandled_input", cancel)
	_expect(campaign.call("srpg_screen_id") == "worldmap", "设置返回应回战略地图")


func _test_read_saves(campaign: Control, session: Node) -> void:
	var profiles: Array = session.list_profiles()
	_expect(not profiles.is_empty(), "应存在可读取的冒险存档")
	if profiles.is_empty():
		return
	var profile: Dictionary = profiles[0]
	var id := str(profile["id"])
	var title: Control = campaign._srpg.get_view("title")
	(title.find_child("TitleSavesButton", true, false) as Button).pressed.emit()
	await process_frame
	var view: Control = campaign._srpg.get_view("saves")
	var slot := view.find_child("SaveSlot_" + id, true, false) as Button
	_expect(slot != null and slot.button_pressed, "最近可读档应在读取页选中")
	(view.find_child("CopySaveButton", true, false) as Button).pressed.emit()
	var modal := campaign.find_child("CampaignModal", true, false)
	_expect(modal != null, "复制存档应打开命名弹窗")
	if modal == null:
		return
	modal.call("close", "confirm")
	await process_frame
	var copy_id := ""
	for entry: Dictionary in session.list_profiles():
		if str(entry["id"]) != id and str(entry["name"]) == str(profile["name"]).left(29) + " 副本":
			copy_id = str(entry["id"])
			_expect(entry["difficulty"] == profile["difficulty"] and entry["completed_count"] == profile["completed_count"],
				"副本应保留难度和通关进度")
	_expect(not copy_id.is_empty() and session.get_profile().is_empty(), "复制应创建独立档案并保持当前会话")
	if copy_id.is_empty():
		return
	(view.find_child("SaveSlot_" + copy_id, true, false) as Button).grab_focus()
	(view.find_child("DeleteSaveButton", true, false) as Button).pressed.emit()
	campaign.find_child("CampaignModal", true, false).call("close", "cancel")
	_expect(session.list_profiles().any(func(entry: Dictionary) -> bool: return str(entry["id"]) == copy_id), "取消删除应保留副本")
	(view.find_child("DeleteSaveButton", true, false) as Button).pressed.emit()
	campaign.find_child("CampaignModal", true, false).call("close", "confirm")
	await process_frame
	_expect(not session.list_profiles().any(func(entry: Dictionary) -> bool: return str(entry["id"]) == copy_id), "确认删除应移除副本")
	(view.find_child("SaveSlot_" + id, true, false) as Button).grab_focus()
	(view.find_child("LoadSaveButton", true, false) as Button).pressed.emit()
	_expect(campaign.call("srpg_screen_id") == "worldmap" and str(session.get_profile().get("id", "")) == id,
		"读取应加载选定真实档案并进入战略地图")


func _test_shop_purchase(campaign: Control, session: Node, shop: Control) -> void:
	var buy := shop.find_child("ShopBuy", true, false) as Button
	_expect(buy != null and buy.disabled, "新档金币不足时商品不可购买")
	if buy == null:
		return
	var state: Dictionary = session.get("_state")
	state["gold"] = 150
	campaign.call("_refresh_srpg")
	var weapon_tab := shop.find_child("ShopTab_weapons", true, false) as Button
	var item_tab := shop.find_child("ShopTab_items", true, false) as Button
	var next_category := InputEventAction.new()
	next_category.action = "ui_right"
	next_category.pressed = true
	item_tab.gui_input.emit(next_category)
	_expect(weapon_tab.button_pressed and shop.find_child("ShopItem_mpPotion", true, false) == null and buy.disabled,
		"右键应切到武器页，显示真实空货架并禁用购买")
	item_tab.pressed.emit()
	var potion := shop.find_child("ShopItem_mpPotion", true, false) as Button
	if potion == null:
		_expect(false, "返回道具页应显示真实商品")
		return
	var icon := potion.find_child("ShopStockIcon", true, false) as TextureRect
	_expect(icon != null and icon.texture == ItemData.item_icon(&"mpPotion"), "货架显示真实商品图标")
	potion.mouse_entered.emit()
	_expect(not buy.disabled, "余额充足且未售罄时可以购买")
	var before: Array = session.get_profile()["inventory"]
	buy.pressed.emit()
	var confirm_modal: Control = campaign.find_child("CampaignModal", true, false)
	_expect(confirm_modal != null and confirm_modal.find_child("SrpgModalPanel", true, false) != null,
		"购买确认使用 SRPG 弹窗")
	if confirm_modal == null:
		return
	(confirm_modal.find_child("Action_cancel", true, false) as Button).pressed.emit()
	_expect(int(session.get_profile()["gold"]) == 150 and session.get_profile()["inventory"] == before,
		"取消购买不扣款、不入库")
	buy.pressed.emit()
	confirm_modal = campaign.find_child("CampaignModal", true, false)
	(confirm_modal.find_child("Action_confirm", true, false) as Button).pressed.emit()
	await process_frame
	var purchased: Dictionary = session.get_profile()
	_expect(int(purchased["gold"]) == 30 and purchased["inventory"].size() == before.size() + 1
		and str(purchased["inventory"].back()["id"]) == "mpPotion", "购买实际扣款并增加档案库存")
	var shop_model: Dictionary = campaign._srpg.get_screen_model("shop")
	var stock: Array = shop_model["stock"]
	var bought: Dictionary = stock.filter(func(entry: Dictionary) -> bool: return entry["id"] == "mpPotion").front()
	_expect(int(shop_model["gold"]) == 30 and int(bought["remaining"]) == 1 and buy.disabled,
		"购买后刷新余额、限购数和按钮状态")
	var sell := shop.find_child("ShopSell", true, false) as Button
	_expect(sell != null and not sell.disabled, "拥有商品后应可卖出")
	if sell == null or sell.disabled:
		return
	sell.pressed.emit()
	var sell_modal := campaign.find_child("CampaignModal", true, false)
	_expect(sell_modal != null, "卖出应有确认")
	if sell_modal == null:
		return
	(sell_modal.find_child("Action_cancel", true, false) as Button).pressed.emit()
	_expect(session.get_profile()["inventory"] == purchased["inventory"], "取消卖出应保留库存")
	sell.pressed.emit()
	sell_modal = campaign.find_child("CampaignModal", true, false)
	(sell_modal.find_child("Action_confirm", true, false) as Button).pressed.emit()
	await process_frame
	var sold: Dictionary = session.get_profile()
	_expect(int(sold["gold"]) == 90 and sold["inventory"].size() == before.size(), "卖出应入账半价并减少一件库存")
	var fresh := SessionScript.new()
	fresh.configure_store_dir(ROOT)
	var loaded := fresh.load_profile(str(sold["id"]))
	_expect(loaded.ok and fresh.get_profile()["inventory"] == sold["inventory"] and int(fresh.get_profile()["gold"]) == 90,
		"卖出后重载应保留金币与库存")
	fresh.free()



func _srpg_state(campaign: Node) -> Dictionary:
	return campaign.get("_srpg_state")


func _pick(battle: Node, faction: StringName) -> Dictionary:
	for unit_value: Variant in (battle.get("grid").units as Dictionary).values():
		var unit: Dictionary = unit_value
		if unit.get(&"faction", &"") == faction and not bool(unit.get(&"isDead", false)):
			return unit
	return {}


# ============================================================
# ⑥ B1 世界内联战斗：全幅布局生命周期 + 平移基准
# ============================================================
func _test_b1_world_layout() -> void:
	var world: Node = (load("res://main.tscn") as PackedScene).instantiate()
	if world.get_script() == null:
		_expect(false, "main.gd 编译失败，测试不能作为通过依据")
		return
	world.set("seed", 42)
	root.add_child(world)
	await process_frame
	var chapter: Dictionary = WorldToChapter.world_to_chapter(
		world.get("_terrain_sampler"), world.get("_player_cell"), 4, 42)
	var cam: Camera3D = world.get("_cam")
	var left_rail: CanvasItem = world.get_node_or_null("GameHUD/HUDRoot/LeftRail")
	var world_side: CanvasItem = world.get_node_or_null("GameHUD/HUDRoot/SidePanel")
	var left_before := float(cam.get("reserved_left_px"))
	var right_before := float(cam.get("reserved_right_px"))
	_expect(left_before > 0.0 and right_before > 0.0, "探索态相机应为世界 HUD 左右栏预留取景")
	_expect(left_rail != null and world_side != null and left_rail.visible and world_side.visible, "探索态世界 HUD 左右栏应可见")
	world.call("_enter_battle_inline", chapter)
	var battle: Node = world.get("_battle_system")
	if battle == null or not is_instance_valid(battle):
		_expect(false, "B1 战斗创建失败")
		world.queue_free()
		return
	await battle.battle_ready
	await process_frame
	_expect(bool(battle.get("srpg_ui")), "B1 默认启用新全幅布局")
	_expect(is_zero_approx(float(cam.get("reserved_left_px"))) and is_zero_approx(float(cam.get("reserved_right_px"))),
		"B1 全幅：世界相机预留应清零（实际 %s/%s）" % [str(cam.get("reserved_left_px")), str(cam.get("reserved_right_px"))])
	_expect(left_rail != null and world_side != null and not left_rail.visible and not world_side.visible, "B1 全幅：世界 HUD 左右栏应隐藏")
	_expect(battle.get("battle_ui") != null and battle.battle_ui.get("srpg_hud") != null, "B1 也应挂全幅 HUD")
	# 平移基准：视区中心按相机当前预留（0）计算，结果与独立推演一致。
	world.set("_battle_cam_offset", Vector2(96.0, 0.0))
	var focus: Vector2 = world.call("_battle_camera_focus")
	var vp: Vector2 = world.get_viewport_rect().size
	var center := Vector2((float(cam.get("reserved_left_px")) + vp.x - float(cam.get("reserved_right_px"))) * 0.5, vp.y * 0.5)
	var level: Variant = world.call("_player_current_stand_level")
	var from: Variant = IsoProjection.screen_to_world(cam, center, level)
	var to: Variant = IsoProjection.screen_to_world(cam, center + Vector2(96.0, 0.0), level)
	if from != null and to != null:
		var delta: Vector3 = (to as Vector3) - (from as Vector3)
		var expected: Vector2 = (world.get("_battle_focus_world_pos") as Vector2) + Vector2(delta.x / IsoProjection.GRID_STEP, delta.z / IsoProjection.GRID_STEP)
		_expect(focus.is_equal_approx(expected), "B1 平移基准应按相机预留取视区中心（%s vs %s）" % [str(focus), str(expected)])
	world.set("_battle_cam_offset", Vector2.ZERO)
	world.call("_exit_battle", &"contract")
	await process_frame
	await process_frame
	_expect(not is_instance_valid(battle), "退出战斗后 battle 应已释放")
	_expect(is_equal_approx(float(cam.get("reserved_left_px")), left_before) and is_equal_approx(float(cam.get("reserved_right_px")), right_before),
		"退出战斗应恢复世界相机预留")
	_expect(left_rail != null and world_side != null and left_rail.visible and world_side.visible, "退出战斗应恢复世界 HUD 左右栏")
	world.queue_free()
	await process_frame


# ============================================================
# ⑧ 预测条权威口径：低防 / 高防目标、0 伤害反击、守方速差 ≥ 4（内核未实现守方追击）
# ============================================================
func _test_forecast_authority() -> void:
	var prof: Dictionary = ProfessionData.get_profession(&"swordsman")
	var attacker: Dictionary = UnitFactory.create_random_unit(&"t_atk", "攻方", &"player", 5, Vector2i(1, 1), prof)
	attacker[&"stats"][&"str"] = 20
	attacker[&"stats"][&"spd"] = 5
	attacker[&"stats"][&"hp"] = 60
	attacker[&"hp"] = 60
	var low_def: Dictionary = attacker.duplicate(true)
	low_def[&"id"] = &"t_low"
	low_def[&"name"] = "低防目标"
	low_def[&"faction"] = &"enemy"
	low_def[&"position"] = Vector2i(2, 1)
	low_def[&"stats"][&"def"] = 0
	var high_def: Dictionary = low_def.duplicate(true)
	high_def[&"id"] = &"t_high"
	high_def[&"name"] = "高防目标"
	high_def[&"stats"][&"def"] = 99
	var prev_low: Dictionary = CombatSystem.preview(attacker, low_def, 0, 0)
	var prev_high: Dictionary = CombatSystem.preview(attacker, high_def, 0, 0)
	_expect(int(prev_low[&"atkDmg"]) > 0 and int(prev_high[&"atkDmg"]) == 0, "低防目标应可造成伤害、高防目标伤害为 0（真实 preview）")
	var fc_low: Dictionary = SrpgBattleAdapter.forecast_combat(attacker, low_def, prev_low, null)
	var fc_high: Dictionary = SrpgBattleAdapter.forecast_combat(attacker, high_def, prev_high, null)
	print("[diag] forecast low atkDmg=%d double=%s defDmg=%d defDouble=%s shown=%d remaining=%d | high atkDmg=%d shown=%d" % [
		int(prev_low[&"atkDmg"]), str(prev_low[&"doubleAttack"]), int(prev_low[&"defDmg"]), str(prev_low[&"defenderDouble"]),
		int((fc_low.get("defender", {}) as Dictionary).get("damage", -1)), int((fc_low.get("defender", {}) as Dictionary).get("remaining_hp", -1)),
		int(prev_high[&"atkDmg"]), int((fc_high.get("defender", {}) as Dictionary).get("damage", -1))])
	# 预测条口径：每侧 damage = 该侧造成的伤害（攻方 = 预测出手伤害，守方 = 反击伤害）。
	_expect(int((fc_low.get("attacker", {}) as Dictionary).get("damage", -1)) == int(prev_low[&"atkDmg"]), "低防：攻方伤害应等于 preview.atkDmg")
	_expect(int((fc_low.get("defender", {}) as Dictionary).get("remaining_hp", -1)) == maxi(0, 60 - int(prev_low[&"atkDmg"])), "低防：目标剩余 HP 应按单次首击推演")
	_expect(int((fc_high.get("attacker", {}) as Dictionary).get("damage", -1)) == 0, "高防：攻方伤害应为 0（不伪造伤害）")
	_expect(String(fc_low.get("advantage_text", "")).begins_with("假定命中") and String(fc_low.get("advantage_text", "")).contains("不含必杀"), "预测应注明假定命中且不含必杀")
	# 反击：目标与攻方同职业同武器 → 互在射程内；攻方 0 防 → 目标反击 > 0；攻方 99 防 → 反击 0 伤害但仍可反击。
	var attacker_glass: Dictionary = attacker.duplicate(true)
	attacker_glass[&"stats"][&"def"] = 0
	var attacker_wall: Dictionary = attacker.duplicate(true)
	attacker_wall[&"stats"][&"def"] = 99
	var prev_glass: Dictionary = CombatSystem.preview(attacker_glass, low_def, 0, 0)
	var prev_wall: Dictionary = CombatSystem.preview(attacker_wall, low_def, 0, 0)
	_expect(int(prev_glass[&"defDmg"]) > 0 and int(prev_wall[&"defDmg"]) == 0, "0 防攻方应受到反击、99 防攻方反击伤害为 0（真实 preview）")
	var fc_glass: Dictionary = SrpgBattleAdapter.forecast_combat(attacker_glass, low_def, prev_glass, null)
	var fc_wall: Dictionary = SrpgBattleAdapter.forecast_combat(attacker_wall, low_def, prev_wall, null)
	_expect(int((fc_glass.get("attacker", {}) as Dictionary).get("remaining_hp", -1)) == maxi(0, 60 - int(prev_glass[&"defDmg"])), "反击：攻方剩余 HP 应按单次反击推演")
	_expect(int((fc_wall.get("attacker", {}) as Dictionary).get("remaining_hp", -1)) == 60, "0 伤害反击：攻方余量不变")
	_expect(int((fc_wall.get("defender", {}) as Dictionary).get("damage", -1)) == 0 and int((fc_wall.get("defender", {}) as Dictionary).get("hit", -1)) == int(prev_wall[&"defHit"]),
		"0 伤害反击仍显示为可反击（伤害 0、命中取 preview.defHit）")
	_expect(String(fc_wall.get("counter_text", "")).contains("无法击穿防御"), "0 伤害反击文案应明示无法击穿防御")
	_expect(int((fc_glass.get("defender", {}) as Dictionary).get("damage", -1)) == int(prev_glass[&"defDmg"]) and not String(fc_glass.get("counter_text", "")).contains("×2"),
		"守方反击只结算一次（内核未实现守方追击）")
	# 守方速差 ≥ 4：preview.defenderDouble=true，但 execute 不实现守方追击 → 伤害/余量不得 ×2。
	var fast_def: Dictionary = low_def.duplicate(true)
	fast_def[&"id"] = &"t_fast"
	fast_def[&"stats"][&"spd"] = int(attacker[&"stats"][&"spd"]) + 4
	var prev_fast: Dictionary = CombatSystem.preview(attacker, fast_def, 0, 0)
	_expect(bool(prev_fast[&"defenderDouble"]) and not bool(prev_fast[&"doubleAttack"]), "守方速差 ≥ 4 时 preview 应标记 defenderDouble")
	var fc_fast: Dictionary = SrpgBattleAdapter.forecast_combat(attacker, fast_def, prev_fast, null)
	_expect(int((fc_fast.get("defender", {}) as Dictionary).get("damage", -1)) == int(prev_fast[&"defDmg"]), "守方速差：预测条反击伤害不得 ×2")
	_expect(int((fc_fast.get("attacker", {}) as Dictionary).get("remaining_hp", -1)) == maxi(0, 60 - int(prev_fast[&"defDmg"])), "守方速差：攻方余量只扣一次反击")
	_expect(not String(fc_fast.get("counter_text", "")).contains("×2"), "守方速差：文案不得宣称守方追击")
	# 攻方速差 ≥ 4：攻方追击按 execute 实现 → 目标余量扣两次、文案「追击 ×2」。
	var slow_def: Dictionary = low_def.duplicate(true)
	slow_def[&"id"] = &"t_slow"
	slow_def[&"stats"][&"spd"] = 1
	slow_def[&"stats"][&"hp"] = 60
	slow_def[&"hp"] = 60
	var prev_slow: Dictionary = CombatSystem.preview(attacker, slow_def, 0, 0)
	_expect(bool(prev_slow[&"doubleAttack"]), "攻方速差 ≥ 4 时 preview 应标记 doubleAttack")
	var fc_slow: Dictionary = SrpgBattleAdapter.forecast_combat(attacker, slow_def, prev_slow, null)
	_expect(int((fc_slow.get("defender", {}) as Dictionary).get("remaining_hp", -1)) == maxi(0, 60 - 2 * int(prev_slow[&"atkDmg"])), "攻方追击：目标余量应扣两次")
	_expect(String(fc_slow.get("advantage_text", "")).contains("追击 ×2"), "攻方追击：文案应标明追击 ×2")
	# 守方射程够不着攻方（距离 = 攻方最大射程 + 1 > 守方射程）：无法反击，目标命中显示 0，
	# 文案明示「射程不及」（反击判定按守方自身射程，见 CombatSystem.can_counter）。
	var far_def: Dictionary = low_def.duplicate(true)
	far_def[&"id"] = &"t_far"
	far_def[&"position"] = Vector2i(1 + int(attacker[&"attackRange"][1]) + 1, 1)
	_expect(not CombatSystem.can_counter(attacker, far_def), "守方射程不及：can_counter 为 false")
	var prev_far: Dictionary = CombatSystem.preview(attacker, far_def, 0, 0)
	var fc_far: Dictionary = SrpgBattleAdapter.forecast_combat(attacker, far_def, prev_far, null)
	var far_counter_text := String(fc_far.get("counter_text", ""))
	_expect(far_counter_text.contains("无法反击") and far_counter_text.contains("射程不及")
		and int((fc_far.get("defender", {}) as Dictionary).get("hit", -1)) == 0,
		"守方射程不及：文案「目标射程不及 · 无法反击」且目标命中显示 0（实际「%s」）" % far_counter_text)
	# 夹击：攻方 (1,1) → 目标 (2,1)，对侧 (3,1) 放同阵营友军 → preview.pincer.active=true（真实判定）。
	var ally: Dictionary = attacker.duplicate(true)
	ally[&"id"] = &"t_ally"
	ally[&"name"] = "夹击友军"
	ally[&"position"] = Vector2i(3, 1)
	var allies: Array = [attacker, ally]
	var dmg: int = int(prev_slow[&"atkDmg"])
	_expect(dmg > 0, "夹击用例需要攻方伤害 > 0")
	# ⑧-1 双击第二击 KO：目标 HP = 单击 + 1 → 第二击倒下 → 夹击仅为候选，不追加 partner 伤害。
	var ko2_def: Dictionary = slow_def.duplicate(true)
	ko2_def[&"id"] = &"t_ko2"
	ko2_def[&"name"] = "二击倒目标"
	ko2_def[&"stats"][&"hp"] = dmg + 1
	ko2_def[&"hp"] = dmg + 1
	var prev_ko2: Dictionary = CombatSystem.preview(attacker, ko2_def, 0, 0, allies)
	_expect(bool(prev_ko2[&"doubleAttack"]) and bool((prev_ko2[&"pincer"] as Dictionary).get(&"active", false)), "二击倒用例：preview 应标记 doubleAttack 且夹击 active")
	var fc_ko2: Dictionary = SrpgBattleAdapter.forecast_combat(attacker, ko2_def, prev_ko2, null)
	_expect(bool(fc_ko2.get("second_strike_landed", false)) and not bool(fc_ko2.get("pincer_applied", true)), "二击倒：第二击命中后目标倒下，夹击不得追加")
	_expect(int((fc_ko2.get("defender", {}) as Dictionary).get("remaining_hp", -1)) == 0, "二击倒：目标余量 0")
	_expect(int((fc_ko2.get("attacker", {}) as Dictionary).get("damage", -1)) == 2 * dmg, "二击倒：攻方总伤害 = 两击，不含夹击伤害")
	_expect(String(fc_ko2.get("advantage_text", "")).contains("夹击候选") and not String(fc_ko2.get("advantage_text", "")).contains("夹击追击"), "二击倒：文案应为夹击候选而非夹击追击")
	# ⑧-2 目标整场存活（HP 充足）：夹击按 resolver target.hp>0 口径追加 partner 伤害。
	var tank_def: Dictionary = slow_def.duplicate(true)
	tank_def[&"id"] = &"t_tank"
	tank_def[&"name"] = "存活目标"
	tank_def[&"stats"][&"hp"] = 400
	tank_def[&"hp"] = 400
	var prev_tank: Dictionary = CombatSystem.preview(attacker, tank_def, 0, 0, allies)
	var pincer_dmg: int = int((prev_tank[&"pincer"] as Dictionary).get(&"damage", 0))
	_expect(bool(prev_tank[&"pincer"].get(&"active", false)) and pincer_dmg > 0, "存活用例：夹击 active 且 partner 伤害 > 0")
	# 真实 GridSystem 提供 units 字典 → 伙伴名按 partner_id 查表。
	var plain_row: Array = [[&"plain", &"plain", &"plain", &"plain"], [&"plain", &"plain", &"plain", &"plain"], [&"plain", &"plain", &"plain", &"plain"], [&"plain", &"plain", &"plain", &"plain"]]
	var grid := GridSystem.new(4, 4, plain_row)
	grid.units = {attacker[&"id"]: attacker, ally[&"id"]: ally, tank_def[&"id"]: tank_def}
	var fc_tank: Dictionary = SrpgBattleAdapter.forecast_combat(attacker, tank_def, prev_tank, grid)
	_expect(bool(fc_tank.get("pincer_applied", false)), "存活：夹击追击应生效")
	_expect(int((fc_tank.get("defender", {}) as Dictionary).get("remaining_hp", -1)) == 400 - 2 * dmg - pincer_dmg, "存活：目标余量 = 首击 + 追击 + 夹击")
	_expect(int((fc_tank.get("attacker", {}) as Dictionary).get("damage", -1)) == 2 * dmg + pincer_dmg, "存活：攻方总伤害含夹击伤害")
	_expect(String(fc_tank.get("advantage_text", "")).contains("夹击追击 · 夹击友军"), "存活：文案标明夹击追击与伙伴名")
	# ⑧-3 首击 KO：即使 can_counter 成立，文案与伤害均不得出现反击。
	var ko1_def: Dictionary = slow_def.duplicate(true)
	ko1_def[&"id"] = &"t_ko1"
	ko1_def[&"name"] = "一击倒目标"
	ko1_def[&"stats"][&"hp"] = 1
	ko1_def[&"hp"] = 1
	var prev_ko1: Dictionary = CombatSystem.preview(attacker, ko1_def, 0, 0, allies)
	var fc_ko1: Dictionary = SrpgBattleAdapter.forecast_combat(attacker, ko1_def, prev_ko1, null)
	_expect(bool(fc_ko1.get("first_strike_ko", false)) and int((fc_ko1.get("defender", {}) as Dictionary).get("damage", -1)) == 0, "一击倒：守方伤害 0")
	_expect(String(fc_ko1.get("counter_text", "")) == "首击击倒 · 目标无法反击", "一击倒：反击文案不得宣称反击命中/伤害")
	_expect(int((fc_ko1.get("attacker", {}) as Dictionary).get("remaining_hp", -1)) == 60, "一击倒：攻方余量不变（无反击）")


# ============================================================
# ⑨ 星盘几何：非方形 graph 宽高下节点在界内、同层等像素半径、根节点在圆心
# ============================================================
func _test_skilltree_geometry(session: Node) -> void:
	session.create_profile("星盘", AIDifficultyScript.DEFAULT)
	var profile: Dictionary = session.get_profile()
	var roster: Array = profile.get("roster", [])
	_expect(not roster.is_empty(), "星盘测试需要真实名册")
	if roster.is_empty():
		return
	var unit_id := String((roster[0] as Dictionary).get("id", ""))
	var model: Dictionary = SrpgCampaignAdapter.skilltree_model(session, unit_id, "")
	var nodes: Array = model.get("nodes", [])
	_expect(nodes.size() == SrpgCampaignAdapter.SKILLTREE_BRANCHES.size() * SrpgCampaignAdapter.SKILLTREE_TIERS.size() + 1, "星盘应为三支×三层 + 根节点")
	var real_skills := 0
	for n: Variant in nodes:
		if String((n as Dictionary).get("kind", "")) == "skill":
			real_skills += 1
	_expect(real_skills == ((roster[0] as Dictionary).get("skills", []) as Array).size(), "真实已学技能应全部映射为已解锁节点")
	_expect(real_skills > 0 and (model.get("links", []) as Array).size() == SrpgCampaignAdapter.SKILLTREE_BRANCHES.size() * SrpgCampaignAdapter.SKILLTREE_TIERS.size(), "连线应为每支 根→层1→层2→层3")
	for size_value: Vector2 in [Vector2(640, 300), Vector2(300, 640), Vector2(520, 520)]:
		var graph: Control = SrpgSkillGraph.new()
		graph.size = size_value
		root.add_child(graph)
		graph.set_model(model)
		await process_frame
		var buttons: Array = []
		for c in graph.get_children():
			if c is Button:
				buttons.append(c)
		_expect(buttons.size() == nodes.size(), "星盘按钮数应等于节点数（%d vs %d）" % [buttons.size(), nodes.size()])
		var center_px := Vector2(size_value.x * 0.5, size_value.y * SrpgCampaignAdapter.SKILLTREE_CENTER.y)
		var scale := minf(size_value.x, size_value.y)
		var tier_radius: Dictionary = {}
		for node_value: Variant in nodes:
			var node: Dictionary = node_value
			# 视图公开坐标函数：按钮中心 == get_node_center；连线端点 == 两端节点中心。
			var node_center: Vector2 = graph.call("get_node_center", String(node.get("id", "")))
			for link_value: Variant in model.get("links", []):
				var link: Dictionary = link_value
				if String(link.get("to", "")) != String(node.get("id", "")):
					continue
				var endpoints: PackedVector2Array = graph.call("get_link_endpoints", link)
				_expect(endpoints.size() == 2 and endpoints[1].distance_to(node_center) <= 0.5, "连线终点应落在节点中心（%s）" % String(node.get("id", "")))
			_expect(node_center.x >= 0.0 and node_center.x <= size_value.x and node_center.y >= 0.0 and node_center.y <= size_value.y,
				"星盘节点 %s 中心应在 graph 界内（%s 于 %s）" % [String(node.get("id", "")), str(node_center), str(size_value)])
			var expected: Vector2 = center_px + ((node.get("position", SrpgCampaignAdapter.SKILLTREE_CENTER) as Vector2) - SrpgCampaignAdapter.SKILLTREE_CENTER) * scale
			_expect(node_center.distance_to(expected) <= 1.0, "星盘节点 %s 应按 s=min(宽,高) 等比映射（%s vs %s）" % [String(node.get("id", "")), str(node_center), str(expected)])
			if String(node.get("kind", "")) == "root":
				_expect(node_center.distance_to(center_px) <= 1.0, "根节点应位于圆心（底中）")
			else:
				var tier := int(node.get("tier", 0))
				var radius := node_center.distance_to(center_px)
				if tier_radius.has(tier):
					_expect(absf(radius - float(tier_radius[tier])) <= 1.0, "同层节点像素半径应相等（非方形不拉椭圆）")
				else:
					tier_radius[tier] = radius
		_expect(tier_radius.size() == SrpgCampaignAdapter.SKILLTREE_TIERS.size() and float(tier_radius.get(1, 0.0)) < float(tier_radius.get(3, 0.0)), "层半径应随层数递增")
		graph.queue_free()
		await process_frame
	session.leave_profile()
