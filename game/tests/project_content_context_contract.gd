## tests/project_content_context_contract.gd — 项目内容上下文（P4 §6.3/§6.4）契约
## 覆盖：内置数据自检锚 / prepare 零副作用 / 激活 / A→B→A 切换 / deactivate 回内置 /
## 坏快照激活失败保留旧上下文 / shop·equipment·class_defaults 跨表引用闭环 /
## sheet 缺文件不崩 / active_summary 形状。
extends SceneTree

const GCC = preload("res://scripts/core/game_content_context.gd")

var failures: Array[String] = []
var checks: int = 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	checks += 1
	if not condition:
		failures.append(message)
		push_error(message)


static func _load_json(path: String) -> Dictionary:
	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(path))
	return parsed as Dictionary if parsed is Dictionary else {}


## 基于内置表 + 少量自定义条目构造快照（保证跨表引用合法）。
func _snapshot(tag: String) -> Dictionary:
	var professions := _load_json("res://data/professions.json")
	var profession_list: Array = professions.get("professions", [])
	profession_list.append({
		"id": "p4Hero" + tag,
		"name": "P4 测试职业 " + tag,
		"title": "契约测试",
		"image": "res://assets/characters/story_cast/hero.png",
		"weaponType": "sword",
		"moveType": "foot",
		"hp": 40, "power": 11, "agility": 6, "skl": 7, "luk": 5, "def": 6, "res": 4, "mov": 5,
		"attackRange": [1, 1],
		"growths": { "hp": 60, "mp": 20, "str": 50, "mag": 10, "skl": 45, "spd": 40, "luk": 35, "def": 30, "res": 25 },
	})
	professions["professions"] = profession_list

	var items := _load_json("res://data/items.json")
	var item_list: Array = items.get("items", [])
	item_list.append({
		"id": "p4Tonic" + tag,
		"name": "P4 测试药剂 " + tag,
		"desc": "上下文注入测试物品",
		"type": "consumable",
		"target": "self",
		"effect": "heal_hp",
		"power": 25,
		"range": [0, 0],
		"uses": 3,
	})
	items["items"] = item_list

	var registry := FreeCharacterSheet.registry()
	registry["characters"] = registry.get("characters", {}).duplicate(true)
	registry["characters"]["hero"] = (registry["characters"].get("hero", {}) as Dictionary).duplicate(true)
	registry["characters"]["hero"]["name_cn"] = "P4主角" + tag

	return {
		"professions": professions,
		"items": items,
		"skills": _load_json("res://data/skills.json"),
		"equipment": _load_json("res://data/equipment.json"),
		"shop": _load_json("res://data/shop.json"),
		"characters": {
			"registry": registry,
			# 图集实体已迁至服务端种子内容（绝对路径，原位 FileAccess 读取）。
			"pack_dir": FreeCharacterSheet.default_sheet_dir(),
		},
	}


func _check_archive_skills(builtin: Dictionary) -> void:
	var rule := {
		"id": "storm_arc", "kind": "skill", "skillId": "storm_arc", "name": "雷弧", "desc": "雷电攻击",
		"type": "damage", "targetType": "enemy", "element": "lightning", "mpCost": 9, "cooldown": 2,
		"power": 16, "range": [2, 4], "iconId": "12", "effectId": "fx_lightning_strike",
		"professionIds": ["bishop"], "hitBonus": 100,
	}
	var table := SkillData._archive_config([rule])
	_expect(SkillData.set_context(table, "archive-fixture").ok, "独立档案无需注册或 fireball")
	var sk := SkillData.get_skill(&"storm_arc")
	_expect(sk.name == "雷弧" and sk.power == 16 and sk.range == [2, 4] and sk.iconId == &"12" and sk.effectId == "fx_lightning_strike", "新技能完整加载")
	var mage := UnitFactory.create_random_unit(&"mage", "法师", &"player", 1, Vector2i.ZERO, ProfessionData.get_profession(&"mage"))
	var bishop := UnitFactory.create_random_unit(&"bishop", "主教", &"player", 1, Vector2i.ZERO, ProfessionData.get_profession(&"bishop"))
	var sword := UnitFactory.create_random_unit(&"sword", "剑士", &"enemy", 1, Vector2i(2, 0), ProfessionData.get_profession(&"swordsman"))
	_expect(mage.skills.is_empty() and bishop.skills == [&"storm_arc"] and sword.skills.is_empty(), "只授予档案中现有且勾选的技能")
	_expect(SkillData.get_skill(&"fireball").is_empty(), "删除的技能不能回退到另一招")
	var mp := int(bishop.mp)
	var result := SkillSystem.execute(bishop, [sword], &"storm_arc")
	_expect(bishop.mp == mp - 9 and bishop.skillCooldowns.storm_arc == 2 and result.skill_id == &"storm_arc", "新技能实际扣费与冷却")
	_expect(SkillData.set_context(SkillData._archive_config([])).ok and SkillData.SKILL_LIST.is_empty(), "主动清空不能复活内置技能")
	SkillData.set_context(builtin, "explicit-snapshot")
	SkillData.refresh_builtin()
	_expect(SkillData.get_skill(&"fireball").mpCost == 6 and SkillData.default_skills_for(ProfessionData.get_profession(&"mage")).has(&"blizzard"), "显式快照优先")
	SkillData.clear_context()


func _check_in_place_skill_validation() -> void:
	var base := {
		"id": "whirlwind_slash", "kind": "skill", "skillId": "whirlwind_slash", "name": "旋风斩",
		"desc": "以自身为中心攻击周围敌人", "type": "aoe", "targetType": "aoe_enemy",
		"element": "physical", "mpCost": 7, "cooldown": 3, "power": 5, "hitBonus": 90,
		"range": [0, 0], "areaShape": "diamond", "areaRadius": 1, "professionIds": ["swordsman"],
	}
	var table := SkillData._archive_config([base])
	_expect(SkillData.set_context(table, "in-place-fixture").ok,
		"原地范围夹具注入技能上下文")
	var sk := SkillData.get_skill(&"whirlwind_slash")
	_expect(not sk.is_empty() and sk.range == [0, 0] and sk.areaShape == "diamond" and sk.areaRadius == 1,
		"合法原地菱形技能可加载")
	var default_shape := base.duplicate(true)
	default_shape.erase("areaShape")
	_expect(bool(SkillData.validate_context({"defaultSkill": "whirlwind_slash", "skills": [default_shape]}).get("ok", false)),
		"缺省 areaShape 按菱形接受原地范围")
	var bad_cases := [
		{"targetType": "aoe_ally"}, {"areaShape": "line"}, {"areaShape": "ring"}, {"areaShape": "cone"},
		{"areaRadius": 0}, {"areaRadius": 1.5}, {"range": [1, 0]},
		{"type": "damage", "targetType": "enemy"},
	]
	for patch: Dictionary in bad_cases:
		var bad: Dictionary = base.duplicate(true)
		bad.merge(patch, true)
		_expect(not bool(SkillData.validate_context({"defaultSkill": "whirlwind_slash", "skills": [bad]}).get("ok", false)),
			"非法原地范围快照被拒绝: %s" % str(patch))
		_expect((SkillData._archive_config([bad]).get("skills", []) as Array).is_empty(),
			"非法档案条目被跳过: %s" % str(patch))
	var self_skill := base.duplicate(true)
	self_skill.merge({
		"id": "self_buff", "skillId": "self_buff", "type": "buff", "targetType": "self",
		"stat": "str", "buffValue": 3, "buffTurns": 2, "range": [0, 0], "areaRadius": 0,
	}, true)
	self_skill.erase("areaShape")
	_expect(bool(SkillData.validate_context({"defaultSkill": "self_buff", "skills": [self_skill]}).get("ok", false)),
		"自身技能 [0,0] 保持合法")
	var self_bad := self_skill.duplicate(true)
	self_bad["range"] = [1, 1]
	_expect(not bool(SkillData.validate_context({"defaultSkill": "self_buff", "skills": [self_bad]}).get("ok", false)),
		"自身技能射程非 0 被拒绝")
	SkillData.clear_context()


func _run() -> void:
	# ---- 0. 内置数据自检锚：内置 JSON/registry 必须恒过各 validate ----
	var builtin_prof := _load_json("res://data/professions.json")
	_expect(bool(ProfessionData.validate_context(builtin_prof).get("ok", false)),
		"builtin professions.json passes validate_context")
	var builtin_skills := _load_json("res://data/skills.json")
	_expect(bool(SkillData.validate_context(builtin_skills).get("ok", false)),
		"builtin skills.json passes validate_context")
	_check_archive_skills(builtin_skills)
	_check_in_place_skill_validation()
	var builtin_items := _load_json("res://data/items.json")
	_expect(bool(ItemData.validate_context(builtin_items).get("ok", false)),
		"builtin items.json passes validate_context")
	var builtin_equip := _load_json("res://data/equipment.json")
	_expect(bool(EquipmentData.validate_catalog(builtin_equip).get("ok", false)),
		"builtin equipment.json passes validate_catalog")
	var builtin_shop := _load_json("res://data/shop.json")
	_expect(bool(ShopCatalog.parse_catalog(builtin_shop).get("ok", false)),
		"builtin shop.json passes parse_catalog")
	_expect(bool(FreeCharacterSheet.validate_registry(FreeCharacterSheet.registry(), FreeCharacterSheet.default_sheet_dir()).get("ok", false)),
		"builtin character registry passes validate_registry")

	# ---- 1. 内置基线：未注入时读内置数据 ----
	_expect(not ProfessionData.has_profession(&"p4HeroA"), "builtin has no p4HeroA before activation")
	_expect(ItemData.get_item(&"p4TonicA").get("id", &"") != &"p4TonicA", "builtin falls back for p4TonicA")
	var builtin_hero_name := String(FreeCharacterSheet.character_entry(&"hero").get("name_cn", ""))
	_expect(builtin_hero_name.find("P4主角") != 0, "builtin hero name is not the injected one")

	# ---- 2. prepare 零副作用：非法快照只报错不改世界 ----
	var bad := _snapshot("X")
	bad["professions"] = { "professions": "not-an-array" }
	var bad_prep: Dictionary = GCC.prepare(bad)
	_expect(not bool(bad_prep.get("ok", true)), "invalid snapshot fails prepare")
	_expect(not (bad_prep.get("errors", []) as Array).is_empty(), "invalid snapshot lists errors")
	_expect((bad_prep.get("snapshot", {}) as Dictionary).is_empty(), "failed prepare returns no snapshot")
	_expect(not GCC.has_context(), "failed prepare leaves no active context")
	_expect(not ProfessionData.has_profession(&"p4HeroX"), "failed prepare does not inject professions")
	_expect(not ShopCatalog.has_context(), "failed prepare does not touch shop")

	# ---- 3. 激活快照 A：全表注入生效 ----
	var snapshot_a := _snapshot("A")
	var act_a: Dictionary = GCC.activate(snapshot_a, "p4-context-a")
	_expect(bool(act_a.get("ok", false)), "snapshot A activates (errors=%s)" % str(act_a.get("errors", [])))
	_expect(GCC.has_context(), "context is active after activation")
	_expect(ProfessionData.has_profession(&"p4HeroA"), "injected profession readable")
	_expect(String(ProfessionData.get_profession(&"p4HeroA").get("name", "")) == "P4 测试职业 A",
		"injected profession fields normalized")
	_expect(ItemData.get_item(&"p4TonicA").get("id", &"") == &"p4TonicA", "injected item readable")
	_expect(String(FreeCharacterSheet.character_entry(&"hero").get("name_cn", "")) == "P4主角A",
		"injected registry readable")
	_expect(FreeCharacterSheet.sheet_texture(&"hero") != null, "injected pack_dir reuses builtin sheet end-to-end")
	_expect(ShopCatalog.has_context(), "shop context active")
	_expect(EquipmentData.has_context(), "equipment context active")
	# 内置数据在注入后仍可读（快照带全量内置表）
	_expect(ProfessionData.has_profession(&"swordsman"), "builtin professions still present inside snapshot A")
	# 快照外防御：注入后外部篡改源快照不影响已注入数据
	snapshot_a["professions"]["professions"] = []
	_expect(ProfessionData.has_profession(&"p4HeroA"), "post-activation mutation of source snapshot is inert")

	# ---- 4. A→B→A：切换一致 ----
	var act_b: Dictionary = GCC.activate(_snapshot("B"), "p4-context-b")
	_expect(bool(act_b.get("ok", false)), "snapshot B activates")
	_expect(ProfessionData.has_profession(&"p4HeroB") and not ProfessionData.has_profession(&"p4HeroA"),
		"B replaces A's injected profession")
	_expect(String(FreeCharacterSheet.character_entry(&"hero").get("name_cn", "")) == "P4主角B",
		"B replaces A's injected registry")
	var act_a2: Dictionary = GCC.activate(_snapshot("A"), "p4-context-a")
	_expect(bool(act_a2.get("ok", false)), "snapshot A reactivates")
	_expect(ProfessionData.has_profession(&"p4HeroA") and not ProfessionData.has_profession(&"p4HeroB"),
		"A→B→A restores A's profession table")
	_expect(String(FreeCharacterSheet.character_entry(&"hero").get("name_cn", "")) == "P4主角A",
		"A→B→A restores A's registry")
	_expect(FreeCharacterSheet.sheet_texture(&"hero") != null, "texture chain still works after A→B→A")

	# ---- 5. 坏快照激活失败：保留旧上下文 ----
	# 注：prepare-拒是可达的失败路径（校验为纯函数，注入中途失败无法在不破坏
	# 确定性的前提下构造）；该路径不动世界，旧上下文必须原样保留。
	var evil := _snapshot("C")
	evil["shop"] = { "version": 1, "stock": [{ "id": "p4TonicC", "price": 10 }] }
	evil.erase("items")  # 快照无 items 表 → shop 校验走全局 ItemData（当前 A 注入态），无 p4TonicC → 必拒
	var act_c: Dictionary = GCC.activate(evil, "p4-context-c")
	_expect(not bool(act_c.get("ok", true)), "evil snapshot fails activation")
	_expect(GCC.has_context(), "previous context survives failed activation")
	_expect(ProfessionData.has_profession(&"p4HeroA"), "previous context data intact after failed activation")
	_expect(String(GCC.active_summary().get("context_id", "")) == "p4-context-a",
		"previous context id intact after failed activation")

	# ---- 6. 跨表引用闭环：shop 引快照外物品 → prepare 拒 ----
	var shop_only := {
		"items": { "defaultItem": "onlyOne", "items": [{ "id": "onlyOne", "name": "唯一物品", "desc": "闭环测试",
			"type": "consumable", "target": "self", "effect": "heal_hp",
			"power": 5, "range": [0, 0], "uses": 1 }] },
		"shop": { "version": 1, "stock": [{ "id": "hpPotion", "price": 50 }] },
	}
	var shop_prep: Dictionary = GCC.prepare(shop_only)
	_expect(not bool(shop_prep.get("ok", true)), "shop referencing item outside snapshot items is rejected")
	var shop_errors := ";".join(PackedStringArray(shop_prep.get("errors", [])))
	_expect(shop_errors.find("shop:") >= 0, "shop closure error is attributed to shop table")

	# ---- 7. 跨表引用闭环：equipment 引快照外职业 → prepare 拒 ----
	var eq = _load_json("res://data/equipment.json")
	var eq_list: Array = (eq.get("equipment", []) as Array).duplicate(true)
	var first := eq_list[0] as Dictionary
	first = first.duplicate(true)
	first["allowed_professions"] = ["ghostProfession"]
	eq_list[0] = first
	var prof_only := {
		"professions": { "defaultProfession": "loneSword", "professions": [
			{ "id": "loneSword", "name": "独行剑士", "title": "闭环测试", "image": "res://assets/characters/story_cast/hero.png",
				"weaponType": "sword", "moveType": "foot",
				"hp": 30, "power": 10, "agility": 5, "skl": 5, "luk": 5, "def": 5, "res": 3, "mov": 5,
				"attackRange": [1, 1],
				"growths": { "hp": 50, "mp": 10, "str": 40, "mag": 5, "skl": 40, "spd": 35, "luk": 30, "def": 25, "res": 20 } }
		] },
		"equipment": { "version": 1, "equipment": eq_list },
	}
	var eq_prep: Dictionary = GCC.prepare(prof_only)
	_expect(not bool(eq_prep.get("ok", true)), "equipment referencing profession outside snapshot is rejected")

	# ---- 8. class_defaults 悬空 → prepare 拒 ----
	var dangling := { "characters": { "registry": {
			"characters": { "hero": { "name_cn": "主角", "class_id": "hero", "file": "hero.png" } },
			"class_defaults": { "hero": "ghost" },
		}, "pack_dir": "user://p4_missing_pack/" } }
	var dangling_prep: Dictionary = GCC.prepare(dangling)
	_expect(not bool(dangling_prep.get("ok", true)), "dangling class_defaults reference is rejected")

	# ---- 9. sheet 缺文件不崩：pack_dir 指向不存在目录 ----
	var ghost_act: Dictionary = GCC.activate({
		"characters": { "registry": {
			"characters": { "hero": { "name_cn": "幽灵主角", "class_id": "hero", "file": "hero.png" } },
		}, "pack_dir": "user://p4_missing_pack/" },
	}, "p4-ghost")
	_expect(bool(ghost_act.get("ok", false)), "ghost pack snapshot activates (files are runtime concerns)")
	_expect(FreeCharacterSheet.sheet_texture(&"hero") == null, "missing sheet file yields null texture, no crash")
	_expect(FreeCharacterSheet.idle_frames(&"hero", 10) == null, "missing sheet file yields null idle frames")
	_expect(FreeCharacterSheet.character_for_unit({ &"classId": &"hero" }) == &"",
		"registry without class_defaults yields empty fallback for class lookup")

	# ---- 10. active_summary 形状 ----
	var summary: Dictionary = GCC.active_summary()
	_expect(bool(summary.has("active")) and bool(summary.has("context_id"))
		and bool(summary.has("activate_count")) and summary.has("tables"),
		"active_summary has required keys")
	var tables: Dictionary = summary.get("tables", {})
	for table_name in ["professions", "skills", "items", "equipment", "shop", "characters"]:
		_expect(tables.has(table_name), "active_summary includes %s table" % table_name)
	_expect(String(summary.get("context_id", "")) == "p4-ghost", "active_summary tracks current context id")

	# ---- 11. deactivate 回内置：数据与激活前基线一致 ----
	GCC.deactivate()
	_expect(not GCC.has_context(), "context deactivated")
	var after_clear: Dictionary = GCC.active_summary().get("tables", {})
	for mod_name in ["professions", "skills", "items", "equipment", "shop", "characters"]:
		var table: Dictionary = after_clear.get(mod_name, {})
		_expect(not bool(table.get("active", true)), "%s table reports inactive after deactivate" % mod_name)
	_expect(not ProfessionData.has_profession(&"p4HeroA"), "injected professions cleared on deactivate")
	_expect(ItemData.get_item(&"p4TonicA").get("id", &"") != &"p4TonicA", "injected items cleared on deactivate")
	_expect(String(FreeCharacterSheet.character_entry(&"hero").get("name_cn", "")) == builtin_hero_name,
		"registry restored to builtin contents on deactivate")
	_expect(ProfessionData.has_profession(&"swordsman"), "builtin professions restored on deactivate")
	_expect(ShopCatalog.stock().size() > 0, "builtin shop catalog restored on deactivate")
	# 再次 deactivate / prepare 后 activate 幂等安全
	GCC.reset_to_builtin()
	_expect(not GCC.has_context(), "reset_to_builtin is idempotent")

	if failures.is_empty():
		print("PROJECT_CONTENT_CONTEXT_CONTRACT_OK checks=%d" % checks)
	else:
		push_error("PROJECT_CONTENT_CONTEXT_CONTRACT_FAILED checks=%d failures=%d" % [checks, failures.size()])
	quit(0 if failures.is_empty() else 1)
