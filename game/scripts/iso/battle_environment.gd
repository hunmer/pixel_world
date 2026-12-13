extends Node3D
## 一个战场一个风场，避免编辑器和独立演出视口互相修改参数。

var direction := Vector2(1.0, 0.35).normalized()
var strength := 1.0
var elapsed := 0.0
var wind := direction
var materials: Array[ShaderMaterial] = []


func advance(delta: float) -> void:
	elapsed += delta
	track_movement(delta)
	if pulse.z > 0.0:
		pulse.z = maxf(0.0, pulse.z - delta * 1.5)
		if layers.has("Grass"):
			layers.Grass.material_override.set_shader_parameter("pulse", pulse)
	var gust := 0.85 + 0.28 * sin(elapsed * 0.79) + 0.12 * sin(elapsed * 1.93)
	wind = direction.normalized() * maxf(strength, 0.0) * (gust + pulse.z * 0.65)
	for material in materials:
		material.set_shader_parameter("wind", wind)


func _process(delta: float) -> void:
	advance(delta)
	var camera := get_viewport().get_camera_3d()
	if camera != null and sky != null and "presentation_distance" in camera:
		update_haze(camera)


var brazier := ShaderMaterial.new()
var canopies := {}


func _init() -> void:
	brazier.shader = preload("res://shaders/battle_brazier.gdshader")
	materials.append(brazier)


func canopy(texture: Texture2D) -> ShaderMaterial:
	if not canopies.has(texture):
		var material := ShaderMaterial.new()
		material.shader = preload("res://shaders/battle_canopy.gdshader")
		material.set_shader_parameter("leaves", texture)
		canopies[texture] = material
		materials.append(material)
	return canopies[texture]


const Iso = preload("res://scripts/iso/iso_projection_3d.gd")
var layers := {}
const LANDSCAPES := ["forest", "desert", "alpine", "town"]
var landscape_override := ""
var landscape := "forest"


## 混合地图默认林谷。雪、沙覆盖三分之一，或城镇格占五分之一时切换。
static func choose_landscape(counts: Dictionary, total: int, requested: String) -> String:
	if requested in LANDSCAPES:
		return requested
	if total <= 0:
		return "forest"
	var urban := int(counts.get(&"village", 0)) + int(counts.get(&"fort", 0)) + int(counts.get(&"wall", 0))
	if urban * 5 >= total:
		return "town"
	var snow := int(counts.get(&"snow", 0))
	var sand := int(counts.get(&"sand", 0))
	if maxi(snow, sand) * 3 >= total:
		return "alpine" if snow >= sand else "desert"
	return "forest"


func populate(renderer: Node) -> void:
	for layer in layers.values():
		materials.erase(layer.material_override)
		layer.free()
	layers.clear()
	drops.clear()
	var footprint := {}
	var counts := {}
	var leaves: Array[Vector3] = []
	var dust: Array[Vector3] = []
	var rays: Array[Vector3] = []
	var water: Array[Vector3] = []
	var fireflies: Array[Vector3] = []
	var grains: Array[Vector3] = []
	var grass: Array[Vector3] = []
	var rng := RandomNumberGenerator.new()
	rng.seed = 773
	for cell: Vector2i in renderer._columns:
		var blocks: Array = renderer._columns[cell]["_blocks"]
		for block in blocks:
			if block.get("occluder_class") == &"terrain":
				footprint[cell] = int(block.level) - 1
				break
		if blocks.is_empty() or renderer._inside_enterable_house(cell):
			continue
		var kind: StringName = renderer._tile_type(cell.x, cell.y)
		counts[kind] = int(counts.get(kind, 0)) + 1
		var top := Iso.grid_to_world(cell, renderer.visual_top_level(cell.x, cell.y))
		drops.append(top)
		for block in blocks:
			if block.has("canopy") and block.get("shed_leaves", true):
				var height: float = -block.render_offset.y * 1.65 / Iso.TILE_PIXELS
				leaves.append(top + Vector3.UP * maxf(0.5, height))
		if (cell.x * 7 + cell.y * 11) % 4 == 0:
			dust.append(top)
		if kind == &"forest" and (cell.x + cell.y * 3) % 5 == 0:
			rays.append(top)
		if kind == &"water":
			water.append(top - Vector3.UP * (Iso.LEVEL_HEIGHT * 0.5 - 0.008))
		if kind in [&"forest", &"grass"] and (cell.x + cell.y) % 2 == 0:
			fireflies.append(top)
		elif kind in [&"sand", &"snow"]:
			grains.append(top + Vector3.UP * (0.12 if kind == &"snow" else 0.0))
		if kind in [&"plain", &"grass", &"forest"] and not renderer._asset_overrides.get(cell, {}).has("tile"):
			for j in (5 if kind == &"grass" else 1):
				grass.append(top + Vector3(rng.randf_range(-0.24, 0.24), 0.0, rng.randf_range(-0.24, 0.24)))
	landscape = choose_landscape(counts, drops.size(), landscape_override)
	valley.set_shader_parameter("landscape", LANDSCAPES.find(landscape))
	build_cliffs(footprint)
	batch("Leaves", leaves, Vector2(0.085, 0.06), preload("res://shaders/battle_leaves.gdshader"))
	batch("Dust", dust, Vector2.ONE * 0.028, preload("res://shaders/battle_dust.gdshader"))
	batch("Rays", rays, Vector2(1.3, 2.6), preload("res://shaders/battle_rays.gdshader"))
	batch("Glints", water, Vector2.ONE * Iso.GRID_STEP, preload("res://shaders/battle_glints.gdshader"))
	batch("Fireflies", fireflies, Vector2.ONE * 0.075, preload("res://shaders/battle_fireflies.gdshader"))
	batch("Spindrift", grains, Vector2(0.08,0.027), preload("res://shaders/battle_spindrift.gdshader"))
	batch("Grass", grass, Vector2(0.25, 0.19), preload("res://shaders/battle_grass.gdshader"))


	set_weather(weather)


## 仅对四邻没有地基的外露边绘制，空格和悬空水面保持原状。
static func cliff_transform(base: Vector3, side: Vector2i) -> Transform3D:
	var normal := Vector3(side.x, 0, side.y)
	var origin := base + normal * Iso.GRID_STEP * 0.5 - Vector3.UP * 2.0
	return Transform3D(Basis(Vector3.UP.cross(normal), Vector3.UP, normal), origin)


func build_cliffs(footprint: Dictionary) -> void:
	var points: Array[Vector3] = []
	var faces: Array[Basis] = []
	for cell: Vector2i in footprint:
		var base := Iso.grid_to_world(cell, footprint[cell])
		for side in [Vector2i.UP, Vector2i.RIGHT, Vector2i.DOWN, Vector2i.LEFT]:
			if footprint.has(cell + side):
				continue
			var edge := cliff_transform(base, side)
			points.append(edge.origin)
			faces.append(edge.basis)
	batch("Cliffs", points, Vector2(Iso.GRID_STEP, 4.0), preload("res://shaders/battle_cliff.gdshader"), faces)
	if layers.has("Cliffs"):
		layers.Cliffs.material_override.set_shader_parameter("landscape", LANDSCAPES.find(landscape))


func batch(label: String, points: Array[Vector3], size: Vector2, shader: Shader, faces: Array[Basis] = []) -> void:
	if points.is_empty():
		return
	var layer := MultiMeshInstance3D.new()
	layer.name = label
	var quad := QuadMesh.new()
	quad.size = size
	var mesh := MultiMesh.new()
	mesh.transform_format = MultiMesh.TRANSFORM_3D
	mesh.mesh = quad
	mesh.instance_count = points.size()
	for index in points.size():
		mesh.set_instance_transform(index, Transform3D(Basis.IDENTITY if faces.is_empty() else faces[index], points[index]))
	layer.multimesh = mesh
	layer.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	layer.extra_cull_margin = 2.0
	var material := ShaderMaterial.new()
	material.shader = shader
	if faces.is_empty():
		material.set_shader_parameter("wind", wind)
		materials.append(material)
	layer.material_override = material
	add_child(layer)
	layers[label] = layer


var grounds := {}


func ground(texture: Texture2D) -> ShaderMaterial:
	if not grounds.has(texture):
		var material := ShaderMaterial.new()
		material.shader = preload("res://shaders/battle_ground.gdshader")
		material.set_shader_parameter("tiles", texture)
		grounds[texture] = material
		materials.append(material)
	return grounds[texture]


var valley := ShaderMaterial.new()
var sky: Environment


func use_sky(environment: Environment) -> void:
	install_focus()
	sky = environment
	sky.background_mode = Environment.BG_CANVAS
	sky.background_canvas_max_layer = -2
	if valley.shader == null:
		var layer := CanvasLayer.new()
		layer.name = "Valley"
		layer.layer = -2
		add_child(layer)
		var backdrop := ColorRect.new()
		backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
		backdrop.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		valley.shader = preload("res://shaders/battle_valley.gdshader")
		backdrop.material = valley
		layer.add_child(backdrop)
	sky.fog_enabled = true
	sky.fog_mode = Environment.FOG_MODE_DEPTH
	sky.fog_density = 0.22
	sky.fog_light_color = Color("c3d5df")
	sky.fog_sky_affect = 0.0


func update_haze(camera: Camera3D) -> void:
	var focus := float(camera.get("presentation_distance"))
	var closeup := 1.0 - smoothstep(8.0, 35.0, focus)
	var axis := camera.global_basis.x
	var pan := axis.dot(camera.get("focus_position")) * 0.007 + axis.z * 0.19 + axis.x * 0.08
	valley.set_shader_parameter("view_offset", Vector2(pan, closeup * 0.09))
	focus_material.set_shader_parameter("max_blur_lod", lerpf(0.85, 2.1, closeup))
	focus_material.set_shader_parameter("focus_half_height", lerpf(0.33, 0.22, closeup))
	sky.fog_depth_begin = focus + 1.5
	sky.fog_depth_end = focus + 15.0


var weather_material := ShaderMaterial.new()
var focus_material := ShaderMaterial.new()


func install_focus() -> void:
	if focus_material.shader != null:
		return
	var layer := CanvasLayer.new()
	layer.name = "LandscapeFocus"
	layer.layer = -1
	add_child(layer)
	var rect := ColorRect.new()
	rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	rect.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	focus_material.shader = preload("res://shaders/tilt_shift_dof.gdshader")
	focus_material.set_shader_parameter("focus_feather", 0.19)
	rect.material = focus_material
	layer.add_child(rect)
	var veil := ColorRect.new()
	veil.mouse_filter = Control.MOUSE_FILTER_IGNORE
	veil.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	weather_material.shader = preload("res://shaders/weather_overlay.gdshader")
	veil.material = weather_material
	layer.add_child(veil)


func attach_glow(light: OmniLight3D) -> void:
	var glow := MeshInstance3D.new()
	glow.name = "Glow"
	var quad := QuadMesh.new()
	quad.size = Vector2.ONE * clampf(light.omni_range * 0.4, 0.3, 2.0)
	glow.mesh = quad
	# 火芯距底座 22 个像素，对齐火焰，保留已有点光源的照射范围。
	glow.position.y = 22.0 / Iso.TILE_PIXELS - 0.55
	glow.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var material := ShaderMaterial.new()
	material.shader = preload("res://shaders/torch_halo.gdshader")
	material.set_shader_parameter("tint", light.light_color)
	material.set_shader_parameter("energy", light.light_energy)
	glow.material_override = material
	light.add_child(glow)


var night := 0.0


func set_night(value: float) -> void:
	night = clampf(value, 0.0, 1.0)
	brazier.set_shader_parameter("night", night)
	if sky != null:
		valley.set_shader_parameter("night", night)
		sky.fog_light_color = Color("c3d5df").lerp(Color("253452"), night)
	if layers.has("Cliffs"):
		layers.Cliffs.material_override.set_shader_parameter("night", night)
	if layers.has("Fireflies"):
		layers.Fireflies.visible = night > 0.05 and weather == "clear"
		layers.Fireflies.material_override.set_shader_parameter("night", night)
	for label in ["Rays", "Dust", "Glints", "Leaves"]:
		if layers.has(label):
			layers[label].material_override.set_shader_parameter("night", night)
			layers[label].visible = (night < 0.999 and weather == "clear") or label in ["Leaves", "Glints"]


var weather := "clear"
var drops: Array[Vector3] = []


func set_weather(mode: String) -> void:
	weather = mode if mode in ["snow", "rain"] else "clear"
	strength = 1.7 if weather == "rain" else (1.2 if weather == "snow" else 1.0)
	if sky != null:
		valley.set_shader_parameter("overcast", 0.0 if weather == "clear" else 0.84)
		weather_material.set_shader_parameter("rain_amount", 1.0 if weather == "rain" else 0.0)
		weather_material.set_shader_parameter("snow_amount", 1.0 if weather == "snow" else 0.0)
		sky.fog_density = 0.22 if weather == "clear" else 0.45
	if layers.has("Weather"):
		materials.erase(layers.Weather.material_override)
		layers.Weather.free()
		layers.erase("Weather")
	if weather != "clear" and not drops.is_empty():
		batch("Weather", drops, Vector2(0.048, 0.16), preload("res://shaders/battle_weather.gdshader"))
		layers.Weather.material_override.set_shader_parameter("snow", weather == "snow")
	set_night(night)


## 回合制下跟随当前移动者，草丛只接收一个世界坐标和回弹权重。
var units: Dictionary = {}
var previous := {}
var foot := Vector3.ZERO


func track_movement(delta: float) -> void:
	if not layers.has("Grass"):
		return
	var next := Vector3(foot.x, foot.y, maxf(0.0, foot.z - delta * 3.5))
	for id in units:
		if not is_instance_valid(units[id]):
			previous.erase(id)
			continue
		var unit: Node3D = units[id]
		if not unit.is_visible_in_tree():
			continue
		var pos := unit.global_position
		if previous.has(id) and previous[id].distance_squared_to(pos) > 0.000001:
			next = Vector3(pos.x, pos.z, 1.0)
		previous[id] = pos
	if next != foot:
		foot = next
		layers.Grass.material_override.set_shader_parameter("foot", foot)


var pulse := Vector3.ZERO


func impact(event: Dictionary) -> void:
	if not event.get("hit", true) or int(event.get("damage", 0)) <= 0:
		return
	var target: Variant = units.get(event.get("target_id"))
	if is_instance_valid(target):
		var pos: Vector3 = target.global_position
		pulse = Vector3(pos.x, pos.z, 1.0)
