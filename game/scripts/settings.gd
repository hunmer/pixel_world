## settings.gd — 全局用户偏好（autoload 单例）
##
## 用 ConfigFile 持久化到 user://settings.cfg，下次启动自动加载。
## 保存战斗演出、AI 难度、音量与显示模式。
## 难度校验用内联名单而非 preload AIDifficulty：autoload 尽量少依赖，且
## 非法值统一宽容回 "normal"。

extends Node

const PATH := "user://settings.cfg"
const PREVIEW_PATH := "user://studio_preview_window.cfg"
const SECTION_BATTLE := "battle"
const SECTION_AUDIO := "audio"
const SECTION_DISPLAY := "display"
const VOLUME_BUSES := {"music_volume": &"Music", "effects_volume": &"Effects", "system_volume": &"System"}
const KEY_ENEMY_AI_DIFFICULTY := "enemy_ai_difficulty"
const KEY_HOST_AI_DIFFICULTY := "host_ai_difficulty"
const KEY_IMMERSIVE_PRESENTATION := "immersive_presentation"

## 合法难度名单（与 scripts/systems/ai_difficulty.gd 的 VALID 保持一致）
const AI_DIFFICULTY_VALID: Array = ["novice", "normal", "hard", "nightmare"]


## 敌方 AI 难度档（novice/normal/hard/nightmare，缺省 normal=历史行为）
var enemy_ai_difficulty: String = "normal"
## 玩家托管 AI 难度档（同上）
var host_ai_difficulty: String = "normal"
## 沉浸式交战镜头：默认关闭，保留原战术推近；战斗中也可切换。
var battle_immersive_presentation: bool = false


var fullscreen := false
var _volumes := {}


func _ready() -> void:
	_load()
	for key: String in VOLUME_BUSES:
		_apply_volume(key)
	if CmdArgs.has_flag("studio-map-preview") or CmdArgs.has_flag("story-flow-preview"):
		if DisplayServer.get_name() != "headless":
			var window := get_window()
			var usable := DisplayServer.screen_get_usable_rect(window.current_screen)
			_restore_preview_window(window, usable, PREVIEW_PATH)
			tree_exiting.connect(_save_preview_window.bind(window, PREVIEW_PATH))
	else:
		_apply_display()


## 网页测试独立于正式游戏的全屏偏好，换屏后限制在可用区域内。
func _restore_preview_window(window: Window, usable: Rect2i, path: String) -> void:
	var cfg := ConfigFile.new()
	if cfg.load(path) != OK:
		return
	var saved: Variant = cfg.get_value(SECTION_DISPLAY, "size", null)
	if saved is Vector2i and saved.x > 0 and saved.y > 0 and usable.has_area():
		window.size = saved.min(usable.size)
		window.position = usable.get_center() - window.size / 2
	if cfg.get_value(SECTION_DISPLAY, "maximized", false) == true:
		window.mode = Window.MODE_MAXIMIZED


func _save_preview_window(window: Window, path: String) -> void:
	if window.mode not in [Window.MODE_WINDOWED, Window.MODE_MAXIMIZED]:
		return
	var cfg := ConfigFile.new()
	if window.mode == Window.MODE_WINDOWED:
		cfg.set_value(SECTION_DISPLAY, "size", window.size)
	else:
		cfg.load(path)
	cfg.set_value(SECTION_DISPLAY, "maximized", window.mode == Window.MODE_MAXIMIZED)
	if cfg.save(path) != OK:
		push_warning("无法保存网页测试窗口大小")


func _load() -> void:
	var cfg := ConfigFile.new()
	var err := cfg.load(PATH)
	if err != OK:
		return  # 文件不存在或解析失败，用默认值
	for key: String in VOLUME_BUSES:
		var value: Variant = cfg.get_value(SECTION_AUDIO, key, 100)
		if value is int or value is float:
			_volumes[key] = clampi(int(value), 0, 100)
	fullscreen = bool(cfg.get_value(SECTION_DISPLAY, "fullscreen", false))
	enemy_ai_difficulty = _clamp_difficulty(cfg.get_value(SECTION_BATTLE, KEY_ENEMY_AI_DIFFICULTY, "normal"))
	host_ai_difficulty = _clamp_difficulty(cfg.get_value(SECTION_BATTLE, KEY_HOST_AI_DIFFICULTY, "normal"))
	battle_immersive_presentation = bool(cfg.get_value(SECTION_BATTLE, KEY_IMMERSIVE_PRESENTATION, false))


func save() -> void:
	var cfg := ConfigFile.new()
	cfg.set_value(SECTION_BATTLE, KEY_ENEMY_AI_DIFFICULTY, enemy_ai_difficulty)
	cfg.set_value(SECTION_BATTLE, KEY_HOST_AI_DIFFICULTY, host_ai_difficulty)
	cfg.set_value(SECTION_BATTLE, KEY_IMMERSIVE_PRESENTATION, battle_immersive_presentation)
	for key: String in VOLUME_BUSES:
		cfg.set_value(SECTION_AUDIO, key, get_volume(key))
	cfg.set_value(SECTION_DISPLAY, "fullscreen", fullscreen)
	var err := cfg.save(PATH)
	if err != OK:
		push_warning("[Settings] 保存失败: %s (%d)" % [PATH, err])
	elif is_inside_tree():
		var sfx := get_node_or_null("/root/Sfx")
		if sfx != null:
			sfx.call("play", &"save")


## 非法/缺失/非字符串难度回 "normal"（运行时宽容；声明式 CLI 侧由 loader 严格报错）。
## ConfigFile 可能存出任意类型（数字/bool/数组），先 typeof 防御再转字符串。
func _clamp_difficulty(value) -> String:
	if typeof(value) != TYPE_STRING and typeof(value) != TYPE_STRING_NAME:
		return "normal"
	var s := String(value)
	return s if AI_DIFFICULTY_VALID.has(s) else "normal"


## 设置 AI 难度档并持久化。kind: "enemy"/"host"；非法难度忽略（不改配置）。
func set_ai_difficulty(kind: String, difficulty: String) -> void:
	if not AI_DIFFICULTY_VALID.has(difficulty):
		return
	match kind:
		"enemy":
			if enemy_ai_difficulty == difficulty:
				return
			enemy_ai_difficulty = difficulty
		"host":
			if host_ai_difficulty == difficulty:
				return
			host_ai_difficulty = difficulty
		_:
			return
	save()
	print("[Settings] AI 难度（%s）→ %s" % [kind, difficulty])


## 设置沉浸式交战镜头并持久化；false 会请求正在演出的镜头恢复战术视角。
func set_battle_immersive_presentation(value: bool) -> void:
	if battle_immersive_presentation == value:
		return
	battle_immersive_presentation = value
	save()
	print("[Settings] 沉浸式演出 → %s" % ("开启" if value else "关闭"))


func get_volume(key: String) -> int:
	return int(_volumes.get(key, 100))


func set_volume(key: String, value: int) -> void:
	if not VOLUME_BUSES.has(key) or get_volume(key) == value:
		return
	_volumes[key] = clampi(value, 0, 100)
	_apply_volume(key)
	save()


func _apply_volume(key: String) -> void:
	var bus := AudioServer.get_bus_index(VOLUME_BUSES[key])
	if bus >= 0:
		var volume := get_volume(key)
		AudioServer.set_bus_volume_linear(bus, maxf(0.001, volume / 100.0))
		AudioServer.set_bus_mute(bus, volume == 0)


func set_fullscreen(value: bool) -> void:
	if fullscreen != value:
		fullscreen = value
		_apply_display()
		save()


func _apply_display() -> void:
	if DisplayServer.get_name() != "headless":
		get_window().mode = Window.MODE_FULLSCREEN if fullscreen else Window.MODE_WINDOWED


func reset_defaults() -> void:
	enemy_ai_difficulty = "normal"
	host_ai_difficulty = "normal"
	battle_immersive_presentation = false
	fullscreen = false
	_volumes.clear()
	for key: String in VOLUME_BUSES:
		_apply_volume(key)
	_apply_display()
	save()
