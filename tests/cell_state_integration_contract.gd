extends SceneTree

var failures: Array[String] = []


func _expect(condition: bool, message: String) -> void:
	if not condition:
		failures.append(message)


func _initialize() -> void:
	call_deferred("_run")


func _test_rectangular_collision(world: Node) -> void:
	var anchor: Vector2i = Vector2i.ZERO
	var target: Vector2i = Vector2i.ZERO
	var species_id: String = ""
	for cell: Vector2i in world._cell_states:
		var state: RefCounted = world._cell_states[cell]
		var neighbor: Vector2i = cell + Vector2i(1, 2)
		if state.static_objects.is_empty() or not world._cell_states.has(neighbor):
			continue
		var object_data: Dictionary = state.static_objects[0]
		if String(object_data.get("layer", "")) == "tree" and not world._cell_states[neighbor].blocks_movement():
			anchor = cell
			target = neighbor
			species_id = String(object_data["id"])
			break
	_expect(not species_id.is_empty(), "真实世界必须找到树木与可通行的矩形末端样本")
	if species_id.is_empty():
		return
	var species: Dictionary = world._plant_species[species_id]
	var original_collision: Dictionary = species["collision"].duplicate(true)
	species["collision"] = {"enabled": true, "width": 2, "height": 3}
	world._configure_generation_services()
	world._free_cell(target)
	world._spawn_cell(target)
	var target_state: RefCounted = world._cell_states[target]
	_expect(target_state.blocks_movement(), "真实生成链必须将树木的 2×3 矩形末端标为阻挡")
	var found_source: bool = false
	for occupant: Dictionary in target_state.collision_occupants:
		if occupant["anchor"] == anchor:
			found_source = true
			_expect(occupant["occupied_cells"].size() == 6, "真实占用来源必须保存六格范围")
	_expect(found_source, "邻格占用必须能追溯到树木的摆放格")
	world._free_cell(anchor)
	world._free_cell(target)
	world._spawn_cell(target)
	_expect(world._cell_states[target].blocks_movement(), "锚点卸载后重新生成目标格仍必须阻挡")
	var original_player: Vector2i = world._player_cell
	world._player_cell = target + Vector2i.RIGHT
	var previous_move_t: float = world._move_t
	world._try_move(Vector2i.LEFT)
	_expect(world._player_cell == target + Vector2i.RIGHT and world._move_t == previous_move_t,
		"真实人物移动入口必须拒绝踏入树木跨格占用")
	world._player_cell = original_player
	species["collision"] = {"enabled": false, "width": 2, "height": 3}
	world._configure_generation_services()
	world._free_cell(target)
	world._spawn_cell(target)
	_expect(not world._cell_states[target].blocks_movement(), "关闭配置并重新生成后应释放跨格占用")
	species["collision"] = original_collision
	world._configure_generation_services()
	world._free_cell(target)
	world._spawn_cell(target)
	world._spawn_cell(anchor)


func _run() -> void:
	var world = load("res://main.tscn").instantiate()
	world.seed = 42
	root.add_child(world)
	await process_frame
	world.set_process(false)

	_expect(
		world._cell_states.size() == world._cells.size(),
		"每个流式渲染格都必须有且只有一个逻辑 CellState"
	)
	var ground_cover_cell := Vector2i(1000000, 1000000)
	var blocking_cell := Vector2i(1000000, 1000000)
	var water_cell := Vector2i(1000000, 1000000)
	for cell_value in world._cell_states:
		var cell: Vector2i = cell_value
		var state = world._cell_states[cell]
		_expect(state.static_objects.size() <= 1, "同格静态对象冲突没有被消解: %s" % cell)
		if state.context.is_water and water_cell.x == 1000000:
			water_cell = cell
		if state.static_objects.is_empty():
			continue
		var object_data: Dictionary = state.static_objects[0]
		if (
			String(object_data.get("layer", "")) == "ground_cover"
			and not state.blocks_movement()
			and ground_cover_cell.x == 1000000
		):
			ground_cover_cell = cell
		if state.blocks_movement() and blocking_cell.x == 1000000:
			blocking_cell = cell

	_expect(ground_cover_cell.x < 1000000, "seed 42 视窗没有找到可通行地被样本")
	_expect(blocking_cell.x < 1000000, "seed 42 视窗没有找到树木或装饰阻挡样本")
	_expect(water_cell.x < 1000000, "seed 42 视窗没有找到水格样本")

	if ground_cover_cell.x < 1000000:
		var ground_state = world._cell_states[ground_cover_cell]
		_expect(
			not ground_state.can_spawn_fauna(false, true),
			"only_if_flora_missed=true 时地被格错误允许动物出生"
		)
		_expect(
			ground_state.can_spawn_fauna(false, false),
			"only_if_flora_missed=false 时可通行地被格仍拒绝动物出生"
		)
		var before: bool = ground_state.blocks_movement()
		for block in ground_state.render_blocks:
			block["render_priority"] = 99999
		_expect(
			ground_state.blocks_movement() == before,
			"修改 render_priority 意外改变了逻辑移动占用"
		)

	if water_cell.x < 1000000:
		_expect(
			not world._cell_states[water_cell].can_spawn_fauna(false, false),
			"陆生动物错误允许生成在水格"
		)

	if blocking_cell.x < 1000000:
		_expect(
			world._cell_states[blocking_cell].blocks_movement(),
			"阻挡物没有进入逻辑占用"
		)

	_test_rectangular_collision(world)
	var free_cell: Vector2i = world._cell_states.keys()[0]
	world._free_cell(free_cell)
	_expect(not world._cell_states.has(free_cell), "流式卸载没有同步释放 CellState")

	world.queue_free()
	await process_frame
	await process_frame
	if failures.is_empty():
		print("CELL_STATE_INTEGRATION_CONTRACT_OK")
		quit(0)
	else:
		for failure in failures:
			push_error(failure)
		quit(1)
