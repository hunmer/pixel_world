## battle_hot_reload_contract.gd — 由隔离驱动协调真实换场探针与多代草稿。
extends SceneTree


func _initialize() -> void:
	var driver := ProjectSettings.globalize_path("res://../tools/sdk_battle_hot_reload_driver.mjs")
	var output := []
	# 探针是另一份 Godot 进程，由系统分配回环端口，避免与外层测试争用。
	OS.set_environment("BREAKPOINT_RUNTIME_PORT", "0")
	var code := OS.execute("node", [driver, "--godot", OS.get_executable_path()], output, true)
	var report := "\n".join(output)
	print(report)
	quit(0 if code == 0 and "SDK_BATTLE_HOT_RELOAD_DRIVER_OK" in report and not "SCRIPT ERROR" in report else 1)
