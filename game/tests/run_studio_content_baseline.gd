## run_studio_content_baseline.gd — 由 Node 准备临时服务与两阶段共享样本。
extends SceneTree


func _initialize() -> void:
	var driver := ProjectSettings.globalize_path("res://../tools/sdk_content_baseline_driver.mjs")
	var output := []
	OS.set_environment("BREAKPOINT_RUNTIME_PORT", "0")
	var code := OS.execute("node", [driver, "--godot", OS.get_executable_path()], output, true)
	var report := "\n".join(output)
	print(report)
	quit(0 if code == 0 and "P0_BASELINE_OK" in report and not "SCRIPT ERROR" in report else 1)
