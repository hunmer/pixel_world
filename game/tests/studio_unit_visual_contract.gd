## studio_unit_visual_contract.gd — P3 自定义角色素材战斗显示契约
##
## 覆盖：
##   A. battlefield_loader 单位 asset_id 透传（新出场 / 增援 / 宽松忽略非法值）
##   B. StudioUnitVisual 静态帧解析（帧格切帧 / 无帧格整图 / 快照校验 / 坏数据退回）
##   C. UnitSprite3D 自定义立绘注入（尺寸语义 / 帧底锚定 / 姿态不换帧 / 不注入走内置）
##   D. 存档 codec roundtrip 保留单位 assetId（读档单位恢复自定义立绘的数据前提）
##   E. 锚点（render.pivot / pivot_space → 帧内锚点像素；默认与内置公式零漂移）
##   F. 动作帧声明（animation.actions 消费 / run 轮播 / 非法丢弃 / 无声明回落帧 0）
##
## 运行：godot --headless --path . --script res://tests/studio_unit_visual_contract.gd
extends SceneTree

const Sheet := preload("res://scripts/characters/free_character_sheet.gd")

const TMP := "res://.tmp/studio_unit_visual_tmp"

var _failures: Array = []
var _checks := 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(cond: bool, label: String) -> void:
	_checks += 1
	if not cond:
		_failures.append(label)


func _run() -> void:
	_prepare_tmp()
	_group_a_loader_passthrough()
	_group_a_environment_config()
	_group_b_studio_unit_visual()
	_group_c_unit_sprite_injection()
	_group_d_save_roundtrip()
	_group_e_anchor()
	_group_f_actions()
	_group_resident_idle()
	_cleanup_tmp()
	if _failures.is_empty():
		print("STUDIO_UNIT_VISUAL_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		push_error("STUDIO_UNIT_VISUAL_CONTRACT_FAIL checks=%d failures=%d" % [_checks, _failures.size()])
		for f in _failures:
			push_error("  - " + f)
		quit(1)


func _prepare_tmp() -> void:
	StudioBlobCache.remove_tree(TMP)
	DirAccess.make_dir_recursive_absolute(TMP)


func _cleanup_tmp() -> void:
	StudioBlobCache.remove_tree(TMP)


# ---------------------------------------------------------------------------
# 夹具
# ---------------------------------------------------------------------------

## 生成多帧精灵图 PNG（帧 0 红 / 帧 1 绿 / 帧 2 蓝，循环取色，各 frame_w x frame_h）。
func _sheet_png(frame_w: int, frame_h: int, frames: int) -> PackedByteArray:
	var palette: Array[Color] = [
		Color(0.9, 0.1, 0.1, 1.0), Color(0.1, 0.9, 0.2, 1.0), Color(0.2, 0.3, 0.9, 1.0)]
	var img := Image.create(frame_w * frames, frame_h, false, Image.FORMAT_RGBA8)
	for f in frames:
		img.fill_rect(Rect2i(f * frame_w, 0, frame_w, frame_h), palette[f % palette.size()])
	return img.save_png_to_buffer()


## 帧 0 四周留透明的精灵图（content 锚点用）：帧 0 只在
## (pad_x, pad_y)..(fw-pad_x, fh-pad_y) 填红，其余帧满填绿。
func _padded_sheet_png(frame_w: int, frame_h: int, frames: int, pad_x: int, pad_y: int) -> PackedByteArray:
	var img := Image.create(frame_w * frames, frame_h, false, Image.FORMAT_RGBA8)
	img.fill_rect(Rect2i(pad_x, pad_y, frame_w - pad_x * 2, frame_h - pad_y * 2), Color(0.9, 0.1, 0.1, 1.0))
	for f in range(1, frames):
		img.fill_rect(Rect2i(f * frame_w, 0, frame_w, frame_h), Color(0.1, 0.9, 0.2, 1.0))
	return img.save_png_to_buffer()


## 把字节写入 <TMP>/blobs/<sha前2>/<sha>，返回 sha256。
func _write_blob(bytes: PackedByteArray) -> String:
	var sha := StudioManifest.sha256_hex(bytes)
	var rel := "blobs/%s" % sha.substr(0, 2)
	var dir := DirAccess.open(TMP)
	dir.make_dir_recursive(rel)
	var f := FileAccess.open("%s/%s/%s" % [TMP, rel, sha], FileAccess.WRITE)
	f.store_buffer(bytes)
	f.close()
	return sha


func _character_descriptor(sha: String, animation: Dictionary = {}, render: Dictionary = {}) -> Dictionary:
	var d := {
		"id": "hero.custom", "kind": "character", "name": "自定义角色",
		"image": "hero.png", "sha256": sha, "width": 128, "height": 64,
	}
	if not animation.is_empty():
		d["animation"] = animation
	if not render.is_empty():
		d["render"] = render
	return d


## 最小合法战场（3 列 2 行，双方各 1 单位）。
func _battlefield_doc(player_asset: Variant = null, enemy_asset: Variant = null) -> Dictionary:
	var d := {
		"id": "studio_unit_visual_probe", "name": "角色素材探针",
		"rows": ["...", "..."],
		"playerUnits": [{"class": "archer", "x": 0, "y": 0}],
		"enemyUnits": [{"class": "berserker", "x": 2, "y": 1}],
	}
	if player_asset != null:
		(d["playerUnits"][0] as Dictionary)["asset_id"] = player_asset
	if enemy_asset != null:
		(d["enemyUnits"][0] as Dictionary)["asset_id"] = enemy_asset
	return d


# ---------------------------------------------------------------------------
# A. loader 透传
# ---------------------------------------------------------------------------

func _group_a_loader_passthrough() -> void:
	var res := BattlefieldLoader.load_battlefield_inline(_battlefield_doc("hero.custom", "grunt.custom"))
	_expect(bool(res.get("ok", false)), "A1 基础战场应加载成功: %s" % str(res.get("error", "")))
	if not bool(res.get("ok", false)):
		return
	var chapter: Dictionary = res["chapter"]
	var pu: Dictionary = (chapter["playerUnits"] as Array)[0]
	var eu: Dictionary = (chapter["enemyUnits"] as Array)[0]
	_expect(StringName(String(pu.get(&"assetId", ""))) == &"hero.custom", "A1 玩家单位 assetId 透传")
	_expect(StringName(String(eu.get(&"assetId", ""))) == &"grunt.custom", "A1 敌方单位 assetId 透传")

	var plain := BattlefieldLoader.load_battlefield_inline(_battlefield_doc())
	_expect(bool(plain.get("ok", false)), "A2 无 asset_id 战场应加载成功")
	if bool(plain.get("ok", false)):
		var pu2: Dictionary = ((plain["chapter"] as Dictionary)["playerUnits"] as Array)[0]
		_expect(not pu2.has(&"assetId"), "A2 缺失 asset_id 不产生 assetId 键")

	var bad_type := BattlefieldLoader.load_battlefield_inline(_battlefield_doc(42, null))
	_expect(bool(bad_type.get("ok", false)), "A3 非字符串 asset_id 应被宽松忽略（不报错）")
	if bool(bad_type.get("ok", false)):
		var pu3: Dictionary = ((bad_type["chapter"] as Dictionary)["playerUnits"] as Array)[0]
		_expect(not pu3.has(&"assetId"), "A3 数字 asset_id 不透传")

	var empty_str := BattlefieldLoader.load_battlefield_inline(_battlefield_doc("", null))
	_expect(bool(empty_str.get("ok", false)), "A4 空字符串 asset_id 应被宽松忽略")
	if bool(empty_str.get("ok", false)):
		var pu4: Dictionary = ((empty_str["chapter"] as Dictionary)["playerUnits"] as Array)[0]
		_expect(not pu4.has(&"assetId"), "A4 空 asset_id 不透传")

	var reinf_doc := _battlefield_doc(null, null)
	(reinf_doc as Dictionary)["reinforcements"] = [{
		"turn": 2,
		"units": [{"class": "lancer", "asset_id": "rein.custom"}],
		"positions": [{"x": 1, "y": 1}],
	}]
	var reinf := BattlefieldLoader.load_battlefield_inline(reinf_doc)
	_expect(bool(reinf.get("ok", false)), "A5 增援战场应加载成功: %s" % str(reinf.get("error", "")))
	if bool(reinf.get("ok", false)):
		var waves: Array = (reinf["chapter"] as Dictionary).get("reinforcements", [])
		_expect(waves.size() == 1, "A5 增援波次数量")
		if waves.size() == 1:
			var ru: Dictionary = (waves[0] as Dictionary)["units"][0]
			_expect(StringName(String(ru.get(&"assetId", ""))) == &"rein.custom", "A5 增援单位 assetId 透传")


func _group_a_environment_config() -> void:
	var document := _battlefield_doc()
	document["bgm"] = "bgm_battle_boss"
	document["weather"] = "rain"
	document["time_of_day"] = 21
	var loaded := BattlefieldLoader.load_battlefield_inline(JSON.parse_string(JSON.stringify(document)))
	_expect(bool(loaded.get("ok", false)), "环境配置战场应加载成功: %s" % str(loaded.get("error", "")))
	if bool(loaded.get("ok", false)):
		var chapter: Dictionary = loaded["chapter"]
		_expect(chapter.get("bgm") == "bgm_battle_boss", "A6 BGM 配置透传")
		_expect(chapter.get("weather") == "rain", "A6 天气配置透传")
		_expect(chapter.get("time_of_day") is int and chapter.time_of_day == 21, "A6 JSON 小时还原为整数")
	for invalid in [
		{"bgm": "../escape"},
		{"weather": "fog"},
		{"time_of_day": 24},
		{"time_of_day": 12.5},
		{"time_of_day": "12"},
	]:
		var bad_document := _battlefield_doc()
		for key in invalid:
			bad_document[key] = invalid[key]
		_expect(not bool(BattlefieldLoader.load_battlefield_inline(bad_document).get("ok", false)), "非法环境字段应被拒绝: %s" % str(invalid))


# ---------------------------------------------------------------------------
# B. StudioUnitVisual 静态帧解析
# ---------------------------------------------------------------------------

func _group_b_studio_unit_visual() -> void:
	var sha := _write_blob(_sheet_png(64, 64, 2))

	# B1 帧格切帧：AtlasTexture 取第 0 帧（显式稳定帧序）。
	var with_frames := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(sha, {"frame_width": 64, "frame_height": 64}))
	_expect(bool(with_frames.get("ok", false)), "B1 帧格解析应成功: %s" % str(with_frames.get("error", "")))
	if bool(with_frames.get("ok", false)):
		var tex: Texture2D = with_frames["texture"]
		_expect(tex is AtlasTexture, "B1 两帧图应产出 AtlasTexture")
		if tex is AtlasTexture:
			var at := tex as AtlasTexture
			var region := at.region
			_expect(int(region.position.x) == 0 and int(region.position.y) == 0
					and int(region.size.x) == 64 and int(region.size.y) == 64, "B1 帧区域应为第 0 帧 64x64")
			_expect(at.atlas.get_width() == 128 and at.atlas.get_height() == 64, "B1 图集原尺寸 128x64")
			# 帧 0 = 左半（红）：中心像素应为红系（r > g）
			var img := at.atlas.get_image()
			var c := img.get_pixel(32, 32)
			_expect(c.r > c.g, "B1 应取左帧（红）而非右帧")
		_expect(int(with_frames["frame_width"]) == 64 and int(with_frames["frame_height"]) == 64, "B1 帧格回传")
		_expect(absf(float(with_frames["scale"]) - 1.0) < 0.001, "B1 默认 scale=1")

	# B2 无帧格：整图即单帧 ImageTexture。
	var no_frames := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(sha))
	_expect(bool(no_frames.get("ok", false)), "B2 无帧格应成功")
	if bool(no_frames.get("ok", false)):
		var tex2: Texture2D = no_frames["texture"]
		_expect(not (tex2 is AtlasTexture), "B2 整图产出非 AtlasTexture")
		_expect(tex2.get_width() == 128 and tex2.get_height() == 64, "B2 整图尺寸")

	# B3 kind 限定：非 character 拒绝。
	var plant := _character_descriptor(sha)
	plant["kind"] = "plant"
	var res_plant := StudioUnitVisual.resolve_frame(TMP, plant)
	_expect(not bool(res_plant.get("ok", true)), "B3 plant kind 应拒绝")

	# B4 坏 sha / 空 sha。
	var bad_sha := _character_descriptor("ABC")
	_expect(not bool(StudioUnitVisual.resolve_frame(TMP, bad_sha).get("ok", true)), "B4 非法 sha 应拒绝")
	var no_sha := _character_descriptor(sha)
	no_sha.erase("sha256")
	_expect(not bool(StudioUnitVisual.resolve_frame(TMP, no_sha).get("ok", true)), "B4 缺 sha256 应拒绝")

	# B5 blob 缺失。
	var ghost := _character_descriptor(String("0").repeat(64))
	_expect(not bool(StudioUnitVisual.resolve_frame(TMP, ghost).get("ok", true)), "B5 不存在的 blob 应拒绝")

	# B6 帧格超出图片。
	var overflow := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(sha, {"frame_width": 200, "frame_height": 64}))
	_expect(not bool(overflow.get("ok", true)), "B6 帧宽超图宽应拒绝")

	# B7 render.scale 透传与下限钳制。
	var scaled := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(sha, {}, {"scale": 2.0}))
	_expect(bool(scaled.get("ok", false)) and absf(float(scaled.get("scale", 0.0)) - 2.0) < 0.001, "B7 scale=2 透传")
	var zero_scale := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(sha, {}, {"scale": 0.0}))
	_expect(bool(zero_scale.get("ok", false)) and float(zero_scale.get("scale", 0.0)) >= StudioUnitVisual.MIN_SCALE, "B7 scale=0 钳到下限")

	# B8 坏字节（PNG 魔数 + 垃圾）与空 asset_root。
	var junk := PackedByteArray([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4, 5, 6, 7, 8])
	var junk_sha := _write_blob(junk)
	_expect(not bool(StudioUnitVisual.resolve_frame(TMP, _character_descriptor(junk_sha)).get("ok", true)), "B8 损坏 PNG 应拒绝")
	_expect(not bool(StudioUnitVisual.resolve_frame("", _character_descriptor(sha)).get("ok", true)), "B8 空 asset_root 应拒绝")

	# B9 单帧小图（32x32）帧格。
	var small_sha := _write_blob(_sheet_png(32, 32, 1))
	var small := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(small_sha, {"frame_width": 32, "frame_height": 32}))
	_expect(bool(small.get("ok", false)) and int(small.get("frame_height", 0)) == 32, "B9 32px 单帧解析")


# ---------------------------------------------------------------------------
# C. UnitSprite3D 注入
# ---------------------------------------------------------------------------

## 构造一个完整单位（借 loader 输出保证字段齐全）。
func _make_unit() -> Dictionary:
	var res := BattlefieldLoader.load_battlefield_inline(_battlefield_doc())
	return ((res["chapter"] as Dictionary)["playerUnits"] as Array)[0]


func _group_c_unit_sprite_injection() -> void:
	var sha := _write_blob(_sheet_png(64, 64, 2))
	var frame := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(sha, {"frame_width": 64, "frame_height": 64}))
	_expect(bool(frame.get("ok", false)), "C 组前置：帧解析成功")

	var ps := Sheet.pixel_size()

	# C1 注入 64px 帧：尺寸语义与内置一致。
	var us1 := UnitSprite3D.new()
	us1.set_studio_frame(frame)
	us1.setup(_make_unit(), IsoBoard.new())
	_expect(us1.portrait != null, "C1 注入后 portrait 存在")
	if us1.portrait != null:
		_expect(us1.portrait.texture != null, "C1 portrait 贴图存在")
		_expect(absf(us1.portrait.pixel_size - ps) < 1.0e-6, "C1 64px 帧 pixel_size 与内置一致")
		_expect(absf(us1.portrait.position.y - 31.0 * ps) < 1.0e-5, "C1 帧底锚定 position.y=(h/2-1)*ps")
	us1.free()

	# C2 注入 32px 帧：显示高度归一到内置 64px 语义（pixel_size × 2）。
	var small_sha := _write_blob(_sheet_png(32, 32, 1))
	var small_frame := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(small_sha, {"frame_width": 32, "frame_height": 32}))
	var us2 := UnitSprite3D.new()
	us2.set_studio_frame(small_frame)
	us2.setup(_make_unit(), IsoBoard.new())
	_expect(us2.portrait != null, "C2 注入后 portrait 存在")
	if us2.portrait != null:
		_expect(absf(us2.portrait.pixel_size - ps * 2.0) < 1.0e-6, "C2 32px 帧 pixel_size 翻倍（高度归一）")
		_expect(absf(us2.portrait.position.y - 15.0 * ps * 2.0) < 1.0e-5, "C2 32px 帧底锚定")
	us2.free()

	# C3 姿态切换不换自定义帧（无动画器路径安全）。
	var us3 := UnitSprite3D.new()
	us3.set_studio_frame(frame)
	us3.setup(_make_unit(), IsoBoard.new())
	var tex_before: Texture2D = us3.portrait.texture if us3.portrait != null else null
	us3.set_pose(CharacterSheet.POSE_RUN)
	us3.set_pose(CharacterSheet.POSE_HURT)
	us3.set_facing_world(Vector3(1.0, 0.0, 0.0))
	us3._refresh_pose_texture()
	var tex_after: Texture2D = us3.portrait.texture if us3.portrait != null else null
	_expect(tex_before != null and tex_before == tex_after, "C3 姿态/朝向切换不改变自定义帧")
	us3.free()

	# C4 坏注入（无 texture 字段）→ 不注入：与完全不注入的行为完全一致（安全降级）。
	var us4 := UnitSprite3D.new()
	us4.set_studio_frame({"ok": false, "error": "x"})
	us4.setup(_make_unit(), IsoBoard.new())

	# C5 不注入：保持原行为。
	var us5 := UnitSprite3D.new()
	us5.setup(_make_unit(), IsoBoard.new())
	_expect((us4.portrait == null) == (us5.portrait == null), "C4/C5 坏注入与不注入的立绘行为一致")
	if us4.portrait != null and us5.portrait != null:
		_expect(us4.portrait.texture == us5.portrait.texture, "C4/C5 坏注入回退到同一内置贴图")
		_expect(absf(us4.portrait.pixel_size - us5.portrait.pixel_size) < 1.0e-6, "C4/C5 pixel_size 一致")
	us4.free()
	us5.free()


# ---------------------------------------------------------------------------
# D. 存档 roundtrip
# ---------------------------------------------------------------------------

func _group_d_save_roundtrip() -> void:
	var res := BattlefieldLoader.load_battlefield_inline(_battlefield_doc("hero.custom", "grunt.custom"))
	_expect(bool(res.get("ok", false)), "D 组前置：加载成功")
	if not bool(res.get("ok", false)):
		return
	var chapter: Dictionary = res["chapter"]
	var state := {"turn_number": 1, "phase": "player"}
	var captured := BattleSaveCodec.capture(
		"bf:user/visual_contract", "battlefield", "user://battlefields/visual_contract.json",
		chapter, chapter, state, "sig")
	_expect(bool(captured.get("ok", false)), "D1 capture 应成功: %s" % str(captured.get("error", "")))
	if not bool(captured.get("ok", false)):
		return
	var restored := BattleSaveCodec.restore(captured["record"])
	_expect(bool(restored.get("ok", false)), "D2 restore 应成功: %s" % str(restored.get("error", "")))
	if not bool(restored.get("ok", false)):
		return
	var rchapter: Dictionary = restored["chapter"]
	var rpu: Dictionary = (rchapter["playerUnits"] as Array)[0]
	_expect(StringName(String(rpu.get(&"assetId", ""))) == &"hero.custom", "D2 读档后玩家单位 assetId 保留")
	var reu: Dictionary = (rchapter["enemyUnits"] as Array)[0]
	_expect(StringName(String(reu.get(&"assetId", ""))) == &"grunt.custom", "D2 读档后敌方单位 assetId 保留")


# ---------------------------------------------------------------------------
# E. 锚点（render.pivot / pivot_space）
# ---------------------------------------------------------------------------

func _group_e_anchor() -> void:
	var ps := Sheet.pixel_size()
	var sha := _write_blob(_sheet_png(64, 64, 2))

	# E1 frame 空间 pivot {0.25, 0.5} → anchor=(16, 32)，position=(ax-fw/2, ay-fh/2)*ps。
	var f1 := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(sha,
		{"frame_width": 64, "frame_height": 64},
		{"pivot": {"x": 0.25, "y": 0.5}, "pivot_space": "frame"}))
	_expect(bool(f1.get("ok", false)), "E1 frame 空间解析成功")
	var a1: Vector2 = f1.get("anchor", Vector2(-1.0, -1.0))
	_expect(absf(a1.x - 16.0) < 0.001 and absf(a1.y - 32.0) < 0.001,
		"E1 frame 空间 anchor=(16,32)，实际 %s" % str(a1))
	var us1 := UnitSprite3D.new()
	us1.set_studio_frame(f1)
	us1.setup(_make_unit(), IsoBoard.new())
	_expect(us1.portrait != null and absf(us1.portrait.position.x - (16.0 - 32.0) * ps) < 1.0e-5
		and absf(us1.portrait.position.y - 0.0) < 1.0e-5,
		"E1 position=(ax-fw/2, ay-fh/2)*ps")
	us1.free()

	# E2 content 空间（默认）：帧 0 不透明 bbox=(8,16,48,32)，pivot {0.5,1} → anchor=(32,48)。
	var pad_sha := _write_blob(_padded_sheet_png(64, 64, 2, 8, 16))
	var f2 := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(pad_sha,
		{"frame_width": 64, "frame_height": 64}, {}))
	_expect(bool(f2.get("ok", false)), "E2 content 空间解析成功")
	var a2: Vector2 = f2.get("anchor", Vector2(-1.0, -1.0))
	_expect(absf(a2.x - 32.0) < 0.001 and absf(a2.y - 48.0) < 0.001,
		"E2 content 空间 anchor=(32,48)，实际 %s" % str(a2))
	var us2 := UnitSprite3D.new()
	us2.set_studio_frame(f2)
	us2.setup(_make_unit(), IsoBoard.new())
	_expect(us2.portrait != null and absf(us2.portrait.position.x - 0.0) < 1.0e-5
		and absf(us2.portrait.position.y - 16.0 * ps) < 1.0e-5,
		"E2 position 按 content 锚点偏移 (0, 16*ps)")
	us2.free()

	# E3 默认（无 render）：anchor=(fw/2, fh-1)，与内置 foot_anchor 数值零漂移。
	var f3 := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(sha,
		{"frame_width": 64, "frame_height": 64}))
	var a3: Vector2 = f3.get("anchor", Vector2(-1.0, -1.0))
	_expect(absf(a3.x - 32.0) < 0.001 and absf(a3.y - 63.0) < 0.001,
		"E3 默认 anchor=(32,63)")

	# E4 pivot 越界钳制到 [0,1]（frame 空间 {x:-1, y:2} → anchor=(0,63)）。
	var f4 := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(sha,
		{"frame_width": 64, "frame_height": 64},
		{"pivot": {"x": -1.0, "y": 2.0}, "pivot_space": "frame"}))
	var a4: Vector2 = f4.get("anchor", Vector2(-1.0, -1.0))
	_expect(absf(a4.x - 0.0) < 0.001 and absf(a4.y - 63.0) < 0.001,
		"E4 pivot 越界钳制 anchor=(0,63)")


# ---------------------------------------------------------------------------
# F. 动作帧声明（animation.actions）
# ---------------------------------------------------------------------------

func _group_f_actions() -> void:
	var sha := _write_blob(_sheet_png(64, 64, 3))
	var anim := {"frame_width": 64, "frame_height": 64, "actions": {
		"idle": {"frames": [2]},
		"run": {"frames": [1, 2], "fps": 2},
		"downed": {"frames": [2]},
	}}
	var normal_image := Image.create(192, 64, false, Image.FORMAT_RGBA8)
	normal_image.fill(Color(0.5, 0.5, 1.0))
	var descriptor := _character_descriptor(sha, anim)
	descriptor["width"] = 192
	descriptor["normal_map"] = {"sha256": _write_blob(normal_image.save_png_to_buffer())}
	var f := StudioUnitVisual.resolve_frame(TMP, descriptor)
	_expect(bool(f.get("ok", false)), "F 组前置：actions 解析成功")
	var actions: Dictionary = f.get("actions", {})
	_expect(actions.has("run") and (actions["run"]["frames"] as PackedInt32Array).size() == 2,
		"F1 run 声明归一（2 帧）")

	var us := UnitSprite3D.new()
	us.set_studio_frame(f)
	us.setup(_make_unit(), IsoBoard.new())
	_expect(us.portrait != null and (us.portrait.texture as AtlasTexture).region.position == Vector2(128.0, 0.0),
		"F1 首次移动前显示声明的待机帧 2")
	us.set_pose(CharacterSheet.POSE_RUN)
	_expect((us.portrait.texture as AtlasTexture).region.position == Vector2(64.0, 0.0),
		"F1 run 代表帧=帧1")
	var material := us.portrait.material_override as StandardMaterial3D
	_expect(material != null and material.normal_enabled and material.normal_texture == f["normal_atlas"],
		"F1 角色材质应使用描述符的法线图集")
	_expect(material != null and material.uv1_offset == Vector3.ZERO and material.uv1_scale == Vector3.ONE,
		"F1 Sprite3D 已切换图集帧，材质应直接使用其 UV")
	us.set_pose(CharacterSheet.POSE_HURT)
	_expect((us.portrait.texture as AtlasTexture).region.position == Vector2(0.0, 0.0),
		"F1 未声明 hurt 回落帧0")
	# F2 run 轮播：fps=2 → 0.6s 推进到帧 2，再 0.5s 循环回帧 1。
	us.set_pose(CharacterSheet.POSE_RUN)
	us._process(0.6)
	_expect((us.portrait.texture as AtlasTexture).region.position == Vector2(128.0, 0.0),
		"F2 run 轮播推进到帧2")
	us._process(0.5)
	_expect((us.portrait.texture as AtlasTexture).region.position == Vector2(64.0, 0.0),
		"F2 run 轮播循环回帧1")
	# F3 downed 声明消费：代表帧 2。
	us.set_pose(CharacterSheet.POSE_DOWNED)
	_expect((us.portrait.texture as AtlasTexture).region.position == Vector2(128.0, 0.0),
		"F3 downed 代表帧=帧2")
	us.free()

	var short_sha := _write_blob(_sheet_png(64, 64, 6))
	var short_frame := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(short_sha,
		{"frame_width": 64, "frame_height": 64, "actions": {"attack": {"frames": [0, 1, 2, 3, 4, 5]}}}))
	var attacker := UnitSprite3D.new()
	root.add_child(attacker)
	attacker.set_studio_frame(short_frame)
	attacker.setup(_make_unit(), IsoBoard.new())
	attacker.set_pose(CharacterSheet.POSE_ATTACK)
	var visited := {}
	for tick in range(CharacterSheet.ATTACK_COUNT):
		attacker.set_attack_frame(tick)
		var column := int((attacker.portrait.texture as AtlasTexture).region.position.x / 64.0)
		visited[column] = true
		if tick == 6:
			_expect(column == 3, "短攻击在命中时显示第 4 格")
	_expect(visited.keys() == [0, 1, 2, 3, 4, 5], "六帧攻击完整播放")
	attacker.free()

	# F4 非法声明丢弃：越界索引 / 空 frames / 非 Array / 未知 pose；fps 钳制不丢。
	var bad_sha := _write_blob(_sheet_png(64, 64, 2))
	var bad := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(bad_sha,
		{"frame_width": 64, "frame_height": 64, "actions": {
			"run": {"frames": [0, 3]},
			"attack": {"frames": []},
			"hurt": {"frames": "no"},
			"idle": {"frames": [0], "fps": -5.0},
			"fly": {"frames": [1]},
		}}))
	_expect(bool(bad.get("ok", false)), "F4 非法 actions 不影响解析成功")
	var bad_actions: Dictionary = bad.get("actions", {})
	_expect(not bad_actions.has("run"), "F4 越界索引丢 run")
	_expect(not bad_actions.has("attack") and not bad_actions.has("hurt"), "F4 空/非数组 frames 丢")
	_expect(not bad_actions.has("fly"), "F4 未知 pose 忽略")
	_expect(bad_actions.has("idle"), "F4 fps 钳制不丢 idle")

	# F5 无帧格整图 + actions：frame_count=1 只允许帧 0，姿态切换/推进不炸。
	var plain_sha := _write_blob(_sheet_png(128, 64, 1))
	var plain := StudioUnitVisual.resolve_frame(TMP, _character_descriptor(plain_sha,
		{"actions": {"run": {"frames": [0], "fps": 4}}}))
	_expect(bool(plain.get("ok", false)) and int(plain.get("frame_count", 0)) == 1,
		"F5 无帧格 frame_count=1")
	var us5 := UnitSprite3D.new()
	us5.set_studio_frame(plain)
	us5.setup(_make_unit(), IsoBoard.new())
	us5.set_pose(CharacterSheet.POSE_RUN)
	us5._process(0.3)
	_expect(us5.portrait != null and not (us5.portrait.texture is AtlasTexture),
		"F5 无帧格保持整图纹理")
	us5.free()


func _group_resident_idle() -> void:
	var sha := _write_blob(_sheet_png(64, 64, 8))
	var descriptor := _character_descriptor(sha, {"frame_width": 64, "frame_height": 64, "actions": {
		"idle_down": {"frames": [0, 1], "fps": 2},
		"idle_left": {"frames": [2, 3], "fps": 2},
		"idle_up": {"frames": [4, 5], "fps": 2},
		"walk_left": {"frames": [6, 7], "fps": 2},
	}})
	descriptor.width = 512
	var board := IsoBoard.new()
	board.camera = Camera3D.new()
	board.camera.projection = Camera3D.PROJECTION_ORTHOGONAL
	board.camera.position = Vector3(0, 10, 10)
	board.camera.rotation.x = -PI / 4.0
	root.add_child(board.camera)
	var resident := UnitSprite3D.new()
	root.add_child(resident)
	resident.set_studio_frame(StudioUnitVisual.resolve_frame(TMP, descriptor))
	resident.setup(_make_unit(), board)
	resident.strolling = true
	var atlas := resident.portrait.texture as AtlasTexture
	for facing: Vector3 in [Vector3.LEFT, Vector3.RIGHT, Vector3.FORWARD, Vector3.BACK]:
		resident.set_pose(CharacterSheet.POSE_RUN, facing)
		if facing.x != 0:
			_expect(atlas.region.position.x == 384, "居民侧向移动仍使用原步行帧")
		resident.set_pose(CharacterSheet.POSE_IDLE)
		var start := 2 if facing.x != 0 else (4 if facing.z < 0 else 0)
		_expect(atlas.region.position.x == start * 64 and resident.portrait.flip_h == (facing == Vector3.RIGHT), "停步保留朝向 %s" % facing)
		resident._process(0.6)
		_expect(atlas.region.position.x == (start + 1) * 64, "居民待机推进 %s" % facing)
		resident._process(0.5)
		_expect(atlas.region.position.x == start * 64, "居民待机循环 %s" % facing)
	resident.free()
	board.camera.free()
	board.free()
