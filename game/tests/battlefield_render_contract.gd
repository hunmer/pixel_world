## tests/battlefield_render_contract.gd — 等距方块渲染器契约测试
##
## 跑法：godot --headless --path . --script res://tests/battlefield_render_contract.gd
## 覆盖：柱数/站立层/坐标投影/多高度拾取/水柱岸线位掩码/装饰物确定性/单格重建。

extends SceneTree

const RendererScript = preload("res://scripts/iso/battlefield_renderer.gd")
const IsoCoordsScript = preload("res://scripts/iso/iso_coords.gd")
const BlockLayoutScript = preload("res://scripts/core/block_layout.gd")

var failures: int = 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(cond: bool, msg: String) -> void:
	if cond:
		print("  ok: %s" % msg)
	else:
		failures += 1
		printerr("  FAIL: %s" % msg)


## 5×5 测试图：'. 'plain 'F'fort 'v'village 'm'mountain 'w'water '#'wall 'f'forest
func _make_grid() -> GridSystem:
	var terrain_names := {
		".": &"plain", "F": &"fort", "v": &"village", "m": &"mountain",
		"w": &"water", "#": &"wall", "f": &"forest",
	}
	var rows := [
		".....",
		".F..v",
		"..w..",
		"#..wm",
		"..f.w",
	]
	var map: Array = []
	for y in range(5):
		var line: Array = []
		var row: String = rows[y]
		for x in range(5):
			line.append(terrain_names[row.substr(x, 1)])
		map.append(line)
	return GridSystem.new(5, 5, map)


func _run() -> void:
	print("== battlefield_render_contract ==")
	var root := Node2D.new()
	var renderer: Node2D = RendererScript.new()
	root.add_child(renderer)
	var grid := _make_grid()
	renderer.setup(grid)

	# 1. 柱数 = 格子数
	_expect(renderer.column_count() == 25, "柱数=25（实际 %d）" % renderer.column_count())

	# 2. 站立层：plain2/forest2/fort3/wall4/mountain5/water1/village2
	_expect(renderer.stand_level(0, 0) == 2, "plain(0,0) 站立层=2")
	_expect(renderer.stand_level(2, 4) == 2, "forest(2,4) 站立层=2")
	_expect(renderer.stand_level(1, 1) == 3, "fort(1,1) 站立层=3")
	_expect(renderer.stand_level(0, 3) == 4, "wall(0,3) 站立层=4")
	_expect(renderer.stand_level(4, 3) == 5, "mountain(4,3) 站立层=5")
	_expect(renderer.stand_level(2, 2) == 1, "water(2,2) 站立层=1")
	_expect(renderer.stand_level(4, 1) == 2, "village(4,1) 站立层=2")
	_expect(renderer.stand_level(-1, 0) == 0, "越界站立层=0")

	# 3. coord_for == to_screen(x, y, stand_level)
	var ok := true
	for y in range(5):
		for x in range(5):
			var expect_pos: Vector2 = IsoCoordsScript.to_screen(x, y, renderer.stand_level(x, y))
			if renderer.coord_for(x, y) != expect_pos:
				ok = false
	_expect(ok, "coord_for 全图 == to_screen(x,y,stand_level)")

	# 4. sort_for 对角单调
	_expect(renderer.sort_for(0, 1) < renderer.sort_for(1, 0)
		and renderer.sort_for(1, 0) < renderer.sort_for(1, 1), "sort_for 对角单调")

	# 5. 多高度拾取（root/renderer 未进树 → global_transform=identity，直接用世界坐标）
	var hit: Vector2i = renderer.pick_world(renderer.top_center_for(3, 2))
	_expect(hit == Vector2i(3, 2), "平原柱顶点击命中 (3,2)（实际 %s）" % hit)
	var hit_m: Vector2i = renderer.pick_world(renderer.top_center_for(4, 3))
	_expect(hit_m == Vector2i(4, 3), "山顶点击命中 (4,3)（实际 %s）" % hit_m)
	var hit_w: Vector2i = renderer.pick_world(IsoCoordsScript.to_screen(4, 4, 1))
	_expect(hit_w == Vector2i(4, 4), "水面点击命中 (4,4)（实际 %s）" % hit_w)
	var hit_w2: Vector2i = renderer.pick_world(IsoCoordsScript.to_screen(2, 2, 1))
	_expect(hit_w2 == Vector2i(2, 2), "水面(2,2)点击命中（实际 %s）" % hit_w2)
	# 山体侧壁中段点击：算法只把「柱顶面」精确归属；侧壁点击落到图内其他格（可接受的退化）
	var mid: Vector2i = renderer.pick_world(IsoCoordsScript.to_screen(4, 3, 3))
	_expect(grid.in_bounds(mid.x, mid.y), "山体侧壁中段点击退化为图内有效格（实际 %s）" % mid)
	var oob: Vector2i = renderer.pick_world(IsoCoordsScript.to_screen(-3, -3, 2))
	_expect(oob == Vector2i(-1, -1), "图外拾取返回 (-1,-1)（实际 %s）" % oob)

	# 6. 水柱块结构：bed@0 + surface@1（带岸线位掩码）
	var col: Node = renderer._columns[Vector2i(2, 2)]
	var blocks: Array = col._blocks
	_expect(blocks.size() == 2, "浅水柱块数=2（bed+surface，实际 %d）" % blocks.size())
	var bed: Dictionary = blocks[0]
	var surf: Dictionary = blocks[blocks.size() - 1]
	_expect(int(bed["level"]) == 0, "湖床 level=0")
	_expect(surf.get("water_part", &"") == &"surface", "顶块 water_part=surface")
	_expect(int(surf["level"]) == 1, "水面 level=1")
	# (2,2) 四邻 (1,2)/(3,2)/(2,1)/(2,3) 全 plain → shore=1|2|4|8=15
	_expect(int(surf.get("shore_edges", -1)) == 15, "四邻全陆 → shore_edges=15（实际 %d）" % int(surf.get("shore_edges", -1)))
	# 角落水格 (4,4)：左(3,4)plain→位1、上(4,3)mountain→位2；右/下 OOB 不置位
	var corner: Array = (renderer._columns[Vector2i(4, 4)] as Node)._blocks
	var csurf: Dictionary = corner[corner.size() - 1]
	_expect(int(csurf.get("shore_edges", -1)) == 3, "角水格 shore_edges=3（左|上）（实际 %d）" % int(csurf.get("shore_edges", -1)))

	# 7. 装饰物确定性：forest 格含 prop block，occluder_class=prop，重建后贴图一致
	var forest_col: Node = renderer._columns[Vector2i(2, 4)]
	var prev_has_prop := false
	var prop_tex: Texture2D = null
	for b in (forest_col as Node)._blocks:
		if b.get("occluder_class", &"") == &"prop":
			prev_has_prop = true
			prop_tex = b["texture"]
	_expect(prev_has_prop, "森林格有装饰物 block")
	_expect(prop_tex != null and prop_tex.get_size().x > 0, "装饰物贴图有效（%s）" % str(prop_tex.get_size() if prop_tex else Vector2i.ZERO))
	var blocks_before: int = (forest_col as Node)._blocks.size()
	renderer.refresh_cell(2, 4)
	var forest_col2: Node = renderer._columns[Vector2i(2, 4)]
	var prop_tex2: Texture2D = null
	for b in (forest_col2 as Node)._blocks:
		if b.get("occluder_class", &"") == &"prop":
			prop_tex2 = b["texture"]
	_expect(prop_tex2 == prop_tex, "refresh_cell 后装饰物贴图确定性一致")
	_expect((forest_col2 as Node)._blocks.size() == blocks_before, "refresh_cell 块数不变")
	_expect(renderer.column_count() == 25, "refresh_cell 后柱数仍 25")

	# 8. 单格地形变更：water → mountain（stand_level 1→5）
	(grid.tiles[2][2] as Dictionary)["type"] = &"mountain"
	renderer.refresh_cell(2, 2)
	_expect(renderer.stand_level(2, 2) == 5, "水→山后站立层=5")
	var mhit: Vector2i = renderer.pick_world(IsoCoordsScript.to_screen(2, 2, 5))
	_expect(mhit == Vector2i(2, 2), "变更后山顶点击命中 (2,2)（实际 %s）" % mhit)
	var mblocks: Array = (renderer._columns[Vector2i(2, 2)] as Node)._blocks
	var no_water := true
	for b in mblocks:
		if b.has("water_part"):
			no_water = false
	_expect(no_water and mblocks.size() == 5, "水→山后无水块且块数=5（实际 %d）" % mblocks.size())

	# 9. 显式 block_layout：全地形同平面 / 独立多高度 / 水面不填湖床 / 空白拾取
	_test_explicit_layout(root, grid)

	# 10. setup(null) 安全（编辑器空模型路径）
	renderer.setup(null)
	_expect(renderer.column_count() == 0 and renderer.grid == null, "setup(null) 清空且不崩")

	# 11. 调色板预览 blocks（编辑器 tile_preview 用）
	var expect_counts := {&"plain": 2, &"forest": 3, &"mountain": 5, &"water": 2, &"fort": 4, &"village": 3, &"wall": 4}
	for t in expect_counts.keys():
		var pblocks: Array = RendererScript.preview_blocks(t)
		var prev_all_tex := true
		for b in pblocks:
			if b.get("texture", null) == null:
				prev_all_tex = false
		_expect(pblocks.size() == int(expect_counts[t]), "preview %s 块数=%d（期望 %d）" % [t, pblocks.size(), int(expect_counts[t])])
		_expect(prev_all_tex, "preview %s 贴图全非空" % t)
	var water_preview: Array = RendererScript.preview_blocks(&"water")
	_expect(abs(float(water_preview[1]["modulate"].a) - 0.38) < 0.001, "水面预览 alpha=0.38")
	var wall_preview: Array = RendererScript.preview_blocks(&"wall")
	_expect(abs(float(wall_preview[0]["modulate"].r) - 0.58) < 0.001, "墙体预览 tint r=0.58")
	var forest_preview: Array = RendererScript.preview_blocks(&"forest")
	var palette_has_prop := false
	for b in forest_preview:
		if b.get("occluder_class", &"") == &"prop":
			palette_has_prop = true
	_expect(palette_has_prop, "森林预览含装饰物")

	if failures == 0:
		print("BATTLEFIELD_RENDER_CONTRACT_OK")
		quit(0)
	else:
		printerr("BATTLEFIELD_RENDER_CONTRACT_FAILED: %d 处失败" % failures)
		quit(1)


func _test_explicit_layout(root: Node2D, grid: GridSystem) -> void:
	# 全地形在显式布局中都画 0..z 实心柱；z=0 时恰好一个地形块。森林装饰仍允许作为独立 prop。
	# 用户验收定稿：选 4x4x4 就要视觉上填满，陆地不再只画悬浮顶块。
	var plane: Node2D = RendererScript.new()
	root.add_child(plane)
	for terrain_id: StringName in TerrainData.TERRAIN.keys():
		var one_grid := GridSystem.new(1, 1, [[terrain_id]])
		plane.set_block_layout(BlockLayoutScript.create(1, 1))
		plane.setup(one_grid)
		_expect(plane.stand_level(0, 0) == 0, "显式平面 %s stand_level=0" % terrain_id)
		var terrain_blocks: Array = []
		var prop_blocks: Array = []
		for block: Dictionary in (plane._columns[Vector2i.ZERO] as Node)._blocks:
			if block.get("occluder_class", &"terrain") == &"prop":
				prop_blocks.append(block)
			else:
				terrain_blocks.append(block)
		_expect(terrain_blocks.size() == 1 and int(terrain_blocks[0].get("level", -1)) == 0,
			"显式平面 %s 仅一个 z=0 地形块" % terrain_id)
		_expect(terrain_blocks[0].get("water_part", &"") != &"bed", "显式平面 %s 不填湖床" % terrain_id)
		if terrain_id == &"fort" or terrain_id == &"village":
			_expect(prop_blocks.is_empty(), "显式平面 %s 不附带默认装饰" % terrain_id)
		var top: Vector2 = plane.top_center_for(0, 0)
		_expect(top == IsoCoordsScript.to_screen(0, 0, 0) + Vector2(0, -2),
			"显式平面 %s 顶面中心使用真实贴图偏移" % terrain_id)
		_expect(plane.pick_world(top) == Vector2i.ZERO, "显式平面 %s 顶面中心可命中" % terrain_id)
		_expect(plane.pick_world(top + Vector2(0, -9)) == Vector2i(-1, -1),
			"显式平面 %s 顶面外空白不 fallback" % terrain_id)
	plane.free()

	var prop_plane: Node2D = RendererScript.new()
	root.add_child(prop_plane)
	prop_plane.set_block_layout(BlockLayoutScript.create(1, 1))
	prop_plane.set_custom_props([{
		"x": 0,
		"y": 0,
		"texture": "res://tiles/trees/apple_tree.png",
	}])
	prop_plane.setup(GridSystem.new(1, 1, [[&"village"]]))
	var explicit_prop_blocks: Array = []
	for block: Dictionary in (prop_plane._columns[Vector2i.ZERO] as Node)._blocks:
		if block.get("occluder_class", &"terrain") == &"prop":
			explicit_prop_blocks.append(block)
	_expect(explicit_prop_blocks.size() == 1, "显式布局明确放置的植物仍显示")
	prop_plane.free()

	var layout: Dictionary = BlockLayoutScript.create(5, 5)
	BlockLayoutScript.set_z(layout, Vector2i(1, 0), 1)
	BlockLayoutScript.set_z(layout, Vector2i(4, 4), 7)
	BlockLayoutScript.set_z(layout, Vector2i(4, 3), 16)
	var empty_cell := Vector2i(0, 4)
	layout["cells"][empty_cell.y * 5 + empty_cell.x]["empty"] = true
	var normalized := BlockLayoutScript.normalize(layout, 5, 5)
	_expect(normalized.get("ok", false), "允许显式空格")
	layout = normalized.get("layout", layout)
	var explicit_renderer: Node2D = RendererScript.new()
	root.add_child(explicit_renderer)
	explicit_renderer.set_block_layout(layout)
	explicit_renderer.setup(grid)
	_expect(explicit_renderer.has_explicit_block_layout(), "renderer 进入显式布局模式")
	_expect(explicit_renderer.stand_level(1, 0) == 1
		and explicit_renderer.stand_level(4, 4) == 7
		and explicit_renderer.stand_level(4, 3) == 16, "显式多 z 高度贯通 stand_level")
	var low_blocks: Array = (explicit_renderer._columns[Vector2i(0, 0)] as Node)._blocks
	var empty_blocks: Array = (explicit_renderer._columns[empty_cell] as Node)._blocks
	_expect(empty_blocks.is_empty(), "显式空格没有方块，与普通 z=0 格区分")
	var high_blocks: Array = (explicit_renderer._columns[Vector2i(4, 3)] as Node)._blocks
	var water_blocks: Array = (explicit_renderer._columns[Vector2i(4, 4)] as Node)._blocks
	var pillar_ok := low_blocks.size() == 1
	if high_blocks.size() == 17:
		for lvl in range(17):
			if int(high_blocks[lvl].get("level", -1)) != lvl:
				pillar_ok = false
	else:
		pillar_ok = false
	_expect(pillar_ok,
		"不同 z 的陆地画成 0..z 实心柱（z=0 → 1 块，z=16 → 17 块逐层 0..16）")
	var water_surface: Array = water_blocks.filter(func(block: Dictionary) -> bool:
		return block.get("water_part", &"") == &"surface")
	var water_bed: Array = water_blocks.filter(func(block: Dictionary) -> bool:
		return block.get("water_part", &"") == &"bed")
	_expect(water_surface.size() == 1 and int(water_surface[0].level) == 7 and water_bed.is_empty(),
		"高 z 水面只有一层 surface，无湖床（实际 %s）" % str(water_blocks))
	var high_top: Vector2 = explicit_renderer.top_center_for(4, 3)
	_expect(high_top == IsoCoordsScript.to_screen(4, 3, 16) + Vector2(0, -2),
		"多 z 顶面中心与真实顶块一致")
	_expect(explicit_renderer.pick_world(high_top) == Vector2i(4, 3), "多 z 高块顶面命中")
	# (0,0) z0 与前列 (1,0) z1 的顶面重叠；绘制次序后者在前，必须命中 (1,0)。
	var overlap: Vector2 = (explicit_renderer.top_center_for(0, 0) + explicit_renderer.top_center_for(1, 0)) * 0.5
	_expect(explicit_renderer.pick_world(overlap) == Vector2i(1, 0), "重叠顶面按真实绘制次序命中前列")
	_expect(explicit_renderer.y_sort_enabled, "单块层启用 Y-sort，刷新顺序不改变遮挡")
	var back_before: Node = explicit_renderer._columns[Vector2i(0, 0)]
	var front: Node = explicit_renderer._columns[Vector2i(1, 0)]
	explicit_renderer.refresh_cell(0, 0)
	var back_after: Node = explicit_renderer._columns[Vector2i(0, 0)]
	_expect(back_after != back_before and back_after.get_index() > front.get_index()
		and explicit_renderer.sort_for(0, 0) < explicit_renderer.sort_for(1, 0),
		"反向刷新虽追加节点，仍由稳定 sort_for 键决定前后层级")
	_expect(explicit_renderer.pick_world(overlap) == Vector2i(1, 0),
		"反向单格刷新后重叠顶面仍命中前列")
	explicit_renderer.free()

	var renderer_3d: Node2D = RendererScript.new()
	root.add_child(renderer_3d)
	renderer_3d._ensure_terrain_3d()
	renderer_3d.set_block_layout(layout)
	renderer_3d.setup(grid)
	_expect((renderer_3d._terrain_3d._cells[empty_cell].blocks as Array).is_empty(), "3D 显式空格没有方块")
	var cell_3d: Dictionary = renderer_3d._terrain_3d._cells[Vector2i(4, 3)]
	var pillar_3d_ok := int(cell_3d.stand_level) == 16 and (cell_3d.blocks as Array).size() == 17
	if pillar_3d_ok:
		for lvl in range(17):
			if int((cell_3d.blocks as Array)[lvl].level) != lvl:
				pillar_3d_ok = false
	_expect(pillar_3d_ok, "3D 显式高块同样画 0..z 实心柱（17 层逐层 0..16）")
	var water_3d: Dictionary = renderer_3d._terrain_3d._cells[Vector2i(4, 4)]
	_expect(water_3d.surface_level == 6.5 and water_3d.blocks[0].render_offset == Vector2.ZERO,
		"默认水面只下沉半层，保持逻辑高度 7")
	_expect((water_3d.blocks as Array).size() == 1
		and water_3d.blocks[0].get("water_part", &"") == &"surface", "3D 显式水面同样无湖床")

	var tile_image := Image.create(32, 32, false, Image.FORMAT_RGBA8)
	tile_image.fill_rect(Rect2i(2, 2, 28, 28), Color.SANDY_BROWN)
	tile_image.set_pixel(15, 15, Color.TRANSPARENT)
	var tile_visual := {"asset_id": "contract_sand", "texture": ImageTexture.create_from_image(tile_image)}
	renderer_3d.set_custom_assets([
		{"x": 4, "y": 4, "layer": "tile", "visual": tile_visual},
		{"x": 4, "y": 3, "layer": "tile", "visual": tile_visual},
		{"x": empty_cell.x, "y": empty_cell.y, "layer": "tile", "visual": tile_visual},
	])
	renderer_3d.rebuild_all()
	var covered_pillar: Array = renderer_3d.cell_blocks_snapshot(Vector2i(4, 3))
	var levels := covered_pillar.map(func(block: Dictionary) -> int: return block.level)
	_expect(levels == range(17), "自定义贴图的 3D 高柱仍连续覆盖 0..16 层")
	var opaque_faces := covered_pillar.all(func(block: Dictionary) -> bool:
		return (
			block.get("asset_id") == "contract_sand"
			and block.get("terrain_override_faces", false)
			and block.texture.get_image().detect_alpha() == Image.ALPHA_NONE
		)
	)
	_expect(not covered_pillar.is_empty() and opaque_faces, "自定义贴图透明像素不会在 3D 柱面形成孔洞")
	_expect(renderer_3d.cell_blocks_snapshot(empty_cell).is_empty(), "自定义贴图不会填实显式空气格")
	var water_column: Array = renderer_3d.cell_blocks_snapshot(Vector2i(4, 4))
	_expect(water_column.back().level == 6.5 and water_column.front().level == -0.5
		and renderer_3d.stand_level(4, 4) == 7, "自定义水柱连续下沉半层，逻辑层不变")
	var camera := preload("res://scripts/iso/isometric_camera_3d.gd").new()
	root.remove_child(renderer_3d)
	self.root.add_child(renderer_3d)
	self.root.add_child(camera)
	camera.make_current()
	renderer_3d.set_block_layout(BlockLayoutScript.create(2, 1))
	renderer_3d.set_custom_assets([{"x": 0, "y": 0, "layer": "tile", "visual": tile_visual}])
	renderer_3d.setup(GridSystem.new(2, 1, [[&"water", &"plain"]]))
	var terrain: Node = renderer_3d._terrain_3d
	_expect(terrain._visible_surface_level(Vector2i.RIGHT) - terrain._visible_surface_level(Vector2i.ZERO) == 0.5,
		"零层山溪与岸边高差半格")
	var surface: Vector2 = renderer_3d.top_center_for(0, 0)
	_expect(renderer_3d.pick_cell(surface, self.root.get_visible_rect().size) == Vector2i.ZERO, "负半层水面可拾取")
	terrain.spawn_water_ripple(Vector2i.ZERO, Vector2.ZERO, &"rain", 1.0, 32.0)
	_expect(is_equal_approx(terrain._water_ripples[0].position.y, -0.5 * terrain.IsoProjection.LEVEL_HEIGHT + 0.004),
		"涟漪跟随下沉的水面")
	camera.free()
	renderer_3d.free()
