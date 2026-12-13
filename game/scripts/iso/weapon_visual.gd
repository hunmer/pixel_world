## Pixel-space equipment overlay. Keep combat stats, source atlas and its normal map intact.
extends Sprite3D

const Seed = preload("res://scripts/studio/seed_content_pack.gd")
const BY_TYPE := {
	"sword": "iron_sword", "lance": "iron_lance", "axe": "battle_axe",
	"bow": "longbow", "staff": "magic_staff", "anima": "magic_staff", "dark": "magic_staff",
}
const IMPACT := {"axe_sweep": 10, "hammer_slam": 10, "bow_shoot": 12,
	"staff_cast": 10, "greatsword_cleave": 3, "shield_bash": 10}
static var _defaults: Dictionary = {}
var equipment: Dictionary
var impact := 6
var _cache := {}
var _last_key := ""

static func weapon_id(unit: Dictionary) -> String:
	var job := StringName(unit.get(&"classId", &""))
	var weapon: Dictionary = unit.get(&"weapon", {})
	var kind := String(weapon.get(&"type", ProfessionData.get_profession(job).get(&"weaponType", "")))
	if job == &"assassin" and kind == "sword":
		return "dagger"
	return BY_TYPE.get(kind, "")


static func resolve(unit: Dictionary, chapter: Dictionary) -> Dictionary:
	var id := weapon_id(unit)
	if id.is_empty():
		return {}
	var snapshot: Dictionary = chapter.get("user_assets", {})
	var descriptor: Dictionary = snapshot.get("weapon_" + id, {})
	var image: Image
	if descriptor.get("kind") == "weapon":
		var loaded := StudioUnitVisual.load_blob_texture(chapter.get("studio_asset_root", ""),
			descriptor.get("sha256", ""), chapter.get("studio_blob_root", ""))
		if loaded.get("ok", false):
			image = loaded.texture.get_image()
	if image == null:
		if _defaults.is_empty():
			var path := Seed.readable_path("weapons/catalog.json")
			if path.is_empty():
				return {}
			_defaults = JSON.parse_string(FileAccess.get_file_as_string(path))
		descriptor = _defaults.get(id, {})
		var png := Seed.readable_path("weapons/" + id + ".png")
		if png.is_empty():
			return {}
		image = Image.new()
		if image.load_png_from_buffer(FileAccess.get_file_as_bytes(png)) != OK:
			return {}
	var spec: Dictionary = descriptor.get("weapon", {})
	var action := String(spec.get("action", ""))
	var track: Dictionary = spec.get("tracks", {}).get(action, {})
	if track.get("bakedFrames", []).size() != 16 or spec.get("pivot", []).size() != 2:
		return {}
	return {"id": id, "action": action, "image": image, "track": track,
		"pivot": Vector2(spec.pivot[0], spec.pivot[1])}


func setup(data: Dictionary, actor: Sprite3D) -> void:
	equipment = data
	impact = IMPACT.get(data.action, 6)
	name = "HeldWeapon"
	billboard = BaseMaterial3D.BILLBOARD_ENABLED
	texture_filter = BaseMaterial3D.TEXTURE_FILTER_NEAREST
	alpha_cut = SpriteBase3D.ALPHA_CUT_DISABLED
	render_priority = 1
	shaded = actor.shaded
	actor.add_child(self)


func sync(actor: Sprite3D, pose: StringName, frame: int) -> void:
	visible = pose in [&"idle", &"run", &"attack"] and actor.texture != null
	if not visible:
		return
	pixel_size = actor.pixel_size
	offset = actor.offset
	flip_h = actor.flip_h
	modulate = actor.modulate
	var attacking := pose == &"attack"
	var region := (actor.texture as AtlasTexture).region if actor.texture is AtlasTexture else Rect2()
	var key := "%s:%d:%s" % [pose, frame if attacking else 0, region.position]
	if key == _last_key:
		return
	_last_key = key
	if not _cache.has(key):
		var body := actor.texture.get_image()
		if body == null or body.get_size() != Vector2i(64, 64):
			visible = false
			return
		_cache[key] = ImageTexture.create_from_image(render_layer(equipment, body, frame if attacking else 0, attacking))
	texture = _cache[key]


## Inverse nearest-neighbour sampling matches the editor's canvas transform.
## Mask only opaque actor pixels, so a glove never cuts a hole in empty space.
static func render_layer(data: Dictionary, body: Image, frame: int, attacking: bool) -> Image:
	var layer := Image.create(64, 64, false, Image.FORMAT_RGBA8)
	var tf: Dictionary = data.track.bakedFrames[frame]
	if not tf.get("visible", true):
		return layer
	var pos := Vector2(tf.x, tf.y)
	var factor := float(tf.scale)
	var mask := {}
	for pair in data.track.get("masks", {}).get(str(frame), []):
		mask[Vector2i(pair[0], pair[1])] = true
	if not attacking:
		# Original idle/run sprites are shorter and stand at y=63 instead of y=60.
		factor *= 0.86
		pos = Vector2(32, 63) + (pos - Vector2(29, 60)) * 0.86
	var axes := Vector2(-1 if tf.flipX else 1, -1 if tf.flipY else 1) * factor
	if absf(factor) < 0.01:
		return layer
	var transform := Transform2D(deg_to_rad(tf.rot), axes, 0, pos).affine_inverse()
	var source: Image = data.image
	var bounds := Rect2i(Vector2i.ZERO, source.get_size())
	for y in 64:
		for x in 64:
			var pixel := Vector2i(x, y)
			var local := Vector2i((transform * Vector2(x + 0.5, y + 0.5) + Vector2(data.pivot)).floor())
			if not bounds.has_point(local):
				continue
			var covered := mask.has(pixel) if attacking else pos.distance_squared_to(Vector2(pixel)) <= 4.0
			if (tf.zOrder == "behind" or covered) and body.get_pixel(x, y).a > 0.5:
				continue
			layer.set_pixel(x, y, source.get_pixelv(local))
	return layer
