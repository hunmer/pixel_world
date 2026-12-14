## 仅供工作台战斗测试。所有开关随本场战斗销毁。
extends CanvasLayer

signal teleported(unit: Dictionary)

var _grid: GridSystem
var _idle: Callable
var _refresh: Callable
var _hp := CheckBox.new()
var _mp := CheckBox.new()
var _crit := CheckBox.new()
var _teleport := Button.new()
var _source: Dictionary = {}
var _panel := PanelContainer.new()


func setup(grid: GridSystem, idle: Callable, refresh: Callable) -> void:
	_grid = grid
	_idle = idle
	_refresh = refresh
	layer = 60
	add_child(_panel)
	_panel.position = Vector2(16, 125)
	var box := VBoxContainer.new()
	_panel.add_child(box)
	var toggle := Button.new()
	toggle.text = "金手指 ▾"
	toggle.toggle_mode = true
	box.add_child(toggle)
	var options := VBoxContainer.new()
	box.add_child(options)
	options.hide()
	toggle.toggled.connect(func(open: bool):
		options.visible = open
		toggle.text = "收起金手指 ▴" if open else "金手指 ▾"
		if not open:
			cancel_teleport()
		_panel.reset_size.call_deferred()
	)
	_hp.text = "我方 HP 无限"
	_mp.text = "我方 MP 无限"
	_crit.text = "我方必定暴击"
	_crit.tooltip_text = "普攻、双击和反击命中后造成三倍伤害，命中率不变。"
	_teleport.text = "角色瞬移"
	_teleport.toggle_mode = true
	_teleport.toggled.connect(func(active: bool):
		_source = {}
		_teleport.text = "选择角色 · Esc 取消" if active else "角色瞬移"
	)
	var reset := Button.new()
	reset.text = "清空我方技能冷却"
	reset.pressed.connect(func():
		for unit: Dictionary in _grid.units.values():
			if unit.faction == &"player":
				unit.skillCooldowns.clear()
	)
	for check in [_hp, _mp, _crit]:
		check.toggled.connect(func(_enabled: bool):
			sync_units()
			_refresh.call()
		)
	for button in [toggle, _hp, _mp, _crit, reset, _teleport]:
		button.focus_mode = Control.FOCUS_NONE
		if button != toggle:
			options.add_child(button)


func _process(_delta: float) -> void:
	_panel.visible = _idle.call()
	if not _panel.visible:
		cancel_teleport()


func sync_units() -> void:
	for unit: Dictionary in _grid.units.values():
		if unit.faction != &"player" or unit.isDead:
			continue
		unit[&"_test_hp"] = _hp.button_pressed
		unit[&"_test_mp"] = _mp.button_pressed
		unit[&"_test_crit"] = _crit.button_pressed
		if _hp.button_pressed:
			unit.hp = EquipmentData.capacity_hp(unit)
		if _mp.button_pressed:
			unit.mp = EquipmentData.capacity_mp(unit)


func cancel_teleport() -> bool:
	if not _teleport.button_pressed:
		return false
	_teleport.button_pressed = false
	return true


func pick_cell(cell: Vector2i) -> bool:
	if not _teleport.button_pressed or not _idle.call():
		return false
	var occupant := _grid.unit_at(cell.x, cell.y)
	if _source.is_empty():
		if not occupant.is_empty():
			_source = occupant
			_teleport.text = "选择空地 · Esc 取消"
	elif not occupant.is_empty() or not _grid.can_stand(cell.x, cell.y):
		_teleport.text = "无法落位，请另选空地"
	else:
		_grid.place_unit(_source, cell.x, cell.y)
		teleported.emit(_source)
		cancel_teleport()
	return true
