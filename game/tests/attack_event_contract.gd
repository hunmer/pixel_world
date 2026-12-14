## tests/attack_event_contract.gd — 结算先行 AttackEvent 与技能 anim 数据契约。
extends SceneTree

const AttackEventScript = preload("res://scripts/systems/attack_event.gd")
const Combat = preload("res://scripts/systems/combat_system.gd")
const Skills = preload("res://scripts/systems/skill_system.gd")
const SkillConfig = preload("res://scripts/core/skills.gd")
const Anim = preload("res://scripts/battle/action_anim.gd")

var failures := 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	if condition:
		print("  ok: %s" % message)
	else:
		failures += 1
		printerr("  FAIL: %s" % message)


func _unit(id: StringName, faction: StringName, cell: Vector2i, weapon_type: StringName = &"sword") -> Dictionary:
	return {
		&"id": id, &"name": String(id), &"classId": &"swordsman", &"faction": faction,
		&"position": cell, &"hp": 100, &"mp": 30, &"isDead": false,
		&"stats": { &"hp": 100, &"mp": 30, &"str": 20, &"mag": 20, &"skl": 100,
			&"spd": 10, &"luk": 0, &"def": 0, &"res": 0, &"mov": 5 },
		&"weapon": { &"type": weapon_type, &"hit": 100, &"might": 5, &"weight": 1, &"crit": 0 },
		&"attackRange": [1, 1], &"moveType": &"infantry", &"buffs": [],
		&"skills": [], &"skillCooldowns": {}, &"items": [], &"weaknesses": [],
	}


func _check_on_hit() -> void:
	var rule := {"id": "drain_blast", "type": "aoe", "name": "汲取冲击", "desc": "命中附加效果",
		"element": "dark", "targetType": "aoe_enemy", "range": [1, 3], "mpCost": 4, "cooldown": 2, "power": 10,
		"onHit": {"drainPercent": 50, "knockback": 3, "status": {"stat": "def", "value": -2, "turns": 2}}}
	var table := {"skills": [rule]}
	for bad in [{"drainPercent": 101}, {"knockback": -1}, {"status": {"stat": "other"}}, {"extra": 1}]:
		_expect(not SkillConfig.validate_context({"skills": [rule.merged({"onHit": bad}, true)]}).ok, "非法命中效果拒绝")
	_expect(SkillConfig.set_context(table).ok, "组合技能可加载")
	var grid := GridSystem.new(6, 2, [[&"plain", &"plain", &"plain", &"plain", &"plain", &"plain"],
		[&"plain", &"plain", &"plain", &"plain", &"plain", &"plain"]])
	var mage := _unit(&"mage", &"player", Vector2i.ZERO, &"anima")
	mage.hp = 50
	var target := _unit(&"pushed", &"enemy", Vector2i(1, 0))
	var fragile := _unit(&"fragile", &"enemy", Vector2i(1, 1))
	fragile.hp = 5
	var blocker := _unit(&"blocker", &"enemy", Vector2i(3, 0))
	for u in [mage, target, fragile, blocker]:
		grid.place_unit(u, u.position.x, u.position.y)
	var sid := &"drain_blast"
	var prediction := Skills.preview(mage, target, sid, grid)
	_expect(prediction.pushed == 1 and mage.hp == 50 and target.position == Vector2i(1, 0) and target.buffs.is_empty(), "预测不修改状态，遇单位截停")
	var sk := SkillConfig.get_skill(sid)
	var profile := {skill_kill_bonus = 0, focus_wounded = false}
	var pure := sk.merged({"onHit": {}}, true)
	_expect(EnemyAI._score_skill(mage, sk, [target], profile, grid) > EnemyAI._score_skill(mage, pure, [target], profile, grid), "AI 计入有效治疗、击退和减益")
	var outcome := Skills.execute(mage, [target, fragile], sid, grid)
	var event: Dictionary = outcome.attack_event
	var hit: Dictionary = event.impacts[0]
	_expect(mage.mp == 26 and mage.skillCooldowns[sid] == 2 and event.impacts.size() == 2, "群体单次扣费，每人一击")
	_expect(hit.drain == prediction.drain and mage.hp == 50 + prediction.drain + 2, "过量伤害只按真实损失吸血并向下取整")
	_expect(grid.unit_at(1, 0).is_empty() and grid.unit_at(2, 0).id == target.id and hit.target_cell == Vector2i(1, 0) and hit.destination == target.position, "记录原格并更新实际占位")
	_expect(target.buffs.size() == 1 and Skills.effective_stat(target, &"def") == -2 and event.statuses.size() == 1, "减益只附加一次")
	_expect(fragile.hp == 0 and fragile.buffs.is_empty() and fragile.position == Vector2i(1, 1), "致死不击退或附加减益")
	_expect(ImmersiveStageLayout.initial_hp_map(event, {mage = mage, pushed = target}).mage.hp == 50, "吸血前舞台生命正确")
	grid.remove_unit(blocker)
	grid.building_cells["4,0"] = true
	mage.hp = 99
	var second := Skills.preview(mage, target, sid, grid)
	_expect(second.pushed == 1 and second.drain == 1, "建筑阻挡与吸血上限")
	grid.tiles[0][3] = {"walkable": false}
	_expect(Skills.preview(mage, target, sid, grid).pushed == 0, "地形阻挡")
	var pixel = preload("res://scripts/battle/pixel_fx_player.gd").new()
	var anim := Anim.new()
	var texts := []
	anim.float_text_requested.connect(func(id, text, _color, _size): texts.append([id, text]))
	var cue: Callable = pixel._text_cue(hit, {"events": [{"type":"damage"}, {"type":"damage"}]}, anim._present_float_text)
	cue.call("damage", 1)
	cue.call("damage", 2)
	_expect(texts.size() == 3 and texts[0][0] == &"mage" and texts[1][1].contains("击退") and not texts[2][1].contains("击退"), "多段飘字只展示一次吸血和击退")
	pixel.free()
	anim.free()
	_check_conditions(rule)
	SkillConfig.clear_context()


func _check_defenses(base: Dictionary) -> void:
	var row := {"class": "swordsman", "x": 0, "y": 0, "resistances": {"dark": 50}, "immunities": ["burn"]}
	var parse := func(entry):
		return BattlefieldLoader._parse_units({"enemyUnits": [entry]}, "enemyUnits", &"enemy", [[&"plain"]], 1, 1, {}, "enemy")
	var loaded: Dictionary = parse.call(row)
	_expect(loaded.ok and loaded.units[0].resistances.dark == 50 and loaded.units[0].immunities == ["burn"], "地图载入抗性与免疫")
	for bad in [{"resistances": {"dark": 101}}, {"immunities": ["regen"]}, {"immunities": ["burn", "burn"]}]:
		_expect(not parse.call(row.merged(bad, true)).ok, "拒绝非法防护")
	var rule := base.duplicate(true)
	rule.condition.maxStacks = 2
	_expect(SkillConfig.set_context({"skills": [rule]}).ok, "叠层配置")
	var caster := _unit(&"mage", &"player", Vector2i.ZERO, &"anima")
	var t := _unit(&"target", &"enemy", Vector2i.RIGHT)
	var sid := &"drain_blast"
	var full := int(Skills.preview(caster, t, sid).hp_delta)
	t.resistances = row.resistances
	t.immunities = row.immunities
	var preview := Skills.preview(caster, t, sid)
	var hit := Skills.execute(caster, [t], sid)
	_expect(preview.hp_delta == -floori(-full / 2.0) and t.hp == 100 + preview.hp_delta, "抗性预测与实扣一致")
	_expect(preview.desc.contains("免疫灼烧") and t.buffs.is_empty() and hit.attack_event.statuses.is_empty(), "免疫不挂状态")
	t.immunities = []
	t.resistances = {"dark": 100}
	for i in 3:
		var before := int(t.hp)
		var n := mini(i + 1, 2)
		_expect(Skills.preview(caster, t, sid).desc.contains("灼烧×%d" % n), "施放前预估层数")
		var blocked := Skills.execute(caster, [t], sid)
		_expect(blocked.attack_event.impacts[0].get("resisted", false), "满抗命中标注抵抗")
		_expect(t.hp == before and t.buffs.size() == 1 and t.buffs[0].value == -4 * n, "满抗仍能挂状态，同类封顶")
	_expect(BuffSystem.start_conditions(t) == -8 and BuffSystem.cleanse_debuffs(t) == 1, "叠层结算和整组净化")
	SkillConfig.set_context({"skills": [base]})


func _check_conditions(rule: Dictionary) -> void:
	for bad in [{kind = "regen", turns = 1, amount = 2}, {kind = "burn", turns = 0}, {kind = "stun", turns = 1, amount = 5}]:
		_expect(not SkillConfig.validate_context({"skills": [rule.merged({"condition": bad})]}).ok, "拒绝不适用的状态")
	var base := rule.duplicate(true)
	base.erase("onHit")
	base.condition = {kind = "burn", turns = 2, amount = 4}
	_expect(SkillConfig.set_context({"skills": [base]}).ok, "灼烧可声明加载")
	_check_defenses(base)
	var caster := _unit(&"caster", &"player", Vector2i.ZERO, &"anima")
	var target := _unit(&"enemy", &"enemy", Vector2i.RIGHT)
	var result := Skills.execute(caster, [target], &"drain_blast")
	_expect(result.attack_event.statuses.size() == 1 and target.buffs.size() == 1, "命中添加灼烧")
	for kind in ["stun", "silence", "freeze"]:
		BuffSystem.apply_buff(target, kind, -1, 1, BuffSystem.CONDITIONS[kind])
	for kind in BuffSystem.CONDITIONS:
		_expect(StatusIcons.get_texture(StatusIcons.icon_id_for_buff({stat = kind, value = 1, turns = 1})) != null, "持续状态图标 %s" % kind)
	var hp := int(target.hp)
	var turn := TurnManager.new([caster, target])
	turn.start_player_phase()
	_expect(target.hp == hp and target.buffs[0].turns == 2, "敌方状态不在我方生效")
	turn.end_turn()
	_expect(target.hp == hp - 4 and target.hasActed and target.hasMoved, "扣血与控制")
	_expect(not Skills.can_use(target, &"drain_blast") and Skills.execute(target, [caster], &"drain_blast").mp_cost == 0, "沉默不可施法")
	BuffSystem.apply_buff(caster, &"regen", 6, 1, "再生")
	caster.hp = 99
	turn.end_turn()
	_expect(target.buffs.size() == 1 and target.buffs[0].turns == 1 and caster.hp == 100, "控制到期与再生上限")
	target.hp = 4
	turn.end_turn()
	_expect(target.isDead and target.hp == 0 and caster.buffs.is_empty(), "持续伤害致死和再生到期")
	turn.free()


func _run() -> void:
	print("== attack_event_contract ==")
	seed(731)
	var attacker := _unit(&"attacker", &"player", Vector2i(0, 0))
	var defender := _unit(&"defender", &"enemy", Vector2i(1, 0), &"staff")
	defender[&"stats"][&"spd"] = 0
	var defender_hp := int(defender[&"hp"])
	var result: Dictionary = Combat.execute(attacker, defender, 0, 0)
	_expect(result.has(&"attack_event"), "普攻旧结果附加 attack_event")
	var event: Dictionary = result[&"attack_event"]
	_expect(event.get(&"version") == AttackEventScript.SCHEMA_VERSION, "事件 schema 版本")
	_expect(event.get(&"kind") == &"normal" and event.get(&"anim") == &"slash", "普攻 slash 模板")
	_expect(not event.has(&"attacker") and not event.has(&"defender"), "事件不持有单位 Dictionary")
	var impacts: Array = event[&"impacts"]
	_expect(impacts.size() == 2, "100% 命中且速度差>=4：首击+追击均入事件")
	var damage_total := 0
	var previous_before := defender_hp
	for raw_impact in impacts:
		var impact: Dictionary = raw_impact
		damage_total += int(impact[&"damage"])
		_expect(impact[&"source_id"] == &"attacker" and impact[&"target_id"] == &"defender", "impact 使用稳定单位 ID")
		_expect(int(impact[&"hp_before"]) == previous_before, "逐击 HP 前快照连续")
		_expect(int(impact[&"hp_after"]) == int(impact[&"hp_before"]) + int(impact[&"hp_delta"]), "HP delta 与前后快照一致")
		_expect(not impact.has(&"unit"), "impact 不含结算单位引用")
		previous_before = int(impact[&"hp_after"])
	_expect(damage_total == int(result[&"attackerDamage"]), "事件伤害总额等于结算结果")
	_expect(previous_before == int(defender[&"hp"]), "最终 HP 快照等于已落地 HP")
	_expect(attacker[&"position"] == Vector2i(0, 0) and defender[&"position"] == Vector2i(1, 0), "结算与事件均不改逻辑格位")

	var caster := _unit(&"caster", &"player", Vector2i(0, 0), &"anima")
	var target := _unit(&"target", &"enemy", Vector2i(2, 0))
	target[&"weaknesses"] = [&"fire"]
	var skill_result: Dictionary = Skills.execute(caster, [target], &"fireball")
	var skill_event: Dictionary = skill_result[&"attack_event"]
	_expect(skill_event[&"anim"] == &"projectile:fire", "技能显式 anim 保留")
	_expect(skill_event[&"hitstop"] == AttackEventScript.WEAKNESS_HITSTOP_SECONDS, "元素弱点命中产生 0.08s 顿帧")
	_expect(skill_event[&"impacts"][0][&"weakness"], "impact 记录元素弱点")
	_expect(skill_event[&"impacts"][0][&"hp_after"] == target[&"hp"], "技能事件在 HP 结算后构建")
	_expect(caster[&"mp"] == 24 and skill_event[&"mp_cost"] == 6, "MP 已先行扣除且事件记录成本")

	var buff_result: Dictionary = Skills.execute(caster, [caster], &"powerSurge")
	var buff_event: Dictionary = buff_result[&"attack_event"]
	_expect(buff_event[&"anim"] == &"burst:physical", "缺省 buff anim 按类型回退")
	_expect(buff_event[&"impacts"][0][&"statuses"][0][&"turns"] == 3, "buff impact 带状态持续回合快照")

	var healer := _unit(&"healer", &"player", Vector2i(0, 0), &"staff")
	var patient := _unit(&"patient", &"player", Vector2i(1, 0), &"staff")
	patient[&"hp"] = 20
	var heal_result: Dictionary = Skills.execute(healer, [patient], &"heal")
	var heal_event: Dictionary = heal_result[&"attack_event"]
	_expect(heal_event[&"anim"] == &"burst:holy", "旧治疗技能缺省 anim 回退")
	_expect(heal_event[&"impacts"][0][&"healing"] > 0, "治疗量进入 impact")
	_expect(heal_event[&"impacts"][0][&"hp_before"] == 20, "治疗前 HP 快照")

	_expect(AttackEventScript.resolve_skill_anim(SkillConfig.get_skill(&"smite")) == &"slash", "smite=slash")
	_expect(AttackEventScript.resolve_skill_anim(SkillConfig.get_skill(&"blizzard")) == &"burst:ice", "blizzard=burst:ice")
	_expect(AttackEventScript.resolve_skill_anim(SkillConfig.get_skill(&"weaken")) == &"beam:dark", "weaken=beam:dark")
	for skill_data in SkillConfig.SKILL_LIST:
		_expect(skill_data.has(&"anim"), "%s 归一化保留可选 anim" % skill_data[&"id"])
		_expect(Anim.template_for({&"anim": AttackEventScript.resolve_skill_anim(skill_data)}) in [&"slash", &"projectile", &"burst", &"beam"], "%s anim 映射到四模板" % skill_data[&"id"])
	var anim := Anim.new()
	_expect(anim.duration_seconds(event) <= AttackEventScript.NORMAL_BUDGET_SECONDS, "普攻时间轴<=1.2s")
	_expect(anim.duration_seconds(skill_event) <= AttackEventScript.SKILL_BUDGET_SECONDS, "技能时间轴<=2s")
	anim.free()
	_check_on_hit()
	print("== attack_event_contract: %s ==" % ("PASS" if failures == 0 else "FAIL(%d)" % failures))
	quit(failures)
