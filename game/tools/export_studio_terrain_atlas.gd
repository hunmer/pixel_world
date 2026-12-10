## export_studio_terrain_atlas.gd — Web 3D 地形面像素材质图集导出（game-archive Map3DView 用）
##
## 从游戏实际 3D 柱地形渲染管线（isometric_terrain_3d.gd 的斜面 UV）反采样
## 生成方形材质图集，写入 game-archive/src/features/maps/terrain-atlas.png
## + terrain-atlas.json。不修改 Map3DView、不引入新素材、不动 terrain seed 图。
##
## 用法（Windows）：
##   D:/Godot/Godot_v4.7.2-stable_win64.exe --headless --path game \
##     --script res://tools/export_studio_terrain_atlas.gd            # 导出
##   … --script res://tools/export_studio_terrain_atlas.gd -- --check # 复现校验
##
## 渲染选材（与 isometric_terrain_3d.gd:487-491 一致）：
##   列0 顶面 = 顶块 top 贴图（TOP_UV 菱形，游戏 +X/-X/+Z/-Z 四向共用）；
##   列1 侧面A = 较低层 column 贴图右带（RIGHT_SIDE_UV，游戏 +X 与 +Z 面）；
##   列2 侧面B = 较低层 column 贴图左带（LEFT_SIDE_UV，游戏 -X 与 -Z 面）。
##   water 行：顶面 = 湖床(moist_soil top) + 程序水面 mask 以 0.38 alpha 合成
##   （preview_blocks water 分支同源）；侧面 = 湖床贴图侧带（水柱在游戏里
##   无 column 块，岸壁视觉即湖床侧壁）。
##   wall 行：整行乘 TERRAIN_STYLES 同款灰蓝 tint（preview_blocks modulate）。
##
## UV 朝向约定（方格 (u,v)，u=0..1 水平、v=0..1 顶→底，均站在面外看）：
##   顶面：游戏 quad 顶点序 top[0..3]（NW,NE,SE,SW）↔ TOP_UV[(16,6),(32,14),
##   (16,22),(0,14)]；方格 (u,v)=(0,0)↔NW/(16,6)、(1,0)↔NE/(32,14)、
##   (1,1)↔SE/(16,22)、(0,1)↔SW/(0,14)。
##   侧面A（+X 面 quad [NE,SE,SE+d,NE+d]）：(0,0)↔(32,14)、(1,0)↔(16,22)、
##   (1,1)↔(16,32)、(0,1)↔(32,24)。
##   侧面B（-X 面 quad [SW,NW,NW+d,SW+d]）：(0,0)↔(0,14)、(1,0)↔(16,22)、
##   (1,1)↔(16,32)、(0,1)↔(0,24)。
##   三组 UV 四边形均为平行四边形（仿射映射，无三角形接缝），反采样为
##   最近邻（保像素风）；采样点落透明区时向面内最近非透明像素靠（无孔洞）。
##
## JSON 契约（Web 端读取）：{ "tileSize": 32, "columns": 3,
##   "terrainIds": [null, "<terrainId>", …] }；行序与 terrainIds 一致，
## 行 0 = null 纯白 fallback；PNG top-to-bottom 存行，每行三列。
extends SceneTree

const ArchivePaths := preload("res://scripts/studio/archive_paths.gd")
const OUTPUT_DIR := "src/features/maps"
const ATLAS_PNG := "terrain-atlas.png"
const ATLAS_JSON := "terrain-atlas.json"
const TILE := 32

## isometric_terrain_3d.gd:10-12 的斜面 UV（角点序 = quad 顶点序）。
const TOP_CORNERS := [Vector2(16, 6), Vector2(32, 14), Vector2(16, 22), Vector2(0, 14)]
const RIGHT_SIDE_CORNERS := [Vector2(32, 14), Vector2(16, 22), Vector2(16, 32), Vector2(32, 24)]
const LEFT_SIDE_CORNERS := [Vector2(0, 14), Vector2(16, 22), Vector2(16, 32), Vector2(0, 24)]

const BattlefieldRendererScript := preload("res://scripts/iso/battlefield_renderer.gd")

var _report: PackedStringArray = []


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	var output_dir := ArchivePaths.source_path(OUTPUT_DIR)
	if output_dir.is_empty() or not DirAccess.dir_exists_absolute(output_dir):
		_finish(PackedStringArray(["无法打开同仓库的 game-archive 地形图集目录"]))
		return
	if "--check" in OS.get_cmdline_user_args():
		_run_check(output_dir)
		return
	var terrain_ids: Array = BattlefieldRendererScript.TERRAIN_STYLES.keys()
	terrain_ids.sort_custom(func(a, b): return String(a) < String(b))
	var rows: Array = []   # 每项 {id: Variant(null|StringName), cells: [Image×3]}
	rows.append(_fallback_row())
	for terrain in terrain_ids:
		var cells := _compose_row(terrain)
		if cells.is_empty():
			_fail("%s: 行合成失败" % String(terrain))
			_finish(1)
			return
		rows.append({"id": String(terrain), "cells": cells})
	var failures := _write_atlas(rows, output_dir)
	_finish(failures)


func _run_check(output_dir: String) -> void:
	var failures: PackedStringArray = []
	var png_path := output_dir.path_join(ATLAS_PNG)
	var json_path := output_dir.path_join(ATLAS_JSON)
	var expected := _build_atlas_bytes()
	var on_disk := FileAccess.get_file_as_bytes(png_path)
	if expected.is_empty() or expected != on_disk:
		failures.append("PNG 与盘上产物不一致（recomputed %d bytes vs disk %d bytes）" % [
			expected.size(), on_disk.size()])
	else:
		_report.append("PNG bytes=%d 与盘上一致" % on_disk.size())
	var json_expected := _build_json_text()
	var json_disk := FileAccess.get_file_as_string(json_path)
	if json_expected != json_disk:
		failures.append("JSON 与盘上产物不一致")
	else:
		_report.append("JSON %d 字节与盘上一致" % json_disk.length())
	_finish(failures)


## 单行合成：[顶面, 侧面A(右带), 侧面B(左带)]，各 32x32 无透明孔洞。
func _compose_row(terrain: StringName) -> Array:
	var is_water := terrain == &"water"
	var blocks: Array = BattlefieldRendererScript.preview_blocks(terrain, false, is_water)
	if blocks.is_empty():
		push_error("[terrain-atlas] %s 无预览块" % String(terrain))
		return []
	var tint: Color = blocks[blocks.size() - 1].get("modulate", Color.WHITE)
	var top_image := _blocks_to_flat_image(blocks, is_water)
	if top_image == null:
		return []
	# 较低层 column 块：非 water 柱取 blocks[0]（lvl0 侧壁带最完整）；
	# water 无 column 块，用湖床顶贴图自身的侧壁带。
	var column_source: Image = top_image
	if not is_water and blocks.size() > 1:
		var col_tex: Texture2D = blocks[0].get("texture", null)
		if col_tex != null:
			column_source = _tint_image(col_tex.get_image(), tint)
	var top_cell := _affine_sample(top_image, TOP_CORNERS)
	var side_right := _affine_sample(column_source, RIGHT_SIDE_CORNERS)
	var side_left := _affine_sample(column_source, LEFT_SIDE_CORNERS)
	return [top_cell, side_right, side_left]


## 行0 fallback：纯白 3 格。
func _fallback_row() -> Dictionary:
	var white := Image.create(TILE, TILE, false, Image.FORMAT_RGBA8)
	white.fill(Color.WHITE)
	return {"id": null, "cells": [white, white, white]}


## 多块压平到 32x32 域（water：bed 底 + surface 以 modulate alpha 合成；
## 陆地 single 顶块直接取）。返回着色（无 tint，tint 在取 column 源时单独乘）。
func _blocks_to_flat_image(blocks: Array, is_water: bool) -> Image:
	var canvas := Image.create(TILE, TILE, false, Image.FORMAT_RGBA8)
	for raw in blocks:
		var block: Dictionary = raw
		var tex: Texture2D = block.get("texture", null)
		if tex == null:
			continue
		var src := tex.get_image()
		if src == null or src.is_empty():
			continue
		_blend(canvas, src, block.get("modulate", Color.WHITE))
	return canvas


## source-over 逐像素合成（headless 无 GPU）。
func _blend(dst: Image, src: Image, modulate: Color) -> void:
	for y in mini(dst.get_height(), src.get_height()):
		for x in mini(dst.get_width(), src.get_width()):
			var s := src.get_pixel(x, y)
			var sa := s.a * modulate.a
			if sa <= 0.0:
				continue
			var sr := Color(s.r * modulate.r, s.g * modulate.g, s.b * modulate.b, sa)
			var d := dst.get_pixel(x, y)
			var out_a := sr.a + d.a * (1.0 - sr.a)
			if out_a <= 0.0:
				continue
			dst.set_pixel(x, y, Color(
				(sr.r * sr.a + d.r * d.a * (1.0 - sr.a)) / out_a,
				(sr.g * sr.a + d.g * d.a * (1.0 - sr.a)) / out_a,
				(sr.b * sr.a + d.b * d.a * (1.0 - sr.a)) / out_a,
				out_a
			))


func _tint_image(src: Image, tint: Color) -> Image:
	if src == null or src.is_empty() or tint == Color.WHITE:
		return src
	var out: Image = src.duplicate()
	for y in out.get_height():
		for x in out.get_width():
			var p := out.get_pixel(x, y)
			out.set_pixel(x, y, Color(p.r * tint.r, p.g * tint.g, p.b * tint.b, p.a))
	return out


## 平行四边形仿射反采样：方格 (u,v) → 贴图 corners[0]+u·(c1-c0)+v·(c3-c0)。
## 最近邻采样；落点透明则向最近非透明像素靠（先 5x5 螺旋，再全图最近），
## 保证无透明孔洞。源图全透明时填洋红错误色（导出失败可见）。
func _affine_sample(src: Image, corners: Array) -> Image:
	var out := Image.create(TILE, TILE, false, Image.FORMAT_RGBA8)
	var p0: Vector2 = corners[0]
	var p1: Vector2 = corners[1]
	var p3: Vector2 = corners[3]
	for y in TILE:
		var v := (float(y) + 0.5) / float(TILE)
		for x in TILE:
			var u := (float(x) + 0.5) / float(TILE)
			var p: Vector2 = p0 + u * (p1 - p0) + v * (p3 - p0)
			out.set_pixel(x, y, _sample_nearest_opaque(src, p))
	return out


func _sample_nearest_opaque(src: Image, p: Vector2) -> Color:
	var px := clampi(int(round(p.x)), 0, src.get_width() - 1)
	var py := clampi(int(round(p.y)), 0, src.get_height() - 1)
	var color := src.get_pixel(px, py)
	if color.a > 0.01:
		return Color(color.r, color.g, color.b, 1.0)
	# 边缘向面内靠：5x5 邻域最近非透明
	for radius in range(1, 6):
		for dy in range(-radius, radius + 1):
			for dx in range(-radius, radius + 1):
				if absi(dx) != radius and absi(dy) != radius:
					continue
				var nx := px + dx
				var ny := py + dy
				if nx < 0 or ny < 0 or nx >= src.get_width() or ny >= src.get_height():
					continue
				var c := src.get_pixel(nx, ny)
				if c.a > 0.01:
					return Color(c.r, c.g, c.b, 1.0)
	# 全图最近非透明（兜底，正常贴图不会走到）
	for radius in range(6, maxi(src.get_width(), src.get_height())):
		var found := false
		for dy in range(-radius, radius + 1):
			for dx in range(-radius, radius + 1):
				if absi(dx) != radius and absi(dy) != radius:
					continue
				var nx := px + dx
				var ny := py + dy
				if nx < 0 or ny < 0 or nx >= src.get_width() or ny >= src.get_height():
					continue
				var c := src.get_pixel(nx, ny)
				if c.a > 0.01:
					return Color(c.r, c.g, c.b, 1.0)
				found = found or c.a > 0.01
		if found:
			break
	return Color(1.0, 0.0, 1.0, 1.0)  # 错误标记色（不应出现）


func _build_atlas_bytes() -> PackedByteArray:
	var terrain_ids: Array = BattlefieldRendererScript.TERRAIN_STYLES.keys()
	terrain_ids.sort_custom(func(a, b): return String(a) < String(b))
	var rows: Array = [_fallback_row()]
	for terrain in terrain_ids:
		rows.append({"id": String(terrain), "cells": _compose_row(terrain)})
	var atlas := Image.create(TILE * 3, TILE * rows.size(), false, Image.FORMAT_RGBA8)
	for row_index in rows.size():
		var cells: Array = rows[row_index]["cells"]
		for col_index in cells.size():
			atlas.blit_rect(cells[col_index],
				Rect2i(0, 0, TILE, TILE),
				Vector2i(col_index * TILE, row_index * TILE))
	return atlas.save_png_to_buffer()


func _build_json_text() -> String:
	var terrain_ids: Array = BattlefieldRendererScript.TERRAIN_STYLES.keys()
	terrain_ids.sort_custom(func(a, b): return String(a) < String(b))
	var ids: Array = [null]
	for terrain in terrain_ids:
		ids.append(String(terrain))
	return JSON.stringify({"tileSize": TILE, "columns": 3, "terrainIds": ids}, "  ") + "\n"


func _write_atlas(rows: Array, output_dir: String) -> PackedStringArray:
	var failures: PackedStringArray = []
	var atlas := Image.create(TILE * 3, TILE * rows.size(), false, Image.FORMAT_RGBA8)
	for row_index in rows.size():
		var cells: Array = rows[row_index]["cells"]
		for col_index in cells.size():
			atlas.blit_rect(cells[col_index],
				Rect2i(0, 0, TILE, TILE),
				Vector2i(col_index * TILE, row_index * TILE))
	var bytes := atlas.save_png_to_buffer()
	var png_file := FileAccess.open(output_dir.path_join(ATLAS_PNG), FileAccess.WRITE)
	if png_file == null:
		failures.append("PNG 写入失败")
		return failures
	png_file.store_buffer(bytes)
	png_file.close()
	var json_file := FileAccess.open(output_dir.path_join(ATLAS_JSON), FileAccess.WRITE)
	if json_file == null:
		failures.append("JSON 写入失败")
		return failures
	json_file.store_string(_build_json_text())
	json_file.close()
	# 结构断言：每格不透明、非纯色错误、行数=terrainIds 数。
	for row_index in rows.size():
		var cells: Array = rows[row_index]["cells"]
		for col_index in cells.size():
			var cell: Image = cells[col_index]
			var opaque := 0
			var error_px := 0
			for y in cell.get_height():
				for x in cell.get_width():
					var c := cell.get_pixel(x, y)
					if c.a >= 1.0:
						opaque += 1
					if c.is_equal_approx(Color(1.0, 0.0, 1.0, 1.0)):
						error_px += 1
			if opaque != cell.get_width() * cell.get_height():
				failures.append("行%d 列%d 存在透明像素" % [row_index, col_index])
			if error_px > 0:
				failures.append("行%d 列%d 出现错误标记色（采样越界）" % [row_index, col_index])
		_report.append("row%d %s: 3 cells ok" % [row_index, str(rows[row_index]["id"])])
	return failures


func _fail(message: String) -> void:
	push_error("[terrain-atlas] " + message)
	printerr("TERRAIN_ATLAS_FAIL: " + message)


func _finish(failures_count_or_list: Variant) -> void:
	var failures: PackedStringArray = []
	if failures_count_or_list is int:
		for i in failures_count_or_list:
			failures.append("见上方错误")
	elif failures_count_or_list is PackedStringArray:
		failures = failures_count_or_list
	for line in _report:
		print(line)
	if not failures.is_empty():
		for f in failures:
			printerr("TERRAIN_ATLAS_FAIL: ", f)
		printerr("TERRAIN_ATLAS_FAILED")
		quit(1)
		return
	print("TERRAIN_ATLAS_OK: %d 行 x 3 列（含 fallback 行0）" % _report.size())
	quit(0)
