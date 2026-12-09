## prepare_house_demo.gd — 生成独立房屋室内验收地图，不读取或修改用户素材库。
## godot --headless --path . --script res://tools/prepare_house_demo.gd
extends SceneTree
const House = preload("res://scripts/assets/builtin_house_assets.gd")
const BlockLayout = preload("res://scripts/core/block_layout.gd")
const Catalog = preload("res://scripts/assets/user_asset_catalog.gd")
const Loader = preload("res://scripts/core/battlefield_loader.gd")
const OUTPUT := "res://data/battlefields/house_interior_demo.json"

func _initialize() -> void:
	call_deferred("_prepare")

func _prepare() -> void:
	var descriptor: Dictionary = House.snapshot()
	var errors: Array = Catalog.validate_descriptor(descriptor, "house_interior_demo")
	if not errors.is_empty():
		_fail("素材无效：%s" % "; ".join(errors))
		return
	var id: String = descriptor["id"]
	var rows: Array[String] = []
	rows.resize(12)
	rows.fill(".".repeat(14))
	var document := {
		"id": "house_interior_demo",
		"name": "宽敞房屋：室内与门口验收",
		"description": "6×6单层房屋：室内可走、墙和家具阻挡；缩放≥1.8展示内部，≤1.5恢复外观。门在南侧中部。",
		"rows": rows,
		"legend": Loader.DEFAULT_LEGEND,
		"hosting": false,
		"block_layout": BlockLayout.create(14, 12),
		"user_assets": {id: descriptor},
		"buildings": [{"instance_id": "house_001", "asset_id": id, "x": 4, "y": 3, "rotation": 0}],
		"playerUnits": [{"class": "swordsman", "name": "室内友军", "level": 3, "x": 7, "y": 6}],
		"enemyUnits": [{"class": "berserker", "name": "门外敌军", "level": 3, "x": 7, "y": 9}],
	}
	var checked: Dictionary = Loader.load_battlefield_inline(document, "house_interior_demo")
	if not bool(checked.get("ok", false)):
		_fail("地图无效：%s" % checked.get("error", ""))
		return
	var output := FileAccess.open(OUTPUT, FileAccess.WRITE)
	if output == null:
		_fail("无法写入：%s" % OUTPUT)
		return
	output.store_string(JSON.stringify(document, "\t") + "\n")
	output.close()
	print("HOUSE_DEMO_PASS: ", OUTPUT, " sha256=", descriptor["sha256"])
	quit(0)

func _fail(message: String) -> void:
	push_error("[HouseDemo] " + message)
	quit(1)
