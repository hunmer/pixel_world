## skill_expansion_contract.gd — 技能扩充契约（base 基线 / A 批真实 20 项 / B 批真实 32 项验收）
##
## 运行：
##   godot --headless --path game --script res://tests/skill_expansion_contract.gd
## 阶段：SKILL_EXPANSION_PHASE=base（默认）| a | b
##   - base：当前 8 技能基线，逐项覆盖图标、实际默认装备兼容、目标选择、
##     preview 对 resolve_skill、MP/武器耐久/冷却，以及双方新单位完整回合。
##   - a：加载真实 A 批投影表（.tmp/skill-expansion/a.json，20 项），验证
##     12 职业精确技能、20 项图标/默认武器/合法施放、preview 对
##     resolve_skill、关键场景（穿甲箭射程与先手原防御、盾击阻挡眩晕、
##     贯穿空中心、吸血封顶、群体治愈单次消耗、法杖不可施放伤害魔法）
##     以及 A 新单位双方完整回合。
##   - b：加载真实 B 批投影表（.tmp/skill-expansion/b.json，32 项），验证
##     12 职业精确技能、32 项图标/默认武器/合法施放、preview 对
##     resolve_skill，并运行 A 批全部场景与新增 B 场景（旋风斩四邻/禁用、
##     扇形/矩形边缘、击退占位、空中心、敌友过滤、毒叠层 3/6/9/9 与
##     一次净化、满血再生）以及新单位完整回合。
## 断言全部走真实数据与 UnitFactory 新单位，不手写夹具武器字典。

extends SceneTree

const SKILLS: Array[StringName] = [
	&"fireball", &"smite", &"heal", &"blizzard",
	&"powerSurge", &"guard", &"weaken", &"haste",
]

const A_SKILLS: Array[StringName] = [
	&"fireball", &"smite", &"heal", &"blizzard",
	&"powerSurge", &"guard", &"weaken", &"haste",
	&"piercing_arrow", &"cross_slash", &"shield_bash", &"blood_cleave",
	&"venom_blade", &"piercing_thrust", &"driving_blow", &"armor_break",
	&"diving_strike", &"flame_meteor", &"mass_heal", &"soul_drain",
]

const B_SKILLS: Array[StringName] = [
	&"fireball", &"smite", &"heal", &"blizzard",
	&"powerSurge", &"guard", &"weaken", &"haste",
	&"piercing_arrow", &"cross_slash", &"shield_bash", &"blood_cleave",
	&"venom_blade", &"piercing_thrust", &"driving_blow", &"armor_break",
	&"diving_strike", &"flame_meteor", &"mass_heal", &"soul_drain",
	&"venom_arrow", &"whirlwind_slash", &"ground_smash", &"earth_cleave",
	&"throat_cut", &"spear_sweep", &"brave_heart", &"stagger_blow",
	&"wing_sweep", &"thunderclap", &"healing_bloom", &"holy_judgment",
]

# 每个技能选一个使用实际默认武器即可支持的职业（与 battle_ui_unit_menu 的武器匹配规则一致）。
const CASTER_PROF := {
	&"fireball": &"mage",
	&"smite": &"swordsman",
	&"heal": &"priest",
	&"blizzard": &"mage",
	&"powerSurge": &"swordsman",
	&"guard": &"knight",
	&"weaken": &"mage",
	&"haste": &"priest",
	&"piercing_arrow": &"archer",
	&"cross_slash": &"swordsman",
	&"shield_bash": &"knight",
	&"blood_cleave": &"berserker",
	&"venom_blade": &"assassin",
	&"piercing_thrust": &"lancer",
	&"driving_blow": &"recruitKnight",
	&"armor_break": &"soldier",
	&"diving_strike": &"pegasusKnight",
	&"flame_meteor": &"mage",
	&"mass_heal": &"priest",
	&"soul_drain": &"bishop",
	&"venom_arrow": &"archer",
	&"whirlwind_slash": &"swordsman",
	&"ground_smash": &"knight",
	&"earth_cleave": &"berserker",
	&"throat_cut": &"assassin",
	&"spear_sweep": &"lancer",
	&"brave_heart": &"recruitKnight",
	&"stagger_blow": &"soldier",
	&"wing_sweep": &"pegasusKnight",
	&"thunderclap": &"mage",
	&"healing_bloom": &"priest",
	&"holy_judgment": &"bishop",
}

# A 批真实表（目标库投影）12 职业的精确默认技能集合。
const A_CLASS_SKILLS := {
	&"archer": [&"piercing_arrow"],
	&"swordsman": [&"smite", &"powerSurge", &"cross_slash"],
	&"knight": [&"smite", &"guard", &"shield_bash"],
	&"mage": [&"fireball", &"blizzard", &"heal", &"weaken", &"flame_meteor"],
	&"berserker": [&"smite", &"powerSurge", &"blood_cleave"],
	&"assassin": [&"smite", &"venom_blade"],
	&"lancer": [&"smite", &"piercing_thrust"],
	&"priest": [&"heal", &"haste", &"mass_heal"],
	&"recruitKnight": [&"smite", &"driving_blow"],
	&"soldier": [&"smite", &"guard", &"armor_break"],
	&"pegasusKnight": [&"smite", &"diving_strike"],
	&"bishop": [&"fireball", &"blizzard", &"heal", &"weaken", &"soul_drain"],
}

const B_CLASS_SKILLS := {
	&"archer": [&"piercing_arrow", &"venom_arrow"],
	&"swordsman": [&"smite", &"powerSurge", &"cross_slash", &"whirlwind_slash"],
	&"knight": [&"smite", &"guard", &"shield_bash", &"ground_smash"],
	&"mage": [&"fireball", &"blizzard", &"heal", &"weaken", &"flame_meteor", &"thunderclap"],
	&"berserker": [&"smite", &"powerSurge", &"blood_cleave", &"earth_cleave"],
	&"assassin": [&"smite", &"venom_blade", &"throat_cut"],
	&"lancer": [&"smite", &"piercing_thrust", &"spear_sweep"],
	&"priest": [&"heal", &"haste", &"mass_heal", &"healing_bloom"],
	&"recruitKnight": [&"smite", &"driving_blow", &"brave_heart"],
	&"soldier": [&"smite", &"guard", &"armor_break", &"stagger_blow"],
	&"pegasusKnight": [&"smite", &"diving_strike", &"wing_sweep"],
	&"bishop": [&"fireball", &"blizzard", &"heal", &"weaken", &"soul_drain", &"holy_judgment"],
}

var _checks := 0
var _failures: Array[String] = []
var _phase := "base"
var _skills: Array[StringName] = []


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	var phase := OS.get_environment("SKILL_EXPANSION_PHASE").strip_edges().to_lower()
	if phase == "":
		phase = "base"
	if phase != "base" and phase != "a" and phase != "b":
		printerr("SKILL_EXPANSION_PHASE_UNSUPPORTED phase=%s — 仅支持 base|a|b" % phase)
		quit(2)
		return
	_phase = phase
	if phase == "a":
		_skills = A_SKILLS.duplicate()
		if not _load_expanded_table("a"):
			return
	elif phase == "b":
		_skills = B_SKILLS.duplicate()
		if not _load_expanded_table("b"):
			return
	else:
		_skills = SKILLS.duplicate()

	seed(20261215)
	_check_skills_and_icons()
	_check_default_equipment()
	_check_targets()
	_check_preview_vs_resolve()
	if phase == "a" or phase == "b":
		_check_expanded_preview_parity()
	_check_cost_and_cooldowns()
	_check_full_round()
	if phase == "a" or phase == "b":
		_check_a_scenarios()
		_check_a_full_round()
	if phase == "b":
		_check_b_scenarios()

	if _failures.is_empty():
		if phase == "a" or phase == "b":
			print("SKILL_EXPANSION_CONTRACT_OK phase=%s skills=%d checks=%d" % [phase, SkillData.SKILL_LIST.size(), _checks])
			SkillData.clear_context()
		else:
			print("SKILL_EXPANSION_CONTRACT_OK phase=base checks=%d" % _checks)
		quit(0)
	else:
		printerr("SKILL_EXPANSION_CONTRACT_FAIL phase=%s checks=%d failures=%d" % [phase, _checks, _failures.size()])
		for failure in _failures:
			printerr("  - " + failure)
		if phase == "a" or phase == "b":
			SkillData.clear_context()
		quit(1)


func _load_expanded_table(phase: String) -> bool:
	var expected: Array = A_SKILLS if phase == "a" else B_SKILLS
	var label := phase.to_upper()
	var path := ProjectSettings.globalize_path("res://").path_join("../.tmp/skill-expansion/%s.json" % phase).simplify_path()
	if not FileAccess.file_exists(path):
		printerr("SKILL_EXPANSION_PHASE_%s_LOAD_FAILED missing real %s table: %s" % [label, label, path])
		quit(1)
		return false
	var text := FileAccess.get_file_as_string(path)
	var parsed: Variant = JSON.parse_string(text)
	if text == "" or not (parsed is Dictionary):
		printerr("SKILL_EXPANSION_PHASE_%s_LOAD_FAILED unreadable/invalid %s table: %s" % [label, label, path])
		quit(1)
		return false
	var table: Dictionary = parsed
	var result: Dictionary = SkillData.set_context(table, "skill-expansion-%s-real" % phase)
	if not bool(result.get(&"ok", false)):
		printerr("SKILL_EXPANSION_PHASE_%s_LOAD_FAILED invalid %s table: %s" % [label, label, str(result.get("errors", []))])
		quit(1)
		return false
	var raw_skills: Variant = table.get("skills", [])
	var raw_ids: Array = []
	if raw_skills is Array:
		for item in raw_skills:
			if item is Dictionary:
				raw_ids.append(String(item.get("id", "")))
	_expect(raw_ids.size() == expected.size(), "%s 真实表应含 %d 项原始技能，实际 %d" % [label, expected.size(), raw_ids.size()])
	_expect(_str_ids(raw_ids) == _str_ids(expected), "%s 真实表技能 ID 集合 = 期望 %d 项" % [label, expected.size()])
	_expect(int(SkillData.context_status().get(&"count", -1)) == expected.size(), "%s 上下文加载计数 = %d" % [label, expected.size()])
	return true


func _expect(cond: bool, msg: String) -> void:
	_checks += 1
	if not cond:
		_failures.append(msg)
		printerr("FAIL: " + msg)


func _new_unit(prof_id: StringName, faction: StringName, uid: StringName, pos: Vector2i) -> Dictionary:
	var prof: Dictionary = ProfessionData.get_profession(prof_id)
	var unit: Dictionary = UnitFactory.create_random_unit(uid, String(uid), faction, 1, pos, prof)
	unit[&"position"] = pos
	return unit


func _make_grid(w: int, h: int, walls: Array = []) -> GridSystem:
	var wall_set := {}
	for wpos in walls:
		wall_set[wpos] = true
	var terrain: Array = []
	for y in range(h):
		var row: Array = []
		for x in range(w):
			row.append(&"wall" if wall_set.has(Vector2i(x, y)) else &"plain")
		terrain.append(row)
	return GridSystem.new(w, h, terrain)


func _ids(units: Array) -> Array:
	var out: Array = []
	for unit in units:
		out.append(String(unit[&"id"]))
	out.sort()
	return out


func _skill_ids(skills: Array) -> Array:
	var out: Array = []
	for sk in skills:
		out.append(String(sk.get(&"id", &"")))
	out.sort()
	return out


func _str_ids(items: Array) -> Array:
	var out: Array = []
	for item in items:
		if item is Dictionary:
			out.append(String(item.get(&"id", &"")))
		else:
			out.append(String(item))
	out.sort()
	return out


func _find_buff(unit: Dictionary, stat: StringName, label: String) -> Dictionary:
	for buff in unit.get(&"buffs", []):
		if StringName(str(buff.get("stat", ""))) == stat and String(buff.get("label", "")) == label:
			return buff
	return {}


func _has_condition(unit: Dictionary, kind: StringName) -> bool:
	for buff in unit.get(&"buffs", []):
		if StringName(str(buff.get("stat", ""))) == kind and int(buff.get("turns", 0)) > 0:
			return true
	return false


func _deterministic_hit(caster: Dictionary, target: Dictionary) -> void:
	caster.stats[&"skl"] = 100
	target.stats[&"spd"] = 0
	target.stats[&"luk"] = 0
	target.hp = 200


# ------------------------------------------------------------
# 逐项图标
# ------------------------------------------------------------
func _check_skills_and_icons() -> void:
	var expected_size := 0
	if _phase == "a":
		expected_size = A_SKILLS.size()
	elif _phase == "b":
		expected_size = B_SKILLS.size()
	if expected_size > 0:
		_expect(SkillData.SKILL_LIST.size() == expected_size, "%s 真实表应恰含 %d 项技能，实际 %d" % [_phase.to_upper(), expected_size, SkillData.SKILL_LIST.size()])
	else:
		_expect(SkillData.SKILL_LIST.size() >= SKILLS.size(), "技能表至少含 base %d 项，实际 %d" % [SKILLS.size(), SkillData.SKILL_LIST.size()])
	for sid in _skills:
		var sk: Dictionary = SkillData.get_skill(sid)
		_expect(not sk.is_empty(), "%s 已加载" % sid)
		if sk.is_empty():
			continue
		var icon_id := String(sk.get(&"iconId", &""))
		_expect(icon_id != "", "%s 有 iconId" % sid)
		_expect(SkillIcons.has_icon(icon_id), "%s iconId=%s 在 SkillIcons 表中" % [sid, icon_id])
		var tex: Texture2D = SkillData.skill_icon(sid)
		_expect(tex != null, "%s 图标纹理可加载" % sid)
		if tex != null and icon_id != "":
			var icon_path := SkillIcons.icon_path(icon_id)
			_expect(tex == SkillIcons.get_texture(icon_id) or tex.resource_path == icon_path, "%s 图标与 iconId=%s 一致" % [sid, icon_id])
			_expect(ResourceLoader.exists(icon_path), "%s 图标文件存在：%s" % [sid, icon_path])


# ------------------------------------------------------------
# 实际默认装备：UnitFactory 创建的每个职业新单位都要带可用的默认武器
# ------------------------------------------------------------
func _check_default_equipment() -> void:
	var classes: Array = ProfessionData.PROFESSION_LIST
	_expect(classes.size() >= 12, "职业列表至少 12 个（%d 个）" % classes.size())
	for prof in classes:
		var cid := StringName(prof[&"id"])
		var uid := StringName("equip_%s" % String(cid))
		var unit: Dictionary = _new_unit(cid, &"player", uid, Vector2i.ZERO)
		var bag: Array = unit.get(&"weaponBag", [])
		_expect(not bag.is_empty(), "%s 新单位默认武器袋非空" % cid)
		var slot: int = WeaponData.current_slot(unit)
		_expect(slot >= 0, "%s 默认武器槽可用" % cid)
		_expect(WeaponData.remaining(unit) > 0, "%s 默认武器耐久 > 0" % cid)
		var actual: Dictionary = WeaponData.unit_weapon(unit)
		var expected_id: StringName = ProfessionData.default_weapon_for_class(cid)
		_expect(StringName(actual.get(&"id", &"")) == expected_id, "%s 实际武器 %s = 职业默认武器 %s" % [cid, actual.get(&"id", &"?"), expected_id])
		if slot >= 0 and slot < bag.size():
			var entry: Dictionary = bag[slot]
			_expect(StringName(entry.get(&"id", &"")) == expected_id, "%s 武器袋当前槽条目 = 默认武器" % cid)
			_expect(int(entry.get(&"uses", 0)) > 0, "%s 武器袋当前槽耐久 > 0" % cid)
		for sid in unit.get(&"skills", []):
			var skill_id := StringName(sid)
			_expect(SkillSystem.can_use(unit, skill_id), "%s 默认技能 %s 可用（默认装备/MP/冷却就绪）" % [cid, skill_id])
		if (_phase == "a" and A_CLASS_SKILLS.has(cid)) or (_phase == "b" and B_CLASS_SKILLS.has(cid)):
			var class_expected: Array = A_CLASS_SKILLS[cid] if _phase == "a" else B_CLASS_SKILLS[cid]
			var expected_skills := _str_ids(class_expected)
			var actual_skills := _str_ids(unit.get(&"skills", []))
			_expect(actual_skills == expected_skills, "%s 职业 %s 默认技能精确=%s，实际=%s" % [_phase.to_upper(), cid, str(expected_skills), str(actual_skills)])

	# 逐技能验证：选定职业的实际默认武器与技能类型匹配、可施放。
	for sid in _skills:
		var caster: Dictionary = _new_unit(CASTER_PROF[sid], &"player", StringName("compat_%s" % String(sid)), Vector2i(2, 2))
		var weapon: Dictionary = WeaponData.unit_weapon(caster)
		_expect(BattleUiUnitMenu._matches_weapon(sid, weapon), "%s 可由 %s 的实际默认武器 %s 支持（BattleUiUnitMenu 规则）" % [sid, CASTER_PROF[sid], weapon.get(&"id", &"?")])
		var options: Array = BattleUiUnitMenu.weapon_options(caster, sid)
		_expect(options.has(WeaponData.current_slot(caster)), "%s 的实际默认武器槽出现在 weapon_options %s" % [sid, str(options)])
		_expect(SkillSystem.can_use(caster, sid), "%s 初始可由 %s 默认新单位施放" % [sid, CASTER_PROF[sid]])


# ------------------------------------------------------------
# 目标选择：单敌/治疗/友方 buff/自身/范围菱形
# ------------------------------------------------------------
func _check_targets() -> void:
	# 单体敌人技能（fireball / smite / weaken）
	for sid in [&"fireball", &"smite", &"weaken"]:
		var sk: Dictionary = SkillData.get_skill(sid)
		var rmax := int((sk[&"range"] as Array)[1])
		var grid := _make_grid(7, 7)
		var caster: Dictionary = _new_unit(CASTER_PROF[sid], &"player", &"caster", Vector2i.ZERO)
		var near: Dictionary = _new_unit(&"mage", &"enemy", &"near", Vector2i.ZERO)
		var far: Dictionary = _new_unit(&"mage", &"enemy", &"far", Vector2i.ZERO)
		var ally: Dictionary = _new_unit(&"swordsman", &"player", &"ally", Vector2i.ZERO)
		grid.place_unit(caster, 2, 2)
		grid.place_unit(ally, 1, 2)
		grid.place_unit(near, 2 + rmax, 2)
		grid.place_unit(far, 2 + rmax + 1, 2)
		var got: Array = SkillSystem.targets_for(caster, sid, grid)
		_expect(_ids(got) == ["near"], "%s 目标仅含射程内敌人，got=%s" % [sid, str(_ids(got))])

	# 治疗：仅受伤且在射程内的友方；满血与超出射程排除；自身不因受伤而被选中。
	var heal_grid := _make_grid(7, 7)
	var healer: Dictionary = _new_unit(&"priest", &"player", &"healer", Vector2i.ZERO)
	var wounded: Dictionary = _new_unit(&"swordsman", &"player", &"wounded", Vector2i.ZERO)
	var full: Dictionary = _new_unit(&"swordsman", &"player", &"full", Vector2i.ZERO)
	var far_ally: Dictionary = _new_unit(&"swordsman", &"player", &"far_ally", Vector2i.ZERO)
	var enemy: Dictionary = _new_unit(&"mage", &"enemy", &"enemy", Vector2i.ZERO)
	heal_grid.place_unit(healer, 2, 2)
	heal_grid.place_unit(wounded, 1, 2)
	heal_grid.place_unit(full, 3, 2)
	heal_grid.place_unit(far_ally, 5, 2)
	heal_grid.place_unit(enemy, 2, 3)
	wounded.hp = EquipmentData.capacity_hp(wounded) - 10
	far_ally.hp = EquipmentData.capacity_hp(far_ally) - 10
	healer.hp = EquipmentData.capacity_hp(healer) - 5
	var heal_got: Array = SkillSystem.targets_for(healer, &"heal", heal_grid)
	_expect(_ids(heal_got) == ["wounded"], "heal 仅选中射程内受伤友方，got=%s" % str(_ids(heal_got)))
	wounded.hp = EquipmentData.capacity_hp(wounded)
	heal_got = SkillSystem.targets_for(healer, &"heal", heal_grid)
	_expect(heal_got.is_empty(), "heal 排除满血目标，got=%s" % str(_ids(heal_got)))

	# 友方 buff：射程内友方全选（满血也选），排除自身与敌人与超程友方。
	var haste_grid := _make_grid(7, 7)
	var priest: Dictionary = _new_unit(&"priest", &"player", &"priest", Vector2i.ZERO)
	var ally_a: Dictionary = _new_unit(&"swordsman", &"player", &"ally_a", Vector2i.ZERO)
	var ally_b: Dictionary = _new_unit(&"mage", &"player", &"ally_b", Vector2i.ZERO)
	var ally_far: Dictionary = _new_unit(&"swordsman", &"player", &"ally_far", Vector2i.ZERO)
	var haste_enemy: Dictionary = _new_unit(&"mage", &"enemy", &"haste_enemy", Vector2i.ZERO)
	haste_grid.place_unit(priest, 2, 2)
	haste_grid.place_unit(ally_a, 1, 2)
	haste_grid.place_unit(ally_b, 3, 2)
	haste_grid.place_unit(ally_far, 5, 2)
	haste_grid.place_unit(haste_enemy, 2, 3)
	var haste_got: Array = SkillSystem.targets_for(priest, &"haste", haste_grid)
	_expect(_ids(haste_got) == ["ally_a", "ally_b"], "haste 选中射程内友方（含满血），got=%s" % str(_ids(haste_got)))

	# 自身 buff
	for sid in [&"powerSurge", &"guard"]:
		var self_grid := _make_grid(5, 5)
		var self_caster: Dictionary = _new_unit(&"swordsman", &"player", &"caster", Vector2i.ZERO)
		self_grid.place_unit(self_caster, 2, 2)
		self_grid.place_unit(_new_unit(&"swordsman", &"player", &"self_ally", Vector2i.ZERO), 1, 2)
		self_grid.place_unit(_new_unit(&"mage", &"enemy", &"self_enemy", Vector2i.ZERO), 3, 2)
		var self_got: Array = SkillSystem.targets_for(self_caster, sid, self_grid)
		_expect(_ids(self_got) == ["caster"], "%s 目标仅自身，got=%s" % [sid, str(_ids(self_got))])

	# 范围菱形：中心与边缘均落在 area_options；半径外/超程排除。
	var aoe_grid := _make_grid(7, 7)
	var mage: Dictionary = _new_unit(&"mage", &"player", &"caster", Vector2i.ZERO)
	var e_a: Dictionary = _new_unit(&"swordsman", &"enemy", &"e_a", Vector2i.ZERO)
	var e_b: Dictionary = _new_unit(&"swordsman", &"enemy", &"e_b", Vector2i.ZERO)
	var e_c: Dictionary = _new_unit(&"swordsman", &"enemy", &"e_c", Vector2i.ZERO)
	aoe_grid.place_unit(mage, 2, 2)
	aoe_grid.place_unit(e_a, 4, 2)
	aoe_grid.place_unit(e_b, 4, 3)
	aoe_grid.place_unit(e_c, 2, 3)
	var center := Vector2i(4, 2)
	var aoe_got: Array = SkillSystem.targets_for(mage, &"blizzard", aoe_grid, center)
	_expect(_ids(aoe_got) == ["e_a", "e_b"], "blizzard 中心(4,2)覆盖 e_a/e_b，got=%s" % str(_ids(aoe_got)))
	var options: Dictionary = SkillSystem.area_options(mage, &"blizzard", aoe_grid)
	_expect(options.has(center), "area_options 含中心 (4,2)")
	if options.has(center):
		_expect(_ids(options[center]) == ["e_a", "e_b"], "area_options[(4,2)] 覆盖 e_a/e_b，got=%s" % str(_ids(options[center])))
	_expect(options.has(Vector2i(2, 3)), "area_options 含中心 (2,3)")
	if options.has(Vector2i(2, 3)):
		_expect(_ids(options[Vector2i(2, 3)]) == ["e_c"], "area_options[(2,3)] 仅覆盖 e_c，got=%s" % str(_ids(options[Vector2i(2, 3)])))
	var out_of_range: Array = SkillSystem.targets_for(mage, &"blizzard", aoe_grid, Vector2i(5, 4))
	_expect(out_of_range.is_empty(), "blizzard 超程中心返回空，got=%s" % str(_ids(out_of_range)))


# ------------------------------------------------------------
# preview 对 resolve_skill（命中/伤害/治疗/buff 文案与实际生效一致）
# ------------------------------------------------------------
func _check_preview_vs_resolve() -> void:
	# 单敌伤害：fireball（射程 2）、smite（相邻）
	for entry in [[&"fireball", 2], [&"smite", 1]]:
		var sid: StringName = entry[0]
		var dist: int = entry[1]
		var sk: Dictionary = SkillData.get_skill(sid)
		var caster: Dictionary = _new_unit(CASTER_PROF[sid], &"player", &"caster", Vector2i(2, 2))
		var target: Dictionary = _new_unit(&"swordsman", &"enemy", &"target", Vector2i(2 + dist, 2))
		_deterministic_hit(caster, target)
		FacingRules.face_toward(caster, target[&"position"])
		var preview: Dictionary = SkillSystem.preview(caster, target, sid, null)
		_expect(int(preview.get(&"hit", 0)) == 100, "%s 夹具命中率=100，实际 %d" % [sid, int(preview.get(&"hit", 0))])
		var hp_before := int(target.hp)
		var res: Dictionary = BattleActionResolver.resolve_skill(caster, [target], sid, {}, null)
		var skill_res: Dictionary = res.get(&"skill", {})
		var hits: Array = skill_res.get(&"hits", [])
		_expect(hits.size() == 1, "%s resolve_skill 命中 1 个目标，实际 %d" % [sid, hits.size()])
		if hits.size() == 1:
			var hit: Dictionary = hits[0]
			_expect(int(skill_res.get(&"mp_cost", -1)) == int(sk[&"mpCost"]), "%s resolve mp_cost = %d" % [sid, int(sk[&"mpCost"])])
			_expect(int(hit[&"hp_delta"]) == int(preview[&"hp_delta"]), "%s preview hp_delta=%d 对 resolve hit=%d" % [sid, int(preview[&"hp_delta"]), int(hit[&"hp_delta"])])
			_expect(int(target.hp) - hp_before == int(preview[&"hp_delta"]), "%s 目标实际 HP 变化 = preview hp_delta" % sid)

	# 范围伤害：blizzard 两个目标，逐目标比较 preview 与 resolve hits。
	var b_caster: Dictionary = _new_unit(&"mage", &"player", &"caster", Vector2i(2, 2))
	var b_a: Dictionary = _new_unit(&"swordsman", &"enemy", &"e_a", Vector2i(4, 2))
	var b_b: Dictionary = _new_unit(&"swordsman", &"enemy", &"e_b", Vector2i(4, 3))
	_deterministic_hit(b_caster, b_a)
	_deterministic_hit(b_caster, b_b)
	FacingRules.face_toward(b_caster, b_a[&"position"])
	var pv_a: Dictionary = SkillSystem.preview(b_caster, b_a, &"blizzard", null)
	var pv_b: Dictionary = SkillSystem.preview(b_caster, b_b, &"blizzard", null)
	_expect(int(pv_a.get(&"hit", 0)) == 100 and int(pv_b.get(&"hit", 0)) == 100, "blizzard 两目标夹具命中率=100")
	var hp_a0 := int(b_a.hp)
	var hp_b0 := int(b_b.hp)
	var b_res: Dictionary = BattleActionResolver.resolve_skill(b_caster, [b_a, b_b], &"blizzard", {}, null)
	var b_hits: Array = b_res.get(&"skill", {}).get(&"hits", [])
	_expect(b_hits.size() == 2, "blizzard resolve_skill 命中 2 个目标，实际 %d" % b_hits.size())
	for hit in b_hits:
		var hit_unit: Dictionary = hit[&"unit"]
		var expected: Dictionary = pv_a if hit_unit[&"id"] == b_a[&"id"] else pv_b
		_expect(int(hit[&"hp_delta"]) == int(expected[&"hp_delta"]), "blizzard %s preview=%d 对 resolve=%d" % [hit_unit[&"id"], int(expected[&"hp_delta"]), int(hit[&"hp_delta"])])
	_expect(int(b_a.hp) - hp_a0 == int(pv_a[&"hp_delta"]), "blizzard e_a 实际 HP 变化 = preview")
	_expect(int(b_b.hp) - hp_b0 == int(pv_b[&"hp_delta"]), "blizzard e_b 实际 HP 变化 = preview")

	# 治疗：preview.hp_delta = 实际回复量；不超上限。
	var h_caster: Dictionary = _new_unit(&"priest", &"player", &"healer", Vector2i(2, 2))
	var h_ally: Dictionary = _new_unit(&"swordsman", &"player", &"ally", Vector2i(1, 2))
	h_ally.hp = EquipmentData.capacity_hp(h_ally) - 10
	FacingRules.face_toward(h_caster, h_ally[&"position"])
	var h_preview: Dictionary = SkillSystem.preview(h_caster, h_ally, &"heal", null)
	_expect(int(h_preview.get(&"hp_delta", 0)) > 0, "heal preview hp_delta > 0")
	var h_before := int(h_ally.hp)
	var h_res: Dictionary = BattleActionResolver.resolve_skill(h_caster, [h_ally], &"heal", {}, null)
	var h_healed: Array = h_res.get(&"skill", {}).get(&"healed", [])
	_expect(h_healed.size() == 1, "heal resolve_skill 治疗 1 个目标，实际 %d" % h_healed.size())
	if h_healed.size() == 1:
		_expect(int(h_healed[0][&"hp_delta"]) == int(h_preview[&"hp_delta"]), "heal preview hp_delta=%d 对 resolve=%d" % [int(h_preview[&"hp_delta"]), int(h_healed[0][&"hp_delta"])])
		_expect(int(h_ally.hp) - h_before == int(h_preview[&"hp_delta"]), "heal 目标实际回复 = preview hp_delta")

	# debuff：weaken 文案与有效属性变化。
	var d_caster: Dictionary = _new_unit(&"mage", &"player", &"caster", Vector2i(2, 2))
	var d_target: Dictionary = _new_unit(&"swordsman", &"enemy", &"target", Vector2i(4, 2))
	FacingRules.face_toward(d_caster, d_target[&"position"])
	_check_buff_parity(d_caster, d_target, [d_target], &"weaken")

	# 友方 buff：haste
	var u_caster: Dictionary = _new_unit(&"priest", &"player", &"caster", Vector2i(2, 2))
	var u_ally: Dictionary = _new_unit(&"swordsman", &"player", &"ally", Vector2i(1, 2))
	FacingRules.face_toward(u_caster, u_ally[&"position"])
	_check_buff_parity(u_caster, u_ally, [u_ally], &"haste")

	# 自身 buff：powerSurge / guard
	for sid in [&"powerSurge", &"guard"]:
		var s_caster: Dictionary = _new_unit(&"swordsman", &"player", &"caster", Vector2i(2, 2))
		_check_buff_parity(s_caster, s_caster, [s_caster], sid)


func _check_buff_parity(caster: Dictionary, target: Dictionary, targets: Array, sid: StringName) -> void:
	var sk: Dictionary = SkillData.get_skill(sid)
	var stat := StringName(sk[&"stat"])
	var preview: Dictionary = SkillSystem.preview(caster, target, sid, null)
	var expected_buff_desc := "%s%+d (%d回合)" % [String(stat), int(sk[&"buffValue"]), int(sk[&"buffTurns"])]
	_expect(String(preview.get(&"buff_desc", "")) == expected_buff_desc, "%s preview buff_desc=%s 期望 %s" % [sid, String(preview.get(&"buff_desc", "")), expected_buff_desc])
	var eff_before := BuffSystem.effective_stat(target, stat)
	var res: Dictionary = BattleActionResolver.resolve_skill(caster, targets, sid, {}, null)
	var buffed: Array = res.get(&"skill", {}).get(&"buffed", [])
	_expect(buffed.size() == 1, "%s resolve_skill buff 1 个目标，实际 %d" % [sid, buffed.size()])
	if buffed.size() == 1:
		var expected_desc := "%s%+d" % [String(stat), int(sk[&"buffValue"])]
		_expect(String(buffed[0].get(&"desc", "")) == expected_desc, "%s buffed desc=%s 期望 %s" % [sid, String(buffed[0].get(&"desc", "")), expected_desc])
		_expect(String(preview.get(&"buff_desc", "")).begins_with(expected_desc), "%s preview buff_desc 与 resolve desc 同源" % sid)
	_expect(BuffSystem.effective_stat(target, stat) == eff_before + int(sk[&"buffValue"]), "%s 实际有效属性 %s 变化 = buffValue %d" % [sid, stat, int(sk[&"buffValue"])])
	_expect(not _find_buff(target, stat, String(sk[&"name"])).is_empty(), "%s 目标持有 %s 状态" % [sid, sk[&"name"]])


# ------------------------------------------------------------
# MP / 武器耐久 / 冷却：逐技能施放后扣减、边界阻塞、usable_skills 过滤
# ------------------------------------------------------------
func _check_cost_and_cooldowns() -> void:
	for sid in _skills:
		var sk: Dictionary = SkillData.get_skill(sid)
		var cost := int(sk[&"mpCost"])
		var cooldown := int(sk[&"cooldown"])
		var caster: Dictionary = _new_unit(CASTER_PROF[sid], &"player", &"cost_caster", Vector2i(2, 2))
		# base 中 powerSurge/guard 未授予默认职业；为验证 usable_skills 的冷却/MP 过滤，补进已学列表。
		if not (caster[&"skills"] as Array).has(sid):
			(caster[&"skills"] as Array).append(sid)
		var targets := _resolve_targets_for(sid, caster)
		var mp_before := int(caster.mp)
		var uses_before := WeaponData.remaining(caster)
		_expect(mp_before >= cost, "%s 初始 MP %d >= 消耗 %d" % [sid, mp_before, cost])
		_expect(uses_before > 0, "%s 初始默认武器耐久 > 0" % sid)
		var res: Dictionary = BattleActionResolver.resolve_skill(caster, targets, sid, {}, null)
		var skill_res: Dictionary = res.get(&"skill", {})
		_expect(not skill_res.is_empty(), "%s resolve_skill 返回执行结果" % sid)
		_expect(int(skill_res.get(&"mp_cost", -1)) == cost, "%s 执行结果 mp_cost=%d" % [sid, cost])
		_expect(int(caster.mp) == maxi(0, mp_before - cost), "%s 施放后 MP %d → %d" % [sid, mp_before, int(caster.mp)])
		_expect(WeaponData.remaining(caster) == uses_before - 1, "%s 施放后实际武器耐久 %d → %d" % [sid, uses_before, WeaponData.remaining(caster)])
		_expect(int(caster[&"skillCooldowns"].get(sid, -1)) == cooldown, "%s 施放后冷却写入 %d" % [sid, cooldown])
		var can_after := SkillSystem.can_use(caster, sid)
		_expect(can_after == (cooldown == 0 and int(caster.mp) >= cost), "%s 施放后 can_use=%s（冷却 %d）" % [sid, str(can_after), cooldown])
		var usable_ids := _skill_ids(SkillData.usable_skills(caster))
		_expect(usable_ids.has(String(sid)) == (cooldown == 0 and int(caster.mp) >= cost), "%s 施放后 usable_skills 冷却/MP 过滤正确" % sid)

		# MP 边界
		var mp_unit: Dictionary = _new_unit(CASTER_PROF[sid], &"player", &"bound_mp", Vector2i(2, 2))
		if not (mp_unit[&"skills"] as Array).has(sid):
			(mp_unit[&"skills"] as Array).append(sid)
		_expect(cost > 0, "%s base mpCost > 0（%d）" % [sid, cost])
		mp_unit.mp = maxi(0, cost - 1)
		_expect(not SkillSystem.can_use(mp_unit, sid), "%s MP=%d < %d 时 can_use=false" % [sid, int(mp_unit.mp), cost])
		_expect(not _skill_ids(SkillData.usable_skills(mp_unit)).has(String(sid)), "%s MP 不足时 usable_skills 不含" % sid)
		mp_unit.mp = cost
		_expect(SkillSystem.can_use(mp_unit, sid), "%s MP 恰好=%d 时 can_use=true" % [sid, cost])
		_expect(_skill_ids(SkillData.usable_skills(mp_unit)).has(String(sid)), "%s MP 足够时 usable_skills 含" % sid)

		# 武器耐久边界
		var no_weapon: Dictionary = _new_unit(CASTER_PROF[sid], &"player", &"bound_durability", Vector2i(2, 2))
		if not (no_weapon[&"skills"] as Array).has(sid):
			(no_weapon[&"skills"] as Array).append(sid)
		var slot := WeaponData.current_slot(no_weapon)
		_expect(slot >= 0, "%s 耐久夹具默认武器槽有效" % sid)
		if slot >= 0:
			(no_weapon[&"weaponBag"][slot] as Dictionary)["uses"] = 0
		_expect(not SkillSystem.can_use(no_weapon, sid), "%s 实际武器耐久 0 时 can_use=false" % sid)
		var no_weapon_mp := int(no_weapon.mp)
		var dummy_target: Dictionary = _new_unit(&"swordsman", &"enemy", &"no_weapon_target", Vector2i(4, 2))
		dummy_target.hp = 200
		var blocked: Dictionary = SkillSystem.execute(no_weapon, [dummy_target], sid, null)
		_expect(int(blocked.get(&"mp_cost", -1)) == 0, "%s 耐久 0 时 execute mp_cost=0" % sid)
		_expect(int(no_weapon.mp) == no_weapon_mp, "%s 耐久 0 时 execute 不扣 MP" % sid)
		_expect((blocked.get(&"hits", []) as Array).is_empty() and (blocked.get(&"healed", []) as Array).is_empty() and (blocked.get(&"buffed", []) as Array).is_empty(), "%s 耐久 0 时 execute 无效果落地" % sid)

		# 冷却边界
		var cd_unit: Dictionary = _new_unit(CASTER_PROF[sid], &"player", &"bound_cd", Vector2i(2, 2))
		if not (cd_unit[&"skills"] as Array).has(sid):
			(cd_unit[&"skills"] as Array).append(sid)
		(cd_unit[&"skillCooldowns"] as Dictionary)[sid] = 1
		_expect(not SkillSystem.can_use(cd_unit, sid), "%s 冷却=1 时 can_use=false" % sid)
		_expect(not _skill_ids(SkillData.usable_skills(cd_unit)).has(String(sid)), "%s 冷却中 usable_skills 不含" % sid)
		(cd_unit[&"skillCooldowns"] as Dictionary)[sid] = 0
		_expect(SkillSystem.can_use(cd_unit, sid), "%s 冷却归零后 can_use=true" % sid)


func _resolve_targets_for(sid: StringName, caster: Dictionary) -> Array:
	var sk: Dictionary = SkillData.get_skill(sid)
	var tt := StringName(sk[&"targetType"])
	if tt == &"self":
		return [caster]
	if tt == &"ally" or tt == &"aoe_ally":
		var ally: Dictionary = _new_unit(&"swordsman", caster[&"faction"], &"ally", Vector2i(1, 2))
		ally.hp = EquipmentData.capacity_hp(ally) - 10
		return [ally]
	var rmin := int((sk[&"range"] as Array)[0])
	var dist := maxi(1, rmin)
	var enemy: Dictionary = _new_unit(&"swordsman", &"enemy", &"enemy", caster[&"position"] + Vector2i(dist, 0))
	_deterministic_hit(caster, enemy)
	return [enemy]


# ------------------------------------------------------------
# 双方新单位完整回合：玩家施放 → 敌方阶段施放 → 回合推进/冷却/状态/标志
# ------------------------------------------------------------
func _check_full_round() -> void:
	var grid := _make_grid(7, 7)
	var p_mage: Dictionary = _new_unit(&"mage", &"player", &"p_mage", Vector2i.ZERO)
	var p_priest: Dictionary = _new_unit(&"priest", &"player", &"p_priest", Vector2i.ZERO)
	var p_sword: Dictionary = _new_unit(&"swordsman", &"player", &"p_sword", Vector2i.ZERO)
	var e_mage: Dictionary = _new_unit(&"mage", &"enemy", &"e_mage", Vector2i.ZERO)
	var e_sword: Dictionary = _new_unit(&"swordsman", &"enemy", &"e_sword", Vector2i.ZERO)
	grid.place_unit(p_mage, 2, 2)
	grid.place_unit(p_priest, 1, 2)
	grid.place_unit(p_sword, 3, 3)
	grid.place_unit(e_mage, 4, 2)
	grid.place_unit(e_sword, 4, 3)
	var all_units := [p_mage, p_priest, p_sword, e_mage, e_sword]
	for unit in all_units:
		unit[&"stats"][&"spd"] = 0
		unit[&"stats"][&"luk"] = 0
	for unit in [p_mage, e_mage, e_sword]:
		unit[&"stats"][&"skl"] = 100
	for unit in [p_priest, p_sword, e_mage, e_sword]:
		unit.hp = 200

	var blizzard_sk: Dictionary = SkillData.get_skill(&"blizzard")
	var haste_sk: Dictionary = SkillData.get_skill(&"haste")
	var fireball_sk: Dictionary = SkillData.get_skill(&"fireball")
	var smite_sk: Dictionary = SkillData.get_skill(&"smite")

	var tm := TurnManager.new(all_units)
	root.add_child(tm)
	tm.start_player_phase()
	_expect(tm.phase == &"player" and tm.turn_number == 1, "回合开始：玩家阶段第 1 回合")
	_expect(not p_mage.hasActed and not p_mage.hasMoved, "玩家新单位回合开始行动标志复位")

	# 玩家法师：范围技能（目标由真实网格推导）
	var b_targets: Array = SkillSystem.targets_for(p_mage, &"blizzard", grid, Vector2i(4, 2))
	_expect(_ids(b_targets) == ["e_mage", "e_sword"], "暴风雪目标 = 中心菱形内敌人，got=%s" % str(_ids(b_targets)))
	var pm_mp0 := int(p_mage.mp)
	var pm_uses0 := WeaponData.remaining(p_mage)
	var em_hp0 := int(e_mage.hp)
	var es_hp0 := int(e_sword.hp)
	BattleActionResolver.resolve_skill(p_mage, b_targets, &"blizzard", {}, grid)
	_expect(int(p_mage.mp) == pm_mp0 - int(blizzard_sk[&"mpCost"]), "玩家法师 MP 扣减 = 暴风雪消耗")
	_expect(WeaponData.remaining(p_mage) == pm_uses0 - 1, "玩家法师实际默认武器耐久 -1")
	_expect(int(p_mage[&"skillCooldowns"].get(&"blizzard", 0)) == int(blizzard_sk[&"cooldown"]), "玩家法师写入暴风雪冷却")
	_expect(int(e_mage.hp) < em_hp0 and int(e_sword.hp) < es_hp0, "暴风雪命中敌方双方新单位")
	_expect(p_mage.hasActed, "玩家法师行动后 hasActed")

	# 玩家牧师：友方 buff（目标由真实网格推导）
	var h_targets: Array = SkillSystem.targets_for(p_priest, &"haste", grid)
	_expect(_ids(h_targets) == ["p_mage"], "疾风目标 = 射程内友方，got=%s" % str(_ids(h_targets)))
	var pp_mp0 := int(p_priest.mp)
	var pp_uses0 := WeaponData.remaining(p_priest)
	var pm_spd0 := BuffSystem.effective_stat(p_mage, &"spd")
	BattleActionResolver.resolve_skill(p_priest, h_targets, &"haste", {}, grid)
	_expect(int(p_priest.mp) == pp_mp0 - int(haste_sk[&"mpCost"]), "玩家牧师 MP 扣减 = 疾风消耗")
	_expect(WeaponData.remaining(p_priest) == pp_uses0 - 1, "玩家牧师实际默认武器耐久 -1")
	_expect(int(p_priest[&"skillCooldowns"].get(&"haste", 0)) == int(haste_sk[&"cooldown"]), "玩家牧师写入疾风冷却")
	_expect(int(BuffSystem.effective_stat(p_mage, &"spd")) == pm_spd0 + int(haste_sk[&"buffValue"]), "疾风提升玩家法师实际速度")
	var haste_buff := _find_buff(p_mage, StringName(haste_sk[&"stat"]), String(haste_sk[&"name"]))
	_expect(not haste_buff.is_empty() and int(haste_buff.get("turns", 0)) == int(haste_sk[&"buffTurns"]), "疾风状态初始持续 %d 回合" % int(haste_sk[&"buffTurns"]))
	_expect(p_priest.hasActed, "玩家牧师行动后 hasActed")
	_expect(not p_sword.hasActed and not p_sword.hasMoved, "未行动的玩家新单位标志保持未行动")
	_expect(not e_mage.hasActed and not e_sword.hasActed, "玩家阶段敌方新单位尚未行动")

	# 玩家结束回合 → 敌方阶段
	tm.end_turn()
	_expect(tm.phase == &"enemy" and tm.turn_number == 1, "玩家结束回合 → 敌方阶段（仍第 1 回合）")
	_expect(not e_mage.hasActed and not e_mage.hasMoved and not e_sword.hasActed, "敌方新单位回合开始标志复位")
	_expect(p_mage.hasActed, "玩家已行动标志保留到敌方阶段")
	haste_buff = _find_buff(p_mage, StringName(haste_sk[&"stat"]), String(haste_sk[&"name"]))
	_expect(not haste_buff.is_empty() and int(haste_buff.get("turns", 0)) == int(haste_sk[&"buffTurns"]) - 1, "敌方阶段开始：疾风持续回合 -1")
	_expect(int(p_mage[&"skillCooldowns"].get(&"blizzard", 0)) == int(blizzard_sk[&"cooldown"]), "敌方阶段不递减玩家冷却")

	# 敌方法师：玩家牧师 -> 火球
	var em_mp0 := int(e_mage.mp)
	var em_uses0 := WeaponData.remaining(e_mage)
	var pp_hp0 := int(p_priest.hp)
	_expect(SkillSystem.can_use(e_mage, &"fireball"), "敌方法师新单位可用默认装备施放火球")
	BattleActionResolver.resolve_skill(e_mage, [p_priest], &"fireball", {}, grid)
	_expect(int(p_priest.hp) < pp_hp0, "敌方火球命中玩家新单位")
	_expect(int(e_mage.mp) == em_mp0 - int(fireball_sk[&"mpCost"]), "敌方法师 MP 扣减 = 火球消耗")
	_expect(WeaponData.remaining(e_mage) == em_uses0 - 1, "敌方法师实际默认武器耐久 -1")
	_expect(e_mage.hasActed and e_mage.hasMoved, "敌方法师行动后 hasActed/hasMoved")

	# 敌方剑士：玩家剑士 -> 重击
	var es_mp0 := int(e_sword.mp)
	var es_uses0 := WeaponData.remaining(e_sword)
	var ps_hp0 := int(p_sword.hp)
	BattleActionResolver.resolve_skill(e_sword, [p_sword], &"smite", {}, grid)
	_expect(int(p_sword.hp) < ps_hp0, "敌方重击命中玩家新单位")
	_expect(int(e_sword.mp) == es_mp0 - int(smite_sk[&"mpCost"]), "敌方剑士 MP 扣减 = 重击消耗")
	_expect(WeaponData.remaining(e_sword) == es_uses0 - 1, "敌方剑士实际默认武器耐久 -1")
	_expect(int(e_sword[&"skillCooldowns"].get(&"smite", 0)) == int(smite_sk[&"cooldown"]), "敌方剑士写入重击冷却")
	_expect(e_sword.hasActed and e_sword.hasMoved, "敌方剑士行动后 hasActed/hasMoved")

	# 敌方结束回合 → 玩家第 2 回合
	tm.end_turn()
	_expect(tm.phase == &"player" and tm.turn_number == 2, "敌方结束回合 → 玩家第 2 回合")
	_expect(not p_mage.hasActed and not p_mage.hasMoved and not p_priest.hasActed and not p_sword.hasActed, "玩家第 2 回合行动标志复位")
	_expect(e_sword.hasActed, "敌方行动标志保留到玩家阶段")
	_expect(int(p_mage[&"skillCooldowns"].get(&"blizzard", 0)) == int(blizzard_sk[&"cooldown"]) - 1, "玩家第 2 回合：暴风雪冷却 -1")
	_expect(int(p_priest[&"skillCooldowns"].get(&"haste", 0)) == int(haste_sk[&"cooldown"]) - 1, "玩家第 2 回合：疾风冷却 -1")
	_expect(int(e_sword[&"skillCooldowns"].get(&"smite", 0)) == int(smite_sk[&"cooldown"]), "玩家阶段不递减敌方冷却")
	var haste_expected := int(haste_sk[&"buffTurns"]) - 2
	haste_buff = _find_buff(p_mage, StringName(haste_sk[&"stat"]), String(haste_sk[&"name"]))
	if haste_expected > 0:
		_expect(not haste_buff.is_empty() and int(haste_buff.get("turns", 0)) == haste_expected, "玩家第 2 回合：疾风持续 %d 回合" % haste_expected)
	else:
		_expect(haste_buff.is_empty(), "玩家第 2 回合：疾风到期移除")
	_expect(not SkillSystem.can_use(p_mage, &"blizzard"), "暴风雪冷却中不可再次施放")

	# 玩家第 2 回合直接结束 → 敌方阶段：敌方冷却递减、疾风第 3 次 tick 到期
	tm.end_turn()
	_expect(tm.phase == &"enemy", "玩家第 2 回合结束 → 敌方阶段")
	_expect(int(e_sword[&"skillCooldowns"].get(&"smite", 0)) == 0, "敌方回合开始：重击冷却归零")
	_expect(_find_buff(p_mage, StringName(haste_sk[&"stat"]), String(haste_sk[&"name"])).is_empty(), "疾风持续回合结束并移除")

	# 敌方结束 → 玩家第 3 回合：玩家冷却归零，可再次施放
	tm.end_turn()
	_expect(tm.phase == &"player" and tm.turn_number == 3, "敌方结束回合 → 玩家第 3 回合")
	_expect(int(p_mage[&"skillCooldowns"].get(&"blizzard", 0)) == 0, "玩家第 3 回合：暴风雪冷却归零")
	_expect(SkillSystem.can_use(p_mage, &"blizzard"), "暴风雪冷却归零后可再次施放")
	_expect(int(p_priest[&"skillCooldowns"].get(&"haste", 0)) == int(haste_sk[&"cooldown"]) - 2, "玩家第 3 回合：疾风冷却继续递减")
	tm.free()


# ------------------------------------------------------------
# A/B：全部扩展技能逐项 preview 对 resolve_skill（含条件/命中附加状态）
# ------------------------------------------------------------
func _check_expanded_preview_parity() -> void:
	var label := _phase.to_upper()
	for sid in _skills:
		if SKILLS.has(sid):
			continue
		var sk: Dictionary = SkillData.get_skill(sid)
		var skill_type := StringName(sk[&"type"])
		var target_type := StringName(sk[&"targetType"])
		var caster: Dictionary = _new_unit(CASTER_PROF[sid], &"player", StringName("pv_%s" % String(sid)), Vector2i(2, 2))
		var target: Dictionary
		var targets: Array = []
		if target_type == &"ally" or target_type == &"aoe_ally":
			target = _new_unit(&"swordsman", &"player", &"pv_ally", Vector2i(1, 2))
			target.hp = maxi(1, int(EquipmentData.capacity_hp(target)) - 10)
			targets = [target]
		elif target_type == &"self":
			target = caster
			targets = [caster]
		else:
			var r: Array = sk[&"range"]
			var dist := maxi(1, int(r[0]))
			target = _new_unit(&"swordsman", &"enemy", &"pv_target", Vector2i(2 + dist, 2))
			_deterministic_hit(caster, target)
			target.hp = 999
			targets = [target]
			FacingRules.face_toward(caster, target[&"position"])
		var preview: Dictionary = SkillSystem.preview(caster, target, sid, null)
		if skill_type == &"heal":
			_expect(int(preview.get(&"hp_delta", 0)) > 0, "%s %s preview 治疗量 > 0" % [label, sid])
			var hp0 := int(target.hp)
			var res: Dictionary = BattleActionResolver.resolve_skill(caster, targets, sid, {}, null)
			var healed: Array = res.get(&"skill", {}).get(&"healed", [])
			_expect(healed.size() == 1, "%s %s resolve 治疗 1 个目标，实际 %d" % [label, sid, healed.size()])
			if healed.size() == 1:
				_expect(int(healed[0][&"hp_delta"]) == int(preview[&"hp_delta"]), "%s %s preview hp_delta=%d 对 resolve=%d" % [label, sid, int(preview[&"hp_delta"]), int(healed[0][&"hp_delta"])])
				_expect(int(target.hp) - hp0 == int(preview[&"hp_delta"]), "%s %s 目标实际回复 = preview hp_delta" % [label, sid])
			var heal_cond_raw: Variant = sk.get(&"condition", {})
			var heal_cond: Dictionary = heal_cond_raw if heal_cond_raw is Dictionary else {}
			if not heal_cond.is_empty():
				var heal_kind_raw: Variant = _get_value(heal_cond, "kind")
				_expect(heal_kind_raw != null and _has_condition(target, StringName(str(heal_kind_raw))), "%s %s 治疗后目标挂上条件 %s" % [label, sid, str(heal_kind_raw)])
		elif skill_type == &"buff" or skill_type == &"debuff":
			_check_buff_parity(caster, target, targets, sid)
		elif skill_type == &"damage" or skill_type == &"aoe":
			_expect(int(preview.get(&"hit", 0)) == 100, "%s %s 夹具命中率=100，实际 %d" % [label, sid, int(preview.get(&"hit", 0))])
			var hp0 := int(target.hp)
			var res: Dictionary = BattleActionResolver.resolve_skill(caster, targets, sid, {}, null)
			var hits: Array = res.get(&"skill", {}).get(&"hits", [])
			_expect(hits.size() == 1, "%s %s resolve 命中 1 个目标，实际 %d" % [label, sid, hits.size()])
			if hits.size() == 1:
				_expect(int(hits[0][&"hp_delta"]) == int(preview[&"hp_delta"]), "%s %s preview hp_delta=%d 对 resolve=%d" % [label, sid, int(preview[&"hp_delta"]), int(hits[0][&"hp_delta"])])
				_expect(int(target.hp) - hp0 == int(preview[&"hp_delta"]), "%s %s 目标实际 HP 变化 = preview hp_delta" % [label, sid])
			if int(target.hp) > 0:
				var cond_raw: Variant = sk.get(&"condition", {})
				var cond: Dictionary = cond_raw if cond_raw is Dictionary else {}
				if not cond.is_empty():
					var kind_raw: Variant = _get_value(cond, "kind")
					_expect(kind_raw != null and _has_condition(target, StringName(str(kind_raw))), "%s %s 命中后目标挂上条件 %s" % [label, sid, str(kind_raw)])
				var on_hit_raw: Variant = sk.get(&"onHit", {})
				var on_hit: Dictionary = on_hit_raw if on_hit_raw is Dictionary else {}
				var status_raw: Variant = _get_value(on_hit, "status")
				if status_raw is Dictionary:
					var status: Dictionary = status_raw
					var stat_raw: Variant = _get_value(status, "stat")
					_expect(stat_raw != null and not _find_buff(target, StringName(str(stat_raw)), String(sk[&"name"])).is_empty(), "%s %s 命中后目标持有 onHit 状态 %s" % [label, sid, str(stat_raw)])


func _get_value(d: Dictionary, key: String) -> Variant:
	if d.has(key):
		return d[key]
	var sn := StringName(key)
	if d.has(sn):
		return d[sn]
	return null


# ------------------------------------------------------------
# A：关键场景（计划 58–69 / 200–209）
# ------------------------------------------------------------
func _check_a_scenarios() -> void:
	_check_a_piercing_arrow()
	_check_a_piercing_thrust()
	_check_a_blood_cleave()
	_check_a_mass_heal()
	_check_a_staff_magic()
	_check_a_shield_bash()


func _check_a_piercing_arrow() -> void:
	# 射程 [2,3]：1 格禁、2/3 可、4 格排除。
	var grid := _make_grid(8, 5)
	var caster: Dictionary = _new_unit(&"archer", &"player", &"pa_caster", Vector2i.ZERO)
	var d1: Dictionary = _new_unit(&"swordsman", &"enemy", &"d1", Vector2i.ZERO)
	var d2: Dictionary = _new_unit(&"swordsman", &"enemy", &"d2", Vector2i.ZERO)
	var d3: Dictionary = _new_unit(&"swordsman", &"enemy", &"d3", Vector2i.ZERO)
	var d4: Dictionary = _new_unit(&"swordsman", &"enemy", &"d4", Vector2i.ZERO)
	grid.place_unit(caster, 2, 2)
	grid.place_unit(d1, 3, 2)
	grid.place_unit(d2, 4, 2)
	grid.place_unit(d3, 5, 2)
	grid.place_unit(d4, 6, 2)
	var got: Array = SkillSystem.targets_for(caster, &"piercing_arrow", grid)
	_expect(_ids(got) == ["d2", "d3"], "穿甲箭射程 [2,3]：1 格排除、2/3 可、4 格排除，got=%s" % str(_ids(got)))

	# 原防御：命中前预览/结算都按原 def；减防在命中后生效。
	var target: Dictionary = _new_unit(&"swordsman", &"enemy", &"pa_target", Vector2i(4, 2))
	_deterministic_hit(caster, target)
	target.hp = 999
	FacingRules.face_toward(caster, target[&"position"])
	var def_before := BuffSystem.effective_stat(target, &"def")
	var preview: Dictionary = SkillSystem.preview(caster, target, &"piercing_arrow", null)
	_expect(int(preview.get(&"hit", 0)) == 100, "穿甲箭夹具命中率=100，实际 %d" % int(preview.get(&"hit", 0)))
	_expect(_find_buff(target, &"def", "穿甲箭").is_empty(), "穿甲箭命中前目标无 def 减益")
	var hp_before := int(target.hp)
	var res: Dictionary = BattleActionResolver.resolve_skill(caster, [target], &"piercing_arrow", {}, null)
	var hits: Array = res.get(&"skill", {}).get(&"hits", [])
	_expect(hits.size() == 1, "穿甲箭命中 1 个目标，实际 %d" % hits.size())
	if hits.size() == 1:
		_expect(int(hits[0][&"hp_delta"]) == int(preview[&"hp_delta"]), "穿甲箭 preview hp_delta=%d 对 resolve=%d" % [int(preview[&"hp_delta"]), int(hits[0][&"hp_delta"])])
	_expect(int(target.hp) - hp_before == int(preview[&"hp_delta"]), "穿甲箭伤害按命中前原防御结算（实际 HP 变化 = preview）")
	var debuff := _find_buff(target, &"def", "穿甲箭")
	_expect(not debuff.is_empty(), "穿甲箭命中后写入 def 减益（label=穿甲箭）")
	if not debuff.is_empty():
		_expect(int(debuff.get("value", 0)) == -3, "穿甲箭 def 减益=-3，实际 %d" % int(debuff.get("value", 0)))
		_expect(int(debuff.get("turns", 0)) == 3, "穿甲箭 def 减益持续 3 回合，实际 %d" % int(debuff.get("turns", 0)))
	_expect(BuffSystem.effective_stat(target, &"def") == def_before - 3, "穿甲箭命中后有效 def=%d（原 %d -3）" % [BuffSystem.effective_stat(target, &"def"), def_before])


func _check_a_piercing_thrust() -> void:
	var grid := _make_grid(8, 7)
	var caster: Dictionary = _new_unit(&"lancer", &"player", &"pt_caster", Vector2i.ZERO)
	var e1: Dictionary = _new_unit(&"swordsman", &"enemy", &"e1", Vector2i.ZERO)
	var e2: Dictionary = _new_unit(&"swordsman", &"enemy", &"e2", Vector2i.ZERO)
	var off: Dictionary = _new_unit(&"swordsman", &"enemy", &"off", Vector2i.ZERO)
	grid.place_unit(caster, 3, 3)
	grid.place_unit(e1, 5, 3)
	grid.place_unit(e2, 6, 3)
	grid.place_unit(off, 5, 2)
	var center := Vector2i(4, 3)
	_expect(grid.unit_at(4, 3).is_empty(), "贯穿突刺中心 (4,3) 为空")
	var got: Array = SkillSystem.targets_for(caster, &"piercing_thrust", grid, center)
	_expect(_ids(got) == ["e1", "e2"], "贯穿突刺覆盖空中心且仅命中直线 e1/e2，got=%s" % str(_ids(got)))
	var options: Dictionary = SkillSystem.area_options(caster, &"piercing_thrust", grid)
	_expect(options.has(center), "贯穿突刺 area_options 含空中心")
	if options.has(center):
		_expect(_ids(options[center]) == ["e1", "e2"], "贯穿突刺 area_options[(4,3)] = e1/e2，got=%s" % str(_ids(options[center])))
	_deterministic_hit(caster, e1)
	_deterministic_hit(caster, e2)
	e1.hp = 999
	e2.hp = 999
	var hp1_0 := int(e1.hp)
	var hp2_0 := int(e2.hp)
	var off_hp0 := int(off.hp)
	var pos_before: Vector2i = caster[&"position"]
	var mp0 := int(caster.mp)
	var uses0 := WeaponData.remaining(caster)
	var res: Dictionary = BattleActionResolver.resolve_skill(caster, got, &"piercing_thrust", {}, grid)
	var hits: Array = res.get(&"skill", {}).get(&"hits", [])
	_expect(hits.size() == 2, "贯穿突刺命中 2 个目标，实际 %d" % hits.size())
	_expect(int(e1.hp) < hp1_0 and int(e2.hp) < hp2_0, "贯穿突刺两个直线目标均受伤")
	_expect(int(off.hp) == off_hp0, "贯穿突刺偏离直线目标不受影响")
	_expect(caster[&"position"] == pos_before, "贯穿突刺施放不移动施法者")
	var sk: Dictionary = SkillData.get_skill(&"piercing_thrust")
	_expect(int(caster.mp) == mp0 - int(sk[&"mpCost"]), "贯穿突刺 MP 扣减 = %d" % int(sk[&"mpCost"]))
	_expect(WeaponData.remaining(caster) == uses0 - 1, "贯穿突刺实际武器耐久 -1")
	_expect(int(caster[&"skillCooldowns"].get(&"piercing_thrust", 0)) == int(sk[&"cooldown"]), "贯穿突刺写入冷却 %d" % int(sk[&"cooldown"]))


func _check_a_blood_cleave() -> void:
	# caster 缺失 5 HP：吸血按缺失 HP 封顶为 5。
	var caster: Dictionary = _new_unit(&"berserker", &"player", &"bc_caster", Vector2i(2, 2))
	var target: Dictionary = _new_unit(&"swordsman", &"enemy", &"bc_target", Vector2i(3, 2))
	_deterministic_hit(caster, target)
	target.hp = 999
	caster.stats[&"str"] = 100
	target.stats[&"def"] = 0
	var cap := int(EquipmentData.capacity_hp(caster))
	_expect(cap > 5, "嗜血斩夹具 HP 上限 > 5（%d）" % cap)
	caster.hp = cap - 5
	FacingRules.face_toward(caster, target[&"position"])
	var preview: Dictionary = SkillSystem.preview(caster, target, &"blood_cleave", null)
	_expect(int(preview.get(&"drain", -1)) == 5, "嗜血斩缺失 5 HP 时 preview drain=5，实际 %d" % int(preview.get(&"drain", -1)))
	var hp_before := int(caster.hp)
	var res: Dictionary = BattleActionResolver.resolve_skill(caster, [target], &"blood_cleave", {}, null)
	var hits: Array = res.get(&"skill", {}).get(&"hits", [])
	_expect(hits.size() == 1, "嗜血斩命中 1 个目标，实际 %d" % hits.size())
	if hits.size() == 1:
		_expect(int(hits[0][&"hp_delta"]) == int(preview[&"hp_delta"]), "嗜血斩 preview hp_delta 对 resolve")
	_expect(int(caster.hp) == cap, "嗜血斩吸血不超过自身上限（%d）" % cap)
	_expect(int(caster.hp) - hp_before == 5, "嗜血斩吸血量 = 缺失量 5")

	# 目标仅剩 3 HP：实际损失 3，drain=floor(3*40%)=1。
	var caster2: Dictionary = _new_unit(&"berserker", &"player", &"bc_caster2", Vector2i(2, 2))
	var target2: Dictionary = _new_unit(&"swordsman", &"enemy", &"bc_target2", Vector2i(3, 2))
	_deterministic_hit(caster2, target2)
	caster2.stats[&"str"] = 100
	target2.stats[&"def"] = 0
	target2.hp = 3
	caster2.hp = 1
	FacingRules.face_toward(caster2, target2[&"position"])
	var preview2: Dictionary = SkillSystem.preview(caster2, target2, &"blood_cleave", null)
	_expect(int(preview2.get(&"drain", -1)) == 1, "嗜血斩目标仅剩 3 HP 时 preview drain=1，实际 %d" % int(preview2.get(&"drain", -1)))
	var res2: Dictionary = BattleActionResolver.resolve_skill(caster2, [target2], &"blood_cleave", {}, null)
	var hits2: Array = res2.get(&"skill", {}).get(&"hits", [])
	_expect(hits2.size() == 1, "嗜血斩低血目标命中 1 个")
	if hits2.size() == 1:
		_expect(bool(hits2[0].get(&"died", false)), "嗜血斩击杀仅剩 3 HP 的目标")
	_expect(int(target2.hp) == 0, "嗜血斩低血目标 HP 归零")
	_expect(int(caster2.hp) == 2, "嗜血斩按实际损失 3 吸血 1：caster 1→2，实际 %d" % int(caster2.hp))


func _check_a_mass_heal() -> void:
	var grid := _make_grid(7, 7)
	var caster: Dictionary = _new_unit(&"priest", &"player", &"mh_caster", Vector2i.ZERO)
	var w1: Dictionary = _new_unit(&"swordsman", &"player", &"w1", Vector2i.ZERO)
	var w2: Dictionary = _new_unit(&"archer", &"player", &"w2", Vector2i.ZERO)
	var full: Dictionary = _new_unit(&"swordsman", &"player", &"full", Vector2i.ZERO)
	var enemy: Dictionary = _new_unit(&"swordsman", &"enemy", &"enemy", Vector2i.ZERO)
	grid.place_unit(caster, 3, 3)
	grid.place_unit(w1, 5, 3)
	grid.place_unit(w2, 4, 2)
	grid.place_unit(full, 4, 4)
	grid.place_unit(enemy, 4, 3)
	w1.hp = maxi(1, int(EquipmentData.capacity_hp(w1)) - 8)
	w2.hp = maxi(1, int(EquipmentData.capacity_hp(w2)) - 20)
	full.hp = EquipmentData.capacity_hp(full)
	caster.hp = EquipmentData.capacity_hp(caster)
	var center := Vector2i(4, 3)
	var got: Array = SkillSystem.targets_for(caster, &"mass_heal", grid, center)
	_expect(_ids(got) == ["w1", "w2"], "群体治愈只包含范围内伤者 w1/w2，got=%s" % str(_ids(got)))
	_expect(not _ids(got).has("full") and not _ids(got).has("enemy"), "群体治愈排除满血友方与敌人")

	var pv1: Dictionary = SkillSystem.preview(caster, w1, &"mass_heal", null)
	var pv2: Dictionary = SkillSystem.preview(caster, w2, &"mass_heal", null)
	var hp1_0 := int(w1.hp)
	var hp2_0 := int(w2.hp)
	var full_hp0 := int(full.hp)
	var enemy_hp0 := int(enemy.hp)
	var mp0 := int(caster.mp)
	var uses0 := WeaponData.remaining(caster)
	var sk: Dictionary = SkillData.get_skill(&"mass_heal")
	var res: Dictionary = BattleActionResolver.resolve_skill(caster, got, &"mass_heal", {}, grid)
	var skill_res: Dictionary = res.get(&"skill", {})
	var healed: Array = skill_res.get(&"healed", [])
	_expect(healed.size() == 2, "群体治愈一次结算治疗 2 人，实际 %d" % healed.size())
	if healed.size() == 2:
		var deltas: Array = [int(healed[0].get(&"hp_delta", 0)), int(healed[1].get(&"hp_delta", 0))]
		deltas.sort()
		var expected_deltas: Array = [int(pv1[&"hp_delta"]), int(pv2[&"hp_delta"])]
		expected_deltas.sort()
		_expect(deltas == expected_deltas, "群体治愈各目标 heal 与 preview 一致，deltas=%s expected=%s" % [str(deltas), str(expected_deltas)])
	_expect(int(w1.hp) - hp1_0 == int(pv1[&"hp_delta"]), "群体治愈 w1 实际回复 = preview")
	_expect(int(w2.hp) - hp2_0 == int(pv2[&"hp_delta"]), "群体治愈 w2 实际回复 = preview")
	_expect(int(full.hp) == full_hp0 and int(enemy.hp) == enemy_hp0, "群体治愈不改变满血友方与敌人 HP")
	_expect(int(caster.mp) == mp0 - int(sk[&"mpCost"]), "群体治愈 MP 只扣一次 %d" % int(sk[&"mpCost"]))
	_expect(WeaponData.remaining(caster) == uses0 - 1, "群体治愈武器耐久只扣一次")
	_expect(int(caster[&"skillCooldowns"].get(&"mass_heal", 0)) == int(sk[&"cooldown"]), "群体治愈冷却置 %d" % int(sk[&"cooldown"]))
	_expect((skill_res.get(&"hits", []) as Array).is_empty(), "群体治愈不产生 hits")

	# 全满时无目标，取消/空目标不扣费。
	w1.hp = EquipmentData.capacity_hp(w1)
	w2.hp = EquipmentData.capacity_hp(w2)
	var none_targets: Array = SkillSystem.targets_for(caster, &"mass_heal", grid, center)
	_expect(none_targets.is_empty(), "群体治愈全满时无可选目标，got=%s" % str(_ids(none_targets)))
	var mp_after := int(caster.mp)
	var uses_after := WeaponData.remaining(caster)
	var cd_after := int(caster[&"skillCooldowns"].get(&"mass_heal", 0))
	var empty_res: Dictionary = SkillSystem.execute(caster, [], &"mass_heal", grid)
	_expect(int(empty_res.get(&"mp_cost", -1)) == 0, "群体治愈空目标 execute mp_cost=0")
	_expect(int(caster.mp) == mp_after and WeaponData.remaining(caster) == uses_after and int(caster[&"skillCooldowns"].get(&"mass_heal", 0)) == cd_after, "群体治愈空目标不扣 MP/耐久/冷却")


func _check_a_staff_magic() -> void:
	var priest: Dictionary = _new_unit(&"priest", &"player", &"staff_priest", Vector2i(2, 2))
	var weapon: Dictionary = WeaponData.unit_weapon(priest)
	var wtype := str(_get_value(weapon, "type"))
	_expect(wtype == "staff", "牧师实际默认武器类型=staff，实际 %s" % wtype)
	for sid in [&"fireball", &"blizzard", &"flame_meteor", &"soul_drain"]:
		_expect(not BattleUiUnitMenu._matches_weapon(sid, weapon), "法杖不匹配伤害魔法 %s" % sid)
		_expect(BattleUiUnitMenu.weapon_options(priest, sid).is_empty(), "法杖不在伤害魔法 %s 的 weapon_options 中" % sid)
	for sid in [&"heal", &"haste", &"mass_heal"]:
		_expect(BattleUiUnitMenu._matches_weapon(sid, weapon), "法杖匹配辅助技能 %s" % sid)
		_expect(BattleUiUnitMenu.weapon_options(priest, sid).has(WeaponData.current_slot(priest)), "法杖出现在辅助技能 %s 的 weapon_options 中" % sid)


func _check_a_shield_bash() -> void:
	# 目标前方 (4,2) 是墙：knockback 被阻挡；眩晕在下一个敌方阶段阻塞行动。
	var grid := _make_grid(6, 5, [Vector2i(4, 2)])
	var knight: Dictionary = _new_unit(&"knight", &"player", &"sb_knight", Vector2i(2, 2))
	var target: Dictionary = _new_unit(&"swordsman", &"enemy", &"sb_target", Vector2i(3, 2))
	grid.place_unit(knight, 2, 2)
	grid.place_unit(target, 3, 2)
	_deterministic_hit(knight, target)
	target.hp = 999
	FacingRules.face_toward(knight, target[&"position"])
	var pos_before: Vector2i = target[&"position"]
	var hp_before := int(target.hp)
	var res: Dictionary = BattleActionResolver.resolve_skill(knight, [target], &"shield_bash", {}, grid)
	var hits: Array = res.get(&"skill", {}).get(&"hits", [])
	_expect(hits.size() == 1, "盾击命中 1 个目标，实际 %d" % hits.size())
	_expect(int(target.hp) < hp_before, "盾击造成伤害")
	_expect(target[&"position"] == pos_before, "盾击被墙阻挡：目标位置不变")
	_expect(grid.unit_at(pos_before.x, pos_before.y).get(&"id", "") == target[&"id"], "盾击后目标仍在原格")
	_expect(_has_condition(target, &"stun"), "盾击命中后目标带眩晕条件")

	var tm := TurnManager.new([knight, target])
	root.add_child(tm)
	tm.start_player_phase()
	_expect(tm.phase == &"player" and tm.turn_number == 1, "盾击测试：玩家阶段第 1 回合")
	tm.end_turn()
	_expect(tm.phase == &"enemy", "盾击测试：玩家结束→敌方阶段")
	_expect(target[&"hasActed"] and target[&"hasMoved"], "盾击眩晕：敌方阶段目标 hasActed/hasMoved=true（跳过行动）")
	_expect(_has_condition(target, &"stun"), "盾击眩晕：敌方阶段仍带眩晕")
	tm.end_turn()
	_expect(tm.phase == &"player" and tm.turn_number == 2, "盾击测试：敌方结束→玩家第 2 回合")
	_expect(not _has_condition(target, &"stun"), "盾击眩晕在敌方阶段结束后移除")
	tm.end_turn()
	_expect(tm.phase == &"enemy" and tm.turn_number == 2, "盾击测试：玩家结束→敌方第 2 回合")
	_expect(not target[&"hasActed"] and not target[&"hasMoved"], "盾击眩晕消失后敌方第 2 回合目标标志复位可行动")
	tm.free()


# ------------------------------------------------------------
# A：新建双方新单位完整回合（穿甲箭 + 盾击 + 原防御减益 + 眩晕跳过 + 冷却）
# ------------------------------------------------------------
func _check_a_full_round() -> void:
	var grid := _make_grid(7, 7, [Vector2i(4, 2)])
	var p_archer: Dictionary = _new_unit(&"archer", &"player", &"p_archer", Vector2i(1, 1))
	var p_knight: Dictionary = _new_unit(&"knight", &"player", &"p_knight", Vector2i(2, 2))
	var e_archer: Dictionary = _new_unit(&"archer", &"enemy", &"e_archer", Vector2i(4, 1))
	var e_knight: Dictionary = _new_unit(&"knight", &"enemy", &"e_knight", Vector2i(3, 2))
	grid.place_unit(p_archer, 1, 1)
	grid.place_unit(p_knight, 2, 2)
	grid.place_unit(e_archer, 4, 1)
	grid.place_unit(e_knight, 3, 2)
	var all_units := [p_archer, p_knight, e_archer, e_knight]
	for unit in all_units:
		unit[&"stats"][&"spd"] = 0
		unit[&"stats"][&"luk"] = 0
		unit[&"stats"][&"skl"] = 100
		unit[&"stats"][&"def"] = 0
		unit[&"stats"][&"res"] = 0
		unit.hp = 9999
	var pa_sk: Dictionary = SkillData.get_skill(&"piercing_arrow")
	var sb_sk: Dictionary = SkillData.get_skill(&"shield_bash")
	_expect(_ids(SkillSystem.targets_for(p_archer, &"piercing_arrow", grid)).has("e_archer"), "A 回合：穿甲箭 3 格 e_archer 为合法目标")
	_expect(_ids(SkillSystem.targets_for(p_knight, &"shield_bash", grid)).has("e_knight"), "A 回合：盾击 1 格 e_knight 为合法目标")

	var tm := TurnManager.new(all_units)
	root.add_child(tm)
	tm.start_player_phase()
	_expect(tm.phase == &"player" and tm.turn_number == 1, "A 回合开始：玩家阶段第 1 回合")

	# 玩家弓手：穿甲箭
	var pa_mp0 := int(p_archer.mp)
	var pa_uses0 := WeaponData.remaining(p_archer)
	var ea_hp0 := int(e_archer.hp)
	BattleActionResolver.resolve_skill(p_archer, [e_archer], &"piercing_arrow", {}, grid)
	_expect(int(e_archer.hp) < ea_hp0, "A 玩家弓手穿甲箭命中 e_archer")
	_expect(int(p_archer.mp) == pa_mp0 - int(pa_sk[&"mpCost"]), "A 玩家弓手 MP 扣减 = 穿甲箭消耗")
	_expect(WeaponData.remaining(p_archer) == pa_uses0 - 1, "A 玩家弓手实际武器耐久 -1")
	_expect(int(p_archer[&"skillCooldowns"].get(&"piercing_arrow", 0)) == int(pa_sk[&"cooldown"]), "A 玩家弓手写入穿甲箭冷却")
	_expect(not _find_buff(e_archer, &"def", "穿甲箭").is_empty(), "A 玩家穿甲箭写入 e_archer def 减益")
	_expect(p_archer.hasActed, "A 玩家弓手行动后 hasActed")

	# 玩家骑士：盾击（墙阻挡 + 眩晕）
	var sb_mp0 := int(p_knight.mp)
	var sb_uses0 := WeaponData.remaining(p_knight)
	var ek_hp0 := int(e_knight.hp)
	var ek_pos0: Vector2i = e_knight[&"position"]
	BattleActionResolver.resolve_skill(p_knight, [e_knight], &"shield_bash", {}, grid)
	_expect(int(e_knight.hp) < ek_hp0, "A 玩家骑士盾击命中 e_knight")
	_expect(e_knight[&"position"] == ek_pos0, "A 回合：盾击被墙 (4,2) 阻挡，e_knight 位置不变")
	_expect(_has_condition(e_knight, &"stun"), "A 回合：盾击眩晕 e_knight")
	_expect(int(p_knight.mp) == sb_mp0 - int(sb_sk[&"mpCost"]), "A 玩家骑士 MP 扣减 = 盾击消耗")
	_expect(WeaponData.remaining(p_knight) == sb_uses0 - 1, "A 玩家骑士实际武器耐久 -1")
	_expect(int(p_knight[&"skillCooldowns"].get(&"shield_bash", 0)) == int(sb_sk[&"cooldown"]), "A 玩家骑士写入盾击冷却")
	_expect(p_knight.hasActed, "A 玩家骑士行动后 hasActed")

	# 玩家结束 → 敌方阶段：e_knight 眩晕跳过，e_archer 行动
	tm.end_turn()
	_expect(tm.phase == &"enemy" and tm.turn_number == 1, "A 回合：玩家结束→敌方阶段第 1 回合")
	_expect(e_knight[&"hasActed"] and e_knight[&"hasMoved"], "A 回合：e_knight 因眩晕跳过敌方行动")
	_expect(not e_archer[&"hasActed"] and not e_archer[&"hasMoved"], "A 回合：敌方阶段开始 e_archer 未行动")
	var ea_mp0 := int(e_archer.mp)
	var ea_uses0 := WeaponData.remaining(e_archer)
	var pk_hp0 := int(p_knight.hp)
	BattleActionResolver.resolve_skill(e_archer, [p_knight], &"piercing_arrow", {}, grid)
	_expect(int(p_knight.hp) < pk_hp0, "A 敌方弓手穿甲箭命中 p_knight")
	_expect(int(e_archer.mp) == ea_mp0 - int(pa_sk[&"mpCost"]), "A 敌方弓手 MP 扣减 = 穿甲箭消耗")
	_expect(WeaponData.remaining(e_archer) == ea_uses0 - 1, "A 敌方弓手实际武器耐久 -1")
	_expect(int(e_archer[&"skillCooldowns"].get(&"piercing_arrow", 0)) == int(pa_sk[&"cooldown"]), "A 敌方弓手写入穿甲箭冷却")
	_expect(not _find_buff(p_knight, &"def", "穿甲箭").is_empty(), "A 敌方穿甲箭写入 p_knight def 减益")
	_expect(e_archer[&"hasActed"] and e_archer[&"hasMoved"], "A 敌方弓手行动后 hasActed/hasMoved")
	_expect(tm.all_enemy_acted(), "A 回合：敌方阶段全部存活敌方已行动（含被眩晕者）")

	# 敌方结束 → 玩家第 2 回合：冷却/眩晕按阵营推进
	tm.end_turn()
	_expect(tm.phase == &"player" and tm.turn_number == 2, "A 回合：敌方结束→玩家第 2 回合")
	_expect(not p_archer[&"hasActed"] and not p_knight[&"hasActed"], "A 回合：玩家第 2 回合行动标志复位")
	_expect(not _has_condition(e_knight, &"stun"), "A 回合：e_knight 眩晕在敌方阶段结束后移除")
	_expect(int(p_archer[&"skillCooldowns"].get(&"piercing_arrow", 0)) == int(pa_sk[&"cooldown"]) - 1, "A 回合：玩家第 2 回合穿甲箭冷却 -1")
	_expect(int(p_knight[&"skillCooldowns"].get(&"shield_bash", 0)) == int(sb_sk[&"cooldown"]) - 1, "A 回合：玩家第 2 回合盾击冷却 -1")
	_expect(int(e_archer[&"skillCooldowns"].get(&"piercing_arrow", 0)) == int(pa_sk[&"cooldown"]), "A 回合：玩家阶段不递减敌方弓手冷却")

	# 玩家结束 → 敌方第 2 回合：e_knight 可行动，e_archer 冷却递减
	tm.end_turn()
	_expect(tm.phase == &"enemy" and tm.turn_number == 2, "A 回合：玩家结束→敌方第 2 回合")
	_expect(not e_knight[&"hasActed"] and not e_knight[&"hasMoved"], "A 回合：眩晕消失后 e_knight 敌方第 2 回合标志复位可行动")
	_expect(int(e_archer[&"skillCooldowns"].get(&"piercing_arrow", 0)) == int(pa_sk[&"cooldown"]) - 1, "A 回合：敌方第 2 回合穿甲箭冷却 -1")
	tm.free()


# ------------------------------------------------------------
# B：关键场景（计划 75–88 / 143–147 / 202–204）
# ------------------------------------------------------------
func _check_b_scenarios() -> void:
	_check_b_whirlwind()
	_check_b_cone_rectangle()
	_check_b_knockback_occupancy()
	_check_b_filters_and_silence()
	_check_b_poison_and_regen()
	_check_b_full_round()


func _find_condition_buff(unit: Dictionary, kind: StringName) -> Dictionary:
	for buff in unit.get(&"buffs", []):
		if StringName(str(buff.get("stat", ""))) == kind and int(buff.get("turns", 0)) > 0:
			return buff
	return {}


func _check_b_whirlwind() -> void:
	var grid := _make_grid(5, 5)
	var caster: Dictionary = _new_unit(&"swordsman", &"player", &"whirl_caster", Vector2i.ZERO)
	var n: Dictionary = _new_unit(&"swordsman", &"enemy", &"whirl_n", Vector2i.ZERO)
	var s: Dictionary = _new_unit(&"swordsman", &"enemy", &"whirl_s", Vector2i.ZERO)
	var w: Dictionary = _new_unit(&"swordsman", &"enemy", &"whirl_w", Vector2i.ZERO)
	var e: Dictionary = _new_unit(&"swordsman", &"enemy", &"whirl_e", Vector2i.ZERO)
	grid.place_unit(caster, 2, 2)
	grid.place_unit(n, 2, 1)
	grid.place_unit(s, 2, 3)
	grid.place_unit(w, 1, 2)
	grid.place_unit(e, 3, 2)
	var got: Array = SkillSystem.targets_for(caster, &"whirlwind_slash", grid, Vector2i(2, 2))
	_expect(_ids(got) == ["whirl_e", "whirl_n", "whirl_s", "whirl_w"], "旋风斩以自己为中心命中四邻敌军，got=%s" % str(_ids(got)))
	var no_center: Array = SkillSystem.targets_for(caster, &"whirlwind_slash", grid)
	_expect(no_center.is_empty(), "旋风斩未选中心时不选目标，got=%s" % str(_ids(no_center)))
	var options: Dictionary = SkillSystem.area_options(caster, &"whirlwind_slash", grid)
	_expect(options.size() == 1 and options.has(Vector2i(2, 2)), "旋风斩选格只有施法者所在格，keys=%s" % str(options.keys()))
	if options.has(Vector2i(2, 2)):
		_expect(_ids(options[Vector2i(2, 2)]) == ["whirl_e", "whirl_n", "whirl_s", "whirl_w"], "旋风斩 area_options[(2,2)] 含四邻敌军")
	var sk: Dictionary = SkillData.get_skill(&"whirlwind_slash")
	_expect((sk[&"range"] as Array) == [0, 0], "旋风斩投影 range=[0,0]，实际 %s" % str(sk[&"range"]))
	_expect(SkillSystem.can_use(caster, &"whirlwind_slash"), "旋风斩默认新单位 MP/冷却/武器就绪")

	# 四邻无敌人（只有邻格友军）时无合法目标，供菜单禁用。
	var empty_grid := _make_grid(5, 5)
	var caster2: Dictionary = _new_unit(&"swordsman", &"player", &"whirl_caster2", Vector2i.ZERO)
	var ally: Dictionary = _new_unit(&"swordsman", &"player", &"whirl_ally", Vector2i.ZERO)
	empty_grid.place_unit(caster2, 2, 2)
	empty_grid.place_unit(ally, 3, 2)
	var empty_options: Dictionary = SkillSystem.area_options(caster2, &"whirlwind_slash", empty_grid)
	_expect(empty_options.size() == 1 and empty_options.has(Vector2i(2, 2)), "旋风斩无敌人时选格仍仅施法者所在格")
	if empty_options.has(Vector2i(2, 2)):
		_expect((empty_options[Vector2i(2, 2)] as Array).is_empty(), "四邻无敌人时旋风斩目标为空（菜单禁用）")
	_expect(SkillSystem.targets_for(caster2, &"whirlwind_slash", empty_grid, Vector2i(2, 2)).is_empty(), "四邻仅友军时旋风斩不选目标")


func _check_b_cone_rectangle() -> void:
	# 裂地斩 cone 1：方向由 caster→center 主轴决定；空中心仍覆盖远端三格；排除扇形外与友军。
	var cone_grid := _make_grid(7, 5)
	var cone_caster: Dictionary = _new_unit(&"berserker", &"player", &"cone_caster", Vector2i.ZERO)
	cone_grid.place_unit(cone_caster, 3, 3)
	var cone_center := Vector2i(4, 3)
	_expect(cone_grid.unit_at(cone_center.x, cone_center.y).is_empty(), "裂地斩中心 (4,3) 为空")
	var ce1: Dictionary = _new_unit(&"swordsman", &"enemy", &"cone_e1", Vector2i.ZERO)
	var ce2: Dictionary = _new_unit(&"swordsman", &"enemy", &"cone_e2", Vector2i.ZERO)
	var ce3: Dictionary = _new_unit(&"swordsman", &"enemy", &"cone_e3", Vector2i.ZERO)
	var coff1: Dictionary = _new_unit(&"swordsman", &"enemy", &"cone_off1", Vector2i.ZERO)
	var coff2: Dictionary = _new_unit(&"swordsman", &"enemy", &"cone_off2", Vector2i.ZERO)
	var ca1: Dictionary = _new_unit(&"swordsman", &"player", &"cone_ally", Vector2i.ZERO)
	cone_grid.place_unit(ce1, 5, 2)
	cone_grid.place_unit(ce2, 5, 3)
	cone_grid.place_unit(ce3, 5, 4)
	cone_grid.place_unit(coff1, 4, 2)
	cone_grid.place_unit(coff2, 6, 3)
	cone_grid.place_unit(ca1, 5, 1)
	var cone_got: Array = SkillSystem.targets_for(cone_caster, &"earth_cleave", cone_grid, cone_center)
	_expect(_ids(cone_got) == ["cone_e1", "cone_e2", "cone_e3"], "裂地斩 cone1 空中心覆盖远端三格且排除扇形外/友军，got=%s" % str(_ids(cone_got)))

	# 扇形贴近地图下边缘：出界格被裁切，不选入任何目标。
	var cone_edge := _make_grid(7, 5)
	var cone_caster2: Dictionary = _new_unit(&"berserker", &"player", &"cone_caster2", Vector2i.ZERO)
	cone_edge.place_unit(cone_caster2, 3, 4)
	_expect(cone_edge.unit_at(4, 4).is_empty(), "扇形边缘测试中心 (4,4) 为空")
	var cee1: Dictionary = _new_unit(&"swordsman", &"enemy", &"cone_edge1", Vector2i.ZERO)
	var cee2: Dictionary = _new_unit(&"swordsman", &"enemy", &"cone_edge2", Vector2i.ZERO)
	cone_edge.place_unit(cee1, 5, 3)
	cone_edge.place_unit(cee2, 5, 4)
	var cone_edge_got: Array = SkillSystem.targets_for(cone_caster2, &"earth_cleave", cone_edge, Vector2i(4, 4))
	_expect(_ids(cone_edge_got) == ["cone_edge1", "cone_edge2"], "扇形贴下边缘裁切 y=5 出界格，got=%s" % str(_ids(cone_edge_got)))

	# 羽翼横扫 rectangle 1：两列各三格，空中心仍覆盖；排除矩形外与友军。
	var rect_grid := _make_grid(7, 5)
	var rect_caster: Dictionary = _new_unit(&"pegasusKnight", &"player", &"rect_caster", Vector2i.ZERO)
	rect_grid.place_unit(rect_caster, 3, 3)
	var rect_center := Vector2i(4, 3)
	_expect(rect_grid.unit_at(rect_center.x, rect_center.y).is_empty(), "羽翼横扫中心 (4,3) 为空")
	var rect_cells := [Vector2i(4, 2), Vector2i(4, 4), Vector2i(5, 2), Vector2i(5, 3), Vector2i(5, 4)]
	var rect_expected: Array = []
	for i in rect_cells.size():
		var rid := StringName("rect_e%d" % i)
		var ru: Dictionary = _new_unit(&"swordsman", &"enemy", rid, Vector2i.ZERO)
		rect_grid.place_unit(ru, rect_cells[i].x, rect_cells[i].y)
		rect_expected.append(String(rid))
	rect_expected.sort()
	var roff1: Dictionary = _new_unit(&"swordsman", &"enemy", &"rect_off1", Vector2i.ZERO)
	var roff2: Dictionary = _new_unit(&"swordsman", &"enemy", &"rect_off2", Vector2i.ZERO)
	var rally: Dictionary = _new_unit(&"swordsman", &"player", &"rect_ally", Vector2i.ZERO)
	rect_grid.place_unit(roff1, 4, 1)
	rect_grid.place_unit(roff2, 6, 3)
	rect_grid.place_unit(rally, 5, 1)
	var rect_got: Array = SkillSystem.targets_for(rect_caster, &"wing_sweep", rect_grid, rect_center)
	_expect(_ids(rect_got) == rect_expected, "羽翼横扫 rectangle1 空中心覆盖两列各三格且排除外部/友军，got=%s expected=%s" % [str(_ids(rect_got)), str(rect_expected)])

	# 矩形贴近地图下边缘：最后一行出界被裁切。
	var rect_edge := _make_grid(7, 5)
	var rect_caster2: Dictionary = _new_unit(&"pegasusKnight", &"player", &"rect_caster2", Vector2i.ZERO)
	rect_edge.place_unit(rect_caster2, 3, 4)
	_expect(rect_edge.unit_at(4, 4).is_empty(), "矩形边缘测试中心 (4,4) 为空")
	var ree1: Dictionary = _new_unit(&"swordsman", &"enemy", &"rect_edge1", Vector2i.ZERO)
	var ree2: Dictionary = _new_unit(&"swordsman", &"enemy", &"rect_edge2", Vector2i.ZERO)
	var ree3: Dictionary = _new_unit(&"swordsman", &"enemy", &"rect_edge3", Vector2i.ZERO)
	var reoff: Dictionary = _new_unit(&"swordsman", &"enemy", &"rect_edge_off", Vector2i.ZERO)
	rect_edge.place_unit(ree1, 4, 3)
	rect_edge.place_unit(ree2, 5, 3)
	rect_edge.place_unit(ree3, 5, 4)
	rect_edge.place_unit(reoff, 4, 2)
	var rect_edge_got: Array = SkillSystem.targets_for(rect_caster2, &"wing_sweep", rect_edge, Vector2i(4, 4))
	_expect(_ids(rect_edge_got) == ["rect_edge1", "rect_edge2", "rect_edge3"], "矩形贴下边缘裁切 y=5 出界格，got=%s" % str(_ids(rect_edge_got)))


func _check_b_knockback_occupancy() -> void:
	# 横扫千军：目标背后被占位时击退被阻挡，不叠格。
	var grid := _make_grid(7, 5)
	var caster: Dictionary = _new_unit(&"lancer", &"player", &"kb_caster", Vector2i.ZERO)
	var target: Dictionary = _new_unit(&"swordsman", &"enemy", &"kb_target", Vector2i.ZERO)
	var blocker: Dictionary = _new_unit(&"swordsman", &"enemy", &"kb_blocker", Vector2i.ZERO)
	grid.place_unit(caster, 3, 3)
	grid.place_unit(target, 4, 3)
	grid.place_unit(blocker, 5, 3)
	_deterministic_hit(caster, target)
	target.hp = 999
	target.stats[&"def"] = 0
	caster.stats[&"str"] = 50
	FacingRules.face_toward(caster, target[&"position"])
	var hp_before := int(target.hp)
	var res: Dictionary = BattleActionResolver.resolve_skill(caster, [target], &"spear_sweep", {}, grid)
	var hits: Array = res.get(&"skill", {}).get("hits", [])
	_expect(hits.size() == 1, "横扫千军命中 1 个目标，实际 %d" % hits.size())
	_expect(int(target.hp) < hp_before, "横扫千军造成伤害")
	_expect(target[&"position"] == Vector2i(4, 3), "横扫千军背后有占位：目标不被击退")
	_expect(blocker[&"position"] == Vector2i(5, 3), "横扫千军阻挡者位置不变")
	_expect(grid.unit_at(5, 3).get(&"id", "") == blocker[&"id"], "横扫千军阻挡格仍为 blocker")
	if hits.size() == 1:
		var on_hit_raw: Variant = hits[0].get(&"onHit", {})
		var on_hit: Dictionary = on_hit_raw if on_hit_raw is Dictionary else {}
		_expect(int(on_hit.get("pushed", -1)) == 0, "横扫千军被占位阻挡 pushed=0，实际 %s" % str(on_hit.get("pushed", "?")))

	# 横扫千军空格：目标被击退 1 格，原格空出，新格占用正确。
	var grid2 := _make_grid(7, 5)
	var caster2: Dictionary = _new_unit(&"lancer", &"player", &"kb_caster2", Vector2i.ZERO)
	var target2: Dictionary = _new_unit(&"swordsman", &"enemy", &"kb_target2", Vector2i.ZERO)
	grid2.place_unit(caster2, 3, 3)
	grid2.place_unit(target2, 4, 3)
	_deterministic_hit(caster2, target2)
	target2.hp = 999
	target2.stats[&"def"] = 0
	caster2.stats[&"str"] = 50
	FacingRules.face_toward(caster2, target2[&"position"])
	var res2: Dictionary = BattleActionResolver.resolve_skill(caster2, [target2], &"spear_sweep", {}, grid2)
	var hits2: Array = res2.get(&"skill", {}).get("hits", [])
	_expect(hits2.size() == 1, "横扫千军空格测试命中 1 个目标")
	_expect(target2[&"position"] == Vector2i(5, 3), "横扫千军空格：目标被击退 1 格到 (5,3)，实际 %s" % str(target2[&"position"]))
	_expect(grid2.unit_at(4, 3).is_empty(), "横扫千军击退后原格 (4,3) 空出")
	_expect(grid2.unit_at(5, 3).get(&"id", "") == target2[&"id"], "横扫千军击退后目标占 (5,3)")
	if hits2.size() == 1:
		var on_hit2_raw: Variant = hits2[0].get(&"onHit", {})
		var on_hit2: Dictionary = on_hit2_raw if on_hit2_raw is Dictionary else {}
		_expect(int(on_hit2.get("pushed", -1)) == 1, "横扫千军空格 pushed=1")

	# 羽翼横扫：矩形内目标击退同样受占位阻挡。
	var grid3 := _make_grid(7, 5)
	var caster3: Dictionary = _new_unit(&"pegasusKnight", &"player", &"kb_wing_caster", Vector2i.ZERO)
	var target3: Dictionary = _new_unit(&"swordsman", &"enemy", &"kb_wing_target", Vector2i.ZERO)
	var blocker3: Dictionary = _new_unit(&"swordsman", &"enemy", &"kb_wing_blocker", Vector2i.ZERO)
	grid3.place_unit(caster3, 3, 3)
	grid3.place_unit(target3, 4, 2)
	grid3.place_unit(blocker3, 5, 2)
	_deterministic_hit(caster3, target3)
	target3.hp = 999
	target3.stats[&"def"] = 0
	caster3.stats[&"str"] = 50
	FacingRules.face_toward(caster3, target3[&"position"])
	BattleActionResolver.resolve_skill(caster3, [target3], &"wing_sweep", {}, grid3)
	_expect(target3[&"position"] == Vector2i(4, 2), "羽翼横扫击退被占位阻挡，目标位置不变")
	_expect(grid3.unit_at(4, 2).get(&"id", "") == target3[&"id"] and grid3.unit_at(5, 2).get(&"id", "") == blocker3[&"id"], "羽翼横扫阻挡后双方各守原格")

	# 击退撞地图边界：不越界、不移动。
	var grid4 := _make_grid(7, 5)
	var caster4: Dictionary = _new_unit(&"lancer", &"player", &"kb_edge_caster", Vector2i.ZERO)
	var target4: Dictionary = _new_unit(&"swordsman", &"enemy", &"kb_edge_target", Vector2i.ZERO)
	grid4.place_unit(caster4, 5, 4)
	grid4.place_unit(target4, 6, 4)
	_deterministic_hit(caster4, target4)
	target4.hp = 999
	target4.stats[&"def"] = 0
	caster4.stats[&"str"] = 50
	FacingRules.face_toward(caster4, target4[&"position"])
	BattleActionResolver.resolve_skill(caster4, [target4], &"spear_sweep", {}, grid4)
	_expect(target4[&"position"] == Vector2i(6, 4), "击退撞地图边界 (7,4 越界) 时目标不移动")


func _check_b_filters_and_silence() -> void:
	# 敌方 AoE 过滤友军。
	var grid := _make_grid(7, 5)
	var knight: Dictionary = _new_unit(&"knight", &"player", &"flt_knight", Vector2i.ZERO)
	var e1: Dictionary = _new_unit(&"swordsman", &"enemy", &"flt_e1", Vector2i.ZERO)
	var e2: Dictionary = _new_unit(&"swordsman", &"enemy", &"flt_e2", Vector2i.ZERO)
	var ally: Dictionary = _new_unit(&"swordsman", &"player", &"flt_ally", Vector2i.ZERO)
	grid.place_unit(knight, 3, 3)
	grid.place_unit(e1, 4, 3)
	grid.place_unit(e2, 5, 3)
	grid.place_unit(ally, 4, 2)
	var got: Array = SkillSystem.targets_for(knight, &"ground_smash", grid, Vector2i(4, 3))
	_expect(_ids(got) == ["flt_e1", "flt_e2"], "震地猛击菱形内只选敌人、排除友军，got=%s" % str(_ids(got)))

	# 生命绽放：只选射程内受伤友方，排除自己、满血友方与敌人。
	var heal_grid := _make_grid(7, 5)
	var priest: Dictionary = _new_unit(&"priest", &"player", &"flt_priest", Vector2i.ZERO)
	var wounded: Dictionary = _new_unit(&"swordsman", &"player", &"flt_wounded", Vector2i.ZERO)
	var full: Dictionary = _new_unit(&"archer", &"player", &"flt_full", Vector2i.ZERO)
	var heal_enemy: Dictionary = _new_unit(&"swordsman", &"enemy", &"flt_enemy", Vector2i.ZERO)
	heal_grid.place_unit(priest, 2, 2)
	heal_grid.place_unit(wounded, 2, 1)
	heal_grid.place_unit(full, 2, 3)
	heal_grid.place_unit(heal_enemy, 3, 2)
	wounded.hp = maxi(1, int(EquipmentData.capacity_hp(wounded)) - 10)
	full.hp = int(EquipmentData.capacity_hp(full))
	priest.hp = maxi(1, int(EquipmentData.capacity_hp(priest)) - 5)
	var heal_got: Array = SkillSystem.targets_for(priest, &"healing_bloom", heal_grid)
	_expect(_ids(heal_got) == ["flt_wounded"], "生命绽放只选射程内受伤友方（排除自己/满血/敌人），got=%s" % str(_ids(heal_got)))

	# 勇气觉醒：自身 buff 只选自己。
	var self_grid := _make_grid(5, 5)
	var recruit: Dictionary = _new_unit(&"recruitKnight", &"player", &"flt_recruit", Vector2i.ZERO)
	var other: Dictionary = _new_unit(&"swordsman", &"player", &"flt_other", Vector2i.ZERO)
	self_grid.place_unit(recruit, 2, 2)
	self_grid.place_unit(other, 2, 3)
	var self_got: Array = SkillSystem.targets_for(recruit, &"brave_heart", self_grid)
	_expect(_ids(self_got) == ["flt_recruit"], "勇气觉醒目标仅自身，got=%s" % str(_ids(self_got)))

	# 封喉：沉默 2 个目标阶段；沉默只禁技能，不禁普攻/行动标志；状态按目标阵营阶段递减。
	var sil_grid := _make_grid(7, 5)
	var assassin: Dictionary = _new_unit(&"assassin", &"player", &"sil_assassin", Vector2i.ZERO)
	var victim: Dictionary = _new_unit(&"swordsman", &"enemy", &"sil_victim", Vector2i.ZERO)
	sil_grid.place_unit(assassin, 3, 3)
	sil_grid.place_unit(victim, 4, 3)
	_deterministic_hit(assassin, victim)
	victim.hp = 999
	victim.stats[&"def"] = 0
	assassin.stats[&"str"] = 50
	FacingRules.face_toward(assassin, victim[&"position"])
	var tm := TurnManager.new([assassin, victim])
	root.add_child(tm)
	tm.start_player_phase()
	BattleActionResolver.resolve_skill(assassin, [victim], &"throat_cut", {}, sil_grid)
	_expect(_has_condition(victim, &"silence"), "封喉命中后目标带沉默")
	var sil_buff := _find_condition_buff(victim, &"silence")
	_expect(not sil_buff.is_empty() and int(sil_buff.get("turns", 0)) == 2, "封喉沉默 turns=2，实际 %s" % str(sil_buff))
	_expect(BuffSystem.silenced(victim) and not SkillSystem.can_use(victim, &"smite"), "沉默中技能不可用")
	_expect(SkillData.usable_skills(victim).is_empty(), "沉默中 usable_skills 为空")
	var blocked: Dictionary = SkillSystem.execute(victim, [assassin], &"smite", null)
	_expect(int(blocked.get(&"mp_cost", -1)) == 0 and (blocked.get(&"hits", []) as Array).is_empty(), "沉默中技能 execute 无效果")

	# 沉默仍可普攻：resolve_attack 不受 BuffSystem.silenced 限制。
	var atk_grid := _make_grid(5, 5)
	var defender: Dictionary = _new_unit(&"swordsman", &"player", &"sil_defender", Vector2i.ZERO)
	atk_grid.place_unit(victim, 2, 2)
	atk_grid.place_unit(defender, 3, 2)
	victim.stats[&"skl"] = 100
	victim.stats[&"str"] = 50
	defender.stats[&"spd"] = 0
	defender.stats[&"luk"] = 0
	defender.stats[&"def"] = 0
	defender.hp = 999
	var def_hp0 := int(defender.hp)
	var atk_res: Dictionary = BattleActionResolver.resolve_attack(victim, defender, atk_grid)
	_expect(atk_res.has("combat") and bool(atk_res[&"combat"].get("attackerHits", false)), "沉默单位仍可执行普攻并命中")
	_expect(int(defender.hp) < def_hp0, "沉默单位普攻造成伤害")

	tm.end_turn()
	_expect(tm.phase == &"enemy", "封喉测试：玩家结束→敌方阶段 1")
	_expect(not victim[&"hasActed"] and not victim[&"hasMoved"], "沉默不禁普通行动：敌方阶段标志复位")
	_expect(_has_condition(victim, &"silence"), "封喉沉默在敌方阶段 1 仍存在")
	tm.end_turn()
	_expect(tm.phase == &"player" and tm.turn_number == 2, "封喉测试：敌方结束→玩家第 2 回合")
	var sil_buff2 := _find_condition_buff(victim, &"silence")
	_expect(not sil_buff2.is_empty() and int(sil_buff2.get("turns", 0)) == 1, "封喉沉默第 2 回合 turns=1，实际 %s" % str(sil_buff2))
	_expect(not SkillSystem.can_use(victim, &"smite"), "封喉沉默第 2 个目标阶段仍禁用技能")
	tm.end_turn()
	tm.end_turn()
	_expect(tm.phase == &"player" and tm.turn_number == 3, "封喉测试：沉默经过 2 个目标阶段")
	_expect(not _has_condition(victim, &"silence") and not BuffSystem.silenced(victim), "封喉沉默 2 个目标阶段后移除")
	_expect(SkillSystem.can_use(victim, &"smite"), "封喉沉默移除后技能恢复可用")
	tm.free()


func _check_b_poison_and_regen() -> void:
	# 毒刃/剧毒箭交替命中同一存活目标：目标阶段结算 -3/-6/-9/-9，净化一次清整组。
	var grid := _make_grid(7, 5)
	var assassin: Dictionary = _new_unit(&"assassin", &"player", &"poison_assassin", Vector2i.ZERO)
	var archer: Dictionary = _new_unit(&"archer", &"player", &"poison_archer", Vector2i.ZERO)
	var target: Dictionary = _new_unit(&"swordsman", &"enemy", &"poison_target", Vector2i.ZERO)
	grid.place_unit(assassin, 2, 2)
	grid.place_unit(archer, 5, 2)
	grid.place_unit(target, 3, 2)
	_deterministic_hit(assassin, target)
	_deterministic_hit(archer, target)
	target.hp = 9999
	target.stats[&"def"] = 0
	assassin.stats[&"str"] = 10
	archer.stats[&"str"] = 10
	var tm := TurnManager.new([assassin, archer, target])
	root.add_child(tm)
	tm.start_player_phase()
	var casters := [assassin, archer, assassin, archer]
	var sid_seq := [&"venom_blade", &"venom_arrow", &"venom_blade", &"venom_arrow"]
	var expected_ticks := [-3, -6, -9, -9]
	var expected_stacks := [1, 2, 3, 3]
	for i in 4:
		var caster: Dictionary = casters[i]
		var sid: StringName = sid_seq[i]
		_expect(SkillSystem.can_use(caster, sid), "毒交替第 %d 次施放前 %s 可用" % [i + 1, sid])
		BattleActionResolver.resolve_skill(caster, [target], sid, {}, grid)
		var pb := _find_condition_buff(target, &"poison")
		_expect(not pb.is_empty(), "毒交替第 %d 次施放后目标带中毒" % (i + 1))
		if not pb.is_empty():
			var stacks := int(pb.get("stacks", 1))
			_expect(stacks == expected_stacks[i], "毒交替第 %d 次施放后 stacks=%d，实际 %d" % [i + 1, expected_stacks[i], stacks])
			_expect(int(pb.get("value", 0)) == -3 * stacks, "毒交替第 %d 次施放后 value=%d，实际 %d" % [i + 1, -3 * stacks, int(pb.get("value", 0))])
			_expect(int(pb.get("turns", 0)) == 2, "毒交替第 %d 次施放后 turns=2" % (i + 1))
		var hp_before_tick := int(target.hp)
		tm.end_turn()
		_expect(tm.phase == &"enemy", "毒交替第 %d 次进入敌方阶段" % (i + 1))
		var delta := int(target.hp) - hp_before_tick
		_expect(delta == expected_ticks[i], "毒交替第 %d 次目标阶段结算 %d，实际 %d" % [i + 1, expected_ticks[i], delta])
		tm.end_turn()
		_expect(tm.phase == &"player" and tm.turn_number == i + 2, "毒交替第 %d 次目标阶段结束→玩家第 %d 回合" % [i + 1, i + 2])
		_expect(_has_condition(target, &"poison"), "毒交替第 %d 次目标阶段结束后中毒未到期" % (i + 1))
	var cleaned := BuffSystem.cleanse_debuffs(target)
	_expect(cleaned == 1, "一次净化清掉整组中毒（返回 1），实际 %d" % cleaned)
	_expect(not _has_condition(target, &"poison"), "净化后目标无中毒")
	_expect(_find_condition_buff(target, &"poison").is_empty(), "净化后目标 buffs 无中毒条目")
	tm.free()

	# 生命绽放：首次治疗把目标从差 2 到满血，仍保留再生；满血阶段 tick 不溢出，3 个目标阶段后移除。
	var heal_grid := _make_grid(7, 5)
	var priest: Dictionary = _new_unit(&"priest", &"player", &"regen_priest", Vector2i.ZERO)
	var ally: Dictionary = _new_unit(&"swordsman", &"player", &"regen_ally", Vector2i.ZERO)
	var full_ally: Dictionary = _new_unit(&"archer", &"player", &"regen_full", Vector2i.ZERO)
	var enemy: Dictionary = _new_unit(&"swordsman", &"enemy", &"regen_enemy", Vector2i.ZERO)
	heal_grid.place_unit(priest, 2, 2)
	heal_grid.place_unit(ally, 2, 1)
	heal_grid.place_unit(full_ally, 2, 0)
	heal_grid.place_unit(enemy, 3, 2)
	var cap := int(EquipmentData.capacity_hp(ally))
	_expect(cap > 2, "生命绽放夹具目标 HP 上限 > 2（%d）" % cap)
	ally.hp = maxi(1, cap - 2)
	full_ally.hp = int(EquipmentData.capacity_hp(full_ally))
	priest.hp = int(EquipmentData.capacity_hp(priest))
	var before_heal: Array = SkillSystem.targets_for(priest, &"healing_bloom", heal_grid)
	_expect(_ids(before_heal) == ["regen_ally"], "生命绽放治疗前仅选受伤友方，got=%s" % str(_ids(before_heal)))
	var heal_res: Dictionary = BattleActionResolver.resolve_skill(priest, [ally], &"healing_bloom", {}, heal_grid)
	var healed: Array = heal_res.get(&"skill", {}).get("healed", [])
	_expect(healed.size() == 1, "生命绽放治疗 1 个目标，实际 %d" % healed.size())
	_expect(int(ally.hp) == cap, "生命绽放首次治疗将目标从差 2 补到满血（%d）" % int(ally.hp))
	var regen_buff := _find_condition_buff(ally, &"regen")
	_expect(not regen_buff.is_empty(), "生命绽放首次治疗后满血目标仍保留再生")
	if not regen_buff.is_empty():
		_expect(int(regen_buff.get("value", 0)) == 4, "再生每阶段 +4，实际 %d" % int(regen_buff.get("value", 0)))
		_expect(int(regen_buff.get("turns", 0)) == 3, "再生持续 3 阶段，实际 %d" % int(regen_buff.get("turns", 0)))
		_expect(int(regen_buff.get("stacks", 1)) == 1, "首次生命绽放再生层数=1")
	var after_heal: Array = SkillSystem.targets_for(priest, &"healing_bloom", heal_grid)
	_expect(after_heal.is_empty(), "满血目标不再可作为生命绽放目标，got=%s" % str(_ids(after_heal)))
	var tm2 := TurnManager.new([priest, ally, full_ally, enemy])
	root.add_child(tm2)
	tm2.start_player_phase()
	_expect(_has_condition(ally, &"regen"), "生命绽放治疗后首个玩家阶段再生仍存在")
	for i in 3:
		tm2.end_turn()
		_expect(tm2.phase == &"enemy", "再生第 %d 阶段：玩家结束→敌方阶段" % (i + 1))
		tm2.end_turn()
		_expect(tm2.phase == &"player" and tm2.turn_number == 2 + i, "再生第 %d 阶段：敌方结束→玩家第 %d 回合" % [i + 1, 2 + i])
		_expect(int(ally.hp) == cap, "再生第 %d 阶段满血不溢出（hp=%d cap=%d）" % [i + 1, int(ally.hp), cap])
		if i < 2:
			_expect(_has_condition(ally, &"regen"), "再生第 %d 个目标阶段后仍保留" % (i + 1))
		else:
			_expect(not _has_condition(ally, &"regen"), "再生 3 个目标阶段后移除")
	tm2.free()


func _check_b_full_round() -> void:
	var grid := _make_grid(7, 7)
	var p_swordsman: Dictionary = _new_unit(&"swordsman", &"player", &"p_swordsman", Vector2i(2, 2))
	var p_archer: Dictionary = _new_unit(&"archer", &"player", &"p_archer", Vector2i(1, 3))
	var p_priest: Dictionary = _new_unit(&"priest", &"player", &"p_priest", Vector2i(2, 3))
	var e_soldier: Dictionary = _new_unit(&"soldier", &"enemy", &"e_soldier", Vector2i(3, 2))
	var e_mage: Dictionary = _new_unit(&"mage", &"enemy", &"e_mage", Vector2i(2, 1))
	var e_assassin: Dictionary = _new_unit(&"assassin", &"enemy", &"e_assassin", Vector2i(1, 2))
	grid.place_unit(p_swordsman, 2, 2)
	grid.place_unit(p_archer, 1, 3)
	grid.place_unit(p_priest, 2, 3)
	grid.place_unit(e_soldier, 3, 2)
	grid.place_unit(e_mage, 2, 1)
	grid.place_unit(e_assassin, 1, 2)
	var all_units := [p_swordsman, p_archer, p_priest, e_soldier, e_mage, e_assassin]
	for unit in all_units:
		unit[&"stats"][&"spd"] = 0
		unit[&"stats"][&"luk"] = 0
		unit[&"stats"][&"skl"] = 100
		unit[&"stats"][&"def"] = 0
		unit[&"stats"][&"res"] = 0
		unit.hp = 9999
	var sword_cap := int(EquipmentData.capacity_hp(p_swordsman))
	_expect(sword_cap > 5, "B 回合：p_swordsman HP 上限 > 5（%d）" % sword_cap)
	p_swordsman.hp = maxi(1, sword_cap - 4)
	p_swordsman.stats[&"str"] = 20
	p_archer.stats[&"str"] = 20
	e_assassin.stats[&"str"] = 0
	var w_sk: Dictionary = SkillData.get_skill(&"whirlwind_slash")
	var v_sk: Dictionary = SkillData.get_skill(&"venom_arrow")
	var h_sk: Dictionary = SkillData.get_skill(&"healing_bloom")
	var t_sk: Dictionary = SkillData.get_skill(&"throat_cut")
	var w_targets: Array = SkillSystem.targets_for(p_swordsman, &"whirlwind_slash", grid, Vector2i(2, 2))
	_expect(_ids(w_targets) == ["e_assassin", "e_mage", "e_soldier"], "B 回合：旋风斩四邻=e_assassin/e_mage/e_soldier，got=%s" % str(_ids(w_targets)))
	var v_targets: Array = SkillSystem.targets_for(p_archer, &"venom_arrow", grid)
	_expect(_ids(v_targets).has("e_mage") and not _ids(v_targets).has("e_assassin"), "B 回合：剧毒箭射程目标含 e_mage、排除 1 格 e_assassin，got=%s" % str(_ids(v_targets)))
	var h_targets: Array = SkillSystem.targets_for(p_priest, &"healing_bloom", grid)
	_expect(_ids(h_targets) == ["p_swordsman"], "B 回合：生命绽放仅选受伤友方 p_swordsman，got=%s" % str(_ids(h_targets)))

	var tm := TurnManager.new(all_units)
	root.add_child(tm)
	tm.start_player_phase()
	_expect(tm.phase == &"player" and tm.turn_number == 1, "B 回合开始：玩家阶段第 1 回合")

	# 玩家剑士：旋风斩打四邻敌军
	var w_mp0 := int(p_swordsman.mp)
	var w_uses0 := WeaponData.remaining(p_swordsman)
	var e_hp0 := {"e_assassin": int(e_assassin.hp), "e_mage": int(e_mage.hp), "e_soldier": int(e_soldier.hp)}
	BattleActionResolver.resolve_skill(p_swordsman, w_targets, &"whirlwind_slash", {}, grid)
	for unit in [e_assassin, e_mage, e_soldier]:
		var uid := String(unit[&"id"])
		_expect(int(unit.hp) < int(e_hp0[uid]), "B 回合：旋风斩命中 %s" % uid)
	_expect(int(p_swordsman.mp) == w_mp0 - int(w_sk[&"mpCost"]), "B 回合：旋风斩 MP 扣减 = %d" % int(w_sk[&"mpCost"]))
	_expect(WeaponData.remaining(p_swordsman) == w_uses0 - 1, "B 回合：旋风斩实际武器耐久 -1")
	_expect(int(p_swordsman[&"skillCooldowns"].get(&"whirlwind_slash", 0)) == int(w_sk[&"cooldown"]), "B 回合：旋风斩写入冷却 %d" % int(w_sk[&"cooldown"]))
	_expect(p_swordsman.hasActed, "B 回合：玩家剑士行动后 hasActed")

	# 玩家弓手：剧毒箭给 e_mage 挂毒
	var v_mp0 := int(p_archer.mp)
	var v_uses0 := WeaponData.remaining(p_archer)
	var em_hp_before_arrow := int(e_mage.hp)
	BattleActionResolver.resolve_skill(p_archer, [e_mage], &"venom_arrow", {}, grid)
	_expect(int(e_mage.hp) < em_hp_before_arrow, "B 回合：剧毒箭命中 e_mage")
	_expect(_has_condition(e_mage, &"poison"), "B 回合：剧毒箭命中后 e_mage 中毒")
	_expect(int(p_archer.mp) == v_mp0 - int(v_sk[&"mpCost"]), "B 回合：剧毒箭 MP 扣减 = %d" % int(v_sk[&"mpCost"]))
	_expect(WeaponData.remaining(p_archer) == v_uses0 - 1, "B 回合：剧毒箭实际武器耐久 -1")
	_expect(int(p_archer[&"skillCooldowns"].get(&"venom_arrow", 0)) == int(v_sk[&"cooldown"]), "B 回合：剧毒箭写入冷却 %d" % int(v_sk[&"cooldown"]))
	_expect(p_archer.hasActed, "B 回合：玩家弓手行动后 hasActed")

	# 玩家牧师：生命绽放把 p_swordsman 补满并挂再生
	var h_mp0 := int(p_priest.mp)
	var h_uses0 := WeaponData.remaining(p_priest)
	BattleActionResolver.resolve_skill(p_priest, [p_swordsman], &"healing_bloom", {}, grid)
	_expect(int(p_swordsman.hp) == sword_cap, "B 回合：生命绽放把 p_swordsman 补到满血")
	_expect(_has_condition(p_swordsman, &"regen"), "B 回合：p_swordsman 治疗后带再生")
	_expect(int(p_priest.mp) == h_mp0 - int(h_sk[&"mpCost"]), "B 回合：生命绽放 MP 扣减 = %d" % int(h_sk[&"mpCost"]))
	_expect(WeaponData.remaining(p_priest) == h_uses0 - 1, "B 回合：生命绽放实际武器耐久 -1")
	_expect(int(p_priest[&"skillCooldowns"].get(&"healing_bloom", 0)) == int(h_sk[&"cooldown"]), "B 回合：生命绽放写入冷却 %d" % int(h_sk[&"cooldown"]))
	_expect(p_priest.hasActed, "B 回合：玩家牧师行动后 hasActed")

	# 玩家结束 → 敌方阶段：e_assassin 用封喉沉默 p_swordsman
	tm.end_turn()
	_expect(tm.phase == &"enemy" and tm.turn_number == 1, "B 回合：玩家结束→敌方阶段第 1 回合")
	_expect(not e_assassin[&"hasActed"] and not e_assassin[&"hasMoved"], "B 回合：敌方阶段开始 e_assassin 未行动")
	var ta_targets: Array = SkillSystem.targets_for(e_assassin, &"throat_cut", grid)
	_expect(_ids(ta_targets) == ["p_archer", "p_swordsman"], "B 回合：封喉范围1内相邻敌人为 p_archer/p_swordsman，got=%s" % str(_ids(ta_targets)))
	var t_mp0 := int(e_assassin.mp)
	var t_uses0 := WeaponData.remaining(e_assassin)
	var ps_hp_before := int(p_swordsman.hp)
	BattleActionResolver.resolve_skill(e_assassin, ta_targets, &"throat_cut", {}, grid)
	_expect(int(p_swordsman.hp) < ps_hp_before, "B 回合：封喉命中 p_swordsman")
	_expect(_has_condition(p_swordsman, &"silence"), "B 回合：p_swordsman 被沉默")
	_expect(int(e_assassin.mp) == t_mp0 - int(t_sk[&"mpCost"]), "B 回合：封喉 MP 扣减 = %d" % int(t_sk[&"mpCost"]))
	_expect(WeaponData.remaining(e_assassin) == t_uses0 - 1, "B 回合：封喉实际武器耐久 -1")
	_expect(int(e_assassin[&"skillCooldowns"].get(&"throat_cut", 0)) == int(t_sk[&"cooldown"]), "B 回合：封喉写入冷却 %d" % int(t_sk[&"cooldown"]))
	_expect(e_assassin.hasActed and e_assassin.hasMoved, "B 回合：e_assassin 行动后 hasActed/hasMoved")

	# 敌方结束 → 玩家第 2 回合：冷却递减，p_swordsman 被沉默不可施放旋风斩
	tm.end_turn()
	_expect(tm.phase == &"player" and tm.turn_number == 2, "B 回合：敌方结束→玩家第 2 回合")
	_expect(not p_swordsman[&"hasActed"] and not p_archer[&"hasActed"], "B 回合：玩家第 2 回合行动标志复位")
	_expect(int(p_swordsman[&"skillCooldowns"].get(&"whirlwind_slash", 0)) == int(w_sk[&"cooldown"]) - 1, "B 回合：玩家第 2 回合旋风斩冷却 -1")
	_expect(int(p_archer[&"skillCooldowns"].get(&"venom_arrow", 0)) == int(v_sk[&"cooldown"]) - 1, "B 回合：玩家第 2 回合剧毒箭冷却 -1")
	_expect(int(p_priest[&"skillCooldowns"].get(&"healing_bloom", 0)) == int(h_sk[&"cooldown"]) - 1, "B 回合：玩家第 2 回合生命绽放冷却 -1")
	_expect(int(e_assassin[&"skillCooldowns"].get(&"throat_cut", 0)) == int(t_sk[&"cooldown"]), "B 回合：玩家阶段不递减敌方封喉冷却")
	_expect(BuffSystem.silenced(p_swordsman) and not SkillSystem.can_use(p_swordsman, &"whirlwind_slash"), "B 回合：被沉默的 p_swordsman 不可用技能")
	_expect(not _find_condition_buff(e_mage, &"poison").is_empty(), "B 回合：e_mage 的中毒跨回合仍保留")
	tm.free()
