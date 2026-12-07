## studio_presentation_scene_contract.gd — 呈现层真实 Battle.tscn 场景级契约
##
## 与 studio_unit_visual_contract.gd（单元级）互补：本文件全部断言都在真实
## Battle.tscn 场景装配（SceneArgs 注入 chapter → battle_ready）之后进行。
##
## 覆盖：
##   A. 自定义角色素材场景装配：chapter.user_assets + studio_asset_root →
##      battle._studio_frame_for → UnitSprite3D 注入（AtlasTexture 帧格 /
##      pixel_size 语义 / 帧底锚定；无 assetId 单位走内置立绘）。
##   B. 真实移动链路驱动自定义帧动画：移动期间 pose=run、run 帧序轮播推进、
##      移动结束回 idle 首帧。
##   C. 战前对话 Battle._ready 集成：对话先于开场演出（hold 期间 battle_ready
##      不发、encounter_started 不发）、emit_action 驱动 advance/choice 逐节点
##      推进、dialogue.skip 直通 finished；对话结束后 battle_ready 才到达。
##
## 恢复局（save_state 非空）不弹对话的 gate 在 battle.gd _ready
## （`not dialogue.is_empty() and _save_state.is_empty()`）单行可读，构造合法
## save_state 的场景级成本高，不在本契约展开。
##
## 运行：godot --headless --path . --script res://tests/studio_presentation_scene_contract.gd
extends SceneTree

const Sheet := preload("res://scripts/characters/free_character_sheet.gd")
const StudioDialogue := preload("res://scripts/studio/studio_dialogue.gd")

const TMP := "res://.tmp/studio_presentation_scene_tmp"
const OVERLAY_PATH := "res://scripts/battle/studio_dialogue_overlay.gd"

var _failures: Array = []
var _checks := 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(cond: bool, label: String) -> void:
	_checks += 1
	if not cond:
		_failures.append(label)


func _wait_until(predicate: Callable, timeout_msec: int = 12000) -> bool:
	var deadline := Time.get_ticks_msec() + timeout_msec
	while Time.get_ticks_msec() < deadline:
		if predicate.call():
			return true
		await process_frame
	return predicate.call()


func _run() -> void:
	_prepare_tmp()
	await _group_a_custom_asset_assembly()
	await _group_c_dialogue_integration()
	_cleanup_tmp()
	if _failures.is_empty():
		print("STUDIO_PRESENTATION_SCENE_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		push_error("STUDIO_PRESENTATION_SCENE_CONTRACT_FAIL checks=%d failures=%d" % [_checks, _failures.size()])
		for f in _failures:
			push_error("  - " + f)
		quit(1)


func _prepare_tmp() -> void:
	StudioBlobCache.remove_tree(TMP)
	DirAccess.make_dir_recursive_absolute(TMP)


func _cleanup_tmp() -> void:
	StudioBlobCache.remove_tree(TMP)


# ---------------------------------------------------------------------------
# 夹具
# ---------------------------------------------------------------------------

## 三帧精灵图 PNG（帧 0 红 / 帧 1 绿 / 帧 2 蓝，各 frame_w x frame_h）。
func _sheet_png(frame_w: int, frame_h: int, frames: int) -> PackedByteArray:
	var palette: Array[Color] = [
		Color(0.9, 0.1, 0.1, 1.0), Color(0.1, 0.9, 0.2, 1.0), Color(0.2, 0.3, 0.9, 1.0)]
	var img := Image.create(frame_w * frames, frame_h, false, Image.FORMAT_RGBA8)
	for f in frames:
		img.fill_rect(Rect2i(f * frame_w, 0, frame_w, frame_h), palette[f % palette.size()])
	return img.save_png_to_buffer()


## 写入 <TMP>/blobs/<sha前2>/<sha>，返回 sha256。
func _write_blob(bytes: PackedByteArray) -> String:
	var sha := StudioManifest.sha256_hex(bytes)
	var rel := "blobs/%s" % sha.substr(0, 2)
	var dir := DirAccess.open(TMP)
	dir.make_dir_recursive(rel)
	var f := FileAccess.open("%s/%s/%s" % [TMP, rel, sha], FileAccess.WRITE)
	f.store_buffer(bytes)
	f.close()
	return sha


## 角色 descriptor：三帧动作表（idle=帧0 / run=帧1,2 @8fps）。
func _character_descriptor(sha: String) -> Dictionary:
	return {
		"id": "hero.custom", "kind": "character", "name": "自定义勇者",
		"image": "hero.png", "sha256": sha, "width": 192, "height": 64,
		"animation": {
			"frame_width": 64, "frame_height": 64,
			"actions": {
				"idle": {"frames": [0]},
				"run": {"frames": [1, 2], "fps": 8.0},
			},
		},
	}


## 真实 Battle.tscn 装配：返回 {battle, ready}；ready.ok 在 battle_ready 时置位。
## wait_ready=false 时立即返回（对话 hold 期间需要观察未就绪状态）。
func _make_battle(chapter: Dictionary, wait_ready := true) -> Dictionary:
	var args := root.get_node("SceneArgs")
	args.set("battle_args", {"chapter": chapter, "hosting": false})
	var battle = load("res://scenes/Battle.tscn").instantiate()
	var ready := {"ok": false}
	battle.battle_ready.connect(func() -> void: ready.ok = true)
	root.add_child(battle)
	if wait_ready:
		var found := await _wait_until(func() -> bool: return ready.ok, 15000)
		_expect(found and battle.get_script() != null, "Battle 装配完成且脚本编译通过")
	return {"battle": battle, "ready": ready}


func _free_battle(battle) -> void:
	if is_instance_valid(battle):
		battle.queue_free()
		for i in 8:
			await process_frame


## 退出前清理测试触发的音频活动（对齐 battle_levelup_flow_contract 的收尾）。
func _release_audio() -> void:
	var sfx := root.get_node_or_null("Sfx")
	if sfx != null:
		for child in sfx.get_children():
			if child is AudioStreamPlayer:
				child.stop()
				child.stream = null
		sfx.set("_streams", {})
	for i in 6:
		await process_frame


## 场景内查找战前对话 overlay（battle._ready 局部实例化，按脚本路径辨认）。
func _find_overlay(battle) -> Node:
	for child in battle.get_children():
		var script: Script = child.get_script()
		if script != null and script.resource_path == OVERLAY_PATH:
			return child
	return null


# ---------------------------------------------------------------------------
# A/B. 自定义角色素材场景装配 + 真实移动链路动画
# ---------------------------------------------------------------------------

func _group_a_custom_asset_assembly() -> void:
	var sha := _write_blob(_sheet_png(64, 64, 3))
	var player := UnitFactory.create_random_unit(
		&"scene_player", "自定义勇者", &"player", 1, Vector2i(0, 0),
		ProfessionData.get_profession(&"swordsman")
	)
	player[&"assetId"] = &"hero.custom"
	var enemy := UnitFactory.create_random_unit(
		&"scene_enemy", "内置守卫", &"enemy", 1, Vector2i(3, 3),
		ProfessionData.get_profession(&"swordsman")
	)
	enemy.stats[&"mov"] = 0
	var rows: Array = []
	for y in range(4):
		var row: Array = []
		for x in range(4):
			row.append(&"plain")
		rows.append(row)
	var chapter := {
		"id": &"studio_presentation_scene", "name": "呈现场景契约",
		"width": 4, "height": 4, "map": rows,
		"playerUnits": [player], "enemyUnits": [enemy],
		"user_assets": {"hero.custom": _character_descriptor(sha)},
		"studio_asset_root": TMP,
	}
	var made := await _make_battle(chapter)
	var battle = made["battle"]
	var ps := Sheet.pixel_size()

	# A1 自定义素材注入：帧格 AtlasTexture + 尺寸语义 + 帧底锚定（真实 board 下）。
	var us: UnitSprite3D = battle._unit_sprites.get(player.id)
	_expect(us != null, "A1 自定义单位 sprite 存在")
	if us != null and us.portrait != null:
		var tex: Texture2D = us.portrait.texture
		_expect(tex is AtlasTexture, "A1 自定义立绘应为帧格 AtlasTexture")
		if tex is AtlasTexture:
			var atlas_tex: AtlasTexture = tex
			_expect(atlas_tex.region == Rect2(0.0, 0.0, 64.0, 64.0),
				"A1 初始 idle 帧 region=(0,0,64,64)，实际 %s" % str(atlas_tex.region))
		_expect(absf(us.portrait.pixel_size - ps) < 1.0e-6,
			"A1 64px 帧 pixel_size 与内置一致")
		_expect(absf(us.portrait.position.y - 31.0 * ps) < 1.0e-3,
			"A1 真实 board 下帧底锚定 position.y=(h/2-1)*ps，实际 %s" % str(us.portrait.position.y))
	else:
		_expect(false, "A1 自定义单位 portrait 缺失")

	# A2 无 assetId 单位：_studio_frame_for 返回空 → 内置立绘、尺寸语义不变。
	var enemy_us: UnitSprite3D = battle._unit_sprites.get(enemy.id)
	_expect(battle._studio_frame_for(enemy) == {}, "A2 无 assetId 单位不解析自定义帧")
	_expect(enemy_us != null and enemy_us.portrait != null
		and absf(enemy_us.portrait.pixel_size - ps) < 1.0e-6,
		"A2 内置单位 pixel_size 语义与自定义一致")
	if enemy_us != null and enemy_us.portrait != null and us != null and us.portrait != null:
		_expect(enemy_us.portrait.texture != us.portrait.texture,
			"A2 内置单位使用内置贴图而非自定义帧")

	# B 真实移动链路：移动期间 pose=run + 帧序轮播；结束回 idle 首帧。
	# 目标取 3 格外：(0,0)→(1,0) 相邻移动全程 <0.25s，两次轮播采样会落到 idle。
	battle._select_unit(player)
	battle._on_tile_click(3, 0)
	await create_timer(0.1).timeout
	if us != null and us.portrait != null:
		_expect(us.get_pose() == &"run", "B1 移动期间 pose=run，实际 %s" % str(us.get_pose()))
		# 三采样间隔 0.08s（0.64 帧 @8fps）：连续两次同帧需要 0.16s 不跨帧边界
		# （1.28 帧），不可能；因此必存在异帧对，即轮播确实在推进。
		var samples: Array = []
		for i in 3:
			var t: Texture2D = us.portrait.texture
			samples.append((t as AtlasTexture).region.position.x if t is AtlasTexture else -1.0)
			if i < 2:
				await create_timer(0.08).timeout
		_expect(samples.all(func(x: float) -> bool: return x in [64.0, 128.0]),
			"B2 run 轮播期间全部采样落在声明的帧1/帧2，采样 %s" % str(samples))
		_expect(samples[0] != samples[1] or samples[1] != samples[2],
			"B2 run 帧序轮播推进（相邻采样存在异帧），采样 %s" % str(samples))
	var settled := await _wait_until(func() -> bool:
		return player.position == Vector2i(3, 0) and us != null and us.get_pose() == &"idle", 4000)
	_expect(settled, "B3 移动结束单位落位 (3,0) 且 pose 回 idle")
	if settled and us != null and us.portrait != null and us.portrait.texture is AtlasTexture:
		var idle_region: Rect2 = (us.portrait.texture as AtlasTexture).region
		_expect(absf(idle_region.position.x) < 0.001,
			"B3 回 idle 后回到帧 0，实际 region.x=%s" % str(idle_region.position.x))

	await _free_battle(battle)


# ---------------------------------------------------------------------------
# C. 战前对话 Battle._ready 集成
# ---------------------------------------------------------------------------

func _dialogue_graph() -> Dictionary:
	var raw := [
		{"id": "start", "speaker": "远征队长", "text": "敌军在前，准备接战。", "next": "guard"},
		{"id": "guard", "speaker": "边境守卫", "text": "止步！要战还是要退？",
			"choices": [{"text": "进攻", "to": "fight"}, {"text": "撤退", "to": "flee"}]},
		{"id": "fight", "speaker": "远征队长", "text": "全军突击！"},
		{"id": "flee", "speaker": "远征队长", "text": "今日先撤，来日再战。"},
	]
	var parsed := StudioDialogue.parse(raw)
	_expect(bool(parsed.get("ok", false)), "C0 对话图 parse 成功")
	return parsed


func _make_dialogue_chapter() -> Dictionary:
	var player := UnitFactory.create_random_unit(
		&"dlg_player", "对话勇者", &"player", 1, Vector2i(0, 0),
		ProfessionData.get_profession(&"swordsman")
	)
	var enemy := UnitFactory.create_random_unit(
		&"dlg_enemy", "对话守卫", &"enemy", 1, Vector2i(3, 3),
		ProfessionData.get_profession(&"swordsman")
	)
	enemy.stats[&"mov"] = 0
	var rows: Array = []
	for y in range(4):
		var row: Array = []
		for x in range(4):
			row.append(&"plain")
		rows.append(row)
	var graph := _dialogue_graph()
	if not bool(graph.get("ok", false)):
		graph = {"first": "", "nodes": {}}
	return {
		"id": &"studio_dialogue_scene", "name": "战前对话场景契约",
		"width": 4, "height": 4, "map": rows,
		"playerUnits": [player], "enemyUnits": [enemy],
		"studio_dialogue": graph,
	}


func _group_c_dialogue_integration() -> void:
	# C1 主路径：advance → choice → advance → finished → battle_ready。
	var made := await _make_battle(_make_dialogue_chapter(), false)
	var battle: Node = made["battle"]
	var ready: Dictionary = made["ready"]
	var encounter_fired := {"v": false}
	battle.encounter_started.connect(func(_mode) -> void: encounter_fired.v = true)
	await create_timer(0.3).timeout
	var overlay := _find_overlay(battle)
	_expect(overlay != null, "C1 对话期间 overlay 挂载为 battle 子节点")
	if overlay == null:
		await _free_battle(battle)
		return
	_expect(not ready["ok"], "C1 对话 hold 期间 battle_ready 不发")
	_expect(not encounter_fired.v, "C1 对话先于开场演出（encounter_started 未发）")
	# 对话层级契约：HUD CanvasLayer（101）高于对话层（40），靠对话生命周期隐藏
	# HUD 保证立绘/底部按钮不被遮盖、HUD 控件不抢对话点击；结束恢复。
	_expect(overlay.layer < battle.battle_ui.layer,
		"C1 对话层(%d)低于 HUD 层(%d)，必须隐藏 HUD 防遮盖" % [overlay.layer, battle.battle_ui.layer])
	_expect(not battle.battle_ui.visible, "C1 对话期间战斗 HUD 隐藏（不遮盖立绘/不抢输入）")
	_expect(overlay._view.model["speaker"] == "远征队长", "C1 首节点为开场白")
	overlay._view.emit_action("dialogue.advance")
	_expect(overlay._view.model["speaker"] == "边境守卫", "C1 advance 进入守卫节点")
	overlay._view.emit_action("dialogue.choice", {"choice_id": "1"})
	_expect(overlay._view.model["speaker"] == "远征队长", "C1 choice=撤退 进入 flee 节点")
	_expect(not ready["ok"], "C1 分支推进中 battle_ready 仍不发")
	overlay._view.emit_action("dialogue.advance")
	var reached := await _wait_until(func() -> bool: return ready["ok"], 15000)
	_expect(reached, "C1 对话 finished 后 battle_ready 到达（含开场演出）")
	_expect(battle.battle_ui.visible, "C1 对话结束后战斗 HUD 恢复显示")
	_expect(battle._unit_sprites.size() >= 2, "C1 对话后单位 sprite 完整装配")
	await _free_battle(battle)

	# C2 跳过路径：dialogue.skip 直通 finished → battle_ready。
	var made2 := await _make_battle(_make_dialogue_chapter(), false)
	var battle2: Node = made2["battle"]
	var ready2: Dictionary = made2["ready"]
	await create_timer(0.3).timeout
	var overlay2 := _find_overlay(battle2)
	_expect(overlay2 != null, "C2 对话期间 overlay 存在")
	if overlay2 != null:
		overlay2._view.emit_action("dialogue.skip")
		var reached2 := await _wait_until(func() -> bool: return ready2["ok"], 15000)
		_expect(reached2, "C2 skip 直通 finished 后 battle_ready 到达")
	await _free_battle(battle2)

	await _release_audio()
