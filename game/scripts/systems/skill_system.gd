## systems/skill_system.gd — 技能结算（全静态）
##
## 与 CombatSystem（普攻，含反击/双击）解耦：技能走独立结算，不被反击。
## 伤害公式复用 CombatSystem 的物理/魔法判定思路，但用 skill.power 取代 weapon.might。
## buff/debuff 通过挂 unit.buffs + effective_stat() 生效，影响普攻和技能。
##
## 技能 type：
##   damage  — 单体伤害（含命中判定，不被反击）
##   heal    — 单体治疗（不超 stats.hp 上限，必中；满血单位不是合法目标，见 targets_for）
##   aoe     — 范围伤害（对范围内所有合法目标各结算一次）
##   buff    — 增益（自身/友方，挂正面 buff）
##   debuff  — 减益（敌方，挂负面 buff，value 为负）
##
## 背击：伤害类技能（damage/aoe）与普攻同样经 FacingRules.apply_backstab 增幅；
## heal/buff/debuff 不走伤害公式，天然不受背击影响。

class_name SkillSystem
extends RefCounted

const AttackEventBuilder = preload("res://scripts/systems/attack_event.gd")
const FacingRules = preload("res://scripts/systems/facing_rules.gd")


# ============================================================
# buff 系统（转发到 BuffSystem，保持向后兼容的 API）
# buff 逻辑实现在 BuffSystem（零依赖），避免 CombatSystem↔SkillSystem 循环。
# ============================================================

## 取单位某项属性的「实际值」= 基础 stats + 所有 buff 累计。
## CombatSystem/SkillSystem/AI 取属性时统一用此函数，保证 buff 真实生效。
static func effective_stat(unit: Dictionary, stat: StringName) -> int:
	return BuffSystem.effective_stat(unit, stat)


## 给单位挂一个 buff/debuff。
static func apply_buff(unit: Dictionary, stat: StringName, value: int, turns: int, label: String = "") -> void:
	BuffSystem.apply_buff(unit, stat, value, turns, label)


## 每回合开始对所有单位的 buff 倒计时，turns<=0 的移除。
static func tick_buffs(units: Array) -> void:
	BuffSystem.tick_buffs(units)


## 清除单位所有 debuff（value<0 的 buff），解毒药用。
static func cleanse_debuffs(unit: Dictionary) -> int:
	return BuffSystem.cleanse_debuffs(unit)


# ============================================================
# 可用性 & 目标
# ============================================================

## 单位当前能否使用某技能（MP 足 + 冷却 0）。不检查目标可达性。
static func can_use(caster: Dictionary, skill_id: StringName) -> bool:
	var sk: Dictionary = SkillData.get_skill(skill_id)
	if sk.is_empty():
		return false
	if BuffSystem.silenced(caster) or WeaponData.remaining(caster) <= 0:
		return false
	var cd: Dictionary = caster.get(&"skillCooldowns", {})
	if int(cd.get(skill_id, 0)) > 0:
		return false
	if SkillData.mp_cost(caster, sk) > int(caster.get(&"mp", 0)):
		return false
	return true


## 治疗目标是否有效：未满血。满血个体禁止被选为治疗目标（否则白扣 MP/冷却）。
## UI 菜单 / 目标列表 / AI 候选 / headless runner 都经 targets_for，统一在此拦截。
static func needs_healing(target: Dictionary) -> bool:
	return int(target.get(&"hp", 0)) < EquipmentData.capacity_hp(target)


## 地图高亮和命中判定共用。朝向取主轴，正斜线优先横向，原地默认向上。
static func area_contains(skill: Dictionary, origin: Vector2i, center: Vector2i, cell: Vector2i) -> bool:
	var offset := cell - center
	var radius := int(skill.areaRadius)
	var distance := absi(offset.x) + absi(offset.y)
	match skill.areaShape:
		"diamond": return distance <= radius
		"ring": return distance == radius
	var aim := center - origin
	var direction := Vector2i.UP
	if aim != Vector2i.ZERO:
		direction = Vector2i(signi(aim.x), 0) if absi(aim.x) >= absi(aim.y) else Vector2i(0, signi(aim.y))
	var depth := offset.x * direction.x + offset.y * direction.y
	if depth < 0 or depth > radius:
		return false
	var width := absi(offset.y * direction.x - offset.x * direction.y)
	match skill.areaShape:
		"line": return width == 0
		"cone": return width <= depth
		"rectangle": return width <= 1
	return false


## 施法射程约束中心格，覆盖半径从中心格计算。保留空中心供光标预览。
static func area_options(caster: Dictionary, skill_id: StringName, grid: GridSystem) -> Dictionary:
	var skill := SkillData.get_skill(skill_id)
	var radius := int(skill.get(&"areaRadius", 0))
	if radius <= 0 or grid == null:
		return {}
	var origin: Vector2i = caster.position
	var reach: Array = skill.range
	var limit := int(reach[1])
	var options := {}
	for y in range(maxi(0, origin.y - limit), mini(grid.height, origin.y + limit + 1)):
		for x in range(maxi(0, origin.x - limit), mini(grid.width, origin.x + limit + 1)):
			var center := Vector2i(x, y)
			var distance := GridSystem.distance(origin, center)
			if distance >= int(reach[0]) and distance <= limit:
				options[center] = targets_for(caster, skill_id, grid, center)
	return options


## 列出技能的合法目标（按 targetType + range + 阵营过滤）。
## grid 可为 null（self/无目标场景），需要距离判断时必须传。
## heal 类型额外剔除满血单位（含 self：自己满血则无合法目标）。
static func targets_for(caster: Dictionary, skill_id: StringName, grid: GridSystem, center := Vector2i(-1, -1)) -> Array:
	var sk: Dictionary = SkillData.get_skill(skill_id)
	if sk.is_empty():
		return []
	var tt: StringName = sk[&"targetType"]
	var is_heal: bool = sk[&"type"] == &"heal"
	# self：目标就是自己
	if tt == &"self":
		if is_heal and not needs_healing(caster):
			return []
		return [caster]
	if grid == null:
		return []
	var r: Array = sk[&"range"]
	var cp: Vector2i = caster[&"position"]
	if center != Vector2i(-1, -1):
		var radius := int(sk.get(&"areaRadius", 0))
		var distance := GridSystem.distance(cp, center)
		if radius <= 0 or not grid.in_bounds(center.x, center.y) or distance < int(r[0]) or distance > int(r[1]):
			return []
	var caster_faction: StringName = caster[&"faction"]
	var out: Array = []
	for other in grid.units.values():
		if other.get(&"isDead", false):
			continue
		if is_heal and not needs_healing(other):
			continue
		if center != Vector2i(-1, -1):
			if not area_contains(sk, cp, center, other.position):
				continue
		else:
			var dist := GridSystem.distance(cp, other.position)
			if dist < int(r[0]) or dist > int(r[1]):
				continue
		var same_side: bool = other.faction == caster_faction
		match tt:
			&"ally":
				if same_side and other.id != caster.id:
					out.append(other)
			&"enemy":
				if not same_side:
					out.append(other)
			&"aoe_ally":
				if same_side:
					out.append(other)
			&"aoe_enemy":
				if not same_side:
					out.append(other)
	return out


# ============================================================
# 预览（UI 用，不落地）
# ============================================================

## 预期效果。返回 { type, hp_delta, mp_delta, buff_desc, hit }
static func preview(caster: Dictionary, target: Dictionary, skill_id: StringName, grid: GridSystem = null) -> Dictionary:
	var sk: Dictionary = SkillData.get_skill(skill_id)
	if sk.is_empty():
		return {}
	var res: Dictionary = { id = skill_id, name = sk[&"name"], type = sk[&"type"] }
	match sk[&"type"]:
		&"damage", &"aoe":
			res[&"hit"] = _skill_hit(caster, target, sk)
			res[&"hp_delta"] = -_skill_damage(caster, target, sk)
			res[&"desc"] = "伤害 ~%d" % int(res[&"hp_delta"] * -1)
			var resistance := _resistance(target, sk)
			if resistance > 0:
				res.desc += " · 抗性%d%%" % resistance
			if not sk.onHit.is_empty():
				var loss := mini(int(target.hp), -int(res.hp_delta))
				var extra := hit_effects(sk.onHit, caster, target, loss, loss >= int(target.hp), grid)
				res.drain = extra.drain
				res.pushed = extra.pushed
				res.desc += describe_effects(extra)
		&"heal":
			var max_hp: int = EquipmentData.capacity_hp(target)
			var heal_amt: int = int(sk[&"power"]) + _heal_bonus(caster)
			res[&"hp_delta"] = mini(heal_amt, max_hp - int(target[&"hp"]))
			res[&"desc"] = "治疗 ~%d" % heal_amt
		&"buff", &"debuff":
			res[&"buff_desc"] = "%s%+d (%d回合)" % [String(sk[&"stat"]), int(sk[&"buffValue"]), int(sk[&"buffTurns"])]
			res[&"desc"] = res[&"buff_desc"]
	if not sk.condition.is_empty() and int(target.hp) + int(res.get("hp_delta", 0)) > 0:
		res.desc += " · " + _condition_result(target, sk.condition).text
	return res


# ============================================================
# 执行（落地，mutate hp/mp/buffs）
# ============================================================

## 执行技能。targets 为 targets_for 的结果（self 时是 [caster]）。
## 返回 { hits:[{unit,hp_delta,died}], healed:[{unit,hp_delta}], buffed:[{unit,desc,status}], missed:[unit], mp_cost, skill_id, attack_event }
## HP/MP/冷却/状态在本函数内先落地；attack_event 仅供随后演出回放。
static func execute(caster: Dictionary, targets: Array, skill_id: StringName, grid: GridSystem = null) -> Dictionary:
	var sk: Dictionary = SkillData.get_skill(skill_id)
	if sk.is_empty():
		return {}
	var result: Dictionary = {
		hits = [], healed = [], buffed = [], missed = [],
		mp_cost = SkillData.mp_cost(caster, sk), skill_id = skill_id,
	}
	if targets.is_empty() or BuffSystem.silenced(caster) or WeaponData.remaining(caster) <= 0:
		result.mp_cost = 0
		result.attack_event = {}
		return result
	# 扣 MP + 置冷却
	caster[&"mp"] = maxi(0, int(caster.get(&"mp", 0)) - int(result.mp_cost))
	var cd: Dictionary = caster.get(&"skillCooldowns", {})
	cd[skill_id] = int(sk[&"cooldown"])
	caster[&"skillCooldowns"] = cd

	match sk[&"type"]:
		&"damage":
			_apply_damage_to_targets(caster, targets, sk, result)
		&"aoe":
			_apply_damage_to_targets(caster, targets, sk, result)
		&"heal":
			for t in targets:
				var max_hp: int = EquipmentData.capacity_hp(t)
				var amt: int = int(sk[&"power"]) + _heal_bonus(caster)
				var before: int = int(t[&"hp"])
				t[&"hp"] = mini(max_hp, before + amt)
				result[&"healed"].append({ unit = t, hp_delta = int(t[&"hp"]) - before })
		&"buff", &"debuff":
			for t in targets:
				apply_buff(t, sk[&"stat"], int(sk[&"buffValue"]), int(sk[&"buffTurns"]), String(sk[&"name"]))
				var status := {
					&"stat": sk[&"stat"], &"value": int(sk[&"buffValue"]),
					&"turns": int(sk[&"buffTurns"]), &"label": String(sk[&"name"]),
				}
				result[&"buffed"].append({
					unit = t, desc = "%s%+d" % [String(sk[&"stat"]), int(sk[&"buffValue"])], status = status,
				})
	WeaponData.spend(caster)
	result[&"attack_event"] = AttackEventBuilder.from_skill(caster, sk, result)
	# 先冻结命中位置和背击，再移动逻辑单位。附加效果复用原 impact，不新增攻击。
	if not sk.onHit.is_empty():
		_apply_hit_effects(sk, caster, result, grid)
	if not sk.condition.is_empty():
		_apply_condition(sk.condition, result)
	return result


## 预估和命中共用。新施放的单层数值、层数上限和时长覆盖旧配置。
static func _condition_result(target: Dictionary, condition: Dictionary) -> Dictionary:
	var kind := StringName(condition.kind)
	var label := String(BuffSystem.CONDITIONS[kind])
	if target.get("immunities", []).has(String(kind)):
		return {text = "免疫" + label, status = {}}
	var stacks := 1
	var limit := int(condition.get("maxStacks", 1))
	if limit > 1:
		for buff in target.get("buffs", []):
			if buff.get("stat") == kind and buff.get("label") == label:
				stacks = mini(limit, int(buff.get("stacks", 1)) + 1)
				break
	var amount := int(condition.get("amount", 1)) * stacks
	var status := {stat = kind, label = label, turns = int(condition.turns), stacks = stacks,
		value = amount if kind == &"regen" else -amount}
	var text := label
	if limit > 1:
		text += "×%d" % stacks
	if condition.has("amount"):
		text += " 每回合%+d" % status.value
	return {text = "%s %d回合" % [text, status.turns], status = status}


static func _apply_condition(condition: Dictionary, result: Dictionary) -> void:
	# 与 from_skill 相同的顺序，未命中记录排在最后。
	var affected: Array = result.hits + result.healed + result.buffed
	for i in affected.size():
		var target: Dictionary = affected[i].unit
		if target.hp <= 0 or target.get("isDead", false):
			continue
		var outcome := _condition_result(target, condition)
		var impact: Dictionary = result.attack_event.impacts[i]
		impact.condition_label = outcome.text
		var status: Dictionary = outcome.status
		if status.is_empty():
			continue
		BuffSystem.apply_buff(target, status.stat, status.value, status.turns, status.label, status.stacks)
		impact.statuses.append(status.duplicate())
		result.attack_event.statuses.append(status.duplicate())


# ============================================================
# 子公式
# ============================================================

## 预测、AI 与结算共用。击退按主轴逐格检查，斜向等距优先横向。
static func hit_effects(config: Dictionary, caster: Dictionary, target: Dictionary, loss: int, died: bool, grid: GridSystem) -> Dictionary:
	var missing := maxi(0, EquipmentData.capacity_hp(caster) - int(caster.hp))
	var drain := mini(missing, floori(loss * int(config.get("drainPercent", 0)) / 100.0))
	var cell: Vector2i = target.position
	var result := {drain = drain, pushed = 0, destination = cell, status = {}}
	if died:
		return result
	result.status = config.get("status", {})
	var aim: Vector2i = cell - caster.position
	if grid == null or aim == Vector2i.ZERO or not config.has("knockback"):
		return result
	var step := Vector2i(signi(aim.x), 0) if absi(aim.x) >= absi(aim.y) else Vector2i(0, signi(aim.y))
	for i in mini(int(config.knockback), maxi(grid.width, grid.height)):
		cell += step
		if not grid.can_stand(cell.x, cell.y) or not grid.unit_at(cell.x, cell.y).is_empty():
			break
		result.pushed += 1
		result.destination = cell
	return result


static func describe_effects(extra: Dictionary) -> String:
	var text := ""
	if extra.get("drainPercent", 0) > 0:
		text += " · 吸血%d%%" % extra.drainPercent
	elif extra.get("drain", 0) > 0:
		text += " · 吸血+%d" % extra.drain
	var steps := int(extra.get("pushed", extra.get("knockback", 0)))
	if steps > 0:
		text += " · 击退%d格" % steps
	var status: Dictionary = extra.get("status", {})
	if not status.is_empty():
		text += " · %s%+d（%d回合）" % [SkillData.STAT_LABELS[status.stat], status.value, status.turns]
	return text


static func _apply_hit_effects(sk: Dictionary, caster: Dictionary, result: Dictionary, grid: GridSystem) -> void:
	var event: Dictionary = result.attack_event
	for i in result.hits.size():
		var hit: Dictionary = result.hits[i]
		var target: Dictionary = hit.unit
		var impact: Dictionary = event.impacts[i]
		var extra := hit_effects(sk.onHit, caster, target, -int(hit.hp_delta), hit.died, grid)
		if extra.drain > 0:
			impact.drain = extra.drain
			impact.source_hp_before = caster.hp
			caster.hp += extra.drain
			impact.source_hp_after = caster.hp
		if not extra.status.is_empty():
			var status := {stat = StringName(extra.status.stat), value = int(extra.status.value),
				turns = int(extra.status.turns), label = String(sk.name)}
			apply_buff(target, status.stat, status.value, status.turns, status.label)
			impact.on_hit_status = status
			impact.statuses.append(status)
			event.statuses.append(status)
		if extra.pushed > 0:
			var facing := FacingRules.get_facing(target)
			grid.place_unit(target, extra.destination.x, extra.destination.y)
			target.facing = facing
			impact.pushed = extra.pushed
			impact.destination = extra.destination
		hit.onHit = extra


## 技能伤害/治疗的基础施法属性：魔法元素走 mag，物理元素走 str。
static func _skill_atk(caster: Dictionary, sk: Dictionary) -> int:
	var is_magic: bool = _is_magic_element(sk[&"element"])
	return effective_stat(caster, &"mag") if is_magic else effective_stat(caster, &"str")


static func _resistance(target: Dictionary, sk: Dictionary) -> int:
	return clampi(int(target.get("resistances", {}).get(sk.element, 0)), 0, 100)


static func _skill_damage(caster: Dictionary, target: Dictionary, sk: Dictionary) -> int:
	var is_magic: bool = _is_magic_element(sk[&"element"])
	var atk: int = _skill_atk(caster, sk) + WeaponData.power_bonus(caster)
	var def: int = effective_stat(target, &"res") if is_magic else effective_stat(target, &"def")
	var base := maxi(0, atk + int(sk[&"power"]) - def)
	# 背击增幅在公式内部统一施加：preview/execute/AI/无头 runner 自动共用。
	var damage := FacingRules.apply_backstab(caster[&"position"], target, base)
	return floori(damage * (100 - _resistance(target, sk)) / 100.0)


static func _skill_hit(caster: Dictionary, target: Dictionary, sk: Dictionary) -> int:
	var base: int = int(sk.get(&"hitBonus", 100))
	var skl: int = effective_stat(caster, &"skl")
	var avoid: int = effective_stat(target, &"spd") + int(floorf(effective_stat(target, &"luk") / 2.0))
	return clampi(base + skl - avoid + WeaponData.rank_for(caster) * 3, 5, 100)


static func _heal_bonus(caster: Dictionary) -> int:
	# 治疗量受 mag 加成（魔法系奶得更猛）
	return int(floorf(effective_stat(caster, &"mag") / 2.0)) + WeaponData.power_bonus(caster) + WeaponData.rank_for(caster)


static func _is_magic_element(el: StringName) -> bool:
	return not el in [&"physical"]   # 除 physical 外（fire/ice/holy/dark/wind...）都按魔法


## 对 targets 逐个做命中判定 + 伤害落地。
static func _apply_damage_to_targets(caster: Dictionary, targets: Array, sk: Dictionary, result: Dictionary) -> void:
	for t in targets:
		if t.get(&"isDead", false):
			continue
		var hit_roll: int = _skill_hit(caster, t, sk)
		if randf() * 100.0 < hit_roll:
			var dmg: int = _skill_damage(caster, t, sk)
			var before: int = int(t[&"hp"])
			t[&"hp"] = maxi(0, before - dmg)
			var delta: int = int(t[&"hp"]) - before   # 负数
			var died: bool = int(t[&"hp"]) <= 0
			result[&"hits"].append({ unit = t, hp_delta = delta, dmg = dmg, died = died, resisted = dmg == 0 and _resistance(t, sk) > 0 })
		else:
			result[&"missed"].append({ unit = t })
