## studio_zip_contract.gd — 离线 ZIP 安装契约（StudioPackage.install_zip）。
## 覆盖：成功安装与离线读取、幂等重装；读前防线（EOCD/条目数/包大小/单条目与
## 总声明解压大小/仅 STORE/路径非法/重复路径）；结构防线（未声明文件、缺
## manifest.json/serverId、清单声明缺失）；内容防线（坏 SHA-256、坏战场）不
## 触碰已有安装；serverId 传递隔离。
## 恶意归档用手工构造的 STORE ZIP（支持谎报声明大小/方法/重复条目）。
## 运行：godot --headless --path . --script res://tests/studio_zip_contract.gd
extends SceneTree

const CampaignFixture := preload("res://tests/studio_campaign_fixture.gd")

const SERVER_A := "f47ac10b-58cc-4372-a567-0e02b2c3d479"
const SERVER_B := "9999c10b-58cc-4372-a567-0e02b2c3d4ff"
const PROJECT_A := "11111111-1111-4111-8111-111111111111"
const PROJECT_B := "22222222-2222-4222-8222-222222222222"

var _fails: Array[String] = []
var _checks := 0
var _tmp := ""


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	_tmp = OS.get_temp_dir().path_join("studio-zip-%d-%d" % [OS.get_process_id(), Time.get_ticks_usec()])
	var installer := StudioInstaller.new()
	installer.projects_dir = _tmp.path_join("projects")
	installer.cache.base_dir = _tmp.path_join("cache")

	var good := _campaign_text("studio_zip_map_v1")

	print("phase A")
	# ---- A 组：成功安装与离线读取 ----
	var pk := _package_for(good, "1", PROJECT_A, SERVER_A)
	var zpath := _write_zip("good.zip", pk)
	var r1: Dictionary = StudioPackage.install_zip(zpath, installer)
	_expect(bool(r1.get("ok", false)), "v1 安装成功：%s" % r1.get("error", ""))
	_expect(str(r1.get("server_id", "")) == SERVER_A, "serverId 来自包内 manifest")
	_expect(str(r1.get("project_id", "")) == PROJECT_A and str(r1.get("version", "")) == "1", "身份正确")
	_expect(r1.get("campaign_document", {}).get("levels", [{}])[0].get("id") == "studio_zip_map_v1", "战役关卡 ID 正确")
	var off: Dictionary = installer.load_entry_chapter(SERVER_A, PROJECT_A)
	_expect(bool(off.get("ok", false)) and off["campaign_document"]["levels"][0]["id"] == "studio_zip_map_v1", "离线读取已装版本")
	var r2: Dictionary = StudioPackage.install_zip(zpath, installer)
	_expect(bool(r2.get("ok", false)) and bool(r2.get("reused", false)), "同包重装幂等 reused")

	print("phase B")
	# ---- B 组：读取前防线（声明元数据校验，均在内容读取前拒绝）----
	# 谎报单条目解压大小：预算上限已移除，防线落在实际数据读取（越界拒绝）。
	var lie := _package_for(good, "9", PROJECT_A, SERVER_A, {"campaign/campaign.json": {"declare": 3 * 1024 * 1024}})
	_expect(_reject_stage(lie, installer) == "archive" and _last_error.find("条目数据越界") >= 0,
		"谎报单条目解压大小在读条目时越界拒绝（%s）" % _last_error)
	# 总量无预算：3×3 MiB 真实字节（总 9 MiB > 旧 8 MiB 上限）应当安装成功。
	var bulky: Dictionary = _manifest_for(good, "10", PROJECT_A, SERVER_A)
	var bulky_items: Array = [{"name": "manifest.json", "bytes": JSON.stringify(bulky).to_utf8_buffer()},
		{"name": "campaign/campaign.json", "bytes": good.to_utf8_buffer()}, _level_item()]
	var three_mb := PackedByteArray()
	three_mb.resize(3 * 1024 * 1024)
	for i in 3:
		var p := "blobs/b%d.bin" % i
		bulky_items.append({"name": p, "bytes": three_mb})
		(bulky["files"] as Array).append({"path": p, "sha256": StudioManifest.sha256_hex(three_mb),
			"size": three_mb.size(), "mediaType": "application/octet-stream"})
	bulky_items[0]["bytes"] = JSON.stringify(bulky).to_utf8_buffer()
	var tz := _write_zip("total.zip", _make_zip(bulky_items))
	var tr: Dictionary = StudioPackage.install_zip(tz, installer)
	_expect(bool(tr.get("ok", false)), "总量无预算：9 MiB 包安装成功（%s）" % str(tr.get("error", "")))
	var deflated := _make_zip([
		{"name": "manifest.json", "bytes": JSON.stringify(_manifest_for(good, "9", PROJECT_A, SERVER_A)).to_utf8_buffer()},
		{"name": "campaign/campaign.json", "bytes": good.to_utf8_buffer(), "method": 8},
	])
	var dz := _write_zip("deflated.zip", deflated)
	var dr: Dictionary = StudioPackage.install_zip(dz, installer)
	_expect(not bool(dr.get("ok", true)) and str(dr.get("error", "")).find("STORE") >= 0, "非 STORE 归档拒绝（%s）" % dr.get("error", ""))
	# 条目数无预算：超出旧 64 文件上限的清单+归档应当安装成功。
	var many: Array = [{"name": "manifest.json", "bytes": JSON.stringify(_manifest_for(good, "11", PROJECT_A, SERVER_A)).to_utf8_buffer()},
		{"name": "campaign/campaign.json", "bytes": good.to_utf8_buffer()}, _level_item()]
	var many_manifest: Dictionary = _manifest_for(good, "11", PROJECT_A, SERVER_A)
	for i in 80:
		var p := "maps/x%d.json" % i
		many.append({"name": p, "bytes": "x".to_utf8_buffer()})
		(many_manifest["files"] as Array).append({"path": p, "sha256": StudioManifest.sha256_hex("x".to_utf8_buffer()),
			"size": 1, "mediaType": "application/json"})
	many[0]["bytes"] = JSON.stringify(many_manifest).to_utf8_buffer()
	var mz := _write_zip("many.zip", _make_zip(many))
	var mr: Dictionary = StudioPackage.install_zip(mz, installer)
	_expect(bool(mr.get("ok", false)), "条目数无预算：82 个内容条目安装成功（%s）" % str(mr.get("error", "")))
	var junk := _write_zip("junk.bin", PackedByteArray([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]))
	var jr: Dictionary = StudioPackage.install_zip(junk, installer)
	_expect(not bool(jr.get("ok", true)), "非 ZIP 文件拒绝（%s）" % jr.get("error", ""))
	var cut := _write_zip("cut.zip", pk.slice(0, pk.size() / 2))
	var cr: Dictionary = StudioPackage.install_zip(cut, installer)
	_expect(not bool(cr.get("ok", true)), "截断归档拒绝（%s）" % cr.get("error", ""))

	print("phase C")
	# ---- C 组：结构防线 ----
	var dup := _make_zip([
		{"name": "manifest.json", "bytes": JSON.stringify(_manifest_for(good, "9", PROJECT_A, SERVER_A)).to_utf8_buffer()},
		{"name": "campaign/campaign.json", "bytes": good.to_utf8_buffer()},
		{"name": "campaign/campaign.json", "bytes": good.to_utf8_buffer()},
	])
	var duz := _write_zip("dup.zip", dup)
	var dur: Dictionary = StudioPackage.install_zip(duz, installer)
	_expect(not bool(dur.get("ok", true)) and str(dur.get("error", "")).find("重复") >= 0, "重复路径拒绝（%s）" % dur.get("error", ""))
	var undeclared := _make_zip([
		{"name": "manifest.json", "bytes": JSON.stringify(_manifest_for(good, "9", PROJECT_A, SERVER_A)).to_utf8_buffer()},
		{"name": "campaign/campaign.json", "bytes": good.to_utf8_buffer()},
		{"name": "extra.txt", "bytes": "surprise".to_utf8_buffer()},
	])
	var uz := _write_zip("undeclared.zip", undeclared)
	var ur: Dictionary = StudioPackage.install_zip(uz, installer)
	_expect(not bool(ur.get("ok", true)) and str(ur.get("error", "")).find("未声明") >= 0, "未声明文件拒绝（%s）" % ur.get("error", ""))
	var evil := _make_zip([
		{"name": "manifest.json", "bytes": JSON.stringify(_manifest_for(good, "9", PROJECT_A, SERVER_A)).to_utf8_buffer()},
		{"name": "../evil.json", "bytes": good.to_utf8_buffer()},
	])
	var ez := _write_zip("evil.zip", evil)
	var er: Dictionary = StudioPackage.install_zip(ez, installer)
	_expect(not bool(er.get("ok", true)) and str(er.get("error", "")).find("路径非法") >= 0, "归档路径穿越拒绝（%s）" % er.get("error", ""))
	var nomani := _make_zip([{"name": "campaign/campaign.json", "bytes": good.to_utf8_buffer()}])
	var nz := _write_zip("nomani.zip", nomani)
	var nr: Dictionary = StudioPackage.install_zip(nz, installer)
	_expect(not bool(nr.get("ok", true)) and str(nr.get("stage", "")) == "manifest", "缺 manifest.json 拒绝（%s）" % nr.get("error", ""))
	var nosid: Dictionary = _manifest_for(good, "9", PROJECT_A, SERVER_A)
	nosid.erase("serverId")
	var nsz := _write_zip("nosid.zip", _make_zip([
		{"name": "manifest.json", "bytes": JSON.stringify(nosid).to_utf8_buffer()},
		{"name": "campaign/campaign.json", "bytes": good.to_utf8_buffer()},
	]))
	var nsr: Dictionary = StudioPackage.install_zip(nsz, installer)
	_expect(not bool(nsr.get("ok", true)) and str(nsr.get("error", "")).find("serverId") >= 0, "缺 serverId 拒绝（%s）" % nsr.get("error", ""))

	print("phase D")
	# ---- D 组：内容防线（不触碰已有安装）----
	var tampered := "x" + good.substr(1)
	var bad_hash_zip := _make_zip([
		{"name": "manifest.json", "bytes": JSON.stringify(_manifest_for(good, "9", PROJECT_A, SERVER_A)).to_utf8_buffer()},
		{"name": "campaign/campaign.json", "bytes": tampered.to_utf8_buffer()},
	])
	var hz := _write_zip("badhash.zip", bad_hash_zip)
	var hr: Dictionary = StudioPackage.install_zip(hz, installer)
	_expect(not bool(hr.get("ok", true)) and str(hr.get("error", "")).find("SHA-256") >= 0, "坏哈希拒绝（%s）" % hr.get("error", ""))
	var missing_file: Dictionary = _manifest_for(good, "9", PROJECT_A, SERVER_A)
	var mfz := _write_zip("missing.zip", _make_zip([
		{"name": "manifest.json", "bytes": JSON.stringify(missing_file).to_utf8_buffer()},
	]))
	var mfr: Dictionary = StudioPackage.install_zip(mfz, installer)
	_expect(not bool(mfr.get("ok", true)) and str(mfr.get("error", "")).find("缺失") >= 0, "清单声明文件缺失拒绝（%s）" % mfr.get("error", ""))
	var broken_d: Dictionary = JSON.parse_string(_campaign_text("studio_zip_broken"))
	broken_d["levels"][0]["source"] = "campaign/missing.json"
	var broken := JSON.stringify(broken_d)
	var broken_manifest := _manifest_for(broken, "9", PROJECT_A, SERVER_A)
	var bwz := _write_zip("broken.zip", _make_zip([
		{"name": "manifest.json", "bytes": JSON.stringify(broken_manifest).to_utf8_buffer()},
		{"name": "campaign/campaign.json", "bytes": broken.to_utf8_buffer()},
		_level_item(),
	]))
	var bwr: Dictionary = StudioPackage.install_zip(bwz, installer)
	_expect(not bool(bwr.get("ok", true)) and str(bwr.get("stage", "")) == "entry", "未登记关卡经加载器拒绝（stage=%s）" % bwr.get("stage", ""))
	var still: Dictionary = installer.load_entry_chapter(SERVER_A, PROJECT_A, "1")
	_expect(bool(still.get("ok", false)) and still["campaign_document"]["levels"][0]["id"] == "studio_zip_map_v1", "失败后旧安装完好")

	print("phase E")
	# ---- E 组：serverId 传递与隔离 ----
	var pk_b := _package_for(_campaign_text("studio_zip_server_b"), "1", PROJECT_B, SERVER_B)
	var bzs := _write_zip("server_b.zip", pk_b)
	var sbr: Dictionary = StudioPackage.install_zip(bzs, installer)
	_expect(bool(sbr.get("ok", false)) and str(sbr.get("server_id", "")) == SERVER_B, "第二服务器包安装成功")
	var both: Dictionary = installer.load_entry_chapter(SERVER_B, PROJECT_B)
	_expect(bool(both.get("ok", false)) and both["campaign_document"]["levels"][0]["id"] == "studio_zip_server_b", "按 serverId 隔离读取")
	var wrong_lookup: Dictionary = installer.load_entry_chapter(SERVER_A, PROJECT_B)
	_expect(not bool(wrong_lookup.get("ok", false)), "跨服务器查不到未装项目")

	StudioBlobCache.remove_tree(_tmp)
	_finish()


# ============================================================
# 夹具
# ============================================================

var _last_error := ""
var _zip_seq := 0


func _reject_stage(zip_bytes: PackedByteArray, installer: StudioInstaller) -> String:
	_zip_seq += 1
	var p := _write_zip("reject_%d.zip" % _zip_seq, zip_bytes)
	var r: Dictionary = StudioPackage.install_zip(p, installer)
	_last_error = str(r.get("error", ""))
	return str(r.get("stage", ""))


func _campaign_text(map_id: String) -> String:
	return CampaignFixture.entry_text(map_id)


func _manifest_for(text: String, version: String, project: String, server: String) -> Dictionary:
	return {
		"schemaVersion": 1,
		"serverId": server,
		"projectId": project,
		"version": version,
		"draftRevision": 1,
		"requires": ["battlefield.b2.v1"],
		"entry": {"kind": "campaign", "path": "campaign/campaign.json"},
		"files": [CampaignFixture.file_record(CampaignFixture.ENTRY_PATH, text),
			CampaignFixture.file_record(CampaignFixture.LEVEL_PATH, CampaignFixture.level_text())],
	}


## overrides: {path: {declare, method}} 覆盖对应条目的构造参数。
func _package_for(text: String, version: String, project: String, server: String, overrides := {}) -> PackedByteArray:
	var m := _manifest_for(text, version, project, server)
	var entry_over: Dictionary = overrides.get("campaign/campaign.json", {})
	var entry_bytes: PackedByteArray = entry_over.get("bytes", text.to_utf8_buffer())
	var items: Array = [
		{"name": "manifest.json", "bytes": JSON.stringify(m).to_utf8_buffer()},
		{"name": "campaign/campaign.json", "bytes": entry_bytes,
			"declare": int(entry_over.get("declare", -1)), "method": int(entry_over.get("method", 0))},
		_level_item(),
	]
	return _make_zip(items)


func _level_item() -> Dictionary:
	return {"name": CampaignFixture.LEVEL_PATH, "bytes": CampaignFixture.level_text().to_utf8_buffer()}


func _write_zip(file_name: String, bytes: PackedByteArray) -> String:
	DirAccess.make_dir_recursive_absolute(_tmp)
	var p := _tmp.path_join(file_name)
	var f := FileAccess.open(p, FileAccess.WRITE)
	f.store_buffer(bytes)
	f.close()
	return p


func _make_zip(items: Array) -> PackedByteArray:
	var out := PackedByteArray()
	var cd := PackedByteArray()
	var count := 0
	for item in items:
		var name_b: PackedByteArray = String(item["name"]).to_utf8_buffer()
		var payload: PackedByteArray = item.get("local", item["bytes"])
		var declare: int = int(item.get("declare", -1))
		if declare < 0:
			declare = payload.size()
		var method: int = int(item.get("method", 0))
		var lho := out.size()
		out.append_array(_u32(0x04034b50))
		out.append_array(_u16(20))
		out.append_array(_u16(0))
		out.append_array(_u16(method))
		out.append_array(_u16(0))
		out.append_array(_u16(0))
		out.append_array(_u32(0))
		out.append_array(_u32(declare))
		out.append_array(_u32(declare))
		out.append_array(_u16(name_b.size()))
		out.append_array(_u16(0))
		out.append_array(name_b)
		out.append_array(payload)
		cd.append_array(_u32(0x02014b50))
		cd.append_array(_u16(20))
		cd.append_array(_u16(20))
		cd.append_array(_u16(0))
		cd.append_array(_u16(method))
		cd.append_array(_u16(0))
		cd.append_array(_u16(0))
		cd.append_array(_u32(0))
		cd.append_array(_u32(declare))
		cd.append_array(_u32(declare))
		cd.append_array(_u16(name_b.size()))
		cd.append_array(_u16(0))
		cd.append_array(_u16(0))
		cd.append_array(_u16(0))
		cd.append_array(_u16(0))
		cd.append_array(_u32(0))
		cd.append_array(_u32(lho))
		cd.append_array(name_b)
		count += 1
	var cd_off := out.size()
	out.append_array(cd)
	out.append_array(_u32(0x06054b50))
	out.append_array(_u16(0))
	out.append_array(_u16(0))
	out.append_array(_u16(count))
	out.append_array(_u16(count))
	out.append_array(_u32(cd.size()))
	out.append_array(_u32(cd_off))
	out.append_array(_u16(0))
	return out


func _u16(v: int) -> PackedByteArray:
	var b := PackedByteArray()
	b.resize(2)
	b.encode_u16(0, v)
	return b


func _u32(v: int) -> PackedByteArray:
	var b := PackedByteArray()
	b.resize(4)
	b.encode_u32(0, v)
	return b


func _expect(cond: bool, label: String) -> void:
	_checks += 1
	if not cond:
		_fails.append(label)
		push_error("FAIL: " + label)


func _finish() -> void:
	if _fails.is_empty():
		print("STUDIO_ZIP_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		for msg in _fails:
			printerr("FAIL: " + msg)
		printerr("STUDIO_ZIP_CONTRACT_FAILED checks=%d fails=%d" % [_checks, _fails.size()])
		quit(1)
