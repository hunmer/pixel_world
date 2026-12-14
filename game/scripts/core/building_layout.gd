## core/building_layout.gd — 建筑占用派生与文档校验（纯逻辑，编辑器保存与战场加载共用）
##
## 建筑在文档中是单实例条目 buildings=[{instance_id,asset_id,x,y,rotation}]，
## 占用格由素材 descriptor.render.footprint{w,h} 派生（不逐格复制贴图）：
##   - entry.x/y 即「旋转后包围矩形」的左上格（编辑器放置时即按此语义落点）
##   - rotation 为 0..3（90°步），奇数时占用矩形交换 w/h
##   - footprint 缺失/非法时回退 1x1 并 push_warning（引用不丢失，加载不中断）
## 校验规则（编辑器保存与 loader 共用）：
##   instance_id 非空且唯一 / asset_id 非空 / rotation 整数 0..3 /
##   旋转后矩形全格界内 / 建筑间不允许重叠 / 不与既有占用（单位、增援落点）冲突。

class_name BuildingLayout
extends RefCounted

## 占用矩形边长上限（与素材契约 render.footprint 1..8 一致）
const MAX_FOOTPRINT: int = 8
const Interior = preload("res://scripts/core/building_interior.gd")
## 旅行商店左侧药瓶柜台伸出车身地基。保留 5×5 的贴图锚点和两侧通道。
const SHOP_COUNTER := [
	Vector2i(1, 5), Vector2i(2, 5), Vector2i(3, 5),
	Vector2i(2, 6), Vector2i(3, 6),
]


## 归一化占用 key："x,y"（与 GridSystem._key 一致；occupied 可传 Vector2i 或 String key）
static func cell_key(x: int, y: int) -> String:
	return "%d,%d" % [x, y]


## JSON 整值转换：int 或整值 float → int；其他（1.5/字符串/null…）返回 null。
## JSON.parse_string 把磁盘数字统一解析为 float，入口须接受 1.0、拒绝 1.5。
static func as_json_int(v: Variant) -> Variant:
	if typeof(v) == TYPE_INT:
		return v
	if typeof(v) == TYPE_FLOAT and is_finite(v) and float(int(v)) == v:
		return int(v)
	return null


## 读取 entry 的旋转后占用矩形尺寸；rotation 奇数时交换 w/h。
## footprint 缺失/非法回退 (1,1) 并 push_warning（素材快照不完整时保证可用）。
static func _base_size(entry: Dictionary, assets: Dictionary) -> Vector2i:
	var size := Vector2i(1, 1)
	var asset_id := String(entry.get("asset_id", ""))
	if assets.has(asset_id):
		var descriptor: Dictionary = assets[asset_id]
		var render: Dictionary = descriptor.get("render", {})
		var footprint: Dictionary = render.get("footprint", {})
		var w_value: Variant = as_json_int(footprint.get("w", 1))
		var h_value: Variant = as_json_int(footprint.get("h", 1))
		if w_value == null or h_value == null:
			push_warning("[building_layout] 素材 %s footprint 非整数(%s,%s)，回退 1x1" % [
				asset_id, str(footprint.get("w", 1)), str(footprint.get("h", 1))])
		else:
			var w := int(w_value)
			var h := int(h_value)
			if w < 1 or h < 1 or w > MAX_FOOTPRINT or h > MAX_FOOTPRINT:
				push_warning("[building_layout] 素材 %s footprint 非法(%d,%d)，回退 1x1" % [asset_id, w, h])
			else:
				size = Vector2i(w, h)
	else:
		push_warning("[building_layout] 素材 %s 不在快照中，占用回退 1x1" % asset_id)
	return size


static func footprint_size(entry: Dictionary, assets: Dictionary) -> Vector2i:
	var size := scaled_size(_base_size(entry, assets), float(entry.get("scale", 1.0)))
	var rotation_value: Variant = as_json_int(entry.get("rotation", 0))
	var rotation := 0 if rotation_value == null else int(rotation_value)
	rotation = rotation & 3
	if rotation == 1 or rotation == 3:
		return Vector2i(size.y, size.x)
	return size


static func scaled_size(base: Vector2i, factor: float) -> Vector2i:
	return Vector2i(ceili(base.x * factor), ceili(base.y * factor))


static func footprint_error(fp: Dictionary) -> String:
	if not fp.has("cells"):
		return ""
	if as_json_int(fp.get("w")) == null or as_json_int(fp.get("h")) == null:
		return "基础矩形宽高必须为整数"
	if not fp.cells is Array or fp.cells.is_empty():
		return "至少保留一个占地格"
	var seen := {}
	for pair in fp.cells:
		if not pair is Array or pair.size() != 2 or as_json_int(pair[0]) == null or as_json_int(pair[1]) == null:
			return "占地格必须是整数坐标 [x, y]"
		var pos := Vector2i(int(pair[0]), int(pair[1]))
		if pos.x < -2 or pos.y < -2 or pos.x >= int(fp.w) + 2 or pos.y >= int(fp.h) + 2:
			return "占地最多向外延伸两格"
		if seen.has(pos):
			return "占地格不能重复"
		seen[pos] = true
	return ""


## 自定义格相对未旋转矩形的左上格；先按面积缩放去重，再按实例朝向旋转。
static func occupied_cells(entry: Dictionary, assets: Dictionary) -> Array[Vector2i]:
	var id := String(entry.get("asset_id", ""))
	var fp: Dictionary = assets.get(id, {}).get("render", {}).get("footprint", {})
	var base := _base_size(entry, assets)
	var size := scaled_size(base, float(entry.get("scale", 1.0)))
	var cells: Array[Vector2i] = []
	var local_cells: Array[Vector2i] = []
	if fp.has("cells") and footprint_error(fp).is_empty():
		for pair in fp.cells:
			local_cells.append(Vector2i(int(pair[0]), int(pair[1])))
	else:
		for y in base.y:
			for x in base.x:
				local_cells.append(Vector2i(x, y))
		if id == "pine_shop" and base == Vector2i(5, 5):
			local_cells.append_array(SHOP_COUNTER)
	var seen := {}
	for p in local_cells:
		for y in range(floori(float(p.y * size.y) / base.y), ceili(float((p.y + 1) * size.y) / base.y)):
			for x in range(floori(float(p.x * size.x) / base.x), ceili(float((p.x + 1) * size.x) / base.x)):
				var cell := Interior.cell_at(entry, Vector2i(x, y), size)
				if not seen.has(cell):
					seen[cell] = true
					cells.append(cell)
	cells.sort_custom(func(a, b): return a.y < b.y if a.y != b.y else a.x < b.x)
	return cells


## 批量占用映射：{"x,y" -> instance_id}。
## 同格被多建筑覆盖时保留先到者（重叠属非法，应由 validate_entries 拒绝；此处不抛错）。
static func occupancy(entries: Array, assets: Dictionary) -> Dictionary:
	var result: Dictionary = {}
	for e in entries:
		var entry: Dictionary = e
		var instance_id := String(entry.get("instance_id", ""))
		for cell in occupied_cells(entry, assets):
			var k := cell_key(cell.x, cell.y)
			if not result.has(k):
				result[k] = instance_id
	return result


## 与 footprint 占地分离：旧建筑全阻挡，可进入建筑仅墙/家具阻挡。
static func blocking_cells(entry: Dictionary, assets: Dictionary) -> Array[Vector2i]:
	var descriptor: Dictionary = assets.get(String(entry.get("asset_id", "")), {})
	if Interior.enabled(descriptor):
		var render: Dictionary = descriptor.get("render", {})
		if Interior.validate(render.get("interior"), render.get("footprint", {})).is_empty():
			return Interior.blocking_cells(entry, descriptor)
	return occupied_cells(entry, assets)


static func blocking_occupancy(entries: Array, assets: Dictionary) -> Dictionary:
	var result: Dictionary = {}
	for entry: Dictionary in entries:
		for cell: Vector2i in blocking_cells(entry, assets):
			result[cell_key(cell.x, cell.y)] = String(entry.get("instance_id", ""))
	return result


## 归一化既有占用集合的 key（接受 Vector2i key 或 "x,y" 字符串 key 的 Dictionary）。
static func _occupied_has(occupied: Dictionary, cell: Vector2i) -> bool:
	var k := cell_key(cell.x, cell.y)
	if occupied.has(k):
		return true
	return occupied.has(cell)


## 校验建筑条目列表。返回错误消息（空串 = 合法）。
## width/height 为战场尺寸；occupied 为既有占用（单位位置、增援落点等），
## key 为 Vector2i 或 "x,y" 字符串。
static func validate_entries(
	entries: Array, width: int, height: int, assets: Dictionary, occupied: Dictionary
) -> String:
	var seen_ids: Dictionary = {}
	var seen_cells: Dictionary = {}
	var index := 0
	for e in entries:
		var entry: Dictionary = e
		var label := String(entry.get("instance_id", ""))
		if label.is_empty():
			label = "#%d" % index
		# instance_id 非空且唯一
		var instance_id := String(entry.get("instance_id", ""))
		if instance_id.is_empty():
			return "建筑 %s 缺 instance_id" % label
		if seen_ids.has(instance_id):
			return "建筑 instance_id 重复: %s" % instance_id
		seen_ids[instance_id] = true
		# asset_id 非空
		var asset_id := String(entry.get("asset_id", ""))
		if asset_id.is_empty():
			return "建筑 %s 缺 asset_id" % instance_id
		var descriptor: Dictionary = assets.get(asset_id, {})
		var render: Dictionary = descriptor.get("render", {})
		var shape_error := footprint_error(render.get("footprint", {}))
		if not shape_error.is_empty():
			return "建筑 %s %s" % [instance_id, shape_error]
		var factor: Variant = entry.get("scale", 1.0)
		if not (factor is int or factor is float) or not is_finite(factor) or factor < 0.5 or factor > 4:
			return "建筑 %s scale 必须在 0.5..4 之间" % instance_id
		if render.has("interior"):
			var interior_error: String = Interior.validate(render["interior"], render.get("footprint", {}))
			if not interior_error.is_empty():
				return "建筑 %s %s" % [instance_id, interior_error]
		# rotation 整数 0..3（接受 JSON 整值 float：1.0 合法、1.5 拒绝）
		var rotation_value: Variant = as_json_int(entry.get("rotation", 0))
		if rotation_value == null:
			return "建筑 %s rotation 必须是整数" % instance_id
		var rotation := int(rotation_value)
		if rotation < 0 or rotation > 3:
			return "建筑 %s rotation 越界: %d（0..3）" % [instance_id, rotation]
		# x/y 整数（同上接受整值 float）
		var x_value: Variant = as_json_int(entry.get("x", null))
		var y_value: Variant = as_json_int(entry.get("y", null))
		if x_value == null or y_value == null:
			return "建筑 %s x/y 必须是整数" % instance_id
		if x_value < 0 or y_value < 0 or x_value >= width or y_value >= height:
			return "建筑 %s 占用越界，原点不在地图内" % instance_id
		# 旋转后的实际占地必须在界内，允许其他单位站在缺口内。
		var blocked: Array[Vector2i] = blocking_cells(entry, assets)
		var cells := occupied_cells(entry, assets)
		for cell in cells:
			if cell.x < 0 or cell.y < 0 or cell.x >= width or cell.y >= height:
				return "建筑 %s 占用越界 (%d,%d) 界外于 %dx%d" % [
					instance_id, cell.x, cell.y, width, height
				]
			var k := cell_key(cell.x, cell.y)
			if seen_cells.has(k):
				return "建筑 %s 与 %s 占用重叠于 (%d,%d)" % [
					instance_id, String(seen_cells[k]), cell.x, cell.y
				]
			if blocked.has(cell) and _occupied_has(occupied, cell):
				return "建筑 %s 占用 (%d,%d) 与单位/增援冲突" % [instance_id, cell.x, cell.y]
			seen_cells[k] = instance_id
		index += 1
	return ""


## 进入式房屋必须整体位于同一实际站立高度；不替换底层地形通行属性。
static func validate_interior_ground(entries: Array, assets: Dictionary, level_for_cell: Callable) -> String:
	for entry: Dictionary in entries:
		if not Interior.enabled(assets.get(String(entry.get("asset_id", "")), {})):
			continue
		var first: Variant = null
		for cell: Vector2i in occupied_cells(entry, assets):
			var level: int = int(level_for_cell.call(cell))
			if first == null:
				first = level
			elif int(first) != level:
				return "可进入建筑 %s 底面站立高度不等" % String(entry.get("instance_id", "?"))
	return ""
