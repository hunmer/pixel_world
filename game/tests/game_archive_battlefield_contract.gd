extends SceneTree

## tests/game_archive_battlefield_contract.gd — Node→Godot 战场导出接缝契约（P1.4）
## （由 tests/tactics_studio_battlefield_contract.gd 改名；服务端目录同步由
## tactics-studio 改名为 game-archive，历史资料沿用旧名）
## 职责：验证战棋工作室（game-archive，Node）经草稿 API 导出的战场 JSON
## 能被 Godot 侧真实 BattlefieldLoader.load_battlefield() 加载为可玩 chapter，
## 且横纵坐标/宽高不可互换（非方阵矩阵 + 不对称地形双重防护）。
##
## 两种运行模式：
##   1) 独立模式（契约 runner 默认，无用户参数）：
##      godot --headless --path . --script res://tests/game_archive_battlefield_contract.gd
##      Godot 侧自建同构夹具：arena 编辑版（改一格地形 + 移动一个单位）、非方阵 matrix、
##      river/ambush/building 样例直读 res:// + 既有 data/battlefields 全量可加载。
##   2) 接缝模式（game-archive/test/seam_godot.test.mjs 拉起）：
##      godot --headless --path . --script res://tests/game_archive_battlefield_contract.gd \
##            -- --seam-spec /abs/path/spec.json
##      spec.json = {"cases": [{"file": "/abs/path.json", "kind": "arena_edited|river|matrix|ambush|building|existing"}]}
##      逐条加载导出文件并按 kind 断言；全部通过打印 GAME_ARCHIVE_SEAM_OK 并退出 0。
##      接缝模式只读 spec 与导出文件，不写任何磁盘状态。
##
## 联合调用（验收复跑，仓库根目录）：
##   1) npm --prefix game-archive run test:seam
##      （Node 侧生成接缝 spec：arena 编辑导出 + 非方阵矩阵夹具 + 既有内置战场 →
##        拉起本契约接缝模式逐 case 断言）
##   2) python3 tools/run_contracts.py --test game_archive_battlefield --out "$(mktemp -d)"
##      （manifest 独立口径：不依赖 Node API 可用性）
##
## 临时目录为每次运行独有（进程号 + 启动 tick），只清理本次生成的文件，
## 不触碰 user://battlefields（玩家数据区）与其他并发运行。

const BattlefieldLoaderScript = preload("res://scripts/core/battlefield_loader.gd")

var failures: Array[String] = []

## 本进程独有的临时目录（OS 临时区 + 进程号 + 启动 tick），懒创建，见 _tmp_root()。
var _tmp_root_cache := ""

const BUILDING_PATH := "res://tests/fixtures/battlefields/building_demo.json"
const BUILTIN_DIR := "res://tests/fixtures/battlefields"


func _expect(condition: bool, message: String) -> void:
	if not condition:
		failures.append(message)


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	var spec_path := _seam_spec_arg()
	if not spec_path.is_empty():
		_run_seam(spec_path)
	else:
		_run_standalone()


# ---------------------------------------------------------------- 独立模式 --


func _run_standalone() -> void:
	_test_arena_edited()
	_test_matrix_nonsquare()
	_test_river()
	_test_ambush()
	_test_building()
	_test_existing_battlefields()
	# 只清理本次运行独有的临时目录；父目录与其他并发/遗留运行互不干扰
	if not _tmp_root_cache.is_empty() and DirAccess.dir_exists_absolute(_tmp_root_cache):
		for f in DirAccess.get_files_at(_tmp_root_cache):
			DirAccess.remove_absolute(_tmp_root_cache.path_join(f))
		DirAccess.remove_absolute(_tmp_root_cache)
	if failures.is_empty():
		print("GAME_ARCHIVE_BATTLEFIELD_CONTRACT_OK")
		quit(0)
	else:
		_report_and_fail()


## 模拟工作室编辑：building_demo 读入 → cell (0,2) plain→forest + hero (1,4)→(2,4) → 落盘 → 加载
func _test_arena_edited() -> void:
	var text := FileAccess.get_file_as_string(BUILDING_PATH)
	if text.is_empty():
		_expect(false, "读取 %s 失败" % BUILDING_PATH)
		return
	var doc = JSON.parse_string(text)
	if not (doc is Dictionary):
		_expect(false, "解析 %s 失败" % BUILDING_PATH)
		return
	var rows: Array = doc["rows"]
	rows[2] = "f..........."
	var player_units: Array = doc["playerUnits"]
	player_units[0]["x"] = 2
	var path := _write_tmp("arena_edited.json", JSON.stringify(doc))
	_assert_arena_edited(BattlefieldLoaderScript.load_battlefield(path), "standalone/building_edited")


## 非方阵矩阵夹具：3 宽 × 2 高 + 不对称地形（防横纵互换的双重保险）
func _test_matrix_nonsquare() -> void:
	var doc := {
		"id": "matrix_fixture",
		"name": "非方阵夹具",
		"description": "P1.4 横纵互换防护夹具：3 宽 × 2 高。",
		"map": [["plain", "forest", "plain"], ["water", "plain", "forest"]],
		"playerUnits": [{"class": "swordsman", "name": "玛蒂尔达", "level": 2, "x": 2, "y": 1}],
		"enemyUnits": [{"class": "archer", "name": "游弓手", "level": 2, "x": 1, "y": 1}],
	}
	var path := _write_tmp("matrix_fixture.json", JSON.stringify(doc))
	_assert_matrix(BattlefieldLoaderScript.load_battlefield(path), "standalone/matrix")


func _test_river() -> void:
	var path := _write_tmp("river_fixture.json", JSON.stringify(_river_fixture()))
	_assert_river(BattlefieldLoaderScript.load_battlefield(path), "standalone/river")


func _test_ambush() -> void:
	var path := _write_tmp("ambush_fixture.json", JSON.stringify(_ambush_fixture()))
	_assert_ambush(BattlefieldLoaderScript.load_battlefield(path), "standalone/ambush")


## river_crossing 等价内联夹具（原预制文件已裁撤，内容逐字段保真）
func _river_fixture() -> Dictionary:
	return {
		"id": "river_crossing",
		"name": "渡河攻坚战",
		"description": "13×11 中央河流 + 两座桥（y4/y8），东岸要塞封锁南桥。",
		"victory": { "type": "defeat_boss" },
		"defeat": { "type": "all_players_dead" },
		"map": [
			"plain forest plain plain plain water water water plain plain forest plain plain",
			"plain plain plain forest plain water water water plain plain plain forest plain",
			"forest plain plain plain plain water water water plain forest plain plain plain",
			"plain plain forest plain plain water water water plain plain plain plain forest",
			"plain plain plain village plain plain plain plain plain plain plain forest plain",
			"forest plain plain plain plain water water water forest plain plain plain plain",
			"plain plain forest plain plain water water water plain plain forest plain plain",
			"plain plain plain plain forest water water water plain plain plain plain plain",
			"plain plain plain plain plain plain plain plain fort plain plain forest plain",
			"plain forest plain plain plain water water water plain plain plain plain plain",
			"plain plain plain forest plain water water water forest plain plain plain plain"
		],
		"playerUnits": [
			{ "class": "lancer", "name": "银枪", "level": 3, "x": 2, "y": 5 },
			{ "class": "swordsman", "name": "罗兰", "level": 3, "x": 2, "y": 4 },
			{ "class": "knight", "name": "铁盾", "level": 3, "x": 0, "y": 4 },
			{ "class": "archer", "name": "薇拉", "level": 2, "x": 3, "y": 4 },
			{ "class": "priest", "name": "塞西尔", "level": 2, "x": 2, "y": 6 }
		],
		"enemyUnits": [
			{ "characterId": "young_crusader", "is_boss": true, "level": 3, "x": 9, "y": 4 },
			{ "class": "berserker", "name": "血斧", "level": 2, "x": 9, "y": 8 },
			{ "class": "archer", "level": 2, "x": 10, "y": 9 },
			{ "characterId": "hierarch", "level": 2, "x": 11, "y": 6 },
			{ "class": "assassin", "name": "影刃", "level": 3, "x": 8, "y": 5 }
		]
	}


## ambush_reinforce 等价内联夹具（原预制文件已裁撤，内容逐字段保真）
func _ambush_fixture() -> Dictionary:
	return {
		"id": "ambush_reinforce",
		"name": "峡谷伏击·增援",
		"description": "8×6 增援演示：先头敌军 2 人，第 2/3 轮援军从谷口包抄入场。",
		"rows": [
			"..m....",
			"m..m..m",
			".......",
			"..f.f..",
			"m....m.",
			"..m...."
		],
		"playerUnits": [
			{ "class": "knight", "name": "铁盾", "level": 3, "x": 2, "y": 2 },
			{ "class": "priest", "name": "塞西尔", "level": 2, "x": 3, "y": 3 },
			{ "class": "archer", "name": "薇拉", "level": 2, "x": 4, "y": 3 }
		],
		"enemyUnits": [
			{ "class": "berserker", "name": "血斧", "level": 2, "x": 4, "y": 2 },
			{ "class": "lancer", "level": 2, "x": 5, "y": 3 }
		],
		"victory": { "type": "rout" },
		"reinforcements": [
			{
				"turn": 2,
				"units": [ { "class": "archer", "level": 2 } ],
				"positions": [ { "x": 0, "y": 2 } ]
			},
			{
				"turn": 3,
				"units": [
					{ "class": "berserker", "level": 2 },
					{ "class": "assassin", "name": "影刃", "level": 3 }
				],
				"positions": [ { "x": 6, "y": 5 }, { "x": 6, "y": 2 } ]
			}
		]
	}


func _test_building() -> void:
	_assert_building(BattlefieldLoaderScript.load_battlefield(BUILDING_PATH), "standalone/building")


## 既有内置战场全量：只要求可加载 + chapter 结构合法（generic 口径）
func _test_existing_battlefields() -> void:
	var dir := DirAccess.open(BUILTIN_DIR)
	_expect(dir != null, "目录不存在: %s" % BUILTIN_DIR)
	if dir == null:
		return
	var files: Array[String] = []
	dir.list_dir_begin()
	var fn := dir.get_next()
	while not fn.is_empty():
		if fn.get_extension() == "json" and not dir.current_is_dir():
			files.append(fn)
		fn = dir.get_next()
	dir.list_dir_end()
	files.sort()
	_expect(files.size() >= 1, "内置战场不足 1 个（当前 %d）" % files.size())
	for f in files:
		var res := BattlefieldLoaderScript.load_battlefield(BUILTIN_DIR + "/" + f)
		_assert_generic(res, "standalone/existing(%s)" % f)


# ---------------------------------------------------------------- 接缝模式 --


## 从用户参数里取 --seam-spec <path>（无则空串 = 独立模式）
func _seam_spec_arg() -> String:
	var args := OS.get_cmdline_user_args()
	for i in range(args.size()):
		if String(args[i]) == "--seam-spec" and i + 1 < args.size():
			return String(args[i + 1])
	return ""


func _run_seam(spec_path: String) -> void:
	if not FileAccess.file_exists(spec_path):
		push_error("接缝 spec 文件不存在: %s" % spec_path)
		quit(1)
		return
	var spec = JSON.parse_string(FileAccess.get_file_as_string(spec_path))
	if not (spec is Dictionary) or not ((spec as Dictionary).get("cases") is Array):
		push_error("接缝 spec 必须是 {\"cases\": [{\"file\",\"kind\"}]}: %s" % spec_path)
		quit(1)
		return
	var cases: Array = (spec as Dictionary)["cases"]
	for c in cases:
		if not (c is Dictionary):
			failures.append("接缝 spec 的 case 必须是对象")
			continue
		var case_dict: Dictionary = c
		var file_path := String(case_dict.get("file", ""))
		var kind := String(case_dict.get("kind", ""))
		var label := "seam/%s(%s)" % [kind, file_path.get_file()]
		var res := BattlefieldLoaderScript.load_battlefield(file_path)
		var before := failures.size()
		match kind:
			"arena_edited":
				_assert_arena_edited(res, label)
			"river":
				_assert_river(res, label)
				if bool(res.get("ok", false)):
					_expect(res["chapter"]["map"][0][0] == &"forest", "%s 导出编辑格 (0,0) 应为 forest" % label)
			"matrix":
				_assert_matrix(res, label)
			"ambush":
				_assert_ambush(res, label)
			"building":
				_assert_building(res, label)
			"existing":
				_assert_generic(res, label)
			_:
				failures.append("未知接缝 case kind: %s" % kind)
		if failures.size() == before:
			print("SEAM_CASE %s %s PASS" % [kind, file_path.get_file()])
		else:
			print("SEAM_CASE %s %s FAIL" % [kind, file_path.get_file()])
	if failures.is_empty():
		print("GAME_ARCHIVE_SEAM_OK")
		quit(0)
	else:
		_report_and_fail()


func _report_and_fail() -> void:
	for failure in failures:
		push_error(failure)
	quit(1)


# ---------------------------------------------------------------- 断言群 --


## chapter 通用结构断言（固定战场的宽高、地形和单位）。
## 返回 false 表示加载失败，调用方应跳过后续深断言。
func _assert_common(res: Dictionary, label: String) -> bool:
	if not bool(res.get("ok", false)):
		_expect(false, "%s 加载失败: %s" % [label, res.get("error", "")])
		return false
	var ch: Dictionary = res["chapter"]
	var w := int(ch["width"])
	var h := int(ch["height"])
	_expect(w > 0 and h > 0, "%s 尺寸无效 %dx%d" % [label, w, h])
	_expect((ch["map"] as Array).size() == h, "%s map 行数 != height" % label)
	_expect(String(ch["name"]) != "", "%s chapter 缺 name" % label)
	for y in range(h):
		_expect((ch["map"][y] as Array).size() == w, "%s map 第 %d 行宽 != width" % [label, y])
	var occupied := {}
	for key in ["playerUnits", "enemyUnits"]:
		var expect_faction := &"player" if key == "playerUnits" else &"enemy"
		for u in ch[key]:
			var unit: Dictionary = u
			_expect(unit[&"faction"] == expect_faction, "%s %s 阵营错误" % [label, key])
			var pos: Vector2i = unit[&"position"]
			_expect(pos.x >= 0 and pos.y >= 0 and pos.x < w and pos.y < h,
				"%s 单位 %s 坐标越界 %s" % [label, unit[&"name"], str(pos)])
			_expect(not occupied.has(pos), "%s 单位重叠在 %s" % [label, str(pos)])
			occupied[pos] = true
			_expect(int(unit[&"hp"]) > 0 and int(unit[&"stats"][&"hp"]) > 0,
				"%s 单位 %s HP 无效" % [label, unit[&"name"]])
			_expect(not (unit[&"weapon"] as Dictionary).is_empty(),
				"%s 单位 %s 缺武器" % [label, unit[&"name"]])
	return true


## building_demo 编辑版：改一格地形 + 移动一个单位，其余字段保持原样
func _assert_arena_edited(res: Dictionary, label: String) -> void:
	if not _assert_common(res, label):
		return
	var info: Dictionary = res["info"]
	var ch: Dictionary = res["chapter"]
	_expect(String(info["id"]) == "building_demo", "%s info.id 应为 building_demo（得到 %s）" % [label, info["id"]])
	_expect(String(info["name"]) == "建筑视觉验收：中世纪瞭望塔", "%s info.name 漂移" % label)
	_expect(String(info["description"]) != "", "%s info.description 丢失" % label)
	_expect(int(ch["width"]) == 12 and int(ch["height"]) == 10, "%s 尺寸应为 12x10" % label)
	# 编辑点：cell (x=0, y=2) plain → forest；若横纵互换会落到 map[0][2]
	_expect(ch["map"][2][0] == &"forest", "%s 编辑格 (0,2) 未生效为 forest" % label)
	_expect(ch["map"][0][2] == &"plain", "%s 横纵互换防护：map[0][2] 应保持 plain" % label)
	_expect(ch["map"][2][3] == &"plain" and ch["map"][9][11] == &"plain", "%s 未编辑格被改动" % label)
	# hero (1,4) → (2,4)（编辑 x，避开 knight_officer 的 (0,4)）；血斧 (10,4) 不动
	_expect((ch["playerUnits"] as Array).size() == 7, "%s 玩家单位数应为 7" % label)
	_expect((ch["enemyUnits"] as Array).size() == 4, "%s 敌方单位数应为 4" % label)
	if (ch["playerUnits"] as Array).size() == 7:
		var u: Dictionary = ch["playerUnits"][0]
		_expect(String(u.get(&"characterId", &"")) == "hero", "%s 玩家单位 characterId 应保留为 hero" % label)
		_expect(u[&"position"] == Vector2i(2, 4), "%s hero 应移动到 (2,4)（得到 %s）" % [label, str(u[&"position"])])
	if (ch["enemyUnits"] as Array).size() == 4:
		var e: Dictionary = ch["enemyUnits"][0]
		_expect(String(e[&"name"]) == "血斧", "%s 敌方单位名漂移" % label)
		_expect(e[&"position"] == Vector2i(10, 4), "%s 血斧位置不应变化" % label)
	# building_demo 声明了 defeat_boss / all_players_dead；增援未声明（建筑与布局字段则保留）
	_expect((ch.get("victory", {}) as Dictionary).get(&"type", &"") == &"defeat_boss", "%s victory.type 应为 defeat_boss" % label)
	_expect((ch.get("defeat", {}) as Dictionary).get(&"type", &"") == &"all_players_dead", "%s defeat.type 应为 all_players_dead" % label)
	_expect(not ch.has("reinforcements"), "%s 不应携带 reinforcements" % label)
	_expect((ch.get("buildings", []) as Array).size() == 1, "%s 建筑实例应原样保留" % label)


## river_crossing：map 全名写法（13x11 非方阵）+ defeat_boss + 剧情角色 characterId
func _assert_river(res: Dictionary, label: String) -> void:
	if not _assert_common(res, label):
		return
	var ch: Dictionary = res["chapter"]
	_expect(int(ch["width"]) == 13 and int(ch["height"]) == 11, "%s 尺寸应为 13x11（非方阵）" % label)
	# 河道与地标（不对称格防横纵互换）
	_expect(ch["map"][0][5] == &"water" and ch["map"][0][7] == &"water", "%s y=0 河道丢失" % label)
	_expect(ch["map"][8][8] == &"fort", "%s (8,8) 要塞丢失" % label)
	_expect(ch["map"][4][3] == &"village" and ch["map"][4][11] == &"forest", "%s y=4 桥排地标漂移" % label)
	_expect((ch["playerUnits"] as Array).size() == 5, "%s 玩家应为 5 人" % label)
	_expect((ch["enemyUnits"] as Array).size() == 5, "%s 敌方应为 5 人" % label)
	# 胜负条件：defeat_boss 指向唯一 is_boss 敌军
	var v: Dictionary = ch.get("victory", {})
	_expect(v.get(&"type", &"") == &"defeat_boss", "%s victory.type 应为 defeat_boss" % label)
	var bosses: Array = (ch["enemyUnits"] as Array).filter(
		func(u) -> bool: return bool((u as Dictionary).get(&"is_boss", false)))
	_expect(bosses.size() == 1, "%s 应恰有 1 名 is_boss 敌军（得到 %d）" % [label, bosses.size()])
	if bosses.size() == 1 and not v.is_empty():
		var boss: Dictionary = bosses[0]
		_expect(v[&"boss_id"] == boss[&"id"] and v[&"boss_name"] == boss[&"name"],
			"%s victory.boss_id/boss_name 与 is_boss 单位不一致" % label)
		_expect(boss.get(&"characterId", &"") == &"young_crusader", "%s 首领 characterId 丢失" % label)
		_expect(boss[&"position"] == Vector2i(9, 4), "%s 首领位置应为 (9,4)" % label)
	# 剧情角色：hierarch 通过 characterId 登记（class/name 由登记表补全）
	var hierarch_found := false
	for u in ch["enemyUnits"]:
		if (u as Dictionary).get(&"characterId", &"") == &"hierarch":
			hierarch_found = true
			_expect((u as Dictionary)[&"position"] == Vector2i(11, 6), "%s hierarch 位置应为 (11,6)" % label)
	_expect(hierarch_found, "%s hierarch 角色引用丢失" % label)
	var defeat: Dictionary = ch.get("defeat", {})
	_expect(defeat.get(&"type", &"") == &"all_players_dead" and not defeat.has(&"turn_limit"),
		"%s defeat 应为 all_players_dead（无 turn_limit）" % label)
	_expect(not ch.has("reinforcements"), "%s 不应携带 reinforcements" % label)
	_expect(not ch.has("buildings"), "%s 不应携带 buildings" % label)


## 非方阵矩阵夹具：3 宽 × 2 高；宽高或坐标互换即挂
func _assert_matrix(res: Dictionary, label: String) -> void:
	if not _assert_common(res, label):
		return
	var ch: Dictionary = res["chapter"]
	_expect(int(ch["width"]) == 3 and int(ch["height"]) == 2,
		"%s 尺寸应为 3x2（得到 %dx%d）" % [label, int(ch["width"]), int(ch["height"])])
	# 不对称地形双重防护：x=1,y=0 是 forest；x=0,y=1 是 water（互换即挂）
	_expect(ch["map"][0][1] == &"forest", "%s map[0][1] 应为 forest（横纵互换防护）" % label)
	_expect(ch["map"][1][0] == &"water", "%s map[1][0] 应为 water（横纵互换防护）" % label)
	_expect(ch["map"][0][0] == &"plain" and ch["map"][1][2] == &"forest", "%s 其余格地形漂移" % label)
	_expect((ch["playerUnits"] as Array).size() == 1, "%s 玩家单位数应为 1" % label)
	if (ch["playerUnits"] as Array).size() == 1:
		var u: Dictionary = ch["playerUnits"][0]
		_expect(String(u[&"name"]) == "玛蒂尔达", "%s 玩家单位名漂移" % label)
		_expect(u[&"position"] == Vector2i(2, 1),
			"%s 玩家应位于 (2,1)（若坐标互换则 y=2 已越界，加载应被拒绝）" % label)
	_expect((ch["enemyUnits"] as Array).size() == 1, "%s 敌方单位数应为 1" % label)
	if (ch["enemyUnits"] as Array).size() == 1:
		_expect((ch["enemyUnits"][0] as Dictionary)[&"position"] == Vector2i(1, 1), "%s 敌方应位于 (1,1)" % label)


## ambush_reinforce：显式 rout 胜利 + 按回合增援波次（轮次/数量/落点/顺序）
func _assert_ambush(res: Dictionary, label: String) -> void:
	if not _assert_common(res, label):
		return
	var ch: Dictionary = res["chapter"]
	_expect(int(ch["width"]) == 7 and int(ch["height"]) == 6, "%s 尺寸应为 7x6" % label)
	_expect(ch["map"][0][2] == &"mountain", "%s (2,0) 山地丢失" % label)
	_expect(ch["map"][3][2] == &"forest" and ch["map"][3][4] == &"forest", "%s y=3 林地丢失" % label)
	_expect((ch["playerUnits"] as Array).size() == 3, "%s 初始玩家应为 3 人" % label)
	_expect((ch["enemyUnits"] as Array).size() == 2, "%s 初始敌军应为 2 人" % label)
	var v: Dictionary = ch.get("victory", {})
	_expect(v.get(&"type", &"") == &"rout", "%s victory.type 应为 rout" % label)
	_expect(not ch.has("defeat"), "%s 不应携带 defeat" % label)
	# 增援波次：轮次/数量/落点/顺序全保留
	var waves: Array = ch.get("reinforcements", [])
	_expect(waves.size() == 2, "%s 增援波次应为 2（得到 %d）" % [label, waves.size()])
	if waves.size() == 2:
		var w0: Dictionary = waves[0]
		var w1: Dictionary = waves[1]
		_expect(int(w0[&"turn"]) == 2 and (w0[&"units"] as Array).size() == 1, "%s 第 1 波应为第 2 轮 1 人" % label)
		_expect(int(w1[&"turn"]) == 3 and (w1[&"units"] as Array).size() == 2, "%s 第 2 波应为第 3 轮 2 人" % label)
		if (w0[&"units"] as Array).size() == 1:
			var u0: Dictionary = w0[&"units"][0]
			_expect(u0[&"position"] == Vector2i(0, 2), "%s 第 1 波落点应为 (0,2)" % label)
			_expect(u0[&"faction"] == &"enemy", "%s 增援应为敌方" % label)
		if (w1[&"units"] as Array).size() == 2:
			var b: Dictionary = w1[&"units"][0]
			var a: Dictionary = w1[&"units"][1]
			_expect(b[&"position"] == Vector2i(6, 5), "%s 第 2 波狂战士落点应为 (6,5)" % label)
			_expect(String(a[&"name"]) == "影刃" and a[&"position"] == Vector2i(6, 2),
				"%s 第 2 波影刃落点/名称漂移" % label)
	_expect(not ch.has("buildings"), "%s 不应携带 buildings" % label)
	_expect(not ch.has("block_layout"), "%s 不应携带 block_layout" % label)


## building_demo：block_layout 归一化 + 建筑实例 + 素材快照（占地/哈希）
func _assert_building(res: Dictionary, label: String) -> void:
	if not _assert_common(res, label):
		return
	var info: Dictionary = res["info"]
	var ch: Dictionary = res["chapter"]
	_expect(String(info["id"]) == "building_demo", "%s info.id 应为 building_demo" % label)
	_expect(not bool(info["hosting"]), "%s info.hosting 应为 false" % label)
	_expect(int(ch["width"]) == 12 and int(ch["height"]) == 10, "%s 尺寸应为 12x10" % label)
	# block_layout：版本/缺省高度/全格归一化
	var layout: Dictionary = ch.get("block_layout", {})
	_expect(int(layout.get("version", -1)) == 1, "%s block_layout.version 应为 1" % label)
	_expect(int(layout.get("default_z", -1)) == 0, "%s block_layout.default_z 应为 0" % label)
	_expect((layout.get("cells", []) as Array).size() == 12 * 10, "%s block_layout.cells 应归一化为 120 格" % label)
	# 建筑：实例 ID / 素材引用 / 位置 / 朝向
	var buildings: Array = ch.get("buildings", [])
	_expect(buildings.size() == 1, "%s 建筑数应为 1" % label)
	if buildings.size() == 1:
		var b: Dictionary = buildings[0]
		_expect(String(b["instance_id"]) == "demo_tower_1", "%s 建筑 instance_id 漂移" % label)
		_expect(String(b["asset_id"]) == "medieval_watchtower_3a44869debc9", "%s 建筑 asset_id 漂移" % label)
		_expect(int(b["x"]) == 4 and int(b["y"]) == 4 and int(b["rotation"]) == 0, "%s 建筑 (4,4)/朝向 0 漂移" % label)
	# 素材快照：引用、类别、占地与内容哈希
	var ua: Dictionary = ch.get("user_assets", {})
	_expect(ua.has("medieval_watchtower_3a44869debc9"), "%s user_assets 缺建筑素材" % label)
	if ua.has("medieval_watchtower_3a44869debc9"):
		var asset: Dictionary = ua["medieval_watchtower_3a44869debc9"]
		var render: Dictionary = asset.get("render", {})
		var footprint: Dictionary = render.get("footprint", {})
		_expect(String(asset.get("kind", "")) == "building", "%s 素材 kind 应为 building" % label)
		_expect(int(footprint.get("w", 0)) == 2 and int(footprint.get("h", 0)) == 2, "%s 素材占地应为 2x2" % label)
		_expect(String(asset.get("sha256", "")) == "3a44869debc92e0d7bbdd3811320e1500611cb549021b355ca9eeee60cb5a377",
			"%s 素材 sha256 漂移" % label)
	_expect((ch["playerUnits"] as Array).size() == 7 and (ch["enemyUnits"] as Array).size() == 4, "%s 应为 7v4" % label)
	_expect(ch["map"][4][4] == &"plain" and ch["map"][9][11] == &"plain", "%s 地形应全 plain" % label)
	_expect((ch.get("victory", {}) as Dictionary).get(&"type", &"") == &"defeat_boss"
		and (ch.get("defeat", {}) as Dictionary).get(&"type", &"") == &"all_players_dead",
		"%s 应携带 defeat_boss / all_players_dead" % label)
	_expect(not ch.has("reinforcements"), "%s 不应携带 reinforcements" % label)


## 既有战场通用口径：可加载 + chapter 结构合法
func _assert_generic(res: Dictionary, label: String) -> void:
	_assert_common(res, label)


# ---------------------------------------------------------------- 工具函数 --


## OS 临时区下本进程独有目录：TMPDIR/TEMP 缺失时回退 user://，
## 目录名含进程号与启动 tick，并发运行互不写同一文件。
func _tmp_root() -> String:
	if _tmp_root_cache.is_empty():
		var base := OS.get_environment("TMPDIR")
		if base.is_empty():
			base = OS.get_environment("TEMP")
		if not DirAccess.dir_exists_absolute(base):
			base = ProjectSettings.globalize_path("user://")
		_tmp_root_cache = base.path_join(
		"game_archive_contract_%d_%d" % [OS.get_process_id(), Time.get_ticks_usec()]
		)
		if not DirAccess.dir_exists_absolute(_tmp_root_cache):
			var err := DirAccess.make_dir_recursive_absolute(_tmp_root_cache)
			if err != OK:
				failures.append("tmp dir create failed: %s (err %d)" % [_tmp_root_cache, err])
				_tmp_root_cache = ""
	return _tmp_root_cache


func _write_tmp(file_name: String, content: String) -> String:
	var dir := _tmp_root()
	if dir.is_empty():
		return ""
	var path := dir.path_join(file_name)
	var f := FileAccess.open(path, FileAccess.WRITE)
	if f == null:
		failures.append("write tmp failed: %s (err %d)" % [path, FileAccess.get_open_error()])
		return ""
	f.store_string(content)
	f.close()
	return path
