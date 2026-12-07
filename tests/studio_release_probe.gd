## studio_release_probe.gd — 验证 Node 发布、Godot 下载及离线项目身份。
extends SceneTree

const Client = preload("res://scripts/studio/studio_client.gd")
const VisualAdapter = preload("res://scripts/assets/user_asset_visual_adapter.gd")
const Package = preload("res://scripts/studio/studio_package.gd")
const UnitVisual = preload("res://scripts/studio/studio_unit_visual.gd")


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if not _check(args.size() == 5, "需要基础 URL、临时目录、两个项目 ID 和离线包。"):
		return
	var client := Client.new()
	root.add_child(client)
	client.configure(args[1].path_join("projects"), args[1].path_join("cache"))
	var catalog := await client.fetch_catalog(args[0])
	if not _check(catalog.get("ok", false) and catalog["catalog"]["projects"].size() == 2, catalog):
		return
	var server_id := String(catalog["server_id"])
	var installed := await client.install_release(args[0], server_id, args[2], "1")
	if not _check(installed.get("ok", false), installed):
		return
	client.queue_free()
	var offline := Client.new()
	root.add_child(offline)
	offline.configure(args[1].path_join("projects"), args[1].path_join("zip-cache"))
	var imported := Package.install_zip(args[4], offline.installer)
	if not _check(imported.get("ok", false) and imported.get("project_id") == args[3], imported):
		return
	var session := root.get_node("GameSession")
	var identities: Array[String] = []
	for project_id in [args[2], args[3], args[2]]:
		var loaded := offline.load_installed_chapter(server_id, project_id, "1")
		if not _check(loaded.get("ok", false) and loaded.get("chapter", {}).get("id") == "shared_battle", loaded):
			return
		var chapter: Dictionary = loaded["chapter"]
		var snapshots: Dictionary = chapter.get("user_assets", {})
		var adapter := VisualAdapter.new(chapter.get("studio_asset_root", ""))
		var visuals := adapter.visual_for_entries(chapter.get("props", []), {}, snapshots)
		var expected_name := "素材 A" if project_id == args[2] else "素材 B"
		if not _check(snapshots.get("test.plant", {}).get("name") == expected_name, snapshots):
			return
		if not _check(visuals.size() == 1 and not visuals[0]["visual"]["missing"], "离线素材未解析"):
			return
		var unit: Dictionary = chapter["playerUnits"][0]
		var unit_descriptor: Dictionary = snapshots.get(unit.get("assetId", ""), {})
		var frame := UnitVisual.resolve_frame(chapter.get("studio_asset_root", ""), unit_descriptor)
		var expected_unit_name := "角色 A" if project_id == args[2] else "角色 B"
		if not _check(unit_descriptor.get("name") == expected_unit_name and frame.get("ok", false) and frame.get("texture") is AtlasTexture, frame):
			return
		var entry: Dictionary = session.prepare_studio_entry(loaded)
		if not _check(entry.get("mode", "list") != "list", entry.get("notice")):
			return
		identities.append(String(entry["identity"]))
	if not _check(identities[0] == identities[2] and identities[0] != identities[1], identities):
		return
	if not _check(offline.list_installed().get("projects", []).size() == 2, "离线项目数量"):
		return
	print("STUDIO_LIVE_SEAM_OK")
	quit(0)


func _check(ok: bool, message: Variant) -> bool:
	if not ok:
		printerr(message)
		quit(1)
	return ok
