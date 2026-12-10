## asset_entity_migration_contract.gd — 素材实体迁移布局契约
##
## 验证 docs/asset_entity_migration.md 的核心布局不变量：
##   1. 游戏侧只保留「静态能力」资产（registry/manifest/recipe 等小型 JSON）；
##      图集与建筑 sheet 的位图实体由 game-archive 服务端种子内容持有
##      （同仓库 game-archive/server/seed/content，在 Godot 工程之外；
##      目录由 tactics-studio 改名而来，历史资料沿用旧名）。
##   2. 消费入口全部原位读取（FileAccess/绝对路径），无客户端内容副本。
##   3. 内容寻址完整性：registry 的 sha256 与种子实体字节一致（迁移零改字节）。
extends SceneTree


const FreeCharacterSheet := preload("res://scripts/characters/free_character_sheet.gd")
const BuiltinWatchtower := preload("res://scripts/assets/builtin_building_assets.gd")
const BuiltinHouse := preload("res://scripts/assets/builtin_house_assets.gd")
const Adapter := preload("res://scripts/assets/user_asset_visual_adapter.gd")
const ServiceScript := preload("res://scripts/assets/user_asset_service.gd")
const CacheScript := preload("res://scripts/studio/studio_blob_cache.gd")
const Resolver := preload("res://scripts/studio/seed_content_resolver.gd")
const SeedPack := preload("res://scripts/studio/seed_content_pack.gd")

const SEED_ROOT := "res://game-archive/server/seed/content/"
const LEGACY_SEED_ROOT := "res://tactics-studio/server/seed/content/"
const LEGACY_SHEET_DIR := "res://assets/characters/story_cast/"
const LEGACY_TOWER_PNG := "res://assets/buildings/medieval_watchtower/sheet.png"
const TOWER_PROVENANCE := LEGACY_TOWER_PNG

var _checks := 0
var _failures: PackedStringArray = []


func _expect(ok: bool, label: String) -> void:
	_checks += 1
	if not ok:
		_failures.append(label)


func _check_media_catalog() -> void:
	var seed_dir := SeedPack.source_dir()
	_expect(not seed_dir.is_empty(), "sibling archive source seed directory exists")
	if seed_dir.is_empty():
		return
	var decoded: Variant = JSON.parse_string(FileAccess.get_file_as_string(seed_dir.path_join("media_manifest.json")))
	_expect(decoded is Dictionary and decoded.get("version") == 1 and decoded.get("files") is Array,
		"built-in media catalog has version 1 and a file list")
	if not decoded is Dictionary or not decoded.get("files") is Array:
		return
	var paths := {}
	for raw: Variant in decoded["files"]:
		_expect(raw is Dictionary, "every media entry is an object")
		if not raw is Dictionary:
			continue
		var relative := String(raw.get("path", ""))
		var safe := not relative.is_empty() and not relative.is_absolute_path() and relative == relative.simplify_path()
		safe = safe and not relative.begins_with("../") and relative != ".." and not relative.contains("\\")
		_expect(safe and not paths.has(relative), "unique relative media path: " + relative)
		if not safe:
			continue
		paths[relative] = true
		var source := seed_dir.path_join(relative)
		var input := FileAccess.open(source, FileAccess.READ)
		_expect(input != null and input.get_length() == int(raw.get("bytes", -1)), "media size: " + relative)
		_expect(FileAccess.get_sha256(source) == String(raw.get("sha256", "!")), "media SHA-256: " + relative)
		_expect(not FileAccess.file_exists("res://assets/" + relative), "no duplicate in assets: " + relative)
	for sample: String in ["audio/ambience/amb_ashen_pillars.mp3", "audio/bgm/bgm_menu_title.mp3",
			"audio/sfx/combat/sfx_crit.wav", "audio/voice/cut/voice_hero_attack.wav",
			"bg/home-background.png", "bg/battle_pine_clearing.webp", "characters/busts/hero.png",
			"characters/expressions/hero.webp", "characters/story_cast/hero.png",
			"buildings/spacious_house/variants/sheet_brick.png", "ui/items/01.png", "ui/equipment/11.png",
			"ui/skills/01.png", "ui/status/buff.png"]:
		_expect(paths.has(sample), "catalog includes: " + sample)


func _run() -> void:
	_check_media_catalog()
	var png := "res://assets/ui/equipment/11.png"
	var webp := "bg/battle_pine_clearing.webp"
	var seed_root := SeedPack.source_dir()
	_expect(Resolver.resolve(png) == seed_root.path_join("ui/equipment/11.png"), "legacy icon resolves to the archive")
	_expect(Resolver.load_texture(png) != null, "migrated equipment PNG decodes")
	_expect(Resolver.load_texture(webp) != null, "migrated background WebP decodes")
	_expect(Resolver.load_audio("res://assets/audio/bgm/bgm_menu_title.mp3") is AudioStreamMP3,
		"migrated music MP3 decodes")
	_expect(Resolver.load_audio(SEED_ROOT + "audio/sfx/combat/sfx_crit.wav") is AudioStreamWAV,
		"migrated sound effect WAV decodes")
	_expect(Resolver.resolve("res://assets/does_not_exist.png") == "", "unknown media resolves to empty")
	# ---- 1. 实体迁移：种子目录持有全部角色图集，旧 Godot 目录只留 manifest ----
	var seed_dir := seed_root.path_join("characters/story_cast")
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
	_expect(tower_src.begins_with(SEED_ROOT),
		"watchtower sheet source is seed content")
	var tower_path := Resolver.resolve(tower_src)
	_expect(FileAccess.file_exists(tower_path), "watchtower sheet exists in seed content")
	_expect(FileAccess.file_exists(LEGACY_TOWER_PNG) == false,
		"legacy watchtower path no longer holds the sheet")
	_expect(ServiceScript.compute_sha256_hex(FileAccess.get_file_as_bytes(tower_path))
		== BuiltinWatchtower.SHEET_SHA256, "watchtower seed bytes keep the calibrated sha256")
	var house_src: String = BuiltinHouse.SHEET_PNG
	_expect(house_src.begins_with(SEED_ROOT),
		"house sheet source is seed content")
	_expect(FileAccess.file_exists(Resolver.resolve(house_src)), "house sheet exists in seed content")

	# ---- 5. 视觉适配器：历史来源标识 → 种子内容兜底（sha 核对仍生效） ----
	var mapped: String = Adapter.seed_content_building_path(TOWER_PROVENANCE)
	_expect(mapped.is_absolute_path() and mapped.begins_with(seed_root.path_join("buildings/")),
		"legacy building image maps into seed content")
	_expect(FileAccess.file_exists(mapped), "mapped tower sheet file exists")
	var direct_mapped: String = Adapter.seed_content_building_path(
		"res://game-archive/server/seed/content/buildings/medieval_watchtower/sheet.png")
	_expect(direct_mapped == mapped, "seed-content image id maps to the same file (no double prefix)")
	var legacy_mapped: String = Adapter.seed_content_building_path(
		LEGACY_SEED_ROOT + "buildings/medieval_watchtower/sheet.png")
	_expect(legacy_mapped == mapped,
		"tactics-studio 历史前缀的来源标识映射到同一实体（改名前旧战场 JSON 兼容）")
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
