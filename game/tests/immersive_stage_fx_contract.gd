## tests/immersive_stage_fx_contract.gd — 独立沉浸舞台预览·技能命中特效契约
##
## 覆盖：
##   A. 纯适配器（scripts/studio/pixel_effect_library.gd，零场景依赖）：
##      缺库 / 坏 JSON → 结构化错误；内置库（archive_paths 定位）加载兼容不依赖技能数量；
##      夹具库技能列表（含草稿、坏素材、非 skill/effect 干扰条目）；
##      build_atlas 全字段校验（版本/帧边/帧数/列/fps/pivot 边界、声明 atlas 边与面积上限、
##      base64 缺失、PNG 魔数、解码尺寸严格匹配）；合法图集的帧元数据与纹理尺寸。
##   B. 真独立场景（scenes/ImmersiveStagePreview.tscn 实例化 + 夹具库注入）：
##      选择器含「无特效」+夹具技能；默认无特效开战零影响（无播放器、无特效层、演出正常）；
##      选技能开战：每个命中 impact 恰生成一次对准目标锚点的特效（pivot 对位）、按 fps 推帧、
##      命中后不早消失；演出结束/跳过后全量回收；可重复开战重复播放；
##      坏素材/草稿技能回退无特效不崩；演出中途销毁预览完成释放且悬空回调安全。
## 契约跑法：python3 tools/run_contracts.py --test immersive_stage_fx --out <dir>
## 注意：SceneTree 契约下 autoload 标识符不可用；真实内置库未导入 effect/skill 时
## 本契约不依赖其内容（真实库验收由 Lead 走本契约 + 预览场景入口复核）。
extends SceneTree

const PixelFxLibrary = preload("res://scripts/studio/pixel_effect_library.gd")

const FIXTURE_DIR := "user://pixel_fx_fixture"
const FIXTURE_LIBRARY := FIXTURE_DIR + "/library.json"
const BROKEN_JSON_PATH := FIXTURE_DIR + "/library_bad.json"
const MISSING_LIBRARY_PATH := "res://tests/fixtures/no_such_library.json"

const VALID_SKILL_ID := "demo_fixture_slash"
const DRAFT_SKILL_ID := "demo_draft"
const BROKEN_SKILL_ID := "demo_broken"
const VALID_EFFECT_ID := "fx_fixture_slash"
const BROKEN_EFFECT_ID := "fx_fixture_broken"

## 夹具图集：16x16 帧 × 4 列 × 8 帧 → 64x32，fps 10（0.8s 动画），pivot 帧中心。
const FIXTURE_FRAME := 16
const FIXTURE_COLUMNS := 4
const FIXTURE_FRAMES := 8
const FIXTURE_FPS := 10

var failures := 0

var preview: SubViewportContainer
var stage: ImmersiveStage
var _valid_index := -1
var _draft_index := -1
var _broken_index := -1

## 每场战斗的采样（impact 处理协程里抓现场 + 0.25s 后复查，验证不早消失/帧推进）。
var impacts_seen: Array = []
var finished: Array = []
var fx_records: Array = []
var _skip_on_first_impact := false


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	if not condition:
		failures += 1
		push_error("IMMERSIVE_STAGE_FX_FAIL: " + message)
		assert(condition, message)


func _run() -> void:
	await _run_adapter_checks()
	await _run_scene_checks()
	if failures == 0:
		print("IMMERSIVE_STAGE_FX_CONTRACT_OK")
	else:
		push_error("IMMERSIVE_STAGE_FX_FAIL: 共 %d 项断言未过" % failures)
	quit(0 if failures == 0 else 1)


# ============================================================
# A. 纯适配器（PixelEffectLibrary）
# ============================================================

func _run_adapter_checks() -> void:
	# 缺库：结构化错误，不抛异常。
	var missing := PixelFxLibrary.load_skills(MISSING_LIBRARY_PATH)
	_expect(not bool(missing.get("ok", true)) and String(missing.get("error", "")).length() > 0,
		"缺库应返回结构化错误（实际 %s）" % str(missing))

	# 坏 JSON。
	_write_text(BROKEN_JSON_PATH, "this is not json {{{")
	var malformed := PixelFxLibrary.load_skills(BROKEN_JSON_PATH)
	_expect(not bool(malformed.get("ok", true)), "坏 JSON 应返回结构化错误")

	# 真实内置库：只断言结构合法，不依赖技能数量（导入前后都应通过）。
	var builtin := PixelFxLibrary.load_skills("")
	if bool(builtin.get("ok", false)):
		for skill in builtin.get("skills", []):
			_expect(skill.has("id") and skill.has("name") and skill.has("effectId"),
				"内置库技能条目应含 id/name/effectId（实际 %s）" % str(skill))
	else:
		# 工程独立分发（无 game-archive）时允许缺库，但必须给出错误原因。
		_expect(String(builtin.get("error", "")).length() > 0, "内置库不可用时应给出原因")

	# 夹具库：合法技能 + 草稿 + 坏素材 + 非 skill/effect 干扰条目。
	_write_fixture_library()
	var loaded := PixelFxLibrary.load_skills(FIXTURE_LIBRARY)
	_expect(bool(loaded.get("ok", false)), "夹具库应加载成功：%s" % str(loaded.get("error", "")))
	var skills: Array = loaded.get("skills", [])
	_expect(skills.size() == 3, "夹具库应识别 3 个技能（实际 %d）" % skills.size())
	var effects: Dictionary = loaded.get("effects", {})
	_expect(effects.has(VALID_EFFECT_ID) and effects.has(BROKEN_EFFECT_ID),
		"夹具库应按 id 索引 effect 描述符")

	var valid_skill := {}
	var draft_skill := {}
	for skill in skills:
		match String(skill.get("id", "")):
			VALID_SKILL_ID: valid_skill = skill
			DRAFT_SKILL_ID: draft_skill = skill
	_expect(not PixelFxLibrary.resolve_effect(valid_skill, effects).is_empty(),
		"合法技能应解析出 effect 描述符")
	_expect(PixelFxLibrary.resolve_effect(draft_skill, effects).is_empty(),
		"草稿技能（无 effectId）应解析为空（无特效）")
	_expect(PixelFxLibrary.resolve_effect({"id": "x", "effectId": "nope"}, effects).is_empty(),
		"effectId 指向不存在的 effect 应解析为空")

	# build_atlas：合法输入。
	var fx := PixelFxLibrary.build_atlas(effects[VALID_EFFECT_ID])
	_expect(bool(fx.get("ok", false)), "合法夹具应通过校验：%s" % str(fx.get("error", "")))
	if bool(fx.get("ok", false)):
		var texture: Texture2D = fx.get("texture")
		_expect(texture != null and texture.get_width() == 64 and texture.get_height() == 32,
			"图集纹理应为 64x32（实际 %s）" % str(texture.get_size() if texture else null))
		_expect(int(fx.get("frame_width", 0)) == FIXTURE_FRAME
			and int(fx.get("frame_height", 0)) == FIXTURE_FRAME,
			"帧尺寸应为 %dx%d" % [FIXTURE_FRAME, FIXTURE_FRAME])
		_expect(int(fx.get("columns", 0)) == FIXTURE_COLUMNS
			and int(fx.get("frame_count", 0)) == FIXTURE_FRAMES,
			"列数/帧数应为 %d/%d" % [FIXTURE_COLUMNS, FIXTURE_FRAMES])
		_expect(is_equal_approx(float(fx.get("fps", 0.0)), float(FIXTURE_FPS)), "fps 应为 %d" % FIXTURE_FPS)
		_expect(fx.get("pivot", Vector2i.ZERO) == Vector2i(8, 8), "pivot 应为 (8,8)")

	# build_atlas：逐字段拒绝（每个分支一条，附实际 error 便于定位）。
	_atlas_error({}, "空描述符")
	_atlas_error(_fixture_effect({"version": 2}), "版本不支持")
	_atlas_error(_fixture_effect({"frameWidth": 0}), "frameWidth=0")
	_atlas_error(_fixture_effect({"frameWidth": 513}), "frameWidth=513 超帧边上限")
	_atlas_error(_fixture_effect({"frameHeight": 0}), "frameHeight=0")
	_atlas_error(_fixture_effect({"frameWidth": 16.5}), "frameWidth 非整数")
	_atlas_error(_fixture_effect({"frameCount": 0}), "frameCount=0")
	_atlas_error(_fixture_effect({"frameCount": 241}), "frameCount=241 超帧数上限")
	_atlas_error(_fixture_effect({"columns": 0}), "columns=0")
	_atlas_error(_fixture_effect({"frameCount": 4, "columns": 5}), "columns>frameCount")
	_atlas_error(_fixture_effect({"fps": 0.5}), "fps=0.5 低于下限")
	_atlas_error(_fixture_effect({"fps": 61}), "fps=61 超上限")
	_atlas_error(_fixture_effect({"fps": "10"}), "fps 非数值")
	_atlas_error(_fixture_effect({"pivotX": -1}), "pivotX=-1")
	_atlas_error(_fixture_effect({"pivotX": 17}), "pivotX 超帧宽")
	_atlas_error(_fixture_effect({"pivotY": -1}), "pivotY=-1")
	_atlas_error(_fixture_effect({"pngBase64": ""}), "pngBase64 缺失")
	_atlas_error(_fixture_effect({"pngBase64": Marshalls.raw_to_base64("NOTAPNG12345678".to_utf8_buffer())}),
		"非 PNG 魔数")
	_atlas_error(_fixture_effect({"pngBase64": _tiny_png_b64()}),
		"IHDR 尺寸与声明图集不符（8x8 vs 64x32）")
	_atlas_error(_fixture_effect({"columns": 3}), "IHDR 宽与声明布局不符（48 vs 64）")
	_atlas_error(_fixture_effect({
		"pngBase64": Marshalls.raw_to_base64(PackedByteArray(
			[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]
		))
	}), "仅 PNG 魔数、不足 IHDR 块")
	_atlas_error(_fixture_effect({"pngBase64": "A".repeat(16777217)}),
		"base64 超长拒绝")
	# 声明 atlas 上限：边 > 4096（512*9）先于解码拒绝。
	_atlas_error(_fixture_effect({"frameWidth": 512, "columns": 9, "frameCount": 9, "pngBase64": _tiny_png_b64()}),
		"声明 atlas 边超限（4608 > 4096）")
	# 声明 atlas 上限：面积 > 8388608（4096x2560）先于解码拒绝。
	_atlas_error(_fixture_effect({"frameWidth": 512, "frameHeight": 512, "columns": 8, "frameCount": 40, "pngBase64": _tiny_png_b64()}),
		"声明 atlas 面积超限（10485760 > 8388608）")


func _atlas_error(effect: Dictionary, label: String) -> void:
	var built := PixelFxLibrary.build_atlas(effect)
	_expect(not bool(built.get("ok", true)),
		"%s 应被拒绝（实际 error=%s）" % [label, str(built.get("error", ""))])


# ============================================================
# B. 真独立场景（ImmersiveStagePreview + 夹具库）
# ============================================================

func _run_scene_checks() -> void:
	preview = load("res://scenes/ImmersiveStagePreview.tscn").instantiate()
	preview.effect_library_path = FIXTURE_LIBRARY
	root.add_child(preview)
	await process_frame
	await process_frame
	stage = preview.stage

	# ① 选择器：无特效 + 3 个夹具技能，默认未选。
	var selector := preview.find_child("SkillEffectSelector", true, false) as OptionButton
	_expect(selector != null, "预览工具栏应提供技能命中特效选择器")
	if selector == null:
		return
	_expect(selector.item_count == 4, "选择器应含「无特效」+3 技能（实际 %d）" % selector.item_count)
	_expect(selector.get_item_text(0) == "无特效", "首项应为无特效（实际 %s）" % selector.get_item_text(0))
	for index in selector.item_count:
		var meta = selector.get_item_metadata(index)
		if not (meta is Dictionary):
			continue
		match String(meta.get("id", "")):
			VALID_SKILL_ID: _valid_index = index
			DRAFT_SKILL_ID: _draft_index = index
			BROKEN_SKILL_ID: _broken_index = index
	_expect(_valid_index > 0 and _draft_index > 0 and _broken_index > 0, "三个夹具技能都应可选")
	_expect(preview._skill_fx.is_empty(), "默认应为无特效")
	# 测试侧 impact 监听在预览自身连接之后注册 → 每次命中先由预览生成特效再采样。
	stage.impact_presented.connect(_on_test_impact)
	stage.presentation_finished.connect(_on_test_finished)

	# ② 未选技能：原演出零影响。
	await _run_battle_and_assert_clean(true)

	# ③ 选合法技能开战：命中出现动画。
	selector.select(_valid_index)
	selector.item_selected.emit(_valid_index)
	_expect(not preview._skill_fx.is_empty() and int(preview._skill_fx.fx.get("frame_count", 0)) == FIXTURE_FRAMES,
		"选中合法技能应解析出图集（实际 %s）" % str(preview._skill_fx))
	await _run_battle_and_assert_fx()

	# ④ 重复开战：可重复播放。
	await _run_battle_and_assert_fx()

	# ⑤ 跳过：立即收尾并全量回收。
	await _run_skip_battle()

	# ⑥ 异常回退：坏素材/草稿 → 无特效、演出照常。
	selector.select(_broken_index)
	selector.item_selected.emit(_broken_index)
	_expect(preview._skill_fx.is_empty(), "坏素材技能应回退为无特效")
	await _run_battle_and_assert_clean(false)
	selector.select(_draft_index)
	selector.item_selected.emit(_draft_index)
	_expect(preview._skill_fx.is_empty(), "草稿技能应回退为无特效")

	# ⑦ 演出中销毁预览：退出清理且悬空回调安全（内部已释放并置空 preview）。
	await _run_exit_mid_presentation()


## 命中帧采样（预览自身的 handler 先执行 → 此刻特效已生成）：
## 记录 sprite 归属目标 / pivot 对位 / 起始帧，0.25s 后复查存活与帧推进。
func _on_test_impact(impact: Dictionary) -> void:
	impacts_seen.append(impact)
	if preview == null or not is_instance_valid(preview) or preview._skill_fx.is_empty():
		return
	var player = stage.get_node_or_null("StagePixelFxPlayer") if is_instance_valid(stage) else null
	var target_id := StringName(impact.get(&"target_id", &""))
	# pivot 对位约定：sprite.position == anchor、offset == -pivot（帧内 pivot 像素落在锚点上）。
	var anchor: Vector2 = stage.unit_anchor_screen(target_id)
	var record := {
		"target_id": target_id,
		"player": player,
		"spawned": false,
		"sprite": null,
		"expected_position": anchor,
		"frame_at_hit": -1,
		"alive_after": false,
		"frame_after": -1,
		"position_ok": false,
	}
	if player != null:
		for raw in player.active_sprites():
			if StringName(raw.get_meta(&"target_id", &"")) == target_id:
				record["sprite"] = raw
		if record["sprite"] != null:
			# 命中瞬间采样：被释放后的对象 Variant 会与 null 判等，先落布尔。
			record["spawned"] = true
			record["frame_at_hit"] = record["sprite"].frame
			record["position_ok"] = absf(
				(record["sprite"] as Node2D).position.distance_to(record["expected_position"])
			) < 0.01
	if _skip_on_first_impact and impacts_seen.size() == 1:
		stage.request_skip()
	await _wait_seconds(0.25)
	if is_instance_valid(record["sprite"]):
		record["alive_after"] = true
		record["frame_after"] = record["sprite"].frame
	fx_records.append(record)


func _on_test_finished(_event: Dictionary, skipped: bool) -> void:
	finished.append({"skipped": skipped})


## 无特效路径：演出正常完成、impact 齐全、零特效节点。
func _run_battle_and_assert_clean(require_no_player: bool) -> void:
	impacts_seen.clear()
	finished.clear()
	fx_records.clear()
	await preview._start_battle()
	await _wait_seconds(0.1)
	_expect(finished.size() == 1, "无特效路径演出应恰完成一次（实际 %d）" % finished.size())
	_expect(impacts_seen.size() == 2, "1v1 预览应呈现 2 次 impact（实际 %d）" % impacts_seen.size())
	_expect(fx_records.is_empty(), "无特效时不应播放命中动画")
	if require_no_player:
		_expect(stage.get_node_or_null("StagePixelFxPlayer") == null, "未选技能时不应创建特效播放器")
		_expect(stage.find_child("PixelFxLayer", true, false) == null, "未选技能时舞台不应挂特效层")
	else:
		var player = stage.get_node_or_null("StagePixelFxPlayer")
		_expect(player == null or player.active_count() == 0, "坏素材/草稿技能不应产生特效")


## 合法技能路径：逐命中断言生成/对位/帧推进/不早消失，结束后清理。
func _run_battle_and_assert_fx() -> void:
	impacts_seen.clear()
	finished.clear()
	fx_records.clear()
	await preview._start_battle()
	await _wait_seconds(0.35)
	_expect(finished.size() == 1, "选技能演出应恰完成一次（实际 %d）" % finished.size())
	_expect(impacts_seen.size() == 2 and bool(impacts_seen[0].get(&"hit", false)),
		"选技能不改变原出手序列（impact 数 %d）" % impacts_seen.size())
	_expect(fx_records.size() == 2, "每个命中 impact 应播放一次特效（实际 %d）" % fx_records.size())
	var target_ids := []
	for record in fx_records:
		target_ids.append(record["target_id"])
		_expect(record["player"] != null, "选中技能后应创建特效播放器")
		_expect(bool(record["spawned"]), "命中帧应生成对准 %s 的特效精灵" % record["target_id"])
		if not bool(record["spawned"]):
			continue
		_expect(bool(record["position_ok"]),
			"特效精灵应锚定目标锚点（期望 %s）" % str(record["expected_position"]))
		_expect(record["alive_after"], "特效在命中后 0.25s 不应过早消失（%s）" % record["target_id"])
		_expect(int(record["frame_after"]) > int(record["frame_at_hit"]),
			"特效帧应按 fps 推进（%d→%d）" % [int(record["frame_at_hit"]), int(record["frame_after"])])
		_expect(int(record["frame_after"]) < FIXTURE_FRAMES, "帧推进不应越界（8 帧）")
	_expect(target_ids.has(&"enemy_0") and target_ids.has(&"player_0"),
		"特效应依次命中双方目标（实际 %s）" % str(target_ids))
	var player = stage.get_node_or_null("StagePixelFxPlayer")
	_expect(player == null or player.active_count() == 0, "演出结束后不应残留特效（实际 %d）" % (player.active_count() if player != null else 0))


## 跳过路径：首个命中后 request_skip → 立即收尾、skipped 标记、全量回收。
func _run_skip_battle() -> void:
	impacts_seen.clear()
	finished.clear()
	fx_records.clear()
	_skip_on_first_impact = true
	await preview._start_battle()
	_skip_on_first_impact = false
	await _wait_seconds(0.4)
	_expect(finished.size() == 1 and bool(finished[0]["skipped"]), "跳过应立即收尾并标记 skipped")
	_expect(not impacts_seen.is_empty(), "跳过场景应至少呈现一次命中")
	var player = stage.get_node_or_null("StagePixelFxPlayer")
	_expect(player == null or player.active_count() == 0, "跳过后特效应全部回收（实际 %d）" % (player.active_count() if player != null else 0))


## 退出路径：演出中途销毁预览（_exit_tree → 舞台 cancel/teardown），释放完成即可。
func _run_exit_mid_presentation() -> void:
	var selector := preview.find_child("SkillEffectSelector", true, false) as OptionButton
	selector.select(_valid_index)
	selector.item_selected.emit(_valid_index)
	impacts_seen.clear()
	# 不 await 完整演出（参考 immersive_stage 契约的销毁中演出模式）。
	preview._start_battle()
	var deadline := Time.get_ticks_msec() + 8000
	while impacts_seen.is_empty() and Time.get_ticks_msec() < deadline:
		await process_frame
	_expect(not impacts_seen.is_empty(), "退出场景应在释放前至少命中一次")
	preview.queue_free()
	await process_frame
	await process_frame
	await process_frame
	_expect(not is_instance_valid(preview), "演出中销毁预览应完成释放")
	# 兜底定时器/悬空采样协程在此窗口触发：不得触碰已释放实例（进程不崩即过）。
	await _wait_seconds(0.8)
	preview = null
	stage = null


# ============================================================
# 夹具构造
# ============================================================

func _fixture_effect(overrides: Dictionary = {}) -> Dictionary:
	var effect := {
		"version": 1,
		"frameWidth": FIXTURE_FRAME,
		"frameHeight": FIXTURE_FRAME,
		"columns": FIXTURE_COLUMNS,
		"frameCount": FIXTURE_FRAMES,
		"fps": FIXTURE_FPS,
		"pivotX": 8,
		"pivotY": 8,
		"pngBase64": _fixture_png_b64(),
	}
	for key in overrides.keys():
		effect[key] = overrides[key]
	return effect


## 64x32 逐帧纯色 PNG（4 列 × 2 行 × 16px）。
var _fixture_png_b64_cache := ""


func _fixture_png_b64() -> String:
	if _fixture_png_b64_cache.is_empty():
		var image := Image.create(64, 32, false, Image.FORMAT_RGBA8)
		for frame in FIXTURE_FRAMES:
			var color := Color8(40 + frame * 24, 90, 200, 255)
			for y in FIXTURE_FRAME:
				for x in FIXTURE_FRAME:
					image.set_pixel((frame % FIXTURE_COLUMNS) * FIXTURE_FRAME + x, (frame / FIXTURE_COLUMNS) * FIXTURE_FRAME + y, color)
		_fixture_png_b64_cache = Marshalls.raw_to_base64(image.save_png_to_buffer())
	return _fixture_png_b64_cache


func _tiny_png_b64() -> String:
	var image := Image.create(8, 8, false, Image.FORMAT_RGBA8)
	return Marshalls.raw_to_base64(image.save_png_to_buffer())


func _write_fixture_library() -> void:
	var library := {
		"version": 1,
		"assets": [
			{"id": VALID_SKILL_ID, "kind": "skill", "name": "演示·夹具斩", "effectId": VALID_EFFECT_ID},
			{"id": DRAFT_SKILL_ID, "kind": "skill", "name": "演示·草稿"},
			{"id": BROKEN_SKILL_ID, "kind": "skill", "name": "演示·坏素材", "effectId": BROKEN_EFFECT_ID},
			{"id": VALID_EFFECT_ID, "kind": "effect", "name": "夹具斩击", "effect": _fixture_effect()},
			{"id": BROKEN_EFFECT_ID, "kind": "effect", "name": "坏素材", "effect": _fixture_effect({"frameWidth": 600})},
			{"id": "noise_building", "kind": "building", "name": "干扰条目"},
		],
	}
	_write_text(FIXTURE_LIBRARY, JSON.stringify(library, "\t"))


func _write_text(path: String, text: String) -> void:
	DirAccess.make_dir_recursive_absolute(FIXTURE_DIR)
	var file := FileAccess.open(path, FileAccess.WRITE)
	if file != null:
		file.store_string(text)
		file.close()


func _wait_seconds(seconds: float) -> void:
	var deadline := Time.get_ticks_msec() + int(seconds * 1000.0)
	while Time.get_ticks_msec() < deadline:
		await process_frame
