## studio/studio_unit_visual.gd — P3 自定义角色素材的单位立绘解析
##
## 职责：把发布版本（或本地素材库）里的 character 素材描述符解析成
## UnitSprite3D 可直接使用的立绘帧：
##   resolve_frame(asset_root, descriptor, p_blob_root := "") ->
##     { ok, texture, atlas, frame_width, frame_height, cols, frame_count,
##       scale, anchor, actions } | { ok:false, error }
##
## 约定（对齐 server/assets.mjs 的 character 描述符合同）：
##   - 仅接受 kind == "character"；其他 kind 一律 ok:false（调用方走内置立绘）。
##   - blob 内容寻址：<asset_root>/blobs/<sha256 前 2 位>/<sha256>，
##     与 user_asset_visual_adapter.gd / studio 安装布局同构。
##   - descriptor.animation = { frame_width, frame_height }（可选）：
##     有帧格 → 第 0 帧的 AtlasTexture（显式稳定帧序：未声明动作时第一帧 =
##     正面立绘，不猜测朝向/动作分组，沿用内置 FRAME_FRONT 语义）；
##     无帧格 → 整图即单帧。
##   - descriptor.animation.actions（可选，Godot 端宽松消费）：
##     { "<姿态或居民分方向动作>": { frames: [行优先帧索引...], fps } }，
##     fps 缺省 8、钳制 [0.5, 30]。非法声明（越界索引/空列表/非数组）整组丢弃
##     不猜；未知 pose 名忽略。actions 可透传发布/安装链路（两边都不拒未知字段）。
##   - descriptor.render.pivot { x, y }（[0,1] 分位，默认 {0.5, 1}）与
##     render.pivot_space（"content" 默认 | "frame"）：解析为帧 0 内的锚点像素
##     （对齐 user_asset_visual_adapter 的锚定语义：content = 帧 0 不透明 bbox
##     分位，全不透明退化为整帧；frame = 整帧分位）。锚点钳制到
##     [0, fw-1] x [0, fh-1]，默认值与内置 foot_anchor [w/2, h-1] 数值一致。
##   - descriptor.render.scale（可选）→ 等比显示缩放，透传给渲染层；
##     render.crop 不参与单位立绘（帧格整除校验基于原始宽高，裁切破坏分帧）。
##   - 图片格式按魔数识别（PNG/JPEG/WebP/BMP），TGA 无魔数放最后兜底。
##   - 全部失败路径返回 { ok:false, error }，绝不抛错——调用方降级到内置立绘。
##   - 缓存约定（P3 热更）：本类不做任何缓存——resolve_frame/load_blob_texture
##     每次按 descriptor.sha256 内容寻址原位读盘，同 id 换图（新 sha）天然得到
##     新字节。调用方若要自建缓存，键必须包含内容哈希或渲染描述指纹
##     （同 user_asset_visual_adapter 的 "v:<id>:<指纹>" 口径），否则跨代失效
##     需靠场景重建兜底（见 studio_dialogue_overlay 的实例级缓存说明）。
class_name StudioUnitVisual
extends RefCounted

const Manifest := preload("res://scripts/studio/studio_manifest.gd")

## blob 目录名（与 user_asset_visual_adapter.gd 的内容寻址布局一致）。
const BLOB_DIRNAME := "blobs"

## render.scale 的合理范围（防 0/负值把立绘缩没）。
const MIN_SCALE := 0.05
const MAX_SCALE := 8.0

## animation.actions.fps 的钳制范围（缺省 8，与内置 run 10/hurt 30 同量级）。
const MIN_ACTION_FPS := 0.5
const MAX_ACTION_FPS := 30.0

## 单位姿态全集（与 CharacterSheet.POSE_* 对应；未知 pose 名的声明被忽略）。
const KNOWN_UNIT_POSES: Array[String] = ["idle", "run", "attack", "hurt", "downed", "walk_down", "walk_left", "walk_up", "idle_down", "idle_left", "idle_up"]

## 无帧格时单帧图片的最大边长（防巨型整图直接当立绘）。
const MAX_FRAME_SIDE := 4096


## p_blob_root 非空（本地同步模式）时按哈希从服务器扁平 blob 库（…/releases，
## blob 位于 blobs/<sha>）原位读取字节；空则走 <asset_root>/blobs/<sha前2>/<sha>
## 物化布局（远程安装行为不变）。
## 按内容寻址哈希加载整图为贴图（角色档案槽位：头像 / 表情 / 语音封面等）。
## 布局与 resolve_frame 相同：blob_root 非空走服务器扁平库 blobs/<sha>，
## 否则 <asset_root>/blobs/<sha 前 2 位>/<sha>。返回 { ok, texture } 或 { ok:false, error }。
static func load_blob_texture(asset_root: String, sha: String, p_blob_root := "") -> Dictionary:
	if asset_root.is_empty() and p_blob_root.is_empty():
		return { "ok": false, "error": "asset_root 为空" }
	if Manifest.validate_sha256(sha) != "":
		return { "ok": false, "error": "sha256 无效（未上传或损坏）" }
	var blob_path := ""
	if not p_blob_root.is_empty():
		blob_path = "%s/%s/%s" % [p_blob_root, BLOB_DIRNAME, sha]
	else:
		blob_path = "%s/%s/%s/%s" % [asset_root, BLOB_DIRNAME, sha.substr(0, 2), sha]
	if not FileAccess.file_exists(blob_path):
		return { "ok": false, "error": "blob 不存在: %s" % blob_path }
	var bytes := FileAccess.get_file_as_bytes(blob_path)
	if bytes.is_empty():
		return { "ok": false, "error": "blob 为空: %s" % blob_path }
	var image := _decode_image(bytes)
	if image == null or image.is_empty():
		return { "ok": false, "error": "blob 解码失败: %s" % blob_path }
	return { "ok": true, "texture": ImageTexture.create_from_image(image) }


static func resolve_frame(asset_root: String, descriptor: Dictionary, p_blob_root := "") -> Dictionary:
	if asset_root.is_empty() and p_blob_root.is_empty():
		return { "ok": false, "error": "asset_root 为空" }
	if descriptor.is_empty():
		return { "ok": false, "error": "素材描述符为空" }
	if String(descriptor.get("kind", "")) != "character":
		return { "ok": false, "error": "素材 %s 不是 character（kind=%s）" % [
			String(descriptor.get("id", "")), String(descriptor.get("kind", ""))] }
	var sha := String(descriptor.get("sha256", ""))
	if Manifest.validate_sha256(sha) != "":
		return { "ok": false, "error": "素材 %s 的 sha256 无效（未上传或损坏）" % String(descriptor.get("id", "")) }
	var blob_path := ""
	if not p_blob_root.is_empty():
		blob_path = "%s/%s/%s" % [p_blob_root, BLOB_DIRNAME, sha]
	else:
		blob_path = "%s/%s/%s/%s" % [asset_root, BLOB_DIRNAME, sha.substr(0, 2), sha]
	if not FileAccess.file_exists(blob_path):
		return { "ok": false, "error": "blob 不存在: %s" % blob_path }
	var bytes := FileAccess.get_file_as_bytes(blob_path)
	if bytes.is_empty():
		return { "ok": false, "error": "blob 为空: %s" % blob_path }
	var image := _decode_image(bytes)
	if image == null or image.is_empty():
		return { "ok": false, "error": "blob 解码失败: %s" % blob_path }
	# 帧格（可选）：有 animation 才切帧；帧 0 = 正面立绘（显式稳定帧序）。
	var animation: Dictionary = descriptor.get("animation", {}) if descriptor.get("animation", {}) is Dictionary else {}
	var frame_w := int(animation.get("frame_width", image.get_width()))
	var frame_h := int(animation.get("frame_height", image.get_height()))
	if frame_w < 1 or frame_h < 1:
		return { "ok": false, "error": "素材 %s 帧格非法 (%dx%d)" % [String(descriptor.get("id", "")), frame_w, frame_h] }
	if frame_w > image.get_width() or frame_h > image.get_height():
		return { "ok": false, "error": "素材 %s 帧格 (%dx%d) 超出图片 (%dx%d)" % [
			String(descriptor.get("id", "")), frame_w, frame_h, image.get_width(), image.get_height()] }
	var frame_tex: Texture2D
	var atlas_tex: ImageTexture = null
	var cols := 1
	var rows := 1
	if frame_w == image.get_width() and frame_h == image.get_height():
		frame_tex = ImageTexture.create_from_image(image)
	else:
		cols = image.get_width() / frame_w
		rows = image.get_height() / frame_h
		atlas_tex = ImageTexture.create_from_image(image)
		var atlas := AtlasTexture.new()
		atlas.atlas = atlas_tex
		atlas.region = Rect2i(0, 0, frame_w, frame_h)
		frame_tex = atlas
	var albedo_sheet: Texture2D = atlas_tex if atlas_tex != null else frame_tex
	var normal_atlas: ImageTexture = null
	var normal_descriptor: Variant = descriptor.get("normal_map")
	if normal_descriptor is Dictionary:
		var normal_sha := String(normal_descriptor.get("sha256", ""))
		if Manifest.validate_sha256(normal_sha).is_empty():
			var normal_path := "%s/%s/%s" % [p_blob_root, BLOB_DIRNAME, normal_sha] if not p_blob_root.is_empty() else "%s/%s/%s/%s" % [asset_root, BLOB_DIRNAME, normal_sha.substr(0, 2), normal_sha]
			if FileAccess.file_exists(normal_path):
				var normal_image := _decode_image(FileAccess.get_file_as_bytes(normal_path))
				if normal_image != null and not normal_image.is_empty() and normal_image.get_width() == image.get_width() and normal_image.get_height() == image.get_height():
					normal_atlas = ImageTexture.create_from_image(normal_image)
	var render: Dictionary = descriptor.get("render", {}) if descriptor.get("render", {}) is Dictionary else {}
	var scale := clampf(float(render.get("scale", 1.0)), MIN_SCALE, MAX_SCALE)
	var anchor := _frame_anchor(image, render, frame_w, frame_h)
	var actions: Variant = animation.get("actions", {})
	var normalized_actions := _normalize_actions(actions if actions is Dictionary else {}, cols * rows)
	return {
		"ok": true,
		"texture": frame_tex,
		"atlas": atlas_tex,
		"albedo_atlas": albedo_sheet,
		"normal_atlas": normal_atlas,
		"frame_width": frame_w,
		"frame_height": frame_h,
		"cols": cols,
		"frame_count": cols * rows,
		"scale": scale,
		"anchor": anchor,
		"actions": normalized_actions,
	}


## 解析帧 0 内的锚点像素（render.pivot / render.pivot_space）。
## frame 空间 = 整帧分位；content 空间 = 帧 0 不透明 bbox 分位
## （对齐 user_asset_visual_adapter 的锚定语义，全不透明退化为整帧）。
## 默认 pivot {0.5, 1} → 锚点 (fw/2, fh-1)，与内置 foot_anchor 语义一致。
static func _frame_anchor(image: Image, render: Dictionary, frame_w: int, frame_h: int) -> Vector2:
	var pivot := Vector2(0.5, 1.0)
	var raw_pivot: Variant = render.get("pivot", {})
	if raw_pivot is Dictionary:
		pivot = Vector2(
			clampf(float((raw_pivot as Dictionary).get("x", 0.5)), 0.0, 1.0),
			clampf(float((raw_pivot as Dictionary).get("y", 1.0)), 0.0, 1.0))
	var bounds := Rect2i(0, 0, frame_w, frame_h)
	if String(render.get("pivot_space", "content")) != "frame":
		bounds = _opaque_bounds(image, Rect2i(0, 0, frame_w, frame_h))
	# 锚点必须是帧内实际像素（h-1 = 最后一行索引，非精确底缘）。
	var anchor := Vector2(
		float(bounds.position.x) + pivot.x * float(bounds.size.x),
		float(bounds.position.y) + pivot.y * float(bounds.size.y))
	anchor.x = clampf(anchor.x, 0.0, float(frame_w) - 1.0)
	anchor.y = clampf(anchor.y, 0.0, float(frame_h) - 1.0)
	return anchor


## 区域内不透明像素包围盒（a8 > 0）；全透明退化为整个区域。
static func _opaque_bounds(image: Image, region: Rect2i) -> Rect2i:
	var min_x := region.size.x
	var min_y := region.size.y
	var max_x := -1
	var max_y := -1
	for y in range(region.position.y, region.end.y):
		for x in range(region.position.x, region.end.x):
			if image.get_pixel(x, y).a8 > 0:
				if x < min_x:
					min_x = x
				if y < min_y:
					min_y = y
				if x > max_x:
					max_x = x
				if y > max_y:
					max_y = y
	if max_x < 0:
		return region
	return Rect2i(min_x, min_y, max_x - min_x + 1, max_y - min_y + 1)


## 归一化 animation.actions：只保留已知 pose 的合法声明。
## frames 必须是非空 int 数组且索引 < frame_count（去重）；fps 钳制
## [MIN_ACTION_FPS, MAX_ACTION_FPS]（缺省 8）。非法声明整组丢弃（不猜）。
static func _normalize_actions(actions: Dictionary, frame_count: int) -> Dictionary:
	var out: Dictionary = {}
	for pose_key in actions:
		var pose := String(pose_key)
		if not pose in KNOWN_UNIT_POSES:
			continue
		var decl: Variant = actions[pose_key]
		if not (decl is Dictionary):
			continue
		var frames_in: Variant = (decl as Dictionary).get("frames", [])
		if not (frames_in is Array):
			continue
		var frames := PackedInt32Array()
		# 严格声明消费：任何一个索引非法（非整数/越界/重复）都整组丢弃，
		# 不做部分截取（部分帧序是猜测，回落帧 0 更可预测）。
		var valid := true
		for idx in frames_in:
			# JSON 数字解析为 float、GDScript 字面量为 int，两者都接受；
			# bool 是独立 Variant 类型，自然排除。
			if not ((idx is float or idx is int) and int(idx) == idx and int(idx) >= 0 and int(idx) < frame_count and not frames.has(int(idx))):
				valid = false
				break
			frames.append(int(idx))
		if not valid or frames.is_empty():
			continue
		var fps := clampf(float((decl as Dictionary).get("fps", 8.0)), MIN_ACTION_FPS, MAX_ACTION_FPS)
		out[pose] = { "frames": frames, "fps": fps }
	return out


## 按魔数解码位图（PNG/JPEG/WebP/BMP；TGA 无魔数，最后兜底尝试）。
static func _decode_image(bytes: PackedByteArray) -> Image:
	if bytes.size() < 12:
		return null
	var image := Image.new()
	if bytes[0] == 0x89 and bytes[1] == 0x50 and bytes[2] == 0x4E and bytes[3] == 0x47:
		if image.load_png_from_buffer(bytes) == OK:
			return image
		return null
	if bytes[0] == 0xFF and bytes[1] == 0xD8 and bytes[2] == 0xFF:
		if image.load_jpg_from_buffer(bytes) == OK:
			return image
		return null
	if bytes[0] == 0x52 and bytes[1] == 0x49 and bytes[2] == 0x46 and bytes[3] == 0x46 \
			and bytes[8] == 0x57 and bytes[9] == 0x45 and bytes[10] == 0x42 and bytes[11] == 0x50:
		if image.load_webp_from_buffer(bytes) == OK:
			return image
		return null
	if bytes[0] == 0x42 and bytes[1] == 0x4D:
		if image.load_bmp_from_buffer(bytes) == OK:
			return image
		return null
	if image.load_tga_from_buffer(bytes) == OK:
		return image
	return null
