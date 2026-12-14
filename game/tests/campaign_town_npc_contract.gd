extends SceneTree

var failed := false

func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, label: String) -> void:
	if not ok:
		failed = true
		printerr(label)


func _run() -> void:
	var loaded := BattlefieldLoader.load_battlefield_inline({
		"mapType": "scene", "rows": ["......", "......", "......", "....w."],
		"playerUnits": [{"class": "swordsman", "x": 0, "y": 1}],
		"npcUnits": [
			{"class": "soldier", "name": "村民", "asset_id": "npc_villager", "x": 0, "y": 0},
			{"class": "soldier", "name": "商人", "asset_id": "npc_merchant", "x": 4, "y": 1},
			{"class": "soldier", "name": "信使", "asset_id": "npc_messenger", "x": 4, "y": 2},
		],
	})
	var main = load("res://scenes/Campaign.tscn").instantiate()
	main.srpg_ui = false
	root.add_child(main)
	main.srpg_ui = true
	var session := root.get_node("CampaignSession")
	session._state = {"id": "test", "name": "test", "gold": 400, "inventory": [],
		"roster": [], "completed_levels": [], "saved_at": 0.0}
	var town = load("res://scripts/scenes/campaign_town.gd").new()
	town.chapter = loaded.chapter
	town.facility_requested.connect(main._use_facility)
	town.dialogue_mount = main.mount_overlay
	main._town = town
	main._screens.add_child(town)
	main._show_town()
	await process_frame
	await process_frame
	var camera: Camera3D = town.board.camera
	for sprite: UnitSprite3D in town._portrait_origins:
		var foot: Vector2 = camera.unproject_position(sprite.portrait.global_position)
		foot.y += town._portrait_origins[sprite].y * root.get_visible_rect().size.y / camera.size
		var shadow := camera.unproject_position(sprite.get_node("FootShadow").global_position)
		_check(foot.distance_to(shadow) < 1.0, "角色脚点对齐地面阴影")
		_check(sprite.portrait.cast_shadow == GeometryInstance3D.SHADOW_CASTING_SETTING_OFF, "立绘不重复投影")
	_check(not town.step(Vector2i.UP), "队长不能踩进居民格")
	town.interact()
	var modal = main._modal_layer.get_child(0)
	_check(modal.model.choices.is_empty(), "村民没有商店")
	_check("麦子" in modal.find_child("DialogueText", true, false).text, "村民有专属对白")
	var before: Dictionary = town._waits.duplicate()
	town.poll_movement(10.0)
	_check(town._waits == before and not town.step(Vector2i.DOWN), "对话暂停移动")
	modal._advance.pressed.emit()
	var trader: Dictionary = town.chapter.npcUnits[1]
	var messenger: Dictionary = town.chapter.npcUnits[2]
	town.grid.building_cells["5,2"] = "tent"
	town.walk_to_screen(town.renderer.top_center_for(4, 1))
	_check(town._target_npc == trader and town._route.back() == Vector2i(3, 1), "点击商人走到相邻格")
	town._wander(10.0)
	_check(messenger.position == Vector2i(3, 2) and town.grid.unit_at(3, 2) == messenger, "居民避开水面、建筑和商人")
	_check(trader.position == Vector2i(4, 1), "交谈目标等待队长")
	var until := Time.get_ticks_msec() + 3500
	while not main.modal_open() and Time.get_ticks_msec() < until:
		await process_frame
	if not main.modal_open():
		printerr("未自动打开商人对话")
		quit(1)
		return
	modal = main._modal_layer.get_child(0)
	_check(modal.model.choices[0].id == "shop", "显示交易入口")
	modal._choices.get_child(0).pressed.emit()
	_check(main.srpg_screen_id() == "shop" and main._srpg_state.shop_return == "town", "进入营地商店")
	var loading := root.get_node("LoadingScreen")
	var transitions := []
	loading.visibility_changed.connect(func(): transitions.append(loading.visible))
	var actor = town.actor
	main._on_srpg_action("shop.back", {})
	_check(main.srpg_screen_id() == "town" and town.visible and town.hero.position == Vector2i(3, 1), "返回原位置")
	main._use_facility("inventory")
	_check(main.srpg_screen_id() == "prep" and not town.visible, "从营地打开整备")
	main._on_srpg_action("prep.shop", {})
	main._on_srpg_action("shop.back", {})
	_check(main.srpg_screen_id() == "prep" and not town.visible, "整备中的商店先返回整备")
	main._on_srpg_action("prep.back", {})
	_check(main.srpg_screen_id() == "town" and town.visible, "整备返回营地")
	main._home_or_map()
	_check(main._town == town and town.actor == actor and town.hero.position == Vector2i(3, 1), "复用营地、角色及原站位")
	_check(transitions.is_empty() and not loading.is_loading_shown(), "返回已有营地不触发加载遮罩")
	town.interact()
	_check(main.modal_open(), "返回后可以再次交谈")
	if main.modal_open():
		main._modal_layer.get_child(0).close("cancel")
	main.queue_free()
	await process_frame
	quit(1 if failed else 0)
