## content_transport.gd — HTTP 传输层（取消、有限重试、超时、URL 守卫）
## 职责：P5 客户端的网络层。封装 HTTPRequest：仅 https 或本地回环 http；
## 每请求超时随体积扩展；网络层错误有限重试（次数可配）；4xx 视为永久错误；
## cancel() 立即中止在途请求。错误统一 {ok:false, error, kind, retryable}：
## kind ∈ network | http | json | cancelled；阶段名由下载编排层补充。

extends RefCounted

const LOCAL_HOSTS: Array[String] = ["127.0.0.1", "localhost", "::1"]

var base_url := ""
var allow_local_http := false
var request_attempts := 3
var timeout_base_s := 10.0
var retry_delay_s := 0.2

var _node: Node
var _http: HTTPRequest
var _cancelled := false
var _active := false
var _last: Dictionary = {}


## URL 守卫："" 表示通过。仅 https，或（显式允许时）本地回环 http。
static func check_url(url: String, allow_local: bool) -> String:
	var trimmed := url.strip_edges()
	if trimmed.is_empty():
		return "base_url 为空"
	if trimmed.begins_with("https://"):
		return ""
	if trimmed.begins_with("http://"):
		if not allow_local:
			return "http 端点需要 allow_local_http（仅本地回环可用）"
		var rest := trimmed.substr(7)
		var host := ""
		if rest.begins_with("["):
			var close := rest.find("]")
			host = rest.substr(1, close if close > 0 else 0)
		else:
			var cut := rest.length()
			for sep in ["/", ":", "?"]:
				var idx := rest.find(sep)
				if idx >= 0 and idx < cut:
					cut = idx
			host = rest.substr(0, cut)
		var at := host.rfind("@")
		if at >= 0:
			host = host.substr(at + 1)
		if LOCAL_HOSTS.has(host.to_lower()):
			return ""
		return "http 仅允许本地回环地址（当前主机: %s）" % host
	return "仅支持 https:// 或本地回环 http://"


## 绑定宿主节点并建立 HTTPRequest。base_url 先过守卫。
func setup(node: Node, p_base_url: String, p_allow_local_http: bool, p_options: Dictionary = {}) -> Dictionary:
	_node = node
	var err := check_url(p_base_url, p_allow_local_http)
	if err != "":
		return {"ok": false, "error": err, "kind": "configure"}
	base_url = p_base_url.strip_edges().trim_suffix("/")
	allow_local_http = p_allow_local_http
	if p_options.has("request_attempts"):
		request_attempts = clampi(int(p_options.request_attempts), 1, 10)
	if p_options.has("timeout_base_s"):
		timeout_base_s = maxf(1.0, float(p_options.timeout_base_s))
	if p_options.has("retry_delay_s"):
		retry_delay_s = maxf(0.0, float(p_options.retry_delay_s))
	_http = HTTPRequest.new()
	_http.use_threads = false
	_http.max_redirects = 4
	_node.add_child(_http)
	_http.request_completed.connect(_on_completed)
	return {"ok": true}


## 每次操作（sync/ensure_group）开始时复位取消标记。
func begin() -> void:
	_cancelled = false


func cancel() -> void:
	_cancelled = true
	if _http != null and _active:
		_http.cancel_request()


func is_cancelled() -> bool:
	return _cancelled


## GET JSON → {ok, data} / {ok:false, error, kind, retryable}。
func get_json(path: String) -> Dictionary:
	var res := await _request(path, 32 * 1024 * 1024)
	if not res.get("ok", false):
		return res
	var body: PackedByteArray = res.body
	var parsed = JSON.parse_string(body.get_string_from_utf8())
	if parsed == null or not (parsed is Dictionary):
		return {"ok": false, "error": "响应不是 JSON 对象（%s）" % path, "kind": "json", "retryable": true}
	return {"ok": true, "data": parsed}


## GET 字节 → {ok, bytes} / 错误。expected_size ≥ 0 时校验长度（截断检测）。
func get_bytes(path: String, expected_size: int) -> Dictionary:
	var res := await _request(path, expected_size + 4096 if expected_size >= 0 else 32 * 1024 * 1024)
	if not res.get("ok", false):
		return res
	var body: PackedByteArray = res.body
	if expected_size >= 0 and body.size() != expected_size:
		return {"ok": false, "error": "响应大小不符（期望 %d，实际 %d，可能被截断）" % [expected_size, body.size()],
			"kind": "network", "retryable": true}
	return {"ok": true, "bytes": body}


# ============================================================
# 内部
# ============================================================

func _on_completed(result: int, response_code: int, headers: PackedStringArray, body: PackedByteArray) -> void:
	if not _active:
		# 上一请求被取消后的迟到完成，忽略。
		return
	_last = {"result": result, "response_code": response_code, "headers": headers, "body": body}
	_active = false


func _cancelled_result() -> Dictionary:
	return {"ok": false, "error": "已取消", "kind": "cancelled", "retryable": false, "cancelled": true}


func _request(path: String, size_limit: int) -> Dictionary:
	var url := base_url + path
	var timeout_s := timeout_base_s + float(size_limit) / 500000.0
	var last_err := ""
	for attempt in request_attempts:
		if _cancelled:
			return _cancelled_result()
		if _active:
			_http.cancel_request()
			_active = false
		_http.body_size_limit = size_limit
		_http.timeout = timeout_s
		_last = {}
		_active = true
		var err := _http.request(url)
		if err != OK:
			_active = false
			return {"ok": false, "error": "请求无法发起（错误 %d）" % err, "kind": "network", "retryable": true}
		var t0 := Time.get_ticks_msec()
		var timed_out := false
		while _active and not _cancelled:
			if Time.get_ticks_msec() - t0 > int(timeout_s * 1000.0):
				_http.cancel_request()
				_active = false
				timed_out = true
				break
			await _node.get_tree().process_frame
		if _cancelled:
			_active = false
			return _cancelled_result()
		if _last.is_empty():
			# 超时（信号未到）：按网络错误重试。
			last_err = "请求超时（>%.0fs）" % timeout_s
			if attempt + 1 < request_attempts:
				await _sleep(retry_delay_s)
				continue
			return {"ok": false, "error": last_err, "kind": "network", "retryable": true}
		var result: int = int(_last.result)
		var code: int = int(_last.response_code)
		if result == HTTPRequest.RESULT_SUCCESS and code == 200:
			return {"ok": true, "body": _last.body, "response_code": code}
		if result != HTTPRequest.RESULT_SUCCESS:
			last_err = "网络错误（result=%d，code=%d）" % [result, code]
			if attempt + 1 < request_attempts:
				await _sleep(retry_delay_s)
				continue
			return {"ok": false, "error": last_err, "kind": "network", "retryable": true}
		if code >= 400 and code < 500:
			return {"ok": false, "error": "服务端拒绝（HTTP %d）" % code, "kind": "http", "retryable": false,
				"response_code": code}
		last_err = "服务端错误（HTTP %d）" % code
		if attempt + 1 < request_attempts:
			await _sleep(retry_delay_s)
			continue
	return {"ok": false, "error": last_err if last_err != "" else "请求失败", "kind": "network", "retryable": true}


func _sleep(s: float) -> void:
	if s <= 0.0:
		await _node.get_tree().process_frame
		return
	await _node.get_tree().create_timer(s).timeout
