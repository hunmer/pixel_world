## asset_entity_migration_contract.gd — 素材实体迁移布局契约
##
## 验证 docs/asset_entity_migration.md 的核心布局不变量：
##   1. 游戏侧只保留「静态能力」资产（registry/manifest/recipe 等小型 JSON）；
##      图集与建筑 sheet 的位图实体由 tactics-studio 服务端种子内容持有
##      （res://tactics-studio/server/seed/content，.gdignore 域 → 不经 Godot import）。
##   2. 消费入口全部原位读取（FileAccess/绝对路径），无客户端内容副本。
##   3. 内容寻址完整性：registry 的 sha256 与种子实体字节一致（迁移零改字节）。
extends SceneTree


const FreeCharacterSheet := preload("res://scripts/characters/free_character_sheet.gd")
const BuiltinWatchtower := preload("res://scripts/assets/builtin_building_assets.gd")
const BuiltinHouse := preload("res://scripts/assets/builtin_house_assets.gd")
const Adapter := preload("res://scripts/assets/user_asset_visual_adapter.gd")
const ServiceScript := preload("res://scripts/assets/user_asset_service.gd")
const CacheScript := preload("res://scripts/studio/studio_blob_cache.gd")

const SEED_SHEET_DIR := "res://tactics-studio/server/seed/content/characters/story_cast"
const LEGACY_SHEET_DIR := "res://assets/characters/story_cast/"
const LEGACY_TOWER_PNG := "res://assets/buildings/medieval_watchtower/sheet.png"
const TOWER_PROVENANCE := LEGACY_TOWER_PNG

var _checks := 0
var _failures: PackedStringArray = []


func _expect(ok: bool, label: String) -> void:
	_checks += 1
	if not ok:
		_failures.append(label)


func _run() -> void:
	# ---- 1. 实体迁移：种子目录持有全部角色图集，旧 Godot 目录只留 manifest ----
	var seed_dir := ProjectSettings.globalize_path(SEED_SHEET_DIR)
	_expect(DirAccess.dir_exists_absolute(seed_dir), "seed content sheet dir exists")
	var registry: Dictionary = FreeCharacterSheet.registry()
	var characters: Dictionary = registry.get("characters", {})
	_expect(not characters.is_empty(), "registry has characters")
	var missing_in_seed: PackedStringArray = []
	var legacy_leftovers: PackedStringArray = []
	for cid: String in characters.keys():
		var file := String((characters[cid] as Dictionary).get("file", ""))
		if file.is_empty() or FileAccess.file_exists(seed_dir.path_join(file)) == false:
			missing_in_seed.append("%s(%s)" % [cid, file])
		if FileAccess.file_exists(LEGACY_SHEET_DIR + file):
			legacy_leftovers.append(file)
	_expect(missing_in_seed.is_empty(), "every registry sheet resolves in seed content (missing: %s)"
		% " ,".join(missing_in_seed))
	_expect(legacy_leftovers.is_empty(), "no client-side sheet copies remain (leftovers: %s)"
		% " ,".join(legacy_leftovers))
	_expect(FileAccess.file_exists(LEGACY_SHEET_DIR + "manifest.json"),
		"geometry manifest stays with the game (static capability)")

	# ---- 2. 内容寻址完整性：registry sha256 == 种子实体字节哈希 ----
	var hero_file := String((characters.get("hero", {}) as Dictionary).get("file", "hero.png"))
	var hero_bytes := FileAccess.get_file_as_bytes(seed_dir.path_join(hero_file))
	var hero_sha := ServiceScript.compute_sha256_hex(hero_bytes)
	_expect(hero_sha == String((characters["hero"] as Dictionary).get("sha256", "")),
		"registry sha256 matches migrated seed bytes (zero byte drift)")

	# ---- 3. 消费入口原位读取（绝对路径 + FileAccess，不经 import） ----
	var default_dir := FreeCharacterSheet.default_sheet_dir()
	_expect(default_dir.is_absolute_path(), "default sheet dir is an absolute path")
	_expect(default_dir.begins_with(seed_dir), "default sheet dir points at seed content")
	_expect(FileAccess.file_exists(FreeCharacterSheet.sheet_path(&"hero")),
		"sheet_path resolves to existing seed file")
	_expect(FreeCharacterSheet.sheet_texture(&"hero") != null,
		"sheet_texture loads seed bytes end-to-end (external chain)")

	# ---- 4. 内置建筑：实体在种子内容，旧路径只剩 recipe 留档 ----
	var tower_src: String = BuiltinWatchtower.SHEET_PNG
	_expect(tower_src.begins_with("res://tactics-studio/server/seed/content/"),
		"watchtower sheet source is seed content")
	_expect(FileAccess.file_exists(tower_src), "watchtower sheet exists in seed content")
	_expect(FileAccess.file_exists(LEGACY_TOWER_PNG) == false,
		"legacy watchtower path no longer holds the sheet")
	_expect(ServiceScript.compute_sha256_hex(FileAccess.get_file_as_bytes(tower_src))
		== BuiltinWatchtower.SHEET_SHA256, "watchtower seed bytes keep the calibrated sha256")
	var house_src: String = BuiltinHouse.SHEET_PNG
	_expect(house_src.begins_with("res://tactics-studio/server/seed/content/"),
		"house sheet source is seed content")
	_expect(FileAccess.file_exists(house_src), "house sheet exists in seed content")

	# ---- 5. 视觉适配器：历史来源标识 → 种子内容兜底（sha 核对仍生效） ----
	var mapped: String = Adapter.seed_content_building_path(TOWER_PROVENANCE)
	_expect(mapped.is_absolute_path() and mapped.begins_with(ProjectSettings.globalize_path(
		"res://tactics-studio/server/seed/content/buildings")),
		"legacy building image maps into seed content")
	_expect(FileAccess.file_exists(mapped), "mapped tower sheet file exists")
	var direct_mapped: String = Adapter.seed_content_building_path(
		"res://tactics-studio/server/seed/content/buildings/medieval_watchtower/sheet.png")
	_expect(direct_mapped == mapped, "seed-content image id maps to the same file (no double prefix)")
	_expect(Adapter.seed_content_building_path("res://assets/units/hero.png") == "",
		"non-building prefix is not remapped")

	var baked_root := ProjectSettings.globalize_path("res://.tmp/asset_migration_tmp")
	var adapter := Adapter.new(baked_root)
	var descriptor := {
		"id": "medieval_watchtower_3a44869debc9", "kind": "building",
		"name": "中世纪瞭望塔", "image": TOWER_PROVENANCE,
		"sha256": BuiltinWatchtower.SHEET_SHA256,
		"width": 2048, "height": 512, "bytes": 699172,
		"render": {"mode": "full", "crop": null, "direction_mode": "four_directions",
			"pivot": {"x": 0.5068, "y": 0.8143}, "pivot_space": "frame", "scale": 1.0,
			"footprint": {"w": 2, "h": 2}, "ground_width_px": 232.44},
		"tags": ["builtin"], "saved": true,
	}
	var visual: Dictionary = adapter.resolve_snapshot(descriptor.duplicate(true))
	_expect(not bool(visual.get("missing", true)), "descriptor resolves via seed fallback without blob root")
	_expect((visual.get("texture") as Texture2D) != null, "fallback visual carries a real texture")

	var corrupted: Dictionary = descriptor.duplicate(true)
	corrupted["sha256"] = "0".repeat(64)
	var corrupted_visual: Dictionary = adapter.resolve_snapshot(corrupted)
	_expect(bool(corrupted_visual.get("missing", false)),
		"sha mismatch still yields the placeholder (integrity gate)")

	# ---- 6. 目录卫生：临时目录清空 ----
	CacheScript.remove_tree(baked_root)

	# ---- 汇总 ----
	if _failures.is_empty():
		print("ASSET_ENTITY_MIGRATION_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		for failure in _failures:
			printerr("ASSET_ENTITY_MIGRATION_FAIL: ", failure)
		quit(1)


func _initialize() -> void:
	_run()
