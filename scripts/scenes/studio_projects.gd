## studio_projects.gd — 工作室项目场景的下载、离线安装记录与战斗转场。
extends Control

const View = preload("res://scripts/scenes/studio_projects_view.gd")
const Client = preload("res://scripts/studio/studio_client.gd")
const Package = preload("res://scripts/studio/studio_package.gd")
const Transition = preload("res://scripts/scenes/battle_entry_transition.gd")
const SCENE := "res://scenes/StudioProjects.tscn"
const CAMPAIGN_SCENE := "res://scenes/Campaign.tscn"
const PREFERENCES := "user://studio_projects.cfg"

var _view := View.new()
var _client := Client.new()
var _preferences := ConfigFile.new()
var _catalog_url := ""
var _server_id := ""
var _projects: Array = []


func _ready() -> void:
	add_child(_client)
	_view.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_view.package_requested.connect(_import_package)
	add_child(_view)
	_view.address_changed.connect(_clear_catalog)
	_view.refresh_requested.connect(_refresh_catalog)
	_view.install_requested.connect(_install)
	_view.play_requested.connect(_play)
	_view.cancel_requested.connect(_client.cancel)
	_view.back_requested.connect(_back)
	_preferences.load(PREFERENCES)
	_view.set_address(str(_preferences.get_value("catalog", "url", "")))
	_refresh_installed()


func _clear_catalog() -> void:
	_catalog_url = ""
	_server_id = ""
	_projects.clear()
	_view.show_catalog([])
	_view.set_status("")


func _refresh_catalog(base_url: String) -> void:
	_clear_catalog()
	_view.set_busy(true)
	_view.set_status("正在读取目录…")
	var result: Dictionary = await _client.fetch_catalog(base_url)
	if not is_inside_tree():
		return
	_view.set_busy(false)
	if _show_error(result):
		return
	_catalog_url = base_url
	_server_id = str(result["server_id"])
	_projects = result["catalog"]["projects"]
	_view.show_catalog(_projects)
	_view.set_status("")
	_preferences.set_value("catalog", "url", base_url)
	_preferences.save(PREFERENCES)


func _install(project_id: String, version: String) -> void:
	_view.set_busy(true)
	_view.set_status("正在安装版本 %s…" % version)
	var result: Dictionary = await _client.install_release(_catalog_url, _server_id, project_id, version)
	if not is_inside_tree():
		return
	_view.set_busy(false)
	if _show_error(result):
		return
	for project: Variant in _projects:
		if project is Dictionary and project.get("id") == project_id:
			_preferences.set_value("project_names", _name_key(_server_id, project_id), str(project.get("name", project_id)))
			_preferences.save(PREFERENCES)
			break
	_refresh_installed()
	_view.set_status("已安装版本 %s" % version)


func _import_package(path: String) -> void:
	var result := Package.install_zip(path, _client.installer)
	if _show_error(result):
		return
	_refresh_installed()
	_view.set_status("已导入离线版本 %s" % result["version"])


func _refresh_installed() -> void:
	var projects: Array = _client.list_installed().get("projects", [])
	for project: Dictionary in projects:
		var key := _name_key(project["server_id"], project["project_id"])
		project["name"] = _preferences.get_value("project_names", key, project["project_id"])
	_view.show_installed(projects)


func _play(server_id: String, project_id: String, version: String) -> void:
	var installed: Dictionary = _client.load_installed_chapter(server_id, project_id, version)
	if _show_error(installed):
		return
	if installed.get("kind") == "campaign":
		var installer = _client.installer
		var opened: Dictionary = CampaignSession.open_studio_campaign(installed, func(source: String) -> Dictionary:
			return installer.load_campaign_level(installed, source))
		if _show_error(opened):
			return
		var change_error := get_tree().change_scene_to_file(CAMPAIGN_SCENE)
		if change_error != OK:
			CampaignSession.leave_studio_campaign()
			_view.set_status("无法打开战役场景（%s）" % error_string(change_error))
		return
	var entry: Dictionary = GameSession.prepare_studio_entry(installed)
	if entry.get("mode", "list") == "list":
		_view.set_status(str(entry.get("notice", "无法打开工作室战场。")))
		return
	var error := Transition.enter(get_tree(), entry, SCENE)
	if error != OK:
		_view.set_status("无法打开战斗场景（%s）" % error_string(error))


func _back() -> void:
	_client.cancel()
	get_tree().change_scene_to_file(CAMPAIGN_SCENE)


func _show_error(result: Dictionary) -> bool:
	if bool(result.get("ok", false)):
		return false
	_view.set_status(str(result.get("error", "操作失败。")))
	return true


func _name_key(server_id: String, project_id: String) -> String:
	return JSON.stringify([server_id, project_id]).sha256_text()
