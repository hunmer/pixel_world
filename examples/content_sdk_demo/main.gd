## main.gd — Standalone content client. All artwork, sound and item data come from the server.
extends VBoxContainer

const Content = preload("res://addons/game_content_sdk/distribution/content_sdk.gd")
var sdk := Content.new()
var lagoon := false
var busy := false


func _ready() -> void:
	add_child(sdk)
	$Actions/Sync.pressed.connect(refresh)
	$Actions/Travel.pressed.connect(travel)
	await refresh()


func _working(value: bool, message: String) -> void:
	busy = value
	$Actions/Sync.disabled = value
	$Actions/Travel.disabled = value or $Sea.texture == null
	$Status.text = message
	$Progress.visible = value
	$Progress.indeterminate = value


func refresh() -> void:
	if busy:
		return
	_working(true, "Checking the tide…")
	var config := ConfigFile.new()
	if config.load("res://connection.cfg") != OK:
		_working(false, "Missing connection.cfg. Run the demo setup first.")
		return
	var options := {}
	for key in config.get_section_keys("content"):
		options[key] = config.get_value("content", key)
	var setup: Dictionary = sdk.configure(options)
	if not setup.ok:
		_failed(setup)
		return
	var result: Dictionary = await sdk.sync()
	if not result.ok and not sdk.texture("sea.png").ok:
		_failed(result)
		return
	_show_map(false, not result.ok or result.get("offline", false))


func travel() -> void:
	if busy:
		return
	if not lagoon:
		_working(true, "Downloading the lagoon…")
		var result: Dictionary = await sdk.ensure_group("map2")
		if not result.ok:
			_failed(result)
			return
	_show_map(not lagoon, false)


func _show_map(second: bool, offline: bool) -> void:
	var sea = sdk.texture("lagoon.png" if second else "sea.png").get("data")
	var diver = sdk.texture("diver.png").get("data")
	var chime = sdk.audio("bell.wav").get("data")
	var table = sdk.json("items.json").get("data")
	if sea == null or diver == null or chime == null or not table is Dictionary or not table.has("shell"):
		_failed({"error": "Incomplete map"})
		return
	lagoon = second
	$Sea.texture = sea
	$Sea/Diver.texture = diver
	$Chime.stream = chime
	$Chime.play()
	$Actions/Sync.text = "Check for updates"
	$Actions/Travel.text = "Return to shore" if second else "Explore the lagoon"
	var place := "Lagoon" if second else "Shore"
	_working(false, "%s   ·   %s%s" % [place, table.shell, "   ·   Offline" if offline else ""])


func _failed(result: Dictionary) -> void:
	$Actions/Sync.text = "Retry"
	_working(false, str(result.get("error", "No connection")))
