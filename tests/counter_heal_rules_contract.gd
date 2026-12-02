## tests/counter_heal_rules_contract.gd — 反击射程 + 治疗满血拦截 契约
##
## 覆盖：
##   1. CombatSystem.can_counter / _in_range：反击射程只看守方自身射程
##      （弓手隔 2 格打近战 → 近战不反击；弓手守方相邻 → 最小射程够不着也不反击；
##        法杖恒不可反击；无 attackRange 的单位回退武器射程）
##   2. CombatSystem.preview：守方够不着时 defHit/defDmg 归零（UI 预览 / AI 评分 / autosim 同口径）
##   3. CombatSystem.execute：射程外无反击伤害、无反击 impact、不消耗反击骰（随机流对齐）；
##      法杖在射程内保留原随机流消耗（defHit=0 永不命中、不伪造 MISS 演出）
##   4. BattleActionResolver.resolve_attack 链路走同一规则
##   5. SkillSystem.needs_healing / targets_for：heal 剔除满血单位；伤害技能不受影响
##   6. ItemSystem.targets_for：heal_hp 剔除满血、heal_mp 剔除满 MP；伤害 / self 净化不受影响
extends SceneTree

const Combat = preload("res://scripts/systems/combat_system.gd")
const Skills = preload("res://scripts/systems/skill_system.gd")
const Items = preload("res://scripts/systems/item_system.gd")
const Grid = preload("res://scripts/systems/grid_system.gd")
const Resolver = preload("res://scripts/battle/battle_action_resolver.gd")

var failures := 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	if condition:
		print("  ok: %s" % message)
	else:
		failures += 1
		printerr("  FAIL: %s" % message)


## 仿 backstab_contract 夹具，但双方 spd=0：weapon hit=100 → 必中、crit=0 → 必不暴击、
## 速度差 0 → 不双击（execute 的 randf 次数完全确定）。
## attackRange 默认 [1,1]，weapon.range 默认 [1,1]；用例按需覆盖
## （弓手 [2,2] / attackRange=null 回退 weapon.range）。
func _unit(id: StringName, faction: StringName, cell: Vector2i, weapon_type: StringName = &"sword") -> Dictionary:
	return {
		&"id": id, &"name": String(id), &"classId": &"swordsman", &"faction": faction,
		&"position": cell, &"hp": 100, &"mp": 30, &"isDead": false,
		&"stats": { &"hp": 100, &"mp": 30, &"str": 20, &"mag": 20, &"skl": 0,
			&"spd": 0, &"luk": 0, &"def": 0, &"res": 0, &"mov": 5 },
		&"weapon": { &"type": weapon_type, &"hit": 100, &"might": 5, &"weight": 1, &"crit": 0, &"range": [1, 1] },
		&"attackRange": [1, 1], &"moveType": &"infantry", &"buffs": [],
		&"skills": [], &"skillCooldowns": {}, &"items": [], &"weaknesses": [],
		&"exp": 0, &"level": 1, &"growths": {},
	}


## attack_event 中由 unit_id 出手的 impact 数（反击 impact 的 source_id = 守方）。
func _impacts_from(event: Dictionary, unit_id: StringName) -> int:
	var n := 0
	for raw in event.get(&"impacts", []):
		if StringName((raw as Dictionary).get(&"source_id", &"")) == unit_id:
			n += 1
	return n


func _ids(units: Array) -> Array:
	var out: Array = []
	for u in units:
		out.append(StringName((u as Dictionary).get(&"id", &"")))
	return out


func _place_all(grid: GridSystem, units: Array) -> void:
	for u in units:
		var c: Vector2i = u[&"position"]
		grid.place_unit(u, c.x, c.y)


func _run() -> void:
	print("== counter_heal_rules_contract ==")

	# ---------- 1. 反击射程只看守方 ----------
	print(" [1] CombatSystem.can_counter：守方射程覆盖攻方才可反击")
	var archer := _unit(&"archer", &"player", Vector2i(0, 0), &"bow")
	archer[&"attackRange"] = [2, 2]
	var melee := _unit(&"melee", &"enemy", Vector2i(2, 0))          # 与 archer 距离 2
	_expect(not Combat.can_counter(archer, melee), "弓手隔 2 格打近战：近战射程 1 够不着 → 不可反击")
	_expect(Combat.can_counter(melee, archer), "近战隔 2 格打弓手：守方弓手射程 2 覆盖 → 可反击")
	var foe_melee := _unit(&"foe_melee", &"enemy", Vector2i(1, 0))   # 与 archer 相邻
	_expect(not Combat.can_counter(foe_melee, archer), "近战贴脸打弓手：守方弓手最小射程 2 → 不可反击")
	var ally_melee := _unit(&"ally_melee", &"player", Vector2i(1, 1))  # 与 foe_melee (1,0) 相邻
	_expect(Combat.can_counter(ally_melee, foe_melee), "近战相邻互殴：可反击（回归）")
	var priest := _unit(&"priest", &"enemy", Vector2i(1, 0), &"staff")
	priest[&"attackRange"] = [1, 2]
	_expect(not Combat.can_counter(ally_melee, priest), "守方法杖：射程覆盖也不可反击")
	var mage := _unit(&"mage", &"enemy", Vector2i(2, 0), &"anima")
	mage[&"attackRange"] = null                                      # 回退 weapon.range
	(mage[&"weapon"] as Dictionary)[&"range"] = [1, 2]
	_expect(Combat.can_counter(archer, mage), "无 attackRange 守方回退武器射程 [1,2]：距离 2 可反击")
	_expect(not Combat._in_range(archer, melee), "_in_range 取守方射程（不再误用攻方射程）")

	# ---------- 2. preview 同口径 ----------
	print(" [2] CombatSystem.preview：够不着时 defHit/defDmg 归零")
	var pv_far: Dictionary = Combat.preview(archer, melee, 0, 0)
	_expect(int(pv_far[&"atkHit"]) == 100 and int(pv_far[&"atkDmg"]) == 25, "攻方照常：命中 100 / 伤害 25（str20+might5）")
	_expect(int(pv_far[&"defHit"]) == 0 and int(pv_far[&"defDmg"]) == 0, "守方够不着：preview defHit=0 / defDmg=0")
	var pv_adj: Dictionary = Combat.preview(ally_melee, foe_melee, 0, 0)
	_expect(int(pv_adj[&"defHit"]) == 100 and int(pv_adj[&"defDmg"]) == 25, "相邻近战：preview 反击 命中 100 / 伤害 25（回归）")
	var pv_staff: Dictionary = Combat.preview(ally_melee, priest, 0, 0)
	_expect(int(pv_staff[&"defHit"]) == 0 and int(pv_staff[&"defDmg"]) == 0, "法杖守方：preview defHit=0 / defDmg=0")

	# ---------- 3. execute ----------
	print(" [3] CombatSystem.execute：射程外无反击、无反击演出、不消耗反击骰")
	seed(731)
	var ex_far: Dictionary = Combat.execute(archer.duplicate(true), melee.duplicate(true), 0, 0)
	var rng_after_far := randf()                                    # execute 之后的下一个随机数
	seed(731)
	randf()  # 攻方命中骰
	randf()  # 攻方必杀骰
	var rng_expected_far := randf()
	_expect(is_equal_approx(rng_after_far, rng_expected_far), "射程外 execute 只消耗攻方命中/必杀两次 randf（无反击骰）")
	_expect(bool(ex_far[&"attackerHits"]) and int(ex_far[&"attackerDamage"]) == 25, "攻方照常命中 25")
	_expect(not bool(ex_far[&"defenderHits"]) and int(ex_far[&"defenderDamage"]) == 0, "守方够不着：defenderHits=false / defenderDamage=0")
	var ev_far: Dictionary = ex_far[&"attack_event"]
	_expect(ev_far[&"impacts"].size() == 1 and _impacts_from(ev_far, &"melee") == 0, "attack_event 仅 1 条攻方 impact（不伪造反击 MISS）")
	_expect(not bool(ev_far[&"countered"]) and int(ev_far[&"counter_damage"]) == 0, "attack_event countered=false / counter_damage=0")
	seed(731)
	var ex_adj: Dictionary = Combat.execute(ally_melee.duplicate(true), foe_melee.duplicate(true), 0, 0)
	_expect(bool(ex_adj[&"defenderHits"]) and int(ex_adj[&"defenderDamage"]) == 25, "相邻近战：execute 反击命中 25（回归）")
	_expect(_impacts_from(ex_adj[&"attack_event"], &"foe_melee") == 1, "相邻近战：attack_event 含 1 条守方反击 impact（回归）")
	seed(731)
	var ex_staff: Dictionary = Combat.execute(ally_melee.duplicate(true), priest.duplicate(true), 0, 0)
	var rng_after_staff := randf()
	seed(731)
	randf()  # 攻方命中骰
	randf()  # 攻方必杀骰
	randf()  # 法杖在射程内保留原反击骰消耗（随机流对齐历史存档回放）
	var rng_expected_staff := randf()
	_expect(is_equal_approx(rng_after_staff, rng_expected_staff), "法杖守方 execute 保留原三次 randf 消耗（随机流对齐）")
	_expect(not bool(ex_staff[&"defenderHits"]) and int(ex_staff[&"defenderDamage"]) == 0, "法杖守方：无反击伤害")
	_expect(ex_staff[&"attack_event"][&"impacts"].size() == 1, "法杖守方：无守方出手 impact")

	# ---------- 4. resolver 链路 ----------
	print(" [4] BattleActionResolver.resolve_attack 同规则")
	var grid: GridSystem = Grid.new(6, 6, _walkable_terrain(6, 6))
	var r_archer := _unit(&"r_archer", &"player", Vector2i(1, 0), &"bow")
	r_archer[&"attackRange"] = [2, 2]
	var r_melee := _unit(&"r_melee", &"enemy", Vector2i(3, 0))
	grid.place_unit(r_archer, 1, 0)
	grid.place_unit(r_melee, 3, 0)
	seed(731)
	var resolved: Dictionary = Resolver.resolve_attack(r_archer, r_melee, grid)
	_expect(int(resolved[&"combat"][&"attackerDamage"]) == 25 and int(r_melee[&"hp"]) == 75, "resolver 链路：弓手隔 2 格命中，守方掉血 25")
	_expect(int(resolved[&"combat"][&"defenderDamage"]) == 0 and int(r_archer[&"hp"]) == 100, "resolver 链路：近战够不着，攻方掉血 0")

	# ---------- 5. SkillSystem 治疗目标 ----------
	print(" [5] SkillSystem：heal 剔除满血单位")
	var healer := _unit(&"healer", &"player", Vector2i(3, 0), &"staff")
	var ally_full := _unit(&"ally_full", &"player", Vector2i(3, 1))
	var ally_hurt := _unit(&"ally_hurt", &"player", Vector2i(2, 0))
	ally_hurt[&"hp"] = 40
	var foe_full := _unit(&"foe_full", &"enemy", Vector2i(4, 0))
	var s_grid: GridSystem = Grid.new(6, 6, _walkable_terrain(6, 6))
	_place_all(s_grid, [healer, ally_full, ally_hurt, foe_full])
	_expect(Skills.needs_healing(ally_hurt) and not Skills.needs_healing(ally_full), "needs_healing：40/100 true、100/100 false")
	_expect(_ids(Skills.targets_for(healer, &"heal", s_grid)) == [&"ally_hurt"], "heal 目标只剩未满血友军（满血友军被剔除）")
	ally_hurt[&"hp"] = 100
	_expect(Skills.targets_for(healer, &"heal", s_grid).is_empty(), "全员满血：heal 无合法目标")
	_expect(_ids(Skills.targets_for(healer, &"fireball", s_grid)) == [&"foe_full"], "伤害技能不受满血过滤影响（满血敌人仍是合法目标）")
	_expect(_ids(Skills.targets_for(ally_full, &"powerSurge", null)) == [&"ally_full"], "self 型 buff 不受治疗过滤影响")

	# ---------- 6. ItemSystem 恢复类物品 ----------
	print(" [6] ItemSystem：恢复类物品剔除满血 / 满 MP 单位")
	var user := _unit(&"user", &"player", Vector2i(3, 0))            # 满血满 MP
	var i_ally_full := _unit(&"i_full", &"player", Vector2i(3, 1))   # 满血
	var i_ally_far := _unit(&"i_far", &"player", Vector2i(3, 2))     # 受伤但距离 2，超出 [0,1]
	i_ally_far[&"hp"] = 40
	var i_ally_mp := _unit(&"i_mp", &"player", Vector2i(2, 0))       # 满血、MP 5
	i_ally_mp[&"mp"] = 5
	var i_foe := _unit(&"i_foe", &"enemy", Vector2i(4, 0))
	var i_grid: GridSystem = Grid.new(6, 6, _walkable_terrain(6, 6))
	_place_all(i_grid, [user, i_ally_full, i_ally_far, i_ally_mp, i_foe])
	_expect(Items.targets_for(user, &"hpPotion", i_grid).is_empty(), "相邻友军全满血：hpPotion 无合法目标（使用者自己也满血）")
	_expect(_ids(Items.targets_for(user, &"mpPotion", i_grid)) == [&"i_mp"], "mpPotion 只剩未满 MP 的友军")
	user[&"hp"] = 60
	_expect(_ids(Items.targets_for(user, &"hpPotion", i_grid)) == [&"user"], "使用者受伤后 hpPotion 可奶自己（range 含 0；满血友军仍剔除）")
	_expect(_ids(Items.targets_for(user, &"shuriken", i_grid)) == [&"i_foe"], "伤害道具不受恢复过滤影响")
	_expect(_ids(Items.targets_for(user, &"antidote", null)) == [&"user"], "self 型净化不受恢复过滤影响")

	print("failures=%d" % failures)
	quit(1 if failures > 0 else 0)


func _walkable_terrain(w: int, h: int) -> Array:
	# GridSystem._init 期望 terrain[y][x] = 地形类型名（TerrainData.get_tile 归一化）
	var rows: Array = []
	for y in h:
		var row: Array = []
		for x in w:
			row.append(&"plain")
		rows.append(row)
	return rows
