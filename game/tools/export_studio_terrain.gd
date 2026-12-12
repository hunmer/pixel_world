## export_studio_terrain.gd — 战棋原生地皮素材导出（game-archive 浏览/摆放用）
##
## 从游戏实际渲染管线合成 11 种原生地皮的透明 PNG（32x26 单方块视觉），
## 写入同仓库 game-archive/game_data/projects/<内置档案ID>/terrain/<terrainId>.png。
## 素材源头唯一：TERRAIN_STYLES + config/battlefield_materials.json 材质表 +
## TerrainMaterialRegistry + 程序水面 mask（与编辑器调色板 preview_blocks 同源），
## 本工具只是导出衍生物，不新绘视觉、不改游戏逻辑。
##
## 用法（Windows）：
##   D:/Godot/Godot_v4.7.2-stable_win64.exe --headless --path game \
##     --script res://tools/export_studio_terrain.gd            # 导出
##   … --script res://tools/export_studio_terrain.gd -- --check # 复现校验
##     （重新合成并与盘上 PNG 逐字节比对；PNG 编码确定性，同图必同字节）
##
## 视觉契约（与 scripts/assets/user_asset_visual_adapter.gd 内容盒一致）：
## 内建方块贴图为 32x32（顶面菱形 y6..22 + 左右侧壁 y22..32），
## 裁 y6..32 得 32x26 透明 PNG。water = moist_soil 湖床 + 程序水面
## mask 以 WATER_SURFACE_ALPHA 合成；wall 应用 TERRAIN_STYLES 同款灰蓝 tint。
## plain/forest 材质相同 → 产物相同（差异在通行/占位规则，不人为加树）。
extends SceneTree

const ArchivePaths := preload("res://scripts/studio/archive_paths.gd")
const OUTPUT_DIR := ArchivePaths.BUILTIN_PROJECT_DIR + "/terrain"
const CONTENT_TOP := 6   ## 32x32 材质图内容盒上沿（菱形顶 y6）
const CONTENT_HEIGHT := 26  ## 内容盒高（y6..32），UserAssetVisualAdapter.BLOCK_NORM_HEIGHT

const BattlefieldRendererScript := preload("res://scripts/iso/battlefield_renderer.gd")

var _report: PackedStringArray = []


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	var output_dir := ArchivePaths.source_path(OUTPUT_DIR)
	if output_dir.is_empty():
		_finish(PackedStringArray(["无法定位同仓库的 game-archive 种子目录"]))
		return
	var check_mode := "--check" in OS.get_cmdline_user_args()
	if check_mode:
		_run_check(output_dir)
		return
	var terrain_ids: Array = BattlefieldRendererScript.TERRAIN_STYLES.keys()
	terrain_ids.sort_custom(func(a, b): return String(a) < String(b))
	var failures: PackedStringArray = []
	var dir := DirAccess.open(output_dir.get_base_dir())
	if dir == null:
		_finish(PackedStringArray(["无法打开种子目录"]))
		return
	if not dir.dir_exists("terrain"):
		var err := dir.make_dir("terrain")
		if err != OK:
			_finish(PackedStringArray(["创建 terrain 目录失败: %s" % error_string(err)]))
			return
	for terrain in terrain_ids:
		var image := _compose_terrain_image(terrain)
		if image == null:
			failures.append("%s: 合成失败" % String(terrain))
			continue
		var issues := _validate_image(image, terrain)
		if not issues.is_empty():
			failures.append_array(issues)
			continue
		var bytes := image.save_png_to_buffer()
		var path := output_dir.path_join(String(terrain) + ".png")
		var file := FileAccess.open(path, FileAccess.WRITE)
		if file == null:
			failures.append("%s: 写入失败 %s" % [String(terrain), path])
			continue
		file.store_buffer(bytes)
		file.close()
		_report.append("%s: %dx%d alpha=%.2f opaque_px=%d" % [
			String(terrain), image.get_width(), image.get_height(),
			_alpha_ratio(image), _opaque_pixels(image)])
	_finish(failures)


## 复现校验：重新合成与盘上 PNG 逐字节比对（同管线同输入 → 同字节）。
func _run_check(output_dir: String) -> void:
	var failures: PackedStringArray = []
	for terrain in BattlefieldRendererScript.TERRAIN_STYLES.keys():
		var tid := String(terrain)
		var path := output_dir.path_join(tid + ".png")
		if not FileAccess.file_exists(path):
			failures.append("%s: 盘上缺失 %s" % [tid, path])
			continue
		var image := _compose_terrain_image(terrain)
		if image == null:
			failures.append("%s: 重算合成失败" % tid)
			continue
		failures.append_array(_validate_image(image, terrain))
		var expected := image.save_png_to_buffer()
		var on_disk := FileAccess.get_file_as_bytes(path)
		if expected != on_disk:
			failures.append("%s: 与盘上产物不一致（recomputed %d bytes vs disk %d bytes，"
				+ "hex 前 8: %s / %s）" % [
				tid, expected.size(), on_disk.size(),
				expected.hex_encode().substr(0, 8), on_disk.hex_encode().substr(0, 8)])
		else:
			_report.append("%s: bytes=%d hex16=%s" % [
				tid, on_disk.size(), on_disk.hex_encode().substr(0, 16)])
	_finish(failures)


## 合成单地形单方块视觉（32x26）。全走 preview_blocks 游戏管线取块。
func _compose_terrain_image(terrain: StringName) -> Image:
	# water 需 bed+surface 两块；陆地 single=true 恰为单顶块（含顶面+侧壁贴图）。
	var single := terrain != &"water"
	var blocks: Array = BattlefieldRendererScript.preview_blocks(terrain, false, single)
	if blocks.is_empty():
		push_error("[export-terrain] %s 无预览块" % String(terrain))
		return null
	var canvas := Image.create(32, 32, false, Image.FORMAT_RGBA8)
	for raw in blocks:
		var block: Dictionary = raw
		var tex: Texture2D = block.get("texture", null)
		if tex == null:
			continue
		var src: Image = tex.get_image()
		if src == null or src.is_empty():
			continue
		var modulate: Color = block.get("modulate", Color.WHITE)
		# 单方块语义：所有块都底对齐 blit 到同一 32x32 盒（water surface 与
		# bed 同格叠放；陆地 single 只有一块），再统一裁内容盒。
		_blit_modulated(canvas, src, modulate)
	return _crop_content(canvas)


## source-over 逐像素合成（带 modulate 颜色/alpha）——不依赖 GPU，headless 可用。
func _blit_modulated(dst: Image, src: Image, modulate: Color) -> void:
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
			var out := Color(
				(sr.r * sr.a + d.r * d.a * (1.0 - sr.a)) / out_a,
				(sr.g * sr.a + d.g * d.a * (1.0 - sr.a)) / out_a,
				(sr.b * sr.a + d.b * d.a * (1.0 - sr.a)) / out_a,
				out_a
			)
			dst.set_pixel(x, y, out)


## 裁内容盒：32x32 → 32x26（去 y0..6 透明带，保留菱形顶与侧壁）。
func _crop_content(image: Image) -> Image:
	return image.get_region(Rect2i(0, CONTENT_TOP, 32, CONTENT_HEIGHT))


## 基本视觉断言：尺寸、含透明、非全透明、可见像素量合理。
func _validate_image(image: Image, terrain: StringName) -> PackedStringArray:
	var issues: PackedStringArray = []
	var tid := String(terrain)
	if image.get_width() != 32 or image.get_height() != 26:
		issues.append("%s: 尺寸 %dx%d != 32x26" % [
			tid, image.get_width(), image.get_height()])
	var opaque := _opaque_pixels(image)
	if opaque == 0:
		issues.append("%s: 全透明" % tid)
	if opaque == image.get_width() * image.get_height():
		issues.append("%s: 无透明像素（非透明 PNG 契约）" % tid)
	return issues


func _opaque_pixels(image: Image) -> int:
	var count := 0
	for y in image.get_height():
		for x in image.get_width():
			if image.get_pixel(x, y).a > 0.01:
				count += 1
	return count


func _alpha_ratio(image: Image) -> float:
	return float(_opaque_pixels(image)) / float(image.get_width() * image.get_height())


func _finish(failures: PackedStringArray) -> void:
	for line in _report:
		print(line)
	if not failures.is_empty():
		for f in failures:
			printerr("EXPORT_TERRAIN_FAIL: ", f)
		printerr("EXPORT_TERRAIN_FAILED: %d 处失败" % failures.size())
		quit(1)
		return
	print("EXPORT_TERRAIN_OK: %d 种地皮导出/校验通过" % _report.size())
	quit(0)
