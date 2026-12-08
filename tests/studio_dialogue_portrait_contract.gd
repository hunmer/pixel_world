## studio_dialogue_portrait_contract.gd — 对话立绘链路契约
##
## 覆盖（网页配置 → 发布快照 → Godot 呈现的 Godot 端半段）：
##   A. StudioDialogue.parse 的 left_portrait/right_portrait 校验
##      （合法保留 / 空串拒绝 / 超长拒绝 / 非字符串拒绝 / 旧纯文本节点兼容）
##   B. studio_dialogue_overlay.resolve_portrait 静态解析
##      （character 快照 → 帧 0 贴图 / 缺失 / 非 character / blob 缺失 / 缓存复用）
##   C. SrpgDialogueView 的 left_texture/right_texture 直通
##      （自定义贴图优先 / flip 默认不镜像 / 回退内置 Assets.portrait / active_side）
##   D. overlay 流程（graph 节点立绘 → view model 收到贴图；仅右侧 → active_side=right；
##      无 assets 时不产生贴图键且对话可正常推进到 finished）
##
## 运行：godot --headless --path . --script res://tests/studio_dialogue_portrait_contract.gd
extends SceneTree

const StudioDialogue := preload("res://scripts/studio/studio_dialogue.gd")
const OverlayScript := preload("res://scripts/battle/studio_dialogue_overlay.gd")
const DialogueView := preload("res://ui/srpg/views/srpg_dialogue_view.gd")
const Assets := preload("res://ui/srpg/srpg_assets.gd")

const TMP := "res://.tmp/studio_dialogue_portrait_tmp"

var _failures: Array = []
var _checks := 0
var _d3_finished := false


func _initialize() -> void:
	call_deferred("_run")


func _expect(cond: bool, label: String) -> void:
	_checks += 1
	if not cond:
		_failures.append(label)


func _run() -> void:
	_prepare_tmp()
	_group_a_schema()
	_group_b_resolve()
	_group_c_view_textures()
	await _group_d_overlay_flow()
	_cleanup_tmp()
	if _failures.is_empty():
		print("STUDIO_DIALOGUE_PORTRAIT_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		push_error("STUDIO_DIALOGUE_PORTRAIT_FAIL checks=%d failures=%d" % [_checks, _failures.size()])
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

## 双帧精灵图（帧 0 红 / 帧 1 绿）。
func _portrait_sheet_png(frame_w: int, frame_h: int) -> PackedByteArray:
	var img := Image.create(frame_w * 2, frame_h, false, Image.FORMAT_RGBA8)
	img.fill_rect(Rect2i(0, 0, frame_w, frame_h), Color(0.9, 0.1, 0.1, 1.0))
	img.fill_rect(Rect2i(frame_w, 0, frame_w, frame_h), Color(0.1, 0.9, 0.2, 1.0))
	return img.save_png_to_buffer()


func _write_blob(bytes: PackedByteArray) -> String:
	var sha := StudioManifest.sha256_hex(bytes)
	var rel := "blobs/%s" % sha.substr(0, 2)
	var dir := DirAccess.open(TMP)
	dir.make_dir_recursive(rel)
	var f := FileAccess.open("%s/%s/%s" % [TMP, rel, sha], FileAccess.WRITE)
	f.store_buffer(bytes)
	f.close()
	return sha


## 带角色档案（profile）的快照：头像 + smile 表情各一个 16x16 档案 blob。
func _profile_snapshot() -> Dictionary:
	var base := _portrait_snapshot()
	var avatar_sha := _write_blob(_solid_png(16, 16))
	var smile_sha := _write_blob(_solid_png(16, 16))
	var hero: Dictionary = base["hero.knight"]
	hero["profile"] = {
		"avatar": {"sha256": avatar_sha, "bytes": avatar_sha.length()},
		"expressions": {"smile": {"sha256": smile_sha, "bytes": smile_sha.length()}},
	}
	return base


## 纯色 PNG（档案槽位 blob 用，不切帧）。
func _solid_png(w: int, h: int) -> PackedByteArray:
	var image := Image.create(w, h, false, Image.FORMAT_RGBA8)
	image.fill(Color(0.2, 0.4, 0.9, 1.0))
	var bytes := image.save_png_to_buffer()
	return bytes


func _portrait_snapshot() -> Dictionary:
	var sha := _write_blob(_portrait_sheet_png(24, 24))
	return {		"hero.knight": {
			"id": "hero.knight", "kind": "character", "name": "骑士",
			"image": "knight.png", "sha256": sha, "width": 48, "height": 24,
			"animation": {"frame_width": 24, "frame_height": 24},
		},
		"prop.tree": {
			"id": "prop.tree", "kind": "plant", "name": "树",
			"image": "tree.png", "sha256": sha, "width": 48, "height": 24,
		},
	}


## 单节点开场对话（可选立绘字段）；second 提供推进目标。
func _graph(left: Variant = null, right: Variant = null) -> Dictionary:
	var start := {"id": "start", "speaker": "骑士", "text": "准备战斗。", "next": "end"}
	if left != null:
		start["left_portrait"] = left
	if right != null:
		start["right_portrait"] = right
	var end := {"id": "end", "speaker": "旁白", "text": "战斗开始。"}
	var raw := JSON.stringify([start, end])
	var parsed: Dictionary = StudioDialogue.parse(JSON.parse_string(raw))
	return parsed


# ---------------------------------------------------------------------------
# A. schema 校验
# ---------------------------------------------------------------------------

func _group_a_schema() -> void:
	var ok := _graph("hero.knight", "hero.knight")
	_expect(bool(ok.get("ok", false)), "A1 双侧立绘应通过校验: %s" % str(ok.get("error", "")))
	if bool(ok.get("ok", false)):
		var nodes: Dictionary = ok["nodes"]
		_expect(String((nodes["start"] as Dictionary).get("left_portrait", "")) == "hero.knight",
			"A1 节点保留 left_portrait")
		_expect(String((nodes["start"] as Dictionary).get("right_portrait", "")) == "hero.knight",
			"A1 节点保留 right_portrait")

	var only_left := _graph("hero.knight", null)
	_expect(bool(only_left.get("ok", false)), "A2 仅左侧立绘应通过校验")

	var legacy := _graph(null, null)
	_expect(bool(legacy.get("ok", false)), "A3 旧纯文本节点（无立绘字段）仍通过校验")

	var empty_str := _graph("", null)
	_expect(not bool(empty_str.get("ok", false)), "A4 空字符串立绘应拒绝")

	var blank := _graph("   ", null)
	_expect(not bool(blank.get("ok", false)), "A5 纯空白立绘应拒绝")

	var too_long := _graph("x".repeat(65), null)
	_expect(not bool(too_long.get("ok", false)), "A6 超过 64 字符的立绘应拒绝")

	var not_string := StudioDialogue.parse([
		{"id": "start", "speaker": "骑士", "text": "台词", "left_portrait": 42, "next": "end"},
		{"id": "end", "speaker": "旁白", "text": "结束"},
	])
	_expect(not bool(not_string.get("ok", false)), "A7 非字符串立绘应拒绝")

	# 复合引用：<assetId>#avatar | #expression:<键> | #voice:<键>。
	var compound := StudioDialogue.parse([
		{
			"id": "start", "speaker": "骑士", "text": "台词",
			"left_portrait": "hero.knight#avatar",
			"right_portrait": "hero.knight#expression:smile",
			"voice": "hero.knight#voice:hello",
		},
	])
	_expect(bool(compound.get("ok", false)), "A8 档案复合引用（头像/表情/语音）应通过校验: %s" % str(compound.get("error", "")))
	if bool(compound.get("ok", false)):
		var node: Dictionary = compound["nodes"]["start"]
		_expect(String(node.get("voice", "")) == "hero.knight#voice:hello", "A8 节点保留 voice 字段")

	var voice_no_slot := StudioDialogue.parse([
		{"id": "start", "speaker": "骑士", "text": "台词", "voice": "hero.knight"},
	])
	_expect(not bool(voice_no_slot.get("ok", false)), "A9 语音必须带 #voice: 槽位")

	var portrait_voice_slot := StudioDialogue.parse([
		{"id": "start", "speaker": "骑士", "text": "台词", "left_portrait": "hero.knight#voice:hello"},
	])
	_expect(not bool(portrait_voice_slot.get("ok", false)), "A10 立绘不允许引用语音槽")

	var bad_slot := StudioDialogue.parse([
		{"id": "start", "speaker": "骑士", "text": "台词", "left_portrait": "hero.knight#bogus"},
	])
	_expect(not bool(bad_slot.get("ok", false)), "A11 未知槽位前缀应拒绝")

	var upper_id := StudioDialogue.parse([
		{"id": "start", "speaker": "骑士", "text": "台词", "left_portrait": "Hero.Knight#avatar"},
	])
	_expect(not bool(upper_id.get("ok", false)), "A12 大写 assetId 应拒绝")

	var parsed := StudioDialogue.parse_asset_ref("hero.knight#expression:smile")
	_expect(parsed.get("asset_id", "") == "hero.knight" and parsed.get("slot", "") == "expression" and parsed.get("key", "") == "smile",
		"A13 parse_asset_ref 解析 expression 槽")
	var plain := StudioDialogue.parse_asset_ref("hero.knight")
	_expect(plain.get("slot", "x") == "" and plain.get("key", "x") == "", "A13b parse_asset_ref 纯 assetId 槽位为空串")
	_expect(StudioDialogue.parse_asset_ref("hero.knight#").is_empty(), "A13c 空 # 段非法")
	_expect(StudioDialogue.parse_asset_ref("").is_empty(), "A13d 空串非法")


# ---------------------------------------------------------------------------
# B. resolve_portrait 静态解析
# ---------------------------------------------------------------------------

func _group_b_resolve() -> void:
	var snapshot := _portrait_snapshot()
	var cache := {}

	var texture := OverlayScript.resolve_portrait(TMP, snapshot, "hero.knight", cache)
	_expect(texture != null and texture is Texture2D, "B1 character 快照解析出贴图")
	if texture is Texture2D:
		_expect(texture.get_size() == Vector2(24, 24), "B1 帧 0 尺寸 24x24（不是整图 48x24）")

	_expect(OverlayScript.resolve_portrait(TMP, snapshot, "", cache) == null, "B2 空字符串返回 null")
	_expect(OverlayScript.resolve_portrait(TMP, snapshot, "ghost.hero", cache) == null,
		"B3 快照缺失的素材 ID 返回 null")
	_expect(OverlayScript.resolve_portrait(TMP, snapshot, "prop.tree", cache) == null,
		"B4 非 character 素材返回 null")

	var broken := {"hero.broken": {"id": "hero.broken", "kind": "character", "sha256": "ab".repeat(32)}}
	_expect(OverlayScript.resolve_portrait(TMP, broken, "hero.broken", cache) == null,
		"B5 blob 缺失返回 null（不抛错）")

	var again := OverlayScript.resolve_portrait(TMP, snapshot, "hero.knight", cache)
	_expect(again == texture, "B6 缓存命中返回同一贴图实例")
	_expect(cache.size() == 4, "B6 缓存恰好包含 4 个已查询 ID（空串不入缓存，null 结果入缓存）")

	# 档案槽位复合引用：#avatar / #expression:键 从 profile blob 加载整图。
	var profile_snapshot := _profile_snapshot()
	var profile_cache := {}
	var avatar := OverlayScript.resolve_portrait(TMP, profile_snapshot, "hero.knight#avatar", profile_cache)
	_expect(avatar != null and avatar is Texture2D, "B7 #avatar 解析出档案头像贴图")
	if avatar is Texture2D:
		_expect(avatar.get_size() == Vector2(16, 16), "B7 头像为整图 16x16（不切帧）")
	var smile := OverlayScript.resolve_portrait(TMP, profile_snapshot, "hero.knight#expression:smile", profile_cache)
	_expect(smile != null and smile is Texture2D, "B8 #expression:smile 解析出表情贴图")
	_expect(OverlayScript.resolve_portrait(TMP, profile_snapshot, "hero.knight#expression:missing", profile_cache) == null,
		"B9 档案缺表情键返回 null")
	_expect(OverlayScript.resolve_portrait(TMP, snapshot, "hero.knight#avatar", {}) == null,
		"B10 描述符无 profile 时槽位返回 null（主图引用不受影响）")
	var cached_avatar := OverlayScript.resolve_portrait(TMP, profile_snapshot, "hero.knight#avatar", profile_cache)
	_expect(cached_avatar == avatar, "B11 槽位引用也走缓存")


# ---------------------------------------------------------------------------
# C. view 贴图直通
# ---------------------------------------------------------------------------

func _group_c_view_textures() -> void:
	var view := DialogueView.new()

	var texture := ImageTexture.create_from_image(
		Image.create(16, 16, false, Image.FORMAT_RGBA8))
	view.set_model({
		"chapter_title": "契约", "speaker": "骑士", "text": "台词",
		"left_texture": texture, "active_side": "left",
	})
	_expect(view._left.texture == texture, "C1 left_texture 直通到左立绘槽")
	_expect(view._right.texture == null, "C1 未声明右侧时右槽为空")
	_expect(view._left.flip_h == false, "C2 自定义贴图默认不镜像")
	_expect(is_equal_approx(view._left.modulate.a, 1.0)
		and is_equal_approx(view._right.modulate.a, 0.42), "C4 active_side=left 时左亮右暗")

	var right_texture := ImageTexture.create_from_image(
		Image.create(16, 16, false, Image.FORMAT_RGBA8))
	view.set_model({
		"chapter_title": "契约", "speaker": "守卫", "text": "台词",
		"right_texture": right_texture, "active_side": "right",
	})
	_expect(view._right.texture == right_texture, "C3 right_texture 直通到右立绘槽")
	_expect(view._right.flip_h == false, "C3 自定义右贴图默认不镜像")
	_expect(is_equal_approx(view._right.modulate.a, 1.0)
		and is_equal_approx(view._left.modulate.a, 0.42), "C4 active_side=right 时右亮左暗")

	# 回退路径：不传 texture，left_portrait 走内置解析（elwin 是右朝向内置素材）。
	view.set_model({
		"chapter_title": "契约", "speaker": "艾尔文", "text": "台词",
		"left_portrait": "elwin", "active_side": "left",
	})
	_expect(view._left.texture == Assets.portrait("elwin", true), "C5 内置名回退 Assets.portrait")
	_expect(view._left.texture != null, "C5 内置立绘存在")
	_expect(view._left.flip_h == Assets.should_flip("elwin", "left"), "C5 内置回退保持镜像语义")
	view.queue_free()


# ---------------------------------------------------------------------------
# D. overlay 流程
# ---------------------------------------------------------------------------

func _group_d_overlay_flow() -> void:
	var snapshot := _portrait_snapshot()

	# D1：首节点双侧立绘 → view model 收到贴图。
	var overlay := OverlayScript.new()
	root.add_child(overlay)
	overlay.start(_graph("hero.knight", "hero.knight"), "契约战斗", {"root": TMP, "snapshot": snapshot})
	await process_frame
	_expect(overlay._view != null, "D1 overlay 创建对话视图")
	if overlay._view != null:
		_expect(overlay._view.model.has("left_texture")
			and overlay._view.model["left_texture"] is Texture2D, "D1 model 收到左贴图")
		_expect(overlay._view.model.has("right_texture")
			and overlay._view.model["right_texture"] is Texture2D, "D1 model 收到右贴图")
		_expect(String(overlay._view.model.get("active_side", "left")) == "left",
			"D1 双侧立绘默认左栏高亮")
		overlay._view.emit_action("dialogue.skip")
		await process_frame
	_expect(not is_instance_valid(overlay), "D1 skip 后 overlay 释放")

	# D2：仅右侧立绘 → active_side=right。
	var overlay2 := OverlayScript.new()
	root.add_child(overlay2)
	overlay2.start(_graph(null, "hero.knight"), "契约战斗", {"root": TMP, "snapshot": snapshot})
	await process_frame
	if overlay2._view != null:
		_expect(not overlay2._view.model.has("left_texture"), "D2 无左立绘时 model 无 left_texture 键")
		_expect(String(overlay2._view.model.get("active_side", "")) == "right",
			"D2 仅右侧立绘 → active_side=right")
		overlay2._view.emit_action("dialogue.skip")
		await process_frame
	_expect(not is_instance_valid(overlay2), "D2 skip 后 overlay2 释放")

	# D3：无 assets（默认 {}）→ 不产生贴图键，推进到 finished。
	var overlay3 := OverlayScript.new()
	root.add_child(overlay3)
	overlay3.start(_graph(), "契约战斗")
	await process_frame
	_d3_finished = false
	overlay3.finished.connect(func() -> void: _d3_finished = true)
	if overlay3._view != null:
		_expect(not overlay3._view.model.has("left_texture")
			and not overlay3._view.model.has("right_texture"), "D3 无 assets 时 model 无贴图键")
		overlay3._view.emit_action("dialogue.advance")
		await process_frame
		if is_instance_valid(overlay3._view):
			overlay3._view.emit_action("dialogue.advance")
			await process_frame
	_expect(_d3_finished, "D3 推进到末节点后 finished 发出")
	if is_instance_valid(overlay3):
		overlay3.queue_free()

	# D4：立绘素材损坏（快照有 id、blob 缺失）不阻断对话。
	var overlay4 := OverlayScript.new()
	root.add_child(overlay4)
	overlay4.start(_graph("ghost.hero", null), "契约战斗", {"root": TMP, "snapshot": snapshot})
	await process_frame
	if overlay4._view != null:
		_expect(not overlay4._view.model.has("left_texture"), "D4 缺失素材不产生贴图键")
		_expect(String(overlay4._view.model.get("speaker", "")) == "骑士", "D4 对话仍正常显示")
		overlay4._view.emit_action("dialogue.skip")
		await process_frame
	if is_instance_valid(overlay4):
		overlay4.queue_free()
