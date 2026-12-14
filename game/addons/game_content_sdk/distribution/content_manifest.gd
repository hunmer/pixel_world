## content_manifest.gd — 通用内容发布清单 v2 与目录协议校验（零 IO）
## 职责：P5 通用分发协议的纯逻辑校验层。输入服务端 catalog / manifest payload 的
## 解析结果，输出规范化内部表示或结构化错误（stage/retryable），供下载器与资源
## API 消费。签名校验不在本文件（见 signature_verifier.gd）。
## 安全收口：路径安全（禁越界/反斜杠/冒号/点段/空段）、重复路径、未授权脚本与
## 原生资源扩展、文件数/单文件/总量上限、能力白名单、最低 SDK 版本比较。

extends RefCounted

const SCHEMA_VERSION := 2
const STARTUP_GROUP := "startup"
const SDK_CAPABILITY := "content.v1"

## 客户端支持的能力白名单；未知能力按「客户端过旧」拒绝。
const KNOWN_CAPABILITIES: Array[String] = ["content.v1"]

## 未授权扩展：可执行脚本 / 引擎原生资源 / 原生库一律拒绝（P5「拒绝未授权脚本」）。
const DENIED_EXTENSIONS: Array[String] = [
	"gd", "gdc", "tscn", "tres", "res", "pck", "so", "dll", "dylib",
	"exe", "bat", "cmd", "sh", "py", "jar",
]

## 默认预算（可在 configure 覆盖）：超限包整体拒绝。
const DEFAULT_MAX_FILE_COUNT := 20000
const DEFAULT_MAX_FILE_BYTES := 512 * 1024 * 1024
const DEFAULT_MAX_TOTAL_BYTES := 2 * 1024 * 1024 * 1024

var max_file_count := DEFAULT_MAX_FILE_COUNT
var max_file_bytes := DEFAULT_MAX_FILE_BYTES
var max_total_bytes := DEFAULT_MAX_TOTAL_BYTES


# ============================================================
# 单项校验
# ============================================================

## 发布文件相对路径校验："" 表示合法。
## 规则沿用战棋 studio_manifest 的收口：非空、仅相对 POSIX 风格段；
## 禁反斜杠与冒号；禁空段、"." 与 ".." 段；额外禁未授权扩展。
static func validate_path(path: String) -> String:
	if path.is_empty():
		return "路径为空"
	if path.contains("\\"):
		return "路径禁止反斜杠: %s" % path
	if path.contains(":"):
		return "路径禁止冒号（URI/盘符）: %s" % path
	if path.begins_with("/"):
		return "路径必须相对: %s" % path
	var parts := path.split("/", true)
	if parts.is_empty():
		return "路径没有有效段: %s" % path
	for p in parts:
		if p.is_empty():
			return "路径含空段: %s" % path
		if p == ".":
			return "路径禁止当前目录段: %s" % path
		if p == "..":
			return "路径禁止上跳段: %s" % path
	var ext := path.get_extension().to_lower()
	if DENIED_EXTENSIONS.has(ext):
		return "未授权脚本或原生资源扩展 .%s: %s" % [ext, path]
	return ""


## SHA-256 校验和格式：64 位小写十六进制。"" 表示合法。
static func validate_sha256(s: String) -> String:
	if s.length() != 64:
		return "sha256 长度应为 64，实际 %d" % s.length()
	if not s.is_valid_hex_number(false):
		return "sha256 含非十六进制字符: %s…" % s.substr(0, 8)
	if s != s.to_lower():
		return "sha256 必须小写: %s…" % s.substr(0, 8)
	return ""


## JSON 数字可否当整数用（int 或整值 float）。
static func is_json_int(v) -> bool:
	if v is int:
		return true
	if v is float:
		return is_finite(v) and float(int(v)) == v
	return false


## 点分数字版本（"1.0.0"）比较：-1/0/1。非法返回 null。
static func compare_versions(a: String, b: String) -> Variant:
	var pa := _version_parts(a)
	var pb := _version_parts(b)
	if pa == null or pb == null:
		return null
	var n := maxi(pa.size(), pb.size())
	for i in n:
		var x := int(pa[i]) if i < pa.size() else 0
		var y := int(pb[i]) if i < pb.size() else 0
		if x < y:
			return -1
		if x > y:
			return 1
	return 0


static func _version_parts(v: String) -> Variant:
	if v.is_empty() or v.length() > 32:
		return null
	var parts := v.split(".")
	if parts.is_empty():
		return null
	for p in parts:
		if p.is_empty() or not p.is_valid_int():
			return null
		if int(p) < 0 or int(p) > 999999:
			return null
	return parts


## 身份标识（serverId/gameId/projectId/version）：非空、长度、禁路径分隔符。
static func validate_identity(value: String, field: String) -> String:
	if value.is_empty():
		return "%s 不能为空" % field
	if value.length() > 128:
		return "%s 长度超过 128" % field
	if value.contains("/") or value.contains("\\"):
		return "%s 禁止路径分隔符: %s" % [field, value]
	return ""


# ============================================================
# catalog 校验
# ============================================================

## 目录协议校验 → {ok:true, server_id, recommended_version} / {ok:false, error}。
## expected 形如 {game_id, project_id, server_id(可空=采纳目录值)}。
func validate_catalog(d: Dictionary, expected: Dictionary) -> Dictionary:
	if d.is_empty():
		return {"ok": false, "error": "目录响应为空"}
	var sid := String(d.get("serverId", ""))
	var err := validate_identity(sid, "serverId")
	if err != "":
		return {"ok": false, "error": "目录 %s" % err}
	var gid := String(d.get("gameId", ""))
	if gid != String(expected.get("game_id", "")):
		return {"ok": false, "error": "目录 gameId 与配置不符"}
	var raw_projects = d.get("projects", null)
	if not (raw_projects is Array) or (raw_projects as Array).is_empty():
		return {"ok": false, "error": "目录缺少项目列表"}
	var want_server := String(expected.get("server_id", ""))
	if not want_server.is_empty() and want_server != sid:
		return {"ok": false, "error": "目录 serverId 与配置不符（预期 %s，实际 %s）" % [want_server, sid]}
	var pid := String(expected.get("project_id", ""))
	for item in raw_projects as Array:
		if not (item is Dictionary):
			continue
		if String((item as Dictionary).get("id", "")) != pid:
			continue
		var rv := String((item as Dictionary).get("recommendedVersion", ""))
		if rv.is_empty() or rv.length() > 64:
			return {"ok": false, "error": "推荐版本号无效: %s" % rv}
		return {"ok": true, "server_id": sid, "recommended_version": rv}
	return {"ok": false, "error": "目录中不存在项目 %s" % pid}


# ============================================================
# manifest payload 校验
# ============================================================

## 完整 manifest 校验 → {ok:true, manifest} / {ok:false, error, client_too_old}。
## 规范化内部表示（snake_case）：
##   {schema_version, server_id, game_id, project_id, version, min_sdk_version,
##    entry, capabilities[], files:[{path,sha256,size,media_type,group}]}
func validate_manifest(d: Dictionary, expected: Dictionary, sdk_version: String) -> Dictionary:
	if d.is_empty():
		return {"ok": false, "error": "manifest 必须是非空对象"}
	var sv = d.get("schemaVersion", null)
	if not is_json_int(sv) or int(sv) != SCHEMA_VERSION:
		return {"ok": false, "error": "schemaVersion 必须为 %d（实际 %s）" % [SCHEMA_VERSION, str(sv)],
			"client_too_old": true}
	var server_id := String(d.get("serverId", ""))
	var game_id := String(d.get("gameId", ""))
	var project_id := String(d.get("projectId", ""))
	var version := String(d.get("version", ""))
	for pair in [["serverId", server_id], ["gameId", game_id], ["projectId", project_id], ["version", version]]:
		var err := validate_identity(String(pair[1]), String(pair[0]))
		if err != "":
			return {"ok": false, "error": "manifest %s" % err}
	# 身份校验：与请求/配置完全一致，防错配内容进入安装层。
	if server_id != String(expected.get("server_id", "")):
		return {"ok": false, "error": "manifest serverId 与配置不符"}
	if game_id != String(expected.get("game_id", "")):
		return {"ok": false, "error": "manifest gameId 与配置不符"}
	if project_id != String(expected.get("project_id", "")):
		return {"ok": false, "error": "manifest projectId 与配置不符"}
	var want_version := String(expected.get("version", ""))
	if not want_version.is_empty() and version != want_version:
		return {"ok": false, "error": "manifest version 与请求版本不符"}
	# 最低 SDK 版本。
	var min_sdk := String(d.get("minSdkVersion", ""))
	if min_sdk.is_empty():
		return {"ok": false, "error": "minSdkVersion 不能为空"}
	var cmp: Variant = compare_versions(min_sdk, sdk_version)
	if cmp == null:
		return {"ok": false, "error": "minSdkVersion 格式无效: %s" % min_sdk}
	if int(cmp) > 0:
		return {"ok": false, "error": "客户端 SDK 过旧（需要 %s，当前 %s）" % [min_sdk, sdk_version],
			"client_too_old": true}
	# 能力声明：白名单 + 必含 content.v1 + 去重。
	var raw_caps = d.get("capabilities", null)
	if not (raw_caps is Array) or (raw_caps as Array).is_empty():
		return {"ok": false, "error": "capabilities 必须是非空数组"}
	var seen_caps := {}
	var capabilities: Array[String] = []
	for c in raw_caps as Array:
		var cs := String(c)
		if not (c is String) or not KNOWN_CAPABILITIES.has(cs):
			return {"ok": false, "error": "未知能力 %s（客户端可用: %s）" % [cs, " / ".join(KNOWN_CAPABILITIES)],
				"client_too_old": true}
		if seen_caps.has(cs):
			return {"ok": false, "error": "capabilities 重复: %s" % cs}
		seen_caps[cs] = true
		capabilities.append(cs)
	if not capabilities.has(SDK_CAPABILITY):
		return {"ok": false, "error": "manifest 必须声明 %s" % SDK_CAPABILITY, "client_too_old": true}
	# 文件表。
	var raw_files = d.get("files", null)
	if not (raw_files is Array) or (raw_files as Array).is_empty():
		return {"ok": false, "error": "files 必须是非空数组"}
	if (raw_files as Array).size() > max_file_count:
		return {"ok": false, "error": "文件数 %d 超过上限 %d" % [(raw_files as Array).size(), max_file_count]}
	var seen_paths := {}
	var seen_shas := {}
	var total := 0
	var files: Array[Dictionary] = []
	for i in (raw_files as Array).size():
		var raw = (raw_files as Array)[i]
		if not (raw is Dictionary):
			return {"ok": false, "error": "files[%d] 必须是对象" % i}
		var rd: Dictionary = raw
		var path := String(rd.get("path", ""))
		var err := validate_path(path)
		if err != "":
			return {"ok": false, "error": "files[%d].%s" % [i, err]}
		if seen_paths.has(path):
			return {"ok": false, "error": "files 路径重复: %s" % path}
		seen_paths[path] = true
		var sha := String(rd.get("sha256", ""))
		err = validate_sha256(sha)
		if err != "":
			return {"ok": false, "error": "files[%d].%s" % [i, err]}
		var sz = rd.get("size", null)
		if not is_json_int(sz) or int(sz) < 0:
			return {"ok": false, "error": "files[%d].size 必须是 ≥0 整数" % i}
		if int(sz) > max_file_bytes:
			return {"ok": false, "error": "files[%d] 大小 %d 超过单文件上限 %d" % [i, int(sz), max_file_bytes]}
		var mt := String(rd.get("mediaType", ""))
		if mt.is_empty() or mt.length() > 128:
			return {"ok": false, "error": "files[%d].mediaType 无效" % i}
		var group := String(rd.get("group", STARTUP_GROUP))
		if group.is_empty() or group.length() > 64 or group.contains("/") or group.contains("\\"):
			return {"ok": false, "error": "files[%d].group 无效: %s" % [i, group]}
		files.append({"path": path, "sha256": sha, "size": int(sz), "media_type": mt, "group": group})
		if not seen_shas.has(sha):
			seen_shas[sha] = true
			total += int(sz)
	if total > max_total_bytes:
		return {"ok": false, "error": "包总量 %d 超过上限 %d" % [total, max_total_bytes]}
	# 入口：必须在 files 中且属于启动组。
	var entry := String(d.get("entry", ""))
	if entry.is_empty():
		return {"ok": false, "error": "entry 不能为空"}
	var entry_err := validate_path(entry)
	if entry_err != "":
		return {"ok": false, "error": "entry.%s" % entry_err}
	if not seen_paths.has(entry):
		return {"ok": false, "error": "entry 未出现在 files: %s" % entry}
	for f in files:
		if String(f["path"]) == entry and String(f["group"]) != STARTUP_GROUP:
			return {"ok": false, "error": "entry 必须属于启动组（%s）" % STARTUP_GROUP}
	return {"ok": true, "manifest": {
		"schema_version": SCHEMA_VERSION,
		"server_id": server_id,
		"game_id": game_id,
		"project_id": project_id,
		"version": version,
		"min_sdk_version": min_sdk,
		"entry": entry,
		"capabilities": capabilities,
		"files": files,
	}}


## 归组：{group: [file…]}。
static func group_files(manifest: Dictionary) -> Dictionary:
	var groups := {}
	for f in manifest["files"]:
		var g := String(f["group"])
		if not groups.has(g):
			groups[g] = []
		(groups[g] as Array).append(f)
	return groups
