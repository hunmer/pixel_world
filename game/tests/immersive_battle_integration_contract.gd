## tests/immersive_battle_integration_contract.gd — 真实 Battle 的独立沉浸舞台边界。
## 通过 runtime_read_state("immersive_integration") 读取断言；SceneArgs 使用真实 JSON 战场且不写战旗存档。
## 2026-11-19 起沉浸演出改为独立舞台（ImmersiveStage）：旧 ImmersiveBattleCamera rig 保留接线但
## 不再被战斗链驱动，本契约断言舞台路径与传统链路的边界与相机密闭性。
## 运行环境注意：--script 模式下 autoload 标识符不可用（编译期报 Identifier not found），
## 一律 root.get_node(...)；场景也用运行时 load()，避免主脚本编译期预载 battle.gd 链。
extends SceneTree

const PixelFxPlayerScript = preload("res://scripts/battle/pixel_fx_player.gd")
const BattlefieldLoaderScript = preload("res://scripts/core/battlefield_loader.gd")
const IsoProjection = preload("res://scripts/iso/iso_projection_3d.gd")

const ARENA := "res://tests/fixtures/battlefields/building_demo.json"

var _result: Dictionary = {"finished": false, "passed": false, "checks": []}


func _initialize() -> void:
	Engine.set_meta("breakpoint_state", {"immersive_integration": func(_args: Array = []): return _result})
	call_deferred("_run")


func _check(condition: bool, label: String) -> void:
	_result["checks"].append({"label": label, "passed": condition})


func _snapshot(camera: Camera3D) -> Dictionary:
	return {
		"size": camera.size,
		"transform": camera.global_transform,
		"elevation": camera.elevation_radians,
		"yaw": camera.yaw_radians,
		"distance": camera.presentation_distance,
		"presentation": camera.presentation_offset,
	}


func _assert_camera_untouched(camera: Camera3D, original: Dictionary, label: String) -> void:
	_check(is_equal_approx(camera.size, float(original["size"])), label + "：size 零写入")
	_check(camera.global_transform.is_equal_approx(original["transform"]), label + "：position/rotation 零写入")
	_check(is_equal_approx(camera.elevation_radians, float(original["elevation"])), label + "：elevation 零写入")
	_check(is_equal_approx(camera.yaw_radians, float(original["yaw"])), label + "：yaw 零写入")
	_check(is_equal_approx(camera.presentation_distance, float(original["distance"])), label + "：distance 零写入")
	_check(camera.presentation_offset.is_equal_approx(original["presentation"]), label + "：presentation_offset 零写入")


func _reset_unit(unit: Dictionary, hp: int) -> void:
	unit[&"hp"] = hp
	unit[&"maxHp"] = maxi(hp, int(unit.get(&"maxHp", hp)))
	unit[&"hasActed"] = false
	unit[&"hasMoved"] = false
	unit[&"isDead"] = false


func _run() -> void:
	var loaded: Dictionary = BattlefieldLoaderScript.load_battlefield(ARENA)
	_check(bool(loaded.get("ok", false)), "真实 JSON 战场加载")
	if not bool(loaded.get("ok", false)):
		_finish()
		return
	var settings: Node = root.get_node("Settings")
	var scene_args: Node = root.get_node("SceneArgs")
	var old_setting: bool = bool(settings.get("battle_immersive_presentation"))
	settings.call("set_battle_immersive_presentation", false)
	scene_args.set("battle_args", {
		"chapter": loaded["chapter"],
		"return_to": "",
		"hosting": false,
		"save_identity": "",
	})
	var battle = load("res://scenes/Battle.tscn").instantiate()
	if battle.get_script() == null:
		_check(false, "battle.gd 编译失败，测试不能作为通过依据")
		_finish()
		return
	root.add_child(battle)
	await battle.battle_ready
	var stage = battle._immersive_stage
	var camera: Camera3D = battle.board.camera
	var caster: Dictionary = battle.chapter.playerUnits[0]
	battle.turn_director.set_pref(caster.id, "anim_speed", 8.0)
	_check(stage != null and not stage.is_enabled(), "真实战斗默认关闭沉浸舞台")
	_check(not battle.battle_ui.immersive_toggle.button_pressed, "默认开关未按下")
	var original: Dictionary = _snapshot(camera)
	var real_finished: Array = []
	battle.action_anim.finished.connect(func(_event, _skipped): real_finished.append(true))
	var started: Array = []
	var finished: Array = []
	stage.presentation_started.connect(func(_event): started.append(true))
	stage.presentation_finished.connect(func(_event, skipped): finished.append(skipped))

	# ① 默认关闭：自技能走传统链路，舞台零启动，真实相机只被传统链路使用后复原。
	await battle._resolve_skill(caster, [caster], &"guard")
	_check(started.is_empty(), "默认关闭不进沉浸舞台")
	_check(real_finished.size() == 1, "默认关闭走真实 ActionAnim 恰一次")
	_assert_camera_untouched(camera, original, "默认关闭的真实技能保持原相机")
	_check(battle.action_anim._camera_state.is_empty(), "默认 ActionAnim 相机快照正常清理")

	# ② 战斗中通过真实开关开启：自身技能仍在原战场播放。
	battle.battle_ui.immersive_toggle.button_pressed = true
	_check(stage.is_enabled() and bool(settings.get("battle_immersive_presentation")), "战斗中通过真实开关开启沉浸舞台")
	await battle._resolve_skill(caster, [caster], &"guard")
	_check(started.is_empty() and finished.is_empty(), "开启后自身技能跳过沉浸舞台")
	_check(real_finished.size() == 2, "开启后自身技能走真实 ActionAnim 恰一次")
	_assert_camera_untouched(camera, original, "自身技能演出后复原相机")
	_check(not battle._immersive_camera.is_engaged(), "旧沉浸相机保持待命不被驱动")

	# ③ 演出中关闭开关：立即 request_skip 收尾，finished.skipped=true，状态不残留。
	var disable_state := {"fired": false}
	var skip_finished: Array = []
	stage.presentation_started.connect(func(_event):
		disable_state["fired"] = true
		battle.battle_ui.immersive_toggle.button_pressed = false)
	stage.presentation_finished.connect(func(_event, skipped): skip_finished.append(skipped))
	var attacker: Dictionary = caster
	var defender: Dictionary = {}
	for unit_value in battle.grid.units.values():
		var unit: Dictionary = unit_value
		if unit.get(&"faction", &"") == &"enemy" and not bool(unit.get(&"isDead", false)):
			defender = unit
			break
	_check(not defender.is_empty(), "存在敌方单位")
	_reset_unit(attacker, 999)
	_reset_unit(defender, 999)
	var sprite: UnitSprite3D = battle._unit_sprites[attacker.id]
	var delta: Vector2i = defender.position - attacker.position
	var aim := Vector2i(signi(delta.x), signi(delta.y))
	var world_aim := IsoProjection.grid_to_world(aim).normalized()
	sprite.set_facing_world(-world_aim)
	await battle._resolve_combat(attacker, defender, func() -> void: pass)
	_check(bool(disable_state["fired"]), "演出中关闭发生在舞台演出期间")
	_check(skip_finished.size() == 1 and bool(skip_finished[0]), "演出中关闭立即跳过收尾")
	_check(not stage.is_presenting(), "跳过收尾后舞台复位")
	_check(sprite.get_facing_world().is_equal_approx(world_aim), "结束沉浸演出后真实战场单位面向攻击目标")
	_assert_camera_untouched(camera, original, "演出中关闭真实相机零写入")

	await _check_board_fx(battle, caster, defender)

	# ④ 关卡演出背景配置：项目场景引用 pine_clearing → 装配接线选中索引 2；
	#    默认关闭沉浸时背景未实例化且舞台层不可见；开启后演出用松林空地背景，
	#    演出期间舞台层可见、结束后恢复隐藏。
	var backdrop_chapter: Dictionary = loaded["chapter"].duplicate(true)
	backdrop_chapter["backdrop"] = "custom_stage"
	backdrop_chapter["user_assets"] = {
		"custom_stage": {"id": "custom_stage", "kind": "stage", "stage": {
			"preset": "pine_clearing", "focus": 2.25, "yaw": 0, "elevation": 14, "align": true,
			"allyCells": [[-3, 0]], "enemyCells": [[3, 0]]
		}}
	}
	scene_args.set("battle_args", {
		"chapter": backdrop_chapter,
		"return_to": "",
		"hosting": false,
		"save_identity": "",
	})
	var backdrop_battle = load("res://scenes/Battle.tscn").instantiate()
	root.add_child(backdrop_battle)
	await backdrop_battle.battle_ready
	var backdrop_stage = backdrop_battle._immersive_stage
	_check(backdrop_stage._backdrop_scene == 2, "项目场景引用 pine_clearing → 舞台选中索引 2")
	_check(backdrop_stage._backdrop == null, "关闭沉浸时背景未实例化")
	_check(backdrop_battle._stage_layer.visible == false, "关闭沉浸时舞台层不可见（背景不显示）")
	var bd_caster: Dictionary = backdrop_battle.chapter.playerUnits[0]
	backdrop_battle.turn_director.set_pref(bd_caster.id, "anim_speed", 8.0)
	var bd_visible_during: Array = []
	var bd_finished: Array = []
	backdrop_stage.presentation_started.connect(func(_event): bd_visible_during.append(backdrop_battle._stage_layer.visible))
	backdrop_stage.presentation_finished.connect(func(_event, skipped): bd_finished.append(skipped))
	backdrop_battle.battle_ui.immersive_toggle.button_pressed = true
	var bd_defender: Dictionary = backdrop_battle.chapter.enemyUnits[0]
	_reset_unit(bd_caster, 999)
	_reset_unit(bd_defender, 999)
	await backdrop_battle._resolve_combat_async(bd_caster, bd_defender)
	_check(bd_finished.size() == 1, "背景舞台演出恰完成一次")
	var bd_backdrop = backdrop_stage._backdrop
	_check(bd_backdrop != null and bd_backdrop._selected_index == 2, "演出后背景已实例化且选中松林空地")
	_check(bd_backdrop != null and bd_backdrop._backdrop != null
		and bd_backdrop._backdrop.name == &"PineClearingBattleStage"
		and is_equal_approx(bd_backdrop._backdrop.camera_focus_height, 2.25),
		"背景实例为松林空地场景")
	_check(bd_visible_during.size() == 1 and bool(bd_visible_during[0]), "演出期间舞台层可见（背景显示）")
	_check(backdrop_battle._stage_layer.visible == false, "演出结束舞台层恢复隐藏（背景不显示）")
	backdrop_battle.queue_free()
	await process_frame
	await process_frame

	await _check_area_picker(battle, caster)
	await _check_board_death(battle, caster, battle.chapter.enemyUnits[2])
	settings.call("set_battle_immersive_presentation", old_setting)
	scene_args.set("battle_args", {})
	battle.queue_free()
	await process_frame
	await process_frame
	_finish()


## 关闭沉浸后，真实技能仍在战棋相机下播放，飘字与图集共用事件帧。
func _check_board_fx(battle, caster: Dictionary, defender: Dictionary) -> void:
	var anim: Node = battle.action_anim
	var camera: Camera3D = battle.board.camera
	var unit: UnitSprite3D = battle._unit_sprites[caster.id]
	var frames := []
	var amounts := []
	var impacts := []
	var on_hit := func(impact: Dictionary):
		impacts.append(impact)
		_check(not battle._stage_layer.visible and not battle._immersive_stage.is_presenting(), "地图技能不打开舞台")
		if not is_instance_valid(anim.pixel_player) or anim.pixel_player.active_count() != 1:
			_check(false, "地图治疗命中时应生成图集")
			return
		var sprite: AnimatedSprite2D = anim.pixel_player.active_sprites()[0]
		var height := PixelFxPlayerScript.projected_height(unit, camera)
		_check(sprite.scale.is_equal_approx(Vector2.ONE * height / 64.0), "未配置地图倍率时保持原尺寸")
		_check(sprite.get_viewport() == camera.get_viewport(), "图集挂在真实战场视口")
		_check(sprite.position.distance_to(camera.unproject_position(unit.global_position)) < 1.0, "地图技能首帧对齐角色脚底")
		_check(frames.is_empty() and impact.get(&"has_pixel_audio", false), "命中时音效由图集接管且未提前飘字")
	var on_text := func(_id, text, _color, _size):
		if not is_instance_valid(anim.pixel_player) or anim.pixel_player.active_count() == 0:
			_check(false, "治疗数字必须在图集播放期间出现")
			return
		var sprite: AnimatedSprite2D = anim.pixel_player.active_sprites()[0]
		frames.append(sprite.frame)
		amounts.append(int(text))
		_check(sprite.get_child_count() > 0 and sprite.get_child(0) is AudioStreamPlayer, "治疗音轨在事件帧已启动")
		_check(sprite.position.distance_to(camera.unproject_position(unit.global_position)) < 2.0, "镜头复原后仍对齐脚底")
	anim.impact_presented.connect(on_hit)
	anim.float_text_requested.connect(on_text)
	_reset_unit(caster, 1)
	caster[&"mp"] = 999
	await battle._resolve_skill(caster, [caster], &"heal")
	anim.impact_presented.disconnect(on_hit)
	anim.float_text_requested.disconnect(on_text)
	_check(frames == [18, 33], "地图治疗按两次脉冲飘字，实际 %s" % str(frames))
	_check(impacts.size() == 1 and amounts.reduce(func(a, b): return a + b, 0) == caster.hp - 1, "地图飘字总和等于实际治疗")
	if not is_instance_valid(anim.pixel_player):
		return
	_check(anim.pixel_player.active_count() == 0, "地图技能返回控制前已清场")

	# 同次范围命中使用两份视觉、一份音频，跳过不能残留。
	var skill := SkillData.get_skill(&"blizzard")
	var atlas := PixelEffectLibrary.build_atlas(PixelEffectLibrary.resolve_effect(skill, battle._pixel_library.effects))
	var hits := []
	for target in [caster, defender]:
		hits.append({&"source_id": caster.id, &"target_id": target.id, &"hit": true, &"damage": 2})
	var event := {&"kind": &"skill", &"attacker_id": caster.id, &"primary_target_id": defender.id,
		&"impacts": hits, &"pixel_fx": atlas, &"anim": &"burst:ice"}
	var seen := []
	var check_scale := func(sprite: AnimatedSprite2D):
		var target: UnitSprite3D = battle._unit_sprites[sprite.get_meta(&"target_id")]
		var feet := camera.unproject_position(target.global_position)
		var head := camera.unproject_position(target.global_position + Vector3.UP * target.visible_body_height())
		var expected := absf(feet.y - head.y) / 64.0 * 0.55
		_check(sprite.scale.is_equal_approx(Vector2.ONE * expected), "暴风雪战棋倍率在首帧及后续帧均为 55%")
		_check(sprite.position.distance_to(feet) < 1.0, "缩放不改变脚底锚点")
	anim.pixel_player.fx_spawned.connect(check_scale)
	var on_cue := func(sprite, _kind, _ordinal):
		check_scale.call(sprite)
		seen.append(sprite.get_child(0) is AudioStreamPlayer)
		_check(sprite.self_modulate == Color("#bceaff"), "地图技能应用叠加色")
		if seen.size() == 2:
			battle.call_deferred("_skip_action_presentation")
	anim.pixel_player.cue_reached.connect(on_cue)
	await anim.play(event, 8.0)
	anim.pixel_player.cue_reached.disconnect(on_cue)
	anim.pixel_player.fx_spawned.disconnect(check_scale)
	_check(seen == [true, false], "范围命中每目标一份图集，只播放一次音轨")
	_check(anim.is_skip_requested() and anim.pixel_player.active_count() == 0, "等待期间跳过立即回收全部特效")
	_check(not hits[0].has(&"has_pixel_audio"), "表现层不写回原始 impact")


## 真菜单选空地：中心 (3,3)，两敌在十字内，一名友军和一个对角敌人不受伤。
func _check_area_picker(battle, caster: Dictionary) -> void:
	var ui = battle.battle_ui
	var enemies: Array = battle.chapter.enemyUnits
	var ally: Dictionary = battle.chapter.playerUnits[1]
	var center := Vector2i(3, 3)
	var units := [caster, enemies[0], enemies[1], enemies[2], ally]
	var cells := [Vector2i(1, 4), Vector2i(3, 2), Vector2i(3, 4), Vector2i(2, 4), Vector2i(2, 3)]
	for i in units.size():
		_reset_unit(units[i], 999)
		battle.grid.place_unit(units[i], cells[i].x, cells[i].y)
		battle._unit_sprites[units[i].id].update_state()
	caster.classId = &"mage"
	caster.skills = [&"blizzard"]
	caster.weapon = WeaponData.WEAPONS[&"fire"].duplicate()
	caster.weaponBag = []
	WeaponData.add_weapon(caster, &"fire")
	caster.mp = 30
	caster.stats.skl = 200
	caster.stats.mag = 60
	caster.stats.hp = 100
	caster.hp = 50
	var blizzard := SkillData.get_skill(&"blizzard")
	var original: Dictionary = blizzard.onHit
	blizzard.onHit = {"drainPercent": 25, "knockback": 1, "status": {"stat": "res", "value": -2, "turns": 2}}
	var uses := int(caster.weaponBag[0].uses)
	battle._select_unit(caster)
	battle._hud_command("attack", String(caster.id))
	ui.menu_container.find_child("PlanSkill_blizzard", true, false).pressed.emit()
	ui.menu_container.find_child("PlanWeapon_fire", true, false).pressed.emit()
	await process_frame
	_check(ui.is_picking_area(), "选择魔法书后进入选格")
	ui.aim_area(Vector2i(9, 4), true)
	ui.aim_area(Vector2i(0, 5), true)
	_check(ui.is_picking_area() and caster.mp == 30, "超射程或没有敌人的格子不可提交")
	battle._on_cancel()
	_check(not ui.is_picking_area() and battle.range_overlay._area_markers.is_empty(), "取消清除选格范围")
	ui.menu_container.find_child("PlanWeapon_fire", true, false).pressed.emit()
	await process_frame
	ui.aim_area(center + Vector2i.LEFT)
	battle._move_cursor(1, 0)
	_check(battle.cursor_pos == center and battle.range_overlay._support_markers.size() == 5, "键盘移动预览十字五格")
	var screen: Vector2 = battle._b2_cell_to_screen(center.x, center.y)
	battle._on_tile_click_at_screen(screen)
	_check(ui.has_attack_plan() and caster.mp == 30, "点击空地确认范围前不扣 MP")
	if not ui.has_attack_plan():
		return
	var anim: Node = battle.action_anim
	var spawned := []
	var numbers := []
	var on_spawn := func(sprite):
		spawned.append(sprite)
		_check(sprite.position.distance_to(battle._b2_cell_to_screen(center.x, center.y)) < 2, "群体图集位于选定中心格")
	var on_number := func(id, _text, _color, _size):
		numbers.append(id)
		_check(anim.pixel_player.active_count() == 1 and anim.pixel_player.active_sprites()[0].frame == 7, "群体数值由同一动画事件帧触发")
	anim.pixel_player.fx_spawned.connect(on_spawn)
	anim.float_text_requested.connect(on_number)
	ui.menu_container.find_child("PlanConfirm", true, false).pressed.emit()
	var deadline := Time.get_ticks_msec() + 7000
	while battle.mode == battle.Mode.ANIMATING and Time.get_ticks_msec() < deadline:
		await process_frame
	anim.pixel_player.fx_spawned.disconnect(on_spawn)
	anim.float_text_requested.disconnect(on_number)
	blizzard.onHit = original
	_check(spawned.size() == 1 and numbers.size() == 3 and numbers.count(caster.id) == 1 and caster.hp > 50, "一次施放一份图集、两处伤害和一次合计吸血")
	_check(enemies[0].position == Vector2i(4, 2) and enemies[1].position == Vector2i(3, 4), "击退落位且建筑阻挡")
	var sprite = battle._unit_sprites[enemies[0].id]
	_check(sprite.global_position.is_equal_approx(sprite._b2_cell_world(enemies[0].position)), "击退后精灵和逻辑格一致")
	_check(enemies[0].hp < 999 and enemies[1].hp < 999 and enemies[2].hp == 999 and ally.hp == 999, "只命中覆盖区域内敌军")
	_check(caster.mp == 18 and caster.weaponBag[0].uses == uses - 1 and caster.skillCooldowns.blizzard == 2, "群体技能只消耗一次 MP、冷却及耐久")
	_check(anim.pixel_player.active_count() == 0 and battle.range_overlay._area_markers.is_empty(), "演出后清理图集与选格")


func _check_board_death(battle, caster: Dictionary, target: Dictionary) -> void:
	battle._immersive_stage.set_enabled(false)
	target.hp = 1
	caster.hasActed = false
	caster.mp = 30
	caster.skills = [&"fireball"]
	var sprite: UnitSprite3D = battle._unit_sprites[target.id]
	var player: Node = battle.action_anim.pixel_player
	var observed := {}
	player.fx_finished.connect(func(_sprite):
		sprite.update_state()
		observed.visible = target.hp == 0 and target.isDead and sprite.visible
	, CONNECT_ONE_SHOT)
	await battle._resolve_skill(caster, [target], &"fireball")
	_check(observed.get("visible", false), "战棋致死命中后刷新角色仍可见，直到尾粒子结束")
	await create_timer(0.5).timeout
	_check(not sprite.visible and not battle.grid.units.has(target.id), "地图特效结束后退场并移除占位")


func _finish() -> void:
	var passed := true
	for check in _result["checks"]:
		passed = passed and bool(check["passed"])
		if not bool(check["passed"]):
			push_error("IMMERSIVE_INTEGRATION_FAIL: " + str(check["label"]))
	_result["passed"] = passed
	_result["finished"] = true
	print("IMMERSIVE_INTEGRATION ", "PASS" if passed else "FAIL", " checks=", _result["checks"].size())
	# breakpoint_state 持有捕获 self 的 Callable：引擎关机时 runtime bridge 若仍可见该 meta，
	# 会以 recursive_mutex abort 结束进程（2026-11-19 实测）。退出前必须摘除。
	Engine.remove_meta("breakpoint_state")
	await create_timer(0.1).timeout
	quit(0 if passed else 1)
