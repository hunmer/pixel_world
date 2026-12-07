## studio_release_assets.gd — 校验安装版本中的素材描述符与内容寻址原图。
extends RefCounted

const Manifest = preload("res://scripts/studio/studio_manifest.gd")
const Catalog = preload("res://scripts/assets/user_asset_catalog.gd")
const AssetService = preload("res://scripts/assets/user_asset_service.gd")
const LIBRARY_PATH := "assets/library.json"


static func validate(manifest: Dictionary, chapter: Dictionary, read: Callable) -> String:
	var files := {}
	for file: Dictionary in manifest["files"]:
		files[file["path"]] = file
	if not files.has(LIBRARY_PATH):
		return "清单缺少 %s" % LIBRARY_PATH
	var library_bytes: PackedByteArray = read.call(files[LIBRARY_PATH])
	var library: Variant = JSON.parse_string(library_bytes.get_string_from_utf8())
	if not library is Dictionary or library.get("version") != 1 or not library.get("assets") is Array:
		return "素材库格式无效"
	var descriptors := {}
	for descriptor: Variant in library["assets"]:
		if not descriptor is Dictionary or not descriptor.get("id") is String:
			return "素材描述符缺少 ID"
		var id: String = descriptor["id"]
		if descriptors.has(id):
			return "素材 ID 重复：%s" % id
		var error := _validate_descriptor(descriptor, files, read)
		if not error.is_empty():
			return error
		descriptors[id] = descriptor
	if descriptors != chapter.get("user_assets", {}):
		return "战场素材快照与素材库不一致"
	var entries := {
		"building": chapter.get("buildings", []),
		"plant": chapter.get("props", []),
		"terrain": chapter.get("tile_overrides", {}).values(),
	}
	for kind: String in entries:
		for entry: Dictionary in entries[kind]:
			var id := str(entry.get("asset_id", ""))
			if not id.is_empty() and descriptors.get(id, {}).get("kind") != kind:
				return "缺少 %s 类型素材：%s" % [kind, id]
	return ""


static func _validate_descriptor(d: Dictionary, files: Dictionary, read: Callable) -> String:
	var id: String = d["id"]
	var sha: Variant = d.get("sha256")
	if not sha is String or not Manifest.validate_sha256(sha).is_empty():
		return "素材 %s 的哈希无效" % id
	var file: Dictionary = files.get("blobs/%s/%s" % [sha.substr(0, 2), sha], {})
	if file.get("sha256") != sha or file.get("size") != d.get("bytes"):
		return "素材 %s 缺少对应原图" % id
	for field in ["width", "height"]:
		if not Manifest.is_json_int(d.get(field)) or d[field] < 1 or d[field] > Catalog.MAX_SIDE_PIXELS:
			return "素材 %s 的 %s 无效" % [id, field]
	# 角色帧格留给项目角色运行时。共用字段仍走同一描述符校验。
	var visual_descriptor := d.duplicate()
	if not d.has("tags"):
		visual_descriptor["tags"] = []
	if not d.has("render") or d["render"] is Dictionary:
		var render := Catalog.default_render()
		render.merge(d.get("render", {}), true)
		visual_descriptor["render"] = render
	if d.get("kind") == "character":
		visual_descriptor["kind"] = Catalog.KIND_PLANT
	var errors := Catalog.validate_descriptor(visual_descriptor, "assets", Manifest.MAX_FILE_BYTES)
	if not errors.is_empty():
		return errors[0]
	var image := Image.new()
	var bytes: PackedByteArray = read.call(file)
	if AssetService.decode_image_bytes(bytes, image).is_empty() or image.get_width() != int(d["width"]) or image.get_height() != int(d["height"]):
		return "素材 %s 的原图格式或尺寸不符" % id
	return ""
