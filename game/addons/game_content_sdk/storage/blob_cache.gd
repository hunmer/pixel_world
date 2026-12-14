## blob_cache.gd — 远程发布内容哈希寻址缓存（零业务依赖）
## 职责：按 sha256 存取原始字节；写入前复核哈希，tmp+rename 原子落盘；
## 幂等（同哈希重复写入直接成功）；哈希先验证再拼路径，杜绝路径注入。
## 下载逻辑不在本类：安装器注入 fetch 回调，命中缓存才跳过下载。
## 宿主可子类化并覆写 base_dir（默认 user://content_sdk/blobs）。

class_name ContentSdkBlobCache
extends RefCounted

const SdkManifest := preload("res://addons/game_content_sdk/storage/manifest.gd")

var base_dir := "user://content_sdk/blobs"


# ============================================================
# 路径与探测
# ============================================================

## 哈希 → 缓存文件路径。调用前应已通过 ContentSdkManifest.validate_sha256。
func path_for(sha256: String) -> String:
	return base_dir.path_join(sha256)


## 缓存中是否存在且内容与该哈希一致（读回全量复核）。
func has_blob(sha256: String) -> bool:
	if SdkManifest.validate_sha256(sha256) != "":
		return false
	var path := path_for(sha256)
	if not FileAccess.file_exists(path):
		return false
	return SdkManifest.sha256_hex(FileAccess.get_file_as_bytes(path)) == sha256


## 读取缓存字节 → {ok, bytes} / {ok:false, error}。
func get_bytes(sha256: String) -> Dictionary:
	var err := SdkManifest.validate_sha256(sha256)
	if err != "":
		return {"ok": false, "error": err}
	var path := path_for(sha256)
	if not FileAccess.file_exists(path):
		return {"ok": false, "error": "缓存未命中: %s…" % sha256.substr(0, 8)}
	return {"ok": true, "bytes": FileAccess.get_file_as_bytes(path)}


# ============================================================
# 写入（原子 + 幂等）
# ============================================================

## 校验 bytes 与 sha256 一致后原子写入。返回 {ok, cached?} / {ok:false, error}。
func store(sha256: String, bytes: PackedByteArray) -> Dictionary:
	var err := SdkManifest.validate_sha256(sha256)
	if err != "":
		return {"ok": false, "error": err}
	var actual := SdkManifest.sha256_hex(bytes)
	if actual != sha256:
		return {"ok": false, "error": "字节内容哈希 %s 与声明 %s 不符" % [actual, sha256]}
	if has_blob(sha256):
		return {"ok": true, "cached": true}
	var dir_err := _ensure_dir()
	if dir_err != "":
		return {"ok": false, "error": dir_err}
	var path := path_for(sha256)
	var tmp := path + ".tmp"
	var f := FileAccess.open(tmp, FileAccess.WRITE)
	if f == null:
		return {"ok": false, "error": "无法写入 %s（%s）" % [tmp, error_string(FileAccess.get_open_error())]}
	f.store_buffer(bytes)
	f.close()
	var size := FileAccess.get_file_as_bytes(tmp).size()
	if size != bytes.size():
		DirAccess.remove_absolute(tmp)
		return {"ok": false, "error": "临时文件不完整: %s（%d/%d）" % [tmp, size, bytes.size()]}
	if FileAccess.file_exists(path):
		# 同哈希内容必然相同，先删旧再换名（Windows rename 不覆盖目标）
		DirAccess.remove_absolute(path)
	var ren := DirAccess.rename_absolute(tmp, path)
	if ren != OK:
		return {"ok": false, "error": "落盘失败 %s: %s" % [path, error_string(ren)]}
	return {"ok": true}


# ============================================================
# 测试辅助
# ============================================================

## 清空整个缓存目录（仅测试使用）。
func clear() -> void:
	remove_tree(base_dir)


## 递归删除目录树。静态公开：安装器清理临时目录同样使用；
## 调用方必须只传受控临时/测试路径。
static func remove_tree(path: String) -> void:
	var dir := DirAccess.open(path)
	if dir == null:
		return
	dir.list_dir_begin()
	var names: Array[String] = []
	var fn := dir.get_next()
	while not fn.is_empty():
		if fn != "." and fn != "..":
			names.append(fn)
		fn = dir.get_next()
	dir.list_dir_end()
	for n in names:
		var child := path.path_join(n)
		if DirAccess.dir_exists_absolute(child):
			remove_tree(child)
		else:
			DirAccess.remove_absolute(child)
	DirAccess.remove_absolute(path)


func _ensure_dir() -> String:
	if DirAccess.dir_exists_absolute(base_dir):
		return ""
	var e := DirAccess.make_dir_recursive_absolute(base_dir)
	return "" if e == OK else "无法创建缓存目录 %s: %s" % [base_dir, error_string(e)]
