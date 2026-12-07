## studio_manifest.gd — 战棋工作室 P2 发布清单 v1 纯校验（零 IO）
## 职责：校验服务器发布的 manifest JSON（schemaVersion/projectId/version/
## draftRevision/requires/entry/files），路径安全、能力白名单与大小上限在此集中收口。
## 供 StudioInstaller 在安装前调用；错误信息带字段位置，便于上游按 400 式提示。

class_name StudioManifest
extends RefCounted

const SCHEMA_VERSION := 1

## 客户端支持的发布能力。
const KNOWN_CAPABILITIES: Array[String] = ["battlefield.b2.v1", "builtin.content.v1", "user_assets.v1", "campaign.v1", "project_content.v1"]

const MAX_FILES := 64

## 单文件上限 2 MiB（对齐工作室地图负载上限）；发布清单总量上限 8 MiB。
const MAX_FILE_BYTES := 2 * 1024 * 1024
const MAX_TOTAL_BYTES := 8 * 1024 * 1024


# ============================================================
# 单项校验
# ============================================================

## 发布文件相对路径校验："" 表示合法。
## 规则：非空、仅相对 POSIX 风格段；禁止反斜杠与冒号（URI/盘符/res:/user:）；
## 禁止空段（"a//b"、"a/b/"、以 / 开头等价）；禁止 "." 与 ".." 段。
static func validate_path(path: String) -> String:
	if path.is_empty():
		return "路径为空"
	if path.contains("\\"):
		return "路径禁止反斜杠: %s" % path
	if path.contains(":"):
		return "路径禁止冒号（URI/盘符）: %s" % path
	if path.begins_with("/"):
		return "路径必须相对: %s" % path
	# split 保留空段（allow_empty=true）：空段即非法（"a//b"、"a/b/"、首尾斜杠等价）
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
	return ""


## 计算字节 SHA-256（64 位小写 hex）。
## 与 UserAssetService.compute_sha256_hex 同实现；studio 模块保持零跨模块依赖。
static func sha256_hex(bytes: PackedByteArray) -> String:
	var ctx := HashingContext.new()
	ctx.start(HashingContext.HASH_SHA256)
	ctx.update(bytes)
	return ctx.finish().hex_encode()


## SHA-256 校验和格式：64 位小写十六进制。"" 表示合法。
static func validate_sha256(s: String) -> String:
	if s.length() != 64:
		return "sha256 长度应为 64，实际 %d" % s.length()
	if not s.is_valid_hex_number(false):
		return "sha256 含非十六进制字符: %s…" % s.substr(0, 8)
	if s != s.to_lower():
		return "sha256 必须小写: %s…" % s.substr(0, 8)
	return ""


## JSON 数字可否当整数用（int 或整值 float；JSON 解析大数可能出 float）。
static func is_json_int(v) -> bool:
	if v is int:
		return true
	if v is float:
		return is_finite(v) and float(int(v)) == v
	return false


# ============================================================
# manifest 整体校验
# ============================================================

## 完整 manifest 校验 → {ok:true, manifest} 或 {ok:false, error}。
## manifest 为规范化内部表示（snake_case），供安装器直接消费：
##   {schema_version, project_id, version, draft_revision, requires[],
##    entry:{kind,path}, files:[{path,sha256,size,media_type}]}
static func validate_manifest(d: Dictionary) -> Dictionary:
	if d.is_empty():
		return {"ok": false, "error": "manifest 必须是非空对象"}
	# --- 标量字段 ---
	var sv = d.get("schemaVersion", null)
	if not is_json_int(sv) or int(sv) != SCHEMA_VERSION:
		return {"ok": false, "error": "schemaVersion 必须为 %d" % SCHEMA_VERSION}
	var project_id := String(d.get("projectId", ""))
	if project_id.is_empty() or project_id.length() > 128:
		return {"ok": false, "error": "projectId 必须是 1..128 字符"}
	var version := String(d.get("version", ""))
	if version.is_empty() or version.length() > 64:
		return {"ok": false, "error": "version 必须是 1..64 字符"}
	var dr = d.get("draftRevision", null)
	# --- 能力声明（白名单 + 去重）---
	var raw_requires = d.get("requires", null)
	if not (raw_requires is Array) or (raw_requires as Array).is_empty():
		return {"ok": false, "error": "requires 必须是非空数组"}
	var seen_caps := {}
	var requires: Array[String] = []
	for c in raw_requires:
		var cs := String(c)
		if not (c is String) or not KNOWN_CAPABILITIES.has(cs):
			return {"ok": false, "error": "未知能力 %s（可用: %s）" % [cs, " / ".join(KNOWN_CAPABILITIES)]}
		if seen_caps.has(cs):
			return {"ok": false, "error": "requires 重复能力: %s" % cs}
		seen_caps[cs] = true
		requires.append(cs)
	# --- 文件表 ---
	var raw_files = d.get("files", null)
	if not (raw_files is Array) or (raw_files as Array).is_empty():
		return {"ok": false, "error": "files 必须是非空数组"}
	if (raw_files as Array).size() > MAX_FILES:
		return {"ok": false, "error": "files 数量 %d 超上限 %d" % [(raw_files as Array).size(), MAX_FILES]}
	var seen_paths := {}
	var files: Array[Dictionary] = []
	var total := 0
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
		if int(sz) > MAX_FILE_BYTES:
			return {"ok": false, "error": "files[%d].size %d 超单文件上限 %d" % [i, int(sz), MAX_FILE_BYTES]}
		var mt := String(rd.get("mediaType", ""))
		if mt.is_empty():
			return {"ok": false, "error": "files[%d].mediaType 不能为空" % i}
		total += int(sz)
		files.append({"path": path, "sha256": sha, "size": int(sz), "media_type": mt})
	if total > MAX_TOTAL_BYTES:
		return {"ok": false, "error": "files 总大小 %d 超上限 %d" % [total, MAX_TOTAL_BYTES]}
	# --- 入口 ---
	var raw_entry = d.get("entry", null)
	if not (raw_entry is Dictionary):
		return {"ok": false, "error": "entry 必须是对象"}
	var e: Dictionary = raw_entry
	var ekind := String(e.get("kind", ""))
	if ekind != "battlefield" and ekind != "campaign":
		return {"ok": false, "error": "entry.kind 仅支持 battlefield/campaign"}
	# draftRevision 语义按入口类型分派：battlefield 必填 ≥1（P2 契约不变）；
	# campaign manifest 的幂等键是服务端 levelsKey，draftRevision 可选
	# （提供时仍必须是 ≥1 整数），缺省规范化为 0。
	var draft_revision := 0
	if ekind == "battlefield" or d.has("draftRevision"):
		if not is_json_int(dr) or int(dr) < 1:
			return {"ok": false, "error": "draftRevision 必须是 ≥1 整数"}
		draft_revision = int(dr)
	# campaign 附带 levels 元数据（服务端发布记录，客户端解析以 entry JSON 为准）：
	# 存在时轻校验结构，防手滑。
	if ekind == "campaign" and d.has("levels"):
		var raw_levels: Variant = d.get("levels", null)
		if not (raw_levels is Array):
			return {"ok": false, "error": "levels 必须是数组"}
		for lv in (raw_levels as Array):
			if not (lv is Dictionary):
				return {"ok": false, "error": "levels 条目必须是对象"}
	var epath := String(e.get("path", ""))
	var eerr := validate_path(epath)
	if eerr != "":
		return {"ok": false, "error": "entry.%s" % eerr}
	if not seen_paths.has(epath):
		return {"ok": false, "error": "entry.path 未出现在 files: %s" % epath}
	return {"ok": true, "manifest": {
		"schema_version": SCHEMA_VERSION,
		"project_id": project_id,
		"version": version,
		"draft_revision": draft_revision,
		"requires": requires,
		"entry": {"kind": ekind, "path": epath},
		"files": files,
	}}
