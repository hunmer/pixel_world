## live_visual_capture.gd — 在编辑器调试场景中自动留存换场证据。
extends "res://tests/live_visual_probe.gd"

var _frames := {}
var _output := ""

func _ready() -> void:
	_self_test = true
	_output = "user://live_evidence/%s" % OS.get_process_id()
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(_output))
	super._ready()

func _process(delta: float) -> void:
	var scene := get_tree().current_scene
	if is_instance_valid(scene) and scene != self and "battle_ui" in scene:
		var ui: Variant = scene.get("battle_ui")
		if is_instance_valid(ui) and ui.is_presentation_active():
			ui.skip_presentation()
	if _phase == "st_verify" and is_instance_valid(scene) and scene.get("mode") != 0 and _phase_elapsed < 15.0:
		_phase_elapsed += delta
		return
	if _phase in ["baseline", "st_defer", "st_badge", "st_verify"] and not _frames.has(_phase):
		_frames[_phase] = true
		_capture(_phase)
		return
	if _frames.has(_phase) and _frames[_phase] is bool:
		return
	super._process(delta)

func _capture(stage: String) -> void:
	await get_tree().create_timer(0.35).timeout
	await RenderingServer.frame_post_draw
	var image := get_viewport().get_texture().get_image()
	var path := _output.path_join(stage + ".png")
	_expect(image != null and image.save_png(path) == OK, "截图 " + stage)
	var focus := _focus_owner_path()
	if stage == "st_defer":
		_expect(focus.contains("BattleHotReloadPrompt"), "弹窗持有焦点")
	_frames[stage] = {"focus": focus, "file": path, "generation": _gen}
	var file := FileAccess.open(_output.path_join("capture.json"), FileAccess.WRITE)
	file.store_string(JSON.stringify({"pid": OS.get_process_id(), "level": LEVEL_ID,
		"manifests": _manifest_shas, "frames": _frames, "failures": _fails}, "\t"))
