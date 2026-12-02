## systems/item_system.gd — 物品结算（全静态）
##
## 物品 effect：
##   heal_hp  — 恢复 HP（消耗品；满血单位不是合法目标，见 targets_for）
##   heal_mp  — 恢复 MP（消耗品；满 MP 单位不是合法目标）
##   damage   — 造成固定伤害（投掷物，不被反击，通常必中）
##   buff     — 挂临时 buff（buff 道具）
##   cleanse  — 清除减益（解毒）
##   equip    — 永久改 stats（装备类，不消耗 uses，单独走 equip 流程）
##
## 背击：投掷物 damage 效果与普攻同样经 FacingRules.apply_backstab 增幅（有 user→target
## 方向的指向性道具）；heal/buff/cleanse 不走伤害公式，天然不受背击影响。
##
## 消耗品/投掷物/buff 道具：使用后 uses-=1，归零从背包移除。
## 装备类：走 equip()，永久改 stats 并标记已装备（uses 保持，不入消耗）。

class_name ItemSystem
extends RefCounted

const FacingRules = preload("res://scripts/systems/facing_rules.gd")


## 背包条目是否可用（uses>0 且非装备）。
static func can_use(_user: Dictionary, item_entry: Dictionary) -> bool:
	if int(item_entry.get(&"uses", 0)) <= 0:
		return false
	var idef: Dictionary = ItemData.get_item(item_entry.get(&"id", &""))
	if idef.is_empty() or idef[&"type"] == &"equip":
		return false
	return true


## 恢复类物品对目标是否有效：heal_hp 要求未满血，heal_mp 要求未满 MP；
## 其它效果（伤害/buff/cleanse）恒有效。满值个体禁止被选为恢复目标（否则白耗 uses）。
static func _restore_effective(effect: StringName, target: Dictionary) -> bool:
	match effect:
		&"heal_hp":
			return SkillSystem.needs_healing(target)
		&"heal_mp":
			return int(target.get(&"mp", 0)) < EquipmentData.capacity_mp(target)
	return true


## 列出物品的合法目标（按 target + range + 阵营过滤）。仿 SkillSystem.targets_for。
## heal_hp/heal_mp 额外剔除已满值单位（含 self：自己满血/满 MP 则无合法目标）。
static func targets_for(user: Dictionary, item_id: StringName, grid: GridSystem) -> Array:
	var idef: Dictionary = ItemData.get_item(item_id)
	if idef.is_empty():
		return []
	var tt: StringName = idef[&"target"]
	var effect: StringName = idef.get(&"effect", &"")
	if tt == &"self":
		if not _restore_effective(effect, user):
			return []
		return [user]
	if grid == null:
		return []
	var r: Array = idef[&"range"]
	var up: Vector2i = user[&"position"]
	var user_faction: StringName = user[&"faction"]
	var out: Array = []
	for other in grid.units.values():
		if other.get(&"isDead", false):
			continue
		if not _restore_effective(effect, other):
			continue
		var dist := absi(other.position.x - up.x) + absi(other.position.y - up.y)
		if dist < int(r[0]) or dist > int(r[1]):
			continue
		var same_side: bool = other.faction == user_faction
		match tt:
			&"ally":
				if same_side:   # ally 含自己（可以奶自己/给自己吃药）
					out.append(other)
			&"enemy":
				if not same_side:
					out.append(other)
			&"aoe_enemy":
				if not same_side:
					out.append(other)
	return out


# ============================================================
# 预览
# ============================================================
static func preview(user: Dictionary, target: Dictionary, item_id: StringName) -> Dictionary:
	var idef: Dictionary = ItemData.get_item(item_id)
	if idef.is_empty():
		return {}
	var res: Dictionary = { id = item_id, name = idef[&"name"], type = idef[&"type"], effect = idef[&"effect"] }
	match idef[&"effect"]:
		&"heal_hp":
			var max_hp: int = EquipmentData.capacity_hp(target)
			res[&"hp_delta"] = mini(int(idef[&"power"]), max_hp - int(target[&"hp"]))
			res[&"desc"] = "回 HP ~%d" % int(idef[&"power"])
		&"heal_mp":
			var max_mp: int = EquipmentData.capacity_mp(target)
			res[&"mp_delta"] = mini(int(idef[&"power"]), max_mp - int(target.get(&"mp", 0)))
			res[&"desc"] = "回 MP ~%d" % int(idef[&"power"])
		&"damage":
			# 投掷物固定伤害，背击经 FacingRules 增幅（与 execute 同公式）。
			var dmg: int = FacingRules.apply_backstab(user[&"position"], target, int(idef[&"power"]))
			res[&"hp_delta"] = -dmg
			res[&"desc"] = "伤害 %d" % dmg
		&"buff":
			res[&"buff_desc"] = "%s%+d (%d回合)" % [String(idef[&"stat"]), int(idef[&"buffValue"]), int(idef[&"buffTurns"])]
			res[&"desc"] = res[&"buff_desc"]
		&"cleanse":
			res[&"desc"] = "清除减益"
		&"equip":
			res[&"desc"] = "%s%+d（装备）" % [String(idef[&"equipStat"]), int(idef[&"equipValue"])]
	return res


# ============================================================
# 执行（落地）
# ============================================================

## 执行非装备物品。消耗 uses，落地效果。
## 返回 { effect, hp_deltas:[{unit,delta}], mp_deltas:[{unit,delta}], buffed:[{unit,desc}], cleansed:[{unit,count}], entry_consumed }
static func execute(user: Dictionary, targets: Array, item_entry: Dictionary) -> Dictionary:
	var idef: Dictionary = ItemData.get_item(item_entry.get(&"id", &""))
	if idef.is_empty():
		return {}
	var result: Dictionary = {
		effect = idef[&"effect"], id = idef[&"id"], name = idef[&"name"],
		hp_deltas = [], mp_deltas = [], buffed = [], cleansed = [],
	}
	for t in targets:
		if t.get(&"isDead", false):
			continue
		match idef[&"effect"]:
			&"heal_hp":
				var max_hp: int = EquipmentData.capacity_hp(t)
				var before: int = int(t[&"hp"])
				t[&"hp"] = mini(max_hp, before + int(idef[&"power"]))
				result[&"hp_deltas"].append({ unit = t, delta = int(t[&"hp"]) - before })
			&"heal_mp":
				var max_mp: int = EquipmentData.capacity_mp(t)
				var before_m: int = int(t.get(&"mp", 0))
				t[&"mp"] = mini(max_mp, before_m + int(idef[&"power"]))
				result[&"mp_deltas"].append({ unit = t, delta = int(t[&"mp"]) - before_m })
			&"damage":
				# 投掷物固定伤害，通常必中（不做命中判定）；背击经 FacingRules 增幅（与 preview 同公式）。
				var dmg: int = FacingRules.apply_backstab(user[&"position"], t, int(idef[&"power"]))
				var before_d: int = int(t[&"hp"])
				t[&"hp"] = maxi(0, before_d - dmg)
				result[&"hp_deltas"].append({ unit = t, delta = int(t[&"hp"]) - before_d, died = int(t[&"hp"]) <= 0 })
			&"buff":
				SkillSystem.apply_buff(t, idef[&"stat"], int(idef[&"buffValue"]), int(idef[&"buffTurns"]), String(idef[&"name"]))
				result[&"buffed"].append({ unit = t, desc = "%s%+d" % [String(idef[&"stat"]), int(idef[&"buffValue"])] })
			&"cleanse":
				var removed: int = SkillSystem.cleanse_debuffs(t)
				result[&"cleansed"].append({ unit = t, count = removed })
	# 消耗 uses：减 1，归零从背包移除
	item_entry[&"uses"] = int(item_entry.get(&"uses", 0)) - 1
	result[&"entry_consumed"] = int(item_entry[&"uses"]) <= 0
	if int(item_entry[&"uses"]) <= 0:
		(user[&"items"] as Array).erase(item_entry)
	return result


## 装备类：永久改 stats，标记已装备（加到 unit.equipped 列表防重复装备）。
static func equip(user: Dictionary, item_entry: Dictionary) -> Dictionary:
	var idef: Dictionary = ItemData.get_item(item_entry.get(&"id", &""))
	if idef.is_empty() or idef[&"type"] != &"equip":
		return {}
	# 防重复装备
	var equipped: Array = user.get(&"equipped", [])
	if equipped.has(idef[&"id"]):
		return { equipped = false, reason = "already" }
	var stat: StringName = idef[&"equipStat"]
	user[&"stats"][stat] = int(user[&"stats"].get(stat, 0)) + int(idef[&"equipValue"])
	equipped.append(idef[&"id"])
	user[&"equipped"] = equipped
	# 装备后从背包移除该条目（占用装备槽）
	(user[&"items"] as Array).erase(item_entry)
	return { equipped = true, stat = stat, value = int(idef[&"equipValue"]) }
