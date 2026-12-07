## flora_collision.gd — 植物碰撞开关与以摆放格为起点的矩形占用。
extends RefCounted

const MAX_SIZE: int = 8


static func definition(species: Dictionary, layer: String, placement: String) -> Dictionary:
	var traits_value: Variant = species.get("traits", {})
	var traits: Dictionary = traits_value if traits_value is Dictionary else {}
	var legacy_enabled: bool = bool(traits.get(
		"blocks_movement", placement == "ground" and layer in ["tree", "decoration"]
	))
	var collision: Dictionary = species.get("collision", {})
	return {
		"enabled": placement == "ground" and bool(collision.get("enabled", legacy_enabled)),
		"width": int(collision.get("width", 1)),
		"height": int(collision.get("height", 1)),
	}


static func occupied_cells(anchor: Vector2i, collision: Dictionary) -> Array[Vector2i]:
	var cells: Array[Vector2i] = []
	if not bool(collision.get("enabled", false)):
		return cells
	for y: int in range(int(collision.get("height", 1))):
		for x: int in range(int(collision.get("width", 1))):
			cells.append(anchor + Vector2i(x, y))
	return cells


static func validation_error(value: Variant) -> String:
	if not value is Dictionary:
		return "collision must be a Dictionary"
	var collision: Dictionary = value
	for key: Variant in collision:
		if key not in ["enabled", "width", "height"]:
			return "collision contains unknown field %s" % key
	if not collision.get("enabled") is bool:
		return "collision.enabled must be a bool"
	for field: String in ["width", "height"]:
		var size: Variant = collision.get(field)
		if not (size is int or size is float):
			return "collision.%s must be an integer in 1..8" % field
		if not is_finite(float(size)) or float(size) != floorf(float(size)) or size < 1 or size > MAX_SIZE:
			return "collision.%s must be an integer in 1..8" % field
	return ""
