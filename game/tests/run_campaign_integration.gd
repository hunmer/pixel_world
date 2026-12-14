## run_campaign_integration.gd — 让场景探针的最终断言决定 headless 退出码。
extends SceneTree


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var recorder := Callable(root.get_node("SceneArgs"), "_record_current_scene")
	if scene_changed.is_connected(recorder):
		scene_changed.disconnect(recorder)
	var probe = load("res://tests/campaign_battle_integration_contract.tscn").instantiate()
	root.add_child(probe)
	var deadline := Time.get_ticks_msec() + 60000
	while not probe.finished and Time.get_ticks_msec() < deadline:
		await process_frame
	if not probe.finished:
		push_error("战役集成探针超时")
	var success: bool = probe.finished and probe.passed
	if current_scene != null:
		current_scene.queue_free()
	probe.queue_free()
	await process_frame
	# 等音频混音线程释放最后一次结算与 UI 音效。
	for player in root.find_children("*", "AudioStreamPlayer", true, false):
		player.stop()
	await create_timer(0.25).timeout
	quit(0 if success else 1)
