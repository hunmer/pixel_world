## studio_projects.gd — 工作室项目场景的下载、本地同步、离线安装记录与战斗转场。
## 启动即接通本机本地目录（默认根或上次显式同步的目录）：默认本机数据存在时
## 无需先点「本地同步」即可看到固定档案并可游玩；自定义远程地址与手动切换保持不变。
extends Control

const View = preload("res://scripts/scenes/studio_projects_view.gd")
const Client = preload("res://scripts/studio/studio_client.gd")
const LocalSyncScript = preload("res://scripts/studio/studio_local_sync.gd")
const Package = preload("res://scripts/studio/studio_package.gd")
const CAMPAIGN_SCENE := "res://scenes/Campaign.tscn"
const PREFERENCES := "user://studio_projects.cfg"

var _view := View.new()
var _client := Client.new()
var _preferences := ConfigFile.new()
var _catalog_url := ""
var _server_id := ""
var _projects: Array = []
var _local: StudioLocalSync = null
## 偏好文件路径（测试可指向隔离目录，默认 user://studio_projects.cfg）。
var preferences_path := PREFERENCES


func _ready() -> void:
	add_child(_client)
	_view.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_view.package_requested.connect(_import_package)
	add_child(_view)
	_view.address_changed.connect(_clear_catalog)
	_view.refresh_requested.connect(_refresh_catalog)
	_view.install_requested.connect(_install)
	_view.local_sync_requested.connect(_sync_local)
	_view.play_local_requested.connect(_play_local)
	_view.play_requested.connect(_play)
	_view.cancel_requested.connect(_client.cancel)
	_view.back_requested.connect(_back)
	_preferences.load(preferences_path)
	var saved := str(_preferences.get_value("catalog", "url", ""))
	var first_launch := saved.is_empty()
	_view.set_address(saved if not first_launch else LocalSyncScript.DEFAULT_BASE_URL)
	if first_launch:
		# 首次启动：照旧自动拉默认远程目录（异步不阻塞），同时静默接通本机本地目录。
		_refresh_catalog(LocalSyncScript.DEFAULT_BASE_URL)
		_load_startup_local()
	elif LocalSyncScript.is_local_path(saved):
		# 已保存本地地址：启动即恢复该目录的本地视图（与手动读取同一入口）。
		_refresh_catalog(saved)
	else:
		# 已保存自定义远程地址：不自动拉远程目录、不覆盖地址；只静默接通本机本地目录。
		_load_startup_local()
	_refresh_installed()


func _local_root() -> String:
	# 与同仓库 Studio 的 game_data 发布目录对齐，显式路径和环境变量仍优先。
	var checkout := preload("res://scripts/studio/archive_paths.gd").source_path("game_data")
	if OS.get_environment(LocalSyncScript.SYNC_ROOT_ENV).strip_edges().is_empty() and not checkout.is_empty() \
			and FileAccess.file_exists(checkout.path_join("releases/server.json")):
		return checkout
	return LocalSyncScript.default_root()


## 启动时的本地目录接通（静默：无本地数据是常态，不弹错误不写偏好不动地址栏）。
## 优先读取上次显式同步的有效目录，再使用 环境变量、源码工程或系统用户数据目录。
## 读取失败时保留占位文案，用户可点「本地同步」重试。
func _load_startup_local() -> void:
	var root := str(_preferences.get_value("local", "root", ""))
	if root.is_empty() or not DirAccess.dir_exists_absolute(root):
		root = _local_root()
	if root.is_empty() or not DirAccess.dir_exists_absolute(root):
		return
	_local = LocalSyncScript.new(root)
	var result: Dictionary = _local.catalog()
	if not bool(result.get("ok", false)):
		return
	_view.show_local(result["projects"], str(result.get("root", "")))


func _clear_catalog() -> void:
	_catalog_url = ""
	_server_id = ""
	_projects.clear()
	_view.show_catalog([])
	_view.set_status("")


func _refresh_catalog(base_url: String) -> void:
	# 地址栏输入本地根目录（/开头）时按本地同步处理，同一条入口两种模式。
	if LocalSyncScript.is_local_path(base_url):
		_sync_local(base_url)
		return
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
	_preferences.save(preferences_path)


## 本地同步：原位读取服务器磁盘目录（显式路径 > 默认根），列出可游玩档案。
func _sync_local(explicit_root := "") -> void:
	var root := explicit_root
	if root.is_empty():
		var address := _view.address()
		if LocalSyncScript.is_local_path(address):
			root = address
		else:
			root = _local_root()
	_local = LocalSyncScript.new(root)
	_view.set_busy(true)
	var result: Dictionary = _local.catalog()
	_view.set_busy(false)
	if _show_error(result):
		_view.show_local([])
		return
	_view.show_local(result["projects"], str(result.get("root", "")))
	_view.set_status("本地同步目录：%s" % result.get("root", ""))
	if not explicit_root.is_empty():
		_preferences.set_value("local", "root", explicit_root)
		_preferences.save(preferences_path)


## 本地同步游玩：磁盘原位加载（发布校验一条不缺），不经 HTTP、不安装副本。
func _play_local(project_id: String, version: String) -> void:
	if _local == null:
		_view.set_status("先读取本地同步目录。")
		return
	_view.set_busy(true)
	var installed: Dictionary = _local.load_project(project_id, version)
	_view.set_busy(false)
	if _show_error(installed):
		return
	var local := _local
	_open_campaign(installed, func(source: String) -> Dictionary:
		return local.load_level(installed, source))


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
			_preferences.save(preferences_path)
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
	var installer := _client.installer
	_open_campaign(installed, func(source: String) -> Dictionary:
		return installer.load_campaign_level(installed, source))


func _open_campaign(installed: Dictionary, load_level: Callable) -> void:
	if _show_error(CampaignSession.open_studio_campaign(installed, load_level)):
		return
	var error := get_tree().change_scene_to_file(CAMPAIGN_SCENE)
	if error != OK:
		CampaignSession.leave_studio_campaign()
		_view.set_status("无法打开战役场景（%s）" % error_string(error))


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
