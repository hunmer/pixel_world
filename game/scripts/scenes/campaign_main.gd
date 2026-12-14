## scripts/scenes/campaign_main.gd — 冒险入口装配层
##
## Campaign.tscn 的根脚本：装配四屏（存档选择 / 基地 Hub / 关卡列表 /
## 营地商店）与模态层，路由屏间切换，向 CampaignSession 转发 changed 事件
## （事件驱动，不轮询）。出征经 battle_requested 信号 +
## campaign_battle_bridge（直接 preload）跳转 Battle.tscn。
##
## 新 SRPG UI（ui/srpg，默认路径）由 SrpgScreen 渲染，本类只做「真实模型构建
## （SrpgCampaignAdapter）+ 动作转发（存档 / 装卸 / 出征 / 结算全部走
## CampaignSession 权威接口）」。`srpg_ui = false` 整体回退旧流程。
## 战斗屏不在本场景：由 BattleUI 挂 SrpgBattleHud。
extends Control

signal battle_requested(level_id: String)

const SaveSelectScript = preload("res://scripts/scenes/campaign_save_select.gd")
const HubScript = preload("res://scripts/scenes/campaign_hub.gd")
const LevelsScript = preload("res://scripts/scenes/campaign_levels.gd")
const ShopScript = preload("res://scripts/scenes/campaign_shop.gd")
const ModalScript = preload("res://scripts/scenes/campaign_modal.gd")
const CampaignFormatScript = preload("res://scripts/scenes/campaign_format.gd")
const CampaignDifficultyScript := preload("res://scripts/campaign/campaign_difficulty.gd")
const AIDifficultyScript = preload("res://scripts/systems/ai_difficulty.gd")
## 战斗桥接已落盘：直接 preload（缺失会在加载期暴露，而非运行期兜底）。
const BattleBridgeScript = preload("res://scripts/battle/campaign_battle_bridge.gd")
## 新 UI 聚合屏与只读模型适配器（同样 preload：缺失在加载期暴露）。
const SrpgScreenScript = preload("res://ui/srpg/srpg_screen.gd")
const SrpgAdapter := preload("res://scripts/campaign/srpg_campaign_adapter.gd")
const LoadingScreenScript := preload("res://scripts/ui/loading_screen.gd")
const StudioClientScript := preload("res://scripts/studio/studio_client.gd")

const ADVENTURE_LOADING_INTRO_SECONDS := 0.12
const ADVENTURE_LOADING_REVEAL_SECONDS := 0.20
const ADVENTURE_LOADING_MIN_MSEC := 3000
const ADVENTURE_LOADING_MAP_PROGRESS := 0.55

## 新 UI 开关：默认走 ui/srpg；置 false 回退旧四屏流程。
var srpg_ui := true
var studio_preferences_path := StudioClientScript.PREFERENCES
var studio_installer: StudioInstaller

@onready var _loading_screen := get_node("/root/LoadingScreen") as LoadingScreenScript

var _screens: Control
var _modal_layer: Control
var _save_select: Control
var _hub: Control
var _levels: Control
var _shop: Control
var _srpg: Control
var _srpg_screen_id := ""
var _creating_adventure := false
var _playing_opening := false
var _settling_shop_trade := false
var _starting_campaign := false
static var _checked_startup_update := false
## 新屏跨屏状态：当前关卡 / 选中单位 / 整备页签 / 设置返回屏 / 商店返回屏。
var _srpg_state := {
	"chapter_id": "",
	"selected_unit_id": "",
	"selected_entry_id": "",
	"active_tab": "deploy",
	"settings_return": "title",
	"shop_return": "worldmap",
	"skilltree_node": "",
	"new_adventure_return": "title",
}


var _town: Node2D
var _town_prep := false
var _loading_town := false


func _enter_home(scene_id := "") -> bool:
	# 读档会先释放旧营地。界面返回则复用原地图、角色和镜头。
	if _town != null and scene_id.is_empty():
		_show_town()
		return true
	var sess := session()
	if sess == null or not sess.has_method("load_scene_map"):
		return false
	if scene_id.is_empty() and sess.has_method("has_home_map") and not sess.has_home_map():
		return false
	# 无序章的新游戏已有建档遮罩，沿用它的进度与关闭时机。
	if _creating_adventure:
		_loading_screen.set_loading_text("正在进入营地…")
		return _build_town(sess, scene_id)
	_loading_town = true
	_loading_screen.show_loading("正在进入营地…", true)
	_loading_screen.set_loading_progress(0.0)
	# 先让遮罩上屏，再同步解析地图和创建 3D 场景。
	await get_tree().create_timer(ADVENTURE_LOADING_INTRO_SECONDS, true, false, true).timeout
	if not _loading_town:
		return false
	var entered := _build_town(sess, scene_id)
	if entered:
		_loading_screen.set_loading_progress(1.0)
		await get_tree().process_frame
		if not _loading_town:
			return true
		await get_tree().create_timer(ADVENTURE_LOADING_REVEAL_SECONDS, true, false, true).timeout
	_finish_town_loading()
	return entered


func _finish_town_loading() -> void:
	if _loading_town:
		_loading_town = false
		if is_instance_valid(_loading_screen):
			_loading_screen.hide_loading()


func _build_town(sess: Node, scene_id: String) -> bool:
	var loaded: Dictionary = sess.load_scene_map(scene_id)
	if loaded.is_empty():
		return false
	if not loaded.get("ok", false):
		open_error("场景加载失败", str(loaded.get("error", "")))
		return false
	_drop_town()
	_town = load("res://scripts/scenes/campaign_town.gd").new()
	_town.name = "Town"
	_town.chapter = loaded.chapter
	_town.facility_requested.connect(_use_facility)
	_town.dialogue_mount = mount_overlay
	_town.input_blocked = func(): return _creating_adventure or _loading_town or modal_open()
	_screens.add_child(_town)
	_show_town()
	return true


func _drop_town() -> void:
	if _town != null:
		_screens.remove_child(_town)
		_town.queue_free()
		_town = null
	_town_prep = false


func _show_town() -> void:
	_town_prep = false
	_srpg_screen_id = "town"
	for child in _screens.get_children():
		child.visible = child == _town
	_town.process_mode = Node.PROCESS_MODE_INHERIT


func _home_or_map() -> void:
	if not await _enter_home():
		show_srpg("worldmap")


func _use_facility(action: String) -> void:
	if _srpg_screen_id != "town" or modal_open():
		return
	match action:
		"exit":
			go_levels()
		"shop":
			go_shop()
		"units", "inventory", "deploy", "skilltree":
			_town_prep = true
			_srpg_state.active_tab = "units" if action == "skilltree" else action
			_srpg_state.selected_entry_id = ""
			if action == "skilltree":
				var prep := SrpgAdapter.prep_model(session(), "", _srpg_state.selected_unit_id)
				go_skilltree(prep.selected_unit_id)
			else:
				show_srpg("prep")


func _on_town_click(event: InputEvent) -> void:
	if _town == null or not _town.visible or _creating_adventure or _loading_town or modal_open():
		return
	if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		_town.walk_to_screen(event.position)
		_screens.accept_event()


func _town_menu() -> void:
	_town.cancel_route()
	var actions := [{"text": "继续", "id": "cancel"}, {"text": "出城", "id": "exit"},
		{"text": "设置", "id": "settings"}, {"text": "返回标题", "id": "title"}]
	for entry: Dictionary in session().scene_maps():
		if entry.source != _town.chapter.get("scene_source", ""):
			actions.append({"text": entry.name, "id": "scene:" + str(entry.id)})
	var menu := open_modal(_town.chapter.name, "靠近居民或设施按 E 互动，也可点击居民走近交谈。前往指挥大帐或营门可选择战场。", actions)
	menu.connect("chosen", func(choice: String) -> void:
		match choice:
			"exit": go_levels()
			"settings":
				_srpg_state.settings_return = "town"
				show_srpg("settings")
			"title":
				_drop_town()
				session().leave_profile()
				show_srpg("title")
			_:
				if choice.begins_with("scene:"):
					_enter_home(choice.trim_prefix("scene:"))
	)


func _process(_delta: float) -> void:
	if _town != null and _town.visible and not _creating_adventure and not _loading_town and not modal_open():
		_town.poll_movement(_delta)


func _ready() -> void:
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_screens = Control.new()
	_screens.name = "Screens"
	_screens.gui_input.connect(_on_town_click)
	_screens.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(_screens)

	_save_select = SaveSelectScript.new()
	_save_select.name = "SaveSelect"
	_save_select.call("setup", self)
	_screens.add_child(_save_select)

	_hub = HubScript.new()
	_hub.name = "Hub"
	_hub.call("setup", self)
	_screens.add_child(_hub)

	_levels = LevelsScript.new()
	_levels.name = "Levels"
	_levels.call("setup", self)
	_screens.add_child(_levels)

	_shop = ShopScript.new()
	_shop.name = "Shop"
	_shop.call("setup", self)
	_screens.add_child(_shop)

	# 新 UI 作为 Screens 的一个屏：模态层焦点陷阱 / 互斥语义自动覆盖它。
	_srpg = SrpgScreenScript.new()
	_srpg.name = "SrpgScreen"
	_srpg.visible = false
	_srpg.connect("action_requested", Callable(self, "_on_srpg_action"))
	_screens.add_child(_srpg)

	_modal_layer = Control.new()
	_modal_layer.name = "ModalLayer"
	_modal_layer.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_modal_layer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_modal_layer)

	var sess := session()
	if srpg_ui and sess != null and sess.has_method("restore_installed_campaign"):
		var already_open: bool = sess.call("is_studio_campaign")
		var preferences := ConfigFile.new()
		preferences.load(studio_preferences_path)
		var preferred: Variant = preferences.get_value("startup", "campaign", [])
		var local_root := str(preferences.get_value("startup", "local_root", ""))
		sess.call("restore_installed_campaign", studio_installer, preferred if preferred is Array else [], local_root)
		if not sess.call("is_studio_campaign") and not _has_campaign_content(sess) and get_tree().current_scene == self:
			get_tree().change_scene_to_file.call_deferred("res://scenes/StudioProjects.tscn")
			return
		if not already_open and local_root.is_empty() and not _checked_startup_update:
			var identity: Array = sess.call("studio_identity")
			if identity.size() == 3:
				_checked_startup_update = true
				_starting_campaign = true
				_finish_campaign_startup_after_update.call_deferred(sess, identity, preferences)
				return
	_finish_campaign_startup(sess)


func _finish_campaign_startup_after_update(sess: Node, identity: Array, preferences: ConfigFile) -> void:
	var url := StudioClientScript.source_url(preferences, identity[0])
	var failure := ""
	if not url.is_empty() and str(identity[2]).is_valid_int():
		var client := StudioClientScript.new()
		if studio_installer != null:
			client.installer = studio_installer
		client.request_timeout = 4.0
		add_child(client)
		show_srpg("title")
		_loading_screen.show_loading("正在检查档案更新…", true)
		var catalog := await client.fetch_catalog(url)
		_loading_screen.hide_loading()
		var update := StudioClientScript.available_update(catalog, identity[0], identity[1], identity[2])
		if not update.is_empty():
			var version: String = update.version
			var modal := open_modal("发现档案更新",
				StudioClientScript.update_message(update.name, identity[2], version), StudioClientScript.update_actions(version))
			var action: String = await modal.chosen
			if action == "update":
				failure = await _apply_startup_update(sess, client, url, identity, version)
		client.queue_free()
	_starting_campaign = false
	_finish_campaign_startup(sess, failure)


func _apply_startup_update(sess: Node, client: StudioClient, url: String, identity: Array, version: String) -> String:
	var previous := client.load_installed_chapter(identity[0], identity[1], identity[2])
	if not previous.get("ok", false):
		return str(previous.error)
	_loading_screen.show_loading("正在更新到 v%s…" % version, true)
	client.download_progress.connect(func(current: int, total: int, _path: String) -> void:
		_loading_screen.set_loading_progress(float(current) / total))
	client.request_timeout = StudioClientScript.TIMEOUT_SECONDS
	var active: String = client.installer.active_version(identity[0], identity[1])
	var updated := await client.install_release(url, identity[0], identity[1], version, previous)
	_loading_screen.hide_loading()
	if not updated.get("ok", false):
		return str(updated.error)
	var result: Dictionary = sess.call("open_installed_campaign", client.installer, updated)
	if not result.get("ok", false):
		client.installer.set_active_version(identity[0], identity[1], active)
		return str(result.error)
	StudioClientScript.remember_campaign(studio_preferences_path, updated)
	var cleaned: Dictionary = sess.call("clean_installed_versions", client.installer, identity[0], identity[1])
	if not cleaned.ok:
		push_warning(str(cleaned.get("error", "无法清理旧版本")))
	return ""


func _finish_campaign_startup(sess: Node, update_failure := "") -> void:
	var has_profile := not CampaignFormatScript.call_raw_dict(sess, "get_profile").is_empty()
	if srpg_ui and not has_profile and get_tree().current_scene == self and sess != null and sess.call("is_studio_campaign"):
		var identity: Array = sess.call("studio_identity")
		_enter_game.call_deferred(identity[1], update_failure)
		return
	if sess != null and sess.has_signal("changed"):
		sess.connect("changed", Callable(self, "_on_session_changed"))
	if srpg_ui:
		if has_profile:
			if not CampaignFormatScript.call_raw_dict(sess, "get_last_result").is_empty():
				show_srpg("results")
			else:
				_home_or_map()
		else:
			show_srpg("title")
	elif has_profile:
		go_hub()
	else:
		go_save_select()
	if not update_failure.is_empty() and not modal_open():
		open_error("档案更新失败", "%s\n继续使用当前版本。" % update_failure)


func _enter_game(project_id: String, failure: String) -> void:
	if not failure.is_empty():
		var modal := open_error("档案更新失败", "%s\n继续使用当前版本。" % failure)
		await modal.chosen
	if get_node("/root/SceneArgs").call("enter_project", project_id) != OK:
		open_error("启动失败", "无法打开游戏入口。")


func session() -> Node:
	return get_tree().root.get_node_or_null("CampaignSession")


func settings_node() -> Node:
	return get_tree().root.get_node_or_null("Settings")


func go_save_select() -> void:
	if srpg_ui:
		show_srpg("saves")
	else:
		_switch_screen(_save_select)


func go_new_adventure(return_to := "title") -> void:
	_srpg_state.new_adventure_return = return_to
	show_srpg("new_adventure")


func go_hub() -> void:
	if srpg_ui:
		# 兼容入口（商店返回 / 旧屏返回）回新 UI：回到进入商店前的整备屏，否则战略地图。
		var target: String = String(_srpg_state.shop_return) if not String(_srpg_state.shop_return).is_empty() else _srpg_screen_id
		_srpg_state.shop_return = ""
		if target == "town" and _town != null:
			_show_town()
		elif target == "prep" and (_town_prep or not String(_srpg_state.chapter_id).is_empty()):
			show_srpg("prep")
		else:
			show_srpg("worldmap")
		return
	_switch_screen(_hub)


func go_levels() -> void:
	if srpg_ui:
		show_srpg("worldmap")
		return
	_switch_screen(_levels)


func go_shop() -> void:
	if srpg_ui:
		if _srpg_screen_id == "shop" and _srpg.visible:
			return
		_srpg_state.shop_return = _srpg_screen_id if _srpg_screen_id in ["town", "prep"] else "worldmap"
		show_srpg("shop")
		return
	_switch_screen(_shop)


func go_skilltree(unit_id: String) -> void:
	if not srpg_ui:
		return
	_srpg_state.selected_unit_id = unit_id
	show_srpg("skilltree")


func _switch_screen(screen: Control) -> void:
	for child: Node in _screens.get_children():
		child.visible = false
	screen.visible = true
	if screen.has_method("on_shown"):
		screen.call("on_shown")


## 模态层是否有弹窗打开（屏 on_shown 抓焦前检查，避免对已被陷阱禁用
## 焦点的背景控件重复抓焦）。
func modal_open() -> bool:
	return _modal_layer.get_child_count() > 0


func _on_session_changed(_reason: String = "") -> void:
	if _creating_adventure or _settling_shop_trade:
		return
	if srpg_ui and is_inside_tree() and _srpg != null and is_instance_valid(_srpg) and _srpg.visible:
		if _srpg_screen_id == "shop" and modal_open():
			return
		# 会话变化（装卸 / 购买 / 结算）→ 同屏重建真实模型；延后一帧避开按钮信号栈。
		call_deferred("_refresh_srpg")
		return
	for child: Node in _screens.get_children():
		if child.visible and child.has_method("on_data_changed"):
			child.call("on_data_changed")
			return


# ============================================================
# 新 UI 路由
# ============================================================

## 显示新 UI 某屏；model 省略时按屏 id 从权威数据现场构建。
func show_srpg(screen_id: String, model: Dictionary = {}) -> void:
	if not srpg_ui or _srpg == null:
		return
	if _town != null:
		if screen_id == "town":
			_show_town()
			return
		_town.process_mode = Node.PROCESS_MODE_DISABLED
		if screen_id in ["title", "saves", "new_adventure"]:
			_drop_town()
	_srpg_screen_id = screen_id
	for child: Node in _screens.get_children():
		child.visible = false
	_srpg.visible = true
	_srpg.call("show_screen", screen_id, model if not model.is_empty() else _build_srpg_model(screen_id))


func srpg_screen_id() -> String:
	return _srpg_screen_id


func _refresh_srpg() -> void:
	# 延后一帧执行：期间可能已切到战场（节点离树），离树后不再重建视图。
	if not is_inside_tree() or not srpg_ui or _srpg == null or not is_instance_valid(_srpg):
		return
	if _creating_adventure or not _srpg.visible or _srpg_screen_id == "":
		return
	if _srpg_screen_id in ["shop", "new_adventure"] and modal_open():
		return
	_srpg.call("show_screen", _srpg_screen_id, _build_srpg_model(_srpg_screen_id), _srpg_screen_id in ["prep", "shop"])


## 屏 id → 真实模型（全部来自 SrpgCampaignAdapter，不含原型示例值）。
func _build_srpg_model(screen_id: String) -> Dictionary:
	var sess := session()
	match screen_id:
		"title":
			var model := SrpgAdapter.title_model(sess)
			if sess != null and sess.has_method("studio_identity"):
				var identity: Array = sess.call("studio_identity")
				if identity.size() == 3:
					var prefs := ConfigFile.new()
					prefs.load(studio_preferences_path)
					var key := JSON.stringify(identity.slice(0, 2)).sha256_text()
					model.subtitle = "当前档案 · %s" % prefs.get_value("project_names", key, identity[1])
			return model
		"new_adventure":
			return SrpgAdapter.new_adventure_model(sess)
		"worldmap":
			return SrpgAdapter.worldmap_model(sess, String(_srpg_state.chapter_id))
		"shop":
			var shop := SrpgAdapter.shop_model(sess)
			shop["back_text"] = {"prep": "返回整备", "town": "返回营地"}.get(_srpg_state.shop_return, "返回地图")
			return shop
		"prep":
			var prep := SrpgAdapter.prep_model(
				sess, "" if _town_prep else String(_srpg_state.chapter_id),
				String(_srpg_state.selected_unit_id), String(_srpg_state.active_tab),
				String(_srpg_state.selected_entry_id)
			)
			if _town_prep:
				prep["town"] = true
				prep["chapter"] = {"name": _town.chapter.name}
				prep["can_launch"] = false
			return prep
		"skilltree":
			return SrpgAdapter.skilltree_model(
				sess, String(_srpg_state.selected_unit_id), String(_srpg_state.skilltree_node)
			)
		"results":
			return SrpgAdapter.results_model(sess)
		"saves":
			return SrpgAdapter.saves_model(sess)
		"settings":
			return SrpgAdapter.settings_model(settings_node())
		"uikit":
			return SrpgAdapter.uikit_model(settings_node())
	return {"placeholder_notice": "未知屏：%s" % screen_id}


## SrpgScreen 唯一入口：所有按钮只发 action，这里转发到权威接口。
func _on_srpg_action(action: String, payload: Dictionary) -> void:
	if _playing_opening:
		return
	if _creating_adventure or _loading_town or _starting_campaign:
		return
	var sess := session()
	var screen := String(payload.get("screen_id", _srpg_screen_id))
	match action:
		"title.start", "title.new":
			go_new_adventure()
		"new_adventure.confirm":
			if _srpg_screen_id == "new_adventure" and not modal_open():
				_confirm_adventure(str(payload.get("difficulty", "")), payload.get("overrides", {}))
		"new_adventure.customize":
			if _srpg_screen_id == "new_adventure" and not modal_open():
				_customize_adventure(str(payload.get("difficulty", "")))
		"new_adventure.back":
			_srpg_back()
		"title.continue":
			_title_continue(sess)
		"title.load_profile":
			_load_profile(sess, String(payload.get("profile_id", payload.get("id", ""))))
		"title.saves", "title.save_select":
			go_save_select()
		"saves.new":
			go_new_adventure("saves")
		"saves.back":
			show_srpg("title")
		"saves.load":
			_load_profile(sess, str(payload.get("profile_id", "")))
		"saves.copy", "saves.rename", "saves.delete":
			_open_save_action(action, str(payload.get("profile_id", "")))
		"studio.projects":
			if get_tree().change_scene_to_file("res://scenes/StudioProjects.tscn") == OK and sess != null and sess.has_method("leave_studio_campaign"):
				sess.call("leave_studio_campaign")
		"title.settings", "title.uikit":
			_srpg_state.settings_return = "title"
			show_srpg("settings" if action == "title.settings" else "uikit")
		"title.characters":
			get_tree().change_scene_to_file("res://scenes/CharacterCompendium.tscn")
		"title.quit":
			_confirm_quit()
		"map.select", "worldmap.select":
			_srpg_state.chapter_id = String(payload.get("chapter_id", payload.get("id", "")))
			_refresh_srpg()
		"map.enter", "worldmap.enter", "map.continue", "worldmap.continue":
			_enter_chapter(sess, String(payload.get("chapter_id", _srpg_state.chapter_id)))
		"map.back", "worldmap.back":
			if _town != null:
				_show_town()
				return
			CampaignFormatScript.call_void(sess, "leave_profile")
			show_srpg("title")
		"map.settings", "worldmap.settings":
			_srpg_state.settings_return = "worldmap"
			show_srpg("settings")
		"prep.select_unit":
			_srpg_state.selected_unit_id = String(payload.get("unit_id", ""))
			_srpg_state.selected_entry_id = ""
			_refresh_srpg()
		"prep.tab", "prep.select_tab":
			_srpg_state.active_tab = String(payload.get("tab", payload.get("tab_id", "units")))
			_refresh_srpg()
		"prep.toggle_deploy", "prep.deploy":
			open_error("部署", SrpgAdapter.NOTICE_DEPLOY)
		"prep.select_entry":
			_srpg_state.selected_entry_id = String(payload.get("entry_id", payload.get("item_id", "")))
			_srpg_state.selected_unit_id = String(payload.get("unit_id", _srpg_state.selected_unit_id))
			_refresh_srpg()
		"prep.equip":
			_equip(sess, payload)
		"prep.unequip":
			_unequip(sess, payload)
		"prep.launch", "prep.sortie":
			if not _town_prep:
				_launch(sess)
		"prep.shop":
			go_shop()
		"shop.buy", "shop.sell":
			if _srpg_screen_id == "shop" and not modal_open():
				_confirm_shop_trade(sess, str(payload.get("item_id", "")), action == "shop.sell")
		"shop.back":
			if _srpg_screen_id == "shop" and not modal_open():
				go_hub()
		"prep.skilltree":
			go_skilltree(String(payload.get("unit_id", _srpg_state.selected_unit_id)))
		"prep.settings":
			_srpg_state.settings_return = "prep"
			show_srpg("settings")
		"prep.back", "prep.retreat":
			_srpg_back()
		"skilltree.select":
			_srpg_state.skilltree_node = String(payload.get("node_id", ""))
			_refresh_srpg()
		"skilltree.unlock", "skilltree.reset", "skilltree.promote":
			# 无持久技能树 / 转职系统：明示占位，绝不消费任何资源。
			open_error("技能树", SrpgAdapter.NOTICE_SKILLTREE)
		"skilltree.back":
			show_srpg("prep")
		"results.continue", "results.back":
			CampaignFormatScript.call_void(sess, "clear_last_result")
			_home_or_map()
		"results.retry":
			_enter_chapter(sess, String(payload.get("chapter_id", payload.get("level_id", _srpg_state.chapter_id))))
		"results.settings":
			_srpg_state.settings_return = "results"
			show_srpg("settings")
		"settings.change", "uikit.change", "settings.set":
			_apply_setting(payload)
		"settings.reset":
			CampaignFormatScript.call_void(settings_node(), "reset_defaults")
			_refresh_srpg()
		"settings.back", "uikit.back", "settings.close":
			show_srpg(String(_srpg_state.settings_return))
		"results.title", "uikit.title":
			CampaignFormatScript.call_void(sess, "leave_profile")
			show_srpg("title")
		_:
			push_warning("SrpgScreen 未处理的动作：%s（屏 %s）" % [action, screen])


func _confirm_shop_trade(sess: Node, item_id: String, selling: bool) -> void:
	var shop := SrpgAdapter.shop_model(sess)
	for entry: Dictionary in shop.get("stock", []):
		if entry["id"] != item_id:
			continue
		if not bool(entry["can_sell"] if selling else entry["can_buy"]):
			_refresh_srpg()
			var reason := "没有可卖出的该物品" if selling else str(entry["reason"])
			_srpg.get_view("shop").show_feedback(reason, false)
			return
		var price := int(entry["sell_price"] if selling else entry["price"])
		var gold := int(shop["gold"])
		var category := str(entry.get("category", "items"))
		var verb := str({"repairs": "维修", "forge": "强化"}.get(category, "卖出" if selling else "购买"))
		var payment := "获得" if selling else "花费"
		var balance := gold + price if selling else gold - price
		var modal := open_modal(verb + "确认", "%s %s ×1，%s %d 金币。\n交易后持有 %d 金币。" % [verb, entry["name"], payment, price, balance], [
			{"text": verb, "semantic": 0, "id": "confirm", "focus": true},
			{"text": "取消", "semantic": 1, "id": "cancel"},
		])
		modal.connect("chosen", _on_shop_trade_chosen.bind(item_id, str(entry["name"]), selling, category))
		return
	_refresh_srpg()


func _on_shop_trade_chosen(action_id: String, item_id: String, item_name: String, selling: bool, category: String) -> void:
	if _srpg_screen_id != "shop" or _settling_shop_trade:
		return
	_srpg.get_view("shop").restore_trade_selection(item_id)
	if action_id != "confirm":
		_refresh_srpg()
		return
	_settling_shop_trade = true
	var result: Dictionary
	if category in ["weapons", "repairs", "forge"]:
		result = CampaignFormatScript.call_dict(session(), "purchase_weapon_offer", [item_id])
	elif selling:
		result = CampaignFormatScript.call_dict(session(), "sell_item", [item_id])
	else:
		result = CampaignFormatScript.call_dict(session(), "buy_item", [item_id, 1])
	_settling_shop_trade = false
	_refresh_srpg()
	var success := bool(result.get("ok", false))
	var notice := str(result.get("error", "交易失败"))
	if success:
		notice = "「%s」我收了，给你 %d G。" % [item_name, result["total_gain"]] if selling else (
			"谢谢你！「%s」收好了。" % item_name)
		if category == "repairs":
			notice = "「%s」耐久已恢复。" % item_name
		elif category == "forge":
			notice = "「%s」强化成功，威力 +1。" % item_name
	_srpg.get_view("shop").show_feedback(notice, success)


func _recent_profile_id(sess: Node) -> String:
	var fallback := ""
	for profile: Variant in CampaignFormatScript.call_array(sess, "list_profiles"):
		if profile is not Dictionary or not bool(profile.get("loadable", false)):
			continue
		var profile_id := str(profile.get("id", ""))
		if bool(profile.get("is_recent", false)):
			return profile_id
		if fallback.is_empty():
			fallback = profile_id
	return fallback


func _title_continue(sess: Node) -> void:
	if CampaignFormatScript.call_raw_dict(sess, "get_profile").is_empty():
		_load_profile(sess, _recent_profile_id(sess))
		return
	if await _enter_home():
		return
	var continue_level: Dictionary = CampaignFormatScript.call_raw_dict(sess, "get_last_opened_level")
	if not continue_level.is_empty():
		_srpg_state.chapter_id = String(continue_level.get("id", ""))
		show_srpg("prep")
	else:
		show_srpg("worldmap")


func _has_campaign_content(sess: Node) -> bool:
	return sess != null and (not sess.has_method("has_campaign_content") or sess.call("has_campaign_content"))


## 加载档案；失败弹错并返回 false（成功时会话已切档）。
func _load_profile(sess: Node, profile_id: String) -> bool:
	if profile_id == "":
		open_error("读取存档", "没有可加载的存档。")
		return false
	if sess != null and not _has_campaign_content(sess):
		open_error("读取存档", "战役内容不可用。请在「工作室项目」中打开存档对应的版本。")
		return false
	var loaded: Dictionary = CampaignFormatScript.call_dict(sess, "load_profile", [profile_id])
	if not bool(loaded.get("ok", false)):
		open_error(
			"读取失败",
			CampaignFormatScript.as_text(loaded.get("error", ""), "未知错误")
		)
		return false
	_srpg_state.chapter_id = ""
	_srpg_state.selected_unit_id = ""
	_drop_town()
	_enter_adventure(sess, CampaignFormatScript.call_raw_dict(sess, "campaign_opening"), str(loaded.get("notice", "")))
	return true


func _enter_adventure(sess: Node, opening: Dictionary, notice := "", created := false) -> void:
	if not opening.is_empty():
		var seen: Array = sess.story_seen_scenes("@opening")
		# 旧包的 done 只代表首组播完，沿原连线接续，避免重放序章。
		var chained: bool = not opening.get("nextFlows", []).is_empty()
		if "done" in seen and chained and "chain_done" not in seen and notice.is_empty():
			opening.skipFirst = true
		elif "done" in seen:
			opening = {}
	if not opening.is_empty():
		_playing_opening = true
		_screens.hide()
		var player := (load("res://scenes/StoryFlowPreview.tscn") as PackedScene).instantiate()
		player.set("embedded", true)
		player.connect("first_group_finished", sess.mark_story_scene_seen.bind("@opening", "done"))
		mount_overlay(player)
		var bgm := get_node_or_null("/root/Bgm") as AudioStreamPlayer
		var resume_music := bgm != null and bgm.playing and not bgm.stream_paused
		if resume_music:
			bgm.stream_paused = true
		player.call("start_preview", opening)
		var success: bool = await player.completed
		if resume_music:
			bgm.stream_paused = false
		var map_id := str(player.destination_map)
		var chapter_name := str(player.chapter_name)
		if success:
			var marker := "done" if opening.get("nextFlows", []).is_empty() else "chain_done"
			sess.mark_story_scene_seen("@opening", marker)
		_modal_layer.remove_child(player)
		player.queue_free()
		_screens.show()
		_playing_opening = false
		if not success:
			sess.leave_profile()
			show_srpg("title")
			return
		if not map_id.is_empty():
			var target: Dictionary = sess.story_map_target(map_id)
			if target.is_empty():
				show_srpg("worldmap")
				open_error("章节地图未发布", "《%s》关联的地图未包含在当前战役版本中。" % chapter_name)
			elif target.get("mapType") == "scene":
				await _enter_home(target.id)
			else:
				show_srpg("worldmap")
				_enter_chapter(sess, target.id)
			return
	if not await _enter_home():
		show_srpg("prep" if created and not str(_srpg_state.chapter_id).is_empty() else "worldmap")
	if not notice.is_empty():
		if not CampaignFormatScript.call_raw_dict(sess, "get_interrupted_battle").is_empty():
			_open_interrupted_battle_prompt(notice)
		else:
			open_error.call_deferred("存档提示", notice)


func _open_interrupted_battle_prompt(notice: String) -> void:
	var interrupted := CampaignFormatScript.call_raw_dict(session(), "get_interrupted_battle")
	var actions: Array = []
	var message := notice + "\n选择继续上次战斗、从头重新战斗，或返回选图（恢复出征前状态）。"
	if interrupted.has("chapter"):
		actions.append({"text": "继续战斗", "semantic": 0, "id": "resume", "focus": true})
	else:
		message = notice + "\n此存档没有战场快照，无法继续上次战斗，可重新战斗或返回选图（恢复出征前状态）。"
	actions.append({"text": "重新战斗", "semantic": 1, "id": "restart", "focus": actions.is_empty()})
	actions.append({"text": "返回选图", "semantic": 1, "id": "levels"})
	var modal := open_modal("战斗存档提示", message, actions, false, "", "", false)
	modal.connect("chosen", _on_interrupted_battle_chosen)


func _on_interrupted_battle_chosen(action_id: String) -> void:
	if action_id == "levels":
		var sess := session()
		var interrupted := CampaignFormatScript.call_raw_dict(sess, "get_interrupted_battle")
		var restored := CampaignFormatScript.call_dict(
			sess, "settle_battle", [str(interrupted.get("token", "")), &"abandon", {}]
		)
		if not bool(restored.get("ok", false)):
			_open_interrupted_battle_prompt("返回选图失败：%s" % str(restored.get("error", "未知错误")))
			return
		CampaignFormatScript.call_void(sess, "clear_last_result")
		_srpg_state.chapter_id = ""
		go_levels()
		if not bool(restored.get("persisted", true)):
			open_error("存档提示", str(restored.get("persist_warning", "存档写入失败，请重试保存。")))
		return
	if action_id == "resume":
		var resumed: Dictionary = BattleBridgeScript.resume_battle(get_tree())
		if not bool(resumed.get("ok", false)):
			_open_interrupted_battle_prompt("继续战斗失败：%s" % str(resumed.get("error", "未知错误")))
		return
	if action_id == "restart":
		var entered: Dictionary = BattleBridgeScript.enter_battle(
			get_tree(), "", true
		)
		if not bool(entered.get("ok", false)):
			_open_interrupted_battle_prompt("重新战斗失败：%s" % str(entered.get("error", "未知错误")))


func _open_save_action(action: String, profile_id: String) -> void:
	if _srpg_screen_id != "saves" or modal_open() or profile_id.is_empty():
		return
	for profile: Dictionary in _srpg.get_screen_model("saves").get("profiles", []):
		if str(profile.get("id", "")) != profile_id:
			continue
		var profile_name := str(profile.get("name", ""))
		var requires_name := action != "saves.delete"
		var caption := "删除" if not requires_name else ("复制" if action == "saves.copy" else "重命名")
		var message := "确定删除「%s」？删除后无法恢复。" % profile_name
		var initial_name := profile_name
		if requires_name:
			message = "为「%s」%s后的存档输入名称。" % [profile_name, caption]
			if action == "saves.copy":
				initial_name = profile_name.left(29) + " 副本"
		var modal := open_modal(caption + "存档", message, [
			{"text": "取消", "semantic": 1, "id": "cancel", "focus": not requires_name},
			{"text": caption, "semantic": 0 if requires_name else 2, "id": "confirm", "focus": requires_name},
		], requires_name, "冒险名称", initial_name)
		modal.connect("chosen", _on_save_action_chosen.bind(action, profile_id, modal))
		return


func _on_save_action_chosen(choice: String, action: String, profile_id: String, modal: Control) -> void:
	if choice != "confirm":
		return
	var method := {"saves.copy": "copy_profile", "saves.rename": "rename_profile", "saves.delete": "delete_profile"}
	var args := [profile_id]
	if action != "saves.delete":
		args.append(str(modal.call("get_input_text")))
	var result := CampaignFormatScript.call_dict(session(), method[action], args)
	if not bool(result.get("ok", false)):
		open_error("存档操作失败", str(result.get("error", "未知错误")))


func _confirm_adventure(id: String, overrides: Dictionary) -> void:
	var preset := CampaignDifficultyScript.preset(id)
	if preset.is_empty() or not CampaignDifficultyScript.validate_overrides(id, overrides):
		return
	var view: Control = _srpg.get_view("new_adventure")
	var confirmation: Control = view.call("make_confirmation", preset, overrides)
	var modal := open_modal("难度已锁定 · %s %s" % [preset["name"], preset["en"]], "", [
		{"text": "◂ 重新选择", "semantic": 1, "id": "cancel"},
		{"text": "开始游戏", "semantic": 0, "id": "confirm", "focus": true},
	], false, "", "", true, [], "", {"body": confirmation, "icon": preset["icon"], "close_button": true})
	modal.connect("chosen", func(choice: String) -> void:
		if choice == "confirm":
			_create_adventure(session(), id, overrides)
	)


func _customize_adventure(id: String) -> void:
	var preset := CampaignDifficultyScript.preset(id)
	if preset.is_empty():
		return
	var view: Control = _srpg.get_view("new_adventure")
	var editor: Control = view.call("make_rule_editor")
	open_modal("自定义规则 · 基于「%s」" % preset["name"], "", [
		{"text": "恢复预设", "semantic": 1, "id": "reset",
			"handler": Callable(view, "reset_rule_editor").bind(editor)},
		{"text": "应用并返回 ▸", "semantic": 0, "id": "apply", "focus": true},
	], false, "", "", true, [], "", {"body": editor, "icon": "icon_settings.png", "close_button": true})


func _create_adventure(sess: Node, difficulty: String, overrides: Dictionary) -> void:
	_creating_adventure = true
	_loading_screen.show_loading("正在创建冒险…", true)
	_loading_screen.set_loading_progress(0.0)
	var reveal_at := Time.get_ticks_msec() + ADVENTURE_LOADING_MIN_MSEC
	var created := CampaignFormatScript.call_dict(sess, "create_profile", [_next_adventure_name(sess), difficulty, overrides])
	if not bool(created.get("ok", false)):
		_finish_adventure_loading()
		open_error(
			"创建失败",
			"%s\n可稍后重试；问题持续请检查 CampaignSession 日志。"
			% CampaignFormatScript.as_text(created.get("error", ""), "未知错误")
		)
		return
	var new_id := str(created.get("profile_id", created.get("id", "")))
	var current := CampaignFormatScript.call_raw_dict(sess, "get_profile")
	if not new_id.is_empty() and str(current.get("id", "")) != new_id:
		var loaded: Dictionary = CampaignFormatScript.call_dict(sess, "load_profile", [new_id])
		if not bool(loaded.get("ok", false)):
			_finish_adventure_loading()
			open_error(
				"自动加载失败",
				"%s\n存档已创建，请从「存档」列表手动加载。"
				% CampaignFormatScript.as_text(loaded.get("error", ""), "未知错误")
			)
			_refresh_srpg()
			return
	elif current.is_empty():
		_finish_adventure_loading()
		open_error("创建成功但未能进入", "会话未返回新档 id 且未自动加载；请从「存档」列表手动加载。")
		_refresh_srpg()
		return
	await get_tree().create_timer(ADVENTURE_LOADING_INTRO_SECONDS).timeout
	if not _creating_adventure:
		return
	_loading_screen.set_loading_text("正在进入冒险…")
	_loading_screen.set_loading_progress(ADVENTURE_LOADING_MAP_PROGRESS)
	await get_tree().process_frame
	if not _creating_adventure:
		return
	var map := SrpgAdapter.worldmap_model(sess)
	_srpg_state.chapter_id = str(map.get("current_chapter_id", ""))
	_srpg_state.selected_unit_id = ""
	_srpg_state.selected_entry_id = ""
	_srpg_state.active_tab = "deploy"
	var opening := CampaignFormatScript.call_raw_dict(sess, "campaign_opening")
	if opening.is_empty():
		_enter_adventure(sess, opening, "", true)
	var fill_start := Time.get_ticks_msec()
	var fill_end := reveal_at - int(ADVENTURE_LOADING_REVEAL_SECONDS * 1000.0)
	var now := fill_start
	while now < fill_end:
		await get_tree().process_frame
		if not _creating_adventure:
			return
		now = Time.get_ticks_msec()
		var portion := minf(inverse_lerp(fill_start, fill_end, now), 1.0)
		_loading_screen.set_loading_progress(lerpf(ADVENTURE_LOADING_MAP_PROGRESS, 1.0, portion))
	_loading_screen.set_loading_progress(1.0)
	while Time.get_ticks_msec() < reveal_at:
		await get_tree().process_frame
		if not _creating_adventure:
			return
	_finish_adventure_loading()
	if not opening.is_empty():
		_enter_adventure(sess, opening, "", true)


func _finish_adventure_loading() -> void:
	if _creating_adventure:
		_creating_adventure = false
		if is_instance_valid(_loading_screen):
			_loading_screen.hide_loading()


func _exit_tree() -> void:
	_finish_town_loading()
	_finish_adventure_loading()


func _next_adventure_name(sess: Node) -> String:
	var names: Dictionary[String, bool] = {}
	for profile: Variant in CampaignFormatScript.call_array(sess, "list_profiles"):
		if profile is Dictionary:
			names[str(profile.get("name", ""))] = true
	var number := 1
	while names.has("冒险 %03d" % number):
		number += 1
	return "冒险 %03d" % number


## 进入整备：关卡必须存在且已解锁；否则弹错并回战略地图。
func _enter_chapter(sess: Node, chapter_id: String) -> void:
	if chapter_id == "":
		open_error("无法出征", "未选择关卡。")
		return
	var chapter: Dictionary = SrpgAdapter.chapter_model(sess, chapter_id)
	if chapter.is_empty():
		open_error("无法出征", "关卡不存在：%s" % chapter_id)
		show_srpg("worldmap")
		return
	if not bool(chapter.get("load_ok", true)):
		open_error("无法出征", "战场数据无效：%s" % String(chapter.get("load_error", "")))
		return
	if not bool(chapter.get("unlocked", false)):
		open_error("无法出征", "该关卡尚未解锁。")
		return
	_srpg_state.chapter_id = chapter_id
	if String(_srpg_state.selected_unit_id) == "":
		var profile: Dictionary = CampaignFormatScript.call_raw_dict(sess, "get_profile")
		var roster: Variant = profile.get("roster", [])
		if roster is Array and not (roster as Array).is_empty():
			_srpg_state.selected_unit_id = String(((roster as Array)[0] as Dictionary).get("id", ""))
	show_srpg("prep")


func _equip(sess: Node, payload: Dictionary) -> void:
	var unit_id := String(payload.get("unit_id", _srpg_state.selected_unit_id))
	# 视图 payload 键兼容：entry_id（约定）/ item_id（prep 视图历史键）/ id。
	var entry_id := String(payload.get("entry_id", payload.get("item_id", payload.get("id", ""))))
	var result: Dictionary = CampaignFormatScript.call_dict(sess, "equip_item", [unit_id, entry_id, bool(payload.get("replace_broken", false))])
	if not bool(result.get("ok", false)):
		open_error("装备失败", CampaignFormatScript.as_text(result.get("error", ""), "未知错误"))


func _unequip(sess: Node, payload: Dictionary) -> void:
	var unit_id := String(payload.get("unit_id", _srpg_state.selected_unit_id))
	var slot := String(payload.get("slot", ""))
	var result: Dictionary = CampaignFormatScript.call_dict(sess, "unequip_item", [unit_id, slot])
	if not bool(result.get("ok", false)):
		open_error("卸下失败", CampaignFormatScript.as_text(result.get("error", ""), "未知错误"))


## 出征：整备 → request_battle（先落盘快照再进战斗）。战前简报已移除，出击直接进战斗。
func _launch(sess: Node) -> void:
	if String(_srpg_state.chapter_id) == "":
		open_error("无法出征", "未选择关卡。")
		show_srpg("worldmap")
		return
	var chapter: Dictionary = SrpgAdapter.chapter_model(sess, String(_srpg_state.chapter_id))
	if not bool(chapter.get("unlocked", false)):
		open_error("无法出征", "该关卡尚未解锁。")
		show_srpg("worldmap")
		return
	request_battle(String(_srpg_state.chapter_id))


func _apply_setting(payload: Dictionary) -> void:
	# 视图 payload 键兼容：setting_id（uikit 视图）/ key / id。
	var key := String(payload.get("setting_id", payload.get("key", payload.get("id", ""))))
	var value: Variant = payload.get("value", payload.get("checked", null))
	var result: Dictionary = SrpgAdapter.apply_setting(settings_node(), key, value)
	if not bool(result.get("ok", false)):
		open_error("设置未生效", String(result.get("error", "")))
		return
	_refresh_srpg()


func _confirm_quit() -> void:
	var modal: Control = open_modal(
		"退出游戏",
		"确定要退出吗？未保存的进度将丢失。",
		[
			{"text": "退出", "semantic": 1, "id": "quit", "focus": true},
			{"text": "取消", "semantic": 0, "id": "cancel"},
		]
	)
	modal.connect("chosen", func(action_id: String) -> void:
		if action_id == "quit":
			CampaignFormatScript.call_void(session(), "save_current")
			get_tree().quit()
	)


# ============================================================
# 通用弹层
# ============================================================

## 通用模态入口；返回弹层控件（可继续 connect("chosen")）。scope 为 Screens，
## 打开期间背景层焦点全部禁用（焦点陷阱），关闭自动恢复。
## difficulty_options 非空时弹层附带互斥难度选择组（默认选中 difficulty_default）。
func open_modal(
	title: String,
	message: String,
	actions: Array,
	want_input: bool = false,
	input_placeholder: String = "",
	input_default: String = "",
	cancelable: bool = true,
	difficulty_options: Array = [],
	difficulty_default: String = "",
	presentation: Dictionary = {}
) -> Control:
	var modal: Control = ModalScript.new()
	modal.set("srpg_style", srpg_ui and _srpg.visible and _srpg_screen_id in ["shop", "saves", "new_adventure"])
	modal.call(
		"build", title, message, actions, _screens, want_input, input_placeholder,
		input_default, cancelable, difficulty_options, difficulty_default, presentation
	)
	_modal_layer.add_child(modal)
	modal.call("open")
	return modal


## 全屏覆盖层挂载点（装备弹层等交互面板）：与文本弹窗共用 _modal_layer，
## 使 modal_open() 互斥语义、ESC 屏级守卫与「关闭后焦点还原」对覆盖层一致生效。
func mount_overlay(control: Control) -> void:
	_modal_layer.add_child(control)


func open_error(title: String, message: String) -> Control:
	return open_modal(
		title,
		message,
		[{"text": "关闭", "semantic": 0, "id": "close", "focus": true}]
	)


## 出征：发信号（测试/外部可监听），再走战斗桥接（static）进入 Battle.tscn。
func request_battle(level_id: String) -> void:
	battle_requested.emit(level_id)
	var result: Variant = BattleBridgeScript.enter_battle(get_tree(), level_id)
	if not (result is Dictionary) or not bool((result as Dictionary).get("ok", false)):
		var detail := CampaignFormatScript.as_text(
			(result as Dictionary).get("error", "") if result is Dictionary else "",
			"未知错误"
		)
		open_error(
			"进入战斗失败",
			"%s\n本次未消耗出征状态，可重试或返回基地。" % detail
		)


func _unhandled_input(event: InputEvent) -> void:
	if _starting_campaign and modal_open():
		return
	if _playing_opening:
		return
	if _creating_adventure or _loading_town or _starting_campaign:
		get_viewport().set_input_as_handled()
		return
	if _modal_layer.get_child_count() > 0:
		return  # 弹层自行处理输入。
	if _town != null and _town.visible and event is InputEventKey and event.pressed and not event.echo:
		if event.keycode in [KEY_E, KEY_ENTER]:
			_town.interact()
		elif event.keycode in [KEY_ESCAPE, KEY_M]:
			_town_menu()
		elif _town.CURSOR_KEY_DIRECTIONS.has(event.keycode):
			_town.step(_town.CURSOR_KEY_DIRECTIONS[event.keycode], event.shift_pressed)
		else:
			return
		get_viewport().set_input_as_handled()
		return
	if srpg_ui and _srpg.visible and _srpg_screen_id == "new_adventure":
		if _handle_difficulty_shortcut(event):
			get_viewport().set_input_as_handled()
			return
	if not (event.is_action_pressed("ui_cancel") or event.is_action_pressed("menu_back")):
		return
	if srpg_ui and _srpg.visible:
		get_viewport().set_input_as_handled()
		_srpg_back()
		return
	if _shop.visible:
		get_viewport().set_input_as_handled()
		go_hub()
	elif _levels.visible:
		get_viewport().set_input_as_handled()
		go_hub()
	elif _hub.visible:
		get_viewport().set_input_as_handled()
		CampaignFormatScript.call_void(session(), "leave_profile")
		go_save_select()


func _handle_difficulty_shortcut(event: InputEvent) -> bool:
	var view: Control = _srpg.get_view("new_adventure")
	if event is InputEventJoypadButton and event.pressed and event.button_index == JOY_BUTTON_X:
		view.call("_request_customization")
		return true
	if event is not InputEventKey or not event.pressed or event.echo:
		return false
	match event.keycode:
		KEY_A:
			view.call("_request_confirmation")
		KEY_X:
			view.call("_request_customization")
		KEY_B:
			_srpg_back()
		_:
			return false
	return true


## 新 UI 屏级返回（ESC）：按屏回上一级；标题屏无上级，结算屏回战略地图。
func _srpg_back() -> void:
	match _srpg_screen_id:
		"saves":
			show_srpg("title")
		"new_adventure":
			if _srpg_state.new_adventure_return == "saves":
				go_save_select()
			else:
				show_srpg("title")
		"worldmap":
			if _town != null:
				_show_town()
				return
			CampaignFormatScript.call_void(session(), "leave_profile")
			show_srpg("title")
		"prep":
			if _town_prep:
				_show_town()
			else:
				show_srpg("worldmap")
		"shop":
			go_hub()
		"skilltree":
			show_srpg("prep")
		"results":
			CampaignFormatScript.call_void(session(), "clear_last_result")
			_home_or_map()
		"uikit", "settings":
			show_srpg(String(_srpg_state.settings_return))
		_:
			pass
