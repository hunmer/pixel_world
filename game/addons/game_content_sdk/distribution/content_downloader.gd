## content_downloader.gd — 安装编排：sync / ensure_group / rollback / prune
## 职责：P5 增量安装与 P6 操作语义。核心顺序（不可拆）：
##   校验（目录→身份→签名→清单结构）→ 哈希差集 → 空间预算 → 下载落盘（逐文件哈希复核）
##   → 保存清单载荷 → 原子更新登记表 → 激活（通知宿主失效资源缓存）。
## 登记表是可用性唯一权威：任何失败（网络/哈希/取消）都不写登记表，安装不生效。
## 回退纯离线：只交换登记表指针，不发起网络请求。
## blob 布局哈希寻址：同一内容跨版本/跨项目复用，更新只下载变化哈希。

extends RefCounted

const Manifest := preload("res://addons/game_content_sdk/distribution/content_manifest.gd")
const Verifier := preload("res://addons/game_content_sdk/distribution/signature_verifier.gd")
const Store := preload("res://addons/game_content_sdk/distribution/content_store.gd")
const Transport := preload("res://addons/game_content_sdk/distribution/content_transport.gd")

const STARTUP_GROUP := "startup"
const DISK_RESERVE_BYTES := 64 * 1024 * 1024

var manifest := Manifest.new()
var store: Store
var transport: Transport
var sdk_version := "1.0.0"
var server_id := ""
var game_id := ""
var project_id := ""
var public_key_pem := ""
var verify_signatures := true
var max_cache_bytes := -1
var free_space_getter: Callable
var progress_cb: Callable


func setup(node: Node, options: Dictionary, p_store: RefCounted, p_transport: RefCounted) -> Dictionary:
	store = p_store
	transport = p_transport
	# release 渠道强制验签：远程（非回环）内容源禁止关闭签名校验。
	if options.has("verify_signatures") and not bool(options.verify_signatures):
		var url := String(options.get("base_url", ""))
		if url.begins_with("http") and not _is_loopback_url(url):
			return _fail("config", "远程内容源禁止关闭验签（verify_signatures=false 仅限本地回环测试源）", false)
	game_id = String(options.get("game_id", ""))
	project_id = String(options.get("project_id", ""))
	server_id = String(options.get("server_id", ""))
	public_key_pem = String(options.get("public_key", ""))
	verify_signatures = bool(options.get("verify_signatures", true))
	sdk_version = String(options.get("sdk_version", sdk_version))
	if options.has("max_cache_bytes"):
		max_cache_bytes = int(options.max_cache_bytes)
	if options.get("free_space_getter") is Callable:
		free_space_getter = options.free_space_getter
	var limits: Dictionary = options.get("limits", {})
	if limits.has("max_file_count"):
		manifest.max_file_count = int(limits.max_file_count)
	if limits.has("max_file_bytes"):
		manifest.max_file_bytes = int(limits.max_file_bytes)
	if limits.has("max_total_bytes"):
		manifest.max_total_bytes = int(limits.max_total_bytes)
	var layout := store.setup(String(options.get("cache_root", "")), server_id if server_id != "" else "unknown",
		game_id, project_id)
	if not layout.get("ok", false):
		return layout
	return {"ok": true}


## 回环主机判断（与 transport.check_url 同口径：127.0.0.1 / localhost / ::1）。
func _is_loopback_url(url: String) -> bool:
	var rest := url
	for prefix in ["https://", "http://"]:
		if rest.begins_with(prefix):
			rest = rest.substr(prefix.length())
			break
	var host := rest.split("/")[0]
	host = host.split("@")[-1]
	if host.begins_with("["):
		var close := host.find("]")
		if close > 0:
			host = host.substr(1, close - 1)
	else:
		host = host.split(":")[0]
	host = host.to_lower()
	return host == "127.0.0.1" or host == "localhost" or host == "::1" or host == "0.0.0.0"


# ============================================================
# sync
# ============================================================

## 同步到指定或推荐版本。返回 {ok, version, downloaded, reused, total, up_to_date,
## activated, stage?, error?, retryable?, cancelled?}。
func sync(version := "") -> Dictionary:
	transport.begin()
	# 1. 目录。
	var cat := await transport.get_json("/api/v1/content/%s/catalog" % game_id)
	if not cat.get("ok", false):
		return _transport_fail("catalog", cat)
	var vres: Dictionary = manifest.validate_catalog(cat.data, {"game_id": game_id, "project_id": project_id, "server_id": server_id})
	if not vres.get("ok", false):
		return _fail("catalog", String(vres.get("error", "")), false)
	if server_id.is_empty():
		server_id = String(vres.server_id)
		var re := store.setup(store.cache_root, server_id, game_id, project_id)
		if not re.get("ok", false):
			return re
	var target := version if not version.is_empty() else String(vres.recommended_version)
	# 2. 登记表。
	var reg_res := store.load_registry()
	if not reg_res.get("ok", false):
		return _fail("cache", String(reg_res.get("error", "")), false)
	var reg: Dictionary = reg_res.registry
	var current := String(reg.get("active_version", ""))
	# 3. 已是目标版本：自愈式校验启动组，完整则零网络字节返回。
	if current == target:
		var heal := await _ensure_version_group(reg, current, STARTUP_GROUP, false)
		if heal.get("ok", false):
			return {"ok": true, "version": target, "up_to_date": true,
				"downloaded": int(heal.get("downloaded", 0)), "reused": int(heal.get("reused", 0)),
				"total": int(heal.get("total", 0)), "activated": false}
		if heal.get("healable", false):
			return heal
		# 启动组不完整且不可自愈（载荷损坏）→ 重新走完整安装。
	# 4. 拉取并验签 manifest。
	var mf := await _fetch_and_validate_manifest(target)
	if not mf.get("ok", false):
		return mf
	var m: Dictionary = mf.manifest
	var files: Array = _group_files(m, STARTUP_GROUP)
	# 5. 下载与登记。
	var install := await _install_into_registry(reg, target, m, mf.payload, STARTUP_GROUP, files)
	if not install.get("ok", false):
		return install
	return {"ok": true, "version": target, "up_to_date": false,
		"downloaded": int(install.downloaded), "reused": int(install.reused), "total": int(install.total),
		"activated": true}


# ============================================================
# ensure_group
# ============================================================

## 按需补齐激活版本的某个组。文件清单来自盘上已验证的 manifest（版本内容不可变），
## 只有 blob 需要网络。返回 {ok, already, downloaded, reused, total, …错误字段}。
func ensure_group(group: String) -> Dictionary:
	transport.begin()
	if group.is_empty():
		return _fail("manifest", "组名不能为空", false)
	var reg_res := store.load_registry()
	if not reg_res.get("ok", false):
		return _fail("cache", String(reg_res.get("error", "")), false)
	var reg: Dictionary = reg_res.registry
	var active := String(reg.get("active_version", ""))
	if active.is_empty():
		return _fail("cache", "尚未安装任何版本，先执行 sync", false)
	return await _ensure_version_group(reg, active, group, true)


# ============================================================
# rollback
# ============================================================

## 回退到上一可用版本：纯离线，只交换登记表指针。
func rollback() -> Dictionary:
	transport.begin()
	var reg_res := store.load_registry()
	if not reg_res.get("ok", false):
		return _fail("cache", String(reg_res.get("error", "")), false)
	var reg: Dictionary = reg_res.registry
	var active := String(reg.get("active_version", ""))
	var previous := String(reg.get("previous_version", ""))
	if active.is_empty() or previous.is_empty():
		return _fail("cache", "没有可回退的版本（当前 %s）" % active, false)
	if not store.manifest_payload_exists(previous):
		return _fail("cache", "回退版本的清单载荷缺失（%s）" % previous, false)
	# 校验回退目标内容完整（离线，不下载）。
	var mres := _load_manifest_from_disk(reg, previous)
	if not mres.get("ok", false):
		return _fail("cache", "回退版本清单无效: %s" % String(mres.get("error", "")), false)
	var m: Dictionary = mres.manifest
	for f in _group_files(m, STARTUP_GROUP):
		if not store.has_blob_size(String(f.sha256), int(f.size)):
			return _fail("cache", "回退版本内容不完整（缺 %s）" % String(f.path), false)
	# 交换指针。
	reg["active_version"] = previous
	reg["previous_version"] = active
	(reg.versions as Dictionary)[previous]["groups"][STARTUP_GROUP] = true
	var save := store.save_registry(reg)
	if not save.get("ok", false):
		return _fail("disk", String(save.get("error", "")), false)
	return {"ok": true, "version": previous, "activated": true}


# ============================================================
# prune / 查询
# ============================================================

## 清理孤儿 blob（含临时文件）。保护集 = 全部项目登记表引用的哈希。
func prune_cache() -> Dictionary:
	var protected := store.collect_protected_shas()
	var res := store.prune(protected)
	if not res.get("ok", false):
		return _fail("cache", String(res.get("error", "")), false)
	var usage := store.blobs_usage()
	var out := {"ok": true, "removed": int(res.removed), "freed_bytes": int(res.freed_bytes),
		"scanned": int(res.scanned), "usage_bytes": usage}
	if max_cache_bytes >= 0 and usage > max_cache_bytes:
		out["ok"] = false
		out["error"] = "缓存预算不足：保留集 %d 字节超过预算 %d（多项目共享同一缓存时需上调预算）" % [usage, max_cache_bytes]
		out["stage"] = "cache"
		out["retryable"] = false
	return out


func cancel() -> void:
	transport.cancel()


func active_version() -> String:
	var reg_res := store.load_registry()
	if not reg_res.get("ok", false):
		return ""
	return String((reg_res.registry as Dictionary).get("active_version", ""))


func has_group(group: String) -> bool:
	var reg_res := store.load_registry()
	if not reg_res.get("ok", false):
		return false
	var reg: Dictionary = reg_res.registry
	var active := String(reg.get("active_version", ""))
	if active.is_empty():
		return false
	var versions: Dictionary = reg.get("versions", {})
	if not versions.has(active):
		return false
	var groups: Dictionary = (versions[active] as Dictionary).get("groups", {})
	return bool(groups.get(group, false))


## 离线读取当前激活状态（资源 API 用）：{ok, manifest, registry} / 错误。
func load_active_state() -> Dictionary:
	var reg_res := store.load_registry()
	if not reg_res.get("ok", false):
		return _fail("cache", String(reg_res.get("error", "")), false)
	var reg: Dictionary = reg_res.registry
	var active := String(reg.get("active_version", ""))
	if active.is_empty():
		return _fail("cache", "尚未安装任何版本", false)
	var mres := _load_manifest_from_disk(reg, active)
	if not mres.get("ok", false):
		return mres
	return {"ok": true, "manifest": mres.manifest, "registry": reg}


# ============================================================
# 内部：manifest 获取与校验
# ============================================================

## 拉取 + base64 解码 + 验签 + JSON 解析 + 结构校验。
func _fetch_and_validate_manifest(target: String) -> Dictionary:
	var fetched := await transport.get_json("/api/v1/content/%s/%s/%s/manifest" % [game_id, project_id, target])
	if not fetched.get("ok", false):
		return _transport_fail("manifest", fetched)
	var d: Dictionary = fetched.data
	var payload_b64 := String(d.get("payload", ""))
	var signature_b64 := String(d.get("signature", ""))
	if payload_b64.is_empty() or signature_b64.is_empty():
		return _fail("manifest", "manifest 响应缺少 payload/signature", false)
	var payload := Marshalls.base64_to_raw(payload_b64)
	if payload.is_empty():
		return _fail("manifest", "payload base64 解码失败", false)
	# 验签在一切内容处理之前（verify_signatures=false 仅供离线内容测试注毒）。
	if verify_signatures:
		var vres: Dictionary = Verifier.verify(payload, signature_b64, public_key_pem)
		if not vres.get("ok", false):
			return _fail("signature", String(vres.get("error", "")), false)
	var parsed = JSON.parse_string(payload.get_string_from_utf8())
	if parsed == null or not (parsed is Dictionary):
		return _fail("manifest", "payload 不是 JSON 对象", false)
	var expected := {"server_id": server_id, "game_id": game_id, "project_id": project_id, "version": target}
	var mres: Dictionary = manifest.validate_manifest(parsed, expected, sdk_version)
	if not mres.get("ok", false):
		var out := _fail("manifest", String(mres.get("error", "")), false)
		if mres.get("client_too_old", false):
			out["client_too_old"] = true
		return out
	return {"ok": true, "manifest": mres.manifest, "payload": payload}


## 从盘上读取版本清单并复核（登记表记 sha、结构与身份）。
func _load_manifest_from_disk(reg: Dictionary, version: String) -> Dictionary:
	var versions: Dictionary = reg.get("versions", {})
	if not versions.has(version):
		return _fail("cache", "登记表没有版本 %s" % version, false)
	var entry: Dictionary = versions[version]
	var res := store.load_manifest_payload(version)
	if not res.get("ok", false):
		return _fail("cache", String(res.get("error", "")), false)
	var want_sha := String(entry.get("manifest_sha256", ""))
	if not want_sha.is_empty() and String(res.sha256) != want_sha:
		return _fail("cache", "清单载荷哈希与登记表不符（可能被篡改）", false)
	var parsed = JSON.parse_string((res.bytes as PackedByteArray).get_string_from_utf8())
	if parsed == null or not (parsed is Dictionary):
		return _fail("cache", "清单载荷 JSON 解析失败", false)
	var expected := {"server_id": String(reg.get("server_id", "")), "game_id": String(reg.get("game_id", "")),
		"project_id": String(reg.get("project_id", "")), "version": version}
	var mres: Dictionary = manifest.validate_manifest(parsed, expected, sdk_version)
	if not mres.get("ok", false):
		return _fail("cache", "盘上清单校验失败: %s" % String(mres.get("error", "")), false)
	return {"ok": true, "manifest": mres.manifest, "payload": res.bytes}


# ============================================================
# 内部：安装与下载
# ============================================================

## 校验+落盘一个组的文件，然后原子更新登记表。
func _install_into_registry(reg: Dictionary, version: String, m: Dictionary, payload: PackedByteArray,
		group: String, files: Array) -> Dictionary:
	var dl := await _download_files(files, reg, version)
	if not dl.get("ok", false):
		return dl
	# 清单载荷就位。
	var saved := store.save_manifest_payload(version, payload)
	if not saved.get("ok", false):
		return _fail("disk", String(saved.get("error", "")), false)
	# 原子切换登记表。
	var versions: Dictionary = reg.get("versions", {})
	var entry: Dictionary = versions.get(version, {})
	var groups: Dictionary = entry.get("groups", {})
	groups[group] = true
	entry["groups"] = groups
	entry["entry"] = String(m.get("entry", ""))
	entry["manifest_sha256"] = String(saved.sha256)
	entry["installed_at"] = int(Time.get_unix_time_from_system())
	versions[version] = entry
	reg["versions"] = versions
	var old_active := String(reg.get("active_version", ""))
	if old_active != version:
		if not old_active.is_empty():
			reg["previous_version"] = old_active
		reg["active_version"] = version
	var save := store.save_registry(reg)
	if not save.get("ok", false):
		return _fail("disk", String(save.get("error", "")), false)
	return {"ok": true, "downloaded": int(dl.downloaded), "reused": int(dl.reused), "total": int(dl.total)}


## 空间预算 + 逐文件下载（哈希复核落盘）+ 进度回调。
## 失败返回 {ok:false, stage, error, retryable, resource_id?}；已成功文件保留（重试复用）。
func _download_files(files: Array, reg: Dictionary, version: String) -> Dictionary:
	var missing: Array = []
	var missing_bytes := 0
	var seen: Dictionary = {}
	for f in files:
		var sha := String(f.sha256)
		if seen.has(sha):
			continue
		seen[sha] = true
		if not store.has_blob_size(sha, int(f.size)):
			missing.append(f)
			missing_bytes += int(f.size)
	# 空间预算：磁盘剩余 + 缓存总预算（超限拒绝整包）。
	var usage := store.blobs_usage()
	if max_cache_bytes >= 0 and usage + missing_bytes > max_cache_bytes:
		return _fail("cache", "缓存预算不足：现有 %d + 待下 %d > 上限 %d" % [usage, missing_bytes, max_cache_bytes], false)
	if free_space_getter.is_valid():
		var free: int = int(free_space_getter.call())
		if free >= 0 and free < missing_bytes + DISK_RESERVE_BYTES:
			return _fail("disk", "磁盘空间不足（可用 %d，需要 %d 含预留）" % [free, missing_bytes + DISK_RESERVE_BYTES], true)
	# 逐文件。
	var downloaded := 0
	var reused := files.size() - missing.size()
	var done := reused
	_notify(done, files.size(), "")
	for f in missing:
		if transport.is_cancelled():
			return _fail("cancelled", "已取消", false, String(f.path))
		var sha := String(f.sha256)
		var size := int(f.size)
		var fetched := await transport.get_bytes("/api/v1/content/%s/%s/%s/blobs/%s" % [game_id, project_id, version, sha], size)
		if not fetched.get("ok", false):
			var err := _transport_fail("download", fetched)
			err["resource_id"] = String(f.path)
			return err
		var stored: Dictionary = store.store_blob(sha, fetched.bytes)
		if not stored.get("ok", false):
			var out := _fail(String(stored.get("stage", "disk")), String(stored.get("error", "")), false, String(f.path))
			return out
		downloaded += 1
		done += 1
		_notify(done, files.size(), String(f.path))
	return {"ok": true, "downloaded": downloaded, "reused": reused, "total": files.size()}


## 自愈式确保某版本某组完整（不写新版本、不重新激活）。
func _ensure_version_group(reg: Dictionary, version: String, group: String, save_registry_on_change: bool) -> Dictionary:
	var mres := _load_manifest_from_disk(reg, version)
	if not mres.get("ok", false):
		var out := _fail("cache", String(mres.get("error", "")), false)
		out["healable"] = false
		return out
	var m: Dictionary = mres.manifest
	var files: Array = _group_files(m, group)
	if files.is_empty():
		var out := _fail("manifest", "清单没有组 %s" % group, false)
		out["healable"] = false
		return out
	var versions: Dictionary = reg.get("versions", {})
	var entry: Dictionary = versions.get(version, {})
	var groups: Dictionary = entry.get("groups", {})
	var already := bool(groups.get(group, false))
	# 已登记且盘上完整：零网络返回。
	var complete := true
	for f in files:
		if not store.has_blob_size(String(f.sha256), int(f.size)):
			complete = false
			break
	if already and complete:
		return {"ok": true, "already": true, "downloaded": 0, "reused": files.size(), "total": files.size(),
			"healable": true}
	var downloaded := 0
	var reused := files.size()
	if not complete:
		var dl := await _download_files(files, reg, version)
		if not dl.get("ok", false):
			dl["healable"] = true
			return dl
		downloaded = int(dl.downloaded)
		reused = int(dl.reused)
	if not already:
		groups[group] = true
		entry["groups"] = groups
		versions[version] = entry
		reg["versions"] = versions
		if save_registry_on_change:
			var save := store.save_registry(reg)
			if not save.get("ok", false):
				return _fail("disk", String(save.get("error", "")), false)
	return {"ok": true, "already": already and complete, "downloaded": downloaded,
		"reused": reused, "total": files.size(), "healable": true}


# ============================================================
# 内部：工具
# ============================================================

func _group_files(m: Dictionary, group: String) -> Array:
	var out: Array = []
	for f in m.get("files", []):
		if String(f.get("group", STARTUP_GROUP)) == group:
			out.append(f)
	return out


func _notify(done: int, total: int, path: String) -> void:
	if progress_cb.is_valid():
		progress_cb.call(done, total, path)


func _fail(stage: String, error: String, retryable: bool, resource_id: String = "") -> Dictionary:
	var out := {"ok": false, "stage": stage, "error": error, "retryable": retryable}
	if not resource_id.is_empty():
		out["resource_id"] = resource_id
	return out


func _transport_fail(stage: String, t: Dictionary) -> Dictionary:
	var retryable := true
	if String(t.get("kind", "")) == "http":
		retryable = false
	if bool(t.get("cancelled", false)):
		return _fail("cancelled", String(t.get("error", "已取消")), false)
	var err := _fail(stage, String(t.get("error", "")), retryable)
	err["kind"] = String(t.get("kind", ""))
	return err


## 离线降级前的本地完整性复核：激活版本清单 + 启动组逐文件哈希验证（读回复核）。
## 返回 {ok, version, files}；不完整时 {ok:false, stage, error}。
func verify_local_startup() -> Dictionary:
	var reg_res := store.load_registry()
	if not reg_res.get("ok", false):
		return {"ok": false, "stage": "cache", "error": String(reg_res.get("error", ""))}
	var reg: Dictionary = reg_res.registry
	var active := String(reg.get("active_version", ""))
	if active.is_empty():
		return {"ok": false, "stage": "cache", "error": "无激活版本"}
	var mres := _load_manifest_from_disk(reg, active)
	if not mres.get("ok", false):
		return {"ok": false, "stage": "cache", "error": String(mres.get("error", ""))}
	var m: Dictionary = mres.manifest
	var files: Array = _group_files(m, STARTUP_GROUP)
	if files.is_empty():
		return {"ok": false, "stage": "cache", "error": "激活版本启动组为空"}
	var checked := 0
	for f in files:
		var bres := store.get_blob_bytes(String(f.sha256))
		if not bres.get("ok", false):
			return {"ok": false, "stage": String(bres.get("stage", "cache")),
				"error": "启动组文件 %s 不可用: %s" % [String(f.get("path", "")), String(bres.get("error", ""))]}
		checked += 1
	return {"ok": true, "version": active, "files": checked}
