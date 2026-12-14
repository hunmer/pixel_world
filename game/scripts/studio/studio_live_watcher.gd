## studio_live_watcher.gd — 战场草稿热更新 P2：本地 live 清单代次监听器（宿主门面）。
## 通用监听管线（轮询 / 稳定窗 / 后台任务 / 指数退避 / 健康信号 / 会话作废）在
## SDK：addons/game_content_sdk/development/manifest_watcher.gd（零业务依赖，
## 可子类复用于任意清单监听）。本类注入战棋策略：
##   - 运行环境与偏好开关（user://studio_projects.cfg 的 [development]
##     battle_hot_reload；导出模板一律关闭，偏好强制开启也无效）
##   - 来源校验：仅本地同步的实时战役（live）监听草稿（_validate_source）
##   - 差异检查回调：默认运行时加载 studio_live_diff.gd（P1），缺失时回退
##     unavailable，便于分阶段联调与复用
##   - 清单路径：SDK providers/local_source 的 live 布局（releases/<pid>/live）
## 交互（弹窗/排队/角标/应用战场）归 battle_hot_reload.gd（P3）；本节点不碰 UI
## 与战场节点。
## 兼容面（签名与信号不变）：changed/health 信号、start(applied)/stop/
## is_watching/pending_tasks/describe、poll_interval/settle_delay/backoff_max/
## check_callable/forced_supported、static supported/preference_enabled/enabled/
## set_enabled/preferences_path、manifest_path_for。
class_name StudioLiveWatcher
extends "res://addons/game_content_sdk/development/manifest_watcher.gd"

const LocalSource := preload("res://addons/game_content_sdk/providers/local_source.gd")

## 差异检查脚本（P1 交付；缺失时回退 unavailable，不 preload 以便并行开发联调）。
const DIFF_SCRIPT := "res://scripts/studio/studio_live_diff.gd"
## 偏好文件与键：与 studio_projects.gd 共用 user://studio_projects.cfg。
const PREFERENCES_SECTION := "development"
const PREFERENCES_KEY := "battle_hot_reload"
const DEFAULT_PREFERENCES := "user://studio_projects.cfg"
## 来源版本口径：仅本地同步的 live 版本监听草稿。
const LIVE_VERSION := "live"

## 测试注入的运行环境判定；null = 按当前进程（static supported()）判断。
var forced_supported: Variant = null

## 偏好文件路径（测试与工作室页可重定向到隔离目录）。
static var preferences_path := DEFAULT_PREFERENCES
## 已解析的默认差异检查回调缓存（不含 self，可跨实例复用）。
static var _diff_check_cache := Callable()


## 导出模板（standalone/template 特征）一律不支持；偏好强制开启也无效。
static func supported() -> bool:
	if OS.has_feature("standalone") or OS.has_feature("template"):
		return false
	if not OS.is_debug_build():
		return false
	return OS.has_feature("editor")


## 原始偏好（不做环境过滤）。
static func preference_enabled() -> bool:
	return _pref_value()


## 生效口径：环境支持且偏好开启。
static func enabled() -> bool:
	return supported() and _pref_value()


## 写偏好 [development] battle_hot_reload；导出构建下写入也不生效（见 supported）。
static func set_enabled(value: bool) -> void:
	var config := ConfigFile.new()
	config.load(preferences_path)
	config.set_value(PREFERENCES_SECTION, PREFERENCES_KEY, value)
	var err := config.save(preferences_path)
	if err != OK:
		push_warning("战场热更新偏好保存失败（%s，错误码 %d）。" % [preferences_path, err])


static func _pref_value() -> bool:
	var config := ConfigFile.new()
	if config.load(preferences_path) != OK:
		return false
	return bool(config.get_value(PREFERENCES_SECTION, PREFERENCES_KEY, false))


## live 清单路径：<数据根>/releases/<project_id>/live/manifest.json。
static func manifest_path_for(applied: Dictionary) -> String:
	var root := String(applied.get("root", ""))
	if root.is_empty():
		return ""
	return LocalSource.live_manifest_path(root, String(applied.get("project_id", "")))


## 开始监听（幂等：内部先 stop）。applied 为 CampaignSession.studio_live_source()
## 返回的本地 live 来源（含 root/project_id/version/manifest 等）。
## 返回 {ok: bool, error: String}；ok=false 时 error 说明原因且不产生任何信号。
## 启动后立即检查一次：清单与已应用内容一致时 Diff 返回 none（基线确认），
## 不一致（开启前保存过的草稿）立即提示。
func start(applied: Dictionary) -> Dictionary:
	stop()
	if not is_inside_tree():
		return {"ok": false, "error": "监听器未挂载到场景树，无法轮询。"}
	if not _environment_supported():
		return {"ok": false, "error": "当前运行环境不支持战场热更新（仅调试运行启用；导出模板一律关闭，偏好强制开启也无效）。"}
	if not _pref_value():
		return {"ok": false, "error": "战场热更新未在偏好中开启（%s 的 [%s] %s）。" % [preferences_path, PREFERENCES_SECTION, PREFERENCES_KEY]}
	var reason := _validate_source(applied)
	if not reason.is_empty():
		return {"ok": false, "error": reason}
	context = applied.duplicate(true)
	return begin(manifest_path_for(applied))


## 差异检查回调解析：注入优先 → 静态缓存 → 运行时加载 studio_live_diff.gd；
## 缺失时缓存 unavailable 回退闭包。
func _resolve_check() -> Callable:
	if check_callable.is_valid():
		return check_callable
	if _diff_check_cache.is_valid():
		return _diff_check_cache
	var script: Variant = load(DIFF_SCRIPT)
	if script != null and script.has_method("check"):
		var loaded: GDScript = script
		var resolve := func(applied: Dictionary) -> Dictionary:
			return loaded.check(applied)
		_diff_check_cache = resolve
	else:
		_diff_check_cache = func(_applied: Dictionary) -> Dictionary:
			return _diff_missing()
	return _diff_check_cache


## 差异检查不可用时的负载（覆写 SDK 通用文案为战棋口径）。
func _missing_result() -> Dictionary:
	return _diff_missing()


static func _diff_missing() -> Dictionary:
	return {
		"status": "unavailable",
		"reason": "差异检查模块未加载（studio_live_diff.gd）。",
		"fingerprint": "",
		"installed": {},
		"chapter": {},
	}


func _environment_supported() -> bool:
	# 测试只能收紧运行条件，不能让导出模板获得监听能力。
	return supported() and (forced_supported == null or bool(forced_supported))


func _validate_source(applied: Dictionary) -> String:
	if applied.is_empty():
		return "未加载本地实时战役，无监听来源。"
	if not bool(applied.get("ok", false)):
		return "来源安装失败，不监听。"
	var root := String(applied.get("root", ""))
	if root.is_empty():
		return "来源缺少数据根（root），无法定位 live 清单。"
	if not DirAccess.dir_exists_absolute(root):
		return "来源数据根不存在：%s" % root
	if String(applied.get("version", "")) != LIVE_VERSION:
		return "仅本地同步的实时战役（live）支持草稿监听；数字发布版、HTTP 安装与离线 ZIP 不监听。"
	if String(applied.get("project_id", "")).is_empty():
		return "来源缺少档案 ID（project_id），无法定位 live 清单。"
	if not applied.get("manifest") is Dictionary:
		return "来源缺少已加载清单（manifest），无法比对基线。"
	return ""
