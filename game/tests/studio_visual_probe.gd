## studio_visual_probe.gd — 图形验收夹具（非契约）：三项视觉的可复用截图入口
##
## 目标：给发行验收提供「可直接 dbg_launch 的最小场景」，用真实 Battle.tscn
## 呈现三个待验收画面，并停在一个可长时间保持、可反复截图的稳定状态：
##   unit     — 自定义素材单位落脚战场（三色帧 sheet：红 idle / 绿蓝 run）；
##   portrait — 战前对话左右自定义立绘（左红块 hero.knight / 右绿块 hero.ranger）
##              + 文本框，对话 hold 不推进，画面持续；
##   backdrop — chapter.backdrop=pine_clearing 配置路由 → 复用舞台的
##              preview_units 布阵入口（与 ImmersiveStagePreview 同一入口）：
##              双方代理常驻站在松林空地背景上，无演出协程、永久稳定。
##
## 用法：
##   runtime（dbg_launch scene=res://tests/studio_visual_probe.tscn）：
##     默认进入 unit；用 runtime_set_property（confirm:true）设根节点属性
##     stage = "unit" | "portrait" | "backdrop" 切换阶段（不依赖 call_method）。
##     自动断言入口（只读）：runtime_read_state("studio_visual_probe") 返回
##     {stage, ready, detail}（ready_stage 属性同步为已就绪阶段名）。
##     每阶段到达后打印 [StudioVisualProbe] stage=<s> READY — ...
##   headless 自检（不依赖 MCP）：
##     godot --headless --path . res://tests/studio_visual_probe.tscn
##     依次自跑三阶段断言后 quit(0/1)。不进契约 manifest（正式导出已排除 tests/*）。
##
## 边界：不动真实存档与设置（全程不触碰 Settings 落盘路径；backdrop 阶段
## 不走沉浸开关，直接复用 preview_units 布阵入口）；素材全部程序生成写入
## res://.tmp/studio_visual_probe_tmp（.tmp 已 gitignore + 导出排除）。
extends Node

const StudioDialogue := preload("res://scripts/studio/studio_dialogue.gd")
const OVERLAY_PATH := "res://scripts/battle/studio_dialogue_overlay.gd"
const TMP := "res://.tmp/studio_visual_probe_tmp"
const STAGES := ["unit", "portrait", "backdrop"]

## 当前阶段（runtime_set_property 入口）。同值重复设置直接忽略。
var stage: String = "":
	set(value):
		if value == stage and _entered_once:
			return
		stage = value
		if _entered_once:
			_enter_stage(value)

## 已就绪阶段名（自动断言入口）：阶段装配完成=该阶段名，切换中=""。
var ready_stage: String = ""

var _entered_once := false
var _battle: Node = null
var _checks := 0
var _failures: Array = []
var _stage_detail: String = ""


func _ready() -> void:
	Engine.set_meta("breakpoint_state", {"studio_visual_probe": func(_args: Array = []) -> Dictionary:
		return {"stage": stage, "ready": ready_stage, "detail": _stage_detail}})
	_prepare_tmp()
	# 延后一帧再往 root 挂 Battle（_ready 期间 root 正在建立子节点，直接 add_child 会被拒）。
	call_deferred("_start")


func _start() -> void:
	if DisplayServer.get_name() == "headless":
		await _run_headless_checks()
	else:
		_enter_stage("unit")
		_entered_once = true


# ---------------------------------------------------------------------------
# 阶段装配
# ---------------------------------------------------------------------------

func _enter_stage(next_stage: String) -> void:
	ready_stage = ""
	await _teardown_stage()
	match next_stage:
		"unit":
			await _stage_unit()
		"portrait":
			await _stage_portrait()
		"backdrop":
			await _stage_backdrop()
		_:
			push_error("[StudioVisualProbe] 未知 stage=%s（可选 unit/portrait/backdrop）" % next_stage)
			return
	if next_stage in STAGES:
		ready_stage = next_stage


func _teardown_stage() -> void:
	if _battle != null and is_instance_valid(_battle):
		_battle.queue_free()
		for i in 8:
			await get_tree().process_frame
		_battle = null
		await _release_audio()


## unit：自定义素材落脚。battle_ready 后静止即目标画面（idle=红色帧）。
func _stage_unit() -> void:
	var player := _make_player_unit(&"probe_player", "自定义勇者", Vector2i(0, 0), true)
	var enemy := _make_player_unit(&"probe_enemy", "内置守卫", Vector2i(3, 3), false)
	enemy[&"faction"] = &"enemy"
	enemy.stats[&"mov"] = 0
	var chapter := _base_chapter(&"probe_unit_scene", "自定义素材落脚", player, enemy)
	chapter["user_assets"] = {"hero.custom": _character_descriptor(_blob_sha(_sheet_png()))}
	chapter["studio_asset_root"] = TMP
	await _mount_battle(chapter, true)
	var us: Node = _battle._unit_sprites.get(player.id)
	if us != null and us.portrait != null and us.portrait.texture is AtlasTexture:
		var region: Rect2 = (us.portrait.texture as AtlasTexture).region
		_check(region == Rect2(0.0, 0.0, 64.0, 64.0),
			"unit: 自定义素材 idle 帧 region=(0,0,64,64)，实际 %s" % str(region))
	else:
		_check(false, "unit: 自定义 sprite/帧格未装配")
	_stage_detail = "自定义勇者(红)@(0,0) 内置守卫@(3,3)"
	print("[StudioVisualProbe] stage=unit READY — " + _stage_detail)


## portrait：战前对话左右自定义立绘。对话 hold 不推进 → 立绘+文本框画面持续。
func _stage_portrait() -> void:
	var player := _make_player_unit(&"probe_dlg_player", "对话勇者", Vector2i(0, 0), false)
	var enemy := _make_player_unit(&"probe_dlg_enemy", "对话守卫", Vector2i(3, 3), false)
	enemy[&"faction"] = &"enemy"
	enemy.stats[&"mov"] = 0
	var chapter := _base_chapter(&"probe_portrait_scene", "战前对话立绘", player, enemy)
	chapter["studio_asset_root"] = TMP
	chapter["user_assets"] = _portrait_snapshot()
	var graph := _portrait_graph()
	chapter["studio_dialogue"] = graph if bool(graph.get("ok", false)) else {"first": "", "nodes": {}}
	await _mount_battle(chapter, false)
	await get_tree().create_timer(0.3).timeout
	var overlay := _find_overlay(_battle)
	if overlay == null:
		_check(false, "portrait: 对话 overlay 未挂载")
		return
	_check(String(overlay._view.model["speaker"]) == "骑士", "portrait: 首节点开场白就位")
	_stage_detail = "左=hero.knight(红) 右=hero.ranger(绿) 对话 hold 中"
	print("[StudioVisualProbe] stage=portrait READY — " + _stage_detail)


## backdrop：配置舞台背景。chapter.backdrop=pine_clearing → battle 装配接线选中
## 索引 2；battle_ready 后复用 preview_units 布阵入口（ImmersiveStagePreview 同款），
## 双方代理常驻站在松林空地背景上——无演出协程，画面永久稳定；不走沉浸开关。
func _stage_backdrop() -> void:
	var player := _make_player_unit(&"probe_bd_player", "舞台勇者", Vector2i(0, 0), false)
	var enemy := _make_player_unit(&"probe_bd_enemy", "舞台守卫", Vector2i(3, 3), false)
	enemy[&"faction"] = &"enemy"
	enemy.stats[&"mov"] = 0
	var chapter := _base_chapter(&"probe_backdrop_scene", "舞台背景", player, enemy)
	chapter["backdrop"] = "pine_clearing"
	chapter["user_assets"] = chapter.get("user_assets", {}).merged({
		"pine_clearing": {"kind": "stage", "stage": {"preset": "pine_clearing"}}
	}, true)
	await _mount_battle(chapter, true)

	var stage_node: Node = _battle._immersive_stage
	_check(stage_node._backdrop_scene == 2, "backdrop: chapter.backdrop=pine_clearing → 舞台选中索引 2")
	# 舞台预览画面只留背景+双方代理：隐藏战斗 HUD（仅测试夹具操作，不动生产）。
	_battle.battle_ui.visible = false
	_battle._stage_layer.visible = true
	stage_node.preview_units(_battle.chapter.playerUnits[0], _battle.chapter.enemyUnits[0])
	var bd = stage_node._backdrop
	_check(bd != null and bd._backdrop != null
		and bd._backdrop.name == &"PineClearingBattleStage",
		"backdrop: 松林空地背景已实例化")
	_check(stage_node._sprites.has(&"preview_ally") and stage_node._sprites.has(&"preview_enemy"),
		"backdrop: 双方代理已布阵（preview_ally/preview_enemy）")
	_check(_battle._stage_layer.visible, "backdrop: 舞台层保持可见（可截图状态）")
	_check(not _battle.battle_ui.visible, "backdrop: 舞台预览隐藏战斗 HUD")
	_stage_detail = "pine_clearing 背景 + 双方代理常驻布阵（preview_units 入口，HUD 已隐）"
	print("[StudioVisualProbe] stage=backdrop READY — " + _stage_detail)


# ---------------------------------------------------------------------------
# 夹具（对齐 studio_presentation_scene_contract 的构造写法）
# ---------------------------------------------------------------------------

func _make_player_unit(id: StringName, uname: String, pos: Vector2i, with_asset: bool) -> Dictionary:
	var unit := UnitFactory.create_random_unit(
		id, uname, &"player", 1, pos, ProfessionData.get_profession(&"swordsman"))
	if with_asset:
		unit[&"assetId"] = &"hero.custom"
	return unit


func _base_chapter(id: StringName, name: String, player: Dictionary, enemy: Dictionary) -> Dictionary:
	var rows: Array = []
	for y in range(4):
		var row: Array = []
		for x in range(4):
			row.append(&"plain")
		rows.append(row)
	return {
		"id": id, "name": name,
		"width": 4, "height": 4, "map": rows,
		"playerUnits": [player], "enemyUnits": [enemy],
	}


func _mount_battle(chapter: Dictionary, wait_ready: bool) -> void:
	var args: Node = get_tree().root.get_node("SceneArgs")
	args.set("battle_args", {"chapter": chapter, "hosting": false})
	var battle: Node = load("res://scenes/Battle.tscn").instantiate()
	var ready := {"ok": false}
	battle.battle_ready.connect(func() -> void: ready.ok = true)
	get_tree().root.add_child(battle)
	_battle = battle
	if wait_ready:
		# battle_ready 被开场「战斗目标」弹窗阻塞（runtime 等玩家点「开始战斗」）。
		# 先等弹窗出现：headless 下 play_opening 自动确认会让 ready 先到；runtime
		# 下用正式入口 confirm_opening() 确认，弹窗关闭后 battle_ready 才会到达。
		await _wait_until(func() -> bool:
			return ready["ok"] or battle.battle_ui.is_showing_objectives(), 12000)
		if not ready["ok"] and battle.battle_ui.is_showing_objectives():
			battle.battle_ui.result_presentation.confirm_opening()
			var closed := await _wait_until(func() -> bool:
				return not battle.battle_ui.is_showing_objectives(), 4000)
			_check(closed, "%s: 开场目标弹窗已确认关闭" % String(chapter["name"]))
		var found := await _wait_until(func() -> bool: return ready["ok"], 15000)
		_check(found and battle.get_script() != null, "%s: Battle 装配完成（battle_ready 到达）" % chapter["name"])


func _find_overlay(battle: Node) -> Node:
	for child in battle.get_children():
		var script: Script = child.get_script()
		if script != null and script.resource_path == OVERLAY_PATH:
			return child
	return null


## 三帧精灵图 PNG（帧 0 红 / 帧 1 绿 / 帧 2 蓝，各 64x64）。
func _sheet_png() -> PackedByteArray:
	var palette: Array[Color] = [
		Color(0.9, 0.1, 0.1, 1.0), Color(0.1, 0.9, 0.2, 1.0), Color(0.2, 0.3, 0.9, 1.0)]
	var img := Image.create(64 * 3, 64, false, Image.FORMAT_RGBA8)
	for f in 3:
		img.fill_rect(Rect2i(f * 64, 0, 64, 64), palette[f])
	return img.save_png_to_buffer()


## 立绘用单帧纯色 PNG（红/绿各一，96x96 大块便于辨识）。
func _solid_png(color: Color) -> PackedByteArray:
	var img := Image.create(96, 96, false, Image.FORMAT_RGBA8)
	img.fill(color)
	return img.save_png_to_buffer()


func _write_blob(bytes: PackedByteArray) -> String:
	var sha := StudioManifest.sha256_hex(bytes)
	var rel := "blobs/%s" % sha.substr(0, 2)
	var dir := DirAccess.open(TMP)
	dir.make_dir_recursive(rel)
	var f := FileAccess.open("%s/%s/%s" % [TMP, rel, sha], FileAccess.WRITE)
	f.store_buffer(bytes)
	f.close()
	return sha


var _blob_cache: Dictionary = {}


func _blob_sha(bytes: PackedByteArray) -> String:
	var sha := _write_blob(bytes)
	_blob_cache[sha] = true
	return sha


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


func _portrait_snapshot() -> Dictionary:
	var red_sha := _blob_sha(_solid_png(Color(0.9, 0.1, 0.1, 1.0)))
	var green_sha := _blob_sha(_solid_png(Color(0.1, 0.9, 0.2, 1.0)))
	return {
		"hero.knight": {
			"id": "hero.knight", "kind": "character", "name": "红方骑士",
			"image": "knight.png", "sha256": red_sha, "width": 96, "height": 96,
			"animation": {"frame_width": 96, "frame_height": 96},
		},
		"hero.ranger": {
			"id": "hero.ranger", "kind": "character", "name": "绿方游侠",
			"image": "ranger.png", "sha256": green_sha, "width": 96, "height": 96,
			"animation": {"frame_width": 96, "frame_height": 96},
		},
	}


func _portrait_graph() -> Dictionary:
	var raw := [
		{"id": "start", "speaker": "骑士", "text": "敌军压境，各就各位。",
			"left_portrait": "hero.knight", "right_portrait": "hero.ranger",
			"next": "end"},
		{"id": "end", "speaker": "旁白", "text": "战斗开始。"},
	]
	return StudioDialogue.parse(raw)


func _release_audio() -> void:
	var sfx: Node = get_tree().root.get_node_or_null("Sfx")
	if sfx != null:
		for child in sfx.get_children():
			if child is AudioStreamPlayer:
				child.stop()
				child.stream = null
		sfx.set("_streams", {})
	for i in 6:
		await get_tree().process_frame


func _prepare_tmp() -> void:
	StudioBlobCache.remove_tree(TMP)
	DirAccess.make_dir_recursive_absolute(TMP)


func _wait_until(predicate: Callable, timeout_msec: int = 12000) -> bool:
	var deadline := Time.get_ticks_msec() + timeout_msec
	while Time.get_ticks_msec() < deadline:
		if predicate.call():
			return true
		await get_tree().process_frame
	return predicate.call()


func _check(cond: bool, label: String) -> void:
	_checks += 1
	if not cond:
		_failures.append(label)
		push_error("[StudioVisualProbe] FAIL — " + label)


# ---------------------------------------------------------------------------
# headless 自检：三阶段可达 + 核心断言，完成后退出
# ---------------------------------------------------------------------------

func _run_headless_checks() -> void:
	await _enter_stage("unit")
	await _enter_stage("portrait")
	await _enter_stage("backdrop")
	if _failures.is_empty():
		print("STUDIO_VISUAL_PROBE_OK checks=%d" % _checks)
		get_tree().quit(0)
	else:
		push_error("STUDIO_VISUAL_PROBE_FAIL checks=%d failures=%d" % [_checks, _failures.size()])
		for f in _failures:
			push_error("  - " + f)
		get_tree().quit(1)
