## tests/studio_projects_startup_contract.gd — 工作室入口启动接通本机本地目录契约。
## 覆盖（scripts/scenes/studio_projects.gd _ready / _load_startup_local）：
##   ①首次启动 + 默认本机数据存在：无需先点「本地同步」即显示固定档案为首项
##     且游玩按钮接线（play_local_requested 携带固定档案 UUID 与推荐版本）；
##     地址栏保持默认远程地址；远程目录拉取异步不阻塞本地区渲染。
##   ②已保存自定义远程地址：启动不自动拉远程目录（服务器目录区保持占位）、
##     不覆盖地址栏、不写偏好（磁盘上 catalog/url 原样），本地区照常接通。
##   ③已保存本地地址（地址栏以 / 开头）：启动即恢复该目录本地视图（与手动
##     「读取目录」同一入口），status 提示同步根，local/root 偏好落盘。
##   ④无本地数据（默认根不存在）：本地区静默保留占位文案、不弹错误、
##     原有流程可用（地址栏与远程占位不受影响）。
##   ⑤local/root 优先级：上次显式同步目录（存在）优先于环境变量默认根。
##   ⑥战场热更新开关：勾选框接线 hot_reload_toggled、偏好落盘
##     [development] battle_hot_reload、启动只读不写、勾选状态回显。
## 运行：godot --headless --path . --script res://tests/studio_projects_startup_contract.gd
extends SceneTree

const LocalSyncScript := preload("res://scripts/studio/studio_local_sync.gd")
const CacheScript := preload("res://scripts/studio/studio_blob_cache.gd")
## 场景用运行期 load()：const preload 在 --script 自定义主循环编译期执行，
## 早于 autoload 登记，studio_projects.gd:139 的 CampaignSession 引用会
## 「Identifier not found」→ 场景实例拿不到脚本。_run 里 load() 时
## autoload 已就绪（探针 A-D，2026-12-08）。
const ScenePackedPath := "res://scenes/StudioProjects.tscn"

const TMP := "res://.tmp/studio_projects_startup_tmp"
const PID := "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"
const OTHER_PID := "99999999-8888-7777-6666-555555555555"
const CUSTOM_REMOTE := "https://studio.example.com"

var _checks := 0
var _fails: Array[String] = []
var _root_default := ""
var _root_env_only := ""


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	_setup()
	await _test_first_launch_with_default_root()
	await _test_saved_custom_remote()
	await _test_saved_local_address()
	await _test_no_local_data()
	await _test_saved_local_root_priority()
	await _test_projects_view_layout()
	await _test_hot_reload_toggle()
	_teardown()
	if _fails.is_empty():
		print("STUDIO_PROJECTS_STARTUP_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		for failure in _fails:
			printerr("STUDIO_PROJECTS_STARTUP_FAIL: " + failure)
		printerr("STUDIO_PROJECTS_STARTUP_CONTRACT_FAILED checks=%d fails=%d" % [_checks, _fails.size()])
		quit(1)


func _expect(cond: bool, msg: String) -> void:
	_checks += 1
	if not cond:
		_fails.append(msg)
		push_error("STUDIO_PROJECTS_STARTUP_FAIL: " + msg)


# ============================================================
# 夹具：两个合成服务器数据根（仅目录级文件，列表契约不需发布产物）
# ============================================================

func _setup() -> void:
	CacheScript.remove_tree(TMP)
	DirAccess.make_dir_recursive_absolute(TMP)
	_root_default = ProjectSettings.globalize_path(TMP.path_join("root_default"))
	_root_env_only = ProjectSettings.globalize_path(TMP.path_join("root_env_only"))
	# 默认根：固定档案 + 另一档案（均有推荐版本 → 都进列表，固定档案应置顶）。
	_write_json(_root_default.path_join("projects.json"), {
		"schemaVersion": 1,
		"projects": [
			{"id": OTHER_PID, "name": "另一个档案"},
			{"id": PID, "name": "内置战棋内容"},
		],
	})
	_write_json(_root_default.path_join("releases").path_join("server.json"), {"id": "startup-contract-srv"})
	_write_json(_root_default.path_join("releases").path_join(PID).path_join("catalog.json"), {
		"projectId": PID, "nextVersion": 2, "recommendedVersion": "1", "releases": {"1": {"kind": "campaign"}},
	})
	_write_json(_root_default.path_join("releases").path_join(OTHER_PID).path_join("catalog.json"), {
		"projectId": OTHER_PID, "nextVersion": 2, "recommendedVersion": "2", "releases": {"2": {"kind": "campaign"}},
	})
	# 环境默认根：只有非固定档案（名字区分，用于验证 local/root 优先级）。
	_write_json(_root_env_only.path_join("projects.json"), {
		"schemaVersion": 1,
		"projects": [{"id": OTHER_PID, "name": "环境默认档案"}],
	})
	_write_json(_root_env_only.path_join("releases").path_join("server.json"), {"id": "env-only-srv"})
	_write_json(_root_env_only.path_join("releases").path_join(OTHER_PID).path_join("catalog.json"), {
		"projectId": OTHER_PID, "nextVersion": 2, "recommendedVersion": "1", "releases": {"1": {"kind": "campaign"}},
	})


func _teardown() -> void:
	OS.set_environment(LocalSyncScript.SYNC_ROOT_ENV, "")
	CacheScript.remove_tree(TMP)


func _write_json(path: String, data: Dictionary) -> void:
	DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_string(JSON.stringify(data))
	file.close()


func _write_prefs(path: String, values: Dictionary) -> void:
	var config := ConfigFile.new()
	if values.has("catalog"):
		config.set_value("catalog", "url", str(values["catalog"]))
	if values.has("local_root"):
		config.set_value("local", "root", str(values["local_root"]))
	DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	config.save(path)


func _prefs_value(path: String, section: String, key: String) -> String:
	var config := ConfigFile.new()
	config.load(path)
	return str(config.get_value(section, key, ""))


# ============================================================
# 场景装配：临时偏好文件 + 环境变量默认根 + 真实 StudioProjects 场景
# ============================================================

func _build_scene(prefs_path: String) -> Node:
	var scene := (load(ScenePackedPath) as PackedScene).instantiate()
	scene.set("preferences_path", prefs_path)
	var client := scene.get("_client") as StudioClient
	client.configure(prefs_path + ".projects", prefs_path + ".cache")
	root.add_child(scene)
	return scene


func _free_scene(scene: Node) -> void:
	scene.queue_free()
	await process_frame
	await process_frame


## 本地区行（caption, button）列表；占位时返回空数组。
func _local_rows(scene: Node) -> Array:
	var box: Node = scene.get("_view").get("_local")
	var rows := []
	for row in box.get_children():
		if row.get_child_count() >= 2 and row.get_child(1) is Button:
			rows.append(row)
	return rows


func _local_placeholder(scene: Node) -> String:
	var box: Node = scene.get("_view").get("_local")
	if box.get_child_count() == 1 and box.get_child(0) is Label:
		return String(box.get_child(0).text)
	return ""


func _catalog_placeholder(scene: Node) -> String:
	var box: Node = scene.get("_view").get("_catalog")
	if box.get_child_count() == 1 and box.get_child(0) is Label:
		return String(box.get_child(0).text)
	return ""


func _address(scene: Node) -> String:
	return String(scene.get("_view").get("_address").text)


func _status(scene: Node) -> String:
	return String(scene.get("_view").get("_status").text)


func _refresh_enabled(scene: Node) -> bool:
	return not bool(scene.get("_view").get("_refresh").disabled)


# ============================================================
# ① 首次启动 + 默认本机数据存在
# ============================================================

func _test_first_launch_with_default_root() -> void:
	var prefs := TMP.path_join("prefs_first.cfg")
	OS.set_environment(LocalSyncScript.SYNC_ROOT_ENV, _root_default)
	var scene := _build_scene(prefs)
	await process_frame
	_expect(_address(scene) == LocalSyncScript.DEFAULT_BASE_URL,
		"首次启动地址栏是默认远程地址（不是本地路径）")
	var rows := _local_rows(scene)
	_expect(rows.size() == 2, "本地区列出两个档案（固定 + 另一），实际 %d" % rows.size())
	if rows.size() >= 2:
		_expect(String(rows[0].get_child(0).text).contains("内置战棋内容"),
			"固定档案是本地区首项：%s" % rows[0].get_child(0).text)
		var local_panel := scene.get("_view").get("_local_panel") as PixelPanel
		_expect(local_panel.title == "本地项目" and local_panel.description == _root_default,
			"本地分区统一标注同步路径")
		_expect(String(rows[1].get_child(0).text).contains("另一个档案"),
			"非固定档案排在固定档案之后")
	# 远程目录拉取不阻塞本地区：等待 busy 落回（连接失败/成功/超时都算结算；
	# 帧在 headless 下全速推进，用真实时间上限覆盖客户端 20s await 超时）。
	var deadline := Time.get_ticks_msec() + 25000
	while not _refresh_enabled(scene) and Time.get_ticks_msec() < deadline:
		await process_frame
	_expect(_refresh_enabled(scene), "首次启动远程拉取结算后界面可交互")
	rows = _local_rows(scene)
	if not rows.is_empty():
		_expect(String(rows[0].get_child(0).text).contains("内置战棋内容"),
			"远程结算后本地区固定档案仍在")
		# 游玩入口接线：按钮发射 play_local_requested（固定档案 UUID + 推荐版本）。
		var played: Array = []
		scene.get("_view").connect("play_local_requested", func(project_id: String, version: String) -> void:
			played.append([project_id, version]))
		(rows[0].get_child(1) as Button).pressed.emit()
		await process_frame
		_expect(played.size() == 1 and String(played[0][0]) == PID and String(played[0][1]) == "1",
			"固定档案游玩按钮发出本机游玩请求（pid+推荐版本），实际 %s" % str(played))
	# 首次启动没有写死本地地址：地址栏保持默认远程 URL。
	_expect(_address(scene) == LocalSyncScript.DEFAULT_BASE_URL,
		"启动加载本机目录不覆盖默认远程地址")
	await _free_scene(scene)


# ============================================================
# ② 已保存自定义远程地址
# ============================================================

func _test_saved_custom_remote() -> void:
	var prefs := TMP.path_join("prefs_remote.cfg")
	_write_prefs(prefs, {"catalog": CUSTOM_REMOTE})
	OS.set_environment(LocalSyncScript.SYNC_ROOT_ENV, _root_default)
	var scene := _build_scene(prefs)
	await process_frame
	_expect(_address(scene) == CUSTOM_REMOTE, "已保存自定义远程地址不被覆盖")
	var rows := _local_rows(scene)
	_expect(rows.size() == 2 and String(rows[0].get_child(0).text).contains("内置战棋内容"),
		"自定义远程地址下本机目录照常接通且固定档案置顶")
	# 启动未自动拉远程目录：若干帧后服务器目录区仍是占位、界面非忙。
	for i in 8:
		await process_frame
	_expect(_catalog_placeholder(scene).contains("没有可下载的版本"),
		"已保存远程地址启动不自动拉目录（占位仍在）：%s" % _catalog_placeholder(scene))
	_expect(_refresh_enabled(scene), "无自动拉取则界面保持可交互")
	_expect(_prefs_value(prefs, "catalog", "url") == CUSTOM_REMOTE,
		"启动接通本地目录不写偏好（磁盘 catalog/url 原样）")
	_expect(_local_rows(scene).size() == 2, "帧推进后本地区不漂移")
	await _free_scene(scene)


# ============================================================
# ③ 已保存本地地址
# ============================================================

func _test_saved_local_address() -> void:
	var prefs := TMP.path_join("prefs_local_addr.cfg")
	_write_prefs(prefs, {"catalog": _root_default})
	OS.set_environment(LocalSyncScript.SYNC_ROOT_ENV, "")
	var scene := _build_scene(prefs)
	await process_frame
	_expect(_address(scene) == _root_default, "已保存本地地址回填地址栏")
	var rows := _local_rows(scene)
	_expect(rows.size() == 2 and String(rows[0].get_child(0).text).contains("内置战棋内容"),
		"已保存本地地址启动即恢复本地视图且固定档案置顶")
	_expect(_status(scene).contains("本地同步目录"), "恢复本地视图提示同步根：%s" % _status(scene))
	_expect(_prefs_value(prefs, "local", "root") == _root_default,
		"恢复的本地地址作为 local/root 落盘（后续启动静默接通同一目录）")
	await _free_scene(scene)


# ============================================================
# ④ 无本地数据
# ============================================================

func _test_no_local_data() -> void:
	var prefs := TMP.path_join("prefs_none.cfg")
	_write_prefs(prefs, {"catalog": CUSTOM_REMOTE})
	OS.set_environment(LocalSyncScript.SYNC_ROOT_ENV, TMP.path_join("no_such_root"))
	var scene := _build_scene(prefs)
	await process_frame
	await process_frame
	_expect(_local_placeholder(scene).contains("没有已发布的档案"),
		"无本地数据时本地区保留占位：%s" % _local_placeholder(scene))
	_expect(_status(scene).is_empty(), "无本地数据是常态：启动不弹错误（status 空）")
	_expect(_address(scene) == CUSTOM_REMOTE, "无本地数据不影响自定义远程地址")
	_expect(_refresh_enabled(scene), "无本地数据界面保持可交互")
	await _free_scene(scene)


# ============================================================
# ⑤ local/root 优先级：上次显式同步目录 > 环境变量默认根
# ============================================================

func _test_saved_local_root_priority() -> void:
	var prefs := TMP.path_join("prefs_local_root.cfg")
	_write_prefs(prefs, {"catalog": CUSTOM_REMOTE, "local_root": _root_default})
	OS.set_environment(LocalSyncScript.SYNC_ROOT_ENV, _root_env_only)
	var scene := _build_scene(prefs)
	await process_frame
	var rows := _local_rows(scene)
	_expect(rows.size() == 2, "local/root 存在时按该根列出（固定 + 另一），实际 %d" % rows.size())
	if not rows.is_empty():
		_expect(String(rows[0].get_child(0).text).contains("内置战棋内容"),
			"取 local/root 根（含固定档案），不是环境默认根（只有环境默认档案）")
		var local_panel := scene.get("_view").get("_local_panel") as PixelPanel
		_expect(local_panel.description == _root_default, "分区来源标注 local/root 目录")
	await _free_scene(scene)


func _test_projects_view_layout() -> void:
	var viewport := SubViewport.new()
	viewport.size = Vector2i(1024, 640)
	root.add_child(viewport)
	var view := (load("res://scripts/scenes/studio_projects_view.gd") as Script).new() as Control
	view.package_requested.connect(func(_path: String) -> void: pass)
	view.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	viewport.add_child(view)
	var refresh := view.get("_refresh") as PixelButton
	var cancel := view.get("_cancel") as PixelButton
	var address := view.get("_address") as PixelLineEdit
	var scroll := view.find_children("*", "ScrollContainer", true, false)[0] as PixelScroll
	var projects: Array[Dictionary] = []
	for i in 30:
		projects.append({"id": str(i), "name": "VeryLongProjectName".repeat(16), "recommendedVersion": "1"})
	view.show_catalog(projects)
	var played: Array = []
	view.connect("play_local_requested", func(project_id: String, version: String) -> void:
		played.append([project_id, version]))
	view.show_local([{
		"id": PID,
		"name": "内置战棋内容",
		"playVersion": "live",
		"recommendedVersion": "1",
	}], "/studio")
	var local_rows: Array = view.get("_local").get_children()
	_expect(local_rows.size() == 2, "实时与已发布战役分别保留游玩入口，实际 %d" % local_rows.size())
	if local_rows.size() == 2:
		_expect((local_rows[0].get_child(1) as Button).text == "游玩实时战役"
			and (local_rows[1].get_child(1) as Button).text == "游玩已发布战役",
			"本地战役入口标明实时与已发布版本")
		(local_rows[0].get_child(1) as Button).pressed.emit()
		(local_rows[1].get_child(1) as Button).pressed.emit()
		_expect(played == [[PID, "live"], [PID, "1"]],
			"实时和已发布入口分别使用各自的版本存档范围，实际 %s" % str(played))
	view.set_address("/studio/" + "long-segment/".repeat(64))
	view.set_status("正在读取目录…")
	_expect(viewport.gui_get_focus_owner() == view.get("_back"), "打开项目页时返回按钮获得焦点")
	refresh.grab_focus()
	view.set_busy(true)
	_expect(viewport.gui_get_focus_owner() == cancel, "忙碌时焦点转到取消按钮")
	for display_size: Vector2i in [Vector2i(1024, 640), Vector2i(1280, 800), Vector2i(1920, 1080)]:
		viewport.size = display_size
		await process_frame
		await process_frame
		var bounds := Rect2(Vector2.ZERO, Vector2(display_size))
		_expect(bounds.encloses(address.get_global_rect()) and bounds.encloses(cancel.get_global_rect()),
			"%s: 长地址和忙碌操作仍在可视区域内" % display_size)
		_expect(scroll.size.y > 0.0 and bounds.encloses(scroll.get_global_rect())
			and scroll.get_v_scroll_bar().visible and not scroll.get_h_scroll_bar().visible,
			"%s: 大量项目只在独立列表内纵向滚动" % display_size)
	view.set_busy(false)
	_expect(viewport.gui_get_focus_owner() == refresh, "忙碌结束后焦点返回读取目录按钮")
	await _free_scene(viewport)


# ============================================================
# ⑥ 战场热更新开关（P2 工作室侧：偏好门控）
# ============================================================

func _test_hot_reload_toggle() -> void:
	var prefs := TMP.path_join("prefs_hot_reload.cfg")
	OS.set_environment(LocalSyncScript.SYNC_ROOT_ENV, _root_default)
	var scene := _build_scene(prefs)
	await process_frame
	var view: Node = scene.get("_view")
	var checkbox := view.get("_hot_reload") as PixelCheckButton
	var hint := view.get("_hot_reload_hint") as Label
	_expect(checkbox != null and hint != null, "目录面板提供战场热更新开关与说明")
	if checkbox == null:
		await _free_scene(scene)
		return
	_expect(not checkbox.button_pressed, "偏好默认关闭：开关未勾选")
	_expect(_prefs_value(prefs, "development", "battle_hot_reload").is_empty(),
		"启动只读不写：未动开关不落盘偏好")
	_expect(not hint.text.is_empty(), "开关带范围说明文案")
	# 勾选 → 视图信号 → 偏好落盘 true → 状态回显。
	var requested: Array = []
	view.connect("hot_reload_toggled", func(on: bool) -> void: requested.append(on))
	checkbox.set_pressed_no_signal(true)
	checkbox.toggled.emit(true)
	await process_frame
	_expect(requested == [true], "勾选切换发出 hot_reload_toggled(true)")
	_expect(_prefs_flag(prefs), "勾选后偏好落盘 [development] battle_hot_reload=true")
	_expect(checkbox.button_pressed, "勾选状态回显")
	# 取消勾选 → 偏好回写 false。
	checkbox.set_pressed_no_signal(false)
	checkbox.toggled.emit(false)
	await process_frame
	_expect(not _prefs_flag(prefs), "取消勾选后偏好回写 false")
	await _free_scene(scene)


func _prefs_flag(path: String) -> bool:
	var config := ConfigFile.new()
	if config.load(path) != OK:
		return false
	return bool(config.get_value("development", "battle_hot_reload", false))
