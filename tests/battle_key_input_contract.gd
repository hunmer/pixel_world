## battle_key_input_contract.gd — 战斗按键路由、光标重复与单次操作回归。
extends SceneTree

var failures: Array[String] = []
var routed_count: int = 0


func _initialize() -> void:
	call_deferred("_run")


func _on_routed() -> void:
	routed_count += 1


func _expect(condition: bool, message: String) -> void:
	if not condition:
		failures.append(message)
		push_error(message)


func _run() -> void:
	var battle_script := load("res://scripts/scenes/battle.gd") as GDScript
	if battle_script == null or not battle_script.can_instantiate():
		push_error("战斗脚本无法实例化，终止按键契约")
		quit(1)
		return
	var battle: Node = battle_script.new()
	var event := InputEventKey.new()
	event.pressed = true
	var route: Dictionary = battle._key_route()
	_expect((route.get(KEY_T, Callable()) as Callable).is_valid()
		and (route.get(KEY_G, Callable()) as Callable).is_valid(), "T/G 应绑定敌人危险范围切换")
	_expect((route[KEY_J] as Callable) == route[KEY_Z], "J 应复用 Z 的确认操作")
	_expect((route[KEY_K] as Callable) == route[KEY_ESCAPE], "K 应复用 Esc 的取消操作")
	var directions := {
		KEY_W: Vector2i.UP, KEY_UP: Vector2i.UP,
		KEY_S: Vector2i.DOWN, KEY_DOWN: Vector2i.DOWN,
		KEY_A: Vector2i.LEFT, KEY_LEFT: Vector2i.LEFT,
		KEY_D: Vector2i.RIGHT, KEY_RIGHT: Vector2i.RIGHT,
	}
	var probe_route := {}
	for key: Key in directions:
		var direction: Vector2i = directions[key]
		var handler: Callable = route[key]
		_expect(handler.get_method() == &"_move_cursor" and handler.get_bound_arguments() == [direction.x, direction.y],
			"%s 应绑定到对应的光标方向" % OS.get_keycode_string(key))
		probe_route[key] = Callable(self, "_on_routed")
	battle.set("_key_handlers", probe_route)
	for key: Key in directions:
		routed_count = 0
		event.keycode = key
		event.pressed = true
		event.echo = false
		battle._handle_key_input(event)
		event.echo = true
		battle._handle_key_input(event)
		event.pressed = false
		event.echo = false
		battle._handle_key_input(event)
		_expect(routed_count == 2,
			"%s 应在按下和重复时各移动一格，松开时不移动" % OS.get_keycode_string(key))
	battle.set("_key_handlers", {KEY_J: Callable(self, "_on_routed"), KEY_K: Callable(self, "_on_routed")})
	for key: Key in [KEY_J, KEY_K]:
		routed_count = 0
		event.keycode = key
		event.pressed = true
		battle._handle_key_input(event)
		event.echo = true
		battle._handle_key_input(event)
		event.pressed = false
		event.echo = false
		battle._handle_key_input(event)
		_expect(routed_count == 1, "J/K 单次按下仅触发一次")
	event.keycode = KEY_F12
	event.pressed = true
	battle._handle_key_input(event)
	_expect(routed_count == 1, "未绑定键应安全忽略")
	battle.free()
	if failures.is_empty():
		print("BATTLE_KEY_INPUT_CONTRACT_OK")
	quit(0 if failures.is_empty() else 1)
