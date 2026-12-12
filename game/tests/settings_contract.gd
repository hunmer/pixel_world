## tests/settings_contract.gd — Settings 持久化契约 + Bgm 不双播契约。
## 覆盖发布清单第 18 项「声音和设置」的可自动化部分：
##   1) user://settings.cfg 缺省/损坏 → 默认值不崩溃；
##   2) 文件级与 API 级宽容（音量 clamp 0-100、非数字音量、非法/非字符串难度回 normal）；
##   3) save → 新实例 _load 往返（难度×2/沉浸演出/全屏/音量×3）；
##   4) set_volume 后 AudioServer Music/Effects/System 三总线 volume_db 实际变化（0 音量静音）；
##   5) reset_defaults 回默认并落盘；
##   6) Bgm 不双播：project.godot 唯一常驻 autoload + Music 总线常驻播放器唯一 +
##      yield_to_world 暂停 / world_audio 退出恢复 / 双世界嵌套不提前恢复（不依赖默认曲目存在）。
## 隔离：PATH 是 const 无法重定向，本契约先按字节备份真实 user://settings.cfg，
## 删除后进入测试域，结束前原样恢复（原本不存在则保持不存在），测试值绝不落留用户设置。
## headless 运行：
##   godot --headless --path . --script res://tests/settings_contract.gd
extends SceneTree

const SETTINGS_SCRIPT_PATH := "res://scripts/settings.gd"
const SETTINGS_PATH := "user://settings.cfg"
const VOLUME_KEYS := ["music_volume", "effects_volume", "system_volume"]
const VOLUME_BUSES := {"music_volume": &"Music", "effects_volume": &"Effects", "system_volume": &"System"}

var failures := 0
var _settings_script: Script
var _backup_exists := false
var _backup_bytes := PackedByteArray()


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	if condition:
		print("  ok: %s" % message)
	else:
		failures += 1
		printerr("  FAIL: %s" % message)


func _new_settings() -> Node:
	# 运行期 load：--script 自定义主循环编译期早于 autoload 登记，避免编译期耦合。
	if _settings_script == null:
		_settings_script = load(SETTINGS_SCRIPT_PATH)
	var instance: Node = _settings_script.new()
	return instance


func _remove_settings_file() -> void:
	if FileAccess.file_exists(SETTINGS_PATH):
		DirAccess.remove_absolute(SETTINGS_PATH)


func _run() -> void:
	_backup_user_settings()
	_test_startup_bus_application()
	_test_defaults_on_missing_file()
	_test_corrupted_file()
	_test_file_value_tolerance()
	_test_roundtrip()
	_test_api_tolerance()
	_test_reset_defaults()
	_test_set_volume_bus_application()
	_test_bgm_single_player()
	_restore_user_settings()
	_finish()


# ---------------------------------------------------------------------------
# user://settings.cfg 备份 / 恢复（字节级）
# ---------------------------------------------------------------------------

func _backup_user_settings() -> void:
	print("settings_contract: 备份真实 user://settings.cfg")
	_backup_exists = FileAccess.file_exists(SETTINGS_PATH)
	if _backup_exists:
		_backup_bytes = FileAccess.get_file_as_bytes(SETTINGS_PATH)
		DirAccess.remove_absolute(SETTINGS_PATH)
	_expect(not FileAccess.file_exists(SETTINGS_PATH), "备份后 settings.cfg 已移除（测试域隔离）")


func _restore_user_settings() -> void:
	print("settings_contract: 恢复真实 user://settings.cfg")
	if FileAccess.file_exists(SETTINGS_PATH):
		DirAccess.remove_absolute(SETTINGS_PATH)
	if _backup_exists:
		var file := FileAccess.open(SETTINGS_PATH, FileAccess.WRITE)
		file.store_buffer(_backup_bytes)
		file.close()
		_expect(FileAccess.get_file_as_bytes(SETTINGS_PATH) == _backup_bytes,
			"恢复后 settings.cfg 与备份字节一致")
	else:
		_expect(not FileAccess.file_exists(SETTINGS_PATH),
			"原本无 settings.cfg → 保持不存在")


# ---------------------------------------------------------------------------
# 启动即应用：autoload _ready 加载后总线 dB 与 get_volume 一致（只读，须最先跑）
# ---------------------------------------------------------------------------

func _test_startup_bus_application() -> void:
	print("settings_contract: 启动即应用总线音量")
	var settings := root.get_node_or_null("/root/Settings")
	_expect(settings != null, "Settings autoload 已注册")
	if settings == null:
		return
	for key in VOLUME_KEYS:
		var bus_index: int = AudioServer.get_bus_index(VOLUME_BUSES[key])
		if bus_index < 0:
			_expect(false, "总线存在: %s" % String(VOLUME_BUSES[key]))
			continue
		var expected_db: float = linear_to_db(maxf(0.001, settings.call("get_volume", key) / 100.0))
		_expect(is_equal_approx(AudioServer.get_bus_volume_db(bus_index), expected_db),
			"autoload 启动即应用总线音量: %s" % key)


# ---------------------------------------------------------------------------
# 缺省文件 → 默认值
# ---------------------------------------------------------------------------

func _test_defaults_on_missing_file() -> void:
	print("settings_contract: 缺省文件 → 默认值")
	_remove_settings_file()
	var fresh := _new_settings()
	fresh.call("_load")
	_expect(fresh.get("enemy_ai_difficulty") == "normal", "缺省敌方难度 normal")
	_expect(fresh.get("host_ai_difficulty") == "normal", "缺省托管难度 normal")
	_expect(fresh.get("battle_immersive_presentation") == false, "缺省沉浸演出关闭")
	_expect(fresh.get("fullscreen") == false, "缺省窗口模式")
	for key in VOLUME_KEYS:
		_expect(fresh.call("get_volume", key) == 100, "缺省音量 100: %s" % key)
	fresh.free()


# ---------------------------------------------------------------------------
# 损坏文件 → 默认值不崩溃
# ---------------------------------------------------------------------------

func _test_corrupted_file() -> void:
	print("settings_contract: 损坏文件 → 默认值不崩溃")
	var file := FileAccess.open(SETTINGS_PATH, FileAccess.WRITE)
	file.store_string("[broken")
	file.close()
	var fresh := _new_settings()
	fresh.call("_load")
	_expect(fresh.get("enemy_ai_difficulty") == "normal", "损坏文件敌方难度回 normal")
	_expect(fresh.get("host_ai_difficulty") == "normal", "损坏文件托管难度回 normal")
	_expect(fresh.get("battle_immersive_presentation") == false, "损坏文件沉浸演出关闭")
	_expect(fresh.get("fullscreen") == false, "损坏文件窗口模式")
	for key in VOLUME_KEYS:
		_expect(fresh.call("get_volume", key) == 100, "损坏文件音量回 100: %s" % key)
	fresh.free()


# ---------------------------------------------------------------------------
# 文件值宽容：clamp / 非数字 / 非法难度
# ---------------------------------------------------------------------------

func _test_file_value_tolerance() -> void:
	print("settings_contract: 文件值宽容（clamp/非数字/非法难度）")
	var cfg := ConfigFile.new()
	cfg.set_value("audio", "music_volume", -5)
	cfg.set_value("audio", "effects_volume", 250)
	cfg.set_value("audio", "system_volume", "loud")
	cfg.set_value("battle", "enemy_ai_difficulty", "impossible")
	cfg.set_value("battle", "host_ai_difficulty", 7)
	cfg.set_value("battle", "immersive_presentation", true)
	cfg.set_value("display", "fullscreen", true)
	cfg.save(SETTINGS_PATH)
	var fresh := _new_settings()
	fresh.call("_load")
	_expect(fresh.call("get_volume", "music_volume") == 0, "负数音量钳到 0")
	_expect(fresh.call("get_volume", "effects_volume") == 100, "超 100 音量钳到 100")
	_expect(fresh.call("get_volume", "system_volume") == 100, "非数字音量回默认 100")
	_expect(fresh.get("enemy_ai_difficulty") == "normal", "非法难度字符串回 normal")
	_expect(fresh.get("host_ai_difficulty") == "normal", "非字符串难度回 normal")
	_expect(fresh.get("battle_immersive_presentation") == true, "沉浸演出 bool 保持")
	_expect(fresh.get("fullscreen") == true, "fullscreen bool 保持")
	fresh.free()
	# 浮点音量截断为整数
	var cfg_float := ConfigFile.new()
	cfg_float.set_value("audio", "music_volume", 55.7)
	cfg_float.save(SETTINGS_PATH)
	var fresh_float := _new_settings()
	fresh_float.call("_load")
	_expect(fresh_float.call("get_volume", "music_volume") == 55, "浮点音量截断为 55")
	fresh_float.free()


# ---------------------------------------------------------------------------
# save → 新实例 _load 往返
# ---------------------------------------------------------------------------

func _test_roundtrip() -> void:
	print("settings_contract: save → 新实例加载往返")
	_remove_settings_file()
	var writer := _new_settings()
	writer.set("enemy_ai_difficulty", "hard")
	writer.set("host_ai_difficulty", "nightmare")
	writer.set("battle_immersive_presentation", true)
	writer.set("fullscreen", true)
	writer.call("set_volume", "music_volume", 37)
	writer.call("set_volume", "effects_volume", 0)
	writer.call("set_volume", "system_volume", 100)
	writer.call("save")
	var cfg := ConfigFile.new()
	_expect(cfg.load(SETTINGS_PATH) == OK, "save 生成可解析 settings.cfg")
	_expect(cfg.get_value("battle", "enemy_ai_difficulty") == "hard", "文件内敌方难度 hard")
	_expect(cfg.get_value("battle", "host_ai_difficulty") == "nightmare", "文件内托管难度 nightmare")
	_expect(cfg.get_value("battle", "immersive_presentation") == true, "文件内沉浸演出 true")
	_expect(cfg.get_value("audio", "music_volume") == 37, "文件内 music_volume 37")
	_expect(cfg.get_value("audio", "effects_volume") == 0, "文件内 effects_volume 0")
	_expect(cfg.get_value("display", "fullscreen") == true, "文件内 fullscreen true")
	var loader := _new_settings()
	loader.call("_load")
	_expect(loader.get("enemy_ai_difficulty") == "hard", "往返敌方难度 hard")
	_expect(loader.get("host_ai_difficulty") == "nightmare", "往返托管难度 nightmare")
	_expect(loader.get("battle_immersive_presentation") == true, "往返沉浸演出 true")
	_expect(loader.get("fullscreen") == true, "往返全屏 true")
	_expect(loader.call("get_volume", "music_volume") == 37, "往返 music_volume 37")
	_expect(loader.call("get_volume", "effects_volume") == 0, "往返 effects_volume 0")
	_expect(loader.call("get_volume", "system_volume") == 100, "往返 system_volume 100")
	writer.free()
	loader.free()


# ---------------------------------------------------------------------------
# API 宽容：非法难度 / 未知键 / 超界音量
# ---------------------------------------------------------------------------

func _test_api_tolerance() -> void:
	print("settings_contract: API 宽容（非法难度/未知键/超界音量）")
	_remove_settings_file()
	var instance := _new_settings()
	instance.set("enemy_ai_difficulty", "hard")
	instance.call("set_ai_difficulty", "enemy", "impossible")
	_expect(instance.get("enemy_ai_difficulty") == "hard", "非法难度被忽略不落盘")
	instance.call("set_ai_difficulty", "enemy", "nightmare")
	_expect(instance.get("enemy_ai_difficulty") == "nightmare", "合法难度更新")
	instance.call("set_ai_difficulty", "cat", "hard")
	_expect(instance.get("enemy_ai_difficulty") == "nightmare"
		and instance.get("host_ai_difficulty") == "normal", "未知 kind 忽略")
	instance.call("set_volume", "music_volume", -20)
	_expect(instance.call("get_volume", "music_volume") == 0, "set_volume 负数钳 0")
	instance.call("set_volume", "effects_volume", 250)
	_expect(instance.call("get_volume", "effects_volume") == 100, "set_volume 超 100 钳 100")
	var system_before: int = instance.call("get_volume", "system_volume")
	instance.call("set_volume", "unknown_volume_key", 42)
	_expect(instance.call("get_volume", "system_volume") == system_before, "未知音量键忽略")
	var cfg := ConfigFile.new()
	_expect(cfg.load(SETTINGS_PATH) == OK, "API 修改已持久化")
	_expect(cfg.get_value("audio", "music_volume", -1) == 0, "钳制后的音量已落盘")
	instance.free()


# ---------------------------------------------------------------------------
# reset_defaults
# ---------------------------------------------------------------------------

func _test_reset_defaults() -> void:
	print("settings_contract: reset_defaults")
	var instance := _new_settings()
	instance.set("enemy_ai_difficulty", "hard")
	instance.set("host_ai_difficulty", "nightmare")
	instance.set("battle_immersive_presentation", true)
	instance.set("fullscreen", true)
	instance.call("set_volume", "music_volume", 12)
	instance.call("reset_defaults")
	_expect(instance.get("enemy_ai_difficulty") == "normal", "重置敌方难度")
	_expect(instance.get("host_ai_difficulty") == "normal", "重置托管难度")
	_expect(instance.get("battle_immersive_presentation") == false, "重置沉浸演出")
	_expect(instance.get("fullscreen") == false, "重置窗口模式")
	for key in VOLUME_KEYS:
		_expect(instance.call("get_volume", key) == 100, "重置音量 100: %s" % key)
	var loader := _new_settings()
	loader.call("_load")
	_expect(loader.get("enemy_ai_difficulty") == "normal", "重置落盘后难度 normal")
	_expect(loader.call("get_volume", "music_volume") == 100, "重置落盘后音量 100")
	instance.free()
	loader.free()


# ---------------------------------------------------------------------------
# set_volume → AudioServer 三总线 volume_db / mute
# ---------------------------------------------------------------------------

func _test_set_volume_bus_application() -> void:
	print("settings_contract: set_volume → AudioServer 总线应用")
	var settings := root.get_node_or_null("/root/Settings")
	if settings == null:
		_expect(false, "Settings autoload 已注册")
		return
	for key in VOLUME_KEYS:
		var bus_index: int = AudioServer.get_bus_index(VOLUME_BUSES[key])
		if bus_index < 0:
			_expect(false, "总线存在: %s" % String(VOLUME_BUSES[key]))
			continue
		var current: int = settings.call("get_volume", key)
		var target: int = 37 if current != 37 else 63
		var before_db: float = AudioServer.get_bus_volume_db(bus_index)
		settings.call("set_volume", key, target)
		var after_db: float = AudioServer.get_bus_volume_db(bus_index)
		_expect(not is_equal_approx(after_db, before_db),
			"set_volume 后总线 dB 实际变化: %s" % key)
		var expected_db: float = linear_to_db(maxf(0.001, target / 100.0))
		_expect(is_equal_approx(after_db, expected_db),
			"总线 dB = linear_to_db(volume/100): %s" % key)
		_expect(not AudioServer.is_bus_mute(bus_index), "音量 > 0 不静音: %s" % key)
	# 零音量 → 静音 + 线性钳 0.001
	for key in VOLUME_KEYS:
		var bus_index: int = AudioServer.get_bus_index(VOLUME_BUSES[key])
		if bus_index < 0:
			continue
		settings.call("set_volume", key, 0)
		_expect(AudioServer.is_bus_mute(bus_index), "音量 0 静音: %s" % key)
		_expect(is_equal_approx(AudioServer.get_bus_volume_db(bus_index), linear_to_db(0.001)),
			"音量 0 线性钳 0.001: %s" % key)
	# 收尾恢复非零，避免静音残留（进程即将退出，仅保持整洁）
	for key in VOLUME_KEYS:
		settings.call("set_volume", key, 100)


# ---------------------------------------------------------------------------
# Bgm 不双播：常驻单播放器 + yield_to_world 暂停/恢复
# ---------------------------------------------------------------------------

func _test_bgm_single_player() -> void:
	print("settings_contract: Bgm 不双播（常驻单播放器 + 暂停/恢复）")
	# 1) 声明层：project.godot 把 game_bgm.gd 注册为常驻 autoload
	var project_text := FileAccess.get_file_as_string("res://project.godot")
	_expect(project_text.contains('Bgm="*res://scripts/audio/game_bgm.gd"'),
		"project.godot 声明 Bgm=game_bgm.gd 常驻 autoload")
	_expect(project_text.contains('Settings="*res://scripts/settings.gd"'),
		"project.godot 声明 Settings=settings.gd autoload")
	# 2) 运行层：Bgm 存在、挂 Music 总线、常进程
	var bgm := root.get_node_or_null("/root/Bgm")
	_expect(bgm != null, "Bgm autoload 已注册")
	if bgm == null:
		return
	_expect(bgm is AudioStreamPlayer, "Bgm 是 AudioStreamPlayer（常驻单播放器设计）")
	_expect(bgm.get("bus") == &"Music", "Bgm 挂 Music 总线")
	_expect(bgm.get("process_mode") == Node.PROCESS_MODE_ALWAYS, "Bgm 常进程（暂停菜单下持续）")
	# 3) 唯一性：root 直属子节点（autoload 层）中挂 Music 总线的播放器只有 Bgm
	var music_players: Array = []
	for child in root.get_children():
		if child is AudioStreamPlayer and child.get("bus") == &"Music":
			music_players.append(child)
	_expect(music_players.size() == 1 and music_players[0] == bgm,
		"Music 总线常驻播放器唯一（切场景不双播防线）")
	# 4) yield_to_world 暂停 / world_audio 退出恢复（不依赖默认曲目存在）
	_expect(bgm.get("_active_worlds") == 0, "初始无挂起世界")
	var world := Node.new()
	root.add_child(world)
	bgm.call("yield_to_world", world)
	_expect(bgm.get("stream_paused") == true, "yield_to_world 后 BGM 暂停")
	_expect(bgm.get("_active_worlds") == 1, "挂起世界计数 1")
	world.free()
	_expect(bgm.get("stream_paused") == false, "world_audio 退出后 BGM 恢复")
	_expect(bgm.get("_active_worlds") == 0, "挂起世界计数归零")
	# 5) 双世界嵌套：第一个退出仍暂停，最后一个退出才恢复
	var world_a := Node.new()
	var world_b := Node.new()
	root.add_child(world_a)
	root.add_child(world_b)
	bgm.call("yield_to_world", world_a)
	bgm.call("yield_to_world", world_b)
	_expect(bgm.get("stream_paused") == true, "双世界挂起暂停")
	world_a.free()
	_expect(bgm.get("stream_paused") == true, "剩余世界时保持暂停（不提前恢复）")
	world_b.free()
	_expect(bgm.get("stream_paused") == false, "最后一个世界退出后恢复")
	_expect(bgm.get("_active_worlds") == 0, "挂起世界计数归零（嵌套）")


func _finish() -> void:
	if failures == 0:
		print("settings_contract: ALL PASS")
	else:
		printerr("settings_contract: %d FAILURES" % failures)
	quit(1 if failures > 0 else 0)
