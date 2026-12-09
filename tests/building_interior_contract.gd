## building_interior_contract.gd — 室内 schema、旋转、阻挡、寻路与战场 JSON 加载。
extends SceneTree
const Interior = preload("res://scripts/core/building_interior.gd")
const Layout = preload("res://scripts/core/building_layout.gd")
const Catalog = preload("res://scripts/assets/user_asset_catalog.gd")
const BlockLayout = preload("res://scripts/core/block_layout.gd")
const Loader = preload("res://scripts/core/battlefield_loader.gd")
const Grid = preload("res://scripts/systems/grid_system.gd")

var checks: int = 0
var failures: int = 0

func _initialize() -> void:
	call_deferred("_run")

func expect(condition: bool, message: String) -> void:
	checks += 1
	if not condition:
		failures += 1
		printerr("INTERIOR_FAIL: " + message)

func house() -> Dictionary:
	var render: Dictionary = Catalog.default_render()
	render["direction_mode"] = "four_directions"
	render["footprint"] = {"w": 6, "h": 6}
	render["interior"] = {"enabled": true, "rows": ["######", "#....#", "#.F..#", "#....#", "#....#", "##D###"], "reveal_zoom": 1.8, "hide_zoom": 1.5}
	return Catalog.make_descriptor("house", "building", "房屋", [], "sheet.png", "a".repeat(64), 100, 2048, 512, render)

func _run() -> void:
	var descriptor: Dictionary = house()
	var interior: Dictionary = descriptor["render"]["interior"]
	expect(Catalog.validate_descriptor(descriptor, "house").is_empty(), "合法房屋描述符")
	for kind: String in ["rows_missing", "row_count", "row_width", "character", "open_edge", "door_missing", "inner_door", "corner_door", "disconnected", "nan", "inverted", "enabled_type"]:
		var bad: Dictionary = interior.duplicate(true)
		match kind:
			"rows_missing": bad.erase("rows")
			"row_count": bad["rows"].pop_back()
			"row_width": bad["rows"][1] = "#...#"
			"character": bad["rows"][1] = "#..X.#"
			"open_edge": bad["rows"][0] = "##.###"
			"door_missing": bad["rows"][5] = "######"
			"inner_door": bad["rows"][1] = "#D...#"
			"corner_door": bad["rows"][0] = "D#####"
			"disconnected": bad["rows"][4] = "######"
			"nan": bad["reveal_zoom"] = NAN
			"inverted": bad["hide_zoom"] = 2.0
			"enabled_type": bad["enabled"] = "yes"
		expect(not Interior.validate(bad, {"w": 6, "h": 6}).is_empty(), "拒绝非法室内 " + kind)
	var assets: Dictionary = {"house": descriptor}
	for rotation: int in 4:
		var entry: Dictionary = {"instance_id": "house1", "asset_id": "house", "x": 2, "y": 2, "rotation": rotation}
		expect(Layout.occupied_cells(entry, assets).size() == 36, "四向保持完整36格占地")
		var blocks: Array[Vector2i] = Layout.blocking_cells(entry, assets)
		expect(blocks.size() == 20, "四向仅19墙+1家具阻挡")
		var door: Vector2i = Interior.cell_at(entry, Vector2i(2, 5), Vector2i(6, 6))
		var floor: Vector2i = Interior.cell_at(entry, Vector2i(2, 4), Vector2i(6, 6))
		var furniture: Vector2i = Interior.cell_at(entry, Vector2i(2, 2), Vector2i(6, 6))
		expect(not blocks.has(door) and not blocks.has(floor) and blocks.has(furniture), "门地板可走家具阻挡")
		var expected_doors: Array[Vector2i] = [Vector2i(4, 7), Vector2i(2, 4), Vector2i(5, 2), Vector2i(7, 5)]
		expect(door == expected_doors[rotation], "门按顺时针旋转映射")
		var rows: Array[String] = []
		rows.resize(12)
		rows.fill("............")
		var json := {
			"rows": rows,
			"block_layout": BlockLayout.create(12, 12),
			"user_assets": assets,
			"buildings": [entry],
			"playerUnits": [{"class": "swordsman", "x": floor.x, "y": floor.y}],
			"enemyUnits": [{"class": "berserker", "x": 11, "y": 11}],
		}
		var loaded: Dictionary = Loader.load_battlefield_inline(JSON.parse_string(JSON.stringify(json)), "interior_test")
		expect(loaded.get("ok", false), "含室内角色地图可加载: %s" % loaded.get("error", ""))
		if not loaded.get("ok", false):
			continue
		var chapter: Dictionary = loaded["chapter"]
		expect(chapter["user_assets"]["house"]["render"]["interior"] == interior, "室内元数据JSON往返保留")
		var grid := Grid.new(12, 12, chapter["map"])
		grid.apply_buildings(chapter["buildings"], chapter["user_assets"])
		var outside: Vector2i = door + (door - floor)
		var path: Array = grid.find_path(outside, floor, &"foot", 30)
		expect(not path.is_empty(), "角色经门进入室内寻路")
		expect(grid.find_path(outside, furniture, &"foot", 30).is_empty(), "家具不可成为寻路终点")
		var changed_json: Dictionary = json.duplicate(true)
		changed_json["user_assets"]["house"]["render"]["interior"]["rows"][0] = "......"
		expect(not Loader.load_battlefield_inline(changed_json, "invalid_interior").get("ok", true), "地图加载严格拒绝非法室内快照")
		var overlapping := json.duplicate(true)
		overlapping["buildings"].append({"instance_id": "house2", "asset_id": "house", "x": 3, "y": 3, "rotation": 0})
		expect(not Loader.load_battlefield_inline(overlapping).get("ok", true), "全占地建筑重叠仍拒绝")
		var nonflat := json.duplicate(true)
		nonflat.erase("block_layout")
		var first_row: String = nonflat.rows[2]
		nonflat.rows[2] = first_row.substr(0, 2) + "m" + first_row.substr(3)
		expect(not Loader.load_battlefield_inline(nonflat).get("ok", true), "无显式高度时检测实际地形站立高度不平")
		var blocked := json.duplicate(true)
		blocked["playerUnits"][0]["x"] = furniture.x
		blocked["playerUnits"][0]["y"] = furniture.y
		expect(not Loader.load_battlefield_inline(blocked).get("ok", true), "拒绝角色压家具")
		BlockLayout.set_z(json["block_layout"], Vector2i(2, 2), 1)
		expect(not Loader.load_battlefield_inline(json).get("ok", true), "可进入房屋拒绝不平底面")
	var old: Dictionary = descriptor.duplicate(true)
	old["render"].erase("interior")
	var entry: Dictionary = {"instance_id": "old", "asset_id": "old", "x": 0, "y": 0, "rotation": 0}
	expect(Layout.blocking_cells(entry, {"old": old}).size() == 36, "旧建筑保持全占地阻挡")
	var disabled: Dictionary = descriptor.duplicate(true)
	disabled["render"]["interior"] = {"enabled": false}
	expect(Layout.blocking_cells(entry, {"old": disabled}).size() == 36, "关闭入内恢复旧行为")
	print("BUILDING_INTERIOR_CONTRACT %s checks=%d" % ["PASS" if failures == 0 else "FAIL", checks])
	quit(0 if failures == 0 else 1)
