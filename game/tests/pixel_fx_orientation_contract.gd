## tests/pixel_fx_orientation_contract.gd — 技能像素特效朝向 / 卡点 / 真实库可独立调用契约
## 运行：godot --headless --path . --script res://tests/pixel_fx_orientation_contract.gd
##
## 覆盖：
##   - 格点主轴（与 SkillSystem 同规则）与相机投影左右翻转；旧图集/垂直光柱不镜像
##   - 非居中 pivot 翻转时 offset.x = pivot.x - frame_width，未翻转仍 -pivot
##   - 战棋模式按 source_cell→target_cell；沉浸模式按两演员实际投影
##   - 区域施法按 attacker_cell→area_cell 翻转（battle 提供 area_cell）
##   - 低帧跳帧跨事件/音轨各一次、不重复、回溯不补发
##   - 未命中/夹击不产生图集；未命中只走 MISS 飘字
##   - play_at/clear 与 skip 幂等；十字连斩双命中（两次伤害事件各触发一次、金额合计正确）
##   - 末帧粒子未被截断，消散后回收
##   - 多目标吸血飘字只合计显示一次（不改原结算事件）
##   - 真实库 24 个新技能图集逐项可独立构建并调用；真实横扫千军 fx_spear_sweep 按方向翻转
extends SceneTree

const PixelFxPlayerScript = preload("res://scripts/battle/pixel_fx_player.gd")
const PixelFxLibrary = preload("res://scripts/studio/pixel_effect_library.gd")
const ActionAnimScript = preload("res://scripts/battle/action_anim.gd")
const IsoProjection = preload("res://scripts/iso/iso_projection_3d.gd")
const UnitSpriteScript = preload("res://scripts/iso/unit_sprite.gd")

const LEFT_CELL := Vector2i(4, 2)
const RIGHT_CELL := Vector2i(2, 2)

var _checks := 0
var _failures: Array[String] = []
var _player: Node
var _viewport: SubViewport
var _world: Node3D
var _camera: Camera3D
var _unit_nodes: Dictionary = {}


func _init() -> void:
	_run.call_deferred()


func _expect(condition: bool, message: String) -> bool:
	_checks += 1
	if not condition:
		_failures.append(message)
		print("FAIL: ", message)
	return condition


func _run() -> void:
	seed(911)
	_build_stage()
	_check_axis_and_flip()
	await _check_pivot_offsets()
	_check_impact_direction()
	_check_stage_actor_direction()
	_check_area_direction()
	await _check_low_fps_and_audio_once()
	await _check_tail_particles()
	_check_miss_and_idempotent_skip()
	_check_drain_once()
	await _check_real_library()
	_teardown()
	await process_frame
	if _failures.is_empty():
		print("PIXEL_FX_ORIENTATION_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		print("PIXEL_FX_ORIENTATION_CONTRACT_FAILED %d/%d" % [_failures.size(), _checks])
		for failure in _failures:
			print("  - ", failure)
		quit(1)


func _build_stage() -> void:
	_viewport = SubViewport.new()
	_viewport.size = Vector2i(640, 360)
	_viewport.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	_viewport.world_3d = World3D.new()
	root.add_child(_viewport)
	_world = Node3D.new()
	_viewport.add_child(_world)
	_camera = Camera3D.new()
	_world.add_child(_camera)
	_camera.position = Vector3(10.0, 10.0, 10.0)
	_camera.look_at(Vector3.ZERO)
	_camera.make_current()
	for pair in [["ally", LEFT_CELL], ["enemy", RIGHT_CELL]]:
		var node := UnitSpriteScript.new()
		_world.add_child(node)
		node.global_position = IsoProjection.grid_to_world(pair[1])
		_unit_nodes[StringName(pair[0])] = node
	_player = PixelFxPlayerScript.new()
	root.add_child(_player)
	_player.setup(_unit_nodes, _camera, true)


func _teardown() -> void:
	_player.clear()
	_player.queue_free()
	_viewport.queue_free()


func _check_axis_and_flip() -> void:
	_expect(PixelFxPlayerScript.main_axis(Vector2i(1, 1), Vector2i(4, 1)) == Vector2i(1, 0), "横向主轴")
	_expect(PixelFxPlayerScript.main_axis(Vector2i(1, 1), Vector2i(4, 2)) == Vector2i(1, 0), "横斜平局优先横向（与 SkillSystem 一致）")
	_expect(PixelFxPlayerScript.main_axis(Vector2i(1, 1), Vector2i(2, 4)) == Vector2i(0, 1), "纵向主轴")
	_expect(PixelFxPlayerScript.main_axis(Vector2i(1, 1), Vector2i(1, 1)) == Vector2i.ZERO, "原地无方向")
	# 该相机下 +X 投影向右、+Z 投影向左、-Z 投影向右。
	_expect(_player.facing_flip(LEFT_CELL, RIGHT_CELL) == true, "目标在投影左侧 → 翻转")
	_expect(_player.facing_flip(RIGHT_CELL, LEFT_CELL) == false, "目标在投影右侧 → 不翻转")
	_expect(_player.facing_flip(Vector2i(2, 2), Vector2i(2, 4)) == true, "+Y 在等距投影屏幕左侧 → 翻转")
	_expect(_player.facing_flip(Vector2i(2, 2), Vector2i(2, 0)) == false, "-Y 在等距投影屏幕右侧 → 不翻转")
	_expect(_player.facing_flip(Vector2i(2, 2), Vector2i(2, 2)) == false, "原地不翻转")
	_expect(_player.facing_flip("bad", RIGHT_CELL) == false, "非格点输入保持原样")
	var old_fx := {"version": 1, "frameWidth": 8, "frameHeight": 8, "frameCount": 8, "columns": 4, "fps": 10,
		"pivotX": 3, "pivotY": 6, "pngBase64": _fixture_png_b64(), "events": [],
		"params": {}, "source": "melee/sword-slash"}
	var old_atlas := PixelFxLibrary.build_atlas(old_fx)
	_expect(bool(old_atlas.get("ok", false)) and not bool(old_atlas.get("directional", false)), "旧剑击源不标记方向")
	var spear_src := old_fx.duplicate(true)
	spear_src["source"] = "melee/spear-sweep"
	var spear_atlas := PixelFxLibrary.build_atlas(spear_src)
	_expect(bool(spear_atlas.get("ok", false)) and bool(spear_atlas.get("directional", false)), "横扫千军源标记方向")
	var vertical := old_fx.duplicate(true)
	vertical["source"] = "fire/flame-pillar"
	_expect(not bool(PixelFxLibrary.build_atlas(vertical).get("directional", false)), "垂直光柱不标记方向")
	var explicit := old_fx.duplicate(true)
	explicit["directional"] = true
	_expect(bool(PixelFxLibrary.build_atlas(explicit).get("directional", false)), "描述符显式 directional 生效")


func _fixture_fx(overrides: Dictionary = {}) -> Dictionary:
	var effect := {
		"version": 1,
		"frameWidth": 8,
		"frameHeight": 8,
		"frameCount": 8,
		"columns": 4,
		"fps": 10,
		"pivotX": 3,
		"pivotY": 6,
		"pngBase64": _fixture_png_b64(),
		"events": [{"type": "damage", "frame": 1}, {"type": "damage", "frame": 5}],
		"params": {},
	}
	for key in overrides:
		effect[key] = overrides[key]
	return PixelFxLibrary.build_atlas(effect)


func _check_pivot_offsets() -> void:
	var atlas := _fixture_fx({"directional": true})
	_player.clear()
	var normal = _player.play_at(Vector2(100, 100), atlas, &"ally", Vector2.ONE, Callable(), false)
	_expect(normal != null, "未翻转精灵生成")
	if normal != null:
		_expect(normal.offset == Vector2(-3, -6), "未翻转 offset=-pivot（非居中 pivot）")
		_expect(normal.flip_h == false and not bool(normal.get_meta(&"facing_flip")), "未翻转 flip_h=false")
		_expect(normal.scale.x > 0.0 and is_equal_approx(normal.scale.x, normal.scale.y), "未翻转等比正缩放")
	_player.clear()
	var flipped = _player.play_at(Vector2(100, 100), atlas, &"ally", Vector2.ONE, Callable(), true)
	_expect(flipped != null, "翻转精灵生成")
	if flipped != null:
		_expect(flipped.offset == Vector2(3 - 8, -6), "翻转 offset.x=pivot.x-frame_width、offset.y=-pivot.y")
		_expect(flipped.flip_h == true and bool(flipped.get_meta(&"facing_flip")), "翻转 flip_h/meta 同步")
		_expect(flipped.scale.x > 0.0 and is_equal_approx(flipped.scale.x, flipped.scale.y), "翻转不改变等比正缩放")
		await process_frame
		_expect(flipped.scale.x > 0.0 and is_equal_approx(flipped.scale.x, flipped.scale.y), "逐帧缩放更新仍保持正等比")
		_expect(flipped.offset == Vector2(-5, -6) and flipped.flip_h, "逐帧更新不重置 offset/flip")
	_player.clear()


func _check_impact_direction() -> void:
	var atlas := _fixture_fx({"directional": true})
	var left_impact := {
		source_id = &"ally", target_id = &"enemy",
		source_cell = LEFT_CELL, target_cell = RIGHT_CELL,
		hit = true, damage = 5,
	}
	_player.clear()
	_player.setup(_unit_nodes, _camera, true)
	_expect(_player.play_impact(left_impact, atlas, Callable(), false), "战棋命中返回图集接管")
	var sprites: Array = _player.active_sprites()
	_expect(sprites.size() == 1, "一次单体命中只生成一个精灵")
	if sprites.size() == 1:
		_expect(sprites[0].flip_h, "战棋格主轴投影向左时翻转")
		_expect(sprites[0].offset == Vector2(-5, -6), "战棋翻转 offset 保持非居中 pivot 锚定")
		_expect(sprites[0].position.is_equal_approx(_camera.unproject_position(_unit_nodes[&"enemy"].global_position)), "脚点锚点对齐投影")
	_player.clear()
	var right_impact := {
		source_id = &"enemy", target_id = &"ally",
		source_cell = RIGHT_CELL, target_cell = LEFT_CELL,
		hit = true, damage = 5,
	}
	_player.play_impact(right_impact, atlas, Callable(), false)
	sprites = _player.active_sprites()
	if _expect(sprites.size() == 1, "反向命中生成精灵"):
		_expect(not sprites[0].flip_h and sprites[0].offset == Vector2(-3, -6), "向右不翻转且 offset=-pivot")
	_player.clear()
	# 非方向图集即便在左侧也不镜像。
	var plain := _fixture_fx()
	_player.play_impact(left_impact, plain, Callable(), false)
	sprites = _player.active_sprites()
	if _expect(sprites.size() == 1, "非方向图集生成精灵"):
		_expect(not sprites[0].flip_h and not bool(sprites[0].get_meta(&"facing_flip")), "非方向图集不镜像")
	_player.clear()


func _check_stage_actor_direction() -> void:
	var atlas := _fixture_fx({"directional": true})
	# 舞台演员位置与格点主轴故意相反：格点 4→2 向左，但让源演员在屏幕右侧、目标在左侧。
	var source: Node3D = _unit_nodes[&"ally"]
	var target: Node3D = _unit_nodes[&"enemy"]
	var saved_source := source.global_position
	var saved_target := target.global_position
	source.global_position = IsoProjection.grid_to_world(Vector2i(4, 2))
	target.global_position = IsoProjection.grid_to_world(Vector2i(1, 2))
	_player.clear()
	_player.setup(_unit_nodes, _camera, false)
	var impact := {
		source_id = &"ally", target_id = &"enemy",
		source_cell = RIGHT_CELL, target_cell = LEFT_CELL,
		hit = true, damage = 5,
	}
	_player.play_impact(impact, atlas, Callable(), false)
	var sprites: Array = _player.active_sprites()
	if _expect(sprites.size() == 1, "舞台命中生成精灵"):
		_expect(sprites[0].flip_h, "舞台按实际演员投影向左翻转（而非格点）")
	_player.clear()
	# 反过来：格点向右，但演员源在屏幕左侧、目标在右侧 → 不翻转。
	source.global_position = IsoProjection.grid_to_world(Vector2i(1, 2))
	target.global_position = IsoProjection.grid_to_world(Vector2i(4, 2))
	impact["source_cell"] = RIGHT_CELL
	impact["target_cell"] = LEFT_CELL
	_player.play_impact(impact, atlas, Callable(), false)
	sprites = _player.active_sprites()
	if _expect(sprites.size() == 1, "舞台反向命中生成精灵"):
		_expect(not sprites[0].flip_h, "舞台按实际演员投影向右不翻转")
	_player.clear()
	# 缺源演员时安全保持原样（目标仍可定位）。
	_player.setup({&"enemy": target}, _camera, false)
	_player.play_impact(impact, atlas, Callable(), false)
	sprites = _player.active_sprites()
	if _expect(sprites.size() == 1, "舞台缺源演员仍可播放"):
		_expect(not sprites[0].flip_h, "舞台缺源演员不翻转")
	_player.clear()
	source.global_position = saved_source
	target.global_position = saved_target
	_player.setup(_unit_nodes, _camera, true)


func _check_area_direction() -> void:
	var atlas := _fixture_fx({"directional": true})
	var center := Vector2i(1, 2)
	var event := {
		attacker_id = &"ally",
		attacker_cell = Vector2i(4, 2),
		area_cell = center,
		area_world = IsoProjection.grid_to_world(center),
		pixel_fx = atlas,
	}
	var impacts := [{"target_id": &"enemy", "hit": true, "damage": 5}]
	_player.clear()
	_player.setup(_unit_nodes, _camera, true)
	_expect(_player.play_area(event, impacts, Callable()), "区域图集播放")
	var sprites: Array = _player.active_sprites()
	if _expect(sprites.size() == 1, "区域施法只生成一个精灵"):
		_expect(sprites[0].flip_h, "区域按 attacker_cell→area_cell 投影主轴翻转")
		_expect(sprites[0].position.is_equal_approx(_camera.unproject_position(event.area_world)), "区域锚点跟随地面中心")
	_player.clear()
	event["attacker_cell"] = Vector2i(1, 4)
	event["area_cell"] = Vector2i(1, 2)
	_player.play_area(event, impacts, Callable())
	sprites = _player.active_sprites()
	if _expect(sprites.size() == 1, "区域反向图集播放"):
		_expect(not sprites[0].flip_h, "区域主轴向右不翻转")
	_player.clear()
	event.erase("area_cell")
	_player.play_area(event, impacts, Callable())
	sprites = _player.active_sprites()
	if _expect(sprites.size() == 1, "缺 area_cell 仍兼容播放"):
		_expect(not sprites[0].flip_h, "缺 area_cell 不翻转")
	_player.clear()


func _check_low_fps_and_audio_once() -> void:
	var audio_b64 := _wav_b64()
	var atlas := _fixture_fx({
		"fps": 1,
		"events": [
			{"type": "damage", "frame": 1},
			{"type": "heal", "frame": 3},
			{"type": "status", "frame": 5},
		],
		"audio": {"base64": audio_b64, "format": "wav", "frame": 2},
	})
	_expect(bool(atlas.get("ok", false)), "带音轨夹具图集构建成功")
	var cues: Array[String] = []
	_player.cue_reached.connect(func(_sprite, kind: String, ordinal: int):
		cues.append("%s:%d" % [kind, ordinal]))
	_player.clear()
	var sprite = _player.play_at(Vector2(100, 100), atlas, &"ally")
	if not _expect(sprite is AnimatedSprite2D, "低帧夹具图集生成"):
		return
	sprite.pause()
	_expect(cues.is_empty(), "初始帧0无事件帧")
	# 0→3 一次跨过事件 1/3 与音轨帧 2。
	sprite.frame = 3
	_expect(cues == ["damage:1", "heal:1"], "跳帧一次补发所有越过的 cue：%s" % str(cues))
	_expect(_count_children_of_type(sprite, "AudioStreamPlayer") == 1, "跳帧只创建一次音轨")
	sprite.frame = 4
	_expect(cues == ["damage:1", "heal:1"], "前进到无事件帧不重复触发")
	_expect(_count_children_of_type(sprite, "AudioStreamPlayer") == 1, "前进不重复创建音轨")
	sprite.frame = 2
	_expect(cues == ["damage:1", "heal:1"], "回溯帧不补发旧事件")
	_expect(_count_children_of_type(sprite, "AudioStreamPlayer") == 1, "回溯不重复触发音轨")
	sprite.frame = 5
	_expect(cues == ["damage:1", "heal:1", "status:1"], "继续跳跃补发新事件一次：%s" % str(cues))
	sprite.frame = 5
	_expect(cues.size() == 3, "同一帧重复赋值不再触发")
	_player.clear()
	await process_frame


func _count_children_of_type(node: Node, type_name: String) -> int:
	var count := 0
	for child in node.get_children():
		if child.is_class(type_name):
			count += 1
	return count


func _check_tail_particles() -> void:
	var atlas := _fixture_fx({
		"events": [{"type": "damage", "frame": 7}],
		"params": {"particleDensity": 6},
	})
	_player.clear()
	var sprite: AnimatedSprite2D = _player.play_at(Vector2(100, 100), atlas)
	if not _expect(sprite != null, "尾帧夹具图集生成"):
		return
	sprite.frame = 7
	await sprite.animation_finished
	_expect(_player.active_count() == 1 and is_zero_approx(sprite.self_modulate.a), "图集播完仍保留末帧粒子")
	var particles := sprite.get_child(-1) as CPUParticles2D
	_expect(particles != null and not particles.is_queued_for_deletion(), "末帧粒子未被截断")
	var result := {"finished": false}
	if particles != null:
		particles.finished.connect(func(): result.finished = true)
	await _player.fx_finished
	await process_frame
	_expect(result.finished and _player.active_count() == 0, "粒子自然消散后回收特效")


func _check_miss_and_idempotent_skip() -> void:
	var atlas := _fixture_fx()
	var miss := {
		source_id = &"ally", target_id = &"enemy",
		source_cell = LEFT_CELL, target_cell = RIGHT_CELL,
		hit = false, damage = 0,
	}
	_player.clear()
	_expect(not _player.play_impact(miss, atlas, Callable(), false), "未命中不播图集")
	_expect(_player.active_count() == 0, "未命中不生成活动精灵")
	# 重复 clear 幂等。
	_player.clear()
	_player.clear()
	_expect(_player.active_count() == 0, "clear 可重复调用")
	# ActionAnim：未命中只走 MISS 文本，不调用图集。
	var anim = ActionAnimScript.new()
	root.add_child(anim)
	var texts: Array = []
	anim.setup({}, null, func(unit_id, text, _color, _font_size):
		texts.append([String(unit_id), text]))
	var event := {
		kind = &"skill",
		impacts = [miss.duplicate(true)],
	}
	anim.set("_event", event)
	anim._present_impacts(event)
	_expect(texts == [["enemy", "MISS"]], "未命中只发出 MISS 飘字（不接管）")
	anim.skip()
	anim.skip()
	_expect(not anim.is_playing(), "未播放时 skip 幂等安全")
	anim.queue_free()
	# ActionAnim.skip 中段跳过会立刻清空已生成图集，重复 skip 幂等。
	_player.clear()
	var live_sprite = _player.play_at(Vector2(100, 100), atlas, &"ally")
	_expect(live_sprite != null and _player.active_count() == 1, "跳过测试先生成活动图集")
	var playing_anim = ActionAnimScript.new()
	root.add_child(playing_anim)
	playing_anim.setup(_unit_nodes, _camera, Callable())
	playing_anim.set("pixel_player", _player)
	playing_anim.set("_playing", true)
	playing_anim.skip()
	_expect(_player.active_count() == 0 and playing_anim.is_skip_requested(), "skip 清空活动图集")
	playing_anim.skip()
	playing_anim.finish_event()
	_expect(not playing_anim.is_playing(), "skip 后 finish 收尾一次")
	playing_anim.queue_free()


func _check_drain_once() -> void:
	var anim = ActionAnimScript.new()
	root.add_child(anim)
	var texts: Array = []
	anim.setup({}, null, func(unit_id, text, _color, _font_size):
		texts.append([String(unit_id), text]))
	var event := {
		kind = &"skill",
		impacts = [
			{source_id = &"ally", target_id = &"enemy", hit = true, damage = 5, drain = 2},
			{source_id = &"ally", target_id = &"other", hit = true, damage = 5, drain = 2},
		],
	}
	anim.set("_event", event)
	anim._present_impacts(event)
	var heals: Array = []
	for item in texts:
		if item[0] == "ally":
			heals.append(item[1])
	_expect(heals == ["+4"], "多目标吸血只合计显示一次：%s" % str(heals))
	_expect(int(event.impacts[0].drain) == 2 and int(event.impacts[1].drain) == 2, "吸血合计不改原结算事件")
	anim.queue_free()


func _check_real_library() -> void:
	var result: Dictionary = PixelFxLibrary.load_skills()
	if not _expect(bool(result.get("ok", false)), "真实库加载成功：%s" % str(result.get("error", ""))):
		return
	var effects: Dictionary = result.get("effects", {})
	var library_path := PixelFxLibrary.builtin_library_path()
	var parsed = JSON.parse_string(FileAccess.get_file_as_string(library_path))
	_expect(parsed is Dictionary, "真实库 JSON 可读")
	var new_effect_ids := {}
	if parsed is Dictionary:
		for raw in parsed.get("assets", []):
			if raw is Dictionary and String(raw.get("kind", "")) == "effect" \
					and (raw.get("tags", []) as Array).has("skill"):
				new_effect_ids[String(raw.get("id", ""))] = true
	var new_skills: Array = []
	for skill in result.get("skills", []):
		if new_effect_ids.has(String(skill.get("effectId", ""))):
			new_skills.append(skill)
	_expect(new_skills.size() == 24, "真实库应恰好有 24 个技能绑定新特效（实际 %d）" % new_skills.size())
	# 每个新技能都能独立解析、独立构建并独立播放一次。
	for skill in new_skills:
		var skill_id := String(skill.get("id", ""))
		var effect := PixelFxLibrary.resolve_effect(skill, effects)
		var atlas := PixelFxLibrary.build_atlas(effect)
		if not _expect(bool(atlas.get("ok", false)), "新技能 %s 图集构建成功：%s" % [skill_id, str(atlas.get("error", ""))]):
			continue
		_player.clear()
		var sprite = _player.play_at(Vector2(120, 80), atlas, &"ally")
		_expect(sprite is AnimatedSprite2D and _player.active_count() == 1, "新技能 %s 图集可独立调用" % skill_id)
		if sprite is AnimatedSprite2D and _expect(atlas.get("audio") is AudioStreamWAV, "%s 可解码音轨" % skill_id):
			var start := int(atlas.events[0].frame)
			_expect(atlas.audio_frame == start, "%s 首事件与声音同步" % skill_id)
			_expect(atlas.audio.get_length() > 0 and atlas.audio.get_length() <= float(atlas.frame_count - start) / atlas.fps, "%s 尾音在图集结束前播完" % skill_id)
			sprite.pause()
			if start > 0:
				sprite.frame = start - 1
				_expect(sprite.find_children("*", "AudioStreamPlayer", false, false).is_empty(), "%s 不提前发声" % skill_id)
			sprite.frame = start
			var sounds: Array[Node] = sprite.find_children("*", "AudioStreamPlayer", false, false)
			_expect(sounds.size() == 1 and sounds[0].bus == &"Effects" and sounds[0].playing, "%s 在音效总线上播放一次" % skill_id)
		_player.clear()
	# 旧 6 图集兼容：仍可构建播放且不带有方向翻转标记。
	for old_id in ["fx_sword_slash", "fx_flame_pillar", "fx_frost_nova", "fx_lightning_strike", "fx_heal", "fx_shield_block"]:
		var old_atlas := PixelFxLibrary.build_atlas(effects.get(old_id, {}))
		if _expect(bool(old_atlas.get("ok", false)), "旧特效 %s 仍可构建" % old_id):
			_expect(not bool(old_atlas.get("directional", false)), "旧特效 %s 不标记方向" % old_id)
			_player.clear()
			_expect(_player.play_at(Vector2(120, 80), old_atlas, &"ally") != null, "旧特效 %s 仍可播放" % old_id)
			_player.clear()
	# 真实横扫千军：方向源、非居中 pivot 翻转、向左目标镜像。
	_expect(PixelFxLibrary.DIRECTIONAL_SOURCES.has("melee/spear-sweep"), "方向源清单包含 melee/spear-sweep")
	var spear_effect: Dictionary = effects.get("fx_spear_sweep", {})
	_expect(String(spear_effect.get("source", "")) == "melee/spear-sweep", "真实横扫千军描述符 source 为 melee/spear-sweep")
	var spear_atlas := PixelFxLibrary.build_atlas(spear_effect)
	_expect(bool(spear_atlas.get("ok", false)), "真实横扫千军图集构建成功")
	if bool(spear_atlas.get("ok", false)):
		_expect(bool(spear_atlas.get("directional", false)), "真实横扫千军标记 directional")
		var pivot: Vector2i = spear_atlas.get("pivot", Vector2i.ZERO)
		var frame_width := int(spear_atlas.get("frame_width", 0))
		_expect(pivot.x > 0 and pivot.x < frame_width, "真实横扫千军 pivot 非居中（%s）" % str(pivot))
		_player.clear()
		var impact := {
			source_id = &"ally", target_id = &"enemy",
			source_cell = LEFT_CELL, target_cell = RIGHT_CELL,
			hit = true, damage = 5,
		}
		_player.play_impact(impact, spear_atlas, Callable(), false)
		var sprites: Array = _player.active_sprites()
		if _expect(sprites.size() == 1, "真实横扫千军向左命中生成"):
			_expect(sprites[0].flip_h, "真实横扫千军向左目标翻转（图集朝右枪尖）")
			_expect(sprites[0].offset == Vector2(float(pivot.x - frame_width), -float(pivot.y)), "真实横扫千军翻转后 pivot 锚定")
		_player.clear()
	# 真实火柱（垂直光柱）不翻转。
	var pillar_atlas := PixelFxLibrary.build_atlas(effects.get("fx_flame_pillar", {}))
	if _expect(bool(pillar_atlas.get("ok", false)), "真实火焰立柱图集构建成功"):
		_expect(not bool(pillar_atlas.get("directional", false)), "垂直光柱不标记方向")
	# 真实十字连斩：图集帧 2/5 两次伤害，低帧一次跨过时两段各触发一次、金额合计不变。
	var cross_atlas := PixelFxLibrary.build_atlas(effects.get("fx_double_slash", {}))
	if _expect(bool(cross_atlas.get("ok", false)), "真实十字连斩图集构建成功"):
		var damage_frames: Array = []
		for ev in cross_atlas.get("events", []):
			if String(ev.get("type", "")) == "damage":
				damage_frames.append(int(ev.get("frame", -1)))
		_expect(damage_frames == [2, 5], "十字连斩两次伤害事件帧 2/5（实际 %s）" % str(damage_frames))
		_player.clear()
		var shown: Array = []
		var impact := {
			source_id = &"ally", target_id = &"enemy",
			source_cell = LEFT_CELL, target_cell = RIGHT_CELL,
			hit = true, damage = 10,
		}
		_player.play_impact(impact, cross_atlas, func(part): shown.append(int(part.get("damage", -1))), false)
		var sprites: Array = _player.active_sprites()
		if _expect(sprites.size() == 1, "十字连斩命中生成一个图集精灵"):
			var sprite: AnimatedSprite2D = sprites[0]
			sprite.pause()
			var cues: Array = []
			_player.cue_reached.connect(func(_sprite, kind: String, ordinal: int):
				cues.append("%s:%d" % [kind, ordinal]))
			sprite.frame = int(cross_atlas.get("frame_count", 25)) - 1
			_expect(cues.filter(func(c): return c.begins_with("damage:")).size() == 2,
				"十字连斩双命中各触发一次：%s" % str(cues))
			_expect(shown == [5, 5], "十字连斩双命中伤害拆分 5+5 合计不变：%s" % str(shown))
			sprite.frame = int(cross_atlas.get("frame_count", 25)) - 1
			_expect(shown.size() == 2, "十字连斩同帧不重复触发第二击")
		_player.clear()


func _fixture_png_b64() -> String:
	var image := Image.create(32, 16, false, Image.FORMAT_RGBA8)
	image.fill(Color(0, 0, 0, 0))
	for i in 8:
		var x := (i % 4) * 8
		var y := (i / 4) * 8
		image.fill_rect(Rect2i(x, y, 8, 8), Color(0.2 + 0.08 * i, 0.6, 0.9, 1.0))
	return Marshalls.raw_to_base64(image.save_png_to_buffer())


func _wav_b64() -> String:
	var samples := 160
	var data_size := samples * 2
	var bytes := PackedByteArray()
	bytes.append_array("RIFF".to_ascii_buffer())
	bytes.append_array(_le32(36 + data_size))
	bytes.append_array("WAVE".to_ascii_buffer())
	bytes.append_array("fmt ".to_ascii_buffer())
	bytes.append_array(_le32(16))
	bytes.append_array(_le16(1))
	bytes.append_array(_le16(1))
	bytes.append_array(_le32(8000))
	bytes.append_array(_le32(16000))
	bytes.append_array(_le16(2))
	bytes.append_array(_le16(16))
	bytes.append_array("data".to_ascii_buffer())
	bytes.append_array(_le32(data_size))
	bytes.resize(bytes.size() + data_size)
	return Marshalls.raw_to_base64(bytes)


func _le16(value: int) -> PackedByteArray:
	return PackedByteArray([value & 0xFF, (value >> 8) & 0xFF])


func _le32(value: int) -> PackedByteArray:
	return PackedByteArray([value & 0xFF, (value >> 8) & 0xFF, (value >> 16) & 0xFF, (value >> 24) & 0xFF])
