## srpg_ui_contract.gd — SRPG 界面区域、三档布局、素材与 action 路由契约
extends SceneTree

const Screen = preload("res://ui/srpg/srpg_screen.gd")
const Assets = preload("res://ui/srpg/srpg_assets.gd")
const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Difficulty = preload("res://scripts/campaign/campaign_difficulty.gd")
const CharacterSelectScene = preload("res://scenes/CharacterSelectTest.tscn")

var _failures: Array[String] = []
var _characters: Array[String] = ["elwin", "kyle", "liya", "hilde", "seran", "morgan", "enemy_axe", "enemy_lancer", "boss_general"]
var _actions: Array[Dictionary] = []


func _initialize() -> void:
	call_deferred("_run")


func _check(condition: bool, message: String) -> void:
	if not condition:
		_failures.append(message)
		push_error(message)


func _run() -> void:
	# 与 campaign_ui_contract 相同：隔离 Sfx 的全局按钮 lambda；headless 密集 pressed 会滞留 MP3 playback。
	var sfx := root.get_node_or_null("Sfx")
	if sfx != null and node_added.is_connected(Callable(sfx, "_on_node_added")):
		node_added.disconnect(Callable(sfx, "_on_node_added"))
	var assets: Array = Assets.list_ui_assets()
	_check(assets.size() == 137, "SRPG UI asset count = %d, expected 137" % assets.size())
	for file_name: String in assets:
		_check(ResourceLoader.exists(Assets.UI_DIR.path_join(file_name)), "Missing UI asset: %s" % file_name)
	for icon: String in ["icon_swords.png", "icon_flags.png", "icon_hourglass.png", "icon_flame.png", "icon_crystal.png", "icon_shield.png", "icon_potion.png"]:
		_check(icon in assets, "Hard-coded icon absent: %s" % icon)
	for character: String in _characters:
		for kind: String in ["head", "bust"]:
			_check(ResourceLoader.exists(Assets.PORTRAIT_DIR.path_join("%s_%s.png" % [character, kind])), "Missing portrait: %s/%s" % [character, kind])
	var corner_host := Control.new()
	root.add_child(corner_host)
	var corner_flips := {"tl": [false, true], "tr": [true, true], "bl": [false, false], "br": [true, false]}
	for corner_name: String in corner_flips:
		Ui.corner(corner_host, corner_name)
		var corner := corner_host.get_child(corner_host.get_child_count() - 1) as TextureRect
		var expected: Array = corner_flips[corner_name]
		_check(corner.flip_h == expected[0] and corner.flip_v == expected[1], "Wrong corner flip: " + corner_name)
	corner_host.queue_free()
	for viewport: Vector2i in [Vector2i(1024, 640), Vector2i(1280, 800), Vector2i(1920, 1080)]:
		root.size = viewport
		var screen := Screen.new()
		screen.set_anchors_and_offsets_preset(Control.PRESET_TOP_LEFT)
		screen.size = Vector2(viewport)
		root.add_child(screen)
		screen.action_requested.connect(func(action: String, payload: Dictionary) -> void: _actions.append({"action": action, "payload": payload}))
		for id: String in Screen.SCREEN_IDS:
			screen.show_screen(id, _model(id))
			_silence_buttons(screen.get_view(id))
			await process_frame
			await process_frame
			await process_frame
			_check(screen.get_current_screen() == id, "Current screen mismatch: %s" % id)
			var view := screen.get_view(id)
			_check(view != null and view.is_visible_in_tree(), "View not visible: %s @ %s" % [id, viewport])
			if view == null:
				continue
			var bounds := Rect2(Vector2.ZERO, Vector2(viewport))
			_check(bounds.grow(1.0).encloses(view.get_global_rect()), "Root view out of bounds: %s @ %s (%s)" % [id, viewport, view.get_global_rect()])
			_assert_vertical_scroll_only(view, id)
			await _assert_regions(view, id, viewport, bounds)
		_stop_audio(screen)
		screen.queue_free()
		await process_frame
		await _assert_character_select(Rect2(Vector2.ZERO, Vector2(viewport)))
	_actions.clear()
	var routing_screen := Screen.new()
	root.add_child(routing_screen)
	routing_screen.action_requested.connect(func(action: String, payload: Dictionary) -> void: _actions.append({"action": action, "payload": payload}))
	routing_screen.show_screen("title", _model("title"))
	_silence_buttons(routing_screen.get_view("title"))
	routing_screen.get_view("title").emit_action("title.start", {})
	_check(_actions.size() == 1, "Screen did not forward view action")
	if _actions.size() == 1:
		_check(_actions[0]["action"] == "title.start", "Wrong forwarded action")
		_check(_actions[0]["payload"].get("screen_id") == "title", "Missing screen_id")
	_stop_audio(routing_screen)
	routing_screen.queue_free()
	await process_frame
	# headless 帧可能零耗时；等过渡 Tween 真正结束再退出，避免退出时持有脚本回调。
	await create_timer(0.25).timeout
	await process_frame
	if sfx != null and not node_added.is_connected(Callable(sfx, "_on_node_added")):
		node_added.connect(Callable(sfx, "_on_node_added"))
	call_deferred("_finish")


func _assert_character_select(bounds: Rect2) -> void:
	var scene := CharacterSelectScene.instantiate() as Control
	scene.set_anchors_and_offsets_preset(Control.PRESET_TOP_LEFT)
	scene.size = bounds.size
	root.add_child(scene)
	await process_frame
	await process_frame
	var label := "CharacterSelectTest @ %s" % str(bounds.size)
	var grid := _assert_inside(scene, "RegisteredCharacterGrid", bounds, label)
	var portrait := _assert_inside(scene, "CharacterArtwork", bounds, label) as TextureRect
	var voices := _assert_inside(scene, "CharacterVoiceOptions", bounds, label) as OptionButton
	var registry: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://assets/character_art_registry.json"))
	var characters: Dictionary = registry["characters"]
	_check(grid != null and grid.get_child_count() == characters.size(), "Character roster must include every registered entry")
	for id: String in characters:
		var card := scene.find_child("Character_" + id, true, false) as Button
		_check(card != null, "Character card missing: " + id)
		if card == null:
			continue
		card.grab_focus()
		var selected := scene.find_child("CharacterRegistryId", true, false) as Label
		_check(selected.text == id and card.button_pressed, "Character selection does not update: " + id)
		var entry: Dictionary = characters[id]
		var path := String(entry.get("bust", ""))
		var expected := load(path) as Texture2D if not path.is_empty() else FreeCharacterSheet.frame_texture(StringName(id), 10, 0)
		_check(portrait != null and portrait.texture == expected, "Character artwork missing: " + id)
		_check(voices != null and (voices.item_count > 0) == entry.has("voice_id"), "Character voice availability mismatch: " + id)
	scene.select_character("hero")
	var toggle := scene.find_child("CharacterArtworkMode", true, false) as Button
	toggle.button_pressed = true
	_check(portrait != null and portrait.texture == load(characters["hero"]["expressions"]),
		"Expression toggle should show the original full sheet")
	scene.queue_free()
	await process_frame


func _finish() -> void:
	if _failures.is_empty():
		print("SRPG_UI_CONTRACT PASS: %d screens × 3 sizes; named bounds; scrolling; 16-unit browse/selection paging; forecast skill slots; 137 UI + 18 portraits; prep.equip/action routing" % Screen.SCREEN_IDS.size())
		quit(0)
	else:
		print("SRPG_UI_CONTRACT FAIL: %d failures" % _failures.size())
		quit(1)


func _assert_regions(view: Control, id: String, viewport: Vector2i, bounds: Rect2) -> void:
	var label := "%s @ %s" % [id, viewport]
	match id:
		"title":
			_assert_inside(view, "TitleMenu", bounds, label)
			_assert_inside(view, "StartButton", bounds, label)
			_assert_inside(view, "ContinueButton", bounds, label)
			_assert_inside(view, "TitleCharactersButton", bounds, label)
		"new_adventure":
			var cards := _assert_inside(view, "AdventureDifficultyCards", bounds, label)
			var detail := _assert_inside(view, "DifficultyDetails", bounds, label)
			var confirm := _assert_inside(view, "CreateAdventureButton", bounds, label)
			_assert_inside(view, "CustomDifficultyButton", bounds, label)
			if cards != null and detail != null and confirm != null:
				_check(cards.get_child_count() == 5, "Difficulty must show all five prototype cards: " + label)
				var baseline := cards.get_global_rect().end.y
				var common_top := -1.0
				for preset_id in ["squire", "regular", "veteran", "hero", "legend"]:
					var card := _assert_inside(view, "Difficulty_" + preset_id, bounds, label) as Button
					if card == null:
						continue
					var rect := card.get_global_rect()
					_check(absf(rect.end.y - baseline) <= 1.0, "Difficulty cards should share a baseline: " + label)
					_check(card.tooltip_text != "" and card.get_child_count() >= 2, "Difficulty card lost its emblem or ribbon")
					if preset_id == "squire":
						common_top = rect.position.y
					elif preset_id == "veteran":
						_check(card.button_pressed and rect.position.y < common_top, "Recommended card should be selected and raised")
					else:
						_check(not card.button_pressed and is_equal_approx(rect.position.y, common_top), "Unselected card misaligned: " + label)
				_check(confirm.get_global_rect().position.y >= detail.get_global_rect().end.y, "Difficulty footer should be below details")
		"saves":
			_assert_inside(view, "SaveSlotsScroll", bounds, label)
			_assert_inside(view, "SaveSlot_profile_1", bounds, label)
			_assert_inside(view, "LoadSaveButton", bounds, label)
		"settings":
			_assert_inside(view, "SettingsBoard", bounds, label)
			_assert_inside(view, "SettingsTab_sound", bounds, label)
			_assert_inside(view, "Setting_music_volume_next", bounds, label)
		"worldmap":
			var detail := _assert_inside(view, "ChapterDetail", bounds, label)
			if detail != null:
				var frame := detail.get_theme_stylebox("panel", "SrpgPanel") as StyleBoxTexture
				_check(frame != null and is_equal_approx(frame.texture_margin_left, 30.0), "Chapter frame border differs from prototype: " + label)
				var facts := detail.find_child("ChapterFacts", true, false) as GridContainer
				_check(facts != null and facts.columns == 2 and facts.get_child_count() == 4, "Chapter fact cards missing: " + label)
			await _scroll_to_end(detail)
			_assert_inside(view, "EnterChapterButton", _scroll_rect(detail), label)
		"shop":
			var catalog := _assert_inside(view, "ShopCatalog", bounds, label)
			var keeper := _assert_inside(view, "ShopKeeper", bounds, label) as TextureRect
			var commands := _assert_inside(view, "ShopCommands", bounds, label)
			var inspector := _assert_inside(view, "ShopDetails", bounds, label)
			_assert_inside(view, "ShopFunds", bounds, label)
			if catalog != null and keeper != null and inspector != null and commands != null:
				_check(keeper.texture == Assets.portrait("hilde", true), "Shop keeper should use prototype art")
				_check(commands.get_global_rect().end.x < catalog.get_global_rect().position.x, "Shop commands should sit left of shelf")
				_check(inspector.get_global_rect().position.y >= catalog.get_global_rect().end.y, "Shop details should sit below the shelf")
				_assert_inside(view, "ShopBuy", commands.get_global_rect(), label)
				_assert_inside(view, "ShopSell", commands.get_global_rect(), label)
				_assert_inside(view, "ShopItemIcon", inspector.get_global_rect(), label)
			await _scroll_to_end(catalog)
			_assert_inside(view, "ShopItem_item_15", _scroll_rect(catalog), label)
		"prep":
			var launch := _assert_inside(view, "PrepLaunchButton", bounds, label) as Button
			if launch != null:
				_check(launch.icon != null, "Prep launch icon missing: " + label)
				for state: StringName in [&"normal", &"hover", &"pressed", &"hover_pressed", &"disabled"]:
					var plaque := launch.get_theme_stylebox(state) as StyleBoxTexture
					_check(plaque != null and plaque.content_margin_left >= plaque.texture_margin_left
						and plaque.content_margin_right >= plaque.texture_margin_right,
						"Prep launch content overlaps plaque ends (%s): %s" % [state, label])
			var roster := _assert_inside(view, "PrepRoster", bounds, label)
			var detail := _assert_inside(view, "PrepDetail", bounds, label)
			var inspector := _assert_inside(view, "PrepInspector", bounds, label)
			_assert_inside(view, "PrepPartyMp", bounds, label)
			var portrait := _assert_inside(view, "PrepInspectorPortrait", _scroll_rect(inspector), label) as TextureRect
			_check(portrait != null and portrait.texture == Assets.portrait("elwin", true), "Prep inspector portrait missing: " + label)
			var portrait_window := view.find_child("PrepInspectorPortraitWindow", true, false) as Control
			var ornament := view.find_child("PrepInspectorPortraitFrame", true, false) as TextureRect
			if portrait != null and portrait_window != null and ornament != null:
				_check(portrait.stretch_mode == TextureRect.STRETCH_KEEP_ASPECT_CENTERED and portrait_window.clip_contents
					and portrait_window.get_global_rect().encloses(portrait.get_global_rect())
					and ornament.get_global_rect().encloses(portrait_window.get_global_rect()),
					"Prep portrait must fit within the ornament: " + label)
				var source_size := ornament.texture.get_size()
				_check(absf(ornament.size.x - ornament.size.y * source_size.x / source_size.y) <= 2.0,
					"Prep ornament must preserve its aspect ratio: " + label)
			else:
				_check(false, "Prep portrait clipping window or ornament missing: " + label)
			var deploy_check := _assert_inside(view, "DeployCheck_u0", _scroll_rect(roster), label) as Button
			if deploy_check != null and viewport == Vector2i(1024, 640):
				_actions.clear()
				deploy_check.pressed.emit()
				_check(_actions.size() == 1 and _actions[0]["action"] == "prep.toggle_deploy", "Roster check emitted the wrong action")
			var equip := view.find_child("EquipEntry_eq_long", true, false) as Control
			var detail_scroll := _first_scroll(detail)
			if detail_scroll != null and equip != null:
				detail_scroll.ensure_control_visible(equip)
				await process_frame
				await process_frame
			_assert_inside(view, "EquipEntry_eq_long", _scroll_rect(detail), label)
			if viewport == Vector2i(1024, 640) and equip != null:
				_actions.clear()
				# headless Dummy 音频驱动退出时可能滞留 MP3 playback；本契约只验证真实 pressed 路由，不播放音效。
				if equip is PixelButton:
					equip.click_sfx_enabled = false
				equip.emit_signal("pressed")
				_check(_actions.size() == 1, "Real equipment button did not emit")
				if _actions.size() == 1:
					_check(_actions[0]["action"] == "prep.equip", "Real equipment button wrong action")
					_check(_actions[0]["payload"].get("entry_id") == "eq_long", "prep.equip missing entry_id")
					_check(not _actions[0]["payload"].has("item_id"), "prep.equip still has legacy item_id")
		"skilltree":
			var graph := _assert_inside(view, "SkillGraph", bounds, label) as SrpgSkillGraph
			if graph != null:
				_check(not is_equal_approx(graph.size.x, graph.size.y), "Skill graph test requires a non-square area: " + label)
				var left := graph.get_node_center("n1")
				var right := graph.get_node_center("n2")
				var center := Vector2(graph.size.x * 0.5, graph.size.y * 0.92)
				_check(is_equal_approx(center.distance_to(left), center.distance_to(right)), "Equal-ring nodes have unequal pixel radii: " + label)
				for point: Vector2 in [left, right]:
					_check(Rect2(Vector2.ZERO, graph.size).has_point(point), "Skill node center out of graph: " + label)
				var endpoints := graph.get_link_endpoints({"from": "n1", "to": "n2", "kind": "arc"})
				_check(endpoints.size() == 2 and endpoints[0] == left and endpoints[1] == right, "Arc endpoints differ from node centers: " + label)
		"dialogue":
			var panel := _assert_inside(view, "DialoguePanel", bounds, label)
			_assert_inside(view, "DialogueLeftPortrait", bounds, label)
			_assert_inside(view, "DialogueRightPortrait", bounds, label)
			var panel_bounds := panel.get_global_rect() if panel != null else bounds
			var scroll := _assert_inside(view, "DialogueTextScroll", panel_bounds, label) as ScrollContainer
			var controls := _assert_inside(view, "DialogueControls", panel_bounds, label)
			if controls != null:
				_assert_inside(controls, "DialogueAdvance", controls.get_global_rect(), label)
			var heading := view.find_child("DialogueHeading", true, false) as Label
			var body := view.find_child("DialogueText", true, false) as Label
			_check(heading != null and heading.get_theme_font_size("font_size") == 18, "Dialogue heading font size: " + label)
			_check(body != null and body.get_theme_font_size("font_size") == 14, "Dialogue body font size: " + label)
			if scroll != null and controls != null:
				_check(scroll.size.y >= 80 and scroll.get_global_rect().end.y <= controls.get_global_rect().position.y,
					"Dialogue body has no usable scroll area: " + label)
				var footer_rect := controls.get_global_rect()
				var wheel := InputEventMouseButton.new()
				wheel.button_index = MOUSE_BUTTON_WHEEL_DOWN
				wheel.pressed = true
				wheel.position = scroll.get_global_rect().get_center()
				root.push_input(wheel, true)
				await process_frame
				_check(scroll.scroll_vertical > 0, "Mouse wheel did not scroll dialogue: " + label)
				await _scroll_to_end(panel)
				var bar := scroll.get_v_scroll_bar()
				_check(absf(bar.value - (bar.max_value - bar.page)) < 1.0, "Dialogue could not reach last text: " + label)
				_check(controls.get_global_rect() == footer_rect, "Dialogue footer shifted during scrolling: " + label)
		"results":
			var panel := _assert_inside(view, "ResultsPanel", bounds, label)
			var scroll := _assert_inside(view, "ResultsScroll", panel.get_global_rect() if panel != null else bounds, label)
			await _scroll_to_end(scroll)
			_assert_inside(view, "ResultsControls", _scroll_rect(scroll), label)
		"battle":
			var top := _assert_inside(view, "BattleTopHud", bounds, label)
			var commands := _assert_inside(view, "BattleCommands", bounds, label)
			var side := _assert_inside(view, "BattleSide", bounds, label)
			var forecast := _assert_inside(view, "BattleForecast", bounds, label)
			_assert_inside(view, "ForecastContent", forecast.get_global_rect() if forecast != null else bounds, label)
			_assert_inside(view, "AttackButton", forecast.get_global_rect() if forecast != null else bounds, label)
			if top != null and commands != null:
				_check(top.get_global_rect().end.y <= commands.get_global_rect().position.y + 1.0, "Top HUD overlaps commands: " + label)
			if side != null and forecast != null:
				_check(side.get_global_rect().end.y <= forecast.get_global_rect().position.y + 1.0, "Battle side overlaps forecast: %s (%s / %s)" % [label, side.get_global_rect(), forecast.get_global_rect()])
			if side != null:
				var inner_bounds := side.get_global_rect().grow(-16.0)
				_assert_inside(view, "BattleSidePhase", inner_bounds, label)
				var objective := view.find_child("BattleSideObjective", true, false) as Label
				_check(objective != null and objective.get_line_count() > 1, "Long battle objective must wrap: " + label)
				if objective != null:
					var objective_bounds := objective.get_global_rect()
					_check(objective_bounds.position.x >= inner_bounds.position.x and objective_bounds.end.x <= inner_bounds.end.x,
						"Battle objective extends beyond the frame horizontally: " + label)
			if viewport == Vector2i(1024, 640):
				var hud := view as SrpgBattleHud
				var browsing := _model("battle")
				browsing["selected_unit_id"] = "u0"
				hud.set_model(browsing)
				_silence_buttons(view)
				await process_frame
				await process_frame
				var next := view.find_child("TurnOrderNext", true, false) as PixelButton
				_check(next != null and not next.disabled, "16-unit turn order cannot reach next page")
				if next != null:
					next.click_sfx_enabled = false
					next.emit_signal("pressed")
					await process_frame
					await process_frame
					_check(int(view.get("_turn_page")) == 1, "Manual next page jumped back to selected unit")
					_check(view.find_child("TurnUnit_u0", true, false) == null, "Manual next page still shows first-page selection")
				var changed: Dictionary = view.get("model").duplicate(true)
				changed["selected_unit_id"] = "u15"
				hud.set_model(changed)
				_silence_buttons(view)
				await process_frame
				await process_frame
				_check(int(view.get("_turn_page")) == 15 / int(view.get("_turn_page_size")), "External selected-unit change did not jump to its page")
			_assert_inside(view, "TurnUnit_u15", top.get_global_rect() if top != null else bounds, label + " selected unit must stay visible")
			await _scroll_to_end(side)
			var end_turn := _assert_inside(view, "EndTurnButton", _scroll_rect(side), label) as Button
			_check(end_turn != null and end_turn.alignment == HORIZONTAL_ALIGNMENT_CENTER, "End turn text is not centered: " + label)
			_check(view.find_children("PortraitPlaceholder", "Label", true, false).size() == 2, "Forecast portrait placeholders missing: " + label)
			var skills := _assert_inside(view, "ForecastSkills_attacker", forecast.get_global_rect() if forecast != null else bounds, label)
			var skill := _assert_inside(view, "ForecastSkill_attacker_flame", _scroll_rect(skills), label) as PixelButton
			if skill != null:
				_check(skill.disabled, "Preview skill slot must not fake selection")
				_check(skill.tooltip_text.contains("左侧战技菜单"), "Preview skill slot missing navigation hint")
			var cooling := view.find_child("ForecastSkill_attacker_crystal", true, false) as PixelButton
			_check(cooling != null and cooling.disabled and cooling.tooltip_text == "冷却 1 回合", "Cooldown skill state/hint mismatch: " + label)
			var defender_skills := _assert_inside(view, "ForecastSkills_defender", forecast.get_global_rect() if forecast != null else bounds, label)
			_assert_inside(view, "ForecastSkillsEmpty_defender", _scroll_rect(defender_skills), label)


func _assert_inside(root_node: Node, node_name: String, bounds: Rect2, label: String) -> Control:
	var control := root_node.find_child(node_name, true, false) as Control
	_check(control != null, "Missing named region %s: %s" % [node_name, label])
	if control == null:
		return null
	_check(control.is_visible_in_tree(), "Region invisible %s: %s" % [node_name, label])
	_check(bounds.grow(1.0).encloses(control.get_global_rect()), "Region out of bounds %s: %s rect=%s bounds=%s" % [node_name, label, control.get_global_rect(), bounds])
	return control


func _first_scroll(node: Node) -> ScrollContainer:
	if node is ScrollContainer:
		return node
	for child: Node in node.get_children():
		var found := _first_scroll(child)
		if found != null:
			return found
	return null


func _scroll_rect(node: Node) -> Rect2:
	var scroll := _first_scroll(node)
	return scroll.get_global_rect() if scroll != null else Rect2()


func _scroll_to_end(node: Node) -> void:
	if node == null:
		return
	var scroll := _first_scroll(node)
	if scroll == null:
		_check(false, "Expected scroll container under %s" % node.name)
		return
	scroll.scroll_vertical = int(scroll.get_v_scroll_bar().max_value)
	await process_frame
	await process_frame


func _model(id: String) -> Dictionary:
	match id:
		"title":
			return {"can_continue": true, "profile_summary": {"name": "契约档案·较长的名称", "gold": 100, "completed_count": 2, "level_count": 6}}
		"new_adventure":
			return {"difficulty_options": Difficulty.catalog()["presets"], "default_difficulty": Difficulty.catalog()["default"], "can_create": true}
		"saves":
			return {"can_create": true, "profiles": [
				{"id": "profile_1", "name": _long("档案名称"), "loadable": true, "is_recent": true,
					"chapter_name": "边境之战", "completed_count": 1, "level_count": 5, "saved_at_text": "2026-12-02 13:14", "difficulty_label": "困难"},
			]}
		"settings":
			return {"can_change": true, "settings": [
				{"id": "music_volume", "tab": "sound", "label": "音乐音量", "description": "调整音乐音量。",
					"kind": "volume", "value": 100, "options": [{"id": 95, "label": "95%"}, {"id": 100, "label": "100%"}]},
			]}
		"worldmap":
			return {"chapters": [{"id": "b1", "name": "契约关·长简报", "region": "北境", "unlocked": true, "position": Vector2(0.4, 0.5), "summary": _long("区域简报"), "victory": _long("胜利条件"), "defeat": _long("失败条件"), "boss": "敌方统帅", "terrain_note": _long("地形")}], "selected_chapter_id": "b1"}
		"shop":
			var stock: Array[Dictionary] = []
			for index in range(16):
				stock.append({"id": "item_%d" % index, "name": "契约补给", "price": 10, "remaining": 2,
					"description": _long("补给说明"), "icon": Assets.ui_texture("icon_potion.png"), "can_buy": true})
			return {"stock": stock, "gold": 50, "back_text": "返回整备"}
		"prep":
			var units: Array = []
			var catalog: Array = []
			for index: int in range(12):
				units.append({"id": "u%d" % index, "name": "契约兵%02d" % index, "class_name": "重装近卫", "level": 8, "hp": 20, "max_hp": 20, "mp": 8, "max_mp": 8, "deployed": index < 4, "portrait": _characters[index % _characters.size()], "description": _long("角色描述"), "stats": {"力量": 12, "防御": 11, "速度": 8, "魔力": 6}, "equipment": _equipment(), "catalog": catalog, "skills": []})
				catalog.append({"id": "eq_long" if index == 0 else "eq_%d" % index, "name": "契约装备·%02d" % index, "description": _long("装备说明"), "can_equip": index == 0})
			var selected: Dictionary = units[0].duplicate(true)
			selected["catalog"] = catalog
			return {"chapter": {"id": "b1", "name": "契约关"}, "units": units, "selected_unit_id": "u0", "selected_unit": selected, "active_tab": "equipment", "can_launch": true, "deployment_limit": 4}
		"skilltree":
			return {"unit_id": "u0", "unit_name": "契约兵", "nodes": [{"id": "n0", "name": "中心", "state": "unlocked", "r": 0.1, "deg": 90.0}, {"id": "n1", "name": "左支", "state": "available", "r": 0.6, "deg": 150.0}, {"id": "n2", "name": "右支", "state": "locked", "r": 0.6, "deg": 30.0}], "links": [{"from": "n0", "to": "n1", "kind": "line"}, {"from": "n1", "to": "n2", "kind": "arc"}], "selected_node_id": "n1", "can_unlock": true}
		"battle":
			var units: Array = []
			var order: Array = []
			var cells: Array = []
			for index: int in range(16):
				units.append({"id": "u%d" % index, "name": "单位%02d" % index, "portrait": _characters[index % _characters.size()], "hp": 20, "max_hp": 20, "team": "enemy" if index % 2 else "player"})
				order.append("u%d" % index)
				cells.append({"x": index % 8, "y": index % 7, "team": "enemy" if index % 2 else "player", "selected": index == 15})
			return {"turn": 12, "phase": "玩家阶段", "objective": _long("胜利条件"), "units": units, "turn_order": order, "selected_unit_id": "u15", "commands": [{"id": "attack", "label": "攻击", "enabled": true}, {"id": "skill", "label": "技能", "enabled": true}, {"id": "item", "label": "物品", "enabled": true}, {"id": "wait", "label": "待机", "enabled": true}], "minimap": {"columns": 8, "rows": 7, "cells": cells}, "can_end_turn": true, "can_undo": true, "can_host": true, "forecast": {"can_attack": true, "attacker": _combatant("a", "先攻单位"), "defender": _combatant("d", "后攻单位")}}
		"dialogue":
			return {"chapter_title": "契约对话", "speaker": "旁白", "speaker_title": "记录者", "text": (_long("长篇对话") + "\n").repeat(3), "left_portrait": "kyle", "right_portrait": "liya", "can_advance": true, "can_skip": true}
		"results":
			var rewards: Array = []
			var gains: Array = []
			for index: int in range(18):
				rewards.append({"name": "权威奖励·%02d" % index, "amount": index + 1})
				gains.append({"name": "单位成长·%02d" % index, "level_before": 1, "level_after": 2, "level_up": true, "stat_deltas_text": _long("属性差分")})
			return {"outcome": "victory", "title": "胜利", "summary": _long("结算摘要"), "rewards": rewards, "unit_gains": gains, "persisted": true, "can_continue": true, "can_retry": true}
		"uikit":
			return {"can_change": true, "settings": [{"id": "reduce_motion", "label": "减少动态", "kind": "bool", "value": false}, {"id": "difficulty", "label": "难度", "kind": "option", "options": ["normal", "hard"], "value": "normal"}, {"id": "volume", "label": "音量", "kind": "slider", "value": 0.8}], "assets": Assets.list_ui_assets(), "portraits": _characters}
	return {}


func _equipment() -> Dictionary:
	return {"weapon": {"id": "eq_long", "name": "契约武器", "can_unequip": true}, "shield": {"id": "shield", "name": "契约盾"}, "staff": {"id": "", "name": "空槽"}, "relic": {"id": "relic", "name": "契约遗物"}}


func _combatant(id: String, unit_name: String) -> Dictionary:
	var result := {"id": id, "name": unit_name, "class_name": "契约职业", "level": 9, "hp": 30, "max_hp": 30, "remaining_hp": 18, "damage": 12, "hit": 88, "crit": 9, "weapon": "契约长剑", "portrait": "", "portrait_placeholder": true, "terrain": {"name": "平原", "def": 1, "avoid": 0}, "skills": [], "skills_empty_text": "战技待接入"}
	if id == "a":
		result["skills"] = [
			{"id": "flame", "name": "烈焰", "type": "attack", "icon": "icon_flame.png", "icon_id": "01", "mp_cost": 3, "cooldown": 0, "cooldown_left": 0, "range": [1, 2], "power": 8, "desc": "真实已拥有战技", "usable": true, "disabled_reason": "", "selectable": false, "select_hint": "确认预览阶段不可切换战技：请取消后经左侧战技菜单选择"},
			{"id": "crystal", "name": "晶盾", "type": "support", "icon": "icon_crystal.png", "icon_id": "02", "mp_cost": 6, "cooldown": 2, "cooldown_left": 1, "range": [0, 0], "power": 0, "desc": "冷却中的战技", "usable": false, "disabled_reason": "冷却 1 回合", "selectable": false, "select_hint": "确认预览阶段不可切换战技：请取消后经左侧战技菜单选择"},
		]
	return result


func _long(prefix: String) -> String:
	var result := ""
	for index: int in range(12):
		result += "%s%02d：这是一段用于验证换行、滚动和底部操作可达性的长文本。" % [prefix, index]
	return result


func _stop_audio(node: Node) -> void:
	if node is AudioStreamPlayer:
		node.stop()
		node.stream = null
	for child: Node in node.get_children():
		_stop_audio(child)


func _silence_buttons(node: Node) -> void:
	# headless Dummy 音频不支持可靠回收 MP3 playback；布局/滚动可能触发 hover，统一仅在本契约静音。
	if node is PixelButton:
		node.hover_sfx_enabled = false
		node.click_sfx_enabled = false
	for child: Node in node.get_children():
		_silence_buttons(child)


func _assert_vertical_scroll_only(node: Node, id: String) -> void:
	if node is ScrollContainer:
		_check(node.horizontal_scroll_mode == ScrollContainer.SCROLL_MODE_DISABLED, "Horizontal scroll in %s" % id)
	for child: Node in node.get_children():
		_assert_vertical_scroll_only(child, id)
