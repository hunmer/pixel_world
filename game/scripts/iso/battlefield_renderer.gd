## iso/battlefield_renderer.gd — JSON 战场的等距方块渲染器（像素版 Minecraft 风格）
##
## 复用世界渲染管线（isometric_column_batch + TerrainMaterialRegistry 贴图 + 程序化水面），
## 把战棋 GridSystem 的 11 种地形渲染成高低起伏的方块柱，替代旧的平面色块 fallback。
##
## 用法（独立战斗场景）：
##   var r := BattlefieldRenderer.new()
##   board.add_child(r)          # 或任意 Node2D 容器
##   r.setup(grid)               # grid: GridSystem（tiles[y][x].type）
##   r.coord_for(x, y)           # 格心屏幕坐标（含站立层高度）
##   r.stand_level(x, y)         # 该格站立层（柱顶）
##   r.pick_cell(screen, rect)   # 屏幕坐标 → 格子（多高度感知拾取）
##
## 高度仅用于视觉与遮挡（range_overlay alpha / 单位 Y 定位），不改变移动/战斗逻辑。

class_name BattlefieldRenderer
extends Node2D

const ColumnBatchScript = preload("res://scripts/isometric_column_batch.gd")
const Terrain3DScript = preload("res://scripts/iso/isometric_terrain_3d.gd")
const IsoProjection = preload("res://scripts/iso/iso_projection_3d.gd")
const TerrainMaterialRegistryScript = preload("res://scripts/world/terrain_material_registry.gd")
const BlockLayoutScript = preload("res://scripts/core/block_layout.gd")
const TerrainOverrideFaces = preload("res://scripts/iso/terrain_override_faces.gd")
const TorchBlockScript = preload("res://scripts/iso/torch_block.gd")

## 材质配置来源（只读 materials 段，不加载整套生态配置）
const MATERIALS_CONFIG_PATH := "res://config/battlefield_materials.json"

## 地形 → 柱组合定义（top=顶面材质, column=柱体材质, height=站立层）
## 陆地柱方块占 lvl 0..height-1（顶面在 height-1）；water 的 height 即水面层
## （bed=0 + 水面=1，与 plain 顶面平齐 → pick/stand_level 测试一致）。
const TERRAIN_STYLES := {
	&"plain":    {"top": &"grass",      "column": &"soil",      "height": 2},
	&"forest":   {"top": &"grass",      "column": &"soil",      "height": 2},
	&"mountain": {"top": &"rock",       "column": &"rock",      "height": 5},
	&"water":    {"top": &"moist_soil", "column": &"moist_soil", "height": 1},
	&"fort":     {"top": &"mossy_rock", "column": &"rock",      "height": 3},
	&"village":  {"top": &"parched_soil", "column": &"soil",    "height": 2},
	&"wall":     {"top": &"rock",       "column": &"rock",      "height": 4},
	&"sand":    {"top": &"sand",         "column": &"sand",   "height": 2},
	&"snow":    {"top": &"snow",         "column": &"snow",   "height": 2},
	&"grass":   {"top": &"sparse_grass", "column": &"soil",   "height": 2},
	&"rocky":   {"top": &"rock_grass",   "column": &"rock",   "height": 3},
}

## 装饰物（level=相对柱顶的附加层，此处全部贴柱顶；offset_y 由贴图高度自适应）
const TERRAIN_PROPS := {
	&"forest":  [
		"res://tiles/trees/broadleaf_tree.png",
		"res://tiles/trees/pine_tree.png",
		"res://tiles/trees/birch_tree.png",
	],
	&"village": ["res://tiles/trees/apple_tree.png"],
	&"fort":    ["res://tiles/decorations/mossy_boulder_large.png"],
	&"snow":    [
		"res://tiles/decorations/snowy_tree_stump.png",
		"res://tiles/decorations/snowy_tree_stump_tall.png",
	],
}

## 柱顶贴图的绘制高度（32×32 补齐后顶面菱形底部距中心 13px，见 _pad_texture_to_32）
const TOP_TEXTURE_BASE := 26.0

## 水体参数（语义同 main.gd：WATER_SURFACE_LEVEL 是水面层，侧壁逐层填充到水面）
const WATER_SURFACE_ALPHA := 0.38
const WATER_SIDE_ALPHA := 0.50
const WATER_DROP := 0.5
const WATER_SURFACE_DROP_PX := IsoCoords.LEVEL_H * WATER_DROP
const WATER_COLOR := Color(0.070, 0.320, 0.520, 1.0)
const SORT_DIAGONAL_STRIDE := 128.0

## 拾取时尝试的最高层（显式布局允许 0..16，旧柱最高 5）
const PICK_MAX_LEVEL := BlockLayoutScript.MAX_Z

var grid: GridSystem = null
var _columns: Dictionary = {}  # 2D 编辑器: Vector2i -> ColumnBatch；3D: cell -> block 记录
var atmosphere: Node3D
var _terrain_3d: Node3D = null
## 自定义植物覆盖表（编辑器植物层 / JSON 战场 props）：cell -> 贴图路径。
## ""=显式无植物（压制该地形默认装饰）；缺省格在旧柱体模式走 TERRAIN_PROPS，
## 显式 block_layout 仅渲染明确记录的 props。
var _custom_props: Dictionary = {}
## 空字典 = 旧柱体模式；非空 = 每格仅在指定 z 绘制一个独立方块。
var _block_layout: Dictionary = {}
## 用户素材视觉覆盖表（运行时 Texture，不参与序列化）：cell -> {layer:"tile"|"prop", visual}。
## visual 来自 UserAssetVisualAdapter：{texture, render_offset, canvas_size, asset_id, kind, missing}。
## layer="tile"：3D 使用素材柱体，2D 使用整图地块。
##               逻辑地形/高度/拾取不变；layer="prop"：素材植物块替代该格装饰物选取。
var _asset_overrides: Dictionary = {}
var _terrain_override_textures: Dictionary = {}
## 单实例建筑：每项 {cell,instance_id,asset_id,rotation,visual}。
## 只挂在占地包围矩形 origin 格，grid_anchor 指向整片占地中心，绝不逐格复制。
var _building_visuals: Array = []
var _building_ground := {}
var _camera_quadrant := 0
var building_fade_enabled := true
var _building_occlusion := preload("res://scripts/iso/building_occlusion_controller.gd").new()
var _interior_view: Node3D = null
var _interior_dirty: bool = true
var _interior_revealed: Dictionary = {}
var _torch_lights: Array[OmniLight3D] = []
var _torch_blocks: Array[Dictionary] = []
var _torch_night_amount := 1.0
## 调试断言入口：缩放展示状态不会写回地图或修改碰撞。
var interior_revealed_count: int = 0

## ---- 材质/贴图缓存（battle 与 editor 场景共享，静态避免重复加载） ----
static var _shared_registry: TerrainMaterialRegistry = null
static var _shared_textures: Dictionary = {}   # surface_id -> {top: Texture2D, column: Texture2D, underwater: Texture2D}
static var _shared_water: Dictionary = {}      # face -> Texture2D
static var _shared_props: Dictionary = {}      # path -> Texture2D
static var _shared_prop_bottoms: Dictionary = {}  # path -> 最底非透明像素行的下边界（贴图像素坐标）


func _init() -> void:
	# refresh_cell 会删除并重新 append 单柱；必须按 sort_for 的 Y 键排序，
	# 否则新节点落到末尾，反向/前后相邻块的遮挡随编辑顺序改变。
	y_sort_enabled = true


func _active_camera() -> Camera3D:
	var viewport := get_viewport()
	return viewport.get_camera_3d() if viewport != null else null


func _ready() -> void:
	name = "TerrainLayer"
	if _active_camera() != null:
		_ensure_terrain_3d()

## 中立居民在建筑旁漫步时不触发淡化。
func _process(delta: float) -> void:
	_sync_interiors()
	if _terrain_3d == null:
		return
	var targets: Array[Sprite3D] = []
	if building_fade_enabled and not _building_visuals.is_empty():
		for node: Node in get_tree().get_nodes_in_group("building_occlusion_units"):
			if not node is UnitSprite3D or node.unit.get(&"faction") == &"other":
				continue
			if node.get_viewport() == get_viewport() and is_instance_valid(node.portrait):
				targets.append(node.portrait)
	_building_occlusion.update(delta, _terrain_3d, _active_camera(), targets)


## 缩放带滞回：放大至 reveal_zoom 展开，缩小至 hide_zoom 合上。
## 只在状态变化时重建外观 origin，格子碰撞始终由 BuildingInterior 决定。
func _sync_interiors() -> void:
	var camera := _active_camera()
	if camera == null or grid == null:
		return
	if _interior_view == null:
		_interior_view = preload("res://scripts/iso/building_interior_view.gd").new()
		_interior_view.name = "BuildingInteriors"
		add_child(_interior_view)
	if _interior_dirty:
		_interior_view.rebuild(_building_visuals, self)
		_interior_dirty = false
	var zoom_value: Variant = camera.get("zoom")
	var zoom := float(zoom_value) if zoom_value != null else 1.0
	var next: Dictionary = {}
	var affected: Dictionary = {}
	interior_revealed_count = 0
	for raw in _building_visuals:
		var entry: Dictionary = raw
		var interior: Dictionary = entry.get("visual", {}).get("interior", {})
		var id := String(entry.get("instance_id", ""))
		if not bool(interior.get("enabled", false)):
			if bool(_interior_revealed.get(id, false)):
				affected[_building_cell(entry)] = true
			continue
		var was := bool(_interior_revealed.get(id, false))
		var reveal := zoom > float(interior.get("hide_zoom", 1.5)) if was else zoom >= float(interior.get("reveal_zoom", 1.8))
		next[id] = reveal
		if reveal:
			interior_revealed_count += 1
		if reveal != was:
			affected[_building_cell(entry)] = true
			print_verbose("[building-interior] %s revealed=%s zoom=%.2f" % [id, reveal, zoom])
	_interior_revealed = next
	_interior_view.set_revealed(next)
	for cell: Vector2i in affected:
		refresh_cell(cell.x, cell.y)


func interior_states_snapshot() -> Dictionary:
	return _interior_revealed.duplicate()


func _ensure_terrain_3d() -> void:
	if _terrain_3d != null:
		return
	_terrain_3d = Terrain3DScript.new()
	_terrain_3d.name = "BattlefieldTerrain3D"
	_terrain_3d.atmosphere = atmosphere
	_terrain_3d.set_building_ground(_building_ground)
	add_child(_terrain_3d)


## 战场在 setup 前启用，保留编辑器的静态渲染。
func enable_environment() -> void:
	if atmosphere == null:
		atmosphere = preload("res://scripts/iso/battle_environment.gd").new()
		atmosphere.name = "BattleEnvironment"
		for surface in [&"grass", &"sparse_grass", &"sand", &"snow"]:
			var tex := _surface_texture(surface, &"top")
			if tex != null:
				var material: ShaderMaterial = atmosphere.ground(tex)
				if surface in [&"sand", &"snow"]:
					material.set_shader_parameter("drift", 1 if surface == &"sand" else 2)
				else:
					material.set_shader_parameter("meadow", true)
		add_child(atmosphere)
		if _terrain_3d != null:
			_terrain_3d.atmosphere = atmosphere


func setup(p_grid: GridSystem) -> void:
	grid = p_grid
	_interior_dirty = true
	_clear_columns()
	if grid == null:
		return
	for y in range(grid.height):
		for x in range(grid.width):
			_build_column(Vector2i(x, y))
	if _terrain_3d != null:
		_terrain_3d.flush()
		if atmosphere != null:
			atmosphere.populate(self)
	if not _torch_blocks.is_empty():
		set_torch_blocks(_torch_blocks)
	print("[battlefield-render] 等距 3D 方块渲染完成: %dx%d, %d 柱" % [
		grid.width, grid.height, _columns.size()
	])


## 使用当前网格整体重建。
func rebuild_all() -> void:
	setup(grid)


## 重建单格并刷新渲染批次。
func refresh_cell(x: int, y: int, refresh_environment := true) -> void:
	var cell := Vector2i(x, y)
	if _columns.has(cell):
		var old: Variant = _columns[cell]
		_columns.erase(cell)
		if old is Node:
			old.queue_free()
		elif _terrain_3d != null:
			_terrain_3d.remove_cell(cell)
	if grid != null and _in_bounds(cell):
		_build_column(cell)
	if _terrain_3d != null:
		_terrain_3d.flush()
		if refresh_environment and atmosphere != null:
			atmosphere.populate(self)


## 批量设置自定义植物覆盖（setup 前调用即可生效；setup 后需 rebuild_all）。
## props: [{x,y,texture}] 或 [{x,y,asset_id}]；素材植物由 set_custom_assets 注入。
func set_custom_props(props: Array) -> void:
	_custom_props.clear()
	for p in props:
		if p.has("texture"):
			_custom_props[Vector2i(int(p.x), int(p.y))] = String(p.texture)


## setup 前注入显式单块布局；传空字典恢复旧柱体模式。
func set_block_layout(layout: Dictionary) -> void:
	_block_layout = layout.duplicate(true)


func has_explicit_block_layout() -> bool:
	return not _block_layout.is_empty()


func cell_z(cell: Vector2i) -> int:
	return BlockLayoutScript.z_at(_block_layout, cell, grid.width if grid != null else 0) if has_explicit_block_layout() else 0


## 单格设置自定义植物（不重建，随下一次 refresh_cell 生效）；
## texture 为空 = 清除该格覆盖：旧柱体模式恢复默认装饰，显式布局保持纯方块。
func set_cell_prop(cell: Vector2i, texture: String) -> void:
	if texture.is_empty():
		_custom_props.erase(cell)
	else:
		_custom_props[cell] = texture


## 批量设置用户素材视觉覆盖（setup 前调用生效；setup 后需 rebuild_all）。
## entries: [{x:int, y:int, layer:"prop"|"tile", visual:Dictionary}]（UserAssetVisualAdapter.visual_for_entries 产出）。
## 同格允许 tile+prop 两层并存（地块整图 + 素材植物叠加）。
func set_custom_assets(entries: Array) -> void:
	_asset_overrides.clear()
	_terrain_override_textures.clear()
	for e in entries:
		if not (e is Dictionary):
			continue
		var cell := Vector2i(int(e.get("x", -1)), int(e.get("y", -1)))
		if cell.x < 0 or cell.y < 0:
			continue
		var visual: Dictionary = e.get("visual", {})
		if visual.is_empty():
			continue
		var rec: Dictionary = _asset_overrides.get(cell, {})
		rec[String(e.get("layer", "prop"))] = visual
		_asset_overrides[cell] = rec


## 设置四向火把。条目可选 light_energy、light_color（Color）和 light_range。
## 兼容原有 energy / range 字段；未设置时使用默认暖光。
func set_torch_blocks(torch_entries: Array) -> void:
	var incoming := torch_entries.duplicate(true)
	var affected := {}
	for block in _torch_blocks:
		affected[block["cell"]] = true
	for light in _torch_lights:
		if is_instance_valid(light):
			light.hide()
			light.queue_free()
	_torch_lights.clear()
	_torch_blocks.clear()
	for raw in incoming:
		if not raw is Dictionary:
			continue
		var entry: Dictionary = raw
		var cell: Vector2i = entry.get("cell", Vector2i(int(entry.get("x", -1)), int(entry.get("y", -1))))
		if cell.x < 0 or cell.y < 0 or (grid != null and not _in_bounds(cell)):
			continue
		var level := int(entry["level"]) if entry.has("level") else (visual_top_level(cell.x, cell.y) if grid != null else 2)
		var energy := float(entry.get("light_energy", entry.get("energy", TorchBlockScript.DEFAULT_LIGHT_ENERGY)))
		var radius := float(entry.get("light_range", entry.get("range", TorchBlockScript.DEFAULT_LIGHT_RANGE)))
		var color: Variant = entry.get("light_color", TorchBlockScript.DEFAULT_LIGHT_COLOR)
		if color is String:
			color = Color.from_string(color, TorchBlockScript.DEFAULT_LIGHT_COLOR)
		var block := TorchBlockScript.descriptor(cell, level, int(entry.get("rotation", 0)),
			energy, radius, color if color is Color else TorchBlockScript.DEFAULT_LIGHT_COLOR)
		_torch_blocks.append(block)
		affected[cell] = true
		if _terrain_3d != null:
			var world := IsoProjection.grid_to_world(cell, level)
			_torch_lights.append(TorchBlockScript.make_light(_terrain_3d, world,
				float(block["light_energy"]) * _torch_night_amount, block["light_range"], block["light_color"]))
			if atmosphere != null:
				atmosphere.attach_glow(_torch_lights.back())
	if grid != null:
		for cell: Vector2i in affected:
			if _in_bounds(cell):
				_build_column(cell)
		if _terrain_3d != null:
			_terrain_3d.flush()


## 仅缩放火把的局部光，不改贴图或已配置的亮度上限。
func set_torch_night_amount(amount: float) -> void:
	var next := clampf(amount, 0.0, 1.0)
	if is_equal_approx(next, _torch_night_amount):
		return
	_torch_night_amount = next
	for index in _torch_lights.size():
		var light := _torch_lights[index]
		if is_instance_valid(light):
			light.light_energy = maxf(0.0, float(_torch_blocks[index]["light_energy"])) * next
			var glow := light.get_node_or_null("Glow") as MeshInstance3D
			if glow != null:
				glow.material_override.set_shader_parameter("energy", light.light_energy)


## 建筑为避免底座穿地会沿视线前移。按脚点和地基判断前后，
## 只补偿被前移平面盖住的前排立绘，屏幕投影和逻辑位置保持不变。
func align_town_portraits(origins: Dictionary) -> void:
	var camera := _active_camera()
	if camera == null or _terrain_3d == null:
		return
	var axes := camera.global_basis
	var buildings: Array[Dictionary] = []
	for raw: Dictionary in _building_visuals:
		for entry: Dictionary in _terrain_3d.get_prop_block_occlusion_data(_building_cell(raw)):
			if entry.building:
				buildings.append(entry)
	for sprite: UnitSprite3D in origins:
		var portrait := sprite.portrait
		var origin: Vector3 = origins[sprite]
		# 立绘始终面向镜头，世界竖轴却有俯角缩短。让帧的脚点投影落在地面原点。
		origin.y /= maxf(axes.y.y, 0.001)
		var center := sprite.to_global(origin)
		var half := portrait.texture.get_size() * portrait.pixel_size * 0.5
		var push := 0.0
		for entry in buildings:
			var delta: Vector3 = entry.center - center
			var depth := axes.z.dot(delta)
			if depth < 0.0 or axes.z.dot(sprite.global_position - entry.anchor) <= 0.0:
				continue
			var bounds: Vector2 = half + entry.size_px * entry.display_scale * 0.5 / IsoProjection.TILE_PIXELS
			if absf(axes.x.dot(delta)) <= bounds.x and absf(axes.y.dot(delta)) <= bounds.y:
				push = maxf(push, depth + 0.01)
		portrait.position = origin if push == 0.0 else sprite.to_local(center + axes.z * push)


func set_building_visuals(entries: Array, refresh_existing := true) -> void:
	var affected := {}
	for old_entry in _building_visuals:
		if old_entry is Dictionary:
			_mark_building_cells(affected, old_entry)
	_building_visuals = entries.duplicate(true)
	_building_ground = {}
	_interior_dirty = true
	for new_entry in _building_visuals:
		if new_entry is Dictionary:
			_mark_building_cells(affected, new_entry)
			var visual: Dictionary = new_entry.get("visual", {})
			if visual.get("directions", []).size() != 4 or visual.has("alpha_shadow") or visual.has("tree_root"):
				continue
			var origin := _building_cell(new_entry)
			var id := String(new_entry.get("asset_id", ""))
			var placement := {
				"asset_id": id, "x": origin.x, "y": origin.y,
				"rotation": new_entry.get("rotation", 0), "scale": new_entry.get("scale", 1.0),
			}
			for cell in BuildingLayout.occupied_cells(placement, {id: {"render": visual}}):
				_building_ground[cell] = true
	if _terrain_3d != null:
		_terrain_3d.set_building_ground(_building_ground)
	if not refresh_existing or grid == null:
		return
	for cell in affected:
		if cell is Vector2i and _columns.has(cell):
			refresh_cell(cell.x, cell.y)


## 四向相机象限：按相机与建筑旋转差选择精灵帧。
func set_camera_quadrant(quadrant: int) -> void:
	var next := posmod(quadrant, 4)
	if next == _camera_quadrant:
		return
	_camera_quadrant = next
	if grid == null:
		return
	var affected := {}
	for entry in _building_visuals:
		if entry is Dictionary:
			var cell := _building_cell(entry)
			affected[cell] = true
	for cell in affected:
		if _columns.has(cell):
			refresh_cell(cell.x, cell.y, false)


func building_visuals_snapshot() -> Array:
	return _building_visuals.duplicate(true)


func _building_cell(entry: Dictionary) -> Vector2i:
	if entry.get("cell", null) is Vector2i:
		return entry["cell"] as Vector2i
	return Vector2i(int(entry.get("x", -1)), int(entry.get("y", -1)))


## 单格设置/清除某层素材视觉覆盖（不重建，随下一次 refresh_cell 生效）。
## visual 为空 Dictionary = 清除该层；两层都清空后整格记录移除。
func set_cell_asset(cell: Vector2i, layer: String, visual: Dictionary) -> void:
	var rec: Dictionary = _asset_overrides.get(cell, {})
	if visual.is_empty():
		rec.erase(layer)
	else:
		rec[layer] = visual
	if rec.is_empty():
		_asset_overrides.erase(cell)
	else:
		_asset_overrides[cell] = rec


## 某格当前素材覆盖记录（无则空字典；形如 {"tile": visual, "prop": visual}；调试/测试用）
func asset_override_at(cell: Vector2i) -> Dictionary:
	return _asset_overrides.get(cell, {})


## 只读快照：该格当前渲染 blocks（测试契约用；须在 setup/refresh_cell 之后调用）。
## 3D 路径返回 _columns[cell]["_blocks"]；2D 路径读 ColumnBatch._blocks（只读 duplicate）。
func cell_blocks_snapshot(cell: Vector2i) -> Array:
	var rec: Variant = _columns.get(cell, null)
	if rec == null:
		return []
	if rec is Dictionary:
		return (rec["_blocks"] as Array).duplicate(true)
	if rec is Node and is_instance_valid(rec):
		return (rec._blocks as Array).duplicate(true)
	return []


func column_count() -> int:
	return _columns.size()


## 格心屏幕坐标（含站立层高度）——供 range_overlay / 单位定位
func coord_for(x: int, y: int) -> Vector2:
	var camera := _active_camera()
	if camera != null:
		return IsoProjection.world_to_screen(camera, IsoProjection.grid_to_world(Vector2i(x, y), stand_level(x, y)))
	return IsoCoords.to_screen(x, y, stand_level(x, y))


## 真实顶面中心：2D 与贴图 TOP_CENTER_OFFSET 对齐；3D 与实际单块/柱顶同层。
## coord_for 保留旧战斗站立层契约，编辑器高光/锚点/拾取统一改用这里。
func top_center_for(x: int, y: int) -> Vector2:
	var level := visual_top_level(x, y)
	var camera := _active_camera()
	if camera != null:
		var cell := Vector2i(x, y)
		return IsoProjection.world_to_screen(camera, IsoProjection.grid_to_world(cell, _surface_level(cell)))
	return IsoCoords.to_screen(x, y, level) + ColumnBatchScript.TOP_CENTER_OFFSET


## 顶面多边形（上、右、下、左），与 isometric_column_batch._terrain_top_corners 同构。
func top_polygon_for(x: int, y: int) -> PackedVector2Array:
	var cell := Vector2i(x, y)
	var level := visual_top_level(x, y)
	var camera := _active_camera()
	if camera != null:
		var center := IsoProjection.grid_to_world(cell, _surface_level(cell))
		var half := IsoProjection.GRID_STEP * 0.5
		return PackedVector2Array([
			IsoProjection.world_to_screen(camera, center + Vector3(-half, 0, -half)),
			IsoProjection.world_to_screen(camera, center + Vector3(half, 0, -half)),
			IsoProjection.world_to_screen(camera, center + Vector3(half, 0, half)),
			IsoProjection.world_to_screen(camera, center + Vector3(-half, 0, half)),
		])
	var center := top_center_for(x, y)
	var half_x := ColumnBatchScript.DEFAULT_BASIS_X * 0.5
	var half_y := ColumnBatchScript.DEFAULT_BASIS_Y * 0.5
	return PackedVector2Array([
		center - half_x - half_y,
		center + half_x - half_y,
		center + half_x + half_y,
		center - half_x + half_y,
	])


## 单位/描边/菜单锚定的可视顶面层（各格最上块顶面）。
## 显式 block_layout 块顶面=cell_z（其下 0..z-1 为实心柱，顶面不变）；旧柱体模式
## 陆地=stand_level-1（柱只建 0..height-1 块）、水面=stand_level。
func visual_top_level(x: int, y: int) -> int:
	if has_explicit_block_layout():
		return stand_level(x, y)
	if grid == null:
		return 0
	# 越界钳到边缘格：地图边缘描边的顶点沿用本格高度，避免幻影 0 层造成倾斜。
	var cx := clampi(x, 0, grid.width - 1)
	var cy := clampi(y, 0, grid.height - 1)
	# 旧陆柱最上块 level=height-1；旧水面 block.level=height。
	return stand_level(cx, cy) - (0 if _tile_type(cx, cy) == &"water" else 1)


## Y-sort 深度（与世界 main.gd._column_sort_y 同构）
func sort_for(x: int, y: int) -> float:
	return (x + y) * SORT_DIAGONAL_STRIDE + x


## 该格的站立层（柱顶高度）。未知地形按 plain 处理；越界返回 0。
func stand_level(x: int, y: int) -> int:
	if grid == null or not _in_bounds(Vector2i(x, y)):
		return 0
	if has_explicit_block_layout():
		return cell_z(Vector2i(x, y))
	var style: Dictionary = TERRAIN_STYLES.get(_tile_type(x, y), TERRAIN_STYLES[&"plain"])
	return int(style["height"])


## 屏幕坐标 → 格子。共享真实顶面射线，按正向距离而非高度顺序选择遮挡面。
func pick_cell(screen_pos: Vector2, _viewport_size: Vector2) -> Vector2i:
	var camera := _active_camera()
	if camera != null:
		var hit := IsoProjection.pick_top_face(
			camera, screen_pos, 0, PICK_MAX_LEVEL, _surface_level, _in_bounds, true
		)
		return hit.get("cell", Vector2i(-1, -1)) as Vector2i
	var canvas := get_viewport().get_canvas_transform()
	var world := canvas.affine_inverse() * screen_pos
	return pick_world(world)


## 逻辑层数仍为整数。顶面、拾取和涟漪使用同一个实际水位。
func _surface_level(cell: Vector2i) -> float:
	if not _in_bounds(cell):
		return -1.0
	return visual_top_level(cell.x, cell.y) - (WATER_DROP if _tile_type(cell.x, cell.y) == &"water" else 0.0)


## 全局（viewport canvas）坐标 → 格子。逐层尝试：命中层的投影点落在该格柱顶。
func pick_world(world: Vector2) -> Vector2i:
	var local := global_transform.affine_inverse() * world
	if has_explicit_block_layout():
		if grid == null:
			return Vector2i(-1, -1)
		# ColumnBatch 由 renderer.y_sort_enabled 按 sort_for 绘制；按对角线逆序命中，
		# 与刷新后仍稳定的真实遮挡次序一致，不能依赖会被 refresh_cell 改变的节点顺序。
		for diagonal in range(grid.width + grid.height - 2, -1, -1):
			var x_max := mini(grid.width - 1, diagonal)
			var x_min := maxi(0, diagonal - grid.height + 1)
			for x in range(x_max, x_min - 1, -1):
				var y := diagonal - x
				if Geometry2D.is_point_in_polygon(local, top_polygon_for(x, y)):
					return Vector2i(x, y)
		return Vector2i(-1, -1)  # 悬空布局没有空白地面 fallback。
	for lvl in range(PICK_MAX_LEVEL, -1, -1):
		var candidate := IsoCoords.to_cell(
			local - ColumnBatchScript.TOP_CENTER_OFFSET + Vector2(0.0, lvl * IsoCoords.LEVEL_H)
		)
		if _in_bounds(candidate) and visual_top_level(candidate.x, candidate.y) == lvl:
			return candidate
	var fallback := IsoCoords.to_cell(local)
	if _in_bounds(fallback):
		return fallback
	return Vector2i(-1, -1)


## 地图中心的屏幕坐标（供编辑器/相机定位）
func map_center() -> Vector2:
	if grid == null:
		return Vector2.ZERO
	var cx := (grid.width - 1) / 2.0
	var cy := (grid.height - 1) / 2.0
	return IsoCoords.to_screen(int(cx), int(cy), stand_level(int(cx), int(cy)))


# ============================================================
# 柱构建
# ============================================================

func _build_column(cell: Vector2i) -> void:
	var blocks: Array[Dictionary] = []
	var tile_type := _tile_type(cell.x, cell.y)
	var style: Dictionary = TERRAIN_STYLES.get(tile_type, TERRAIN_STYLES[&"plain"])
	var height := stand_level(cell.x, cell.y) if has_explicit_block_layout() else int(style["height"])

	var asset_rec: Dictionary = _asset_overrides.get(cell, {})
	var tile_visual: Dictionary = asset_rec.get("tile", {})
	var empty := has_explicit_block_layout() and BlockLayoutScript.is_empty_cell(_block_layout, cell, grid.width)
	if not tile_visual.is_empty() and _terrain_3d != null and not empty:
		var texture := _terrain_override_texture(tile_visual)
		if texture != null:
			for level in range(visual_top_level(cell.x, cell.y) + 1):
				var block := _block(texture, level)
				block["asset_id"] = String(tile_visual.get("asset_id", ""))
				block["terrain_override_faces"] = true
				blocks.append(block)
			var prop := _explicit_prop_for(cell, asset_rec, tile_type)
			if not prop.is_empty():
				blocks.append(prop)
			_commit_column(cell, blocks, height)
			return
	elif not tile_visual.is_empty() and _terrain_3d == null:
		var tile_asset := _asset_block_for(cell, tile_visual, true)
		if not tile_asset.is_empty():
			blocks.append(tile_asset)
			var prop_visual: Dictionary = asset_rec.get("prop", {})
			if not prop_visual.is_empty():
				var pb := _asset_block_for(cell, prop_visual)
				if not pb.is_empty():
					blocks.append(pb)
			_commit_column(cell, blocks, height)
			return

	if has_explicit_block_layout():
		if empty:
			var prop := _explicit_prop_for(cell, asset_rec, tile_type)
			if not prop.is_empty():
				blocks.append(prop)
		else:
			_append_explicit_block(cell, blocks, tile_type, style, asset_rec)
	elif tile_type == &"water":
		_append_water_column(cell, blocks)
	else:
		var top_tex := _surface_texture(style["top"], &"top")
		var col_tex := _surface_texture(style["column"], &"column")
		var tint := _terrain_tint(tile_type)
		for lvl in range(height):
			var tex: Texture2D = top_tex if lvl == height - 1 else col_tex
			blocks.append(_block(tex, lvl, tint))
		var prop := _asset_prop_or_default(cell, asset_rec, tile_type)
		if not prop.is_empty():
			blocks.append(prop)

	_commit_column(cell, blocks, height)


func _terrain_override_texture(visual: Dictionary) -> Texture2D:
	var source: Texture2D = visual.get("texture")
	if source == null or visual.get("missing", false):
		return null
	var key := source.get_instance_id()
	if not _terrain_override_textures.has(key):
		_terrain_override_textures[key] = TerrainOverrideFaces.bake(source)
	return _terrain_override_textures[key]


func _commit_column(cell: Vector2i, blocks: Array[Dictionary], height: int) -> void:
	if _inside_enterable_house(cell):
		# 房屋覆盖地面的植物只隐藏显示，地图中的原始数据保留。
		for index in range(blocks.size() - 1, -1, -1):
			if StringName(blocks[index].get("occluder_class", &"")) == &"prop":
				blocks.remove_at(index)
	_append_building_blocks(cell, blocks)
	_append_torch_block(cell, blocks)
	if _active_camera() != null:
		_ensure_terrain_3d()
	if _terrain_3d != null:
		if _tile_type(cell.x, cell.y) == &"water":
			# 自定义水格保留贴图和侧壁，整柱下移，避免相邻层侧壁重叠。
			for block in blocks:
				if block.get("terrain_override_faces", false) or block.get("water_part") == &"surface":
					block.level = float(block.level) - WATER_DROP
					block.render_offset = Vector2.ZERO
		_columns[cell] = {"_blocks": blocks, "stand_level": height}
		_terrain_3d.set_cell(cell, blocks, height)
		return
	var column: Node2D = ColumnBatchScript.new()
	add_child(column)
	column.configure(
		cell,
		blocks,
		IsoCoords.to_screen(cell.x, cell.y),
		sort_for(cell.x, cell.y),
		IsoCoords.LEVEL_H
	)
	_columns[cell] = column


## 显式布局：陆地画成 0..z 的实心柱（顶层用表层纹理、其余用柱体纹理，与旧柱体
## 模式一致）；水仍只有水面，无湖床/侧壁。用户验收定稿：选 4x4x4 就要视觉上填满。
func _append_explicit_block(
	cell: Vector2i,
	blocks: Array[Dictionary],
	tile_type: StringName,
	style: Dictionary,
	asset_rec: Dictionary
) -> void:
	var z := cell_z(cell)
	if tile_type == &"water":
		var surface := _water_block(_water_tex(&"surface"), z, WATER_SURFACE_ALPHA, &"surface")
		var shore := 0
		if _neighbor_is_land(cell.x - 1, cell.y, false):
			shore |= 1
		if _neighbor_is_land(cell.x, cell.y - 1, false):
			shore |= 2
		if _neighbor_is_land(cell.x + 1, cell.y, false):
			shore |= 4
		if _neighbor_is_land(cell.x, cell.y + 1, false):
			shore |= 8
		surface["shore_edges"] = shore
		surface["shore_seed"] = (cell.x * 73856093) ^ (cell.y * 19349663)
		blocks.append(surface)
		return
	var top_tex := _surface_texture(style["top"], &"top")
	var col_tex := _surface_texture(style["column"], &"column")
	var tint := _terrain_tint(tile_type)
	for lvl in range(z + 1):
		var tex: Texture2D = top_tex if lvl == z else col_tex
		blocks.append(_block(tex, lvl, tint))
	var prop := _explicit_prop_for(cell, asset_rec, tile_type)
	if not prop.is_empty():
		blocks.append(prop)


## 水格：湖床（0 层）+ 半透明水面顶块（带岸线位掩码）。
## 当前高度模型下水面=1（浅水，与平原柱顶平齐）；侧壁逻辑保留给更深的水。
func _append_water_column(cell: Vector2i, blocks: Array[Dictionary]) -> void:
	var bed_tex := _surface_texture(&"moist_soil", &"top")
	blocks.append(_block(bed_tex, 0, Color.WHITE))
	var surface_level := stand_level(cell.x, cell.y)
	var expose_left := _neighbor_is_land(cell.x, cell.y + 1, true)
	var expose_right := _neighbor_is_land(cell.x + 1, cell.y, true)
	for lvl in range(1, surface_level):
		if expose_left:
			blocks.append(_water_block(_water_tex(&"left"), lvl, WATER_SIDE_ALPHA, &"left_side"))
		if expose_right:
			blocks.append(_water_block(_water_tex(&"right"), lvl, WATER_SIDE_ALPHA, &"right_side"))
	var surface := _water_block(_water_tex(&"surface"), surface_level, WATER_SURFACE_ALPHA, &"surface")
	var shore := 0
	if _neighbor_is_land(cell.x - 1, cell.y, false):
		shore |= 1
	if _neighbor_is_land(cell.x, cell.y - 1, false):
		shore |= 2
	if _neighbor_is_land(cell.x + 1, cell.y, false):
		shore |= 4
	if _neighbor_is_land(cell.x, cell.y + 1, false):
		shore |= 8
	surface["shore_edges"] = shore
	surface["shore_seed"] = (cell.x * 73856093) ^ (cell.y * 19349663)
	blocks.append(surface)


## 邻格是否为陆地。oob_as_land=true 时把地图外当陆地（水柱在地图边缘露出剖面）。
func _neighbor_is_land(x: int, y: int, oob_as_land: bool) -> bool:
	if grid == null or not _in_bounds(Vector2i(x, y)):
		return oob_as_land
	return _tile_type(x, y) != &"water"


## 地形色调（wall 压暗做石墙感，其余原色）
func _terrain_tint(tile_type: StringName) -> Color:
	if tile_type == &"wall":
		return Color(0.58, 0.58, 0.62, 1.0)
	return Color.WHITE


## 装饰物 block（树/巨石）。实际非透明底部对齐本格真实可见顶面中心，
## 不用整张 PNG 底边（含透明留白）或站立层猜位置，避免陷入方块/旧柱浮空。
## 选取顺序：自定义覆盖表（编辑器植物层/JSON props，""=压制默认）>
## 该地形 TERRAIN_PROPS 按格确定性选取。
func _prop_for(cell: Vector2i, tile_type: StringName) -> Dictionary:
	var path := ""
	if _custom_props.has(cell):
		path = String(_custom_props[cell])
		if path.is_empty():
			return {}  # 显式无植物
	else:
		var candidates: Array = TERRAIN_PROPS.get(tile_type, [])
		if candidates.is_empty():
			return {}
		path = candidates[(cell.x * 31 + cell.y * 17) % candidates.size()]
	var visual := prop_visual(path)
	if visual.is_empty():
		return {}
	# 2D 顶面中心比格原点高 2px；3D 锚点本身就是真实顶面。
	var offset: Vector2 = visual.render_offset
	if _terrain_3d == null:
		offset.y += ColumnBatchScript.TOP_CENTER_OFFSET.y
	var block := _block(visual.texture, visual_top_level(cell.x, cell.y), Color.WHITE, 1, offset)
	block["occluder_class"] = &"prop"
	if atmosphere != null and path.begins_with("res://tiles/trees/") and not "stump" in path:
		block["canopy"] = atmosphere.canopy(visual.texture)
		block["shed_leaves"] = not path.get_file().begins_with("snowy_pine")
	return block


## 内置树木/装饰在地图上使用同一纹理和可见像素底缘锚点。
func prop_visual(path: String) -> Dictionary:
	var tex := _prop_texture(path)
	if tex == null:
		return {}
	var bottom_from_center := _prop_content_bottom(path, tex) - tex.get_size().y * 0.5
	return {"texture": tex, "render_offset": Vector2(0.0, -bottom_from_center)}


## 显式 block_layout 只渲染用户明确放置的装饰物；没有 props 时保持纯方块。
## 用户素材 prop 视觉优先，其次是 custom_props 中明确指定的贴图，不回退到 TERRAIN_PROPS。
func _explicit_prop_for(cell: Vector2i, asset_rec: Dictionary, tile_type: StringName) -> Dictionary:
	var prop_visual: Dictionary = asset_rec.get("prop", {})
	if not prop_visual.is_empty():
		return _asset_block_for(cell, prop_visual)
	if not _custom_props.has(cell):
		return {}
	return _prop_for(cell, tile_type)


## 装饰物选取：用户素材 prop 覆盖优先（渲染层资产视觉替代默认/贴图装饰），
## 否则走 _prop_for（自定义贴图表 > TERRAIN_PROPS 确定性选取）。
## asset_rec: 该格素材覆盖记录 {"tile":visual?, "prop":visual?}（可为空字典）。
func _asset_prop_or_default(cell: Vector2i, asset_rec: Dictionary, tile_type: StringName) -> Dictionary:
	var prop_visual: Dictionary = asset_rec.get("prop", {})
	if not prop_visual.is_empty():
		return _asset_block_for(cell, prop_visual)
	return _prop_for(cell, tile_type)


## 素材 visual（UserAssetVisualAdapter 产出）→ 渲染 block。
## render_offset 已按 pivot 烘焙（相对纹理中心）；2D 路径再加顶面中心屏幕偏移（同 _prop_for）。
## 缺图占位（missing=true）淡红染色提示，引用不丢失。
## top_aligned（地块层 tile）：素材图是「顶面+侧面」的完整方块 depiction，顶边对齐格顶面
## 平面（同内建块 TOP_UV 的贴法）；false（素材 prop）保持「内容底缘站在锚点」的装饰语义。
func _asset_block_for(cell: Vector2i, visual: Dictionary, top_aligned := false) -> Dictionary:
	var tex: Texture2D = visual.get("texture", null)
	if tex == null:
		return {}
	var top_offset_y := 0.0 if _terrain_3d != null else ColumnBatchScript.TOP_CENTER_OFFSET.y
	var offset: Vector2 = visual.get("render_offset", Vector2.ZERO)
	if top_aligned:
		# 顶边对齐格顶面上缘：3D 锚点是顶面中心平面，而内建块顶面菱形上半高
		# （TOP_UV y6..22 → 半高 8px）在锚点之上——素材图顶边要抬高半顶面高才与内建块齐平，
		# 否则整块下沉半顶面高（顶边只到顶面中心）。
		var top_half := (ColumnBatchScript.TOP_UV[2].y - ColumnBatchScript.TOP_UV[0].y) * 0.5
		offset = Vector2(offset.x, tex.get_height() * 0.5 - top_half)
		if _tile_type(cell.x, cell.y) == &"water":
			offset.y += WATER_SURFACE_DROP_PX
	offset.y += top_offset_y
	var block := _block(tex, visual_top_level(cell.x, cell.y), Color.WHITE, 1, offset)
	block["occluder_class"] = &"prop"
	if not top_aligned and visual.has("tree_root"):
		block["tree_root"] = visual.tree_root
	block["asset_id"] = String(visual.get("asset_id", ""))  # cell_blocks_snapshot 测试可断言
	if bool(visual.get("missing", false)):
		block["modulate"] = Color(1.0, 0.55, 0.55, 0.92)
	return block


func _mark_building_cells(affected: Dictionary, entry: Dictionary) -> void:
	var origin := _building_cell(entry)
	affected[origin] = true
	var visual: Dictionary = entry.get("visual", {})
	if not bool(visual.get("interior", {}).get("enabled", false)):
		return
	var footprint: Dictionary = visual.get("footprint", {})
	var size := Vector2i(int(footprint.get("w", 1)), int(footprint.get("h", 1)))
	if posmod(int(entry.get("rotation", 0)), 2) == 1:
		size = Vector2i(size.y, size.x)
	for y in size.y:
		for x in size.x:
			affected[origin + Vector2i(x, y)] = true


func _inside_enterable_house(cell: Vector2i) -> bool:
	for raw in _building_visuals:
		var entry: Dictionary = raw
		var visual: Dictionary = entry.get("visual", {})
		if not bool(visual.get("interior", {}).get("enabled", false)):
			continue
		var footprint: Dictionary = visual.get("footprint", {})
		var size := Vector2i(int(footprint.get("w", 1)), int(footprint.get("h", 1)))
		if posmod(int(entry.get("rotation", 0)), 2) == 1:
			size = Vector2i(size.y, size.x)
		if Rect2i(_building_cell(entry), size).has_point(cell):
			return true
	return false


## 建筑只追加在 origin 列，并保留列里已有地形 blocks。
func _append_torch_block(cell: Vector2i, blocks: Array[Dictionary]) -> void:
	for torch in _torch_blocks:
		if torch.get("cell", Vector2i(-1, -1)) != cell:
			continue
		var texture := load(String(torch["texture_path"])) as Texture2D
		if texture == null:
			continue
		var direction := posmod(_camera_quadrant - int(torch.get("rotation", 0)), 4)
		var frame_size := int(texture.get_height())
		var atlas := AtlasTexture.new()
		atlas.atlas = texture
		atlas.region = Rect2(Vector2(direction * frame_size, 0), Vector2(frame_size, frame_size))
		var frame_texture: Texture2D = atlas
		var top_level := int(torch.get("level", visual_top_level(cell.x, cell.y)))
		var block := _block(frame_texture, top_level, Color.WHITE, 3)
		block["occluder_class"] = &"prop"
		block["torch"] = true
		block["emissive"] = true
		block["display_scale"] = 0.8
		block["render_offset"] = Vector2(0.0, -12.0)
		blocks.append(block)


func _append_building_blocks(cell: Vector2i, blocks: Array[Dictionary]) -> void:
	for raw in _building_visuals:
		if not raw is Dictionary:
			continue
		var entry: Dictionary = raw
		if _building_cell(entry) != cell:
			continue
		if bool(_interior_revealed.get(String(entry.get("instance_id", "")), false)):
			continue
		var front: Dictionary = entry.get("visual", {})
		if front.is_empty():
			continue
		var rotation := posmod(int(entry.get("rotation", 0)), 4)
		var relative: int = posmod(_camera_quadrant - rotation, 4)
		var directions: Array = front.get("directions", [])
		if directions.size() != 4:
			continue
		var visual: Dictionary = directions[relative]
		var block := _building_block_for(cell, visual, front, entry, rotation)
		if not block.is_empty():
			blocks.append(block)


func _building_block_for(
	cell: Vector2i,
	visual: Dictionary,
	front: Dictionary,
	entry: Dictionary,
	rotation: int
) -> Dictionary:
	var tex: Texture2D = visual.get("texture", null)
	if tex == null:
		return {}
	var footprint: Dictionary = front.get("footprint", {"w": 1, "h": 1})
	var fw := clampi(int(footprint.get("w", 1)), 1, 8)
	var fh := clampi(int(footprint.get("h", 1)), 1, 8)
	var factor := float(entry.get("scale", 1.0))
	var size := BuildingLayout.scaled_size(Vector2i(fw, fh), factor)
	var visual_scale := factor * float(size.x + size.y) / (fw + fh)
	fw = size.x
	fh = size.y
	var rotated_w := fh if rotation % 2 != 0 else fw
	var rotated_h := fw if rotation % 2 != 0 else fh
	var anchor := Vector2(
		cell.x + float(rotated_w - 1) * 0.5,
		cell.y + float(rotated_h - 1) * 0.5
	)
	var offset: Vector2 = visual.get("render_offset", Vector2.ZERO) * visual_scale
	if _active_camera() == null:
		# 2D 柱以 origin 格为基准；补上占地中心位移与顶面中心偏移。
		offset += IsoCoords.to_screen(anchor.x, anchor.y, 0.0) - IsoCoords.to_screen(cell.x, cell.y, 0.0)
		offset += ColumnBatchScript.TOP_CENTER_OFFSET
	var block := _block(tex, visual_top_level(cell.x, cell.y), Color.WHITE, 2, offset)
	block["occluder_class"] = &"prop"
	block["asset_id"] = String(visual.get("asset_id", ""))
	block["building"] = true
	block["normal_texture"] = visual.get("normal_texture", null)
	block["display_scale"] = float(visual.get("display_scale", 1.0)) * visual_scale
	if visual.has("tree_root"):
		block["tree_root"] = visual.tree_root
	elif visual.has("alpha_shadow"):
		block["alpha_shadow"] = visual.alpha_shadow
		block["shadow_caster"] = visual.get("shadow_caster")
	block["building_instance_id"] = String(entry.get("instance_id", ""))
	block["building_rotation"] = rotation
	block["grid_anchor"] = anchor
	block["building_direction"] = posmod(_camera_quadrant - rotation, 4)
	# 3D billboard 的屏幕横轴随目标象限旋转；旧 flora 仍走固定轴，不改变其契约。
	var base_right := Vector3(IsoProjection.GRID_STEP, 0.0, -IsoProjection.GRID_STEP)
	block["camera_right"] = Basis(Vector3.UP, float(_camera_quadrant) * PI * 0.5) * base_right
	if bool(visual.get("missing", false)):
		block["modulate"] = Color(1.0, 0.55, 0.55, 0.92)
	return block


func _block(
	tex: Texture2D,
	level: int,
	modulate := Color.WHITE,
	render_priority := 0,
	render_offset := Vector2.ZERO
) -> Dictionary:
	return {
		"level": level,
		"texture": tex,
		"modulate": modulate,
		"render_priority": render_priority,
		"render_offset": render_offset,
		"occluder_class": &"terrain",
	}


func _water_block(texture: Texture2D, level: int, alpha: float, part: StringName) -> Dictionary:
	var offset := Vector2(0.0, WATER_SURFACE_DROP_PX) if part == &"surface" else Vector2.ZERO
	var block := _block(texture, level, Color(1.0, 1.0, 1.0, alpha), 1, offset)
	block["water_part"] = part
	block["occluder_class"] = &"none"
	return block


func _clear_columns() -> void:
	if _terrain_3d != null:
		_terrain_3d.clear()
	for cell in _columns.keys():
		var column: Variant = _columns[cell]
		if column is Node and is_instance_valid(column):
			column.queue_free()
	_columns.clear()


func _tile_type(x: int, y: int) -> StringName:
	var tile: Dictionary = grid.tiles[y][x]
	return tile.type


func _in_bounds(cell: Vector2i) -> bool:
	return grid != null and cell.x >= 0 and cell.y >= 0 and cell.x < grid.width and cell.y < grid.height


# ============================================================
# 贴图供给（TerrainMaterialRegistry + 程序化水面，进程级缓存）
# ============================================================

func _surface_texture(surface_id: StringName, role: StringName) -> Texture2D:
	_ensure_shared_textures()
	var entry: Dictionary = _shared_textures.get(surface_id, {})
	var tex: Texture2D = entry.get(role, null)
	if tex == null:
		tex = entry.get(&"top", null)
	return tex


func _water_tex(face: StringName) -> Texture2D:
	_ensure_shared_textures()
	return _shared_water.get(face, null)


func _prop_texture(path: String) -> Texture2D:
	if _shared_props.has(path):
		return _shared_props[path]
	var tex: Texture2D = load(path)
	_shared_props[path] = tex
	return tex


## 最底可见像素行的下边界（不是整张图底边）；阈值与 ColumnBatch 遮挡采样一致。
static func _prop_content_bottom(path: String, tex: Texture2D) -> float:
	if _shared_prop_bottoms.has(path):
		return float(_shared_prop_bottoms[path])
	var bottom := float(tex.get_size().y)
	var image: Image = tex.get_image()
	if image != null and not image.is_empty():
		var found := false
		for y in range(image.get_height() - 1, -1, -1):
			for x in range(image.get_width()):
				if image.get_pixel(x, y).a > 0.01:
					bottom = float(y + 1)
					found = true
					break
			if found:
				break
	_shared_prop_bottoms[path] = bottom
	return bottom


static func _ensure_shared_textures() -> void:
	if _shared_registry != null:
		return
	_shared_registry = TerrainMaterialRegistryScript.new()
	var file := FileAccess.open(MATERIALS_CONFIG_PATH, FileAccess.READ)
	if file == null:
		push_error("[battlefield-render] 材质配置缺失: %s" % MATERIALS_CONFIG_PATH)
		return
	var materials: Variant = JSON.parse_string(file.get_as_text())
	if materials == null:
		push_error("[battlefield-render] %s 缺少材质表" % MATERIALS_CONFIG_PATH)
		return
	if not _shared_registry.load_materials(materials):
		push_error("[battlefield-render] 材质加载失败: %s" % str(_shared_registry.get_errors()))
	_shared_registry.set_texture_processor(
		Callable(BattlefieldRenderer, "_pad_texture_to_32")
	)
	for surface_id in [
		&"grass", &"soil", &"rock", &"mossy_rock", &"moist_soil", &"parched_soil",
		&"sand", &"snow", &"sparse_grass", &"rock_grass",
	]:
		var entry := {}
		for role in [&"top", &"column", &"underwater"]:
			var tex: Texture2D = _shared_registry.get_texture(surface_id, role)
			if tex != null:
				entry[role] = tex
		_shared_textures[surface_id] = entry
	for face in [&"surface", &"left", &"right"]:
		_shared_water[face] = _make_water_face_texture(face)


## 32×32 底对齐补齐（同 main.gd._pad_texture_to_32：顶面菱形中心与其他 tile 一致）。
## registry 的 texture_processor 约定签名：(raw_texture, texture_path)。
static func _pad_texture_to_32(tex: Texture2D, _texture_path: String) -> Texture2D:
	var src := tex.get_image()
	if src.get_width() == 32 and src.get_height() == 32:
		return ImageTexture.create_from_image(src)
	var img := Image.create(32, 32, false, Image.FORMAT_RGBA8)
	img.blit_rect(src, Rect2i(0, 0, src.get_width(), src.get_height()), Vector2i(0, 32 - src.get_height()))
	return ImageTexture.create_from_image(img)


## 程序化水面贴图（同 main.gd._make_water_face_texture：互不重叠的水面/侧壁 mask）
static func _make_water_face_texture(face: StringName) -> ImageTexture:
	var img := Image.create(32, 32, false, Image.FORMAT_RGBA8)
	for y in 32:
		for x in 32:
			var px := float(x) + 0.5
			var py := float(y) + 0.5
			var dx := absf(px - 16.0)
			var top_y := 6.0 + dx * 0.5
			var seam_y := 22.0 - dx * 0.5
			var inside_top := py >= top_y and py < seam_y
			var inside_left := px < 16.0 and py >= seam_y and py < 24.0 + px * 0.5
			var inside_right := px >= 16.0 and py >= seam_y and py < 32.0 - (px - 16.0) * 0.5
			var inside := (
				(face == &"surface" and inside_top)
				or (face == &"left" and inside_left)
				or (face == &"right" and inside_right)
			)
			if inside:
				img.set_pixel(x, y, WATER_COLOR)
	return ImageTexture.create_from_image(img)


# ============================================================
# 地形预览（网页地形图集导出使用）
# ============================================================

## 给定地形生成单柱预览 blocks。
## 水面不带岸线/侧壁；with_prop=false 时不叠装饰物；single=true 时只保留
## 顶块并压到 level 0（调色板每个地形就是一个 tile，不再叠成高塔）。
## 装饰物固定取该地形的第一个候选（无网格坐标可做确定性选取）。
static func preview_blocks(terrain: StringName, with_prop := true, single := false) -> Array:
	_ensure_shared_textures()
	var style: Dictionary = TERRAIN_STYLES.get(terrain, TERRAIN_STYLES[&"plain"])
	var height := int(style["height"])
	var blocks: Array = []
	if terrain == &"water":
		blocks.append(_preview_block(_shared_tex(&"moist_soil", &"top"), 0, Color.WHITE))
		var surf := _preview_block(_shared_water.get(&"surface", null), 1, Color(1.0, 1.0, 1.0, WATER_SURFACE_ALPHA))
		surf["water_part"] = &"surface"
		blocks.append(surf)
	else:
		var top_tex: Texture2D = _shared_tex(style["top"], &"top")
		var col_tex: Texture2D = _shared_tex(style["column"], &"column")
		var tint := Color(0.58, 0.58, 0.62, 1.0) if terrain == &"wall" else Color.WHITE
		for lvl in range(height):
			blocks.append(_preview_block(top_tex if lvl == height - 1 else col_tex, lvl, tint))
		if with_prop:
			var prop := _preview_prop(terrain, height)
			if not prop.is_empty():
				blocks.append(prop)
	if single and blocks.size() > 1:
		var top: Dictionary = blocks[blocks.size() - 1]
		top["level"] = 0
		blocks = [top]
	return blocks


static func _preview_prop(terrain: StringName, level: int) -> Dictionary:
	var candidates: Array = TERRAIN_PROPS.get(terrain, [])
	if candidates.is_empty():
		return {}
	var tex: Texture2D = load(String(candidates[0]))
	if tex == null:
		return {}
	var lift := (tex.get_size().y - TOP_TEXTURE_BASE) * 0.5
	var prop := _preview_block(tex, level, Color.WHITE)
	prop["render_offset"] = Vector2(0.0, -lift)
	prop["occluder_class"] = &"prop"
	return prop


static func _shared_tex(surface_id: StringName, role: StringName) -> Texture2D:
	var entry: Dictionary = _shared_textures.get(surface_id, {})
	var tex: Texture2D = entry.get(role, null)
	if tex == null:
		tex = entry.get(&"top", null)
	return tex


static func _preview_block(tex: Texture2D, level: int, modulate: Color) -> Dictionary:
	return {
		"level": level,
		"texture": tex,
		"modulate": modulate,
		"render_priority": 0,
		"render_offset": Vector2.ZERO,
		"occluder_class": &"terrain",
	}
