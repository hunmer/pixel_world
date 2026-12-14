## systems/enemy_ai.gd — 敌方 AI 决策（对应 src/systems/EnemyAI.ts）
##
## 决策流程（从「只普攻」扩展为「普攻/技能/物品」三选一）：
##   1. 收集可停留格子 stops（移动范围内、未被占）。
##   2. 对每个 stop 枚举三类候选：
##      - 普攻：(stop, enemy_unit) → 伤害评分
##      - 技能：(stop, skill, skill_targets) → 技能效果评分
##      - 物品：(stop, item, item_targets) → 物品效果评分
##   3. 选全局最高分，返回 {moveTarget, action:{type, ...}}。
##   4. 无攻击/技能/物品候选时，朝最近敌人移动（novice 档原地待命）。
##
## 返回结构：
##   { moveTarget: Vector2i|null,
##     attackTarget: UnitData|{},              # 向后兼容（普攻目标）
##     action: { type: "normal"/"skill"/"item", skillId?, itemId?, targets:[UnitData] } }
## 无技能/物品可用时 action.type="normal"，attackTarget 即旧字段。
##
## 难度：decide 第 4 参 difficulty（缺省 normal）。评分公式按 AIDifficulty.profile
## 参数化：normal 与历史行为逐值等价；novice 无击杀意识/无视反击/选最差候选/不追击；
## hard/nightmare 击杀与反击权重更高并集火残血。

class_name EnemyAI
extends RefCounted

const AIDifficulty := preload("res://scripts/systems/ai_difficulty.gd")
const AIDifficultyScoring := preload("res://scripts/systems/ai_difficulty_scoring.gd")
## 状态收益权重：每点属性/HP × 剩余回合的估值（3 回合时与旧 buffValue×10 大致等价）。
const STATUS_VALUE_PER_TURN := 3.0
## 控制状态按"剥夺目标行动"估值，高于普通属性；每层的 value 为 -1。
const STATUS_CONTROL_WEIGHT := 10.0


## AI 决策。players = 要攻击的目标列表（敌方阵营）。difficulty = 难度档名。
## limit_targets = 优先目标集（空 = 不限定）。非空时技能/物品等从 grid 重取目标的
## 候选必须命中优先目标：单体攻击候选只打优先目标；AOE 候选需覆盖至少一个优先目标
## （波及其他敌人允许）；heal/buff 等友方候选不受约束（不构成"越过优先目标攻击"）。
static func decide(
	enemy: Dictionary, grid: GridSystem, players: Array,
	difficulty: StringName = AIDifficulty.DEFAULT,
	limit_targets: Array = [], tactical_positioning := false
) -> Dictionary:
	if players.is_empty():
		return { &"moveTarget": null, &"attackTarget": {}, &"action": { &"type": &"normal" } }

	var prof: Dictionary = AIDifficulty.profile(difficulty)
	var ep: Vector2i = enemy[&"position"]
	var res: Dictionary = grid.compute_attack_range(ep.x, ep.y, enemy)
	var move_range: Dictionary = res[&"moveRange"]

	# 收集可停留格子
	var stops: Array = []
	for k in move_range.keys():
		var parts := (k as String).split(",")
		var x: int = parts[0].to_int()
		var y: int = parts[1].to_int()
		var u: Dictionary = grid.unit_at(x, y)
		if u.is_empty() or u[&"id"] == enemy[&"id"]:
			stops.append(Vector2i(x, y))

	var attack_range: Array = ProfessionData.unit_attack_range(enemy)
	var best: Dictionary = {}  # { stop, score, action }
	var allies := grid.units.values() if tactical_positioning else []

	# 候选 1：普攻（每个 stop × 每个敌方单位）
	for stop in stops:
		var attacker := enemy
		if tactical_positioning and stop != ep:
			attacker = enemy.duplicate()
			attacker[&"position"] = stop
		for p in players:
			if p.get(&"isDead", false):
				continue
			var dist := absi(stop.x - p[&"position"].x) + absi(stop.y - p[&"position"].y)
			if WeaponData.remaining(enemy) <= 0 or dist < attack_range[0] or dist > attack_range[1]:
				continue
			var tile: Dictionary = grid.tile_at(p[&"position"].x, p[&"position"].y)
			var prev := CombatSystem.preview(attacker, p, tile.get(&"avoid_bonus", 0), tile.get(&"def_bonus", 0), allies)
			var score: float = AIDifficultyScoring.attack_score(prev, p, prof)
			if tactical_positioning:
				score += _positioning_bonus(prev)
			_try_best(best, stop, score, { &"type": &"normal", &"targets": [p] }, prof)

	# 候选 2：技能（需要 enemy 站在 stop 上能用——简单起见假设移动不影响技能射程判断，
	# 这里以 enemy 当前位置评估技能目标，移动只用来靠近）。
	_evaluate_skill_candidates(enemy, grid, players, best, ep, prof, limit_targets)
	# 候选 3：物品
	_evaluate_item_candidates(enemy, grid, players, best, ep, prof, limit_targets)

	if not best.is_empty():
		var act: Dictionary = best[&"action"]
		var first_target: Dictionary = {}
		var tgts: Array = act.get(&"targets", [])
		if not tgts.is_empty():
			first_target = tgts[0]
		return {
			&"moveTarget": _pick_move_toward(enemy, move_range, best[&"stop"], ep),
			&"attackTarget": first_target,
			&"action": act,
		}

	# 无任何行动候选 → 朝最近敌人移动（novice 档原地待命）
	if not AIDifficultyScoring.should_pursue(prof):
		return { &"moveTarget": null, &"attackTarget": {}, &"action": { &"type": &"normal" } }
	var nearest := _nearest_player(ep, players)
	if nearest.is_empty():
		return { &"moveTarget": null, &"attackTarget": {}, &"action": { &"type": &"normal" } }
	var closest := _closest_stop_to(move_range, nearest[&"position"])
	return {
		&"moveTarget": closest,
		&"attackTarget": {},
		&"action": { &"type": &"normal" },
	}


# ============================================================
# 候选评估
# ============================================================

## 枚举该单位可用技能，评估每个 (skill, targets) 组合的分数。
static func _positioning_bonus(preview: Dictionary) -> float:
	var pincer: Dictionary = preview.get(&"pincer", {})
	return (4.0 if bool(preview.get(&"atkBackstab", false)) else 0.0) + float(pincer.get(&"damage", 0))


static func _evaluate_skill_candidates(
	caster: Dictionary, grid: GridSystem, _enemies: Array,
	best: Dictionary, caster_pos: Vector2i, prof: Dictionary,
	limit_targets: Array = []
) -> void:
	for sk in SkillData.usable_skills(caster):
		var sid: StringName = sk[&"id"]
		if not SkillSystem.can_use(caster, sid):
			continue
		# 群体技能一次只能选择一个中心，按实际覆盖目标评分。
		if sk.get(&"areaRadius", 0) > 0:
			var options := SkillSystem.area_options(caster, sid, grid)
			for center in options:
				var covered := _filter_by_limit(options[center], String(sk.targetType), limit_targets)
				if not covered.is_empty():
					_try_best(best, caster_pos, _score_skill(caster, sk, covered, prof, grid), {
						&"type": &"skill", &"skillId": sid, &"targets": covered, &"area_center": center,
					}, prof)
			continue
		# 技能目标用施法者当前位置评估（移动决策单独做）
		var targets: Array = SkillSystem.targets_for(caster, sid, grid)
		targets = _filter_by_limit(targets, String(sk.get(&"targetType", &"")), limit_targets)
		# 单体技能逐个目标独立评分，只提交选中的那一个目标；
		# 不能把整组 targets 一起提交（那会让单体技能变成命中所有人）。
		for t in targets:
			# 技能的 moveTarget = 当前位置（不移动，原地施法）；后续 _pick_move_toward 会处理
			_try_best(best, caster_pos, _score_skill(caster, sk, [t], prof, grid), {
				&"type": &"skill", &"skillId": sid, &"targets": [t],
			}, prof)


## 枚举背包可用物品，评估每个 (item, targets) 组合的分数。
static func _evaluate_item_candidates(
	user: Dictionary, grid: GridSystem, _enemies: Array,
	best: Dictionary, user_pos: Vector2i, prof: Dictionary,
	limit_targets: Array = []
) -> void:
	for ie in ItemData.usable_items(user):
		var entry: Dictionary = ie[&"entry"]
		var idef: Dictionary = ie[&"def"]
		var iid: StringName = idef[&"id"]
		var targets: Array = ItemSystem.targets_for(user, iid, grid)
		targets = _filter_by_limit(targets, String(idef.get(&"target", &"")), limit_targets)
		if targets.is_empty():
			continue
		var score: float = _score_item(user, idef, targets, prof)
		_try_best(best, user_pos, score, {
			&"type": &"item", &"itemId": iid, &"entry": entry, &"targets": targets,
		}, prof)


## 优先目标过滤（limit_targets 空 = 不限定）：
##   - 单体攻击（targetType==enemy）：目标集收紧为 ∩ 优先目标（只打优先目标）
##   - AOE（targetType 含 aoe_enemy）：需覆盖至少一个优先目标，波及其他敌人允许
##   - 友方/自身候选（heal/buff 等）：不构成"越过优先目标攻击"，原样保留
static func _filter_by_limit(targets: Array, target_type: String, limit_targets: Array) -> Array:
	if limit_targets.is_empty() or targets.is_empty():
		return targets
	if target_type == "enemy":
		var kept: Array = []
		for t in targets:
			for l in limit_targets:
				if t == l:
					kept.append(t)
					break
		return kept
	if target_type.contains("aoe_enemy"):
		var has_priority := false
		for t in targets:
			for l in limit_targets:
				if t == l:
					has_priority = true
					break
			if has_priority:
				break
		return targets if has_priority else []
	return targets


## 技能评分：伤害型按总伤害+击杀；治疗型按恢复量；buff/debuff 按价值。
## 击杀加分按难度档（prof.skill_kill_bonus）参数化。
static func _score_skill(caster: Dictionary, sk: Dictionary, targets: Array, prof: Dictionary, grid: GridSystem = null) -> float:
	var skill_kill: int = int(prof[&"skill_kill_bonus"])
	var score: float = 0.0
	var condition: Dictionary = sk.get("condition", {})
	match sk[&"type"]:
		&"damage":
			for t in targets:
				var preview_dmg := SkillSystem._skill_damage(caster, t, sk)
				score += preview_dmg * 2.0
				if preview_dmg >= int(t[&"hp"]):
					score += skill_kill   # 能击杀
				# 伤害技能与普攻同款残血集火（hard/nightmare）
				score += AIDifficultyScoring.focus_bonus(t, prof)
				# 已击杀的目标不再挂状态；存活时按命中率加权条件状态的实际收益。
				if preview_dmg < int(t[&"hp"]) and not condition.is_empty():
					score += _condition_score(caster, t, sk, condition)
		&"aoe":
			for t in targets:
				var preview_dmg := SkillSystem._skill_damage(caster, t, sk)
				score += preview_dmg * 2.5   # AOE 多目标加权
				if preview_dmg >= int(t[&"hp"]):
					score += skill_kill
				score += AIDifficultyScoring.focus_bonus(t, prof)
				if preview_dmg < int(t[&"hp"]) and not condition.is_empty():
					score += _condition_score(caster, t, sk, condition)
		&"heal":
			for t in targets:
				var missing: int = int(t[&"stats"][&"hp"]) - int(t[&"hp"])
				if missing > 5:   # 只在有明显伤口时奶
					score += mini(missing, int(sk[&"power"])) * 1.5
				if not condition.is_empty():
					score += _condition_score(caster, t, sk, condition)
		&"buff", &"debuff":
			var status := {
				stat = sk[&"stat"], value = int(sk[&"buffValue"]),
				turns = int(sk[&"buffTurns"]), label = String(sk[&"name"]),
				stacks = 1,
			}
			for t in targets:
				# 比较应用前后实际收益：同 stat+label 替换，叠层/延长只计差额。
				score += _status_gain(caster, t, status)
				if not condition.is_empty():
					score += _condition_score(caster, t, sk, condition)
	if not sk.get("onHit", {}).is_empty():
		var missing := maxi(0, EquipmentData.capacity_hp(caster) - int(caster.hp))
		for target in targets:
			var loss := mini(int(target.hp), SkillSystem._skill_damage(caster, target, sk))
			var extra := SkillSystem.hit_effects(sk.onHit, caster, target, loss, loss >= int(target.hp), grid)
			var drain := mini(missing, extra.drain)
			missing -= drain
			var bonus := drain * 1.5 + float(extra.pushed)
			if not extra.status.is_empty():
				var hit_status: Dictionary = extra.status.duplicate()
				hit_status[&"label"] = String(sk[&"name"])
				hit_status[&"stacks"] = 1
				bonus += _status_gain(caster, target, hit_status)
			score += bonus * SkillSystem._skill_hit(caster, target, sk) / 100.0
	# 技能有 MP 成本，轻微惩罚（避免无脑用技能不用普攻）
	score -= int(sk[&"mpCost"]) * 0.5
	return score


## 条件（condition）命中后的期望状态收益；免疫/已击杀/死亡目标为 0。
## 伤害类按命中率加权；buff/debuff/heal 类无命中判定，直接生效。
static func _condition_score(caster: Dictionary, target: Dictionary, sk: Dictionary, condition: Dictionary) -> float:
	if int(target.get(&"hp", 0)) <= 0 or bool(target.get(&"isDead", false)):
		return 0.0
	var outcome: Dictionary = SkillSystem._condition_result(target, condition)
	var status: Dictionary = outcome.get(&"status", {})
	if status.is_empty():
		return 0.0
	var gain := _status_gain(caster, target, status)
	if sk[&"type"] in [&"damage", &"aoe"]:
		gain *= SkillSystem._skill_hit(caster, target, sk) / 100.0
	return gain


## 对目标应用一条状态后的实际收益增量（在副本上比较，不改原单位、不触发 RNG）。
## 同 stat+label 会被 BuffSystem.apply_buff 替换，因此只计层数/剩余回合的差额，
## 不重复计入已有层数，也不会因为覆盖更强状态而产生负收益。
static func _status_gain(caster: Dictionary, target: Dictionary, status: Dictionary) -> float:
	var stat: StringName = StringName(status.get(&"stat", &""))
	if stat == &"":
		return 0.0
	var turns: int = int(status.get(&"turns", 0))
	if turns <= 0:
		return 0.0
	var value: int = int(status.get(&"value", 0))
	var label: String = String(status.get(&"label", ""))
	var stacks: int = int(status.get(&"stacks", 1))
	var before := _status_worth(caster, target)
	var clone: Dictionary = target.duplicate(true)
	BuffSystem.apply_buff(clone, stat, value, turns, label, stacks)
	return maxf(0.0, _status_worth(caster, clone) - before)


## 单位身上 buff 列表按"对施法者阵营的收益"估值：
## 友方有益状态记正、敌方有益状态记负；负值 debuff/控制落在敌方时为正收益。
## 普通 buff 按阶段 tick、DOT/条件按目标回合 tick，这里统一用状态自身剩余回合数计价。
static func _status_worth(caster: Dictionary, unit: Dictionary) -> float:
	var ally: bool = StringName(unit.get(&"faction", &"")) == StringName(caster.get(&"faction", &""))
	var sign_f := 1.0 if ally else -1.0
	var worth: float = 0.0
	for buff in unit.get(&"buffs", []):
		var stat: StringName = StringName(buff.get(&"stat", &""))
		var turns: int = int(buff.get(&"turns", 0))
		if turns <= 0:
			continue
		var value := float(buff.get(&"value", 0))
		if stat in [&"burn", &"poison", &"regen"]:
			worth += sign_f * value * float(turns) * STATUS_VALUE_PER_TURN
		elif stat in [&"freeze", &"stun", &"silence"]:
			worth += sign_f * value * float(turns) * STATUS_CONTROL_WEIGHT
		else:
			worth += sign_f * value * float(turns) * STATUS_VALUE_PER_TURN
	return worth


## 物品评分：投掷物按伤害；消耗品按恢复；buff 按价值。物品不耗 MP，优先级略低于强力技能。
## 击杀加分按难度档（prof.item_kill_bonus）参数化。
static func _score_item(_user: Dictionary, idef: Dictionary, targets: Array, prof: Dictionary) -> float:
	var item_kill: int = int(prof[&"item_kill_bonus"])
	var score: float = 0.0
	match idef[&"effect"]:
		&"damage":
			for t in targets:
				score += int(idef[&"power"]) * 2.0
				if int(idef[&"power"]) >= int(t[&"hp"]):
					score += item_kill
				# 投掷伤害物品与普攻同款残血集火（hard/nightmare）
				score += AIDifficultyScoring.focus_bonus(t, prof)
		&"heal_hp":
			for t in targets:
				var missing: int = int(t[&"stats"][&"hp"]) - int(t[&"hp"])
				if missing > 5:
					score += mini(missing, int(idef[&"power"])) * 1.2
		&"heal_mp":
			score += 50.0   # 回 MP 价值较低，缺蓝时才用
		&"buff":
			score += int(idef[&"buffValue"]) * 8.0 * targets.size()
		&"cleanse":
			score += 80.0
	return score


# ============================================================
# 工具
# ============================================================

## 更新 best（best 档取更高分；novice 的 worst 档取更低分）。
static func _try_best(best: Dictionary, stop: Vector2i, score: float, action: Dictionary, prof: Dictionary) -> void:
	if best.is_empty() or AIDifficultyScoring.better(score, float(best[&"score"]), prof):
		best.clear()
		best[&"stop"] = stop
		best[&"score"] = score
		best[&"action"] = action


## 找最近的存活玩家单位。
static func _nearest_player(ep: Vector2i, players: Array) -> Dictionary:
	var nearest: Dictionary = {}
	var nearest_dist := INF
	for p in players:
		if p.get(&"isDead", false):
			continue
		var d: int = absi(p[&"position"].x - ep.x) + absi(p[&"position"].y - ep.y)
		if d < nearest_dist:
			nearest_dist = d
			nearest = p
	return nearest


## 在 move_range 内找最接近 goal 的格子。
static func _closest_stop_to(move_range: Dictionary, goal: Vector2i) -> Vector2i:
	var closest := goal
	var closest_dist := INF
	for k in move_range.keys():
		var parts := (k as String).split(",")
		var x: int = parts[0].to_int()
		var y: int = parts[1].to_int()
		var d: int = absi(x - goal.x) + absi(y - goal.y)
		if d < closest_dist:
			closest_dist = d
			closest = Vector2i(x, y)
	return closest


## 决定最终 moveTarget：若 best.stop == 当前位置则不动；否则取 best.stop。
static func _pick_move_toward(_unit: Dictionary, _move_range: Dictionary, best_stop: Vector2i, cur_pos: Vector2i) -> Vector2i:
	if best_stop == cur_pos:
		return cur_pos
	return best_stop
