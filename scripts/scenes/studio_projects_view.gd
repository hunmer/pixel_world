## studio_projects_view.gd — 显示工作室目录和已安装版本，发出用户操作。
extends Control

signal address_changed
signal refresh_requested(base_url: String)
signal install_requested(project_id: String, version: String)
signal package_requested(path: String)
signal play_requested(server_id: String, project_id: String, version: String)
signal local_sync_requested
signal play_local_requested(project_id: String, version: String)
signal cancel_requested
signal back_requested

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")

var _address: LineEdit
var _refresh: SrpgButton
var _local_sync: SrpgButton
var _import_package: SrpgButton
var _cancel: SrpgButton
var _status: Label
var _catalog: PixelVBox
var _local: PixelVBox
var _installed: PixelVBox
var _row_actions: Array[SrpgButton] = []


func _ready() -> void:
	var page := Ui.menu_page(self, "工作室项目", "", UIThemeScript.SRPG_DARK_GOLD)
	var address_row := Ui.hbox()
	page.add_child(address_row)
	_address = LineEdit.new()
	_address.placeholder_text = "https://studio.example.com 或本地目录 /absolute/path"
	_address.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_address.text_changed.connect(func(_text: String) -> void: address_changed.emit())
	_address.text_submitted.connect(func(_text: String) -> void:
		if not _refresh.disabled:
			_request_refresh())
	address_row.add_child(_address)
	_refresh = Ui.button("读取目录")
	_refresh.pressed.connect(_request_refresh)
	address_row.add_child(_refresh)
	_local_sync = Ui.button("本地同步")
	_local_sync.pressed.connect(func() -> void: local_sync_requested.emit())
	address_row.add_child(_local_sync)
	_cancel = Ui.button("取消")
	_cancel.pressed.connect(func() -> void: cancel_requested.emit())
	_cancel.hide()
	address_row.add_child(_cancel)
	_status = Ui.label("", ComponentThemeScript.SRPG_TEXT, true)
	page.add_child(_status)
	var package_dialog := FileDialog.new()
	package_dialog.title = "选择工作室离线包"
	package_dialog.file_mode = FileDialog.FILE_MODE_OPEN_FILE
	package_dialog.access = FileDialog.ACCESS_FILESYSTEM
	package_dialog.filters = PackedStringArray(["*.zip ; 工作室离线包"])
	package_dialog.exclusive = true
	package_dialog.file_selected.connect(func(path: String) -> void: package_requested.emit(path))
	add_child(package_dialog)
	_import_package = Ui.button("导入离线包")
	_import_package.visible = package_requested.has_connections()
	_import_package.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	_import_package.pressed.connect(func() -> void: package_dialog.popup_centered_ratio(0.7))
	page.add_child(_import_package)
	var scroll := Ui.scroll()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(scroll)
	var sections := Ui.vbox(ComponentThemeScript.SPACE_MD)
	sections.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(sections)
	sections.add_child(Ui.label("已安装", ComponentThemeScript.SRPG_GOLD))
	_installed = Ui.vbox()
	sections.add_child(_installed)
	sections.add_child(Ui.label("本地同步（读取服务器磁盘）", ComponentThemeScript.SRPG_GOLD))
	_local = Ui.vbox()
	sections.add_child(_local)
	sections.add_child(Ui.label("服务器目录", ComponentThemeScript.SRPG_GOLD))
	_catalog = Ui.vbox()
	sections.add_child(_catalog)
	var back := Ui.button("返回")
	back.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	back.pressed.connect(func() -> void: back_requested.emit())
	page.add_child(back)
	show_catalog([])
	show_local([])
	show_installed([])


func _request_refresh() -> void:
	refresh_requested.emit(_address.text.strip_edges())


func set_address(base_url: String) -> void:
	_address.text = base_url


## 当前地址栏文本（去空白），供场景判断本地/远程模式。
func address() -> String:
	return _address.text.strip_edges()


func set_status(message: String) -> void:
	_status.text = message
	_status.visible = not message.is_empty()


func set_busy(busy: bool) -> void:
	_address.editable = not busy
	_refresh.disabled = busy
	_local_sync.disabled = busy
	_import_package.disabled = busy
	_cancel.visible = busy
	for action in _row_actions:
		if is_instance_valid(action):
			action.disabled = busy


func show_catalog(projects: Array) -> void:
	_clear_rows(_catalog)
	for item: Variant in projects:
		if not item is Dictionary:
			continue
		var project: Dictionary = item
		var project_id := str(project.get("id", ""))
		var version: Variant = project.get("recommendedVersion")
		if project_id.is_empty() or not version is String or version.is_empty():
			continue
		var action := _add_row(_catalog, str(project.get("name", project_id)), version, "下载并安装")
		action.pressed.connect(func() -> void: install_requested.emit(project_id, version))
	if _catalog.get_child_count() == 0:
		_catalog.add_child(Ui.label("没有可下载的版本", ComponentThemeScript.SRPG_MUTED))


## 本地同步列表：行按钮直接游玩（原位读取，无安装步骤）。
func show_local(projects: Array, root := "") -> void:
	_clear_rows(_local)
	for item: Variant in projects:
		if not item is Dictionary:
			continue
		var project: Dictionary = item
		var project_id := str(project.get("id", ""))
		var version: Variant = project.get("recommendedVersion")
		if project_id.is_empty() or not version is String or version.is_empty():
			continue
		# 有 live 实时视图时优先游玩 live：普通保存后无需手动发布即可读到更新。
		if bool(project.get("live", false)):
			version = "live"
		var suffix := "（本地）" if root.is_empty() else "（本地 · %s）" % root
		var action := _add_row(_local, str(project.get("name", project_id)) + suffix, version, "游玩")
		action.pressed.connect(func() -> void: play_local_requested.emit(project_id, version))
	if _local.get_child_count() == 0:
		_local.add_child(Ui.label("本地同步目录没有已发布的档案", ComponentThemeScript.SRPG_MUTED))


func show_installed(projects: Array) -> void:
	_clear_rows(_installed)
	for project: Dictionary in projects:
		var server_id := String(project["server_id"])
		var project_id := String(project["project_id"])
		var versions: Variant = project.get("versions", {})
		if not versions is Dictionary:
			continue
		for version_key: Variant in versions:
			var version := str(version_key)
			var action := _add_row(_installed, String(project.get("name", project_id)), version, "游玩")
			action.pressed.connect(func() -> void: play_requested.emit(server_id, project_id, version))
	if _installed.get_child_count() == 0:
		_installed.add_child(Ui.label("还没有安装项目", ComponentThemeScript.SRPG_MUTED))


func _add_row(list: PixelVBox, project_name: String, version: String, button_text: String) -> SrpgButton:
	var row := Ui.hbox()
	var caption := Ui.label("%s · 版本 %s" % [project_name, version], ComponentThemeScript.SRPG_TEXT, true)
	caption.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(caption)
	var action := Ui.button(button_text)
	action.disabled = _refresh.disabled
	row.add_child(action)
	_row_actions.append(action)
	list.add_child(row)
	return action


func _clear_rows(list: PixelVBox) -> void:
	for child in list.get_children():
		for nested in child.get_children():
			if nested is SrpgButton:
				_row_actions.erase(nested)
	Ui.clear_children(list)
