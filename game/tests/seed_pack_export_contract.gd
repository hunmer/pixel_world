## tests/seed_pack_export_contract.gd — 种子内容边车包（seed_content.pck）供给契约。
## 覆盖：
##   1. PCKPacker 产出的边车包可被 load_resource_pack 挂载；
##   2. SeedPack 候选路径顺序：SEED_CONTENT_PCK 环境变量最优先；
##   3. 消费链接线：sheet_texture / seed_content_building_path / builtin ensure
##      会触发 SeedPack.ensure_mounted()（status().attempted 为证）；
##   4. 开发模式源码树自带种子目录 → ensure_mounted 无操作（返回 false）。
## 导出形态的端到端（挂载 + res:// 原位字节 + 纹理消费）由
## tools/build_player_pack.py 的内嵌空工程探针复现并自动断言。
extends SceneTree

const Sheet := preload("res://scripts/characters/free_character_sheet.gd")
const Adapter := preload("res://scripts/assets/user_asset_visual_adapter.gd")
const Resolver := preload("res://scripts/studio/seed_content_resolver.gd")
const SeedPack := preload("res://scripts/studio/seed_content_pack.gd")

const HERO_SEED := "res://game-archive/server/seed/content/characters/story_cast/hero.png"
const TOWER_SEED := "res://game-archive/server/seed/content/buildings/medieval_watchtower/sheet.png"
const FIXTURE_DIR := "user://seed_pack_export_contract_tmp"
const FIXTURE_PCK := FIXTURE_DIR + "/fixture.pck"

var failures: Array[String] = []
var checks: int = 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(cond: bool, label: String) -> void:
	checks += 1
	if not cond:
		failures.append(label)


func _sha256(bytes: PackedByteArray) -> String:
	var ctx := HashingContext.new()
	ctx.start(HashingContext.HASH_SHA256)
	ctx.update(bytes)
	return ctx.finish().hex_encode()


func _run() -> void:
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(FIXTURE_DIR))

	# ---- 1. PCKPacker 边车包：条目路径 = 游戏读取的 res:// 路径，可挂载 ----
	var hero_source := Resolver.resolve(HERO_SEED)
	var tower_source := Resolver.resolve(TOWER_SEED)
	var hero_bytes := FileAccess.get_file_as_bytes(hero_source)
	var tower_bytes := FileAccess.get_file_as_bytes(tower_source)
	_expect(not hero_bytes.is_empty(), "hero seed bytes readable (dev source)")
	_expect(not tower_bytes.is_empty(), "tower seed bytes readable (dev source)")
	var packer := PCKPacker.new()
	_expect(packer.pck_start(FIXTURE_PCK) == OK, "pck_start")
	_expect(packer.add_file(HERO_SEED, hero_source) == OK, "add hero")
	_expect(packer.add_file(TOWER_SEED, tower_source) == OK, "add tower")
	_expect(packer.flush() == OK, "flush")
	_expect(FileAccess.file_exists(FIXTURE_PCK), "fixture pck exists")
	_expect(ProjectSettings.load_resource_pack(FIXTURE_PCK, false), "load_resource_pack fixture")
	_expect(_sha256(FileAccess.get_file_as_bytes(HERO_SEED)) == _sha256(hero_bytes),
		"mounted hero is readable at the stable packed path")
	_expect(_sha256(FileAccess.get_file_as_bytes(TOWER_SEED)) == _sha256(tower_bytes),
		"mounted tower is readable at the stable packed path")

	# ---- 2. 候选路径顺序：环境变量最优先 ----
	OS.set_environment(SeedPack.PCK_ENV, FIXTURE_PCK)
	var candidates := SeedPack.candidate_pck_paths()
	_expect(candidates.size() >= 4, "candidate list covers env/exe/res/user")
	_expect(candidates[0] == FIXTURE_PCK, "env candidate first")

	# ---- 3. 消费链接线：每个入口都触发 ensure_mounted ----
	SeedPack._reset_for_tests()
	var tex := Sheet.sheet_texture(&"hero")
	_expect(tex != null, "sheet_texture hero")
	if tex != null:
		_expect(tex.get_width() == 384 and tex.get_height() == 1408, "hero texture dims")
	_expect(SeedPack.status()["attempted"], "sheet_texture triggered ensure_mounted")
	SeedPack._reset_for_tests()
	var tower_path := Adapter.seed_content_building_path(TOWER_SEED)
	_expect(not tower_path.is_empty(), "seed_content_building_path maps seed image")
	_expect(tower_path.is_absolute_path() or tower_path.begins_with("res://"),
		"tower path is absolute (POSIX or Windows drive) or res://")
	_expect(not FileAccess.get_file_as_bytes(tower_path).is_empty(), "tower bytes via mapped path")
	_expect(SeedPack.status()["attempted"], "adapter triggered ensure_mounted")
	SeedPack._reset_for_tests()
	# builtin ensure() 需要素材服务实例；ensure 触发路径由
	# builtin_building_assets 契约覆盖（dev 形态），此处不再直接调用。

	# ---- 4. 开发模式：源码树种子目录存在 → ensure_mounted 无操作 ----
	_expect(not SeedPack.source_dir().is_empty(), "dev sibling archive seed dir present")
	SeedPack._reset_for_tests()
	var mounted := SeedPack.ensure_mounted()
	_expect(not mounted, "dev mode: ensure_mounted is a no-op")
	_expect(SeedPack.status()["attempted"] and not SeedPack.status()["mounted"],
		"dev mode: attempted without mount")
	_expect(Resolver.resolve(HERO_SEED) == hero_source and hero_source.is_absolute_path()
		and not hero_source.begins_with("res://"), "dev still resolves to the original disk file")

	# ---- 清理 ----
	OS.unset_environment(SeedPack.PCK_ENV)
	SeedPack._reset_for_tests()
	DirAccess.remove_absolute(FIXTURE_PCK)
	DirAccess.remove_absolute(ProjectSettings.globalize_path(FIXTURE_DIR))

	if failures.is_empty():
		print("SEED_PACK_EXPORT_CONTRACT_OK checks=%d" % checks)
		quit(0)
	else:
		print("SEED_PACK_EXPORT_CONTRACT_FAILED checks=%d failures=%d" % [checks, failures.size()])
		for f in failures:
			print("  FAIL: %s" % f)
		quit(1)
