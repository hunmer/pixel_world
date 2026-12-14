## core/battlefield_loader.gd — JSON 战场声明 → 战棋 chapter 加载器（调试用）
##
## 职责：扫描 res://data/battlefields/*.json，把 JSON 声明的战场翻译成与
## 供战斗场景使用的 chapter（id/name/map/width/height/playerUnits/enemyUnits），
## 供 battle.gd 直接消费。
##
## JSON 格式（两种地形写法二选一）：
##   {
##     "id": "plains_skirmish",            # 可选，缺省用文件名
##     "name": "平原前哨战",                 # 可选，缺省用文件名
##     "description": "……",                # 可选，UI 列表里展示
##     "hosting": false,                   # 可选，true=进战斗后玩家方托管自动打
##     "bgm": "bgm_battle_boss",           # 可选，音轨 ID；缺省继承游戏默认音乐
##     "weather": "rain",                  # 可选：clear/rain/snow
##     "time_of_day": 21,                   # 可选，开场小时 0..23；之后继续昼夜循环
##     "legend": { "f": "forest" },        # 可选，单字符 → 地形名，覆盖默认表
##     "rows": [                           # 写法一：字符画（每行等长，缺省图例见 DEFAULT_LEGEND）
##       "....f....",
##       "........"
##     ],
##     "map": [                            # 写法二：全名矩阵（或空格分隔的行字符串）
##       ["plain", "forest"],
##       ["water", "plain"]
##     ],
##     "playerUnits": [ { "class": "swordsman", "name": "罗兰", "level": 3, "x": 1, "y": 2 } ],
##     "enemyUnits":  [ { "class": "berserker", "level": 2, "x": 6, "y": 2 } ],
##     "defeat": { "type": "all_players_dead" }, # 可选失败条件，可附加 turn_limit
##     "victory": { "type": "rout" },      # 可选胜利条件（含 defeat_boss）：
##                                        #   rout（默认，=敌全灭）| {"type":"defend_turns","turns":N}
##                                        #   | {"type":"seize","cell":[x,y]}
##     "reinforcements": [                # 可选增援波次（FE 式按回合刷敌军）：
##       { "turn": 2,                     #   第 N 轮敌方回合开始时刷入（≥1）
##         "units": [ { "class": "berserker", "level": 2 } ],   # 格式同 enemyUnits（无 x/y）
##         "positions": [ { "x": 0, "y": 2 } ] }                # 与 units 等长的落点数组
##     ],
##     "buildings": [                     # 可选建筑层（用户素材 building 类实例）：
##       { "instance_id": "b1",           #   实例 ID（非空、唯一）
##         "asset_id": "tower_a",         #   引用 user_assets 快照中的建筑素材
##         "x": 2, "y": 3,               #   旋转后占用矩形左上格
##         "rotation": 0 }               #   0..3（90°步，奇数交换占用 w/h）
##     ]
##   }
##
## 单位可用 characterId 登记剧情身份，省略 class/name 时使用登记表中的职业和姓名。
## 校验：地形名必须是 TerrainData 已注册类型；行宽一致；单位职业必须存在；
## 坐标在界内；不与其他单位重叠；不站在不可通行地形（water/wall）上。
##
## 公开 API：
##   list_battlefields() -> Array  [{path,file,id,name,description,width,height,players,enemies,error}]
##   load_battlefield(path) -> Dictionary  { ok, chapter?, info?, error? }
##

class_name BattlefieldLoader
extends RefCounted

const BlockLayoutScript = preload("res://scripts/core/block_layout.gd")
const BuildingLayoutScript = preload("res://scripts/core/building_layout.gd")
const ItemDataScript = preload("res://scripts/core/items.gd")

## 战场 JSON 目录
const BATTLEFIELD_DIR := "res://data/battlefields"

## 用户战场目录，供导入的 JSON 和已有自定义地图使用。
const USER_BATTLEFIELD_DIR := "user://battlefields"

## 默认单字符地形图例（JSON "legend" 可覆盖/追加）
const DEFAULT_LEGEND := {
	".": &"plain",
	"p": &"plain",
	"f": &"forest",
	"m": &"mountain",
	"w": &"water",
	"~": &"water",
	"F": &"fort",
	"v": &"village",
	"#": &"wall",
	"s": &"sand",
	"S": &"snow",
	"g": &"grass",
	"r": &"rocky",
}


## 扫描战场目录，返回按文件名排序的条目列表。
## 同时扫描 res://data/battlefields 与 user://battlefields，
## res:// 条目在前；user:// 中与 res:// 同名的文件跳过。
## 解析失败的条目也保留（error 非空），UI 里置灰展示方便定位坏文件。
static func list_battlefields() -> Array:
	var out: Array = []
	var seen_files := {}
	_scan_dir_into(BATTLEFIELD_DIR, out, seen_files)
	_scan_dir_into(USER_BATTLEFIELD_DIR, out, seen_files)
	return out


static func _scan_dir_into(dir_path: String, out: Array, seen_files: Dictionary) -> void:
	var dir := DirAccess.open(dir_path)
	if dir == null:
		if dir_path != USER_BATTLEFIELD_DIR:
			push_warning("[battlefield_loader] 战场目录不存在: %s" % dir_path)
		return  # 尚无用户战场时目录可能不存在。
	var files: Array[String] = []
	dir.list_dir_begin()
	var fn := dir.get_next()
	while not fn.is_empty():
		if fn.get_extension() == "json" and not dir.current_is_dir():
			files.append(fn)
		fn = dir.get_next()
	dir.list_dir_end()
	files.sort()
	for f in files:
		if seen_files.has(f):
			continue
		seen_files[f] = true
		var path := dir_path + "/" + f
		var entry := { "path": path, "file": f }
		var res := load_battlefield(path)
		if bool(res.get("ok", false)):
			var info: Dictionary = res["info"]
			var ch: Dictionary = res["chapter"]
			entry.merge({
				"id": info["id"],
				"name": info["name"],
				"description": info["description"],
				"hosting": info["hosting"],
				"width": ch["width"],
				"height": ch["height"],
				"players": (ch["playerUnits"] as Array).size(),
				"enemies": (ch["enemyUnits"] as Array).size(),
				"error": "",
			})
		else:
			entry.merge({
				"name": f.get_basename(),
				"description": "",
				"error": String(res.get("error", "未知错误")),
			})
		out.append(entry)


## 加载单个战场 JSON → { ok, chapter, info } 或 { ok:false, error }。
static func load_battlefield(path: String, allow_empty_sides := false) -> Dictionary:
	var res := _parse_json_file(path)
	if not bool(res.get("ok", false)):
		return { "ok": false, "error": res.get("error", "") }
	return _build_chapter(res["data"], path.get_file().get_basename(), allow_empty_sides)


## 内联战场声明（与 data/battlefields/*.json 同 schema 的 dict）→ chapter。
## 供声明式自动化场景使用：无需落盘文件即可走同一套校验/构建管线。
static func load_battlefield_inline(d: Dictionary, fallback_id: String = "inline") -> Dictionary:
	if not (d is Dictionary) or d.is_empty():
		return { "ok": false, "error": "内联战场声明必须是非空对象" }
	return _build_chapter(d, fallback_id)


static func _build_chapter(d: Dictionary, file_id: String, allow_empty_sides := false) -> Dictionary:
	SkillData.refresh_builtin()
	var info := {
		"id": String(d.get("id", file_id)),
		"name": String(d.get("name", file_id)),
		"description": String(d.get("description", "")),
		"hosting": bool(d.get("hosting", false)),
	}
	# 1) 地形矩阵
	var terr := _parse_terrain(d)
	if not bool(terr.get("ok", false)):
		return { "ok": false, "error": terr.get("error", "") }
	var map: Array = terr["map"]
	var height := map.size()
	var width := (map[0] as Array).size()
	if width == 0:
		return { "ok": false, "error": "地形为空（rows/map 首行没有格子）" }
	# 2) 地形合法性 + 行宽一致
	for y in range(height):
		var row: Array = map[y]
		if row.size() != width:
			return { "ok": false, "error": "地形第 %d 行宽度 %d 与首行 %d 不一致" % [y + 1, row.size(), width] }
		for x in range(width):
			var t: StringName = row[x]
			if not TerrainData.TERRAIN.has(t):
				return { "ok": false, "error": "未知地形 \"%s\"（第 %d 行第 %d 列）；可用: plain/forest/mountain/water/fort/village/wall/sand/snow/grass/rocky" % [String(t), y + 1, x + 1] }
	# 3) 单位（两阵营共享 occupied 做重叠检查）
	var occupied: Dictionary = {}
	var auto_deploy: bool = d.has("deploymentLimit") and d.get("initialRoster") is Array and not d.initialRoster.is_empty()
	var pu := _parse_units(d, "playerUnits", &"player", map, width, height, occupied, "u_p", allow_empty_sides or auto_deploy)
	if not bool(pu.get("ok", false)):
		return { "ok": false, "error": pu.get("error", "") }
	var scene_map: bool = d.get("mapType") == "scene"
	# 旧版场景将居民存在 enemyUnits，加载时统一归为中立。
	var unit_key := "npcUnits" if scene_map and d.has("npcUnits") else "enemyUnits"
	var eu := _parse_units(d, unit_key, &"other" if scene_map else &"enemy", map, width, height, occupied,
			"u_n" if scene_map else "u_e", allow_empty_sides or scene_map)
	if not bool(eu.get("ok", false)):
		return { "ok": false, "error": eu.get("error", "") }
	# 4) 植物层（可选 "props"：{x,y,texture} 或 {x,y,asset_id}；越界/贴图缺失的 texture 条目跳过）
	var props: Array = _parse_props(d, width, height)
	# 4b) 地块视觉覆盖层与引用素材快照（可选；缺图不丢引用，渲染层占位）
	var tile_overrides: Dictionary = _parse_tile_overrides(d, width, height)
	var user_assets: Dictionary = {}
	if d.has("user_assets"):
		if not (d["user_assets"] is Dictionary):
			return { "ok": false, "error": "\"user_assets\" 必须是对象（asset_id → 描述符）" }
		user_assets = d["user_assets"]
	# 5) 显式单块布局（可选）：缺省字段保留旧柱体路径，出现时严格校验并规范化。
	var block_layout: Dictionary = {}
	if d.has("block_layout"):
		var layout_result := BlockLayoutScript.normalize(d["block_layout"], width, height)
		if not bool(layout_result.get("ok", false)):
			return {"ok": false, "error": String(layout_result.get("error", "block_layout 非法"))}
		block_layout = layout_result["layout"]
	# 5b) 胜利条件（可选 "victory"）：严格校验，规范化为 turn_manager.victory 同构 dict。
	var victory := _parse_victory(d, width, height, eu["units"])
	if not bool(victory.get("ok", false)):
		return { "ok": false, "error": victory.get("error", "") }
	var defeat := _parse_defeat(d)
	if not bool(defeat["ok"]):
		return defeat
	# 5c) 增援波次（可选 "reinforcements"）：与初始单位共享 occupied 做静态重叠检查
	var reinforcements := _parse_reinforcements(d, map, width, height, occupied)
	if not bool(reinforcements.get("ok", false)):
		return { "ok": false, "error": reinforcements.get("error", "") }
	# 5d) 建筑层（可选 "buildings"）：[{instance_id,asset_id,x,y,rotation}]；
	# 占用由素材快照 render.footprint 派生，与初始单位/增援落点冲突即整体拒绝。
	var buildings := _parse_buildings(d, width, height, user_assets, occupied)
	if not bool(buildings.get("ok", false)):
		return { "ok": false, "error": buildings.get("error", "") }
	var ground_error: String = BuildingLayoutScript.validate_interior_ground(buildings["entries"], user_assets,
		func(cell: Vector2i) -> int: return building_ground_level(map, block_layout, cell))
	if not ground_error.is_empty():
		return {"ok": false, "error": ground_error}
	# 6) 组装 chapter（无 blockTitles → battle.gd 走 terrain fallback 渲染）
	var chapter := {
		"id": StringName(String(info["id"])),
		"name": String(info["name"]),
		"map": map,
		"width": width,
		"height": height,
		"playerUnits": pu["units"],
		"enemyUnits": [] if scene_map else eu["units"],
		"props": props,
	}
	if allow_empty_sides and d.get("testMap") == true:
		chapter["testMap"] = true
	if scene_map:
		chapter["mapType"] = "scene"
		chapter["npcUnits"] = eu["units"]
	if d.has("deploymentLimit"):
		var limit: Variant = d.deploymentLimit
		if not _is_json_int(limit) or int(limit) < maxi(1, pu.units.size()):
			return {"ok": false, "error": "我方出场上限不能少于固定角色数"}
		chapter["deploymentLimit"] = int(limit)
	if d.has("difficultyUnits"):
		if not d.difficultyUnits is Dictionary:
			return {"ok": false, "error": "难度配置必须是对象"}
		chapter["_formation_source"] = d
	if d.has("initialRoster"):
		if not d.initialRoster is Array:
			return {"ok": false, "error": "初始队伍必须是数组"}
		chapter["initialRoster"] = d.initialRoster
	if d.get("landscape") in ["forest", "desert", "alpine", "town"]:
		chapter["landscape"] = d.landscape
	if d.has("weather"):
		if typeof(d["weather"]) != TYPE_STRING or d["weather"] not in ["rain", "snow", "clear"]:
			return { "ok": false, "error": "weather 必须是 rain、snow 或 clear" }
		chapter["weather"] = d.weather
	if d.has("time_of_day"):
		if not _is_json_int(d["time_of_day"]) or d["time_of_day"] < 0 or d["time_of_day"] > 23:
			return { "ok": false, "error": "time_of_day 必须是 0..23 的整数小时" }
		chapter["time_of_day"] = int(d.time_of_day)
	if d.has("bgm"):
		if typeof(d["bgm"]) != TYPE_STRING or String(d["bgm"]).is_empty() or String(d["bgm"]).length() > 64:
			return { "ok": false, "error": "bgm 必须是非空音轨 ID（≤64 字符）" }
		for character in String(d["bgm"]):
			var codepoint := character.unicode_at(0)
			if not ((codepoint >= 48 and codepoint <= 57) or (codepoint >= 65 and codepoint <= 90) \
					or (codepoint >= 97 and codepoint <= 122) or character in ["-", "_"]):
				return { "ok": false, "error": "bgm 只能包含字母、数字、下划线或短横线" }
		chapter["bgm"] = d.bgm
	var torches := _parse_torches(d.get("torches", []), width, height)
	if not torches.is_empty():
		chapter["torches"] = torches
	if not block_layout.is_empty():
		chapter["block_layout"] = block_layout
	if not tile_overrides.is_empty():
		chapter["tile_overrides"] = tile_overrides
	if not user_assets.is_empty():
		chapter["user_assets"] = user_assets
	if not (victory["victory"] as Dictionary).is_empty():
		chapter["victory"] = victory["victory"]
	if d.has("defeat"):
		chapter["defeat"] = defeat["defeat"]
	if not (reinforcements["waves"] as Array).is_empty():
		chapter["reinforcements"] = reinforcements["waves"]
	if not (buildings["entries"] as Array).is_empty():
		chapter["buildings"] = buildings["entries"]
	# 演出背景：仅允许引用当前关卡快照中的场景素材。
	if d.has("backdrop"):
		if typeof(d["backdrop"]) != TYPE_STRING:
			return { "ok": false, "error": "backdrop 必须是字符串（场景素材 ID）" }
		var backdrop := String(d["backdrop"])
		if backdrop.is_empty() or backdrop.length() > 64 or backdrop.contains("/") or backdrop.contains("://"):
			return { "ok": false, "error": "backdrop 必须是场景 ID（非空、≤64 字符、不含路径）" }
		var scene: Variant = user_assets.get(backdrop)
		if not scene is Dictionary or scene.get("kind") != "stage" or not scene.get("stage") is Dictionary:
			return { "ok": false, "error": "backdrop 引用的场景不存在：" + backdrop }
		chapter["backdrop"] = backdrop
	if d.has("dialogues"):
		var dialogue := preload("res://scripts/studio/studio_dialogue.gd").parse(d["dialogues"])
		if not dialogue["ok"]:
			return dialogue
		if not str(dialogue["first"]).is_empty():
			chapter["studio_dialogue"] = dialogue
	return { "ok": true, "chapter": chapter, "info": info }


## 仅重建实际选中的阵容，复用完整落点、建筑、增援与首领校验，保留安装器注入的路径。
static func select_formation(chapter: Dictionary, preset: String) -> Dictionary:
	var source: Dictionary = chapter.get("_formation_source", {})
	var groups: Dictionary = source.get("difficultyUnits", {})
	var result := chapter.duplicate()
	result.erase("_formation_source")
	if groups.has(preset):
		var group: Variant = groups[preset]
		if not group is Dictionary:
			return {"ok": false, "error": "难度阵容无效"}
		var data := source.duplicate()
		data.erase("difficultyUnits")
		for key in ["playerUnits", "enemyUnits", "deploymentLimit"]:
			data[key] = group.get(key, data.get(key))
		if data.deploymentLimit == null:
			data.erase("deploymentLimit")
		var parsed := _build_chapter(data, str(chapter.id))
		if not parsed.ok:
			return parsed
		for key in ["playerUnits", "enemyUnits", "deploymentLimit", "victory"]:
			if parsed.chapter.has(key):
				result[key] = parsed.chapter[key]
	return {"ok": true, "chapter": result}


## 首关的候补只提供建档模板，不占用地图格。
static func initial_units(chapter: Dictionary) -> Dictionary:
	var units: Array = chapter.playerUnits.duplicate()
	var pos := Vector2i(-1, -1)
	if not units.is_empty():
		pos = units[0].position
	else:
		for y in chapter.height:
			for x in chapter.width:
				if _is_standable(chapter.map[y][x]):
					pos = Vector2i(x, y)
					break
			if pos.x >= 0:
				break
	for raw: Variant in chapter.get("initialRoster", []):
		if not raw is Dictionary:
			return {"ok": false, "error": "初始角色必须是对象"}
		var entry: Dictionary = raw.merged({"x": pos.x, "y": pos.y}, true)
		var parsed := _parse_unit_entries([entry], "initialRoster", &"player", chapter.map,
			chapter.width, chapter.height, {}, "reserve")
		if not parsed.ok:
			return parsed
		if not units.any(func(u): return u.name == parsed.units[0].name):
			units.append(parsed.units[0])
	return {"ok": true, "units": units}


## ---- 内部实现 ----------------------------------------------------------


## 击败首领时，在初始敌军中用 "is_boss": true 标记唯一目标。
## 缺省/空 → rout（不写入 chapter，保持旧行为）。返回 { ok, victory } 或 { ok:false, error }。
static func _parse_victory(d: Dictionary, width: int, height: int, enemies: Array) -> Dictionary:
	if not d.has("victory"):
		return { "ok": true, "victory": {} }
	var raw = d["victory"]
	if not (raw is Dictionary):
		return { "ok": false, "error": "\"victory\" 必须是对象" }
	var v: Dictionary = raw
	var vtype := String(v.get("type", "rout"))
	if vtype == "rout":
		return { "ok": true, "victory": { &"type": &"rout" } }
	if vtype == "defeat_boss":
		var bosses := enemies.filter(func(unit: Dictionary) -> bool: return unit.get(&"is_boss", false))
		if bosses.size() != 1:
			return { "ok": false, "error": "victory.defeat_boss 需要初始敌军中恰好一名 is_boss 单位" }
		return { "ok": true, "victory": {
			&"type": &"defeat_boss", &"boss_id": bosses[0]["id"], &"boss_name": bosses[0]["name"],
		} }
	if vtype == "defend_turns":
		var turns := int(v.get("turns", 0))
		if turns < 1:
			return { "ok": false, "error": "victory.defend_turns 的 \"turns\" 必须是 ≥1 的整数" }
		return { "ok": true, "victory": { &"type": &"defend_turns", &"turns": turns } }
	if vtype == "seize":
		var cell = v.get("cell", [])
		if not (cell is Array) or (cell as Array).size() != 2 \
				or not _is_json_int((cell as Array)[0]) or not _is_json_int((cell as Array)[1]):
			return { "ok": false, "error": "victory.seize 的 \"cell\" 必须是 [x, y] 整数对" }
		var x := int((cell as Array)[0])
		var y := int((cell as Array)[1])
		if x < 0 or y < 0 or x >= width or y >= height:
			return { "ok": false, "error": "victory.seize 的 cell (%d,%d) 越界（地图 %dx%d）" % [x, y, width, height] }
		return { "ok": true, "victory": { &"type": &"seize", &"cell": Vector2i(x, y) } }
	return { "ok": false, "error": "未知 victory.type \"%s\"（可用: rout/defeat_boss/defend_turns/seize）" % vtype }


static func _parse_defeat(d: Dictionary) -> Dictionary:
	var raw: Variant = d.get("defeat", {})
	if not raw is Dictionary or raw.get("type", "all_players_dead") != "all_players_dead":
		return { "ok": false, "error": "defeat 必须是对象，type 支持 all_players_dead" }
	var defeat := { &"type": &"all_players_dead" }
	if raw.has("turn_limit"):
		var limit: Variant = raw["turn_limit"]
		if not _is_json_int(limit) or int(limit) < 1:
			return { "ok": false, "error": "defeat.turn_limit 必须是 ≥1 的整数" }
		defeat[&"turn_limit"] = int(limit)
	return { "ok": true, "defeat": defeat }


## JSON 数字（int/float，float 需整值）是否可当整数坐标用。
static func _is_json_int(v) -> bool:
	if v is int:
		return true
	if v is float:
		return is_finite(v) and float(int(v)) == v
	return false


## 植物层解析（宽松）：
##   - texture 条目 {x,y,texture}：越界或贴图文件不存在的跳过（旧行为，旧地图不回归）
##   - asset_id 条目 {x,y,asset_id}：用户素材引用，只查坐标界内，不查文件——
##     缺图（素材库无该 ID/blob 未下载）由渲染层显示占位，引用永不丢失
static func _parse_torches(raw: Variant, width: int, height: int) -> Array:
	var by_cell := {}
	if not raw is Array:
		return []
	for entry in raw:
		if not entry is Dictionary:
			continue
		var x: Variant = entry.get("x")
		var y: Variant = entry.get("y")
		if not (x is int or x is float) or not (y is int or y is float):
			continue
		if not (x >= 0 and x < width and y >= 0 and y < height) or x != floorf(x) or y != floorf(y):
			continue
		var color: Variant = entry.get("light_color")
		var energy: Variant = entry.get("light_energy")
		var radius: Variant = entry.get("light_range")
		var torch := {"x": int(x), "y": int(y)}
		if color is String and color.length() == 7 and color.begins_with("#") and Color.html_is_valid(color):
			torch["light_color"] = color
		if (energy is float or energy is int) and is_finite(energy) and energy >= 0.0:
			torch["light_energy"] = energy
		if (radius is float or radius is int) and is_finite(radius) and radius > 0.0:
			torch["light_range"] = radius
		by_cell[Vector2i(int(x), int(y))] = torch
	return by_cell.values()


static func _parse_props(d: Dictionary, width: int, height: int) -> Array:
	var out: Array = []
	var raw = d.get("props", [])
	if not (raw is Array):
		return out
	for p in raw:
		if not (p is Dictionary):
			continue
		var x := int(p.get("x", -1))
		var y := int(p.get("y", -1))
		var aid := String(p.get("asset_id", ""))
		if not aid.is_empty():
			if x < 0 or y < 0 or x >= width or y >= height:
				push_warning("[battlefield_loader] 跳过非法素材植物条目: %s" % str(p))
				continue
			out.append({ "x": x, "y": y, "asset_id": aid })
			continue
		var tex := String(p.get("texture", ""))
		if tex.is_empty() or x < 0 or y < 0 or x >= width or y >= height:
			push_warning("[battlefield_loader] 跳过非法植物条目: %s" % str(p))
			continue
		if not FileAccess.file_exists(tex):
			push_warning("[battlefield_loader] 植物贴图不存在，跳过: %s" % tex)
			continue
		out.append({ "x": x, "y": y, "texture": tex })
	return out


## 地块视觉覆盖层解析（宽松）：{"x,y": {"asset_id": ...}}。
## 坐标解析失败/越界/asset_id 空的条目跳过 + warning（逻辑地形不受影响）。
static func _parse_tile_overrides(d: Dictionary, width: int, height: int) -> Dictionary:
	var out: Dictionary = {}
	var raw = d.get("tile_overrides", {})
	if not (raw is Dictionary):
		push_warning("[battlefield_loader] tile_overrides 必须是对象，已忽略")
		return out
	for key in (raw as Dictionary).keys():
		var e: Variant = (raw as Dictionary)[key]
		var aid := ""
		if e is Dictionary:
			aid = String((e as Dictionary).get("asset_id", ""))
		if aid.is_empty():
			push_warning("[battlefield_loader] 跳过非法地块覆盖条目: %s" % str(key))
			continue
		var parts := String(key).split(",")
		if parts.size() != 2 or not parts[0].is_valid_int() or not parts[1].is_valid_int():
			push_warning("[battlefield_loader] 跳过非法地块覆盖坐标: %s" % str(key))
			continue
		var x := int(parts[0])
		var y := int(parts[1])
		if x < 0 or y < 0 or x >= width or y >= height:
			push_warning("[battlefield_loader] 地块覆盖坐标越界，跳过: %s" % str(key))
			continue
		out[String(key)] = { "asset_id": aid }
	return out


static func _parse_json_file(path: String) -> Dictionary:
	if not FileAccess.file_exists(path):
		return { "ok": false, "error": "文件不存在: %s" % path }
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return { "ok": false, "error": "无法打开: %s" % path }
	var text := f.get_as_text()
	f.close()
	var json := JSON.new()
	if json.parse(text) != OK:
		return { "ok": false, "error": "JSON 解析失败: %s" % json.get_error_message() }
	if not (json.data is Dictionary):
		return { "ok": false, "error": "顶层必须是 JSON 对象" }
	return { "ok": true, "data": json.data }


## 地形声明解析：优先 "rows"（字符画 + 图例），其次 "map"（全名矩阵/行字符串）。
## 返回 { ok, map:[[StringName]] } 或 { ok:false, error }。
static func _parse_terrain(d: Dictionary) -> Dictionary:
	if d.has("rows"):
		return _parse_rows_terrain(d)
	if d.has("map"):
		return _parse_fullname_terrain(d)
	return { "ok": false, "error": "缺少地形声明：需要 \"rows\"（字符画）或 \"map\"（全名矩阵）" }


static func _parse_rows_terrain(d: Dictionary) -> Dictionary:
	# 图例 = 默认表 + JSON legend 覆盖
	var legend := DEFAULT_LEGEND.duplicate()
	var lg = d.get("legend", {})
	if not (lg is Dictionary):
		return { "ok": false, "error": "\"legend\" 必须是对象（单字符 → 地形名）" }
	for k in (lg as Dictionary).keys():
		var glyph := String(k)
		if glyph.length() != 1:
			return { "ok": false, "error": "legend 键必须是单字符: \"%s\"" % glyph }
		legend[glyph] = StringName(String((lg as Dictionary)[k]))
	var rows = d.get("rows", [])
	if not (rows is Array) or (rows as Array).is_empty():
		return { "ok": false, "error": "\"rows\" 必须是非空字符串数组" }
	var map: Array = []
	var width := -1
	for ri in range(rows.size()):
		var row := String(rows[ri])
		if width == -1:
			width = row.length()
		elif row.length() != width:
			return { "ok": false, "error": "rows 第 %d 行长度 %d 与首行 %d 不一致" % [ri + 1, row.length(), width] }
		var cells: Array = []
		cells.resize(row.length())
		for x in range(row.length()):
			var glyph := row[x]
			if not legend.has(glyph):
				return { "ok": false, "error": "rows 第 %d 行第 %d 列未知地形字符 '%s'（在 legend 里补映射）" % [ri + 1, x + 1, glyph] }
			cells[x] = legend[glyph]
		map.append(cells)
	return { "ok": true, "map": map }


static func _parse_fullname_terrain(d: Dictionary) -> Dictionary:
	var rows = d.get("map", [])
	if not (rows is Array) or (rows as Array).is_empty():
		return { "ok": false, "error": "\"map\" 必须是非空二维数组" }
	var map: Array = []
	for ri in range(rows.size()):
		var raw_row = rows[ri]
		var tokens: Array = []
		if raw_row is Array:
			tokens = raw_row
		elif raw_row is String:
			tokens = (raw_row as String).split(" ", false)
		else:
			return { "ok": false, "error": "map 第 %d 行必须是数组或空格分隔字符串" % (ri + 1) }
		if tokens.is_empty():
			return { "ok": false, "error": "map 第 %d 行没有格子" % (ri + 1) }
		var cells: Array = []
		cells.resize(tokens.size())
		for x in range(tokens.size()):
			cells[x] = StringName(String(tokens[x]))
		map.append(cells)
	return { "ok": true, "map": map }


## 单位列表解析：[{class/classId, name?, level?, x, y}] → UnitData 数组（UnitFactory 构建）。
## occupied 由两阵营共享，跨阵营也不允许重叠。
static func _parse_units(
		d: Dictionary, key: String, faction: StringName,
		map: Array, width: int, height: int,
		occupied: Dictionary, id_prefix: String, allow_empty := false
		) -> Dictionary:
	var raw_list = d.get(key, [])
	if not (raw_list is Array):
		return { "ok": false, "error": "\"%s\" 必须是数组" % key }
	if (raw_list as Array).is_empty():
		if allow_empty:
			return { "ok": true, "units": [] }
		return { "ok": false, "error": "\"%s\" 为空（双方至少各 1 个单位）" % key }
	return _parse_unit_entries(raw_list, "\"%s\"" % key, faction, map, width, height, occupied, id_prefix)


## 单位条目解析（_parse_units 的内核，增援波次复用）：entries 已是非空数组，
## label 用于错误信息定位。返回 { ok, units } 或 { ok:false, error }。
static func _parse_unit_entries(
		entries: Array, label: String, faction: StringName,
		map: Array, width: int, height: int,
		occupied: Dictionary, id_prefix: String
		) -> Dictionary:
	var units: Array = []
	for i in range(entries.size()):
		var raw = entries[i]
		if not (raw is Dictionary):
			return { "ok": false, "error": "%s 第 %d 项必须是对象" % [label, i + 1] }
		var rd: Dictionary = raw
		var character_id := StringName(rd.get("characterId", ""))
		var character := FreeCharacterSheet.character_entry(character_id)
		if character_id != &"" and character.is_empty():
			return { "ok": false, "error": "%s 第 %d 项角色不存在: %s" % [label, i + 1, character_id] }
		var class_str := String(rd.get("class", rd.get("classId", character.get("class_id", ""))))
		var class_id := StringName(class_str)
		if class_str.is_empty() or not ProfessionData.has_profession(class_id):
			return { "ok": false, "error": "%s 第 %d 项职业不存在: %s" % [label, i + 1, class_id] }
		var level := int(rd.get("level", 1))
		if level < 1:
			level = 1
		var x := int(rd.get("x", -1))
		var y := int(rd.get("y", -1))
		if x < 0 or y < 0 or x >= width or y >= height:
			return { "ok": false, "error": "%s 第 %d 项（%s）坐标越界: (%d,%d)，地图 %dx%d" % [label, i + 1, class_str, x, y, width, height] }
		var terrain: StringName = map[y][x]
		if not _is_standable(terrain):
			return { "ok": false, "error": "%s 第 %d 项（%s）站在不可通行地形 %s 上: (%d,%d)" % [label, i + 1, class_str, String(terrain), x, y] }
		var pos := Vector2i(x, y)
		if occupied.has(pos):
			return { "ok": false, "error": "%s 第 %d 项与其他单位重叠在 (%d,%d)" % [label, i + 1, x, y] }
		occupied[pos] = true
		var uname := String(rd.get("name", character.get("name_cn", "")))
		if uname.is_empty():
			uname = "%s%d" % [ProfessionData.profession_name(class_id), i + 1]
		var uid := StringName("%s_%d" % [id_prefix, i])
		var unit := UnitFactory.create_random_unit(
			uid, uname, faction, level, pos, ProfessionData.get_profession(class_id))
		if not BuffSystem.valid_defenses(rd.get("resistances", {}), rd.get("immunities", [])):
			return {"ok": false, "error": "%s 第 %d 项属性抗性或状态免疫无效" % [label, i + 1]}
		for field in ["resistances", "immunities"]:
			if rd.has(field):
				unit[field] = rd[field].duplicate()
		if rd.has("weaponBag"):
			unit.weaponBag = rd.weaponBag
			var bag_error := WeaponData.normalize_bag(unit)
			if not bag_error.is_empty():
				return {"ok": false, "error": "%s 第 %d 项 %s" % [label, i + 1, bag_error]}
		if character_id != &"":
			unit[&"characterId"] = character_id
		# P3 单位级自定义角色素材：服务器 attachUnitAsset 写入的 asset_id（snake_case JSON），
		# 宽松透传为 unit.assetId——渲染层缺失/失败时走内置立绘，加载阶段不校验存在性。
		var raw_asset_id: Variant = rd.get("asset_id", "")
		if raw_asset_id is String and not (raw_asset_id as String).is_empty():
			unit[&"assetId"] = StringName(raw_asset_id)
		# NPC 对话组固定：地图编辑器写 unit.dialogue_id（snake_case JSON），
		# 宽松透传为 unit.dialogueId——组 id 有效性由场景层按素材 profile.dialogues
		# 判定（缺失/失效回落自动匹配），加载阶段不校验存在性。
		var raw_dialogue_id: Variant = rd.get("dialogue_id", "")
		if raw_dialogue_id is String and not (raw_dialogue_id as String).is_empty():
			unit[&"dialogueId"] = String(raw_dialogue_id)
		if rd.has("is_boss"):
			if faction != &"enemy" or not rd["is_boss"] is bool:
				return { "ok": false, "error": "%s 第 %d 项的 is_boss 仅支持敌方单位布尔值" % [label, i + 1] }
			unit[&"is_boss"] = rd["is_boss"]
		if rd.has("drop_table"):
			var drop_res := _parse_drop_table(
				rd["drop_table"], "%s 第 %d 项（%s）" % [label, i + 1, class_str], faction)
			if not bool(drop_res.get("ok", false)):
				return drop_res
			if not (drop_res["table"] as Array).is_empty():
				unit[&"drop_table"] = drop_res["table"]
		units.append(unit)
	return { "ok": true, "units": units }


## 击杀掉落表解析（严格校验）：[{id,count,weight}] → [{id:StringName,count:int,weight:float}]。
## - 仅敌方单位可声明（playerUnits/增援均按 faction 判定，增援天然是敌方）。
## - id 必须存在于物品表；count 为 ≥1 整数；weight 为 >0 的整数或整浮点；表内 id 不重复。
## - 表必须非空：不需要掉落就整段删除 drop_table（无表敌人零随机消费）。
static func _parse_drop_table(raw, label: String, faction: StringName) -> Dictionary:
	if faction != &"enemy":
		return { "ok": false, "error": "%s 的 drop_table 仅支持敌方单位" % label }
	if not (raw is Array):
		return { "ok": false, "error": "%s 的 drop_table 必须是数组（[{id,count,weight}]）" % label }
	var entries: Array = raw
	if entries.is_empty():
		return { "ok": false, "error": "%s 的 drop_table 不能为空（无需掉落请删除该字段）" % label }
	var table: Array = []
	var seen_ids: Dictionary = {}
	for j in range(entries.size()):
		var ev = entries[j]
		if not (ev is Dictionary):
			return { "ok": false, "error": "%s 的 drop_table[%d] 必须是对象" % [label, j] }
		var e: Dictionary = ev
		var id_str := String(e.get("id", ""))
		var item_id := StringName(id_str)
		if id_str.is_empty() or ItemDataScript.get_item(item_id).get("id", &"") != item_id:
			return { "ok": false, "error": "%s 的 drop_table[%d] 引用未知物品 \"%s\"" % [label, j, id_str] }
		if seen_ids.has(item_id):
			return { "ok": false, "error": "%s 的 drop_table[%d] 物品 \"%s\" 重复" % [label, j, id_str] }
		seen_ids[item_id] = true
		var count := int(e.get("count", 1))
		if not _is_json_int(e.get("count", 1)) or count < 1:
			return { "ok": false, "error": "%s 的 drop_table[%d] 的 count 必须是 ≥1 的整数" % [label, j] }
		var weight_val = e.get("weight", 1)
		var ok_weight := false
		if weight_val is int:
			ok_weight = int(weight_val) > 0
		elif weight_val is float:
			ok_weight = is_finite(float(weight_val)) and float(weight_val) > 0.0
		if not ok_weight:
			return { "ok": false, "error": "%s 的 drop_table[%d] 的 weight 必须是 >0 的数字" % [label, j] }
		table.append({ "id": item_id, "count": count, "weight": float(weight_val) })
	return { "ok": true, "table": table }


## 增援波次解析：[{turn:N, units:[unitdef...], positions:[{x,y}...]}]。
## unitdef 格式同 enemyUnits（但不带 x/y，坐标由 positions 并列提供）。
## 校验：turn 为 ≥1 整数；units/positions 等长非空；坐标界内、可站立、
## 不与初始单位及其他波次单位重叠（静态检查；运行期占位由 spawner 兜底挪格）。
## 返回 { ok, waves:[{&"turn":N, &"units":[UnitData...]}] } 或 { ok:false, error }。
static func _parse_reinforcements(
		d: Dictionary, map: Array, width: int, height: int, occupied: Dictionary
		) -> Dictionary:
	if not d.has("reinforcements"):
		return { "ok": true, "waves": [] }
	var raw = d["reinforcements"]
	if not (raw is Array):
		return { "ok": false, "error": "\"reinforcements\" 必须是数组" }
	var waves: Array = []
	for i in range((raw as Array).size()):
		var wv = (raw as Array)[i]
		if not (wv is Dictionary):
			return { "ok": false, "error": "reinforcements[%d] 必须是对象" % i }
		var w: Dictionary = wv
		if not _is_json_int(w.get("turn", null)):
			return { "ok": false, "error": "reinforcements[%d] 缺少整数 \"turn\"（第几轮敌方回合刷入）" % i }
		var rturn := int(w["turn"])
		if rturn < 1:
			return { "ok": false, "error": "reinforcements[%d] 的 turn 必须 ≥1（得到 %d）" % [i, rturn] }
		var units_raw = w.get("units", [])
		var pos_raw = w.get("positions", [])
		if not (units_raw is Array) or (units_raw as Array).is_empty():
			return { "ok": false, "error": "reinforcements[%d] 的 \"units\" 必须是非空数组（格式同 enemyUnits，不带 x/y）" % i }
		if not (pos_raw is Array) or (pos_raw as Array).size() != (units_raw as Array).size():
			return { "ok": false, "error": "reinforcements[%d] 的 \"positions\" 必须与 units 等长（[{x,y},...]）" % i }
		var entries: Array = []
		for j in range((units_raw as Array).size()):
			var ud = (units_raw as Array)[j]
			var pd = (pos_raw as Array)[j]
			if not (ud is Dictionary) or not (pd is Dictionary) \
					or not _is_json_int((pd as Dictionary).get("x", null)) \
					or not _is_json_int((pd as Dictionary).get("y", null)):
				return { "ok": false, "error": "reinforcements[%d] 的 units[%d]/positions[%d] 非法（对象 + 整数 x/y）" % [i, j, j] }
			var e: Dictionary = (ud as Dictionary).duplicate()
			e["x"] = int((pd as Dictionary)["x"])
			e["y"] = int((pd as Dictionary)["y"])
			entries.append(e)
		var parsed := _parse_unit_entries(
			entries, "reinforcements[%d]" % i, &"enemy", map, width, height, occupied, "u_r%d" % i)
		if not bool(parsed.get("ok", false)):
			return { "ok": false, "error": parsed.get("error", "") }
		waves.append({ &"turn": rturn, &"units": parsed["units"] })
	return { "ok": true, "waves": waves }


## 建筑层解析（可选 "buildings"）：[{instance_id,asset_id,x,y,rotation}]。
## rotation 缺省 0；x/y/rotation 接受 JSON 整值（int 或整值 float）。
## 校验（BuildingLayout.validate_entries 共用规则）：instance_id 非空唯一、asset_id 非空、
## rotation 0..3、旋转后占用矩形全格界内、建筑间不重叠、不与单位/增援落点冲突。
## 素材快照缺该 asset_id 时占用回退 1x1（BuildingLayout 内 warning，引用不丢失）。
## 返回 { ok, entries } 或 { ok:false, error }。
static func _parse_buildings(
	d: Dictionary, width: int, height: int, user_assets: Dictionary, occupied: Dictionary
) -> Dictionary:
	if not d.has("buildings"):
		return { "ok": true, "entries": [] }
	var raw = d["buildings"]
	if not (raw is Array):
		return { "ok": false, "error": "\"buildings\" 必须是数组（[{instance_id,asset_id,x,y,rotation}]）" }
	var entries: Array = []
	var count: int = (raw as Array).size()
	for i in range(count):
		var e = (raw as Array)[i]
		if not (e is Dictionary):
			return { "ok": false, "error": "buildings[%d] 必须是对象" % i }
		var src: Dictionary = e
		for key in ["x", "y", "rotation"]:
			if not _is_json_int(src.get(key, 0)):
				return { "ok": false, "error": "buildings[%d] 的 \"%s\" 必须是整数" % [i, key] }
		entries.append({
			"instance_id": String(src.get("instance_id", "")),
			"asset_id": String(src.get("asset_id", "")),
			"x": int(src.get("x", 0)),
			"y": int(src.get("y", 0)),
			"rotation": int(src.get("rotation", 0)),
		})
		if src.has("scale"):
			entries.back()["scale"] = src.scale
	var err: String = BuildingLayoutScript.validate_entries(entries, width, height, user_assets, occupied)
	if not err.is_empty():
		return { "ok": false, "error": err }
	return { "ok": true, "entries": entries }


## terrain 是否可站立
static func _is_standable(t: StringName) -> bool:
	var tile := TerrainData.get_tile(t)
	if not bool(tile.get(&"walkable", false)):
		return false
	return int(tile[&"move_cost"].get(&"foot", 99)) < 99


## 与现有战场柱顶站立高度一致；显式布局直接采用 z。
static func building_ground_level(map: Array, layout: Dictionary, cell: Vector2i) -> int:
	if not layout.is_empty():
		return BlockLayoutScript.z_at(layout, cell)
	var terrain: StringName = map[cell.y][cell.x]
	match terrain:
		&"water": return 1
		&"mountain": return 4
		&"wall": return 3
		&"fort", &"rocky": return 2
	return 1
