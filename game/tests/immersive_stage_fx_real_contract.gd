## immersive_stage_fx_real_contract.gd — 真实内置素材库·技能命中特效验收契约。
## 职责：默认路径（不注入任何夹具）加载真实 library.json，六个 demo 技能经
## 独立场景选择器选择后：解码参数与库声明一致 → 场景内命中播放（锚定/pivot
## 对位）→ 实际帧推进 → 自然播完自回收 → 结束清零。火柱走 _start_battle 完整
## 演出验证收场前等待：末帧播放期间舞台/目标/锚点仍在、自然播完先于
## presentation_finished、等待中跳过立即清残留。未选技能零影响。
## 独立锚定/尺寸基准：绝不拿生产锚点/高度 API 自证——直接用舞台相机投影
## 目标精灵脚点（节点原点）与可见头顶（首行不透明像素×节点缩放）：特效
## pivot 应落脚底（±2px）、scale=可见屏高/64（±5%）且 x/y 等比；初帧、
## 相机平移、相机缩放、角色节点缩放、末帧全程等比跟随。
extends SceneTree

const ATTACK_EVENT_SCRIPT := preload("res://scripts/systems/attack_event.gd")
const PREVIEW_SCENE := preload("res://scenes/ImmersiveStagePreview.tscn")
const PIXEL_FX_LIBRARY := preload("res://scripts/studio/pixel_effect_library.gd")

## 六个 demo 技能与 library.json 声明的一致参数（帧数/fps/帧尺寸/列数/pivot）。
const EXPECTED_SKILLS := {
	"demo_flame_pillar": {"name": "演示·火焰立柱", "frames": 61, "fps": 12.0, "size": Vector2i(184, 256), "columns": 10, "pivot": Vector2i(92, 232)},
	"demo_frost_nova": {"name": "演示·霜寒新星", "frames": 52, "fps": 15.0, "size": Vector2i(288, 192), "columns": 6, "pivot": Vector2i(144, 150)},
	"demo_heal": {"name": "演示·治疗辉光", "frames": 47, "fps": 24.0, "size": Vector2i(80, 104), "columns": 8, "pivot": Vector2i(40, 92)},
	"demo_lightning_strike": {"name": "演示·雷霆轰击", "frames": 61, "fps": 20.0, "size": Vector2i(240, 264), "columns": 9, "pivot": Vector2i(120, 228)},
	"demo_shield_block": {"name": "演示·圣盾守护", "frames": 36, "fps": 15.0, "size": Vector2i(88, 84), "columns": 6, "pivot": Vector2i(44, 68)},
	"demo_sword_slash": {"name": "演示·剑击斩痕", "frames": 24, "fps": 30.0, "size": Vector2i(136, 104), "columns": 5, "pivot": Vector2i(44, 92)},
}

var _failures: Array[String] = []
var _checks := 0
var preview: Node = null
var stage: Node = null

## 逐命中记录：spawned / 命中锚定 / pivot 对位 / 帧推进 / 收尾。
var impact_records: Array = []
## 逐特效自然播完记录（target + 末帧 + 时序 seq + 播完时舞台状态）。
var finished_records: Array = []
## 每次 presentation_finished 记录（skipped + 时序 seq + 收场瞬间活动特效数）。
var finish_marks: Array = []
## 全局单调事件序号：完成记录与收场记录共享，断言先后顺序。
var _event_seq := 0
## 火柱演出进行中（尾帧监视协程的运行开关）。
var _battle_running := false
## 尾帧采样：sprite 进入末 TAIL_MARGIN 帧时的舞台/锚点/锚定证据。
var _tail_samples: Array = []
const TAIL_MARGIN := 6


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	_library_checks()
	await _scene_checks()
	_cue_checks()
	await _last_frame_particles()
	await _flame_pillar_full_battle()
	await _flame_pillar_skip_during_wait()
	for skill_id in ["demo_sword_slash", "demo_shield_block", "demo_heal", "demo_frost_nova", "demo_lightning_strike"]:
		await _run_function_driven_skill(skill_id)
	await _independent_anchor_scale_checks()
	await _default_no_fx_checks()
	_teardown()
	_finish()


func _cue_checks() -> void:
	var target: Dictionary = preview._team_units(&"enemy")[0]
	var player: Node = preview._fx_player
	for skill_id in ["fireball", "heal", "blizzard"]:
		var skill := SkillData.get_skill(skill_id)
		var effect := PIXEL_FX_LIBRARY.resolve_effect(skill, preview._skill_library.effects)
		var atlas := PIXEL_FX_LIBRARY.build_atlas(effect)
		if not _expect(atlas.get("audio") != null, "%s 应解码音效" % skill_id):
			continue
		var field := &"healing" if skill_id == "heal" else &"damage"
		var impact := {&"target_id": target.id, &"hit": true, field: 5}
		var values := []
		var deferred: bool = stage.play_pixel_fx(impact, atlas, func(item): values.append(item[field]))
		if not _expect(deferred, "%s 应由事件帧接管飘字" % skill_id):
			continue
		var sprite: AnimatedSprite2D = player.active_sprites().back()
		var full_scale: float = stage.unit_visual_height_screen(target.id) / 64.0
		_expect(sprite.scale.is_equal_approx(Vector2.ONE * full_scale), "%s 沉浸舞台忽略地图倍率" % skill_id)
		sprite.pause()
		sprite.frame = atlas.audio_frame - 1
		_expect(values.is_empty() and sprite.get_child_count() == 0, "事件前没有飘字和声音")
		sprite.frame = atlas.audio_frame
		_expect(sprite.get_child(0) is AudioStreamPlayer, "第一击同步启动音轨")
		if skill_id == "blizzard":
			_expect(sprite.self_modulate == Color("#bceaff"), "技能叠加色应生效")
			_expect(sprite.get_child(1) is CPUParticles2D and sprite.get_child(1).amount == 18, "技能粒子数应生效")
			_expect(values == [5], "单段数值")
		else:
			_expect(values == [3], "第一段分配余数")
			sprite.frame = atlas.frame_count - 1
			_expect(values == [3, 2] and impact[field] == 5, "跳帧补发第二段且不改原值")
		player.clear()


## A. 库级：默认路径加载真实 library.json，六技能解码参数与声明一致。
func _library_checks() -> void:
	var path: String = PIXEL_FX_LIBRARY.builtin_library_path()
	_expect(not path.is_empty(), "内置素材库路径应非空")
	if path.is_empty():
		return
	var result: Dictionary = PIXEL_FX_LIBRARY.load_skills()
	_expect(bool(result.get("ok", false)), "真实库应解析成功：%s" % result.get("error", ""))
	if not bool(result.get("ok", false)):
		return
	var formal_ids := []
	for entry in result.get("battle_skills", []):
		var current := SkillData.get_skill(StringName(entry.skillId))
		formal_ids.append(entry.skillId)
		_expect(String(current.id) == entry.skillId and current.professionIds == entry.professionIds
			and current.mpCost == entry.mpCost and current.effectId == entry.get("effectId", "")
			and String(current.iconId) == entry.get("iconId", ""), "实战技能与档案一致 %s" % entry.skillId)
	_expect(formal_ids.has("powerSurge") and formal_ids.has("blizzard") and not formal_ids.has("demo_heal"), "区分正式与示例，保留驼峰技能 ID")
	var by_id := {}
	for skill in result.get("skills", []):
		by_id[skill.get("id", "")] = skill
	var effects: Dictionary = result.get("effects", {})
	for skill_id in EXPECTED_SKILLS:
		var expected: Dictionary = EXPECTED_SKILLS[skill_id]
		var skill: Dictionary = by_id.get(skill_id, {})
		if not _expect(not skill.is_empty(), "真实库应包含 demo 技能 %s" % skill_id):
			continue
		_expect(String(skill.get("name", "")) == String(expected["name"]), "%s 名称应为 %s（实际 %s）" % [skill_id, expected["name"], skill.get("name", "")])
		var atlas: Dictionary = PIXEL_FX_LIBRARY.build_atlas(effects.get(String(skill.get("effectId", "")), {}))
		if not _expect(bool(atlas.get("ok", false)), "%s 真实图集解码应成功：%s" % [skill_id, atlas.get("error", "")]):
			continue
		var frames := int(expected["frames"])
		var columns := int(expected["columns"])
		var frame_size: Vector2i = expected["size"]
		var rows := int(ceil(float(frames) / float(columns)))
		_expect(int(atlas["frame_count"]) == frames, "%s 帧数应为 %d（实际 %d）" % [skill_id, frames, int(atlas["frame_count"])])
		_expect(Vector2i(int(atlas["frame_width"]), int(atlas["frame_height"])) == frame_size, "%s 帧尺寸应为 %s（实际 %dx%d）" % [skill_id, frame_size, int(atlas["frame_width"]), int(atlas["frame_height"])])
		_expect(int(atlas["columns"]) == columns, "%s 列数应为 %d（实际 %d）" % [skill_id, columns, int(atlas["columns"])])
		_expect(Vector2i(atlas["pivot"]) == Vector2i(expected["pivot"]), "%s pivot 应为 %s（实际 %s）" % [skill_id, Vector2i(expected["pivot"]), Vector2i(atlas["pivot"])])
		var texture: ImageTexture = atlas["texture"]
		var texture_size := texture.get_size()
		_expect(Vector2i(texture_size) == Vector2i(columns * frame_size.x, rows * frame_size.y), "%s 图集纹理应为 %dx%d（实际 %dx%d）" % [skill_id, columns * frame_size.x, rows * frame_size.y, int(texture_size.x), int(texture_size.y)])
		_expect(float(atlas["fps"]) == float(expected["fps"]), "%s fps 应为 %s（实际 %s）" % [skill_id, expected["fps"], atlas["fps"]])


## B. 场景级：真实预览场景 + 组件合规 + 工具栏不遮挡两侧队伍面板。
func _scene_checks() -> void:
	preview = PREVIEW_SCENE.instantiate()
	root.add_child(preview)
	await process_frame
	await process_frame
	stage = preview.stage
	_expect(preview.effect_library_path.is_empty(), "真实预览应使用默认内置库路径（未注入夹具）")
	_expect(bool(preview._skill_library.get("ok", false)), "真实预览应已成功加载内置技能库")
	var selector: OptionButton = preview._skill_selector
	for skill_id in EXPECTED_SKILLS:
		var found := false
		for i in selector.item_count:
			var meta = selector.get_item_metadata(i)
			if meta is Dictionary and String(meta.get("id", "")) == skill_id:
				found = true
				_expect(selector.get_item_text(i) == String(EXPECTED_SKILLS[skill_id]["name"]), "%s 选择器标签应为 %s" % [skill_id, EXPECTED_SKILLS[skill_id]["name"]])
				break
		_expect(found, "选择器应提供 %s" % skill_id)
	_expect(selector is PixelOptionButton, "技能选择器应为 PixelOptionButton 组件（当前 %s）" % selector.get_class())
	_expect(selector.item_count > 0 and selector.get_item_text(0) == preview.NO_FX_LABEL, "选择器首项应为 %s" % preview.NO_FX_LABEL)
	var skill_panel: Control = preview.find_children("SkillEffectPanel", "", true, false)[0]
	_expect(skill_panel != null, "技能面板应存在")
	var reload: Button = skill_panel.get_node_or_null("ReloadSkillEffects")
	_expect(reload is PixelButton, "刷新按钮应为 PixelButton 组件（当前 %s）" % ("空" if reload == null else reload.get_class()))
	var row: Control = skill_panel.get_parent() as Control
	var panels: Array = preview._controls.get_children().filter(func(child): return child is PanelContainer)
	_expect(panels.size() == 2, "两侧队伍面板应存在（实际 %d）" % panels.size())
	for panel in panels:
		var overlap: Rect2 = row.get_global_rect().intersection((panel as Control).get_global_rect())
		_expect(overlap.get_area() <= 1.0, "工具栏不应遮挡队伍面板（交集 %s）" % overlap)
	# 预建特效播放器并挂记录器（先于后续所有播放）。
	var player: Node = preview._ensure_fx_player()
	_expect(player != null and player.active_count() == 0, "初始不应有活动特效")
	player.fx_finished.connect(_on_fx_finished)
	# 预览自身的 impact 处理在 _ready 已连，契约在实例化后追加：预览先播、契约后记。
	stage.impact_presented.connect(_on_impact_presented)
	stage.presentation_finished.connect(_on_presentation_finished)


## 最后一帧触发粒子时，图集结束不能直接销毁整棵节点。
func _last_frame_particles() -> void:
	_select_skill("demo_sword_slash")
	var atlas: Dictionary = preview._skill_fx.fx.duplicate()
	atlas.events = [{"type": "damage", "frame": atlas.frame_count - 1}]
	atlas.density = 8
	var player: Node = preview._fx_player
	var sprite: AnimatedSprite2D = player.play_at(Vector2(100, 100), atlas)
	sprite.frame = atlas.frame_count - 1
	await sprite.animation_finished
	_expect(player.active_count() == 1 and sprite.self_modulate.a == 0.0, "图集结束后仍需保留末帧粒子")
	var particles := sprite.get_child(-1) as CPUParticles2D
	_expect(is_instance_valid(particles) and not particles.is_queued_for_deletion(), "末帧粒子不能被截断")
	var result := {"finished": false}
	particles.finished.connect(func(): result.finished = true)
	await player.fx_finished
	await process_frame
	_expect(result.finished and player.active_count() == 0, "粒子应自然消散后回收特效")


## C. 火柱完整演出：选择后走 _start_battle 全流程，验证收场前等待链路：
## 末帧播放期间舞台仍在演出且目标锚点有效，特效自然播完先于 presentation_finished。
func _flame_pillar_full_battle() -> void:
	var expected: Dictionary = EXPECTED_SKILLS["demo_flame_pillar"]
	var frames := int(expected["frames"])
	var impacts_before := impact_records.size()
	var finished_before := finished_records.size()
	var marks_before := finish_marks.size()
	_select_skill("demo_flame_pillar")
	_battle_running = true
	_tail_samples.clear()
	_watch_flame_tail(frames)
	var check_order := func(_event: Dictionary):
		_expect(preview._fx_player.active_count() == 0, "下一角色起手时上一击的特效必须已经清空")
		_expect(finished_records.size() - finished_before == impact_records.size() - impacts_before,
			"上一击必须自然结束后才能安排下一次出手")
	stage.strike_scheduled.connect(check_order)
	await preview._start_battle()
	stage.strike_scheduled.disconnect(check_order)
	_battle_running = false
	var flame_impacts: Array = impact_records.slice(impacts_before)
	_expect(flame_impacts.size() >= 2, "完整演出应至少呈现 2 次命中（实际 %d）" % flame_impacts.size())
	for record in flame_impacts:
		_expect(bool(record["spawned"]), "火柱命中应生成特效（目标 %s）" % record["target"])
		_expect(bool(record["position_ok"]), "火柱命中应锚定目标（目标 %s）" % record["target"])
		_expect(bool(record["foot_ok"]), "火柱特效应落在目标脚底（独立投影，偏差 %.2f px，目标 %s）" % [float(record["foot_delta"]), record["target"]])
		_expect(bool(record["scale_ok"]), "火柱特效尺寸应为可见屏高/64（期望 %.3f，实际 %.3f，目标 %s）" % [float(record["scale_expected"]), float(record["scale_actual"]), record["target"]])
		_expect(bool(record["scale_uniform"]), "火柱特效缩放应等比（目标 %s）" % record["target"])
		_expect(bool(record["offset_ok"]), "火柱 sprite 应按 -pivot 对位（目标 %s）" % record["target"])
		_expect(bool(record["alive_mid"]), "火柱应在 0.4s 采样点仍存活（目标 %s）" % record["target"])
		_expect(int(record["frame_mid"]) > int(record["frame_at_hit"]), "火柱实际帧应推进（%d → %d）" % [int(record["frame_at_hit"]), int(record["frame_mid"])])
	var flame_finishes: Array = finished_records.slice(finished_before)
	_expect(flame_finishes.size() == flame_impacts.size(), "每个火柱都应自然播完（完成 %d / 命中 %d）" % [flame_finishes.size(), flame_impacts.size()])
	for entry in flame_finishes:
		_expect(int(entry["final_frame"]) == frames - 1, "火柱应播到末帧 %d（实际 %d）" % [frames - 1, int(entry["final_frame"])])
		_expect(bool(entry["stage_presenting"]), "火柱自然播完应发生在舞台拆台之前（目标 %s）" % entry["target"])
	# 尾帧证据：接近末帧时舞台仍在演出、目标锚点有效、sprite 仍锚定目标。
	_expect(_tail_samples.size() >= 2, "末帧监视应至少采样 2 次（实际 %d）" % _tail_samples.size())
	for sample in _tail_samples:
		_expect(bool(sample["presenting"]), "火柱接近末帧时舞台应仍在演出（目标 %s）" % sample["target"])
		_expect(bool(sample["anchor_valid"]), "火柱接近末帧时目标锚点应有效（目标 %s）" % sample["target"])
		_expect(bool(sample["anchored"]), "火柱接近末帧时仍应锚定目标（目标 %s）" % sample["target"])
		_expect(bool(sample["foot_ok"]), "火柱接近末帧时特效仍应落在目标脚底（独立投影，目标 %s）" % sample["target"])
		_expect(bool(sample["scale_ok"]), "火柱接近末帧时特效仍应等比可见屏高/64（独立投影，目标 %s）" % sample["target"])
	# 收场时序：presentation_finished 一次、正常收场，特效已清零，且晚于所有自然播完。
	var flame_marks: Array = finish_marks.slice(marks_before)
	if _expect(flame_marks.size() == 1, "火柱演出应恰收场一次（实际 %d）" % flame_marks.size()) \
			and _expect(not bool(flame_marks[0]["skipped"]), "火柱演出应正常收场（非跳过）"):
		var mark: Dictionary = flame_marks[0]
		_expect(int(mark["active"]) == 0, "presentation_finished 时特效应已清零（实际 %d）" % int(mark["active"]))
		var max_finish_seq := -1
		for entry in flame_finishes:
			max_finish_seq = maxi(max_finish_seq, int(entry["seq"]))
		_expect(max_finish_seq >= 0 and max_finish_seq < int(mark["seq"]),
			"火柱自然播完应先于 presentation_finished（finish seq %d vs mark seq %d）" % [max_finish_seq, int(mark["seq"])])
	_expect(preview._fx_player.active_count() == 0, "演出结束后活动特效应清零（实际 %d）" % preview._fx_player.active_count())


## C2. 出手间等待中跳过：等待窗口（preview._fx_waiting）内 request_skip →
## 特效立即清空、演出快速收场（presentation_finished 标记 skipped）、无残留。
func _flame_pillar_skip_during_wait() -> void:
	var marks_before := finish_marks.size()
	var player: Node = preview._fx_player
	_select_skill("demo_flame_pillar")
	# 不 await 完整演出：战斗后台推进，契约在等待窗口内注入跳过。
	preview._start_battle()
	var wait_deadline := Time.get_ticks_msec() + 20000
	while not preview._fx_waiting and Time.get_ticks_msec() < wait_deadline:
		await process_frame
	if _expect(preview._fx_waiting, "应进入出手间等待窗口（20s 内未进入）"):
		_expect(player.active_count() > 0, "等待窗口内应有活动特效（实际 %d）" % player.active_count())
		stage.request_skip()
	var end_deadline := Time.get_ticks_msec() + 8000
	while preview.stage.is_presenting() and Time.get_ticks_msec() < end_deadline:
		await process_frame
	_expect(not preview.stage.is_presenting(), "跳过后演出应收场（8s 内未结束）")
	var skip_marks: Array = finish_marks.slice(marks_before)
	if _expect(skip_marks.size() == 1, "跳过演出应恰收场一次（实际 %d）" % skip_marks.size()) \
			and _expect(bool(skip_marks[0]["skipped"]), "跳过收场应标记 skipped"):
		_expect(int(skip_marks[0]["active"]) == 0, "跳过收场瞬间特效应已清零（实际 %d）" % int(skip_marks[0]["active"]))
	_expect(player.active_count() == 0, "跳过收场后活动特效应清零（实际 %d）" % player.active_count())


## D. 其余五技能函数驱动：合成命中 → 帧推进 → 自然播完自回收。
func _run_function_driven_skill(skill_id: String) -> void:
	var expected: Dictionary = EXPECTED_SKILLS[skill_id]
	var frames := int(expected["frames"])
	var fps := float(expected["fps"])
	_select_skill(skill_id)
	var attacker: Dictionary = preview._team_units(&"player")[0]
	var defender: Dictionary = preview._team_units(&"enemy")[0]
	stage.impact_presented.emit(ATTACK_EVENT_SCRIPT.make_impact(attacker, defender, true, 1, 5, 4))
	await create_timer(0.4).timeout
	var record: Dictionary = impact_records.back()
	if not _expect(bool(record["spawned"]), "%s 合成命中应生成特效" % skill_id):
		return
	_expect(bool(record["position_ok"]), "%s 应锚定目标" % skill_id)
	_expect(bool(record["foot_ok"]), "%s 特效应落在目标脚底（独立投影，偏差 %.2f px）" % [skill_id, float(record["foot_delta"])])
	_expect(bool(record["scale_ok"]), "%s 特效尺寸应为可见屏高/64（期望 %.3f，实际 %.3f）" % [skill_id, float(record["scale_expected"]), float(record["scale_actual"])])
	_expect(bool(record["scale_uniform"]), "%s 特效缩放应等比" % skill_id)
	_expect(bool(record["offset_ok"]), "%s sprite 应按 -pivot 对位" % skill_id)
	_expect(bool(record["alive_mid"]) and int(record["frame_mid"]) > 0, "%s 0.4s 采样点应存活且帧已推进（帧 %d）" % [skill_id, int(record["frame_mid"])])
	# 剑击附带相机重锚验证：等待期间移动相机，特效应重新锚定目标。
	if skill_id == "demo_sword_slash":
		var sprite: Node2D = record["sprite"]
		var rig: Node3D = stage.get_node("StageCameraRig")
		var original: Vector3 = rig.global_position
		rig.global_position = original + Vector3(1.5, 0.0, 1.5)
		await create_timer(0.1).timeout
		if is_instance_valid(sprite):
			var new_anchor: Vector2 = stage.unit_anchor_screen(StringName(record["target"]))
			_expect(new_anchor.x >= 0.0 and absf(sprite.position.distance_to(new_anchor)) < 0.01, "相机移动后特效应重新锚定目标")
			rig.global_position = original
			await create_timer(0.05).timeout
		else:
			_expect(false, "剑击特效应在相机移动验证时仍存活")
	var sprite = record["sprite"]
	var deadline := Time.get_ticks_msec() + int((frames / fps + 2.5) * 1000.0)
	while is_instance_valid(sprite) and Time.get_ticks_msec() < deadline:
		await create_timer(0.05).timeout
	_expect(not is_instance_valid(sprite), "%s 应自然播完并自回收（超时未回收）" % skill_id)
	var finish_entry := {}
	for entry in finished_records:
		if StringName(entry["target"]) == StringName(record["target"]):
			finish_entry = entry
	if _expect(not finish_entry.is_empty(), "%s 应收到 fx_finished" % skill_id):
		_expect(int(finish_entry["final_frame"]) == frames - 1, "%s 应播到末帧 %d（实际 %d）" % [skill_id, frames - 1, int(finish_entry["final_frame"])])
	_expect(preview._fx_player.active_count() == 0, "%s 播完后活动特效应清零" % skill_id)


## F. 独立脚底投影与等比尺寸（外部基准，不用生产锚点/高度 API 自证）：
## 用舞台相机直接投影目标精灵脚点/可见头顶：初帧 pivot 落脚底、scale=可见
## 屏高/64；相机平移后脚底跟随、相机缩放后等比、角色节点缩放 ×1.5 后等比；
## 恢复基准后仍对位；末帧仍脚底锚定且等比，随后自然播完自回收。
func _independent_anchor_scale_checks() -> void:
	_select_skill("demo_heal")
	var attacker: Dictionary = preview._team_units(&"player")[0]
	var defender: Dictionary = preview._team_units(&"enemy")[0]
	var target_id := StringName(defender[&"id"])
	var impacts_before := impact_records.size()
	stage.impact_presented.emit(ATTACK_EVENT_SCRIPT.make_impact(attacker, defender, true, 1, 5, 4))
	await process_frame
	var record: Dictionary = {}
	for entry in impact_records.slice(impacts_before):
		if StringName(entry["target"]) == target_id:
			record = entry
	if not _expect(not record.is_empty() and bool(record.get("spawned", false)), "独立验证段：治疗辉光命中应生成特效"):
		return
	_expect(bool(record["foot_ok"]), "独立验证·初帧：特效 pivot 应落在目标脚底（偏差 %.2f px）" % float(record["foot_delta"]))
	_expect(bool(record["scale_ok"]), "独立验证·初帧：特效尺寸应为可见屏高/64（期望 %.3f，实际 %.3f）" % [float(record["scale_expected"]), float(record["scale_actual"])])
	_expect(bool(record["scale_uniform"]), "独立验证·初帧：特效缩放应等比（x=y）")
	var sprite: Node2D = record["sprite"]
	var unit_sprite: UnitSprite3D = stage._sprites.get(target_id)
	var rig: Node3D = stage.get_node("StageCameraRig")
	# F2 相机平移：脚点屏幕位置改变，特效逐帧重新锚定新脚底。
	var rig_original: Vector3 = rig.global_position
	rig.global_position = rig_original + Vector3(1.5, 0.0, 1.5)
	await create_timer(0.12).timeout
	_check_follow(sprite, target_id, "相机平移后")
	# F3 相机缩放：投影高度改变，特效应等比跟随（zoom 驱动 size→fov）。
	var camera: Camera3D = stage._camera
	var zoom_original: float = float(camera.get("zoom"))
	camera.set("zoom", zoom_original * 0.7)
	await create_timer(0.12).timeout
	_check_follow(sprite, target_id, "相机缩放后")
	camera.set("zoom", zoom_original)
	await create_timer(0.12).timeout
	# F4 角色节点缩放：可见高度 ×1.5，特效应等比跟随，随后恢复基准。
	var scale_original: Vector3 = unit_sprite.scale
	unit_sprite.scale = scale_original * Vector3(1.5, 1.5, 1.5)
	await create_timer(0.12).timeout
	_check_follow(sprite, target_id, "角色节点缩放后")
	unit_sprite.scale = scale_original
	rig.global_position = rig_original
	await create_timer(0.12).timeout
	_check_follow(sprite, target_id, "恢复基准后")
	# F5 末帧窗口：接近自然播完时仍脚底锚定且等比。
	var frames := int(EXPECTED_SKILLS["demo_heal"]["frames"])
	var deadline := Time.get_ticks_msec() + 4000
	while is_instance_valid(sprite) and int(sprite.frame) < frames - 3 and Time.get_ticks_msec() < deadline:
		await create_timer(0.05).timeout
	if _expect(is_instance_valid(sprite), "独立验证：治疗辉光应存活至末帧窗口（提前回收）"):
		_check_follow(sprite, target_id, "末帧")
	var finish_deadline := Time.get_ticks_msec() + 3000
	while is_instance_valid(sprite) and Time.get_ticks_msec() < finish_deadline:
		await create_timer(0.05).timeout
	_expect(not is_instance_valid(sprite), "独立验证：治疗辉光应自然播完并自回收")


## E. 默认无特效：回到未选状态，合成命中零影响。
func _default_no_fx_checks() -> void:
	preview._skill_selector.select(0)
	preview._on_skill_selected(0)
	var attacker: Dictionary = preview._team_units(&"player")[0]
	var defender: Dictionary = preview._team_units(&"enemy")[0]
	stage.impact_presented.emit(ATTACK_EVENT_SCRIPT.make_impact(attacker, defender, true, 1, 5, 4))
	await process_frame
	await process_frame
	_expect(preview._fx_player.active_count() == 0, "未选特效时命中不应生成特效（实际 %d）" % preview._fx_player.active_count())


func _teardown() -> void:
	if preview != null and is_instance_valid(preview):
		preview.queue_free()
	await process_frame
	await process_frame


## 预览自身的 impact 处理器先执行（生成 sprite），契约随后记录同一帧状态。
func _on_impact_presented(impact: Dictionary) -> void:
	var target_id := StringName(impact.get(&"target_id", &""))
	var record := {"target": target_id, "sprite": null, "spawned": false, "position_ok": false, "foot_ok": false, "foot_delta": -1.0, "scale_expected": -1.0, "scale_actual": -1.0, "scale_ok": false, "scale_uniform": false, "offset_ok": false, "alive_mid": false, "frame_at_hit": -1, "frame_mid": -1}
	var anchor: Vector2 = stage.unit_anchor_screen(target_id)
	var player = preview._fx_player
	if player != null:
		for raw in player.active_sprites():
			if StringName(raw.get_meta(&"target_id", &"")) == target_id:
				record["sprite"] = raw
	if record["sprite"] != null:
		var sprite: Node2D = record["sprite"]
		record["spawned"] = true
		record["frame_at_hit"] = int(sprite.frame)
		record["position_ok"] = absf(sprite.position.distance_to(anchor)) < 0.01
		var pivot: Vector2i = preview._skill_fx.fx.get("pivot", Vector2i.ZERO)
		record["offset_ok"] = sprite.offset == -Vector2(pivot)
		# 独立外部基准：相机直接投影脚点/可见头顶——不调用 unit_anchor_screen
		# 或生产高度 API，避免同一实现自证（position_ok 只作舞台 API 一致性参考）。
		var expected: Dictionary = _independent_expected(target_id)
		if not expected.is_empty():
			record["foot_delta"] = absf(sprite.position.distance_to(expected["foot"]))
			record["foot_ok"] = float(record["foot_delta"]) < 2.0
			var height := float(expected["height"])
			record["scale_expected"] = height / 64.0 if height > 0.0 else 1.0
			record["scale_actual"] = sprite.scale.x
			record["scale_ok"] = absf(float(record["scale_actual"]) - float(record["scale_expected"])) <= maxf(0.01, float(record["scale_expected"]) * 0.05)
			record["scale_uniform"] = absf(sprite.scale.x - sprite.scale.y) < 0.001
	impact_records.append(record)
	_sample_mid_play(record, 0.4)


## 独立期望值：用舞台相机直接投影目标精灵脚点（节点原点=地面锚定处）与
## 可见头顶（立绘首行不透明像素的世界高度×节点缩放），返回屏幕脚点/头顶/
## 可见屏高。返回空字典 = 无法独立投影（缺精灵/立绘/相机）。
func _independent_expected(target_id: StringName) -> Dictionary:
	var unit_sprite: UnitSprite3D = stage._sprites.get(target_id)
	if unit_sprite == null or not is_instance_valid(unit_sprite):
		return {}
	var camera: Camera3D = stage._camera
	if camera == null or not is_instance_valid(camera) or not camera.is_inside_tree():
		return {}
	var foot_world: Vector3 = unit_sprite.global_position
	var top_local: float = _independent_visible_top_local(unit_sprite)
	if top_local < 0.0:
		return {}
	var head_world: Vector3 = foot_world + Vector3(0.0, top_local * unit_sprite.scale.y, 0.0)
	if camera.is_position_behind(foot_world) or camera.is_position_behind(head_world):
		return {}
	var foot_screen: Vector2 = camera.unproject_position(foot_world)
	var head_screen: Vector2 = camera.unproject_position(head_world)
	return {"foot": foot_screen, "head": head_screen, "height": absf(head_screen.y - foot_screen.y)}


## 独立可见头顶：扫描立绘首行含不透明像素的行（a8>13，与生产可见语义同
## 阈值），换算为节点本地世界高度（含 portrait.position.y 与 pixel_size）。
## 兼容普通纹理与 AtlasTexture region。
func _independent_visible_top_local(unit_sprite: UnitSprite3D) -> float:
	var portrait: Sprite3D = unit_sprite.portrait
	if portrait == null or portrait.texture == null:
		return -1.0
	var tex: Texture2D = portrait.texture
	var image: Image = null
	var region: Rect2i = Rect2i(Vector2i.ZERO, Vector2i(tex.get_width(), tex.get_height()))
	if tex is AtlasTexture:
		var atlas_tex: AtlasTexture = tex as AtlasTexture
		if atlas_tex.atlas == null:
			return -1.0
		image = atlas_tex.atlas.get_image()
		region = Rect2i(atlas_tex.region)
	else:
		image = tex.get_image()
	if image == null or region.size.x <= 0 or region.size.y <= 0:
		return -1.0
	var tex_h: int = tex.get_height()
	for y: int in range(region.position.y, region.end.y):
		var x: int = region.position.x
		while x < region.end.x:
			if image.get_pixel(x, y).a8 > 13:
				var local_y: float = float(y - region.position.y)
				return portrait.position.y + (tex_h * 0.5 - local_y) * portrait.pixel_size
			x += 2
	return -1.0


## 扰动后的复核（相机平移/缩放、角色缩放、恢复、末帧共用）：
## 特效当前位置=独立投影脚点（±2px）、缩放=可见屏高/64（±5% 且 x=y 等比）。
func _check_follow(sprite: Node2D, target_id: StringName, label: String) -> void:
	if not is_instance_valid(sprite):
		_expect(false, "独立验证·%s：特效应仍存活" % label)
		return
	var expected: Dictionary = _independent_expected(target_id)
	if not _expect(not expected.is_empty(), "独立验证·%s：应能独立投影目标脚点/头顶" % label):
		return
	var foot_delta: float = absf(sprite.position.distance_to(expected["foot"]))
	_expect(foot_delta < 2.0, "独立验证·%s：特效应锚定目标脚底（偏差 %.2f px）" % [label, foot_delta])
	var height := float(expected["height"])
	var expected_scale := height / 64.0 if height > 0.0 else 1.0
	var actual_scale: float = sprite.scale.x
	_expect(absf(actual_scale - expected_scale) <= maxf(0.01, expected_scale * 0.05),
		"独立验证·%s：特效尺寸应为可见屏高/64 %.3f（实际 %.3f）" % [label, expected_scale, actual_scale])
	_expect(absf(sprite.scale.x - sprite.scale.y) < 0.001, "独立验证·%s：特效缩放应等比（x=y）" % label)


## 0.4s 后复查存活与实际帧推进（函数驱动段之前等待期采样）。
func _sample_mid_play(record: Dictionary, delay: float) -> void:
	await create_timer(delay).timeout
	if is_instance_valid(record["sprite"]):
		record["alive_mid"] = true
		record["frame_mid"] = int((record["sprite"] as Node2D).frame)


## 火柱尾帧监视（收场前等待链路证据，随演出后台运行）：
## sprite 进入末 TAIL_MARGIN 帧时采样舞台演出状态 / 目标锚点 / 锚定。
func _watch_flame_tail(frames: int) -> void:
	var watched: Array = []
	while _battle_running and is_instance_valid(preview) and preview.is_inside_tree():
		var player: Node = preview._fx_player
		if player != null and is_instance_valid(player):
			for raw in player.active_sprites():
				var sprite: Node2D = raw
				if int(sprite.frame) < frames - TAIL_MARGIN or watched.has(sprite):
					continue
				watched.append(sprite)
				var target_id := StringName(sprite.get_meta(&"target_id", &""))
				var anchor: Vector2 = stage.unit_anchor_screen(target_id)
				# 独立投影基准：末帧期间脚底对位 + 等比尺寸仍成立。
				var expected: Dictionary = _independent_expected(target_id)
				var foot_ok := false
				var scale_ok := false
				if not expected.is_empty():
					foot_ok = absf(sprite.position.distance_to(expected["foot"])) < 2.0
					var height := float(expected["height"])
					var expected_scale := height / 64.0 if height > 0.0 else 1.0
					scale_ok = absf(sprite.scale.x - expected_scale) <= maxf(0.01, expected_scale * 0.05)
				_tail_samples.append({
					"target": target_id,
					"presenting": stage.is_presenting(),
					"anchor_valid": anchor.x >= 0.0,
					"anchored": anchor.x >= 0.0 and absf(sprite.position.distance_to(anchor)) < 0.01,
					"foot_ok": foot_ok,
					"scale_ok": scale_ok,
				})
		await process_frame


func _on_fx_finished(sprite: Node2D) -> void:
	finished_records.append({
		"target": StringName(sprite.get_meta(&"target_id", &"")),
		"final_frame": int(sprite.frame),
		"seq": _event_seq,
		"stage_presenting": stage.is_presenting(),
	})
	_event_seq += 1


## 每次收场记录（skipped + 时序 + 收场瞬间活动特效数）——
## 收场前等待的时序回归证据：正常收场应已清零，且晚于所有自然播完。
func _on_presentation_finished(_event: Dictionary, skipped: bool) -> void:
	var active := -1
	if preview._fx_player != null and is_instance_valid(preview._fx_player):
		active = preview._fx_player.active_count()
	finish_marks.append({"skipped": skipped, "active": active, "seq": _event_seq})
	_event_seq += 1


func _select_skill(skill_id: String) -> void:
	var selector: OptionButton = preview._skill_selector
	for i in selector.item_count:
		var meta = selector.get_item_metadata(i)
		if meta is Dictionary and String(meta.get("id", "")) == skill_id:
			selector.select(i)
			preview._on_skill_selected(i)
			return
	_expect(false, "选择器应包含技能 %s" % skill_id)


func _expect(condition: bool, message: String) -> bool:
	_checks += 1
	if not condition:
		_failures.append(message)
		print("[FX-REAL][FAIL] %s" % message)
	return condition


func _finish() -> void:
	if _failures.is_empty():
		print("IMMERSIVE_STAGE_FX_REAL_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		print("IMMERSIVE_STAGE_FX_REAL_CONTRACT_FAIL checks=%d failures=%d" % [_checks, _failures.size()])
		for failure in _failures:
			print("  - %s" % failure)
		quit(1)
