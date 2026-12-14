## battle/range_overlay.gd — 战场范围/光标可视化层（从 phaserjs 的 Node3D 版重写为 Node2D）
##
## 移动/攻击范围贴 3D 地面，与单位共享深度缓冲。光标和其他提示使用 2D 投影。
##
## 视觉风格：扁平贴地菱形描边（不用 3D 高墙）。
##   - 光标框（金色）：上下浮动
##   - 移动范围（蓝）、移动范围外武器格（红）、辅助格（绿）
##   - 敌方危险格（紫色描边），独立于当前选择范围
##   - 威胁连线：红色普通，黄色高必杀/武器克制
##   - 路径箭头：_draw 画三角形

class_name RangeOverlay
extends Node2D

const IsoProjection = preload("res://scripts/iso/iso_projection_3d.gd")

# ---- 注入的只读引用（setup 时由 battle.gd 设置）----
var board: IsoBoard                     # B2 模式：IsoBoard 实例（保留兼容）
var grid: GridSystem
var block_titles: Array = []
# B1 就地模式注入：marker 挂载点 + 坐标/sort 转换函数（B2 时为 null，走 board 路径）
var _parent: Node2D = null              # marker 挂哪（B1=main.gd；B2=注入 renderer 坐标时=board）
var _coord_fn := Callable()            # (x, y) -> Vector2 屏幕坐标（B1=main._grid_to_screen；B2=空→IsoCoords.to_screen）
var _sort_fn := Callable()             # (x, y) -> float sort_y（B1=main._column_sort_y；B2=空→固定 0）
var _level_fn := Callable()            # (x, y) -> int，高度层（B1/等距方块模式用于范围描边透明度）
var _grid_origin := Vector2i.ZERO      # 内联战场的局部格转世界格

# ---- 内部状态 ----
var _cursor_marker: Node2D = null
var _cursor_float_root: Node2D = null
var _cursor_frame: Node2D = null
var _cursor_float_tween: Tween = null
var _range_mesh: MeshInstance3D = null
var _cursor_cell := Vector2i.ZERO

# ---- 常量（颜色与原版一致）----
const _RANGE_COLOR_MOVABLE: Color = Color(0.25, 0.55, 1.0, 0.4)
const _MOVE_BORDER_COLOR := Color(0.35, 0.65, 1.0)
const _MOVE_BORDER_WIDTH := IsoProjection.GRID_STEP * 0.14
const _RANGE_SURFACE_OFFSET := 0.002  # 略抬离柱顶，避免深度冲突
# 顺序与 _cell_corners 的四条边一致。
const _EDGE_NEIGHBORS := [Vector2i.UP, Vector2i.RIGHT, Vector2i.DOWN, Vector2i.LEFT]
const _RANGE_COLOR_ATTACK: Color = Color(1.0, 0.25, 0.25, 0.4)
const _RANGE_COLOR_SUPPORT: Color = Color(0.2, 0.9, 0.4, 0.42)
const _RANGE_COLOR_DANGER: Color = Color(0.75, 0.35, 1.0, 0.32)
var _danger_markers: Array[Node2D] = []
var _support_markers: Array[Node2D] = []
var _area_markers: Array[Node2D] = []
# 夹击/背击提示标记：选择攻击目标时自动出现（背击=目标格橙金、追击=对侧友军格青色）。
const _ENGAGE_COLOR_BACKSTAB: Color = Color(1.0, 0.60, 0.12, 0.95)
const _ENGAGE_COLOR_PINCER: Color = Color(0.30, 0.92, 1.0, 0.95)
const _ENGAGE_OUTLINE: Color = Color(0.08, 0.04, 0.02, 0.92)
var _engage_markers: Array[Node2D] = []
const _CURSOR_COLOR := Color(1.0, 0.82, 0.2)

# 光标浮动（像素；原版世界单位 0.40，2D 下放大到 4px 让浮动可见）
const _CURSOR_FLOAT_HEIGHT := 4.0
const _CURSOR_FLOAT_PERIOD := 1.0
# 范围菱形相对格子的缩放（与原版 _QUAD_INSET_SCALE 一致）
const _QUAD_INSET_SCALE := 0.85


## Camera3D 旋转/缩放只改变屏幕投影；刷新轻量标记，不触碰地形 mesh。
func _process(_delta: float) -> void:
	var projected_markers: Array = _danger_markers + _support_markers + _area_markers
	for marker: Node2D in projected_markers:
		if not is_instance_valid(marker) or not marker.has_meta("cell"):
			continue
		var cell: Vector2i = marker.get_meta("cell")
		marker.set("corners", _cell_corners(cell.x, cell.y, float(marker.get_meta("corner_scale", 1.0))))
		marker.queue_redraw()
	for marker: Node2D in _engage_markers:
		if not is_instance_valid(marker) or not marker.has_meta("cell"):
			continue
		var engage_cell: Vector2i = marker.get_meta("cell")
		marker.set("corners", _cell_corners(engage_cell.x, engage_cell.y, float(marker.get_meta("corner_scale", 1.0))))
		marker.set("aim_screen", _aim_screen_dir(marker.get("aim")))
		marker.queue_redraw()
	if _cursor_marker != null and is_instance_valid(_cursor_marker) and _cursor_marker.visible:
		update_cursor_particles(_cursor_cell.x, _cursor_cell.y, true)
	if _path_marker != null and is_instance_valid(_path_marker):
		_path_marker.queue_redraw()
	if _threat_marker != null and is_instance_valid(_threat_marker):
		_threat_marker.queue_redraw()


## B2 模式入口（保留原签名，向后兼容 battle.gd 现有调用）
func setup(p_board: IsoBoard, p_grid: GridSystem, p_block_titles: Array) -> void:
	board = p_board
	grid = p_grid
	block_titles = p_block_titles


## B1 就地模式入口：注入 marker 挂载点 + 坐标/sort 转换函数。
## p_parent：marker 挂哪（通常传 main.gd 自身，参与其 y_sort）
## p_coord_fn：(x: int, y: int) -> Vector2，cell 局部坐标 → 屏幕坐标
## p_sort_fn：(x: int, y: int) -> float，cell 局部坐标 → sort_y（参与父节点 y_sort）
func setup_world(p_parent: Node2D, p_grid: GridSystem, p_block_titles: Array,
		p_coord_fn: Callable, p_sort_fn: Callable, p_level_fn := Callable(), p_grid_origin := Vector2i.ZERO) -> void:
	_parent = p_parent
	grid = p_grid
	block_titles = p_block_titles
	_coord_fn = p_coord_fn
	_sort_fn = p_sort_fn
	_level_fn = p_level_fn
	_grid_origin = p_grid_origin


## 当前模式：true=B1 就地（有 _parent），false=B2 切场景（有 board）
func is_world_mode() -> bool:
	return _parent != null


## 统一入口：marker 挂哪。B1=_parent，B2=board
func _attach(n: Node2D) -> void:
	if _parent != null:
		_parent.add_child(n)
	else:
		board.add_child(n)


## 统一入口：cell (x,y) → 屏幕坐标。B1 走 _coord_fn，B2 走 IsoCoords
func _cell_to_screen(x: int, y: int, level := -1.0) -> Vector2:
	if _coord_fn.is_valid():
		return _coord_fn.call(x, y, level)
	return board.cell_to_screen(x, y, _cell_level(x, y) if level < 0.0 else level)


## 统一入口：cell (x,y) → sort_y。B1 走 _sort_fn，B2 返回 0（B2 不用 y_sort）
func _cell_to_sort_y(x: int, y: int) -> float:
	if _sort_fn.is_valid():
		return _sort_fn.call(x, y)
	return 0.0


func _cell_level(x: int, y: int) -> int:
	if _level_fn.is_valid():
		return int(_level_fn.call(x, y))
	return 0


## 从当前投影的两条基向量构造格菱形，B1 旋转后仍贴合格子。
func _cell_corners(x: int, y: int, corner_scale := 1.0) -> PackedVector2Array:
	var center := _cell_to_screen(x, y)
	# 本格四角与中心共享同一可视顶面；邻格高度不能参与本格基向量，否则高低差会拉斜光标。
	var level := float(_cell_level(x, y))
	var basis_x := (_cell_to_screen(x + 1, y, level) - center) * 0.5 * corner_scale
	var basis_y := (_cell_to_screen(x, y + 1, level) - center) * 0.5 * corner_scale
	return PackedVector2Array([
		center - basis_x - basis_y,
		center + basis_x - basis_y,
		center + basis_x + basis_y,
		center - basis_x + basis_y,
	])


## 在 cell(x,y) 画实心菱形（替代 board.make_cell_quad，自带工厂）
func _make_color_block(x: int, y: int, color: Color) -> Node2D:
	var node := _ColorBlock.new()
	node.color = color
	node.corners = _cell_corners(x, y)
	node.set_meta("cell", Vector2i(x, y))
	node.set_meta("corner_scale", 1.0)
	return node


## 在 cell(x,y) 画菱形描边（替代 board.make_cell_outline，自带工厂）
func _make_outline_block(x: int, y: int, color: Color, line_width: float) -> Node2D:
	var node := _OutlineDraw.new()
	node.color = color
	node.width = line_width
	node.corners = _cell_corners(x, y, _QUAD_INSET_SCALE)
	node.set_meta("cell", Vector2i(x, y))
	node.set_meta("corner_scale", _QUAD_INSET_SCALE)
	return node


# ============================================================
# 范围高亮
# ============================================================
func highlight_range(move_range: Dictionary, attack_tiles: Dictionary, selected_unit: Dictionary, support_tiles: Dictionary = {}) -> void:
	_clear_range_mesh()
	var surface := SurfaceTool.new()
	surface.begin(Mesh.PRIMITIVE_TRIANGLES)
	var has_attack_fill := false
	var selected_cell: Vector2i = selected_unit.get(&"position", Vector2i(-1, -1))
	# 移动格始终蓝色；武器红格只画移动范围之外，辅助覆盖独立维护。
	for raw_key: Variant in attack_tiles:
		if not move_range.has(raw_key):
			var cell := _cell_from_key(String(raw_key))
			if cell != selected_cell and _has_visible_cell(cell.x, cell.y):
				_add_range_cell(surface, cell, _RANGE_COLOR_ATTACK, selected_unit)
				has_attack_fill = true
	var move_cells: Dictionary = {}
	for raw_key: Variant in move_range:
		var cell := _cell_from_key(String(raw_key))
		if not _has_visible_cell(cell.x, cell.y):
			continue
		move_cells[cell] = true
		if cell != selected_cell and grid.unit_at(cell.x, cell.y).is_empty():
			_add_range_cell(surface, cell, _RANGE_COLOR_MOVABLE, selected_unit)
	_add_move_border(surface, move_cells)
	if not move_cells.is_empty() or has_attack_fill:
		var material := StandardMaterial3D.new()
		material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		material.depth_draw_mode = BaseMaterial3D.DEPTH_DRAW_DISABLED
		material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		material.vertex_color_use_as_albedo = true
		material.cull_mode = BaseMaterial3D.CULL_DISABLED
		material.render_priority = 1  # 水面与地面之后，头顶血条之前
		surface.set_material(material)
		_range_mesh = MeshInstance3D.new()
		_range_mesh.name = "GroundRange"
		_range_mesh.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		_range_mesh.mesh = surface.commit()
		add_child(_range_mesh)
	show_support_tiles(support_tiles)


func _cell_from_key(key: String) -> Vector2i:
	var parts: PackedStringArray = key.split(",")
	return Vector2i(int(parts[0]), int(parts[1]))


func _add_range_cell(surface: SurfaceTool, cell: Vector2i, color: Color, selected_unit: Dictionary) -> void:
	var tint: Color = color
	tint.a *= _range_alpha_for_cell(cell.x, cell.y, selected_unit)
	var corners := _range_ground_corners(cell)
	_add_ground_quad(surface, tint, corners[0], corners[1], corners[2], corners[3])


func _range_ground_corners(cell: Vector2i) -> PackedVector3Array:
	var center := IsoProjection.grid_to_world(_grid_origin + cell, _cell_level(cell.x, cell.y))
	center.y += _RANGE_SURFACE_OFFSET
	var half := IsoProjection.GRID_STEP * 0.5
	return PackedVector3Array([
		center + Vector3(-half, 0, -half), center + Vector3(half, 0, -half),
		center + Vector3(half, 0, half), center + Vector3(-half, 0, half),
	])


func _add_ground_quad(surface: SurfaceTool, color: Color, a: Vector3, b: Vector3, c: Vector3, d: Vector3) -> void:
	surface.set_color(color)
	for vertex: Vector3 in [a, b, c, a, c, d]:
		surface.add_vertex(vertex)


func _add_move_border(surface: SurfaceTool, move_cells: Dictionary) -> void:
	if move_cells.is_empty():
		return
	var bounds := Rect2i(move_cells.keys()[0], Vector2i.ONE)
	for cell: Vector2i in move_cells:
		bounds = bounds.merge(Rect2i(cell, Vector2i.ONE))
	bounds = bounds.grow(1)
	# 从包围框外圈探索空格，内部孔洞和共用边都不描边。
	var outside: Dictionary = {bounds.position: true}
	var queue: Array[Vector2i] = [bounds.position]
	var head := 0
	while head < queue.size():
		var cell := queue[head]
		head += 1
		for direction: Vector2i in _EDGE_NEIGHBORS:
			var neighbor := cell + direction
			if bounds.has_point(neighbor) and not move_cells.has(neighbor) and not outside.has(neighbor):
				outside[neighbor] = true
				queue.append(neighbor)
	for cell: Vector2i in move_cells:
		var corners := _range_ground_corners(cell)
		for edge in _EDGE_NEIGHBORS.size():
			var direction: Vector2i = _EDGE_NEIGHBORS[edge]
			if not outside.has(cell + direction):
				continue
			var inward := Vector3(-direction.x, 0, -direction.y) * _MOVE_BORDER_WIDTH
			var a := corners[edge]
			var b := corners[(edge + 1) % corners.size()]
			_add_ground_quad(surface, _MOVE_BORDER_COLOR, a, b, b + inward, a + inward)


## 独立辅助层：切换技能时不重建蓝红格；传入实际技能/道具射程生成的格集。
func show_support_tiles(tiles: Dictionary) -> void:
	clear_support_tiles()
	_support_markers = _make_tile_layer(tiles, _RANGE_COLOR_SUPPORT, false)


func clear_support_tiles() -> void:
	_free_tile_layer(_support_markers)


## 蓝框标出可选中心，橙色填充当前覆盖格。
func show_area_tiles(centers: Dictionary, coverage: Dictionary) -> void:
	if _area_markers.is_empty():
		if is_instance_valid(_range_mesh):
			_range_mesh.hide()
		_area_markers = _make_tile_layer(centers, Color(0.32, 0.74, 1.0, 0.8), true)
	clear_support_tiles()
	_support_markers = _make_tile_layer(coverage, Color(1.0, 0.36, 0.08, 0.62), false)


func clear_area_tiles() -> void:
	_free_tile_layer(_area_markers)
	clear_support_tiles()
	if is_instance_valid(_range_mesh):
		_range_mesh.show()


## 独立危险层：以紫色描边保证与蓝色移动/绿色辅助叠加后仍可分辨。
func show_danger_tiles(tiles: Dictionary) -> void:
	clear_danger_tiles()
	_danger_markers = _make_tile_layer(tiles, _RANGE_COLOR_DANGER, true)


func clear_danger_tiles() -> void:
	_free_tile_layer(_danger_markers)


# ============================================================
# 夹击/背击自动提示标记（选择攻击目标时出现）
# ============================================================
## marks 每项：{ cell: Vector2i, kind: &"backstab" | &"pincer", aim: Vector2i }。
## backstab=目标格（本次攻击可背击，橙金）；pincer=对侧友军格（将追加追击，青色）。
## aim 为攻击来向的格方向（如 (1, 0)），驱动贴地箭头；Vector2i.ZERO 表示无向标记。
func show_engagement_marks(marks: Array) -> void:
	clear_engagement_marks()
	for raw_mark: Variant in marks:
		var mark: Dictionary = raw_mark
		var cell: Vector2i = mark.get(&"cell", Vector2i.ZERO)
		if not mark.has(&"cell") or not _has_visible_cell(cell.x, cell.y):
			continue
		var node := _EngageMark.new()
		node.kind = StringName(mark.get(&"kind", &""))
		node.color = _ENGAGE_COLOR_BACKSTAB if node.kind == &"backstab" else _ENGAGE_COLOR_PINCER
		node.aim = mark.get(&"aim", Vector2i.ZERO)
		node.set_meta("cell", cell)
		node.set_meta("corner_scale", _QUAD_INSET_SCALE)
		node.set_meta("kind", node.kind)
		node.corners = _cell_corners(cell.x, cell.y, _QUAD_INSET_SCALE)
		node.aim_screen = _aim_screen_dir(node.aim)
		_attach(node)
		node.z_index = 6
		_engage_markers.append(node)


func clear_engagement_marks() -> void:
	_free_tile_layer(_engage_markers)


## 契约钩子：当前 engage 标记数；kind 为空时返回全部。
func engagement_mark_count(kind: StringName = &"") -> int:
	if kind == &"":
		return _engage_markers.size()
	var count := 0
	for marker: Node2D in _engage_markers:
		if is_instance_valid(marker) and StringName(marker.get_meta("kind", &"")) == kind:
			count += 1
	return count


## aim 格方向 → 屏幕单位向量（与 _PathDrawer._draw_arrow 同投影口径）。
func _aim_screen_dir(aim: Vector2i) -> Vector2:
	if aim == Vector2i.ZERO:
		return Vector2.ZERO
	var delta := _cell_to_screen(aim.x, aim.y) - _cell_to_screen(0, 0)
	if delta.length() < 0.001:
		return Vector2.ZERO
	return delta.normalized()


func _make_tile_layer(tiles: Dictionary, color: Color, outline: bool) -> Array[Node2D]:
	var markers: Array[Node2D] = []
	for raw_key: Variant in tiles:
		var cell := _cell_from_key(String(raw_key))
		if not _has_visible_cell(cell.x, cell.y):
			continue
		var marker: Node2D = _make_outline_block(cell.x, cell.y, color, 3.0) if outline else _make_color_block(cell.x, cell.y, color)
		_attach(marker)
		marker.z_index = 6 if outline else 5
		markers.append(marker)
	return markers


func _free_tile_layer(markers: Array[Node2D]) -> void:
	for marker: Node2D in markers:
		if is_instance_valid(marker):
			marker.free()
	markers.clear()


func _has_visible_cell(x: int, y: int) -> bool:
	if block_titles.is_empty():
		return grid.in_bounds(x, y)
	if y < 0 or y >= block_titles.size():
		return false
	var row: Array = block_titles[y]
	return x >= 0 and x < row.size() and row[x] != null


func _range_alpha_for_cell(x: int, y: int, selected_unit: Dictionary) -> float:
	if not _level_fn.is_valid() or selected_unit.is_empty():
		return 1.0
	var level := _cell_level(x, y)
	var selected_pos: Vector2i = selected_unit.position
	var selected_level := _cell_level(selected_pos.x, selected_pos.y)
	var lower_penalty := clampf(float(selected_level - level) * 0.07, 0.0, 0.32)
	var occlusion_penalty := float(_higher_neighbor_count(x, y, level)) * 0.08
	return clampf(1.0 - lower_penalty - occlusion_penalty, 0.28, 1.0)


func _higher_neighbor_count(x: int, y: int, level: int) -> int:
	var count := 0
	for dir in [Vector2i(1, 0), Vector2i(0, 1), Vector2i(-1, 0), Vector2i(0, -1)]:
		var nx: int = x + dir.x
		var ny: int = y + dir.y
		if grid.in_bounds(nx, ny) and _cell_level(nx, ny) > level:
			count += 1
	return count


func clear_range_highlight() -> void:
	_clear_range_mesh()
	clear_area_tiles()
	clear_path()
	clear_threat_arrows()


## marker 挂在外部投影父节点，overlay 退出时须主动回收。
func _exit_tree() -> void:
	# 外部父节点也可能正在退树，此时不能同步移除子节点。
	for layer: Array in [_area_markers, _support_markers, _danger_markers, _engage_markers,
			[_cursor_marker, _path_marker, _threat_marker]]:
		for marker: Node2D in layer:
			if is_instance_valid(marker):
				marker.queue_free()
		layer.clear()


# ============================================================
# 光标框（金色浮动）
# ============================================================
func create_cursor_particles() -> void:
	var root := Node2D.new()
	root.name = "CursorMarker"
	root.visible = false
	_attach(root)

	_cursor_float_root = Node2D.new()
	_cursor_float_root.name = "FloatRoot"
	root.add_child(_cursor_float_root)

	var frame := _make_diamond_frame(_CURSOR_COLOR)
	_cursor_float_root.add_child(frame)
	_cursor_frame = frame

	_start_cursor_float(_cursor_float_root)
	_cursor_marker = root


func update_cursor_particles(x: int, y: int, can_show: bool) -> void:
	if _cursor_marker == null or not is_instance_valid(_cursor_marker):
		return
	if not can_show:
		_cursor_marker.visible = false
		return
	_cursor_marker.visible = true
	# 定位：B1 走双轨（position=sort_y, offset 补偿），B2 直接设 global_position
	_cursor_cell = Vector2i(x, y)
	var c := _cell_to_screen(x, y)
	if _cursor_frame != null and is_instance_valid(_cursor_frame):
		var corners := _cell_corners(x, y)
		for i in corners.size():
			corners[i] -= c
		_cursor_frame.set("corners", corners)
		_cursor_frame.queue_redraw()
	if is_world_mode():
		_cursor_marker.position = c
		_cursor_marker.z_index = 6
	else:
		_cursor_marker.global_position = c


# ---- 路径指示 ----
var _path_marker: Node2D = null


func show_path(path: Array, color: Color) -> void:
	clear_path()
	if path.size() < 2:
		return
	if _path_marker == null or not is_instance_valid(_path_marker):
		_path_marker = _PathDrawer.new()
		_path_marker.name = "PathMarker"
		_attach(_path_marker)
	_path_marker.color = color
	_path_marker.coord_fn = Callable(self, "_cell_to_screen")
	# 收集每段的方向，画箭头
	var segs: Array = []
	var last_dir := Vector2i(1, 0)
	for i in range(path.size() - 1):
		var cur = path[i]
		var nxt = path[i + 1]
		var dir := Vector2i(nxt.x - cur.x, nxt.y - cur.y)
		last_dir = dir
		segs.append({ cell = cur, dir = dir })
	# 终点格沿用上一段方向
	var last = path[path.size() - 1]
	segs.append({ cell = last, dir = last_dir })
	_path_marker.segments = segs
	_path_marker.queue_redraw()


func clear_path() -> void:
	if _path_marker != null and is_instance_valid(_path_marker):
		_path_marker.segments = []
		_path_marker.queue_redraw()


# ---- 威胁抛物线：敌人 → 当前候选落点，与蓝色移动路径独立叠加 ----
var _threat_marker: Node2D = null


func show_threat_arrows(sources: Array, target: Vector2i) -> void:
	clear_threat_arrows()
	if sources.is_empty():
		return
	if _threat_marker == null or not is_instance_valid(_threat_marker):
		_threat_marker = _ThreatDrawer.new()
		_threat_marker.name = "ThreatArrowMarker"
		_attach(_threat_marker)
		if is_world_mode():
			_threat_marker.z_index = 6
	_threat_marker.coord_fn = Callable(self, "_cell_to_screen")
	_threat_marker.arcs = []
	for raw_source: Variant in sources:
		var arc: Dictionary = {target = target, high_risk = false}
		if raw_source is Dictionary:
			arc.merge(raw_source, true)
			arc[&"target"] = target
		else:
			arc[&"source"] = raw_source
		_threat_marker.arcs.append(arc)
	_threat_marker.queue_redraw()


func clear_threat_arrows() -> void:
	if _threat_marker != null and is_instance_valid(_threat_marker):
		_threat_marker.arcs = []
		_threat_marker.queue_redraw()


func threat_arrow_count() -> int:
	if _threat_marker == null or not is_instance_valid(_threat_marker):
		return 0
	return _threat_marker.arcs.size()


# ============================================================
# 内部：标记生成
# ============================================================
## 金色菱形描边（光标用）。
func _make_diamond_frame(color: Color) -> Node2D:
	var node := _OutlineDraw.new()
	node.color = color
	node.width = 2.0
	# 整格大小（不 inset，让光标比范围框大一点更醒目）
	var hw := IsoCoords.TILE_W * 0.5
	var hh := IsoCoords.TILE_H * 0.5
	node.corners = [
		Vector2(0, -hh),
		Vector2(hw, 0),
		Vector2(0, hh),
		Vector2(-hw, 0),
	]
	return node


## 光标浮动：sin 驱动 _float_root.position.y。
func _start_cursor_float(root: Node2D) -> void:
	if _cursor_float_tween != null and _cursor_float_tween.is_valid():
		_cursor_float_tween.kill()
	var base_y := 0.0
	_cursor_float_tween = create_tween()
	_cursor_float_tween.set_loops(0)
	_cursor_float_tween.tween_method(func(phi: float) -> void:
		if is_instance_valid(root):
			root.position.y = base_y + (sin(phi) * 0.5 + 0.5) * _CURSOR_FLOAT_HEIGHT,
		0.0, TAU, _CURSOR_FLOAT_PERIOD)


func _clear_range_mesh() -> void:
	if is_instance_valid(_range_mesh):
		_range_mesh.free()
	_range_mesh = null


# ============================================================
# 自绘节点类型
# ============================================================
## 实心菱形色块（terrain fallback / 范围铺底用）。
class _ColorBlock:
	extends Node2D
	var color: Color = Color.WHITE
	var corners: Array = []
	func _draw() -> void:
		if corners.size() < 3:
			return
		draw_colored_polygon(PackedVector2Array(corners), color)


## 描边菱形。
class _OutlineDraw:
	extends Node2D
	var color: Color = Color.WHITE
	var width: float = 2.0
	var corners: Array = []
	func _draw() -> void:
		if corners.size() < 3:
			return
		for i in range(corners.size()):
			var a: Vector2 = corners[i]
			var b: Vector2 = corners[(i + 1) % corners.size()]
			draw_line(a, b, color, width)


## 夹击/背击自动提示标记：双层菱形描边 + 攻击方向箭头（贴地，随投影每帧刷新）。
## kind 语义由外部组装（backstab=橙金/pincer=青色），本类只负责绘制。
class _EngageMark:
	extends Node2D
	const OUTLINE := Color(0.08, 0.04, 0.02, 0.92)
	var color: Color = Color.WHITE
	var kind: StringName = &""
	var corners: Array = []
	var aim: Vector2i = Vector2i.ZERO
	var aim_screen: Vector2 = Vector2.ZERO

	func _draw() -> void:
		if corners.size() < 3:
			return
		var pts := PackedVector2Array(corners)
		pts.append(pts[0])
		draw_polyline(pts, OUTLINE, 5.0, true)
		draw_polyline(pts, color, 2.5, true)
		var center := Vector2.ZERO
		for corner in corners:
			center += corner
		center /= float(corners.size())
		if aim_screen.length() < 0.001:
			# 无方向标记：格中心画小菱形点。
			draw_colored_polygon(_small_diamond(center, 5.0), color)
			return
		# 攻击方向箭头：格中心沿来向偏移的实心三角 + 尾线（刺入/冲向目标）。
		var anchor := center + aim_screen * 10.0
		var tip := anchor + aim_screen * 7.0
		var perp := Vector2(-aim_screen.y, aim_screen.x)
		var left := anchor + perp * 5.0
		var right := anchor - perp * 5.0
		draw_colored_polygon(PackedVector2Array([tip, left, right]), color)
		draw_line(anchor - aim_screen * 8.0, anchor, color, 2.0)

	func _small_diamond(center: Vector2, radius: float) -> PackedVector2Array:
		return PackedVector2Array([
			center + Vector2(0, -radius),
			center + Vector2(radius, 0),
			center + Vector2(0, radius),
			center + Vector2(-radius, 0),
		])


## 路径箭头容器（_draw 按每段方向画三角形）。
class _PathDrawer:
	extends Node2D
	var color: Color = Color.WHITE
	var segments: Array = []   # [{ cell: Vector2i, dir: Vector2i }, ...]
	var coord_fn := Callable()   # B1 注入的坐标转换；(x,y)->Vector2。空时用 IsoCoords
	func _draw() -> void:
		for seg in segments:
			var cell: Vector2i = seg.cell
			var dir: Vector2i = seg.dir
			var center := _to_screen(cell.x, cell.y)
			_draw_arrow(center, dir)
	# 坐标转换（B1 用注入的 coord_fn，B2 用 IsoCoords）
	func _to_screen(x: int, y: int) -> Vector2:
		if coord_fn.is_valid():
			return coord_fn.call(x, y)
		return IsoCoords.to_screen(x, y)
	# 画一个朝 dir 方向的小三角箭头
	func _draw_arrow(center: Vector2, dir: Vector2i) -> void:
		# cell 屏幕方向：dx>0=east(右下), dx<0=west(左上), dy>0=south(左下), dy<0=north(右上)
		# 等距投影下，cell 方向 (dx,dy) → 屏幕方向向量
		var s := _to_screen(dir.x, dir.y) - _to_screen(0, 0)
		if s.length() < 0.001:
			return
		s = s.normalized()
		# 箭头尺寸
		var arrow_len := 6.0
		var half := 4.0
		var tip := center + s * arrow_len
		var back := center - s * arrow_len * 0.5
		# 垂直 s 的方向
		var perp := Vector2(-s.y, s.x)
		var left := back + perp * half
		var right := back - perp * half
		draw_colored_polygon(PackedVector2Array([tip, left, right]), color)


## 火焰纹章风格威胁箭头：每个可攻击落点的敌人各画一条红色二次抛物线。
class _ThreatDrawer:
	extends Node2D
	const _RED: Color = Color(0.95, 0.12, 0.10, 0.96)
	const _YELLOW: Color = Color(1.0, 0.84, 0.12, 0.98)
	const _OUTLINE := Color(0.24, 0.015, 0.015, 0.90)
	var arcs: Array = []             # [{ source: Vector2i, target: Vector2i }, ...]
	var coord_fn := Callable()       # 与路径/范围层共用真实顶面投影

	func _to_screen(cell: Vector2i) -> Vector2:
		if coord_fn.is_valid():
			return coord_fn.call(cell.x, cell.y)
		return IsoCoords.to_screen(cell.x, cell.y)

	func _draw() -> void:
		for arc: Dictionary in arcs:
			var color: Color = _YELLOW if bool(arc.get(&"high_risk", false)) else _RED
			var start := _to_screen(arc.source)
			var end := _to_screen(arc.target)
			var distance := start.distance_to(end)
			if distance < 1.0:
				continue
			var lift := clampf(distance * 0.28, 28.0, 88.0)
			var control := (start + end) * 0.5 - Vector2(0.0, lift * 2.0)
			var points := PackedVector2Array()
			for i in range(25):
				var t := float(i) / 24.0
				points.append((1.0 - t) * (1.0 - t) * start
					+ 2.0 * (1.0 - t) * t * control + t * t * end)
			draw_polyline(points, _OUTLINE, 5.0, true)
			draw_polyline(points, color, 2.5, true)
			var direction := (end - points[points.size() - 2]).normalized()
			var perpendicular := Vector2(-direction.y, direction.x)
			var back := end - direction * 12.0
			var left := back + perpendicular * 6.0
			var right := back - perpendicular * 6.0
			draw_colored_polygon(PackedVector2Array([end, left, right]), color)
			draw_polyline(PackedVector2Array([end, left, right, end]), _OUTLINE, 1.5, true)
