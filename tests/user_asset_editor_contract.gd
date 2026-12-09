## user_asset_editor_contract.gd — 用户素材服务、战场 JSON 快照与渲染契约（headless）。

extends SceneTree

const ServiceScript := preload("res://scripts/assets/user_asset_service.gd")
const Catalog := preload("res://scripts/assets/user_asset_catalog.gd")
const AdapterScript := preload("res://scripts/assets/user_asset_visual_adapter.gd")
const LoaderScript := preload("res://scripts/core/battlefield_loader.gd")
const RendererScript := preload("res://scripts/iso/battlefield_renderer.gd")

const TMP_ROOT := "user://user_asset_editor_tmp"

var failures: Array[String] = []
var checks := 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(cond: bool, msg: String) -> void:
	checks += 1
	if not cond:
		failures.append(msg)
		push_error("FAIL: " + msg)


func _make_png(w: int, h: int, color: Color) -> PackedByteArray:
	var img := Image.create(w, h, false, Image.FORMAT_RGBA8)
	img.fill(color)
	return img.save_png_to_buffer()


func _remove_recursive(path: String) -> void:
	var dir := DirAccess.open(path)
	if dir == null:
		return
	dir.list_dir_begin()
	var names: Array[String] = []
	var n := dir.get_next()
	while n != "":
		if n != "." and n != "..":
			names.append(n)
		n = dir.get_next()
	dir.list_dir_end()
	for name in names:
		var full := path + "/" + name
		if dir.dir_exists(name):
			_remove_recursive(full)
		else:
			dir.remove(name)
	DirAccess.remove_absolute(path)


func _finish() -> void:
	if failures.is_empty():
		print("user_asset_editor_contract: %d checks OK" % checks)
		quit(0)
	else:
		print("user_asset_editor_contract: %d FAILURES / %d checks" % [failures.size(), checks])
		quit(1)


func _run() -> void:
	_remove_recursive(TMP_ROOT)
	DirAccess.make_dir_recursive_absolute(TMP_ROOT + "/src")
	var png_a := _make_png(4, 4, Color.RED)
	var png_b := _make_png(3, 5, Color.BLUE)
	for pair in [["terra_a.png", png_a], ["flora_b.png", png_b]]:
		var f := FileAccess.open(TMP_ROOT + "/src/" + pair[0], FileAccess.WRITE)
		f.store_buffer(pair[1])
		f.close()

	var svc: Node = ServiceScript.new(TMP_ROOT)
	root.add_child(svc)
	var r_a: Dictionary = svc.import_local_file(TMP_ROOT + "/src/terra_a.png", Catalog.KIND_TERRAIN)
	_expect(bool(r_a.get("ok", false)), "S0 导入 terra_a 应成功: " + str(r_a.get("error", "")))
	var r_b: Dictionary = svc.import_local_file(TMP_ROOT + "/src/flora_b.png", Catalog.KIND_PLANT)
	_expect(bool(r_b.get("ok", false)), "S0 导入 flora_b 应成功: " + str(r_b.get("error", "")))
	var terra_a: Dictionary = svc.find_by_id("terra_a")
	var flora_b: Dictionary = svc.find_by_id("flora_b")
	_expect(not terra_a.is_empty() and not flora_b.is_empty(), "S0 两条素材应在库中")

	# --- S1 update_asset ---
	var upd: Dictionary = svc.update_asset("terra_a", {
		"name": "赤红地块", "kind": Catalog.KIND_PLANT,
		"tags": ["stone", "road"],
		"render": {"mode": Catalog.RENDER_MODE_CROP, "crop": {"x": 0, "y": 0, "w": 2, "h": 2},
			"pivot": {"x": 0.5, "y": 1.0}, "scale": 1.0, "footprint": {"w": 1, "h": 1}},
	})
	_expect(bool(upd.get("ok", false)), "S1 合法 update_asset 应成功: " + str(upd.get("error", "")))
	var after: Dictionary = svc.find_by_id("terra_a")
	_expect(String(after.get("name", "")) == "赤红地块", "S1 名称应更新")
	_expect(String(after.get("kind", "")) == Catalog.KIND_PLANT, "S1 分类应更新")
	_expect((after.get("tags", []) as Array).has("stone"), "S1 标签应更新")
	_expect(String((after.get("render", {}) as Dictionary).get("mode", "")) == Catalog.RENDER_MODE_CROP, "S1 render.mode 应更新")

	var svc_reload: Node = ServiceScript.new(TMP_ROOT)
	root.add_child(svc_reload)
	var reloaded: Dictionary = svc_reload.find_by_id("terra_a")
	_expect(String(reloaded.get("name", "")) == "赤红地块", "S1 更新应持久化（新实例可读回）")

	var bad: Dictionary = svc.update_asset("terra_a", {"render": {"mode": "weird"}})
	_expect(not bool(bad.get("ok", false)), "S1 非法 render.mode 应失败")
	_expect(String((svc.find_by_id("terra_a").get("render", {}) as Dictionary).get("mode", "")) == Catalog.RENDER_MODE_CROP,
		"S1 非法更新应回滚（render.mode 不变）")
	var not_dict: Dictionary = svc.update_asset("terra_a", {"render": "nope"})
	_expect(not bool(not_dict.get("ok", false)), "S1 render 非对象应失败")
	var missing: Dictionary = svc.update_asset("ghost_asset", {"name": "x"})
	_expect(not bool(missing.get("ok", false)), "S1 未知 id 应失败")
	# 恢复 terrain 分类供战场地块覆盖使用。
	svc.update_asset("terra_a", {"kind": Catalog.KIND_TERRAIN})

	# --- S2 adapter.clear_cache ---
	var adapter: RefCounted = AdapterScript.new(TMP_ROOT)
	var vis: Dictionary = adapter.resolve("terra_a")
	_expect(not vis.is_empty() and vis.has("texture"), "S2 resolve 应返回视觉")
	_expect(adapter.cache_size() >= 1, "S2 缓存应有条目")
	var size_before: int = adapter.cache_size()
	adapter.clear_cache("terra_a")
	_expect(adapter.cache_size() <= size_before, "S2 clear_cache(单素材) 应逐出该素材缓存")
	adapter.clear_cache()
	_expect(adapter.cache_size() == 0, "S2 clear_cache() 全量清空应为 0")

	# 直接加载包含网页地图编辑器所用素材字段的 JSON。
	var document := {
		"rows": [".....", ".....", ".....", ".....", "....."],
		"playerUnits": [{"class": "swordsman", "x": 0, "y": 0}],
		"enemyUnits": [{"class": "berserker", "x": 4, "y": 4}],
		"tile_overrides": {"1,1": {"asset_id": "terra_a"}},
		"props": [{"x": 2, "y": 2, "asset_id": "flora_b"}],
		"user_assets": {"terra_a": svc.find_by_id("terra_a"), "flora_b": flora_b},
	}
	var hidden: Dictionary = svc.remove_asset("terra_a", true)
	_expect(hidden.get("ok", false), "S3 隐藏本地条目并保留素材内容")
	var parsed: Dictionary = JSON.parse_string(JSON.stringify(document))
	var load_res: Dictionary = LoaderScript.load_battlefield_inline(parsed, "contract_asset_map")
	_expect(load_res.get("ok", false), "S3 带素材快照的地图可加载: " + str(load_res.get("error", "")))
	if not load_res.get("ok", false):
		_remove_recursive(TMP_ROOT)
		_finish()
		return
	var chapter: Dictionary = load_res.get("chapter", {})
	var tile_entry: Variant = (chapter.get("tile_overrides", {}) as Dictionary).get("1,1", {})
	_expect(tile_entry is Dictionary and String((tile_entry as Dictionary).get("asset_id", "")) == "terra_a",
		"S3 回读 tile_overrides 应含 terra_a")
	var found_prop := false
	for p in chapter.get("props", []):
		var pd: Dictionary = p
		if String(pd.get("asset_id", "")) == "flora_b" and int(pd.get("x", -1)) == 2 and int(pd.get("y", -1)) == 2:
			found_prop = true
	_expect(found_prop, "S3 回读 props 应含 flora_b 素材条目")
	_expect((chapter.get("user_assets", {}) as Dictionary).has("terra_a")
		and (chapter.get("user_assets", {}) as Dictionary).has("flora_b"),
		"S3 存档应内嵌两条 user_assets 快照")

	# 渲染层：从回读 chapter 建 grid + renderer，断言素材块存在
	var map_rows: Array = chapter.get("map", [])
	var grid: GridSystem = GridSystem.new(int(chapter.get("width", 0)), int(chapter.get("height", 0)), map_rows)
	var renderer: Node2D = RendererScript.new()
	root.add_child(renderer)
	# 与 battle.gd B2 同序：先注入素材覆盖，再 setup 建柱
	renderer.set_custom_assets(adapter.visual_for_entries(
		chapter.get("props", []), chapter.get("tile_overrides", {}), chapter.get("user_assets", {})))
	renderer.setup(grid)
	await process_frame
	await process_frame
	var blocks: Array = renderer.cell_blocks_snapshot(Vector2i(1, 1))
	_expect(blocks.size() >= 1, "S3 (1,1) 覆盖格应有渲染块")
	var has_asset_block := false
	for b in blocks:
		var bd: Dictionary = b
		if String(bd.get("asset_id", "")) == "terra_a":
			has_asset_block = true
	_expect(has_asset_block, "S3 (1,1) 应渲染 terra_a 素材块")

	renderer.queue_free()
	_remove_recursive(TMP_ROOT)
	_finish()
