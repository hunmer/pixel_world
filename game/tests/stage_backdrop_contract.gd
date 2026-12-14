## tests/stage_backdrop_contract.gd — 关卡演出背景配置链（工具端 backdrop → 战场）
##
## 覆盖：
##   A. BattleBackdrop.scene_index_for_id 白名单闭环：SCENES 每项 id 非空且唯一；
##      五个内置 id（flower_meadow/original/pine_clearing/broadleaf_path/ancient_grove）
##      各返回自身索引；空串 / 未知 ID / 路径形态一律回退默认 0（花海）。
##   B. battlefield_loader 透传：战场文档带合法 backdrop → chapter.backdrop 原样透传；
##      无字段 → chapter 不含 backdrop 键（旧图行为不变）；非法值（空串 / 含 "://" /
##      含 "/" / 超 64 字符）→ ok=false 且 error 提及 backdrop。
##   C. battle.gd 正式链路接线（静态断言）：沉浸舞台装配后按 chapter.backdrop 调
##      set_backdrop_scene(scene_index_for_id(...))。
##   D. 跨端白名单一致性：game-archive/shared/stages.mjs 目录里的每个 id 必须在
##      battle_backdrop.gd SCENES 中出现（防两侧漂移）。
## 契约跑法：godot --headless --path game --script res://tests/stage_backdrop_contract.gd
extends SceneTree

const BattleBackdropScript = preload("res://scripts/battle/battle_backdrop.gd")
const BattlefieldLoaderScript = preload("res://scripts/core/battlefield_loader.gd")
const ArchivePaths := preload("res://scripts/studio/archive_paths.gd")

const EXPECTED_IDS := [
	"flower_meadow", "original", "pine_clearing", "broadleaf_path", "ancient_grove",
]

var failures := 0
var checks := 0


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	_test_scene_index_for_id()
	_test_loader_backdrop_passthrough()
	_test_battle_wiring_static()
	_test_studio_whitelist_parity()
	_test_uploaded_textures()
	await _test_stage_preview()
	if failures == 0:
		print("[StageBackdropContract] ALL %d checks passed" % checks)
		quit(0)
	else:
		print("[StageBackdropContract] FAILED %d/%d checks" % [failures, checks])
		quit(1)


func check(condition: bool, label: String) -> void:
	checks += 1
	if not condition:
		failures += 1
		push_error("FAIL: " + label)


# --- A. 白名单索引闭环 -----------------------------------------------------

func _test_scene_index_for_id() -> void:
	var scenes: Array = BattleBackdropScript.SCENES
	check(scenes.size() == EXPECTED_IDS.size(), "SCENES 数量 == %d（实际 %d）" % [EXPECTED_IDS.size(), scenes.size()])
	var seen := {}
	for index in scenes.size():
		var entry: Dictionary = scenes[index]
		var id := String(entry.get("id", ""))
		check(not id.is_empty(), "SCENES[%d] 必须有 id" % index)
		check(not seen.has(id), "SCENES[%d] id 重复：%s" % [index, id])
		seen[id] = true
		check(BattleBackdropScript.scene_index_for_id(id) == index, "scene_index_for_id(%s) == %d" % [id, index])
	for expected in EXPECTED_IDS:
		check(seen.has(expected), "SCENES 缺少内置 id：%s" % expected)
	# 空串 / 未知 / 路径形态一律回退默认 0。
	for bogus in ["", "unknown_stage", "res://scenes/FlowerMeadowBattleStage.tscn", "../etc"]:
		check(BattleBackdropScript.scene_index_for_id(bogus) == 0, "非法 id %s 回退默认 0" % bogus)


# --- B. loader 透传与拒收 ---------------------------------------------------

func _base_document() -> Dictionary:
	return {
		"id": "backdrop_probe",
		"name": "演出背景探针",
		"rows": ["......", "......", "......", "......", "......", "......"],
		"playerUnits": [{"class": "swordsman", "level": 1, "x": 1, "y": 2}],
		"enemyUnits": [{"class": "berserker", "level": 1, "x": 4, "y": 2}],
	}


func _load_with_backdrop(backdrop_value) -> Dictionary:
	var d := _base_document()
	if backdrop_value != null:
		d["backdrop"] = backdrop_value
		if backdrop_value in EXPECTED_IDS:
			d["user_assets"] = {backdrop_value: {"kind": "stage", "stage": {"preset": backdrop_value}}}
	return BattlefieldLoaderScript.load_battlefield_inline(d)


func _test_loader_backdrop_passthrough() -> void:
	var orphan := _base_document()
	orphan.backdrop = "pine_clearing"
	check(not BattlefieldLoaderScript.load_battlefield_inline(orphan).ok, "无快照时拒绝同名预设 ID")
	# 合法 id 原样透传。
	for id in ["pine_clearing", "ancient_grove", "original"]:
		var res := _load_with_backdrop(id)
		check(res.get("ok", false), "backdrop=%s 应加载成功（error=%s）" % [id, res.get("error", "")])
		check(String(res.get("chapter", {}).get("backdrop", "")) == id, "chapter.backdrop == %s" % id)
	# 无字段 → chapter 不含键。
	var plain := _load_with_backdrop(null)
	check(plain.get("ok", false), "无 backdrop 字段应加载成功")
	check(not plain.get("chapter", {}).has("backdrop"), "无字段时 chapter 不含 backdrop 键")
	# 非法值拒收（字符串类：空 / 路径 / 超长）。
	for bogus in ["", "res://x.png", "bg/flower", "a".repeat(65)]:
		var bad := _load_with_backdrop(bogus)
		check(not bad.get("ok", true), "backdrop=%s 应被拒收" % bogus)
		check(String(bad.get("error", "")).contains("backdrop"), "错误信息应提及 backdrop（实际 %s）" % bad.get("error", ""))
	# 非字符串类型显式拒收（不做 Variant 静默 coercion）。
	for bogus in [42, 3.14, true, [1, 2], {"id": "pine_clearing"}]:
		var bad_type := _load_with_backdrop(bogus)
		check(not bad_type.get("ok", true), "backdrop=%s（%s）应被拒收" % [str(bogus), typeof(bogus)])
		check(String(bad_type.get("error", "")).contains("backdrop"), "非字符串错误应提及 backdrop（实际 %s）" % bad_type.get("error", ""))


# --- C. battle.gd 接线（静态） ----------------------------------------------

func _test_battle_wiring_static() -> void:
	var source := FileAccess.get_file_as_string("res://scripts/scenes/battle.gd")
	check(source.contains("set_backdrop_scene(")
		and source.contains("scene_index_for_id(str(config.get(\"preset\""),
		"battle.gd 必须在沉浸舞台装配后按 chapter.backdrop 调 set_backdrop_scene(scene_index_for_id(...))")


# --- D. 工具端目录与游戏端白名单一致性 ---------------------------------------

func _test_studio_whitelist_parity() -> void:
	var library: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(
		ArchivePaths.source_path("game_data/assets/" + ArchivePaths.BUILTIN_PROJECT_ID + "/library.json")))
	for id in EXPECTED_IDS:
		var found: Array = library.assets.filter(func(a): return a.kind == "stage" and a.id == id)
		check(found.size() == 1, "素材库场景：" + id)
		if found.is_empty():
			continue
		var config: Dictionary = found[0].stage.duplicate(true)
		config.focus = 2.45
		var scene = BattleBackdropScript.STAGE.instantiate()
		scene.configure(BattleBackdropScript.SCENES[BattleBackdropScript.scene_index_for_id(id)], config)
		check(is_equal_approx(scene.camera_focus_height, 2.45), "读取相机参数：" + id)
		check(scene.ally_cells.size() == config.allyCells.size(), "读取站位：" + id)
		check(scene.use_stage_floor or scene.get_node("Background").texture != null, "加载背景：" + id)
		scene.free()


func _test_stage_preview() -> void:
	var preview = load("res://scenes/ImmersiveStagePreview.tscn").instantiate()
	preview.stretch = false
	preview.get_node("ImmersiveStage").size = Vector2i(1640, 800)
	root.add_child(preview)
	await process_frame
	# 与网页 stageProjection.test.mjs 共享巨木古林默认演示的脚点基准。
	preview._show_scene(BattleBackdropScript.scene_index_for_id("ancient_grove"))
	var expected := {
		Vector2i(-3, 0): Vector2(570, 606), Vector2i(-6, -2): Vector2(366, 551),
		Vector2i(3, 0): Vector2(1070, 606), Vector2i(6, -2): Vector2(1274, 551),
	}
	check(preview.stage._slots.size() == 4, "巨木古林默认双方各两人")
	for id in preview.stage._slots:
		var cell: Vector2i = preview.stage._slots[id].cell
		var foot: Vector2 = preview.stage.unit_anchor_screen(id)
		check(expected.has(cell) and foot.distance_to(expected[cell]) < 1.0, "巨木古林 %s 脚点 %s" % [cell, foot])
	preview.load_stage_snapshot({
		"kind": "stage", "name": "试演", "stage": {
			"preset": "ancient_grove", "allyCells": [[-5, 0]], "enemyCells": [[5, 0]],
			"align": true, "yaw": 0, "elevation": 16, "focus": 1.75,
		},
	})
	preview._initialize_characters()
	var backdrop = preview.stage._backdrop._backdrop
	check(backdrop.name == &"AncientGroveBattleStage", "预览快照选择巨木古林")
	check(backdrop.ally_cells[0] == Vector2i(-5, 0), "预览快照应用未保存站位")
	check(is_equal_approx(backdrop.camera_focus_height, 1.75), "预览快照应用未保存相机")
	preview.queue_free()
	await process_frame


func _test_uploaded_textures() -> void:
	var image := Image.create(16, 12, false, Image.FORMAT_RGB8)
	image.fill(Color.RED)
	var bytes := image.save_png_to_buffer()
	var hash_context := HashingContext.new()
	hash_context.start(HashingContext.HASH_SHA256)
	hash_context.update(bytes)
	var sha := hash_context.finish().hex_encode()
	var base := "user://stage_test_%d" % Time.get_ticks_usec()
	var folder := base + "/blobs/" + sha.left(2)
	DirAccess.make_dir_recursive_absolute(folder)
	var file := FileAccess.open(folder + "/" + sha, FileAccess.WRITE)
	file.store_buffer(bytes)
	file.close()
	var scene = BattleBackdropScript.STAGE.instantiate()
	scene.configure(BattleBackdropScript.SCENES[2], {
		"textures": {"background": sha, "canopy_mask": sha},
		"wind": {"canopy_sway": 0.019, "sunlight": 0},
	}, {"studio_asset_root": base})
	var bg := scene.get_node("Background") as TextureRect
	check(bg.texture != null and bg.texture.get_width() == 16, "加载自定义背景图")
	var wind := bg.material as ShaderMaterial
	check(wind.get_shader_parameter("canopy_mask").get_height() == 12, "加载上传遮罩")
	check(wind.get_shader_parameter("foreground_grass_mask") == null, "不混用预设遮罩")
	check(is_equal_approx(wind.get_shader_parameter("canopy_sway"), 0.019), "应用风场覆盖")
	check(is_zero_approx(wind.get_shader_parameter("sunlight")), "光照可设为零")
	scene.free()
	for path in [folder + "/" + sha, folder, base + "/blobs", base]:
		DirAccess.remove_absolute(path)
