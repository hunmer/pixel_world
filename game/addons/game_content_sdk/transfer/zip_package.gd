## zip_package.gd — SDK 离线 ZIP 安装入口（无网络，复用远程安装管线）。
## 包格式（与远程发布共用 manifest，另加一个顶层字段）：
##   manifest.json   = 远程 manifest（schemaVersion/projectId/version/draftRevision/
##                     requires/entry/files）+ serverId（持久服务器身份）
##   <files[].path>  = 清单声明的文件本体（相对路径，禁 ../、绝对、盘符、反斜杠）
## 服务端输出（releases.mjs fflate zipSync level:0）为 STORE 无压缩 ZIP，
## 本模块按"严格有限格式"解析：仅接受 STORE（method 0），不接受 ZIP64
## （无预算上限：fflate 在 4 GiB / 65535 条目以上才输出 ZIP64，仍视为非法）。
## 读取前防线（解析 central directory 声明，任何 read/切片之前）：
##   STORE 下 compressed == uncompressed；CD 范围不越界；
##   路径合法（复用 ContentSdkManifest.validate_path）、无重复、无 NUL 文件名。
## 读取后防线：实际字节数 == 清单 size；SHA-256 == 清单哈希；未声明文件拒绝。
## 最终经 installer.install（与远程完全相同的清单校验/入口验证/原子登记），
## 失败不触碰已有安装；同版本同内容重装幂等（reused）。

class_name ContentSdkZipPackage
extends RefCounted

const SdkManifest := preload("res://addons/game_content_sdk/storage/manifest.gd")

const PACKAGE_MANIFEST := "manifest.json"

const EOCD_SIG := 0x06054b50
const CDH_SIG := 0x02014b50
const LFH_SIG := 0x04034b50
const METHOD_STORE := 0


## 安装离线包。installer 由调用方持有（ContentSdkInstaller 实例，策略已由宿主配置）。
## 返回：{ok:true, server_id, project_id, version, version_dir, entry_path, campaign_document, reused}
##       {ok:false, stage, error}  stage: archive|manifest|install|<installer 阶段>
static func install_zip(path: String, installer) -> Dictionary:
	if installer == null:
		return {"ok": false, "stage": "installer", "error": "installer 为空"}
	# ---- 0) 包文件大小（先于读内容）----
	var fr := FileAccess.open(path, FileAccess.READ)
	if fr == null:
		return {"ok": false, "stage": "archive", "error": "无法打开离线包"}
	var package_size := fr.get_length()
	if package_size < 22:
		fr.close()
		return {"ok": false, "stage": "archive", "error": "文件不是有效的离线包"}
	var data := fr.get_buffer(package_size)
	fr.close()
	# ---- 1) 解析 EOCD（读取前，只读尾部元数据）----
	var eocd := _parse_eocd(data)
	if not bool(eocd.get("ok", false)):
		return {"ok": false, "stage": "archive", "error": String(eocd.get("error", ""))}
	var entry_count := int(eocd["entry_count"])
	var cd_offset := int(eocd["cd_offset"])
	var cd_size := int(eocd["cd_size"])
	if cd_offset < 0 or cd_size < 0 or cd_offset + cd_size > data.size():
		return {"ok": false, "stage": "archive", "error": "central directory 范围越界"}
	# ---- 2) 解析 central directory：全部读前校验在此完成 ----
	var entries := _parse_central_directory(data, cd_offset, entry_count)
	if not bool(entries.get("ok", false)):
		return {"ok": false, "stage": "archive", "error": String(entries.get("error", ""))}
	var metas: Array = entries["entries"]  # [{name, size, offset}]
	var seen := {}
	for meta in metas:
		var n: String = meta["name"]
		if n.is_empty():
			continue
		if n.ends_with("/"):
			continue  # 目录条目
		var path_err: String = SdkManifest.validate_path(n)
		if not path_err.is_empty():
			return {"ok": false, "stage": "archive",
				"error": "归档路径非法：%s（%s）" % [n, path_err]}
		if seen.has(n):
			return {"ok": false, "stage": "archive", "error": "归档重复路径：%s" % n}
		seen[n] = true
	# ---- 3) 读 manifest.json（此时大小已受控）----
	if not seen.has(PACKAGE_MANIFEST):
		return {"ok": false, "stage": "manifest", "error": "离线包缺少 %s" % PACKAGE_MANIFEST}
	var mread := _read_entry(data, metas, PACKAGE_MANIFEST)
	if not bool(mread.get("ok", false)):
		return {"ok": false, "stage": "archive", "error": String(mread.get("error", ""))}
	var manifest_bytes: PackedByteArray = mread["bytes"]
	var parsed := JSON.new()
	if parsed.parse(manifest_bytes.get_string_from_utf8()) != OK or not (parsed.data is Dictionary):
		return {"ok": false, "stage": "manifest", "error": "%s 解析失败" % PACKAGE_MANIFEST}
	var manifest_raw: Dictionary = parsed.data
	var server_id := str(manifest_raw.get("serverId", ""))
	if server_id.is_empty():
		return {"ok": false, "stage": "manifest", "error": "离线包缺少持久 serverId"}
	# ---- 4) 未声明文件检查（归档内除 manifest.json 外必须在清单 files）----
	var files_arr: Array = manifest_raw.get("files") if manifest_raw.get("files") is Array else []
	var declared_paths := {}
	for f in files_arr:
		if f is Dictionary and str(f.get("path", "")) != "":
			declared_paths[str(f["path"])] = true
	for n in seen:
		if n == PACKAGE_MANIFEST:
			continue
		if not declared_paths.has(n):
			return {"ok": false, "stage": "archive", "error": "归档含未声明文件：%s" % n}
	# ---- 5) 读取内容并复核实际 size/SHA-256 ----
	var blobs := {}
	for f in files_arr:
		if not (f is Dictionary):
			continue
		var fp := str(f.get("path", ""))
		if fp == "" or fp == PACKAGE_MANIFEST:
			continue
		if not seen.has(fp):
			return {"ok": false, "stage": "manifest", "error": "清单声明文件缺失：%s" % fp}
		var fread := _read_entry(data, metas, fp)
		if not bool(fread.get("ok", false)):
			return {"ok": false, "stage": "archive", "error": String(fread.get("error", ""))}
		var bytes: PackedByteArray = fread["bytes"]
		if (bytes as PackedByteArray).size() != int(f.get("size", -1)):
			return {"ok": false, "stage": "manifest",
				"error": "%s 字节数 %d 与清单 %d 不符" % [fp, (bytes as PackedByteArray).size(), int(f.get("size", -1))]}
		if SdkManifest.sha256_hex(bytes) != str(f.get("sha256", "")):
			return {"ok": false, "stage": "manifest", "error": "%s SHA-256 校验失败" % fp}
		blobs[fp] = bytes
	# ---- 6) 与远程相同的安装管线；fetch 从内存取（无网络）----
	var fetch := func(sha: String) -> Dictionary:
		for f in files_arr:
			if f is Dictionary and str(f.get("sha256", "")) == sha:
				var fp := str(f.get("path", ""))
				if blobs.has(fp):
					return {"ok": true, "bytes": blobs[fp]}
				return {"ok": false, "error": "清单文件未读入内存：%s" % fp}
		return {"ok": false, "error": "清单外哈希 %s" % sha.substr(0, 8)}
	var report: Dictionary = installer.install(server_id, manifest_raw, fetch)
	if not bool(report.get("ok", false)):
		return {"ok": false, "stage": report.get("stage", "install"),
			"error": String(report.get("error", ""))}
	return report


# ============================================================
# 有限格式 ZIP 解析（仅 STORE、无 ZIP64）
# ============================================================

## EOCD：尾部最小 22 字节；最多允许 64KiB 注释。发现 ZIP64 占位值即拒绝。
static func _parse_eocd(data: PackedByteArray) -> Dictionary:
	if data.size() < 22:
		return {"ok": false, "error": "文件小于 EOCD 最小长度"}
	var pos := _find_eocd_sig(data)
	if pos < 0:
		return {"ok": false, "error": "缺少 EOCD（不是 ZIP 或结构非法）"}
	var disk_no := data.decode_u16(pos + 4)
	var cd_disk := data.decode_u16(pos + 6)
	var disk_entries := data.decode_u16(pos + 8)
	var entry_count := data.decode_u16(pos + 10)
	var cd_size := data.decode_u32(pos + 12)
	var cd_offset := data.decode_u32(pos + 16)
	if disk_no != 0 or cd_disk != 0 or disk_entries != entry_count:
		return {"ok": false, "error": "多分卷 ZIP 不支持"}
	if entry_count == 0xFFFF or cd_size == 0xFFFFFFFF or cd_offset == 0xFFFFFFFF:
		return {"ok": false, "error": "ZIP64 归档不支持"}
	return {"ok": true, "entry_count": entry_count, "cd_size": int(cd_size),
		"cd_offset": int(cd_offset)}


## 从尾部向前搜索 EOCD 签名（0x50 0x4b 0x05 0x06），窗口 = 22 字节 + 64KiB 注释。
static func _find_eocd_sig(data: PackedByteArray) -> int:
	var last: int = data.size() - 4
	var first: int = maxi(0, data.size() - 22 - 65536)
	var i := last
	while i >= first:
		if data[i] == 0x50 and data[i + 1] == 0x4b and data[i + 2] == 0x05 and data[i + 3] == 0x06:
			return i
		i -= 1
	return -1


## central directory 逐条目：签名/方法/大小/文件名/本地头偏移全部校验。
static func _parse_central_directory(data: PackedByteArray, cd_offset: int, entry_count: int) -> Dictionary:
	var entries: Array = []
	var pos := cd_offset
	for _i in entry_count:
		if pos + 46 > data.size():
			return {"ok": false, "error": "central directory 截断"}
		if data.decode_u32(pos) != CDH_SIG:
			return {"ok": false, "error": "central directory 条目签名非法"}
		var method := data.decode_u16(pos + 10)
		if method != METHOD_STORE:
			return {"ok": false, "error": "仅接受无压缩（STORE）归档，条目方法 %d" % method}
		var csize := data.decode_u32(pos + 20)
		var usize := data.decode_u32(pos + 24)
		if csize == 0xFFFFFFFF or usize == 0xFFFFFFFF:
			return {"ok": false, "error": "ZIP64 条目不支持"}
		if csize != usize:
			return {"ok": false, "error": "STORE 条目压缩/解压大小不一致（%d/%d）" % [csize, usize]}
		var name_len := data.decode_u16(pos + 28)
		var extra_len := data.decode_u16(pos + 30)
		var comment_len := data.decode_u16(pos + 32)
		var lf_offset := data.decode_u32(pos + 42)
		if lf_offset == 0xFFFFFFFF:
			return {"ok": false, "error": "ZIP64 本地头偏移不支持"}
		if pos + 46 + name_len + extra_len + comment_len > data.size():
			return {"ok": false, "error": "central directory 条目越界"}
		var name_bytes := data.slice(pos + 46, pos + 46 + name_len)
		if name_bytes.has(0):
			return {"ok": false, "error": "文件名含 NUL"}
		var name := name_bytes.get_string_from_utf8()
		if name.to_utf8_buffer() != name_bytes:
			return {"ok": false, "error": "ZIP 文件名编码无效"}
		entries.append({"name": name, "size": int(usize), "offset": int(lf_offset)})
		pos += 46 + name_len + extra_len + comment_len
	return {"ok": true, "entries": entries}


## 按 local file header 读取一个 STORE 条目的数据（local 头的 name/extra 长度独立解析）。
## 返回 {ok:true, bytes} / {ok:false, error}。
static func _read_entry(data: PackedByteArray, metas: Array, name: String) -> Dictionary:
	for meta in metas:
		if String(meta["name"]) != name:
			continue
		var off: int = int(meta["offset"])
		var size: int = int(meta["size"])
		if off + 30 > data.size():
			return {"ok": false, "error": "本地头越界：%s" % name}
		if data.decode_u32(off) != LFH_SIG:
			return {"ok": false, "error": "本地头签名非法：%s" % name}
		var name_len := data.decode_u16(off + 26)
		var extra_len := data.decode_u16(off + 28)
		var data_start := off + 30 + name_len + extra_len
		if data_start + size > data.size():
			return {"ok": false, "error": "条目数据越界：%s" % name}
		return {"ok": true, "bytes": data.slice(data_start, data_start + size)}
	return {"ok": false, "error": "条目不存在：%s" % name}
