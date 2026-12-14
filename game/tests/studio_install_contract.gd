## studio_install_contract.gd — 安装核心与离线战役恢复契约
## 覆盖：manifest v1 纯逻辑校验 / 路径与 SHA-256 规则 / 大小上限 / 哈希缓存 /
## 安装成功布局与入口加载（经 BattlefieldLoader 真实管线）/ 缓存复用免下载 /
## 失败回滚（不覆盖已有安装）/ server·project·version 三级隔离 / 幂等重装。
## 运行：godot --headless --path . --script res://tests/studio_install_contract.gd

extends SceneTree

const CampaignFixture := preload("res://tests/studio_campaign_fixture.gd")

const ManifestScript := preload("res://scripts/studio/studio_manifest.gd")
const CacheScript := preload("res://scripts/studio/studio_blob_cache.gd")
const InstallerScript := preload("res://scripts/studio/studio_installer.gd")
const SessionScript := preload("res://scripts/campaign/campaign_session.gd")
const SrpgAdapter := preload("res://scripts/campaign/srpg_campaign_adapter.gd")

## 本机（Windows workspace-write 沙箱）user:// 不可写；模块默认 user:// 是产品语义，
## 测试注入 res://.tmp/（项目跨机调试目录，gitignore，源码模式下可写）。
const TMP := "res://.tmp/studio_install_contract_tmp"

var _fails: Array[String] = []
var _checks := 0

var cache: StudioBlobCache
var installer: StudioInstaller

# fetch 桩：_blobs 为成功集，_fetch_errors 标记特定哈希失败（模拟断网）
var _blobs := {}
var _fetch_errors := {}
var _fetch_calls := 0


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	_setup()
	_test_manifest_scalar_and_capability_rules()
	_test_path_rules()
	_test_sha_rules()
	_test_size_and_media_rules()
	_test_cache_roundtrip_and_rejects()
	_test_install_success_layout_and_load()
	_test_cache_reuse_skips_fetch()
	_test_bad_blob_and_fetch_rollback()
	_test_entry_reject_leaves_no_registry()
	_test_failed_upgrade_keeps_active()
	_test_obsolete_active_version()
	_test_restore_installed_campaign()
	_test_isolation_servers_projects_versions()
	_test_reinstall_idempotent()
	_teardown()
	if _fails.is_empty():
		print("STUDIO_INSTALL_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		push_error("STUDIO_INSTALL_CONTRACT_FAIL count=%d" % _fails.size())
		quit(1)


func _expect(cond: bool, msg: String) -> void:
	_checks += 1
	if not cond:
		_fails.append(msg)
		push_error("STUDIO_INSTALL_CONTRACT_FAIL: " + msg)


# ============================================================
# 夹具
# ============================================================

func _setup() -> void:
	CacheScript.remove_tree(TMP)
	cache = CacheScript.new()
	cache.base_dir = TMP.path_join("cache")
	installer = InstallerScript.new()
	installer.projects_dir = TMP.path_join("projects")
	installer.cache = cache


func _teardown() -> void:
	CacheScript.remove_tree(TMP)


func _fetch(sha: String) -> Dictionary:
	_fetch_calls += 1
	if _fetch_errors.has(sha):
		return {"ok": false, "error": String(_fetch_errors[sha])}
	if _blobs.has(sha):
		return {"ok": true, "bytes": _blobs[sha]}
	return {"ok": false, "error": "断网（测试桩未提供该哈希）"}


## 最小合法战役。
func _campaign_text(id := "studio_probe_map") -> String:
	return CampaignFixture.entry_text(id)


## 内容表 path→text → files 数组（自动算 sha/size，mediaType 统一 JSON）。
func _files_from_contents(contents: Dictionary, media := "application/json") -> Array:
	var files := [CampaignFixture.file_record(CampaignFixture.LEVEL_PATH, CampaignFixture.level_text())]
	for path in contents:
		var b: PackedByteArray = String(contents[path]).to_utf8_buffer()
		files.append({"path": path, "sha256": ManifestScript.sha256_hex(b), "size": b.size(), "mediaType": media})
	return files


## 把内容登记进 fetch 桩（服务器侧语义）。
func _serve(contents: Dictionary) -> void:
	var level := CampaignFixture.level_text().to_utf8_buffer()
	_blobs[ManifestScript.sha256_hex(level)] = level
	for path in contents:
		var b: PackedByteArray = String(contents[path]).to_utf8_buffer()
		_blobs[ManifestScript.sha256_hex(b)] = b


func _base_manifest() -> Dictionary:
	return {
		"schemaVersion": 1,
		"projectId": "proj-alpha",
		"version": "1",
		"draftRevision": 5,
		"requires": ["battlefield.b2.v1", "builtin.content.v1"],
		"entry": {"kind": "campaign", "path": "campaign/campaign.json"},
		"files": _files_from_contents({"campaign/campaign.json": _campaign_text()}),
	}


func _install_ok(manifest: Dictionary, server := "srv-main") -> Dictionary:
	return installer.install(server, manifest, Callable(self, "_fetch"))


# ============================================================
# 1) manifest 纯逻辑校验
# ============================================================

func _test_manifest_scalar_and_capability_rules() -> void:
	var good: Dictionary = ManifestScript.validate_manifest(_base_manifest())
	_expect(bool(good.get("ok", false)), "合法 manifest 应通过: %s" % good)
	if bool(good.get("ok", false)):
		var m: Dictionary = good["manifest"]
		_expect(String(m["project_id"]) == "proj-alpha", "规范化 project_id")
		_expect(String(m["version"]) == "1", "规范化 version")
		_expect(int(m["draft_revision"]) == 5, "规范化 draft_revision")
		_expect((m["requires"] as Array).size() == 2, "规范化 requires")
		_expect(String((m["entry"] as Dictionary)["path"]) == "campaign/campaign.json", "规范化 entry")
		var files: Array = m["files"]
		_expect(files.size() == 2 and String((files[0] as Dictionary)["media_type"]) == "application/json",
			"规范化 files[0].media_type")
	# 标量字段逐项拒
	var cases := [
		["schemaVersion", 2], ["schemaVersion", null], ["projectId", ""], ["projectId", null],
		["version", ""], ["draftRevision", 0], ["draftRevision", 1.5],
	]
	for c in cases:
		var m := _base_manifest()
		if c[1] == null:
			m.erase(c[0])
		else:
			m[c[0]] = c[1]
		var r: Dictionary = ManifestScript.validate_manifest(m)
		_expect(not bool(r.get("ok", false)), "字段 %s=%s 应被拒绝" % [c[0], str(c[1])])
	# 能力白名单
	var m2 := _base_manifest()
	m2.erase("requires")
	_expect(not bool(ManifestScript.validate_manifest(m2).get("ok", false)), "缺 requires 应拒")
	m2 = _base_manifest()
	m2["requires"] = []
	_expect(not bool(ManifestScript.validate_manifest(m2).get("ok", false)), "空 requires 应拒")
	m2 = _base_manifest()
	m2["requires"] = ["battlefield.b2.v1", "foo.v9"]
	_expect(not bool(ManifestScript.validate_manifest(m2).get("ok", false)), "未知能力应拒")
	m2 = _base_manifest()
	m2["requires"] = ["builtin.content.v1", "builtin.content.v1"]
	_expect(not bool(ManifestScript.validate_manifest(m2).get("ok", false)), "重复能力应拒")
	# 入口
	m2 = _base_manifest()
	(m2["entry"] as Dictionary)["kind"] = "battlefield"
	_expect(not bool(ManifestScript.validate_manifest(m2).get("ok", false)), "旧单场战斗入口应拒")
	m2 = _base_manifest()
	(m2["entry"] as Dictionary)["kind"] = "scene"
	_expect(not bool(ManifestScript.validate_manifest(m2).get("ok", false)), "entry.kind=scene 应拒")
	m2 = _base_manifest()
	(m2["entry"] as Dictionary)["path"] = "maps/nope.json"
	_expect(not bool(ManifestScript.validate_manifest(m2).get("ok", false)), "entry.path 不在 files 应拒")
	m2 = _base_manifest()
	m2.erase("entry")
	_expect(not bool(ManifestScript.validate_manifest(m2).get("ok", false)), "缺 entry 应拒")
	m2 = _base_manifest()
	m2["files"] = []
	_expect(not bool(ManifestScript.validate_manifest(m2).get("ok", false)), "空 files 应拒")


# ============================================================
# 2) 路径规则
# ============================================================

func _test_path_rules() -> void:
	_expect(ManifestScript.validate_path("campaign/campaign.json") == "", "正常相对路径应合法")
	var bad_paths := ["../evil", "a/../../b", "..", "/abs", "C:/x", "http://x/y",
		"user://saves", "a//b", "a/b/", "", "a\\b", "./x"]
	for p in bad_paths:
		_expect(ManifestScript.validate_path(p) != "", "路径应被拒绝: '%s'" % p)
	# manifest 层路径重复拒绝
	var m := _base_manifest()
	var files: Array = m["files"]
	var dup: Dictionary = (files[0] as Dictionary).duplicate()
	files.append(dup)
	_expect(not bool(ManifestScript.validate_manifest(m).get("ok", false)), "files 路径重复应拒")
	# 危险路径进 files 被拒（防 zip-slip 式逃逸）
	m = _base_manifest()
	m["files"] = _files_from_contents({"../escape.json": "{}"})
	_expect(not bool(ManifestScript.validate_manifest(m).get("ok", false)), "上跳路径应拒")


# ============================================================
# 3) SHA-256 规则
# ============================================================

func _test_sha_rules() -> void:
	var real := ManifestScript.sha256_hex("abc".to_utf8_buffer())
	_expect(String(ManifestScript.validate_sha256(real)) == "", "真实小写 sha256 应合法")
	var bad := [real.to_upper(), real.substr(0, 63), real.replace("a", "g"), ""]
	for s in bad:
		_expect(String(ManifestScript.validate_sha256(s)) != "", "sha 应被拒绝: '%s…'" % String(s).substr(0, 10))
	# manifest 层坏哈希被拒
	var m := _base_manifest()
	(m["files"] as Array)[0]["sha256"] = real.to_upper()
	_expect(not bool(ManifestScript.validate_manifest(m).get("ok", false)), "大写 sha256 应拒")


# ============================================================
# 4) 大小上限与 mediaType
# ============================================================

func _test_size_and_media_rules() -> void:
	var m := _base_manifest()
	(m["files"] as Array)[0]["size"] = -1
	_expect(not bool(ManifestScript.validate_manifest(m).get("ok", false)), "负 size 应拒")
	# 上限已移除：大文件（如 64 MiB 语音样本）放行，不再有单文件/总量预算。
	m = _base_manifest()
	(m["files"] as Array)[0]["size"] = 64 * 1024 * 1024
	_expect(bool(ManifestScript.validate_manifest(m).get("ok", false)), "大文件无预算放行")
	# 文件数无预算：大量条目（哈希/媒体类型合法，含入口文件）放行。
	var many := _base_manifest()
	var many_files: Array = (many["files"] as Array).duplicate(true)
	for i in 400:
		many_files.append({"path": "maps/f%d.json" % i, "sha256": "a".repeat(64), "size": 1, "mediaType": "application/json"})
	many["files"] = many_files
	_expect(bool(ManifestScript.validate_manifest(many).get("ok", false)), "大量文件条目无预算放行")
	m = _base_manifest()
	(m["files"] as Array)[0]["mediaType"] = ""
	_expect(not bool(ManifestScript.validate_manifest(m).get("ok", false)), "空 mediaType 应拒")


# ============================================================
# 5) 哈希缓存
# ============================================================

func _test_cache_roundtrip_and_rejects() -> void:
	var b := "hello studio".to_utf8_buffer()
	var sha := ManifestScript.sha256_hex(b)
	var r: Dictionary = cache.store(sha, b)
	_expect(bool(r.get("ok", false)), "store 应成功: %s" % r)
	_expect(cache.has_blob(sha), "store 后 has_blob")
	var gb: Dictionary = cache.get_bytes(sha)
	_expect(bool(gb.get("ok", false)) and (gb["bytes"] as PackedByteArray) == b, "get_bytes 往返一致")
	# 幂等
	var r2: Dictionary = cache.store(sha, b)
	_expect(bool(r2.get("ok", false)) and bool(r2.get("cached", false)), "重复 store 幂等")
	# 声明哈希与内容不符
	var r3: Dictionary = cache.store("b".repeat(64), b)
	_expect(not bool(r3.get("ok", false)), "哈希与内容不符应拒")
	# 坏格式哈希（路径注入）拒
	_expect(not bool(cache.store("../../evil", b).get("ok", false)), "注入式哈希应拒")
	_expect(not cache.has_blob("../../evil"), "注入式哈希 has_blob 应 false")
	# 未命中
	_expect(not bool(cache.get_bytes("c".repeat(64)).get("ok", false)), "未命中 get_bytes 应失败")


# ============================================================
# 6) 安装成功：布局 + 登记 + 入口加载
# ============================================================

func _test_install_success_layout_and_load() -> void:
	_serve({"campaign/campaign.json": _campaign_text()})
	var r := _install_ok(_base_manifest(), "srv-ok")
	_expect(bool(r.get("ok", false)), "安装应成功: %s" % r)
	if not bool(r.get("ok", false)):
		return
	var vd := String(r["version_dir"])
	_expect(FileAccess.file_exists(vd.path_join("manifest.json")), "manifest.json 落盘")
	_expect(FileAccess.file_exists(vd.path_join("campaign/campaign.json")), "发布文件按相对路径落盘")
	_expect(installer.active_version("srv-ok", "proj-alpha") == "1", "安装后 active_version")
	_expect((installer.installed_versions("srv-ok", "proj-alpha") as Array).has("1"), "登记版本列表")
	var reg: Dictionary = installer.installed_registry("srv-ok", "proj-alpha")
	_expect(bool(reg.get("ok", false)), "登记表可读")
	if bool(reg.get("ok", false)):
		var v1: Dictionary = ((reg["registry"] as Dictionary)["versions"] as Dictionary)["1"]
		_expect(int(v1["draft_revision"]) == 5, "登记 draft_revision")
	var l: Dictionary = installer.load_entry_chapter("srv-ok", "proj-alpha")
	_expect(bool(l.get("ok", false)), "已安装战役应可加载: %s" % l)
	if l.get("ok", false):
		_expect(l["campaign_document"]["levels"][0]["id"] == "studio_probe_map", "战役关卡 ID 保留")
		var chapter: Dictionary = installer.load_campaign_level(l, CampaignFixture.LEVEL_PATH).get("chapter", {})
		_expect(chapter.get("width") == 3 and chapter.get("height") == 2, "战场尺寸")
		_expect(chapter.get("playerUnits", []).size() == 1 and chapter.get("enemyUnits", []).size() == 1, "双方单位数")


# ============================================================
# 7) 缓存复用：命中即不下载
# ============================================================

func _test_cache_reuse_skips_fetch() -> void:
	var common := _campaign_text("studio_shared")
	var only_a := _campaign_text("studio_only_a")
	var only_b := _campaign_text("studio_only_b")
	_serve({"common/entry.json": common, "a/extra.json": only_a, "b/extra.json": only_b})
	var ma := _base_manifest()
	ma["projectId"] = "proj-share-a"
	(ma["entry"] as Dictionary)["path"] = "common/entry.json"
	ma["files"] = _files_from_contents({"common/entry.json": common, "a/extra.json": only_a})
	var mb := _base_manifest()
	mb["projectId"] = "proj-share-b"
	(mb["entry"] as Dictionary)["path"] = "common/entry.json"
	mb["files"] = _files_from_contents({"common/entry.json": common, "b/extra.json": only_b})
	_expect(bool(_install_ok(ma, "srv-share").get("ok", false)), "首个项目安装")
	_fetch_calls = 0
	var rb := _install_ok(mb, "srv-share")
	_expect(bool(rb.get("ok", false)), "第二个项目安装: %s" % rb)
	_expect(_fetch_calls == 1, "共享 blob 只应新下载 1 个（实际 %d）" % _fetch_calls)


# ============================================================
# 8) 失败回滚：fetch/字节校验失败不留任何安装态
# ============================================================

func _test_bad_blob_and_fetch_rollback() -> void:
	# 8a) 断网：fetch 对该哈希报错
	var text := _campaign_text("studio_net")
	var b := text.to_utf8_buffer()
	var m := _base_manifest()
	m["projectId"] = "proj-net"
	m["files"] = [{"path": "campaign/campaign.json", "sha256": ManifestScript.sha256_hex(b), "size": b.size(), "mediaType": "application/json"}]
	_fetch_errors[ManifestScript.sha256_hex(b)] = "连接重置"
	var r := _install_ok(m, "srv-rollback")
	_expect(not bool(r.get("ok", false)) and String(r.get("stage", "")) == "fetch", "断网应 stage=fetch")
	_expect(not DirAccess.dir_exists_absolute(TMP.path_join("projects").path_join(InstallerScript._safe_dir("srv-rollback")).path_join(InstallerScript._safe_dir("proj-net"))), "断网失败不应创建项目目录")
	_fetch_errors.clear()
	# 8b) 字节数与清单不符
	var short := b.slice(0, b.size() - 3)
	_blobs[ManifestScript.sha256_hex(b)] = short
	var r2 := _install_ok(m, "srv-rollback")
	_expect(not bool(r2.get("ok", false)) and String(r2.get("stage", "")) == "blob", "截断字节应 stage=blob")
	# 8c) 哈希与内容不符（长度一致内容变：studio_net→studio_mut 等长替换）
	var mutated := text.replace("studio_net", "studio_mut").to_utf8_buffer()
	_blobs[ManifestScript.sha256_hex(b)] = mutated
	var r3 := _install_ok(m, "srv-rollback")
	_expect(not bool(r3.get("ok", false)) and String(r3.get("stage", "")) == "blob", "内容哈希不符应 stage=blob")
	_blobs[ManifestScript.sha256_hex(b)] = b  # 恢复正确内容供后续用
	var reg: Dictionary = installer.installed_registry("srv-rollback", "proj-net")
	_expect(not bool(reg.get("ok", false)) and bool(reg.get("missing", false)), "失败后无登记表")



# ============================================================
# 9) 入口验证失败：无登记
# ============================================================

func _test_entry_reject_leaves_no_registry() -> void:
	# 9a) 坏战场：未知地形字母（BattlefieldLoader 拒绝）
	var bad_battle := JSON.stringify({
		"id": "studio_bad", "name": "坏战场",
		"rows": ["xyz"],
		"playerUnits": [{"class": "archer", "x": 0, "y": 0}],
		"enemyUnits": [{"class": "berserker", "x": 2, "y": 0}],
	})
	_serve({"campaign/campaign.json": bad_battle})
	var m := _base_manifest()
	m["projectId"] = "proj-bad-entry"
	m["files"] = _files_from_contents({"campaign/campaign.json": bad_battle})
	var r := _install_ok(m, "srv-entry")
	_expect(not bool(r.get("ok", false)) and String(r.get("stage", "")) == "entry", "坏战场应 stage=entry: %s" % r)
	# 9b) entry 非 JSON mediaType
	var good2 := _campaign_text("studio_mt")
	_serve({"campaign/campaign.json": good2})
	var m2 := _base_manifest()
	m2["projectId"] = "proj-mt"
	m2["files"] = _files_from_contents({"campaign/campaign.json": good2}, "text/plain")
	var r2 := _install_ok(m2, "srv-entry")
	_expect(not bool(r2.get("ok", false)) and String(r2.get("stage", "")) == "entry", "entry mediaType 非 JSON 应拒")
	var reg: Dictionary = installer.installed_registry("srv-entry", "proj-bad-entry")
	_expect(not bool(reg.get("ok", false)), "入口失败后无登记")
	var versions_root := TMP.path_join("projects").path_join(InstallerScript._safe_dir("srv-entry")).path_join(InstallerScript._safe_dir("proj-bad-entry")).path_join("versions")
	if DirAccess.dir_exists_absolute(versions_root):
		var dir := DirAccess.open(versions_root)
		dir.list_dir_begin()
		var n := dir.get_next()
		var leftovers: Array[String] = []
		while not n.is_empty():
			if n != "." and n != "..":
				leftovers.append(n)
			n = dir.get_next()
		dir.list_dir_end()
		_expect(leftovers.is_empty(), "入口失败不应残留版本目录/tmp: %s" % ", ".join(leftovers))


# ============================================================
# 10) 失败不覆盖已有安装（升级失败回滚）
# ============================================================

func _test_failed_upgrade_keeps_active() -> void:
	var t1 := _campaign_text("studio_up_v1")
	_serve({"campaign/campaign.json": t1})
	var m1 := _base_manifest()
	m1["projectId"] = "proj-up"
	m1["files"] = _files_from_contents({"campaign/campaign.json": t1})
	var r1 := _install_ok(m1, "srv-up")
	_expect(bool(r1.get("ok", false)), "v1 安装: %s" % r1)
	var t2 := _campaign_text("studio_up_v2")
	var b2 := t2.to_utf8_buffer()
	var m2 := _base_manifest()
	m2["projectId"] = "proj-up"
	m2["version"] = "2"
	m2["files"] = _files_from_contents({CampaignFixture.ENTRY_PATH: t2})
	# v2 拉取失败
	_fetch_errors[ManifestScript.sha256_hex(b2)] = "超时"
	var rf := _install_ok(m2, "srv-up")
	_expect(not bool(rf.get("ok", false)) and String(rf.get("stage", "")) == "fetch", "v2 断网应失败")
	_expect(installer.active_version("srv-up", "proj-up") == "1", "失败后 active 仍 v1")
	var l1: Dictionary = installer.load_entry_chapter("srv-up", "proj-up")
	_expect(bool(l1.get("ok", false)) and String(l1["campaign_document"]["levels"][0]["id"]) == "studio_up_v1", "v1 入口仍可用")
	# v2 字节损坏
	_fetch_errors.clear()
	_blobs[ManifestScript.sha256_hex(b2)] = b2.slice(0, b2.size() - 1)
	var rf2 := _install_ok(m2, "srv-up")
	_expect(not bool(rf2.get("ok", false)), "v2 坏字节应失败")
	_expect(installer.active_version("srv-up", "proj-up") == "1", "坏字节后 active 仍 v1")
	# v2 修复后成功，双版本并存可切换
	_blobs[ManifestScript.sha256_hex(b2)] = b2
	var r2 := _install_ok(m2, "srv-up")
	_expect(bool(r2.get("ok", false)), "v2 修复后应成功: %s" % r2)
	_expect(installer.active_version("srv-up", "proj-up") == "2", "v2 安装后 active=v2")
	var vers := installer.installed_versions("srv-up", "proj-up")
	_expect((vers as Array).has("1") and (vers as Array).has("2"), "双版本并存")
	_expect(String(installer.load_entry_chapter("srv-up", "proj-up", "1")["campaign_document"]["levels"][0]["id"]) == "studio_up_v1", "指定 v1 加载")
	_expect(String(installer.load_entry_chapter("srv-up", "proj-up", "2")["campaign_document"]["levels"][0]["id"]) == "studio_up_v2", "指定 v2 加载")
	var sw := installer.set_active_version("srv-up", "proj-up", "1")
	_expect(bool(sw.get("ok", false)) and installer.active_version("srv-up", "proj-up") == "1", "切回 active=v1")
	var sw2 := installer.set_active_version("srv-up", "proj-up", "9")
	_expect(not bool(sw2.get("ok", false)), "切到未登记版本应拒")


func _test_obsolete_active_version() -> void:
	var registry: Dictionary = installer.installed_registry("srv-up", "proj-up").get("registry", {})
	if not registry.has("versions"):
		_expect(false, "需要已有两个战役版本的安装记录")
		return
	registry["versions"]["3"] = {"entry": {"kind": "battlefield"}}
	registry["active_version"] = "3"
	_expect(installer._write_registry("srv-up", "proj-up", registry).get("ok", false), "准备混合版本登记")
	_expect(installer.active_version("srv-up", "proj-up") == "2", "旧激活指针回退到最新战役")
	_expect(installer.installed_versions("srv-up", "proj-up").size() == 2, "旧单场版本不进已安装战役版本表")
	_expect(installer.load_entry_chapter("srv-up", "proj-up").get("version") == "2", "默认游玩加载最新战役")
	_expect(not installer.load_entry_chapter("srv-up", "proj-up", "3").get("ok", false), "显式加载旧单场必须失败")
	_expect(not installer.set_active_version("srv-up", "proj-up", "3").get("ok", false), "旧单场不能重新激活")
	var unchanged: Dictionary = installer.installed_registry("srv-up", "proj-up")["registry"]
	_expect(unchanged["active_version"] == "3" and unchanged["versions"].has("3"), "读取不修改历史登记")


func _test_restore_installed_campaign() -> void:
	var save_dir := TMP.path_join("saves")
	var session := SessionScript.new()
	session.configure_store_dir(save_dir)
	session.restore_installed_campaign(installer)
	_expect(not session.is_studio_campaign(), "只安装过且没有存档的版本不会自动进入")
	var installed := installer.load_entry_chapter("srv-up", "proj-up", "1")
	var opened := session.open_studio_campaign(installed, func(source: String) -> Dictionary:
		return installer.load_campaign_level(installed, source))
	_expect(opened.get("ok", false), "进入已安装的 v1 战役")
	var created := session.create_profile("离线战役")
	_expect(created.get("ok", false), "创建 v1 存档")
	var chapter := SrpgAdapter.chapter_model(session, "studio_up_v1")
	_expect(chapter.get("load_ok", false), "出征界面通过已安装战役读取关卡：%s" % chapter.get("load_error", ""))
	_expect(session.prepare_battle("studio_up_v1").get("ok", false), "出征后保留挂起战斗")
	var legacy := save_dir.path_join("studio").path_join(JSON.stringify(["srv-up", "proj-up", "1"]).sha256_text())
	_expect(DirAccess.rename_absolute(session.base_dir, legacy) == OK, "模拟旧版独立进度目录")
	session.leave_studio_campaign()
	session.free()

	var restarted := SessionScript.new()
	restarted.configure_store_dir(save_dir)
	restarted.restore_installed_campaign(installer)
	_expect(not restarted.is_studio_campaign(), "未选择档案时不扫描其他项目进度")
	restarted.restore_installed_campaign(installer, ["srv-up", "proj-up", "1"])
	_expect(restarted.is_studio_campaign(), "冷启动恢复已安装战役")
	var loaded := restarted.load_profile(str(created.get("profile_id", "")))
	_expect(loaded.get("ok", false), "从恢复后的版本目录读取原进度")
	var map := SrpgAdapter.worldmap_model(restarted)
	_expect(map.current_chapter_id == "studio_up_v2", "旧选择自动应用同项目最新关卡")
	_expect(restarted.get_interrupted_battle().get("level_id") == "studio_up_v1", "恢复挂起战斗")
	var other := installer.load_entry_chapter("srv-up", "proj-up", "2")
	other.project_id = "another-project"
	_expect(restarted.open_installed_campaign(installer, other).ok, "切换另一项目")
	_expect(restarted.get_profile().is_empty() and restarted.list_profiles().is_empty(), "切换后列表与内存均隔离")
	_expect(not restarted.load_profile(created.profile_id).ok, "禁止跨项目按 ID 读取")
	restarted.leave_studio_campaign()
	restarted.free()


# ============================================================
# 11) server / project / version 三级隔离
# ============================================================

func _test_isolation_servers_projects_versions() -> void:
	var t := _campaign_text("studio_iso")
	_serve({"campaign/campaign.json": t})
	var m := _base_manifest()
	m["projectId"] = "proj-iso"
	m["files"] = _files_from_contents({"campaign/campaign.json": t})
	_expect(bool(_install_ok(m, "srv-a").get("ok", false)), "srv-a 安装")
	_expect(bool(_install_ok(m, "srv-b").get("ok", false)), "srv-b 安装（同 projectId）")
	var ra: Dictionary = installer.installed_registry("srv-a", "proj-iso")
	var rb: Dictionary = installer.installed_registry("srv-b", "proj-iso")
	_expect(bool(ra.get("ok", false)) and bool(rb.get("ok", false)), "两侧登记表均可读")
	# 独立写互不影响
	_expect(bool(installer.set_active_version("srv-a", "proj-iso", "1").get("ok", false)), "srv-a 切换")
	var m2 := _base_manifest()
	m2["projectId"] = "proj-iso2"
	m2["version"] = "7"
	m2["files"] = _files_from_contents({"campaign/campaign.json": t})
	_expect(bool(_install_ok(m2, "srv-a").get("ok", false)), "同 server 不同项目安装")
	_expect(installer.active_version("srv-a", "proj-iso2") == "7" and installer.active_version("srv-a", "proj-iso") == "1",
		"同 server 项目间 active 隔离")
	# 目录物理隔离
	var pa := TMP.path_join("projects").path_join(InstallerScript._safe_dir("srv-a")).path_join(InstallerScript._safe_dir("proj-iso"))
	var pb := TMP.path_join("projects").path_join(InstallerScript._safe_dir("srv-b")).path_join(InstallerScript._safe_dir("proj-iso"))
	_expect(pa != pb, "不同 server 目录不同")
	_expect(FileAccess.file_exists(pa.path_join("installed.json")) and FileAccess.file_exists(pb.path_join("installed.json")),
		"两侧 installed.json 独立存在")


# ============================================================
# 12) 幂等重装
# ============================================================

func _test_reinstall_idempotent() -> void:
	var t := _campaign_text("studio_idem")
	_serve({"campaign/campaign.json": t})
	var m := _base_manifest()
	m["projectId"] = "proj-idem"
	m["files"] = _files_from_contents({"campaign/campaign.json": t})
	var r1 := _install_ok(m, "srv-idem")
	_expect(bool(r1.get("ok", false)) and not bool(r1.get("reused", false)), "首装非 reused")
	var r2 := _install_ok(m, "srv-idem")
	_expect(bool(r2.get("ok", false)) and bool(r2.get("reused", false)), "重装应 reused: %s" % r2)
	_expect((installer.installed_versions("srv-idem", "proj-idem") as Array).size() == 1, "版本目录只有一份")
	var versions_root := TMP.path_join("projects").path_join(InstallerScript._safe_dir("srv-idem")).path_join(InstallerScript._safe_dir("proj-idem")).path_join("versions")
	var dir := DirAccess.open(versions_root)
	dir.list_dir_begin()
	var n := dir.get_next()
	var leftovers: Array[String] = []
	while not n.is_empty():
		if n != "." and n != "..":
			leftovers.append(n)
		n = dir.get_next()
	dir.list_dir_end()
	_expect(leftovers.size() == 1, "重装后无 tmp/old 残留: %s" % ", ".join(leftovers))
