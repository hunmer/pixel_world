## studio_effect_preview_contract.gd — 网页特效试玩快照→独立场景自动开战验收契约。
## 职责：父进程合成临时技能库快照（与 server/assets.mjs godot-preview 路由包装格式
## 同构：{version:1, assets:[effect 素材 + 合成 skill]}，PNG 为真实生成的图集字节），
## 再以 OS.execute 拉起子进程用与生产一致的命令行形态（-- --studio-effect-preview=
## <绝对路径>）驱动真实 ImmersiveStagePreview：参数识别 → 临时库加载 → 唯一技能
## 自动选中 → 视口就绪自动开战 → 命中播放 → 自然播完 → 收场清零 → 手动可再战。
## 另覆盖：无参数普通启动零变化、快照缺失 / 坏 JSON / 多技能安全回退不误播。
## 子进程以 STUDIO_PREVIEW_CHILD_* 标记行回报，父进程按退出码 + 标记验收
## （失败附子进程输出尾部）。全程 headless，不启动图形游戏。
extends SceneTree

const SCRIPT_PATH := "res://tests/studio_effect_preview_contract.gd"
const PREVIEW_SCENE := preload("res://scenes/ImmersiveStagePreview.tscn")
## 子进程模式 / 用例名经环境变量传递（父进程 OS.set_environment 继承）；
## 生产参数 --studio-effect-preview= 则完全走真实命令行用户参数链路。
const CHILD_ENV := "PIXEL_STUDIO_EFFECT_PREVIEW_CHILD"
const CASE_ENV := "PIXEL_STUDIO_EFFECT_PREVIEW_CASE"
const ARG_PREFIX := "--studio-effect-preview="
const OK_MARK := "STUDIO_PREVIEW_CHILD_OK"
const FAIL_MARK := "STUDIO_PREVIEW_CHILD_FAIL"

## 合成图集：8 帧 16×16、4 列（图集 64×32）、8 fps → 命中动画约 1s，
## 尾段可跨入收场前等待窗口。
const FRAME_SIZE := 16
const FRAME_COUNT := 8
const COLUMNS := 4
const FX_FPS := 8.0
const EFFECT_ID := "fx_contract_snapshot"
const SKILL_ID := "studio_preview_skill"

var _failures: Array[String] = []
var _checks := 0
var _child_failures: Array[String] = []


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	if OS.get_environment(CHILD_ENV) == "1":
		await _run_child()
		return
	_run_parent()
	_finish()


func _expect(condition: bool, message: String) -> void:
	_checks += 1
	if condition:
		return
	_failures.append(message)
	print("[FAIL] %s" % message)


func _finish() -> void:
	if _failures.is_empty():
		print("STUDIO_EFFECT_PREVIEW_CONTRACT_OK checks=%d" % _checks)
		quit(0)
	else:
		print("STUDIO_EFFECT_PREVIEW_CONTRACT_FAIL checks=%d failures=%d" % [_checks, _failures.size()])
		for failure in _failures:
			print("  - %s" % failure)
		quit(1)


## ————— 父进程：合成快照 + 逐用例拉起子进程 —————


func _run_parent() -> void:
	var snapshot := _write_snapshot("studio_effect_snapshot.json", 1)
	var multi := _write_snapshot("studio_effect_snapshot_multi.json", 2)
	var garbage := _write_garbage("studio_effect_snapshot_garbage.json")
	var missing: String = _user_dir().path_join("studio_effect_snapshot_missing.json")
	OS.set_environment(CHILD_ENV, "1")
	_run_child_case("plain", [])
	_run_child_case("studio_arg", [ARG_PREFIX + snapshot])
	_run_child_case("missing_file", [ARG_PREFIX + missing])
	_run_child_case("garbage_file", [ARG_PREFIX + garbage])
	_run_child_case("multi_skill", [ARG_PREFIX + multi])


func _user_dir() -> String:
	return ProjectSettings.globalize_path("user://")


## 合成临时技能库快照：与 godot-preview 路由的包装一致（skill 条目
## {id, kind:"skill", name, effectId}，effect 条目内嵌 pngBase64 图集）。
func _write_snapshot(file_name: String, skill_count: int) -> String:
	DirAccess.make_dir_recursive_absolute(_user_dir())
	var rows := int(ceil(float(FRAME_COUNT) / float(COLUMNS)))
	var image := Image.create(COLUMNS * FRAME_SIZE, rows * FRAME_SIZE, false, Image.FORMAT_RGBA8)
	for y in image.get_height():
		for x in image.get_width():
			var frame_index := (y / FRAME_SIZE) * COLUMNS + (x / FRAME_SIZE)
			image.set_pixel(x, y, Color8(50 + frame_index * 20, 120, 170, 255))
	var png_path := _user_dir().path_join("studio_effect_atlas.png")
	var err := image.save_png(png_path)
	_expect(err == OK, "合成图集 PNG 应写入成功（err=%d）" % err)
	var effect := {
		"version": 1,
		"frameWidth": FRAME_SIZE,
		"frameHeight": FRAME_SIZE,
		"frameCount": FRAME_COUNT,
		"columns": COLUMNS,
		"fps": FX_FPS,
		"pivotX": FRAME_SIZE / 2,
		"pivotY": FRAME_SIZE / 2,
		"pngBase64": Marshalls.raw_to_base64(FileAccess.get_file_as_bytes(png_path)),
	}
	var assets: Array = [
		{"id": EFFECT_ID, "kind": "effect", "name": "契约·快照特效", "effect": effect},
	]
	for i in skill_count:
		var suffix := "" if i == 0 else "_%d" % i
		assets.append({
			"id": SKILL_ID + suffix,
			"kind": "skill",
			"name": "快照试玩技能%s" % suffix,
			"effectId": EFFECT_ID,
		})
	var path := _user_dir().path_join(file_name)
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_string(JSON.stringify({"version": 1, "assets": assets}))
	file.close()
	return path


func _write_garbage(file_name: String) -> String:
	var path := _user_dir().path_join(file_name)
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_string("不是 JSON：{")
	file.close()
	return path


## 以子进程跑真实命令行场景（与生产的差异仅在进程入口：生产传场景文件、契约传
## --script，两者解析 OS.get_cmdline_user_args 的路径完全一致）。阻塞至子进程退出，
## 按退出码 + OK 标记验收。
func _run_child_case(case_name: String, user_args: Array) -> void:
	OS.set_environment(CASE_ENV, case_name)
	var arguments: Array = ["--headless", "--path", ProjectSettings.globalize_path("res://"), "--script", SCRIPT_PATH]
	if not user_args.is_empty():
		arguments.append("--")
		arguments.append_array(user_args)
	var output: Array = []
	var code := OS.execute(OS.get_executable_path(), arguments, output, true)
	var text := "\n".join(PackedStringArray(output))
	var marker := "%s %s" % [OK_MARK, case_name]
	_expect(code == 0, "%s 子进程应零退出（实际 %d）" % [case_name, code])
	_expect(text.contains(marker), "%s 子进程应回报 OK 标记" % case_name)
	if code != 0 or not text.contains(marker):
		print("===== %s 子进程输出（尾部 40 行）=====" % case_name)
		var lines := text.split("\n")
		for line in lines.slice(maxi(0, lines.size() - 40)):
			print(line)


## ————— 子进程：真实命令行参数驱动实场景 —————


func _run_child() -> void:
	match OS.get_environment(CASE_ENV):
		"plain":
			await _child_plain()
		"studio_arg":
			await _child_studio(_snapshot_arg_value())
		"missing_file":
			await _child_fallback_missing(_snapshot_arg_value())
		"garbage_file":
			await _child_fallback_garbage(_snapshot_arg_value())
		"multi_skill":
			await _child_fallback_multi(_snapshot_arg_value())
	_finish_child()


func _snapshot_arg_value() -> String:
	for raw in OS.get_cmdline_user_args():
		var arg := String(raw)
		if arg.begins_with(ARG_PREFIX):
			return arg.substr(ARG_PREFIX.length())
	return ""


func _child_expect(condition: bool, message: String) -> void:
	if condition:
		return
	_child_failures.append(message)
	print("%s %s %s" % [FAIL_MARK, OS.get_environment(CASE_ENV), message])


func _finish_child() -> void:
	if _child_failures.is_empty():
		print("%s %s" % [OK_MARK, OS.get_environment(CASE_ENV)])
		quit(0)
	else:
		quit(1)


func _boot_preview() -> Node:
	var preview = PREVIEW_SCENE.instantiate()
	root.add_child(preview)
	return preview


## studio_arg：完整正向链路——快照读取 → 唯一技能选中 → 自动开战 → 命中播放 →
## 自然播完 → 收场清零 → 手动再战可用（跳过路径，验证未被自动开战锁死）。
func _child_studio(snapshot_path: String) -> void:
	var preview = _boot_preview()
	await process_frame
	await process_frame
	_child_expect(preview.effect_library_path == snapshot_path,
		"快照路径应注入 effect_library_path（实际 %s）" % preview.effect_library_path)
	_child_expect(preview._studio_preview_requested, "应识别为快照试玩链路")
	_child_expect(bool(preview._skill_library.get("ok", false)),
		"临时库应解析成功：%s" % preview._skill_library.get("error", ""))
	var skills: Array = preview._skill_library.get("skills", [])
	_child_expect(skills.size() == 1, "快照应恰含 1 个技能（实际 %d）" % skills.size())
	var selector: OptionButton = preview._skill_selector
	_child_expect(selector.item_count == 2, "选择器应为 无特效+快照技能（实际 %d）" % selector.item_count)
	_child_expect(selector.selected == 1, "唯一技能应被自动选中（实际 %d）" % selector.selected)
	_child_expect(not preview._skill_fx.is_empty(), "选中技能应解析出可用特效")
	var fx: Dictionary = preview._skill_fx.get("fx", {})
	_child_expect(int(fx.get("frame_count", 0)) == FRAME_COUNT, "解析帧数应与快照声明一致")
	# 视口就绪后自动开战（生产路径 _auto_start_studio_preview）。
	var deadline := Time.get_ticks_msec() + 15000
	while not preview.stage.is_presenting() and Time.get_ticks_msec() < deadline:
		await process_frame
	_child_expect(preview._studio_auto_started, "应触发过自动开战")
	_child_expect(preview.stage.is_presenting(), "快照试玩演出应自动开始")
	# 命中特效观测：播放器在首个命中帧惰性创建，出现后连接信号并补记已在台特效。
	# 播放器始终为空 = 命中链路整体失效：下方 spawned/finished 断言无条件执行，必判失败。
	var counts := {"spawned": 0, "finished": 0}
	deadline = Time.get_ticks_msec() + 15000
	while preview._fx_player == null and preview.stage.is_presenting() and Time.get_ticks_msec() < deadline:
		await process_frame
	if preview._fx_player != null:
		counts.spawned = preview._fx_player.active_count()
		preview._fx_player.fx_spawned.connect(func(_sprite): counts.spawned += 1)
		preview._fx_player.fx_finished.connect(func(_sprite): counts.finished += 1)
	# 等演出自然收场（含收场前等待窗口里的特效尾段）。
	deadline = Time.get_ticks_msec() + 40000
	while preview.stage.is_presenting() and Time.get_ticks_msec() < deadline:
		await process_frame
	_child_expect(not preview.stage.is_presenting(), "快照试玩演出应自然结束")
	_child_expect(counts.spawned >= 1, "快照特效应自动命中播放（播放器%s，实际 %d）"
		% ["为空" if preview._fx_player == null else "已创建", counts.spawned])
	_child_expect(counts.finished == counts.spawned,
		"快照特效应全部自然播完（spawned %d / finished %d）" % [counts.spawned, counts.finished])
	if preview._fx_player != null:
		_child_expect(preview._fx_player.active_count() == 0,
			"收场后应无残留（实际 %d）" % preview._fx_player.active_count())
	# 手动再次开战仍可用。
	preview._start_battle()
	await process_frame
	await process_frame
	_child_expect(preview.stage.is_presenting(), "手动再次开战应可用")
	if preview.stage.is_presenting():
		preview.stage.request_skip()
		deadline = Time.get_ticks_msec() + 8000
		while preview.stage.is_presenting() and Time.get_ticks_msec() < deadline:
			await process_frame
		_child_expect(not preview.stage.is_presenting(), "手动再战演出应可跳过收场")
	preview.queue_free()
	await process_frame


## plain：无参数普通启动零变化——内置库、不自动开战、默认无特效、手动开战正常。
func _child_plain() -> void:
	var preview = _boot_preview()
	await process_frame
	await process_frame
	_child_expect(preview.effect_library_path.is_empty(),
		"无参数启动应保持内置库路径（实际 %s）" % preview.effect_library_path)
	_child_expect(not preview._studio_preview_requested, "无参数不应进入快照试玩链路")
	_child_expect(bool(preview._skill_library.get("ok", false)), "内置库应照常加载")
	_child_expect(preview._skill_fx.is_empty(), "默认应无特效选中")
	_child_expect(preview._skill_selector.selected == 0,
		"默认选中应为「无特效」（实际 %d）" % preview._skill_selector.selected)
	await _assert_no_auto_start(preview, 1200)
	# 手动开战链路仍正常（完整演出自然收场）。
	preview._start_battle()
	var deadline := Time.get_ticks_msec() + 20000
	while not preview.stage.is_presenting() and Time.get_ticks_msec() < deadline:
		await process_frame
	_child_expect(preview.stage.is_presenting(), "手动开战应可用")
	deadline = Time.get_ticks_msec() + 30000
	while preview.stage.is_presenting() and Time.get_ticks_msec() < deadline:
		await process_frame
	_child_expect(not preview.stage.is_presenting(), "手动开战演出应自然收场")
	preview.queue_free()
	await process_frame


## missing_file：快照不存在——不注入路径、不自动开战，手动链路不受影响。
func _child_fallback_missing(snapshot_path: String) -> void:
	var preview = _boot_preview()
	await process_frame
	await process_frame
	_child_expect(preview.effect_library_path.is_empty(),
		"快照缺失不应注入库路径（实际 %s）" % preview.effect_library_path)
	_child_expect(not preview._studio_preview_requested, "快照缺失不应进入试玩链路")
	_child_expect(bool(preview._skill_library.get("ok", false)), "缺快照应回落内置库")
	await _assert_no_auto_start(preview, 1200)
	await _manual_quick_battle(preview)
	preview.queue_free()
	await process_frame


## garbage_file：坏 JSON——注入路径但库解析失败，选择器只剩「无特效」，不误播。
func _child_fallback_garbage(snapshot_path: String) -> void:
	var preview = _boot_preview()
	await process_frame
	await process_frame
	_child_expect(preview.effect_library_path == snapshot_path,
		"坏库路径应已注入（实际 %s）" % preview.effect_library_path)
	_child_expect(preview._studio_preview_requested, "参数本身有效应进入试玩链路")
	_child_expect(not bool(preview._skill_library.get("ok", false)), "坏 JSON 库应解析失败")
	_child_expect(preview._skill_selector.item_count == 1,
		"坏库选择器应只剩「无特效」（实际 %d）" % preview._skill_selector.item_count)
	_child_expect(preview._skill_fx.is_empty(), "坏库不应选中任何技能")
	await _assert_no_auto_start(preview, 1200)
	await _manual_quick_battle(preview)
	preview.queue_free()
	await process_frame


## multi_skill：技能数不为 1——不自动选中、不自动开战，其余链路可用。
func _child_fallback_multi(snapshot_path: String) -> void:
	var preview = _boot_preview()
	await process_frame
	await process_frame
	_child_expect(preview.effect_library_path == snapshot_path,
		"多技能快照路径应已注入（实际 %s）" % preview.effect_library_path)
	_child_expect(preview._studio_preview_requested, "多技能快照应进入试玩链路")
	_child_expect(bool(preview._skill_library.get("ok", false)), "多技能库应解析成功")
	var skills: Array = preview._skill_library.get("skills", [])
	_child_expect(skills.size() == 2, "快照应含 2 个技能（实际 %d）" % skills.size())
	_child_expect(preview._skill_selector.item_count == 3,
		"选择器应为 无特效+2 技能（实际 %d）" % preview._skill_selector.item_count)
	_child_expect(preview._skill_selector.selected == 0,
		"技能数不为 1 时不应自动选中（实际 %d）" % preview._skill_selector.selected)
	_child_expect(preview._skill_fx.is_empty(), "未选中技能则无特效")
	await _assert_no_auto_start(preview, 1200)
	await _manual_quick_battle(preview)
	preview.queue_free()
	await process_frame


## 沉默窗口断言：指定毫秒内不自动开战（安全回退链路的「不误播」）。
func _assert_no_auto_start(preview: Node, msec: int) -> void:
	var deadline := Time.get_ticks_msec() + msec
	while Time.get_ticks_msec() < deadline:
		if preview.stage.is_presenting() or preview._studio_auto_started:
			break
		await process_frame
	_child_expect(not preview._studio_auto_started, "不应自动开战")
	_child_expect(not preview.stage.is_presenting(), "舞台不应自动进入演出")


## 手动快速开战（跳过路径）：证明回退场景下按钮链路仍完整可用。
func _manual_quick_battle(preview: Node) -> void:
	preview._start_battle()
	var deadline := Time.get_ticks_msec() + 10000
	while not preview.stage.is_presenting() and Time.get_ticks_msec() < deadline:
		await process_frame
	if not preview.stage.is_presenting():
		_child_expect(false, "回退场景手动开战应可用")
		return
	preview.stage.request_skip()
	deadline = Time.get_ticks_msec() + 8000
	while preview.stage.is_presenting() and Time.get_ticks_msec() < deadline:
		await process_frame
	_child_expect(not preview.stage.is_presenting(), "回退场景手动演出应可跳过收场")
