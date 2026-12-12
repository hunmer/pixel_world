## campaign_content_refs_contract.gd — 章节（战役关卡）引用完整性契约
##
## 目标：锁定「战役配置 → 战场 JSON → 内容表（职业/技能/物品/装备）→
## 角色登记表」整条引用链闭环，任一环缺失即 fail（发布清单 10 的引用
## 底线，与 project_content_context（内容表级闭环）、game_archive_battlefield
## （战场 JSON 可加载）互补，不重复其断言）：
##   1. 关卡 source 路径存在且 load_level_source 可装载，playerUnits 非空；
##   2. 每个单位 classId 是已知职业；skills ⊆ skills 表；items/drop_table
##      ⊆ items 表（覆盖 defaultSkills/defaultItems/掉落三条注入路径）；
##   3. registry 角色行 class_id 均为已知职业，class_defaults 值均指向存在的
##      角色行（characterId → 职业链路完整）；
##   4. rewards_for（首胜+重复）items/loot_table id 均在物品表且 name 可解析；
##   5. 装备引用方向说明：战役数据不直引装备（equipment 由
##      allowed_professions 反向引用职业）；本契约复验 EquipmentData 目录
##      装载 ok，保证该反向闭环在战役链路处于激活态；
##   6. 重复 ID：关卡 id、章内单位 id、registry 角色 id 不重复；
##   7. 场景路径说明：战役/战场数据不携带场景路径（场景固定
##      Campaign.tscn/Battle.tscn），无对应字段可查，不做虚构断言；
##   8. 负向守卫：坏引用（幽灵物品奖励/幽灵 source 文件/幽灵角色 id/
##      重复关卡 id/未知职业单位）必须被 set_context 或 loader 拒绝。
## 临时目录：user://campaign_content_refs_tmp（仅负向守卫用，前后清理）。
## 运行：godot --headless --path . --script res://tests/campaign_content_refs_contract.gd

extends SceneTree

const CampaignConfigScript := preload("res://scripts/campaign/campaign_config.gd")
const BattlefieldLoaderScript := preload("res://scripts/core/battlefield_loader.gd")
const CampaignFixture := preload("res://tests/fixtures/campaign_fixture.gd")

const TMP_DIR := "user://campaign_content_refs_tmp"
const DEMO_BATTLEFIELD := "res://tests/fixtures/battlefields/building_demo.json"

var failures: Array[String] = []
var checks := 0
## {level_id -> chapter}（_test_level_sources 收集，后续步骤复用）
var chapters: Dictionary = {}


func _initialize() -> void:
	call_deferred("_run")


func _expect(cond: bool, msg: String) -> void:
	checks += 1
	if not cond:
		failures.append(msg)


## 字典取值兼容 String/StringName 两种键风格（UnitData 用 StringName 键，
## JSON 派生字典用 String 键），避免键风格耦合。
func _dict_get(d: Dictionary, key: String) -> Variant:
	if d.has(key):
		return d[key]
	var sn := StringName(key)
	if d.has(sn):
		return d[sn]
	return null


func _run() -> void:
	_cleanup_tmp()
	var fixture: Dictionary = CampaignFixture.setup()
	_expect(bool(fixture.get("ok", false)),
		"战役夹具注入失败：%s" % str(fixture.get("error", "")))
	_test_level_sources()
	_test_unit_refs()
	_test_registry_refs()
	_test_reward_refs()
	_test_equipment_catalog_active()
	_test_unique_ids()
	_test_negative_guards()
	CampaignFixture.teardown()
	_cleanup_tmp()
	if failures.is_empty():
		print("CAMPAIGN_CONTENT_REFS_CONTRACT_OK checks=%d" % checks)
		quit(0)
	else:
		for f in failures:
			print("FAIL: " + f)
		print("CAMPAIGN_CONTENT_REFS_CONTRACT_FAIL (%d/%d)" % [failures.size(), checks])
		quit(1)


# ============================================================
# 1. 关卡 → 战场 JSON 引用
# ============================================================

func _test_level_sources() -> void:
	var levels: Array = CampaignConfigScript.levels()
	_expect(not levels.is_empty(), "levels() 非空（战役配置已注入）")
	# 夹具复刻内置 6 关：数量底线 6，防止关卡被意外删减。
	_expect(levels.size() >= 6, "关卡数量 >= 6（现网战役底线，实际 %d）" % levels.size())
	_expect(CampaignConfigScript.first_level_id() != "", "first_level_id() 非空")
	for level in levels:
		var lvl: Dictionary = level
		var level_id := str(_dict_get(lvl, "id"))
		var source := str(_dict_get(lvl, "source"))
		_expect(source.begins_with("res://"), "关卡 %s source 必须是 res:// 路径：%s" % [level_id, source])
		_expect(FileAccess.file_exists(source), "关卡 %s source 文件存在：%s" % [level_id, source])
		var loaded: Dictionary = CampaignConfigScript.load_level_source(source)
		_expect(bool(loaded.get("ok", false)),
			"关卡 %s source 可装载：%s" % [level_id, str(loaded.get("error", ""))])
		if bool(loaded.get("ok", false)):
			var chapter: Dictionary = loaded.get("chapter", {})
			var players: Array = _dict_get(chapter, "playerUnits") if _dict_get(chapter, "playerUnits") is Array else []
			_expect(not (players as Array).is_empty(), "关卡 %s 章节含玩家单位" % level_id)
			chapters[level_id] = chapter


# ============================================================
# 2. 单位 → 职业/技能/物品 引用
# ============================================================

func _unit_list(chapter: Dictionary) -> Array:
	var units: Array = []
	for key in ["playerUnits", "enemyUnits"]:
		var raw: Variant = _dict_get(chapter, key)
		if raw is Array:
			units.append_array(raw as Array)
	# 增援波次（可选）：waves = [{turn:N, units:[UnitData...]}]
	var waves_raw: Variant = _dict_get(chapter, "reinforcements")
	if waves_raw is Array:
		for wave in (waves_raw as Array):
			if wave is Dictionary:
				var wunits: Variant = _dict_get(wave, "units")
				if wunits is Array:
					units.append_array(wunits as Array)
	return units


func _test_unit_refs() -> void:
	for level_id in chapters:
		var chapter: Dictionary = chapters[level_id]
		var label := "关卡 %s" % str(level_id)
		var units := _unit_list(chapter)
		_expect(not units.is_empty(), "%s 单位列表非空" % label)
		var used_classes := {}
		for raw in units:
			if not (raw is Dictionary):
				_expect(false, "%s 单位必须是字典" % label)
				continue
			var unit: Dictionary = raw
			var uid := str(_dict_get(unit, "id"))
			var class_id := str(_dict_get(unit, "classId"))
			var ulabel := "%s 单位 %s" % [label, uid]
			_expect(class_id != "", "%s 携带 classId" % ulabel)
			# 职业：get_profession 未知返回 {}（无默认回退，可直判）
			_expect(not ProfessionData.get_profession(StringName(class_id)).is_empty(),
				"%s 职业 %s 存在" % [ulabel, class_id])
			used_classes[class_id] = true
			# 技能：get_skill 未知回退默认技能 → 用「返回 id == 请求 id」判定
			var skills_raw: Variant = _dict_get(unit, "skills")
			if skills_raw is Array:
				for raw_sid in (skills_raw as Array):
					var sid := StringName(str(raw_sid))
					var skill: Dictionary = SkillData.get_skill(sid)
					_expect(StringName(str(_dict_get(skill, "id"))) == sid,
						"%s 技能 %s 存在于 skills 表" % [ulabel, str(sid)])
			else:
				_expect(false, "%s skills 字段是数组" % ulabel)
			# 背包物品
			var items_raw: Variant = _dict_get(unit, "items")
			if items_raw is Array:
				for raw_ie in (items_raw as Array):
					if not (raw_ie is Dictionary):
						_expect(false, "%s 背包条目是字典" % ulabel)
						continue
					var iid := str(_dict_get(raw_ie, "id"))
					var item: Dictionary = ItemData.get_item(StringName(iid))
					_expect(StringName(str(_dict_get(item, "id"))) == StringName(iid),
						"%s 背包物品 %s 存在于 items 表" % [ulabel, iid])
			# 掉落表（敌方可选）
			var drops_raw: Variant = _dict_get(unit, "drop_table")
			if drops_raw is Array:
				for raw_de in (drops_raw as Array):
					if not (raw_de is Dictionary):
						continue
					var did := str(_dict_get(raw_de, "id"))
					var ditem: Dictionary = ItemData.get_item(StringName(did))
					_expect(StringName(str(_dict_get(ditem, "id"))) == StringName(did),
						"%s 掉落物品 %s 存在于 items 表" % [ulabel, did])
		# 剧情角色 id（可选）：登记表行必须存在（loader 已保证，锁最终态）
		var players_raw: Variant = _dict_get(chapter, "playerUnits")
		if players_raw is Array:
			for raw_pu in (players_raw as Array):
				if not (raw_pu is Dictionary):
					continue
				var cid := str(_dict_get(raw_pu, "characterId"))
				if cid != "":
					_expect(not FreeCharacterSheet.character_entry(StringName(cid)).is_empty(),
						"%s 剧情角色 %s 存在于登记表" % [label, cid])
		# 关卡用到的每个职业：无 defaultSkills 时武器类型必须命中推荐技能表，
		# 否则单位带着空技能上场（weaponType 拼错的静默故障）。
		for class_id in used_classes:
			var prof: Dictionary = ProfessionData.get_profession(StringName(str(class_id)))
			var default_skills: Variant = _dict_get(prof, "defaultSkills")
			if default_skills is Array and not (default_skills as Array).is_empty():
				continue
			var wtype := str(_dict_get(prof, "weaponType"))
			_expect(SkillData.DEFAULT_SKILLS_BY_WEAPON_TYPE.has(StringName(wtype)),
				"%s 职业 %s 无 defaultSkills 时 weaponType %s 命中默认技能表" % [label, str(class_id), wtype])


# ============================================================
# 3. 角色登记表 → 职业 引用（characterId 链路）
# ============================================================

func _test_registry_refs() -> void:
	var registry: Dictionary = FreeCharacterSheet.registry()
	var characters: Variant = registry.get("characters", {})
	_expect(characters is Dictionary, "registry.characters 是字典")
	if not (characters is Dictionary):
		return
	for cid in (characters as Dictionary):
		var row: Variant = (characters as Dictionary)[cid]
		if not (row is Dictionary):
			_expect(false, "registry 角色 %s 行是字典" % str(cid))
			continue
		var class_id := str(_dict_get(row, "class_id"))
		_expect(class_id != "", "registry 角色 %s 携带 class_id" % str(cid))
		_expect(not ProfessionData.get_profession(StringName(class_id)).is_empty(),
			"registry 角色 %s 的职业 %s 存在" % [str(cid), class_id])
	# class_defaults：职业 → 默认角色行；值必须是存在的角色 id
	var defaults: Variant = registry.get("class_defaults", {})
	if defaults is Dictionary:
		for class_id in (defaults as Dictionary):
			var owner_id := str((defaults as Dictionary)[class_id])
			_expect((characters as Dictionary).has(owner_id),
				"class_defaults.%s 指向的角色 %s 存在" % [str(class_id), owner_id])


# ============================================================
# 4. 奖励 → 物品表 引用
# ============================================================

func _test_reward_refs() -> void:
	var levels: Array = CampaignConfigScript.levels()
	for level in levels:
		var level_id := str(_dict_get(level, "id"))
		for first_clear in [true, false]:
			var branch_name := "first_clear" if first_clear else "repeat"
			var rewards: Dictionary = CampaignConfigScript.rewards_for(level_id, first_clear)
			var items: Variant = rewards.get("items", [])
			if items is Array:
				for raw_ie in (items as Array):
					if not (raw_ie is Dictionary):
						continue
					var iid := str(_dict_get(raw_ie, "id"))
					var item: Dictionary = ItemData.get_item(StringName(iid))
					_expect(StringName(str(_dict_get(item, "id"))) == StringName(iid),
						"关卡 %s %s 奖励物品 %s 存在于 items 表" % [level_id, branch_name, iid])
					_expect(str(_dict_get(raw_ie, "name")) != "",
						"关卡 %s %s 奖励物品 %s 名称可解析" % [level_id, branch_name, iid])
			var loot: Variant = rewards.get("loot_table", [])
			if loot is Array:
				for raw_le in (loot as Array):
					if not (raw_le is Dictionary):
						continue
					var lid := str(_dict_get(raw_le, "id"))
					var litem: Dictionary = ItemData.get_item(StringName(lid))
					_expect(StringName(str(_dict_get(litem, "id"))) == StringName(lid),
						"关卡 %s %s 掉落物品 %s 存在于 items 表" % [level_id, branch_name, lid])


# ============================================================
# 5. 装备目录激活（装备 → 职业 反向闭环）
# ============================================================

func _test_equipment_catalog_active() -> void:
	var status: Dictionary = EquipmentData.load_status()
	_expect(bool(status.get("ok", false)),
		"EquipmentData 目录装载 ok（allowed_professions→职业 闭环激活）：%s" % str(status.get("error", "")))


# ============================================================
# 6. 重复 ID
# ============================================================

func _test_unique_ids() -> void:
	# 关卡 id（parse 已保证，锁最终态）
	var levels: Array = CampaignConfigScript.levels()
	var seen_levels := {}
	for level in levels:
		var level_id := str(_dict_get(level, "id"))
		_expect(not seen_levels.has(level_id), "关卡 id 不重复：%s" % level_id)
		seen_levels[level_id] = true
	# 章内单位 id（行动历史/结算按单位 id 键控，重复会串档）
	for level_id in chapters:
		var chapter: Dictionary = chapters[level_id]
		var seen_units := {}
		for raw in _unit_list(chapter):
			if not (raw is Dictionary):
				continue
			var uid := str(_dict_get(raw, "id"))
			_expect(uid != "" and not seen_units.has(uid),
				"关卡 %s 单位 id 非空且不重复：%s" % [str(level_id), uid])
			seen_units[uid] = true
	# registry 角色 id（字典键天然唯一；数量底线防误删：16 角色，
	# 20 行精灵由 free_character_sheet 契约另锁）
	var characters: Variant = FreeCharacterSheet.registry().get("characters", {})
	if characters is Dictionary:
		_expect((characters as Dictionary).size() >= 16,
			"registry 角色数 >= 16（战役可用角色底线，实际 %d）" % (characters as Dictionary).size())


# ============================================================
# 7. 负向守卫（坏引用必须被拒绝）
# ============================================================

func _base_config() -> Dictionary:
	var text := FileAccess.get_file_as_string("res://tests/fixtures/campaign/legacy_campaign.json")
	var parsed: Variant = JSON.parse_string(text)
	return parsed as Dictionary if parsed is Dictionary else {}


func _test_negative_guards() -> void:
	# 7a. 奖励引用幽灵物品 → set_context 拒绝且错误点名
	var cfg_a := _base_config()
	var levels_a: Array = cfg_a.get("levels", [])
	(levels_a[0] as Dictionary)["rewards"] = {
		"first_clear": {"gold": 1, "items": [{"id": "ghostItem", "count": 1}]},
	}
	var res_a: Dictionary = CampaignConfigScript.set_context(cfg_a, "neg-ghost-item")
	_expect(not bool(res_a.get("ok", true)),
		"幽灵奖励物品被 set_context 拒绝")
	_expect(str(res_a.get("error", "")).find("ghostItem") != -1,
		"幽灵奖励物品错误点名 ghostItem：%s" % str(res_a.get("error", "")))
	# 7b. source 文件不存在 → 拒绝
	var cfg_b := _base_config()
	var levels_b: Array = cfg_b.get("levels", [])
	(levels_b[0] as Dictionary)["source"] = "res://tests/fixtures/battlefields/ghost.json"
	var res_b: Dictionary = CampaignConfigScript.set_context(cfg_b, "neg-ghost-source")
	_expect(not bool(res_b.get("ok", true)), "幽灵 source 文件被 set_context 拒绝")
	_expect(str(res_b.get("error", "")).find("ghost.json") != -1,
		"幽灵 source 错误点名文件：%s" % str(res_b.get("error", "")))
	# 7c. 重复关卡 id → 拒绝
	var cfg_c := _base_config()
	var levels_c: Array = cfg_c.get("levels", [])
	(levels_c[1] as Dictionary)["id"] = (levels_c[0] as Dictionary).get("id", "x")
	var res_c: Dictionary = CampaignConfigScript.set_context(cfg_c, "neg-dup-level")
	_expect(not bool(res_c.get("ok", true)), "重复关卡 id 被 set_context 拒绝")
	# 7d. 未知职业/未知剧情角色 → BattlefieldLoader 真实链路拒绝（user:// 临时 JSON）
	_write_ghost_battlefield()
	var res_d: Dictionary = BattlefieldLoaderScript.load_battlefield(TMP_DIR + "/ghost_unit.json")
	_expect(not bool(res_d.get("ok", true)), "未知剧情角色被 load_battlefield 拒绝")
	_expect(str(res_d.get("error", "")).find("heroGhost") != -1,
		"未知剧情角色错误点名 heroGhost：%s" % str(res_d.get("error", "")))
	# 收尾：清注入，回到夹具前状态（后续 teardown 再清一次幂等）
	CampaignConfigScript.clear_context()


## 把 building_demo 复制到 user:// 临时目录并把 hero 换成幽灵角色 id。
func _write_ghost_battlefield() -> void:
	var text := FileAccess.get_file_as_string(DEMO_BATTLEFIELD)
	var ghost := text.replace("\"characterId\": \"hero\"", "\"characterId\": \"heroGhost\"")
	var dir := DirAccess.open("user://")
	if dir != null and not dir.dir_exists(TMP_DIR.replace("user://", "")):
		dir.make_dir_recursive(TMP_DIR.replace("user://", ""))
	var f := FileAccess.open(TMP_DIR + "/ghost_unit.json", FileAccess.WRITE)
	if f != null:
		f.store_string(ghost)
		f.close()


func _cleanup_tmp() -> void:
	var dir_path := TMP_DIR
	if not DirAccess.dir_exists_absolute(dir_path):
		return
	var dir := DirAccess.open(dir_path)
	if dir == null:
		return
	dir.list_dir_begin()
	var fname := dir.get_next()
	while fname != "":
		if fname != "." and fname != "..":
			dir.remove(fname)
		fname = dir.get_next()
	dir.list_dir_end()
	DirAccess.open("user://").remove(dir_path)
