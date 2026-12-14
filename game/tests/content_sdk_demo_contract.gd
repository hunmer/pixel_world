## content_sdk_demo_contract.gd — 通过独立工程和真实本机发布端验证增量更新。
extends SceneTree


func _initialize() -> void:
	var output := []
	var driver := ProjectSettings.globalize_path("res://../tools/test_content_sdk_demo.mjs")
	var previous := OS.get_environment("GODOT")
	var had_previous := OS.has_environment("GODOT")
	OS.set_environment("GODOT", OS.get_executable_path())
	var code := OS.execute("node", [driver], output, true)
	if had_previous:
		OS.set_environment("GODOT", previous)
	else:
		OS.unset_environment("GODOT")
	var report := "\n".join(output)
	print(report)
	quit(0 if code == 0 and "CONTENT_SDK_DEMO PASS" in report else 1)
