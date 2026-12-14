## content_sdk_demo_probe.gd — Run from outside the clean demo project, never included in exports.
extends SceneTree

var failed := false
var demo


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, detail: String) -> void:
	if not ok:
		failed = true
		push_error(detail)


func _control(action: String) -> void:
	var request := HTTPRequest.new()
	root.add_child(request)
	var url := OS.get_environment("TIDE_CONTROL") + "/" + action
	if request.request(url) != OK:
		_check(false, action)
	else:
		var response: Array = await request.request_completed
		_check(response[1] == 200, action)
	request.queue_free()


func _pixel() -> String:
	var picture: Texture2D = demo.get_node("Sea").texture
	return picture.get_image().get_pixel(0, 0).to_html(false) if picture != null else "missing"


func _run() -> void:
	var mode := OS.get_cmdline_user_args()[0]
	demo = load("res://main.tscn").instantiate()
	root.add_child(demo)
	await process_frame
	while demo.busy:
		await process_frame
	if mode == "first":
		_check(_pixel() == "missing" and demo.get_node("Actions/Sync").text == "Retry", "first offline")
		await _control("connect")
		await demo.refresh()
	_check(_pixel() == ("74cedf" if mode == "first" else "e68374"), "shore pixel " + _pixel())
	_check(demo.get_node("Sea/Diver").texture != null, "character")
	_check(demo.get_node("Chime").stream is AudioStream, "audio")
	_check("Pearl shell" in demo.get_node("Status").text, "item table")
	if mode == "first" and not failed:
		await _control("startup")
		await demo.travel()
		_check(not demo.lagoon and _pixel() == "74cedf", "group failure must keep shore")
		await _control("retry")
		await demo.travel()
		_check(demo.lagoon and _pixel() == "85dfcf", "on demand")
		await _control("reuse")
		await demo.travel()
		await demo.travel()
		_check(demo.lagoon, "repeat visit")
		await _control("update")
		await demo.refresh()
		_check(_pixel() == "e68374", "changed picture must replace old texture")
		await _control("repeat")
		await demo.refresh()
		_check(_pixel() == "e68374", "unchanged sync")
		await _control("done")
	if mode == "offline" and not failed:
		var result: Dictionary = await demo.sdk.rollback()
		_check(result.ok, "offline rollback")
		var old = demo.sdk.texture("sea.png").get("data")
		_check(old != null and old.get_image().get_pixel(0, 0).to_html(false) == "74cedf", "rollback pixel")
	demo.queue_free()
	await process_frame
	if not failed:
		print("TIDE_PASS ", mode)
	quit(1 if failed else 0)
