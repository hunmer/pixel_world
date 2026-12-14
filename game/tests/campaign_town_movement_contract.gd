extends SceneTree

const Loader = preload("res://scripts/core/battlefield_loader.gd")


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var loaded := Loader.load_battlefield_inline({
		"mapType": "scene", "rows": [".......", ".....fw", "......."],
		"playerUnits": [{"class": "swordsman", "x": 0, "y": 1}],
	})
	var town = load("res://scripts/scenes/campaign_town.gd").new()
	town.chapter = loaded.chapter
	for action in ["units", "deploy", "skilltree", "shop", "inventory", "exit", "exit"]:
		town._facilities.append({"action": action, "label": action, "cells": [Vector2i(0, 1)]})
	var main = load("res://scenes/Campaign.tscn").instantiate()
	main.srpg_ui = false
	root.add_child(main)
	main._screens.add_child(town)
	main._town = town
	main._show_town()
	await process_frame
	await process_frame
	var bgm := root.get_node("Bgm") as AudioStreamPlayer
	var original := bgm.stream
	var shortcuts_ok := _check_shortcuts(town, main, bgm)
	var sfx := root.get_node("Sfx")
	var frames := {}
	var steps := 0
	var cursor: int = sfx._pool_cursor
	var failed := false
	var deadline := Time.get_ticks_msec() + 5000
	while Time.get_ticks_msec() < deadline:
		if not town.moving:
			if steps == 5:
				break
			if not town.step(Vector2i.RIGHT):
				failed = true
				break
			steps += 1
		await process_frame
		if town.actor.get_pose() != &"run":
			failed = true
		frames[town.actor.portrait.texture.region] = true
	var sounds: int = posmod(sfx._pool_cursor - cursor, sfx._pool.size())
	var blocked: bool = not town.step(Vector2i.RIGHT)
	await process_frame
	await process_frame
	var idle: bool = town.actor.get_pose() == &"idle"
	var silent: bool = posmod(sfx._pool_cursor - cursor, sfx._pool.size()) == sounds
	print("走格=%d 动作帧=%d 脚步=%d 水格阻挡=%s 待机=%s" % [steps, frames.size(), sounds, blocked, idle])
	var ok: bool = not failed and steps == 5 and frames.size() >= 4 and sounds == 5 and blocked and idle and silent \
			and sfx._last_play_at.has(&"step_plain") and sfx._last_play_at.has(&"step_forest")
	if ok:
		ok = await _check_clicks(town)
	main.queue_free()
	await process_frame
	quit(0 if ok and shortcuts_ok and bgm.stream == original else 1)


func _check_shortcuts(town: Node, main: Node, bgm: AudioStreamPlayer) -> bool:
	var left := town.get_node("LeftShortcuts")
	var right := town.get_node("RightShortcuts")
	var actions := []
	var map_clicks := []
	town.facility_requested.connect(func(action): actions.append(action))
	main._screens.gui_input.connect(func(event):
		if event is InputEventMouseButton and event.pressed:
			map_clicks.append(event.position))
	town.interact()
	town._route.append(Vector2i.ZERO)
	for button: Button in left.get_children() + right.get_children():
		var rect := button.get_global_rect()
		if button.icon == null or not root.get_visible_rect().encloses(rect):
			return false
		if (rect.get_center().x < root.get_visible_rect().size.x / 2) != (button.get_parent() == left):
			return false
		_click_at(rect.get_center())
	var music := right.get_node("music") as Button
	var first := bgm.stream
	_click_at(music.get_global_rect().get_center())
	var switched: bool = first != bgm.stream and bgm.playing and bgm.stream.loop
	print("快捷入口=%s 点击穿透=%s 切歌=%s" % [actions, map_clicks, switched])
	return actions == ["units", "units", "deploy", "skilltree", "shop", "inventory", "exit"] \
			and map_clicks.is_empty() and town._route.is_empty() and switched


func _click(town: Node, cell: Vector2i) -> void:
	_click_at(town.renderer.top_center_for(cell.x, cell.y))


func _click_at(point: Vector2) -> void:
	var event := InputEventMouseButton.new()
	event.position = point
	event.button_index = MOUSE_BUTTON_LEFT
	event.pressed = true
	root.push_input(event, true)
	event.pressed = false
	root.push_input(event, true)


func _check_clicks(town: Node) -> bool:
	await process_frame
	await process_frame
	var wall := Vector2i(4, 1)
	town.grid.building_cells["4,1"] = "tent"
	_click(town, wall)
	var blocked: bool = town._route.is_empty() and "无法到达" in town._hint.text
	_click(town, Vector2i(2, 1))
	var detour: bool = town._route.size() == 6 and not town._route.has(wall)
	var deadline := Time.get_ticks_msec() + 4000
	while (town.moving or not town._route.is_empty()) and Time.get_ticks_msec() < deadline:
		await process_frame
	await process_frame
	var arrived: bool = town.hero.position == Vector2i(2, 1) and town.actor.get_pose() == &"idle"
	_click(town, Vector2i(0, 1))
	await process_frame
	await process_frame
	_click(town, Vector2i(3, 1))
	var redirected: bool = town.moving and not town._route.is_empty() and town._route.back() == Vector2i(3, 1)
	town.step(Vector2i.UP)
	var cancelled: bool = town._route.is_empty()
	print("点击阻挡=%s 绕行=%s 到达=%s 改道=%s 键盘接管=%s" % [blocked, detour, arrived, redirected, cancelled])
	return blocked and detour and arrived and redirected and cancelled
