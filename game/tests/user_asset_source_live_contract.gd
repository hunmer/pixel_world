## user_asset_source_live_contract.gd — 端到端活源契约
## 依赖 127.0.0.1:8076 的 http-server（F:/blocks，procm 进程 pixelworld_assets_http）。
## 验证：默认源 URL 正确 → request_manifest 拉到 1455 条 → 描述符字段（sha256/尺寸）与清单一致
## → 按需下载图片 asset_ready → adapter 解析出真视觉（非占位）→ 缺图占位 → 离线 blob 缓存可解析。
## 运行：godot --headless --path . --script res://tests/user_asset_source_live_contract.gd

extends SceneTree

const ServiceScript := preload("res://scripts/assets/user_asset_service.gd")
const AdapterScript := preload("res://scripts/assets/user_asset_visual_adapter.gd")

var _failures: Array = []
var _got_manifest := false
var _manifest_result: Dictionary = {}
var _ready_id := ""
var _failed_id := ""

func _initialize() -> void:
	call_deferred("_run")


func _expect(cond: bool, msg: String) -> void:
	if cond:
		print("CHECK_OK: ", msg)
	else:
		_failures.append(msg)
		print("LIVE_FAIL: ", msg)


func _run() -> void:
	var root := get_root()
	var tmp_root := "user://user_asset_live_tmp"
	_remove_recursive(tmp_root)

	var svc: Node = ServiceScript.new(tmp_root)
	svc.name = "LiveAssetService"
	root.add_child(svc)

	# S1 默认源 URL 必须是本机素材服务（不接受空/外网兜底）
	_expect(svc.get_source_url() == "http://127.0.0.1:8076/blocks.json",
		"默认 source URL = http://127.0.0.1:8076/blocks.json")

	# S2 拉清单（带 30s 超时；HTTPRequest 在 headless 下仍走内置 HTTPClient）
	svc.manifest_loaded.connect(func(r: Dictionary) -> void:
		_manifest_result = r
		_got_manifest = true)
	var req: Dictionary = svc.request_manifest()
	_expect(bool(req.get("ok", false)), "request_manifest 已排队")
	var deadline := Time.get_ticks_msec() + 30000
	while not _got_manifest and Time.get_ticks_msec() < deadline:
		await process_frame
	_expect(_got_manifest, "manifest_loaded 信号到达")
	if _got_manifest:
		_expect(bool(_manifest_result.get("ok", false)), "manifest ok=true")
		_expect(int(_manifest_result.get("total", 0)) == 1455, "清单 total=1455")
		_expect(int(_manifest_result.get("added", 0)) == 1455, "首次全量 added=1455")

	# S3 描述符字段与清单一致（抽查 grassland_0 / volcano_99 / basic_0 首中末代表）
	var spot := {"grassland_0": Vector2i(174, 202), "volcano_99": Vector2i.ZERO, "basic_0": Vector2i(138, 176)}
	for id in spot.keys():
		var d: Variant = svc.find_by_id(id)
		_expect(d is Dictionary, "find_by_id(%s) 存在" % id)
		if d is Dictionary:
			_expect(String(d.get("kind", "")) == "terrain", "%s kind=terrain" % id)
			_expect(String(d.get("sha256", "")).length() == 64, "%s sha256 64hex" % id)
			if spot[id] != Vector2i.ZERO:
				_expect(int(d.get("width", 0)) == spot[id].x and int(d.get("height", 0)) == spot[id].y,
					"%s 尺寸 %dx%d" % [id, spot[id].x, spot[id].y])
			_expect(Array(d.get("tags", [])).has(id.split("_")[0]), "%s tags 含前缀" % id)

	# S4 按需下载：volcano_99（末条）→ asset_ready → 纹理尺寸正确
	svc.asset_ready.connect(func(asset_id: String) -> void:
		_ready_id = asset_id)
	svc.asset_failed.connect(func(asset_id: String, _error: String) -> void:
		_failed_id = asset_id)
	svc.request_asset_image("volcano_99")
	deadline = Time.get_ticks_msec() + 30000
	while _ready_id == "" and _failed_id == "" and Time.get_ticks_msec() < deadline:
		await process_frame
	_expect(_ready_id == "volcano_99", "volcano_99 asset_ready")
	if _failed_id != "":
		_expect(false, "volcano_99 意外 asset_failed=%s" % _failed_id)
	var state_res: Dictionary = svc.get_asset_state("volcano_99")
	_expect(String(state_res.get("status", "")) == "ready", "volcano_99 status=ready")
	var tex: Variant = svc.get_texture("volcano_99")
	_expect(tex is Texture2D, "volcano_99 纹理非空")
	if tex is Texture2D:
		var img: Image = tex.get_image()
		_expect(img != null and img.get_width() > 0, "volcano_99 纹理可解码 %s" % (str(img.get_size()) if img else "null"))

	# S5 adapter 解析：已下载 → 真视觉；未下载 → 占位（missing 不崩溃）
	var adapter: RefCounted = AdapterScript.new(tmp_root)
	var v_ready: Dictionary = adapter.resolve("volcano_99")
	_expect(not bool(v_ready.get("missing", true)), "adapter resolve(volcano_99) 非占位")
	_expect(v_ready.get("texture") is Texture2D, "volcano_99 visual.texture 存在")
	var v_missing: Dictionary = adapter.resolve("no_such_asset")
	_expect(bool(v_missing.get("missing", false)), "缺图 resolve 返回占位 missing=true")
	_expect(v_missing.get("texture") is Texture2D, "缺图占位也有程序纹理")

	# S6 离线：adapter 直接读 blob 目录（不走网络）——换一个未下载的 id 也应解析（库内有描述符、blob 未下载 → 占位是允许的，
	# 但已下载的必须离线可读）。这里验证已下载条目离线路径已覆盖（resolve 本就读磁盘）。
	_expect(adapter.cache_size() >= 1, "adapter 缓存已填充")

	# S9 一键清空在线缓存：在线 blob/烘焙图删除、本地导入保留、库描述符保留、状态回 missing
	var local_src := "user://zz_live_local_src.png"
	var local_img := Image.create(8, 8, false, Image.FORMAT_RGBA8)
	local_img.fill(Color(0.2, 0.8, 0.3, 1.0))
	local_img.save_png(local_src)
	var imp: Dictionary = svc.import_local_file(local_src, "terrain")
	_expect(bool(imp.get("ok", false)), "S9 本地导入成功")
	var local_id := String(imp.get("asset_id", ""))
	var online_sha := String((svc.find_by_id("volcano_99") as Dictionary).get("sha256", ""))
	var online_blob: String = svc.blob_path_for_sha(online_sha)
	var online_baked := tmp_root.path_join("baked").path_join("volcano_99.v2.png")
	var local_blob := ""
	if local_id != "":
		local_blob = String(svc.blob_path_for_sha(String((svc.find_by_id(local_id) as Dictionary).get("sha256", ""))))
	_expect(FileAccess.file_exists(online_blob), "S9 清空前在线 blob 存在")
	_expect(FileAccess.file_exists(online_baked), "S9 清空前在线烘焙图存在")
	_expect(local_blob != "" and FileAccess.file_exists(local_blob), "S9 清空前本地 blob 存在")
	# 给在线素材打上保存标记，验证清空时一并清除（本地导入的标记保留）
	var mark_res: Dictionary = svc.set_assets_saved(["volcano_99"], true)
	_expect(bool(mark_res.get("ok", false)) and int(mark_res.get("changed", 0)) == 1,
		"S9 标记 volcano_99 保存成功")
	var clear_res: Dictionary = svc.clear_online_cache()
	_expect(bool(clear_res.get("ok", false)), "S9 clear_online_cache ok")
	_expect(int(clear_res.get("removed_blobs", 0)) >= 1,
		"S9 removed_blobs>=1（实际 %d）" % int(clear_res.get("removed_blobs", 0)))
	_expect(int(clear_res.get("cleared_marks", 0)) >= 1,
		"S9 cleared_marks>=1（实际 %d）" % int(clear_res.get("cleared_marks", 0)))
	_expect(not bool((svc.find_by_id("volcano_99") as Dictionary).get("saved", false)),
		"S9 在线素材保存标记已清除")
	_expect(bool((svc.find_by_id(local_id) as Dictionary).get("saved", false)),
		"S9 本地导入保存标记保留")
	_expect(not FileAccess.file_exists(online_blob), "S9 在线 blob 已删除")
	_expect(not FileAccess.file_exists(online_baked), "S9 在线烘焙图已删除")
	_expect(FileAccess.file_exists(local_blob), "S9 本地导入 blob 保留")
	_expect(svc.find_by_id("volcano_99") is Dictionary, "S9 库描述符保留（素材仍在列表）")
	_expect(String(svc.get_asset_state("volcano_99").get("status", "")) == "missing",
		"S9 清空后状态回 missing（可自动重新下载）")
	DirAccess.remove_absolute(local_src)

	svc.queue_free()
	_remove_recursive(tmp_root)

	if _failures.is_empty():
		print("USER_ASSET_SOURCE_LIVE_OK")
		quit(0)
	else:
		print("USER_ASSET_SOURCE_LIVE_FAILURES %d" % _failures.size())
		for f in _failures:
			push_error(f)
		quit(1)


func _remove_recursive(path: String) -> void:
	var d := DirAccess.open(path)
	if d == null:
		return
	d.list_dir_begin()
	var n := d.get_next()
	while n != "":
		if n != "." and n != "..":
			var p := path + "/" + n
			if d.current_is_dir():
				_remove_recursive(p)
			else:
				DirAccess.remove_absolute(p)
		n = d.get_next()
	d.list_dir_end()
	DirAccess.remove_absolute(path)
