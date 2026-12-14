## tests/battle_status_compat_contract.gd — 计划205–209 缺口验收：火抗/免疫、沉默范围、
## 全员受控不软锁、持续伤害击杀终局、旧存档技能 ID 兼容、条件状态存档往返与推进。
extends SceneTree

const Codec := preload("res://scripts/core/battle_save_codec.gd")
const Loader := preload("res://scripts/core/battlefield_loader.gd")
const Skills := preload("res://scripts/systems/skill_system.gd")
const SkillConfig := preload("res://scripts/core/skills.gd")

var failures := 0
var checks := 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	checks += 1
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


func _has_condition(unit: Dictionary, stat: StringName) -> bool:
	for b in unit.get("buffs", []):
		if StringName(b.get("stat", &"")) == stat:
			return true
	return false


func _run() -> void:
	print("== battle_status_compat_contract ==")
	seed(911)
	_check_fire_defenses()
	_check_silence_scope()
	await _check_all_controlled_no_softlock()
	await _check_dot_kill_victory()
	_check_legacy_save_skills()
	_check_condition_status_save_restore()
	_check_poison_midphase_restore()
	_check_corrupted_status_buff_rejected()
	if failures == 0:
		print("BATTLE_STATUS_COMPAT_CONTRACT_OK checks=%d" % checks)
	else:
		printerr("BATTLE_STATUS_COMPAT_CONTRACT_FAIL checks=%d failures=%d" % [checks, failures])
	quit(0 if failures == 0 else 1)


## 计划205：同一基础火伤 20（法师 mag=20，技能 power=0，目标 res/def=0）。
func _check_fire_defenses() -> void:
	var rule := {
		"id": "fire_probe", "type": "aoe", "name": "火球探针", "desc": "固定火伤 20",
		"element": "fire", "targetType": "aoe_enemy", "range": [1, 3],
		"mpCost": 4, "cooldown": 1, "power": 0,
		"condition": {"kind": "burn", "turns": 2, "amount": 3},
	}
	_expect(bool(SkillConfig.set_context({"skills": [rule]}).get("ok", false)), "火伤夹具加载")
	var sid := &"fire_probe"
	var make_caster := func() -> Dictionary:
		return _unit(&"caster", &"player", Vector2i.ZERO, &"anima")
	# 50% 火抗
	var caster: Dictionary = make_caster.call()
	var t50 := _unit(&"t50", &"enemy", Vector2i.RIGHT)
	t50.resistances = {"fire": 50}
	var pv50: Dictionary = Skills.preview(caster, t50, sid)
	_expect(int(pv50.get("hp_delta", 1)) == -10, "50%%火抗预览 -10（实际 %s）" % str(pv50.get("hp_delta")))
	Skills.execute(caster, [t50], sid)
	_expect(int(t50.hp) == 90, "50%%火抗实扣 10（hp=%d）" % int(t50.hp))
	_expect(t50.buffs.size() == 1 and StringName(t50.buffs[0].get("stat", &"")) == &"burn", "50%火抗仍可灼烧")
	# 100% 火抗
	caster = make_caster.call()
	var t100 := _unit(&"t100", &"enemy", Vector2i.RIGHT)
	t100.resistances = {"fire": 100}
	_expect(int(Skills.preview(caster, t100, sid).get("hp_delta", 1)) == 0, "100%火抗预览 0")
	Skills.execute(caster, [t100], sid)
	_expect(int(t100.hp) == 100, "100%%火抗实扣 0（hp=%d）" % int(t100.hp))
	_expect(t100.buffs.size() == 1 and StringName(t100.buffs[0].get("stat", &"")) == &"burn", "100%火抗仍可灼烧")
	# 100% 火抗 + 免疫灼烧
	caster = make_caster.call()
	var t_immune := _unit(&"t_immune", &"enemy", Vector2i.RIGHT)
	t_immune.resistances = {"fire": 100}
	t_immune.immunities = ["burn"]
	var pv_immune: Dictionary = Skills.preview(caster, t_immune, sid)
	_expect(String(pv_immune.get("desc", "")).contains("免疫灼烧"), "预览提示免疫灼烧")
	var hit_immune: Dictionary = Skills.execute(caster, [t_immune], sid)
	_expect(int(t_immune.hp) == 100, "满抗且免疫灼烧实扣 0")
	_expect(t_immune.buffs.is_empty()
		and (hit_immune.get("attack_event", {}) as Dictionary).get("statuses", []).is_empty(),
		"免疫灼烧不挂状态不产出状态事件")
	SkillConfig.clear_context()


## 计划206：沉默只禁技能，不锁移动/行动标志，也不影响物品。
func _check_silence_scope() -> void:
	var caster := _unit(&"silent_caster", &"player", Vector2i.ZERO, &"anima")
	caster.hp = 50
	caster.items = [{&"id": &"hpPotion", &"uses": 1}]
	var target := _unit(&"silent_target", &"enemy", Vector2i.RIGHT)
	BuffSystem.apply_buff(caster, &"silence", -1, 1, BuffSystem.CONDITIONS["silence"])
	var tm := TurnManager.new([caster, target])
	tm.start_player_phase()
	_expect(not caster.hasMoved and not caster.hasActed, "沉默不设置移动/行动锁定")
	_expect(not Skills.can_use(caster, &"fireball"), "沉默禁止施法")
	var mp0 := int(caster.mp)
	var hp0 := int(target.hp)
	var out: Dictionary = Skills.execute(caster, [target], &"fireball")
	_expect(int(out.get("mp_cost", 1)) == 0 and int(caster.mp) == mp0 and int(target.hp) == hp0,
		"沉默施法不扣费、不回退不生效")
	_expect(ItemSystem.can_use(caster, caster.items[0]), "沉默仍可使用物品")
	ItemSystem.execute(caster, [caster], caster.items[0])
	_expect(int(caster.hp) == 70, "沉默时生命药剂仍生效（50+20）")
	tm.free()


func _wait_for(predicate: Callable, timeout_msec: int = 6000) -> bool:
	var start := Time.get_ticks_msec()
	while not bool(predicate.call()):
		if Time.get_ticks_msec() - start > timeout_msec:
			return false
		await process_frame
	return true


func _spawn_battle(chapter: Dictionary) -> Node:
	root.get_node("SceneArgs").set("battle_args", {"chapter": chapter, "hosting": false})
	var battle = load("res://scenes/Battle.tscn").instantiate()
	root.add_child(battle)
	await battle.battle_ready
	return battle


func _free_battle(battle: Node) -> void:
	if is_instance_valid(battle):
		battle.queue_free()
	await process_frame


## 计划206：玩家全员被控制时首回合应自动结束并推进到下一轮，不软锁。
func _check_all_controlled_no_softlock() -> void:
	var loaded: Dictionary = Loader.load_battlefield_inline({
		"rows": ["....", "...."],
		"playerUnits": [{"class": "swordsman", "x": 0, "y": 0}],
		"enemyUnits": [{"class": "berserker", "x": 3, "y": 0}],
	})
	_expect(bool(loaded.get("ok", false)), "全员受控夹具加载")
	if not loaded.get("ok", false):
		return
	var chapter: Dictionary = loaded["chapter"]
	for u in (chapter["playerUnits"] as Array) + (chapter["enemyUnits"] as Array):
		BuffSystem.apply_buff(u, &"stun", -1, 1, BuffSystem.CONDITIONS["stun"])
	var battle: Node = await _spawn_battle(chapter)
	_expect(battle.turn.phase == &"player" and battle.turn.turn_number == 1
		and battle.turn.all_player_acted(), "首回合全员眩晕：all_player_acted 立即为真")
	var player: Dictionary = chapter["playerUnits"][0]
	_expect(player.hasMoved and player.hasActed, "眩晕开局即置行动锁定")
	var advanced: bool = await _wait_for(func() -> bool:
		return battle.turn.phase == &"player" and battle.turn.turn_number == 2)
	_expect(advanced, "全员受控自动结束玩家回合并经敌方回合回到第 2 轮（不软锁）")
	_expect(not player.hasActed and not player.hasMoved and not _has_condition(player, &"stun"),
		"第 2 轮玩家行动标志复位且眩晕到期")
	await _free_battle(battle)


## 计划207：持续扣血击杀最后一名敌人后应从网格移除占位并进入胜利结算。
func _check_dot_kill_victory() -> void:
	var loaded: Dictionary = Loader.load_battlefield_inline({
		"rows": ["....", "...."],
		"playerUnits": [{"class": "swordsman", "x": 0, "y": 0}],
		"enemyUnits": [{"class": "berserker", "x": 3, "y": 0}],
	})
	_expect(bool(loaded.get("ok", false)), "DoT 终局夹具加载")
	if not loaded.get("ok", false):
		return
	var chapter: Dictionary = loaded["chapter"]
	var enemy: Dictionary = chapter["enemyUnits"][0]
	enemy["hp"] = 2
	BuffSystem.apply_buff(enemy, &"burn", -3, 1, BuffSystem.CONDITIONS["burn"])
	var enemy_id: StringName = enemy["id"]
	var enemy_cell: Vector2i = enemy["position"]
	var battle: Node = await _spawn_battle(chapter)
	var ready: bool = await _wait_for(func() -> bool:
		return battle.mode == battle.Mode.IDLE and battle.turn.phase == &"player")
	_expect(ready, "DoT 场景进入玩家待操作态")
	battle._on_end_turn()
	await process_frame
	await process_frame
	_expect(bool(enemy.get("isDead", false)) and int(enemy.get("hp", -1)) == 0, "烧血击杀最后敌人")
	_expect(not battle.grid.units.has(enemy_id)
		and battle.grid.unit_at(enemy_cell.x, enemy_cell.y).is_empty(), "死亡敌人从网格移除占位")
	_expect(bool(battle._battle_ended), "终局判定置位")
	_expect(battle._settlement.campaign_result() == &"win", "按关卡胜负进入 win 结算")
	await _free_battle(battle)


## 计划209：旧存档载入一次后保留原技能 ID（按职业默认重写）。
func _check_legacy_save_skills() -> void:
	var loaded: Dictionary = Loader.load_battlefield_inline({
		"rows": ["....", "...."],
		"playerUnits": [{"class": "swordsman", "x": 0, "y": 0}],
		"enemyUnits": [{"class": "berserker", "x": 3, "y": 0}],
	})
	_expect(bool(loaded.get("ok", false)), "旧存档夹具加载")
	if not loaded.get("ok", false):
		return
	_expect(not SkillData.get_skill(&"fireball").is_empty()
		and not SkillData.get_skill(&"heal").is_empty(), "内置旧技能存在")
	var chapter: Dictionary = loaded["chapter"]
	var player: Dictionary = chapter["playerUnits"][0]
	player["skills"] = [&"fireball", &"heal"]
	player["skillCooldowns"] = {&"fireball": 1}
	var state := {"turn_number": 2, "phase": &"player", "hosting": false, "prefs": {}, "result": &""}
	var cap: Dictionary = Codec.capture("bf:legacy-skill", "battlefield", "legacy-skill", chapter, chapter, state, "")
	_expect(bool(cap.get("ok", false)), "旧存档 capture")
	var rr: Dictionary = Codec.restore(cap.get("record", {}))
	_expect(bool(rr.get("ok", false)), "旧存档 restore 一次（error=%s）" % String(rr.get("error", "")))
	if not bool(rr.get("ok", false)):
		return
	var restored: Dictionary = (rr["chapter"]["playerUnits"] as Array)[0]
	_expect(restored.get("skills", []) == [&"fireball", &"heal"],
		"保留旧技能 ID 与顺序（实际 %s）" % str(restored.get("skills", [])))
	_expect(not (restored.get("skills", []) as Array).has(&"smite")
		and not (restored.get("skills", []) as Array).has(&"cross_slash"), "不追加职业默认技能")
	_expect(int((restored.get("skillCooldowns", {}) as Dictionary).get(&"fireball", -1)) == 1,
		"旧存档技能冷却保留")


func _capture_json_roundtrip(chapter: Dictionary, state: Dictionary, identity: String) -> Dictionary:
	var cap: Dictionary = Codec.capture(identity, "battlefield", identity, chapter, chapter, state, "")
	if not bool(cap.get("ok", false)):
		return {"ok": false, "error": "capture 失败: %s" % String(cap.get("error", ""))}
	var text := JSON.stringify(cap["record"])
	var parsed: Variant = JSON.parse_string(text)
	if not parsed is Dictionary:
		return {"ok": false, "error": "JSON 回读失败"}
	return Codec.restore(parsed)


## 计划206：盾击命中后保存恢复，推进两个目标回合只跳过一次行动、时长只扣一次。
func _check_condition_status_save_restore() -> void:
	var loaded: Dictionary = Loader.load_battlefield_inline({
		"rows": ["....", "...."],
		"playerUnits": [{"class": "swordsman", "x": 0, "y": 0}],
		"enemyUnits": [{"class": "berserker", "x": 1, "y": 0}],
	})
	_expect(bool(loaded.get("ok", false)), "盾击存档夹具加载")
	if not bool(loaded.get("ok", false)):
		return
	var chapter: Dictionary = loaded["chapter"]
	for u in (chapter["playerUnits"] as Array) + (chapter["enemyUnits"] as Array):
		u["skills"] = []
	var rule := {
		"id": "shield_bash", "type": "damage", "name": "盾击", "desc": "眩晕一回合",
		"element": "physical", "targetType": "enemy", "range": [1, 1],
		"mpCost": 6, "cooldown": 3, "power": 3, "hitBonus": 100,
		"condition": {"kind": "stun", "turns": 1},
	}
	_expect(bool(SkillConfig.set_context({"skills": [rule]}).get("ok", false)), "盾击夹具加载")
	var attacker: Dictionary = chapter["playerUnits"][0]
	var target: Dictionary = chapter["enemyUnits"][0]
	attacker["mp"] = 30
	attacker["skillCooldowns"] = {}
	target["hp"] = 99
	var out: Dictionary = Skills.execute(attacker, [target], &"shield_bash")
	_expect(_has_condition(target, &"stun") and int(target["hp"]) > 0,
		"盾击命中挂眩晕（hp=%d）" % int(target["hp"]))
	_expect(not (out.get("attack_event", {}) as Dictionary).get("statuses", []).is_empty(),
		"盾击产出眩晕状态事件")
	var saved_hp := int(target["hp"])
	var state := {"turn_number": 1, "phase": &"player", "hosting": false, "prefs": {}, "result": &""}
	var rr: Dictionary = _capture_json_roundtrip(chapter, state, "bf:status-stun")
	_expect(bool(rr.get("ok", false)), "带眩晕状态存档 JSON 往返 restore 成功（error=%s）" % String(rr.get("error", "")))
	if not bool(rr.get("ok", false)):
		SkillConfig.clear_context()
		return
	var rc: Dictionary = rr["chapter"]
	var r_units: Array = (rc["playerUnits"] as Array) + (rc["enemyUnits"] as Array)
	var r_target: Dictionary = rc["enemyUnits"][0]
	var r_stun: Dictionary = {}
	for b in r_target.get("buffs", []):
		if StringName(b.get("stat", &"")) == &"stun":
			r_stun = b
	_expect(not r_stun.is_empty() and int(r_stun.get("turns", 0)) == 1 and int(r_stun.get("value", 0)) == -1,
		"眩晕往返保留 stat/value/turns（%s）" % str(r_stun))
	_expect(not r_stun.has("active") and int(r_target["hp"]) == saved_hp,
		"回合前保存不写 active、不重复结算伤害")
	var tm := TurnManager.new(r_units)
	tm.restore_state(rr["state"]["phase"], int(rr["state"]["turn_number"]))
	tm.end_turn()
	_expect(tm.phase == &"enemy" and tm.turn_number == 1, "恢复后进入第 1 次敌方回合")
	_expect(r_target.hasActed and r_target.hasMoved and _has_condition(r_target, &"stun")
		and bool(r_stun.get("active", false)) and int(r_stun.get("turns", 0)) == 1,
		"第 1 个目标回合眩晕生效：跳过行动且不立即扣回合")
	tm.end_turn()
	_expect(tm.phase == &"player" and tm.turn_number == 2 and not _has_condition(r_target, &"stun"),
		"第 1 个目标回合结束扣除时长并到期移除")
	tm.end_turn()
	_expect(tm.phase == &"enemy" and tm.turn_number == 2 and not r_target.hasActed and not r_target.hasMoved
		and not _has_condition(r_target, &"stun") and int(r_target["hp"]) == saved_hp,
		"第 2 个目标回合不再跳过行动")
	tm.free()
	SkillConfig.clear_context()


## 计划206：阶段中途恢复带 active 与层数的毒，不重复掉血并正确到期。
func _check_poison_midphase_restore() -> void:
	var loaded: Dictionary = Loader.load_battlefield_inline({
		"rows": ["....", "...."],
		"playerUnits": [{"class": "swordsman", "x": 0, "y": 0}],
		"enemyUnits": [{"class": "berserker", "x": 2, "y": 0}],
	})
	_expect(bool(loaded.get("ok", false)), "中毒存档夹具加载")
	if not bool(loaded.get("ok", false)):
		return
	var chapter: Dictionary = loaded["chapter"]
	var enemy: Dictionary = chapter["enemyUnits"][0]
	enemy["hp"] = 50
	BuffSystem.apply_buff(enemy, &"poison", -6, 2, BuffSystem.CONDITIONS["poison"], 2)
	var delta := BuffSystem.start_conditions(enemy)
	_expect(delta == -6 and int(enemy["hp"]) == 44 and bool(enemy["buffs"][0].get("active", false))
		and int(enemy["buffs"][0].get("stacks", 0)) == 2,
		"敌方阶段开始中毒×2 已扣 6 并标记 active")
	var state := {"turn_number": 1, "phase": &"enemy", "hosting": false, "prefs": {}, "result": &""}
	var rr: Dictionary = _capture_json_roundtrip(chapter, state, "bf:status-poison")
	_expect(bool(rr.get("ok", false)), "阶段中途带 active/层数中毒存档往返成功（error=%s）" % String(rr.get("error", "")))
	if not bool(rr.get("ok", false)):
		return
	var rc: Dictionary = rr["chapter"]
	var re: Dictionary = rc["enemyUnits"][0]
	var buff: Dictionary = {}
	for b in re.get("buffs", []):
		if StringName(b.get("stat", &"")) == &"poison":
			buff = b
	_expect(not buff.is_empty() and bool(buff.get("active", false)) and int(buff.get("stacks", 0)) == 2
		and int(buff.get("turns", 0)) == 2 and int(buff.get("value", 0)) == -6 and int(re["hp"]) == 44,
		"恢复保留 active/stacks/turns/value/hp（%s hp=%d）" % [str(buff), int(re["hp"])])
	var units: Array = (rc["playerUnits"] as Array) + (rc["enemyUnits"] as Array)
	var tm := TurnManager.new(units)
	tm.restore_state(rr["state"]["phase"], int(rr["state"]["turn_number"]))
	_expect(tm.phase == &"enemy" and int(re["hp"]) == 44, "restore_state 不触发再次扣血")
	tm.end_turn()
	_expect(tm.phase == &"player" and tm.turn_number == 2 and int(re["hp"]) == 44
		and _has_condition(re, &"poison") and not bool(buff.get("active", false))
		and int(buff.get("turns", 0)) == 1, "同阶段结束只扣时(2→1)不重复掉血")
	tm.end_turn()
	_expect(tm.phase == &"enemy" and int(re["hp"]) == 38 and bool(buff.get("active", false)),
		"下一回合开始中毒再次生效（44→38）")
	tm.end_turn()
	_expect(tm.phase == &"player" and tm.turn_number == 3 and not _has_condition(re, &"poison")
		and int(re["hp"]) == 38, "第 2 次结算后中毒到期移除")
	tm.end_turn()
	_expect(tm.phase == &"enemy" and int(re["hp"]) == 38 and not _has_condition(re, &"poison"),
		"到期后不再掉血")
	tm.free()


## 计划206：损坏条件状态被拒，旧普通 buff 存档仍兼容。
func _check_corrupted_status_buff_rejected() -> void:
	var loaded: Dictionary = Loader.load_battlefield_inline({
		"rows": ["....", "...."],
		"playerUnits": [{"class": "swordsman", "x": 0, "y": 0}],
		"enemyUnits": [{"class": "berserker", "x": 2, "y": 0}],
	})
	_expect(bool(loaded.get("ok", false)), "坏档夹具加载")
	if not bool(loaded.get("ok", false)):
		return
	var chapter: Dictionary = loaded["chapter"]
	var state := {"turn_number": 1, "phase": &"player", "hosting": false, "prefs": {}, "result": &""}
	var cap: Dictionary = Codec.capture("bf:status-corrupt", "battlefield", "corrupt", chapter, chapter, state, "")
	_expect(bool(cap.get("ok", false)), "坏档夹具 capture")
	if not bool(cap.get("ok", false)):
		return
	var base: Dictionary = cap["record"]
	var old_rec: Dictionary = base.duplicate(true)
	(old_rec["chapter"]["enemyUnits"] as Array)[0]["buffs"] = [{"stat": "def", "value": 2, "turns": 2, "label": "护体"}]
	var old_rr: Dictionary = Codec.restore(old_rec)
	_expect(bool(old_rr.get("ok", false)), "旧普通 buff 存档仍通过（error=%s）" % String(old_rr.get("error", "")))
	if bool(old_rr.get("ok", false)):
		var old_unit: Dictionary = (old_rr["chapter"]["enemyUnits"] as Array)[0]
		_expect(old_unit["buffs"].size() == 1 and StringName(old_unit["buffs"][0].get("stat", &"")) == &"def"
			and int(old_unit["buffs"][0].get("value", 0)) == 2 and int(old_unit["buffs"][0].get("turns", 0)) == 2,
			"旧普通 buff 字段/值保留")
	var bad_cases: Array = [
		[{"stat": "burn", "value": -3, "turns": 2, "label": "灼烧", "stacks": 0}, "stacks"],
		[{"stat": "poison", "value": -3, "turns": 2, "label": "中毒", "stacks": -1}, "stacks"],
		[{"stat": "poison", "value": -3, "turns": 2, "label": "中毒", "stacks": "2"}, "stacks"],
		[{"stat": "stun", "value": -1, "turns": 1, "label": "眩晕", "active": false}, "active"],
		[{"stat": "stun", "value": -1, "turns": 1, "label": "眩晕", "active": 1}, "active"],
		[{"stat": "stun", "value": -1, "turns": 1, "label": "眩晕", "active": "true"}, "active"],
		[{"stat": "not_a_stat", "value": 1, "turns": 1, "label": "?"}, "未知属性"],
	]
	for case in bad_cases:
		var rec: Dictionary = base.duplicate(true)
		(rec["chapter"]["enemyUnits"] as Array)[0]["buffs"] = [case[0]]
		var rr: Dictionary = Codec.restore(rec)
		var err := String(rr.get("error", ""))
		_expect(not bool(rr.get("ok", false)) and err.contains(String(case[1])),
			"损坏状态被拒（期望含 %s，实际 %s）" % [String(case[1]), err])
