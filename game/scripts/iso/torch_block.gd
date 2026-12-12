extends RefCounted
## iso/torch_block.gd — 四向火把块的资源描述与 3D 局部光工厂。

const TORCH_SHEET := "res://assets/props/torch_four_direction.png"
const TORCH_NORMAL_SHEET := "res://assets/props/torch_four_direction_normal.png"
const DEFAULT_LIGHT_COLOR := Color(1.0, 0.48, 0.14)
const DEFAULT_LIGHT_ENERGY := 1.8
const DEFAULT_LIGHT_RANGE := 3.6

static func descriptor(
	cell: Vector2i,
	level: int = 2,
	rotation: int = 0,
	light_energy: float = DEFAULT_LIGHT_ENERGY,
	light_range: float = DEFAULT_LIGHT_RANGE,
	light_color: Color = DEFAULT_LIGHT_COLOR
) -> Dictionary:
	return {
		"cell": cell,
		"level": level,
		"rotation": posmod(rotation, 4),
		"texture_path": TORCH_SHEET,
		"direction_mode": "four_directions",
		"emissive": true,
		"light_color": light_color,
		"light_energy": light_energy,
		"light_range": light_range,
	}

static func apply_light_settings(light: OmniLight3D, energy: float, radius: float, color: Color) -> void:
	light.light_energy = maxf(energy, 0.0) if is_finite(energy) else DEFAULT_LIGHT_ENERGY
	light.omni_range = maxf(radius, 0.001) if is_finite(radius) else DEFAULT_LIGHT_RANGE
	light.light_color = color

static func make_light(
	parent: Node3D,
	world_position: Vector3,
	energy: float = DEFAULT_LIGHT_ENERGY,
	radius: float = DEFAULT_LIGHT_RANGE,
	color: Color = DEFAULT_LIGHT_COLOR
) -> OmniLight3D:
	var light := OmniLight3D.new()
	light.name = "TorchLight"
	light.position = world_position + Vector3.UP * 0.55
	apply_light_settings(light, energy, radius, color)
	light.shadow_enabled = false
	parent.add_child(light)
	return light

static func make_glow_material() -> StandardMaterial3D:
	var material := StandardMaterial3D.new()
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR
	material.alpha_scissor_threshold = 0.1
	material.emission_enabled = true
	material.emission = Color(1.0, 0.22, 0.03)
	material.emission_energy_multiplier = 2.0
	material.texture_filter = BaseMaterial3D.TEXTURE_FILTER_NEAREST
	return material

static func validate_four_direction_sheet(image: Image) -> bool:
	return image != null and image.get_width() == image.get_height() * 4

static func normal_map_import_note() -> String:
	return "Generated with LibTV General Image 3; OpenGL tangent normals; import as Normal Map and disable sRGB."
