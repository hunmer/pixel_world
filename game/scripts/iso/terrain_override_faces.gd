extends RefCounted
## 将等距地块图采样为柱体顶面、右壁和左壁，保持与网页地形贴图一致。

const FACE_SIZE := 16


static func bake(texture: Texture2D) -> Texture2D:
	var source := texture.get_image()
	if source == null or source.is_empty():
		return null
	var size := source.get_size()
	if maxi(size.x, size.y) > 256:
		var scale := 256.0 / maxi(size.x, size.y)
		source.resize(maxi(1, roundi(size.x * scale)), maxi(1, roundi(size.y * scale)), Image.INTERPOLATE_NEAREST)
	var first := source.get_size()
	var last := Vector2i(-1, -1)
	var opaque := 0
	var fallback := Color.WHITE
	for y in source.get_height():
		for x in source.get_width():
			var color := source.get_pixel(x, y)
			if color.a < 0.5:
				continue
			if opaque == 0:
				fallback = color
			opaque += 1
			first = first.min(Vector2i(x, y))
			last = last.max(Vector2i(x, y))
	if opaque == 0:
		return null

	var faces := _source_faces(source, first, last, opaque)
	var result := Image.create(FACE_SIZE * 3, FACE_SIZE, false, Image.FORMAT_RGB8)
	for face_index in faces.size():
		var face: Array = faces[face_index]
		for y in FACE_SIZE:
			for x in FACE_SIZE:
				var uv := (Vector2(x, y) + Vector2(0.5, 0.5)) / FACE_SIZE
				result.set_pixel(face_index * FACE_SIZE + x, y, _sample_face(source, face, uv, fallback))
	return ImageTexture.create_from_image(result)


static func _source_faces(source: Image, first: Vector2i, last: Vector2i, opaque: int) -> Array:
	var flat := [Vector2(first), Vector2(last.x, first.y), Vector2(last), Vector2(first.x, last.y)]
	var span := last.x - first.x
	if span < 8 or opaque >= 0.85 * (span + 1) * (last.y - first.y + 1):
		return [flat, flat, flat]
	var inset := maxi(1, roundi(span * 0.04))
	var left := Vector2i(first.x + inset, first.y)
	var right := Vector2i(last.x - inset, first.y)
	while left.y < last.y and source.get_pixelv(left).a < 0.5:
		left.y += 1
	while right.y < last.y and source.get_pixelv(right).a < 0.5:
		right.y += 1
	var back := Vector2((first.x + last.x) * 0.5, first.y + 1)
	var front := Vector2(back.x, left.y + right.y - back.y)
	if left.y <= back.y or right.y <= back.y or front.y >= last.y - 1:
		return [flat, flat, flat]
	var l := Vector2(left)
	var r := Vector2(right)
	var down := Vector2(0, last.y - front.y)
	return [[back, r, front, l], [front, r, r + down, front + down], [l, front, front + down, l + down]]


static func _sample_face(source: Image, face: Array, uv: Vector2, fallback: Color) -> Color:
	for attempt in 8:
		var top: Vector2 = face[0].lerp(face[1], uv.x)
		var bottom: Vector2 = face[3].lerp(face[2], uv.x)
		var point := Vector2i(top.lerp(bottom, uv.y).round())
		if Rect2i(Vector2i.ZERO, source.get_size()).has_point(point):
			var color := source.get_pixelv(point)
			if color.a >= 0.5:
				return color
		uv = uv.lerp(Vector2(0.5, 0.5), 0.5)
	return fallback
