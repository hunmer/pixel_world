extends SceneTree

const Field = preload("res://scripts/iso/battle_environment.gd")
var failures := 0


func check(ok: bool, label: String) -> void:
	if not ok:
		failures += 1
		push_error(label)


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	var field := Field.new()
	root.add_child(field)
	field.advance(0.0)
	var first := field.wind
	field.advance(1.0)
	check(field.wind.length() > first.length() and first.normalized().is_equal_approx(field.direction), "阵风")
	field.strength = 0
	field.advance(0.5)
	check(field.wind.is_zero_approx(), "静风")
	field.free()
	print("battle_environment failures=", failures)
	quit(1 if failures else 0)
