## studio_live_probe.gd — live 同步探针：独立 Godot 进程原位读取固定档案。
##
## 用途：tools/studio_live_restart_driver.mjs 在两次进程启动（模拟重启）中调用，
## 证明「普通保存（不发布）→ 重启 Godot → 原位读到更新」的验收链路。
## 环境变量：STUDIO_SYNC_ROOT（服务器权威目录）；
## STUDIO_LIVE_WAIT_FILE（可选等待文件：设置后先 load_project、把状态写入
## STUDIO_LIVE_STATE_FILE 并打印 LIVE_PROBE_LOADED 标记行，等该文件出现才继续
## load_level——驱动用它验证「运行中会话在保存后仍能按需读旧清单字节」；
## 状态走磁盘握手而非 stdout，规避管道缓冲）；STUDIO_LIVE_WAIT_TIMEOUT_MS
## （等待超时，默认 60000）。
## 输出：单行 `LIVE_PROBE_JSON <json>`（含版本、关卡表、素材消费、零副本证据），
## 退出码 0 = 成功，1 = 失败。烘焙根指向 res://.tmp（不触 user://）。
## 运行：godot --headless --path . --script res://tools/studio_live_probe.gd
extends SceneTree

const LocalSyncScript := preload("res://scripts/studio/studio_local_sync.gd")
const VisualScript := preload("res://scripts/studio/studio_unit_visual.gd")

const BAKED := "res://.tmp/studio_live_probe/baked"


func _initialize() -> void:
	var report: Dictionary = _probe()
	print("LIVE_PROBE_JSON " + JSON.stringify(report))
	quit(0 if bool(report.get("ok", false)) else 1)


func _probe() -> Dictionary:
	var root := OS.get_environment("STUDIO_SYNC_ROOT").strip_edges()
	if root.is_empty():
		return {"ok": false, "error": "STUDIO_SYNC_ROOT 未设置。"}
	var local: LocalSyncScript = LocalSyncScript.new(root)
	local.baked_base = BAKED
	var catalog: Dictionary = local.catalog()
	if not bool(catalog.get("ok", false)):
		return {"ok": false, "error": "catalog 失败：%s" % catalog.get("error", "")}
	var entry: Dictionary = {}
	for raw in catalog.get("projects", []):
		if raw is Dictionary and String((raw as Dictionary).get("id", "")) == LocalSyncScript.FIXED_PROJECT_ID:
			entry = raw
	if entry.is_empty():
		return {"ok": false, "error": "固定档案不在本地 catalog。"}
	var live_available := String(entry.get("playVersion", "")) == LocalSyncScript.LIVE_VERSION
	var result: Dictionary = local.load_project(LocalSyncScript.FIXED_PROJECT_ID)
	if not bool(result.get("ok", false)):
		return {
			"ok": false, "live_available": live_available,
			"error": "load_project 失败：%s" % result.get("error", ""),
		}
	var levels := []
	for raw in (result.get("campaign_document", {}) as Dictionary).get("levels", []):
		if raw is Dictionary:
			levels.append({
				"id": String((raw as Dictionary).get("id", "")),
				"name": String((raw as Dictionary).get("name", "")),
			})
	var state_file := OS.get_environment("STUDIO_LIVE_STATE_FILE").strip_edges()
	if not state_file.is_empty():
		var state := FileAccess.open(state_file, FileAccess.WRITE)
		if state:
			state.store_string(JSON.stringify({"version": String(result.get("version", "")), "levels": levels}))
			state.close()
	var waited := false
	var wait_error := ""
	var wait_file := OS.get_environment("STUDIO_LIVE_WAIT_FILE").strip_edges()
	if not wait_file.is_empty():
		waited = true
		print("LIVE_PROBE_LOADED")
		var wait_raw := OS.get_environment("STUDIO_LIVE_WAIT_TIMEOUT_MS").strip_edges()
		var wait_timeout := int(wait_raw) if wait_raw.is_valid_int() and int(wait_raw) > 0 else 60000
		var deadline := Time.get_ticks_msec() + wait_timeout
		while not FileAccess.file_exists(wait_file):
			if Time.get_ticks_msec() >= deadline:
				waited = false
				wait_error = "等待文件超时未出现：%s" % wait_file
				break
			OS.delay_msec(100)
	var level_result: Dictionary = local.load_level(result, "campaign/levels/1.json")
	var consumption: Dictionary = _probe_consumption(level_result)
	var live_dir := root.path_join("releases").path_join(LocalSyncScript.FIXED_PROJECT_ID).path_join("live")
	var live_files: Array = DirAccess.get_files_at(live_dir) if DirAccess.dir_exists_absolute(live_dir) else []
	var live_dirs: Array = DirAccess.get_directories_at(live_dir) if DirAccess.dir_exists_absolute(live_dir) else []
	return {
		"ok": true,
		"live_available": live_available,
		"version": String(result.get("version", "")),
		"kind": String(result.get("kind", "")),
		"levels": levels,
		"waited": waited,
		"wait_error": wait_error,
		"level_name": String((level_result.get("chapter", {}) as Dictionary).get("name", "")),
		"level_ok": bool(level_result.get("ok", false)),
		"level_error": String(level_result.get("error", "")),
		"consumption": consumption,
		"zero_copy": not DirAccess.dir_exists_absolute(BAKED),
		"live_skeleton_only": live_files.size() == 1 and String(live_files[0]) == "manifest.json",
		"live_dirs": live_dirs.map(func (value): return String(value)),
		"live_layout_ok": live_files.size() == 1 and String(live_files[0]) == "manifest.json"
			and live_dirs.size() == 3 and live_dirs.has("blobs") and live_dirs.has("history") and live_dirs.has("index"),
	}


## 与 battle.gd _studio_frame_for 同一消费路径：unit.assetId → 素材快照 →
## StudioUnitVisual.resolve_frame(asset_root, descriptor, blob_root) 原位解析。
func _probe_consumption(level_result: Dictionary) -> Dictionary:
	if not bool(level_result.get("ok", false)):
		return {"ok": false, "assets": [], "frame_error": String(level_result.get("error", ""))}
	var chapter: Dictionary = level_result.get("chapter", {})
	var snapshot: Dictionary = chapter.get("user_assets", {}) if chapter.get("user_assets", {}) is Dictionary else {}
	var asset_root := String(chapter.get("studio_asset_root", ""))
	var blob_root := String(chapter.get("studio_blob_root", ""))
	var asset_ids: Array = []
	var frame_ok := false
	var frame_error := ""
	for key in ["playerUnits", "enemyUnits"]:
		for raw in chapter.get(key, []):
			if not raw is Dictionary:
				continue
			var aid := String((raw as Dictionary).get(&"assetId", ""))
			if aid.is_empty():
				continue
			asset_ids.append(aid)
			if not frame_ok and snapshot.has(aid):
				var descriptor: Dictionary = snapshot[aid] if snapshot[aid] is Dictionary else {}
				var frame: Dictionary = VisualScript.resolve_frame(asset_root, descriptor, blob_root)
				if bool(frame.get("ok", false)):
					frame_ok = true
				elif frame_error.is_empty():
					frame_error = String(frame.get("error", ""))
	return {"ok": frame_ok, "assets": asset_ids, "frame_error": frame_error}
