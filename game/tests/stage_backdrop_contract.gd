## tests/stage_backdrop_contract.gd — 关卡演出背景配置链（工具端 backdrop → 战场）
##
## 覆盖：
##   A. BattleBackdrop.scene_index_for_id 白名单闭环：SCENES 每项 id 非空且唯一；
##      五个内置 id（flower_meadow/original/pine_clearing/broadleaf_path/ancient_grove）
##      各返回自身索引；空串 / 未知 ID / 路径形态一律回退默认 0（花海）。
##   B. battlefield_loader 透传：战场文档带合法 backdrop → chapter.backdrop 原样透传；
##      无字段 → chapter 不含 backdrop 键（旧图行为不变）；非法值（空串 / 含 "://" /
##      含 "/" / 超 32 字符）→ ok=false 且 error 提及 backdrop。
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
	return BattlefieldLoaderScript.load_battlefield_inline(d)


func _test_loader_backdrop_passthrough() -> void:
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
	for bogus in ["", "res://x.png", "bg/flower", "a".repeat(33)]:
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
		and source.contains("scene_index_for_id(String(chapter.get(\"backdrop\""),
		"battle.gd 必须在沉浸舞台装配后按 chapter.backdrop 调 set_backdrop_scene(scene_index_for_id(...))")


# --- D. 工具端目录与游戏端白名单一致性 ---------------------------------------

func _test_studio_whitelist_parity() -> void:
	var source := FileAccess.get_file_as_string(ArchivePaths.source_path("shared/stages.mjs"))
	check(not source.is_empty(), "game-archive/shared/stages.mjs 必须存在且可读")
	for id in EXPECTED_IDS:
		check(source.contains("id: \"%s\"" % id), "stages.mjs 目录必须包含 id：%s" % id)
