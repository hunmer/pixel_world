## manifest_watcher.gd — SDK 开发态清单代次监听（零业务依赖）。
## 职责：轮询一个 manifest.json 的字节级 SHA-256 内容指纹（不依赖 mtime/大小，
## 覆盖同秒等长写入）；编辑器连保存等稳定窗合并；读盘/哈希/JSON 校验/差异
## 检查全部在 WorkerThreadPool 后台线程执行，主线程只收结果、发信号；清单临时
## 不可读按指数退避重试并经 health 信号上报，恢复后自动继续；每次后台任务附带
## 会话代号，stop()/重启后旧回调一律丢弃。
## 宿主注入：check_callable（代次确认后调用，(context) -> 任意负载，结果原样经
## changed 发出）与 context（业务快照，后台线程只读）。宿主 start 负责来源/环境/
## 偏好校验后调用 begin(path)。
## 可覆写钩子（普通方法，虚分派）：_resolve_check（差异检查回调解析）、
## _missing_result（差异检查不可用时的负载文案）。
## 本类不引用任何宿主脚本/场景/自动加载（空白项目验收）。
class_name ContentSdkManifestWatcher
extends Node

## 每检测到一个稳定新代次发一次；result 为 check_callable 的返回（宿主差异
## 检查协议，如 status: none|reload|reenter|unavailable）。回退到已应用内容时
## 同样发（status=none），供上层撤销提示。
signal changed(result: Dictionary)

## 只在健康态翻转时发：清单不可读 → (false, 原因)；恢复 → (true, "")。
signal health(healthy: bool, message: String)

const SdkManifestScript := preload("res://addons/game_content_sdk/storage/manifest.gd")

## 轮询间隔（秒）。
var poll_interval := 1.0
## 稳定窗（秒）：编辑器连保存时等 400ms 再合并成一条。
var settle_delay := 0.4
## 退避上限（秒）：1s 起按 2^n 翻倍封顶。
var backoff_max := 8.0
## 差异检查回调：默认运行时解析（宿主可注入模拟实现）。
var check_callable := Callable()
## 业务上下文快照（check_callable 的入参；后台线程只读，勿在监听期间修改）。
var context := {}

var _manifest_path := ""
var _last_seen_sha := ""
var _candidate_sha := ""
var _session := 0
var _task_id := -1
var _slot := {}
var _settle_pending := false
var _failures := 0
var _unhealthy := false
var _active := false
var _poll_timer: Timer
var _settle_timer: Timer


## 开始监听一个清单路径（幂等：内部先 stop）。宿主已完成环境/来源校验并填充
## context 后调用。返回 {ok: bool, error: String}；ok=false 时 error 说明原因
## 且不产生任何信号。启动后立即检查一次：清单与已应用内容一致时差异检查返回
## none（基线确认），不一致（开启前保存过的草稿）立即提示。
func begin(manifest_path: String) -> Dictionary:
	stop()
	if not is_inside_tree():
		return {"ok": false, "error": "监听器未挂载到场景树，无法轮询。"}
	_manifest_path = manifest_path
	_active = true
	_poll_timer.wait_time = poll_interval
	_poll_timer.start()
	_dispatch_read()
	return {"ok": true}


## 停止监听并归零：停双计时器、作废会话（在飞后台任务结果丢弃）、清指纹与退避。
func stop() -> void:
	_session += 1
	_active = false
	_settle_pending = false
	_candidate_sha = ""
	_last_seen_sha = ""
	_failures = 0
	_unhealthy = false
	if _poll_timer != null and is_instance_valid(_poll_timer):
		_poll_timer.stop()
	if _settle_timer != null and is_instance_valid(_settle_timer):
		_settle_timer.stop()
	if _task_id != -1:
		WorkerThreadPool.wait_for_task_completion(_task_id)
		_task_id = -1
	_slot = {}


func is_watching() -> bool:
	return _active


## 在飞后台任务数（关停验收用：应为 0）。
func pending_tasks() -> int:
	return 1 if _task_id != -1 else 0


## 当前内部状态（诊断/测试断言用）。
func describe() -> Dictionary:
	var interval := poll_interval
	if _poll_timer != null and is_instance_valid(_poll_timer):
		interval = _poll_timer.wait_time
	return {
		"watching": _active,
		"path": _manifest_path,
		"last_seen": _last_seen_sha,
		"candidate": _candidate_sha,
		"failures": _failures,
		"poll_interval": interval,
	}


func _ready() -> void:
	# 演出暂停场景树时监听不中断（排队与弹窗策略由宿主决定）。
	process_mode = Node.PROCESS_MODE_ALWAYS
	_poll_timer = Timer.new()
	_poll_timer.one_shot = false
	_poll_timer.timeout.connect(_on_poll)
	add_child(_poll_timer)
	_settle_timer = Timer.new()
	_settle_timer.one_shot = true
	_settle_timer.timeout.connect(_on_settle)
	add_child(_settle_timer)


func _exit_tree() -> void:
	stop()


func _process(_delta: float) -> void:
	if _task_id != -1:
		if WorkerThreadPool.is_task_completed(_task_id):
			WorkerThreadPool.wait_for_task_completion(_task_id)
			_task_id = -1
			var slot: Dictionary = _slot
			_slot = {}
			if _active and int(slot.get("session", -1)) == _session:
				_finish(slot)
	# settle 到点时任务在飞：延后到任务收尾立即派发，稳定窗语义不丢。
	if _task_id == -1 and _active and _settle_pending and not _candidate_sha.is_empty():
		_settle_pending = false
		_dispatch_check()


func _on_poll() -> void:
	if not _active:
		return
	_dispatch_read()


func _on_settle() -> void:
	if not _active:
		return
	if _task_id != -1:
		_settle_pending = true
		return
	_dispatch_check()


func _dispatch_read() -> void:
	_dispatch_task("read")


func _dispatch_check() -> void:
	_dispatch_task("check")


func _dispatch_task(kind: String) -> void:
	if _task_id != -1:
		# settle 到点但任务在飞：延后差异检查；普通轮询读盘撞上在飞任务则跳过
		# 本轮（下一轮轮询以内容哈希补上，不丢事件）。
		if kind == "check":
			_settle_pending = true
		return
	var slot := {
		"session": _session,
		"kind": kind,
		"path": _manifest_path,
		"candidate": _candidate_sha,
	}
	if kind == "check":
		slot["context"] = context.duplicate(true)
		slot["check"] = _resolve_check()
	_slot = slot
	# 后台任务只捕获 slot（引用共享）与静态方法，不含 self/节点 → 线程安全。
	_task_id = WorkerThreadPool.add_task(func() -> void: _worker_run(slot))


## 后台线程执行：读清单 → 哈希；kind=check 时再稳定确认并调用差异检查。
## 差异检查返回非字典时由主线程 _on_check_result 归一化为不可用负载。
static func _worker_run(slot: Dictionary) -> void:
	var read := _read_manifest(String(slot.get("path", "")))
	if not bool(read.get("ok", false)):
		slot["ok"] = false
		slot["error"] = String(read.get("error", ""))
		return
	slot["ok"] = true
	slot["sha"] = String(read.get("sha", ""))
	if String(slot.get("kind", "")) != "check":
		return
	# 稳定确认：与稳定窗确认的候选不一致 → 编辑器仍在连写，主线程会重启稳定窗。
	if slot.get("sha") != String(slot.get("candidate", "")):
		slot["unstable"] = true
		return
	slot["unstable"] = false
	var result: Variant
	var check: Callable = slot.get("check", Callable())
	if check.is_valid():
		result = check.call(slot.get("context", {}))
	slot["result"] = result


static func _read_manifest(path: String) -> Dictionary:
	var file := FileAccess.open(path, FileAccess.READ)
	if file == null:
		return {"ok": false, "error": "清单不可读（%s，错误码 %d）。" % [path, FileAccess.get_open_error()]}
	var bytes := file.get_buffer(file.get_length())
	file.close()
	var sha := SdkManifestScript.sha256_hex(bytes)
	var parsed: Variant = JSON.parse_string(bytes.get_string_from_utf8())
	if not parsed is Dictionary:
		return {"ok": false, "error": "清单不是有效 JSON 对象（%s）。" % path}
	return {"ok": true, "sha": sha}


func _finish(slot: Dictionary) -> void:
	if not bool(slot.get("ok", false)):
		_on_read_failure(String(slot.get("error", "")))
		return
	_failures = 0
	if _unhealthy:
		_unhealthy = false
		health.emit(true, "")
	_apply_backoff_interval()
	if bool(slot.get("unstable", false)):
		# 稳定窗内又写：把候选推进到最新内容指纹，重启稳定窗继续等停笔
		# （连保存时无需再等下一轮轮询才更新候选）。
		_candidate_sha = String(slot.get("sha", ""))
		_settle_timer.start(settle_delay)
		return
	match String(slot.get("kind", "")):
		"read":
			_on_read_result(String(slot.get("sha", "")))
		"check":
			_on_check_result(String(slot.get("sha", "")), slot.get("result", {}))


func _on_read_result(sha: String) -> void:
	if sha == _last_seen_sha or sha == _candidate_sha:
		# 无变化：不扫 blob、不解码图片、不调用差异检查。
		# 等于当前候选时也不重启稳定窗——否则 poll_interval < settle_delay 的
		# 配置下每轮轮询都会重置稳定窗，settle 永远到不了点（饿死），
		# changed 永不发射（实测：0.1s 轮询 + 0.2s 稳定窗复现）。
		return
	_candidate_sha = sha
	_settle_timer.start(settle_delay)


func _on_check_result(sha: String, result: Variant) -> void:
	if sha != _candidate_sha:
		_settle_timer.start(settle_delay)
		return
	var payload: Dictionary = result if result is Dictionary else _missing_result()
	_last_seen_sha = sha
	_candidate_sha = ""
	changed.emit(payload)


func _on_read_failure(message: String) -> void:
	_failures += 1
	_apply_backoff_interval()
	if not _unhealthy:
		_unhealthy = true
		health.emit(false, message)


func _apply_backoff_interval() -> void:
	if not _active:
		return
	var interval := poll_interval
	if _failures > 0:
		interval = poll_interval * pow(2.0, float(_failures - 1))
		interval = minf(interval, maxf(backoff_max, poll_interval))
	if _poll_timer != null and is_instance_valid(_poll_timer):
		_poll_timer.wait_time = interval
		if not _poll_timer.is_stopped():
			_poll_timer.start(interval)


## 差异检查回调解析（宿主可覆写：运行时加载宿主差异检查脚本并静态缓存）。
## 缺省回退闭包不含 self（后台线程安全）。
func _resolve_check() -> Callable:
	if check_callable.is_valid():
		return check_callable
	return _unavailable_check()


static func _unavailable_check() -> Callable:
	return func(_ctx: Dictionary) -> Dictionary:
		return _unavailable_payload()


static func _unavailable_payload() -> Dictionary:
	return {
		"status": "unavailable",
		"reason": "差异检查回调未配置。",
		"fingerprint": "",
		"installed": {},
		"chapter": {},
	}


## 差异检查不可用时的负载（宿主可覆写文案；发射路径归一化用）。
func _missing_result() -> Dictionary:
	return _unavailable_payload()
